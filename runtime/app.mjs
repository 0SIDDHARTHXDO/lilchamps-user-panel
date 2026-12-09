import express from 'express'
import {randomBytes} from 'node:crypto'
import {readFile} from 'node:fs/promises'
import {fileURLToPath,pathToFileURL} from 'node:url'
import path from 'node:path'
import {createApi,getReleasedItems,isLoopbackRequest} from '../server/api.mjs'
import {createMediaRouter,createLocalMediaStorage,mediaAllowed} from '../server/media.mjs'
import {cloudIdentity} from '../server/api-cloud-config.mjs'

const root=fileURLToPath(new URL('../',import.meta.url)), out=path.join(root,'dist/client')
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
const data=v=>JSON.stringify(v).replace(/[<>&\u2028\u2029]/g,c=>'\\u'+c.charCodeAt(0).toString(16).padStart(4,'0'))
const entries={public:'src/entry-client.tsx',staff:'src/entry-admin.tsx'}
const fontLicenses=['nunito','manrope'].map(name=>({url:`/assets/${name}-OFL.txt`,source:path.join(root,'node_modules','@fontsource-variable',name,'LICENSE')}))
const isAdmin=p=>/^\/admin(?:\/|$)/i.test(p)
const isApi=p=>/^\/api(?:\/|$)/i.test(p)
const privateApi=p=>/^\/api\/v1\/admin(?:\/|$)/.test(p)
const publicApi=p=>/^\/api\/v1\/(?:public\/site|forms\/(?:admissions|contact))\/?$/.test(p)
const readMethod=method=>method==='GET'||method==='HEAD'
const notFound=res=>res.status(404).type('text').send('Not found.')

function parseOrigin(value,name,mode){
  const canonical=typeof value==='string'?value.trim().replace(/\/+$/,''):value
  let url
  try{url=new URL(canonical)}catch{throw Error(`Set a canonical ${name} for this project`)}
  const local=mode==='preview'||mode==='emulator'
  if(!['https:',...(local?['http:']:[])].includes(url.protocol)||canonical!==url.origin||
    mode==='preview'&&(url.protocol!=='http:'||!['127.0.0.1','localhost','[::1]'].includes(url.hostname)))throw Error(`Invalid canonical ${name}`)
  return url
}

// Used before any router, renderer or static middleware. A port is not a cookie boundary.
// Split production ingress must preserve the canonical Host; do not trust forwarded host headers.
export function createPanelBoundary({siteOrigin,adminOrigin=siteOrigin,mode,panel:fixedPanel}){
  const site=parseOrigin(siteOrigin,'SITE_ORIGIN',mode),staff=parseOrigin(adminOrigin,'ADMIN_ORIGIN',mode)
  const split=staff.origin!==site.origin,preview=mode==='preview'
  if(fixedPanel!==undefined&&(!['public','staff'].includes(fixedPanel)||preview||!split||mode!=='emulator'&&site.hostname===staff.hostname))throw Error('Pinned panel requires separate canonical public and staff domains')
  if(split&&staff.host===site.host)throw Error('Split entries need distinct authorities')
  return (req,res,next)=>{
    const p=req.path,host=req.get('host')?.toLowerCase()
    res.set({'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY'})
    if(preview&&!isLoopbackRequest(req))return res.sendStatus(403)
    if(!/^\/[\w@./-]*$/.test(p)||/(?:\/\/|\/\.{1,2}(?:\/|$))/.test(p)||!req.url.startsWith('/'))return notFound(res)
    const panel=fixedPanel??(split?(host===staff.host?'staff':host===site.host?'public':null):'combined')
    if(!panel||fixedPanel&&host!==(fixedPanel==='staff'?staff.host:site.host)||!preview&&!split&&host!==site.host)return res.sendStatus(403);
    const entry=panel==='staff'?staff:site
    if(preview&&split&&req.socket.localPort!==Number(entry.port||80))return res.sendStatus(403)
    res.locals.panel=panel
    const api=isApi(p),privatePage=isAdmin(p)
    const wrongPanel=panel==='public'&&(privatePage||api&&!publicApi(p))||panel==='staff'&&api&&!privateApi(p)
    if(wrongPanel)return notFound(res)
    // Browsers omit Origin on same-origin GET (including session checks and image previews).
    // Mutations, including login, must provide it. Fetch metadata catches foreign no-Origin reads.
    const expected=preview&&!split?`http://${host}`:entry.origin
    const supplied=req.get('origin'),fetchSite=req.get('sec-fetch-site')
    const needsOrigin=api&&!readMethod(req.method)&&req.method!=='OPTIONS'
    const foreignApi=api&&(fetchSite==='cross-site'||fetchSite==='same-site'&&!supplied)
    if(((supplied!==undefined||needsOrigin)&&supplied!==expected)||foreignApi)return res.sendStatus(403)
    if(panel==='staff'||privatePage||privateApi(p))res.set({'Referrer-Policy':'no-referrer','Cross-Origin-Resource-Policy':'same-origin'})
    next()
  }
}

function entryAssets(manifest,key){
  const files=new Set(),seen=new Set()
  const collect=k=>{
    if(seen.has(k))return
    seen.add(k)
    const e=manifest[k]
    if(!e)throw Error('Invalid client entry manifest')
    for(const f of [e.file,...e.css||[],...e.assets||[]])files.add('/'+f)
    for(const dep of [...e.imports||[],...e.dynamicImports||[]])collect(dep)
  }
  collect(key);return files
}

// Never pass arbitrary IDs, filesystem paths, query loaders or server modules to Vite.
function devModule(p,panel){
  if(/^\/(?:@vite\/client|@react-refresh|node_modules\/vite\/dist\/client\/(?:client|env)\.mjs|node_modules\/\.vite\/deps\/[\w.-]+\.js|src\/shared\/[\w-]+\.tsx?)$/.test(p))return true
  if(panel!=='public'&&/^\/src\/(?:entry-admin\.tsx|admin\/[\w-]+\.(?:tsx?|css))$/.test(p))return true
  return panel!=='staff'&&/^\/(?:src\/(?:entry-client\.tsx|[A-Z][\w-]*\.tsx|[\w-]+\.css|pages\/[\w-]+\.(?:tsx?|css))|node_modules\/@fontsource(?:-variable)?\/(?:nunito|manrope)\/files\/[\w-]+\.woff2)$/.test(p)
}

export async function createApp({dev=false,cloud=false,panel,env=process.env,localDir=path.join(root,'.local'),siteOrigin=env.SITE_ORIGIN,adminOrigin=env.ADMIN_ORIGIN}={}){
  const app=express();app.disable('x-powered-by')
  const mode=env.SCHOOL_MODE||(cloud?'production':'preview'),preview=mode==='preview',realtime=!preview&&env.SCHOOL_BACKEND==='realtime'
  if(cloud&&realtime){
    panel??=env.SCHOOL_PANEL
    if(!['public','staff'].includes(panel)||env.SCHOOL_PANEL&&env.SCHOOL_PANEL!==panel)throw Error('Configure the hosted SCHOOL_PANEL as public or staff')
    if(env.SCHOOL_ADMIN_PASSWORD)throw Error('Plaintext administrator password environment variables are not supported')
    if(panel==='public'&&(env.SCHOOL_ADMIN_EMAIL||env.SCHOOL_ADMIN_PASSWORD_HASH))throw Error('Administrator credentials must not be configured on the public project')
  }
  if((cloud&&preview)||(!preview&&!['production','staging','emulator'].includes(mode)))throw Error('Invalid school runtime mode')
  const canonical=value=>typeof value==='string'?value.trim().replace(/\/+$/,''):value
  const origin=canonical(siteOrigin||(preview?`http://127.0.0.1:${env.PORT||5173}`:'')),staffOrigin=canonical(adminOrigin||origin)
  if(panel!==undefined&&!cloud)throw Error('Function panel pin requires a hosted runtime')
  app.use(createPanelBoundary({siteOrigin:origin,adminOrigin:staffOrigin,mode,panel}))
  const closeTasks=[]
  app.locals.closeRuntime=async()=>{while(closeTasks.length)await closeTasks.pop()()}
  let options,storage
  if(preview){
    const {previewSite}=await import('./preview.mjs')
    const sourceDir=path.join(root,'.school-photos')
    let schoolPhotos=previewSite.schoolPhotos
    try {schoolPhotos=JSON.parse(await readFile(path.join(sourceDir,'manifest.json'),'utf8'))} catch(e) {if(e.code!=='ENOENT')throw e}
    const edition={...previewSite,schoolPhotos}
    const {openSchoolDatabase}=await import('../server/local-sqlite.mjs')
    const store=await openSchoolDatabase({directory:localDir,previewSite:edition})
    closeTasks.push(()=>store.close())
    options={previewSite:edition,localDir,dataDir:localDir,production:false,store};storage=createLocalMediaStorage(path.join(localDir,'media-objects'))
  }
  else if(realtime){
    const [{createRealtimeInfrastructure},{realtimeIdentity},{syncAdminCredentials}]=await Promise.all([
      import('../server/realtime.mjs'),import('../server/realtime-config.mjs'),import('../server/server-auth.mjs')
    ])
    const f=await createRealtimeInfrastructure({mode,...realtimeIdentity(env),env})
    storage=f.storage
    await f.store.initialize()
    if(panel==='staff')await syncAdminCredentials(f.store,{email:env.SCHOOL_ADMIN_EMAIL,passwordHash:env.SCHOOL_ADMIN_PASSWORD_HASH})
    let approvedSchoolPhotos=[]
    try{approvedSchoolPhotos=JSON.parse(await readFile(path.join(root,'.school-photos','manifest.json'),'utf8'))}catch(e){if(e.code!=='ENOENT')throw e}
    const requireAppCheck=!!env.VITE_RECAPTCHA_ENTERPRISE_SITE_KEY
    options={production:true,authMode:'password',store:f.store,approvedSchoolPhotos,requireAppCheck,vercel:env.VERCEL==='1',...(requireAppCheck?{verifyAppCheck:t=>f.appCheck.verifyToken(t)}:{})}
  }
  else{const {createFirebaseInfrastructure}=await import('../server/firebase.mjs');const f=await createFirebaseInfrastructure({mode,...cloudIdentity(env)});storage=f.storage;options={production:true,store:f.store,verifyIdToken:t=>f.auth.verifyIdToken(t,true),verifyAppCheck:t=>f.appCheck.verifyToken(t),verifySessionCookie:(c,r)=>f.auth.verifySessionCookie(c,r),createSessionCookie:(t,o)=>f.auth.createSessionCookie(t,o),lookupUser:e=>f.auth.getUserByEmail(e),revokeRefreshTokens:uid=>f.auth.revokeRefreshTokens(uid)}}
  const api=createApi({...options,origin,mode,mediaAllowed})
  const staffApi=origin===staffOrigin?api:createApi({...options,origin:staffOrigin,mode,mediaAllowed,store:api.store})
  app.use((req,res,next)=>{
    const nonce=randomBytes(18).toString('base64');res.locals.nonce=nonce
    if(!res.hasHeader('Referrer-Policy'))res.set('Referrer-Policy','strict-origin-when-cross-origin')
    res.set('Permissions-Policy','camera=(), microphone=(), geolocation=()')
    if(!preview&&mode!=='emulator')res.set('Strict-Transport-Security','max-age=31536000')
    if(res.locals.panel==='staff'||mode!=='production'||/^\/(admin|api|m)(\/|$)/i.test(req.path))res.set('X-Robots-Tag','noindex, nofollow')
    const staff=res.locals.panel==='staff'||res.locals.panel==='combined'&&(isAdmin(req.path)||privateApi(req.path))
    const google='https://www.google.com https://www.gstatic.com https://www.recaptcha.net'
    const frames=staff?"'none'":'https://www.youtube-nocookie.com https://www.google.com https://www.recaptcha.net'
    res.set('Content-Security-Policy',`default-src 'self'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'; form-action 'self'; script-src 'self' 'nonce-${nonce}' ${staff?'':google}; style-src 'self' ${dev?"'unsafe-inline'":`'nonce-${nonce}'`}; img-src 'self' data: blob:; font-src 'self'; connect-src 'self' ${dev?'ws://127.0.0.1:* ws://localhost:*':''} https://*.googleapis.com ${staff?'':`${google} https://recaptcha.google.com`}; frame-src ${frames}`);next()
  })
  if(preview||realtime){
    const {createSuppliedPhotoRouter}=await import('./supplied-photos.mjs')
    app.use(createSuppliedPhotoRouter({api,staffApi,manifest:preview?options.previewSite.schoolPhotos:options.approvedSchoolPhotos,root:path.join(root,'.school-photos'),hosted:realtime}))
  }
  app.use(createMediaRouter({store:api.store,storage,requireStaff:staffApi.requireStaff,requireCsrf:staffApi.requireCsrf,getReleasedItems,...(realtime?{maxUploadBytes:4*1024*1024}:{})}))
  app.use('/api/v1',(req,res,next)=>(res.locals.panel==='staff'?staffApi:api)(req,res,next))
  app.use('/api',(_req,res)=>res.status(404).json({message:'Endpoint not found.'}))

  let vite,manifest,ssr
  if(dev){
    const {createServer}=await import('vite');vite=await createServer({root,server:{middlewareMode:true,hmr:false,cors:false},appType:'custom'})
    closeTasks.push(()=>vite.close())
    for(const {url,source} of fontLicenses)app.get(url,(_req,res)=>res.locals.panel==='staff'?notFound(res):res.type('text').sendFile(source))
    app.use((req,res,next)=>{
      if(!/^\/(?:src\/|@|node_modules\/)/i.test(req.path))return next()
      const ordinaryQuery=/^(?:[?&](?:[tv]=[\w.-]+|import|direct))*$/.test(req.url.slice(req.path.length))
      if(!readMethod(req.method)||!devModule(req.path,res.locals.panel)||!ordinaryQuery)return notFound(res)
      return vite.middlewares(req,res,next)
    })
  }else{
    manifest=JSON.parse(await readFile(path.join(root,'dist/ssr/client-entries.json'),'utf8'))
    if(panel!=='staff')ssr=await import(pathToFileURL(path.join(root,'dist/ssr/entry-server.js')).href)
    const assets={public:new Set(),staff:new Set()}
    for(const [target,key] of Object.entries(entries))if(!panel||panel===target)assets[target]=entryAssets(manifest,key)
    if(panel!=='staff')for(const {url} of fontLicenses)assets.public.add(url)
    app.use('/assets',(req,res,next)=>{
      const file='/assets'+req.path,panel=res.locals.panel
      return (panel!=='staff'&&assets.public.has(file)||panel!=='public'&&assets.staff.has(file))?next():notFound(res)
    },express.static(path.join(out,'assets'),{immutable:true,maxAge:'1y',index:false,fallthrough:false,setHeaders:r=>r.set('Cache-Control','public, max-age=31536000, immutable')}))
  }
  const publicRoot=dev?path.join(root,'public'):out
  app.use('/art',(_req,res)=>notFound(res))
  app.get('/crest.svg',(_req,res)=>res.sendFile(path.join(publicRoot,'crest.svg')))
  const renderer=()=>dev?vite.ssrLoadModule('/src/entry-server.tsx'):ssr
  app.get('/robots.txt',(_req,res)=>res.type('text/plain').send(mode==='production'&&res.locals.panel!=='staff'?`User-agent: *\n${res.locals.panel==='combined'?'Disallow: /admin\n':''}Disallow: /api/\nSitemap: ${origin}/sitemap.xml\n`:'User-agent: *\nDisallow: /\n'))
  app.use((req,res,next)=>{
    if(res.locals.panel!=='staff'||isAdmin(req.path))return next()
    return readMethod(req.method)&&['/','/index.html'].includes(req.path)?res.redirect(302,'/admin'):notFound(res)
  })
  app.get('/index.html',(_req,res)=>res.redirect(301,'/'))
  app.get('/sitemap.xml',async(req,res)=>{const site=await api.getPublicSite(),r=await renderer();res.type('application/xml').send(`<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${r.sitemap(site).map(p=>`<url><loc>${esc(origin+p)}</loc></url>`).join('')}</urlset>`)})
  app.get(/.*/,async(req,res)=>{
    const p=req.path.replace(/\/$/,'')||'/',admin=isAdmin(p),key=admin?entries.staff:entries.public,nonce=res.locals.nonce
    const site=admin?null:await api.getPublicSite(),model=admin?{ok:true,title:'Staff workspace',description:'Private school administration.',html:''}:(await renderer()).render(site,p)
    const staffLabel=admin?(preview?options.previewSite?.settings?.name:realtime?(await api.getPublicSite()).settings.name:env.SCHOOL_DISPLAY_NAME):undefined
    const name=site?.settings.name||staffLabel||'School',title=p==='/'?name:admin||model.title.toLowerCase().includes(name.toLowerCase())?model.title:`${model.title} | ${name}`,brand=site?.settings.primaryColor,canonical=esc(origin+p)
    const style=brand&&/^#[a-f\d]{6}$/i.test(brand)?`<style nonce="${nonce}">:root{--forest:${brand}}</style>`:'',entry=dev?null:manifest[key],styles=new Set()
    function collect(e){for(const css of e?.css||[])styles.add(css);for(const k of e?.imports||[])collect(manifest[k])}if(entry)collect(entry)
    let html=`<!DOCTYPE html><html lang="en-IN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title><meta name="description" content="${esc(model.description)}"><meta name="theme-color" content="#173e34"><link rel="icon" href="/crest.svg">${!admin&&model.ok?`<link rel="canonical" href="${canonical}"><meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(model.description)}"><meta property="og:type" content="website"><meta property="og:url" content="${canonical}">`:''}${site&&p==='/'?`<script type="application/ld+json" nonce="${nonce}">${data({'@context':'https://schema.org','@type':'Preschool',name,url:origin,address:site.settings.address||undefined,telephone:site.settings.phone||undefined})}</script>`:''}${[...styles].map(x=>`<link rel="stylesheet" href="/${esc(x)}">`).join('')}${style}</head><body><div id="root"${admin?` data-school-label="${esc(staffLabel)}" data-public-home="${res.locals.panel==='staff'?esc(origin)+'/':'/'}"`:''}>${model.html}</div>${site?`<script id="school-data" type="application/json" nonce="${nonce}">${data({site,path:p})}</script>`:''}<script type="module" nonce="${nonce}" src="/${dev?key:esc(entry.file)}"></script></body></html>`
    if(dev){html=await vite.transformIndexHtml(p,html);html=html.replace(/<script(?![^>]*\bnonce=)/g,`<script nonce="${nonce}"`)}res.status(model.ok?200:404).type('html').send(html)
  })
  app.use((err,req,res,_next)=>{const status=err.status===404?404:503;if(dev)console.error(err.message);res.status(status).type('text').send(status===404?'Not found.':'The school website is temporarily unavailable. Please try again shortly.')})
  return app
}
