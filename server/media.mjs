import express from 'express'
import multer from 'multer'
import sharp from 'sharp'
import { createHash, randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'
import { createConnection } from 'node:net'
import { connect as secureConnect } from 'node:tls'
import { mkdir, readFile, writeFile, link, unlink } from 'node:fs/promises'
import path from 'node:path'

const BASE = '/api/v1/admin/media', MAX = 8 * 1024 * 1024, PIXELS = 40_000_000
const scopes = new Set(['hero','logo','album','notice','event','page','faculty','achievement','testimonial','section','video'])
const kinds = {jpeg:['image/jpeg','jpg','jpeg'],png:['image/png','png'],webp:['image/webp','webp']}
const roles = { team:['super','content','media'], ingest:['super','media'], review:['super','content'] }
const idPattern = /^m_[0-9a-f]{32}$/
const variantPattern = /^(?:display|thumb|jpeg|w(?:320|640|960|1440|1920)\.(?:webp|jpg))$/
const sha = data => createHash('sha256').update(data).digest('hex')
class MediaError extends Error { constructor(status,code,message){super(message);this.status=status;this.code=code} }
const fail = (status,code,message) => { throw new MediaError(status,code,message) }
const missing = () => fail(404,'not_found','Media is unavailable.')
function text(v,n,required=false){ if(typeof v!=='string' || /[\x00-\x1f\x7f]/.test(v) || v.length>n || (required&&!v.trim())) fail(422,'invalid_field','Check the media description and required fields.'); return v.normalize('NFC').trim() }
function keys(obj,allowed){ if(!obj || typeof obj!=='object' || Array.isArray(obj) || Object.keys(obj).some(k=>!allowed.includes(k))) fail(422,'invalid_fields','Unexpected or missing media fields.') }
function exactScope(v){ if(!Array.isArray(v)||!v.length||v.length>scopes.size||v.some(x=>!scopes.has(x))||new Set(v).size!==v.length) fail(422,'invalid_scope','Choose specific publication surfaces.'); return [...v].sort() }
function endDate(value,now,required=false){ if(!value&&!required)return null; if(typeof value!=='string'||!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(value)||!(Date.parse(value)>now)) fail(422,'invalid_expiry','Use a future UTC rights expiry.'); return new Date(value).toISOString() }
function permitted(staff,allowed){ if(!staff?.uid || !allowed.includes(staff.role)) fail(403,'forbidden','This staff role cannot perform the media action.') }
function cache(res){res.set({'Cache-Control':'private, no-store, max-age=0','X-Content-Type-Options':'nosniff','X-Robots-Tag':'noindex, noarchive','Referrer-Policy':'no-referrer','Cross-Origin-Resource-Policy':'same-origin'})}
export function parseMediaUrl(url){ if(typeof url!=='string')return null; const a=url.split('/'); return a.length===4&&a[0]===''&&a[1]==='m'&&idPattern.test(a[2])&&variantPattern.test(a[3])?{id:a[2],variant:a[3]}:null }
function rendition(m,v){const name=Object.hasOwn(m.aliases||{},v)?m.aliases[v]:v; return Object.hasOwn(m.variants||{},name)?m.variants[name]:null}
export function mediaAllowed(state,url,scope,now=Date.now()){
  const parsed=parseMediaUrl(url), m=parsed&&state?.media?.[parsed.id]; if(!m||!scopes.has(scope)||m.stage!=='approved'||!m.owner||!m.submittedBy||!m.reviewer||[m.owner,m.submittedBy].includes(m.reviewer)||!roles.review.includes(m.reviewerRole)||!m.scope?.includes(scope)||!rendition(m,parsed.variant)||!['clean','preview-only'].includes(m.scan)||!m.reviewedAt) return false
  if(m.scan==='preview-only'&&state.settings?.preview!==true)return false
  if(m.rightsEnd && !(Date.parse(m.rightsEnd)>Number(now)))return false
  if(m.rights==='campus-owned')return true
  const c=m.consent; return ['adult-approved','guardian-verified'].includes(m.rights)&&c?.rights===m.rights&&c?.assetId===m.id&&c?.caseId===m.consentCaseId&&!!c?.verifiedBy&&c?.verifiedRole==='super'&&c.scope.includes(scope)&&Date.parse(c.endsAt)>Number(now)
}
function uses(state,id,getReleasedItems,now,requireRights){
  const match=(url,scope)=>parseMediaUrl(url)?.id===id&&(!requireRights||mediaAllowed(state,url,scope,now))
  if(match(state?.settings?.heroImage,'hero')||match(state?.settings?.logo,'logo'))return true
  return getReleasedItems(state,now).some(item=>match(item.image,item.kind)||(item.kind==='album'&&item.images?.some(i=>match(i.src,'album')))||(item.kind==='notice'&&item.attachments?.some(u=>match(u,'notice'))))
}
export function validMediaObjectKey(key){ return typeof key==='string' && /^(?:quarantine\/m_[0-9a-f]{32}\/[0-9a-f]{64}|clean\/m_[0-9a-f]{32}\/[a-f0-9-]{36}\/w(?:320|640|960|1440|1920)\.(?:jpg|webp))$/.test(key) }
export function createLocalMediaStorage(root){
  if(!path.isAbsolute(root)||process.env.NODE_ENV==='production'&&process.env.SCHOOL_MODE!=='preview'||process.env.K_SERVICE||process.env.FUNCTION_TARGET||process.env.GCLOUD_PROJECT||(process.env.SCHOOL_MODE&&process.env.SCHOOL_MODE!=='preview'))throw Error('Private local storage is for explicit local preview only.')
  const file=k=>{if(!validMediaObjectKey(k))throw Error('Invalid media object key');return path.join(root,...k.split('/'))}
  return {mode:'preview',async put(k,bytes){const f=file(k);await mkdir(path.dirname(f),{recursive:true,mode:0o700});const tmp=`${f}.${randomUUID()}.tmp`;await writeFile(tmp,bytes,{flag:'wx',mode:0o600});try{await link(tmp,f)}catch(e){if(e.code!=='EEXIST'||sha(await readFile(f))!==sha(bytes))throw e}finally{await unlink(tmp)}return sha(bytes)},async get(k,gen){const bytes=await readFile(file(k));if(gen&&sha(bytes)!==gen)throw Error('Object generation mismatch');return bytes},async remove(k){try{await unlink(file(k))}catch(e){if(e.code!=='ENOENT')throw e}}}
}
async function scanClamd(bytes,port,remote){
  // Plaintext never leaves loopback. A private remote deployment requires a
  // hostname-verified mTLS tunnel to clamd, including a pinned school CA.
  return new Promise(resolve=>{const sock=remote?secureConnect({...remote,port,servername:remote.host,minVersion:'TLSv1.3',rejectUnauthorized:true}):createConnection({host:'127.0.0.1',port});let response='',finished=false;const done=r=>{if(!finished){finished=true;clearTimeout(timer);sock.destroy();resolve(r)}};const timer=setTimeout(()=>done('unavailable'),10000);sock.on('error',()=>done('unavailable'));sock.on(remote?'secureConnect':'connect',()=>{const n=Buffer.alloc(4);n.writeUInt32BE(bytes.length);sock.write('zINSTREAM\0');sock.write(n);sock.write(bytes);sock.write(Buffer.alloc(4))});sock.on('data',b=>{response+=b.toString('ascii');if(response.length>1024)return done('unavailable');if(response.includes('\0'))done(response==='stream: OK\0'?'clean':response.endsWith(' FOUND\0')?'infected':'unavailable')});sock.on('close',()=>done('unavailable'))})
}
function audit(s,staff,action,id,at){s.audit??=[];s.audit.unshift({id:randomUUID(),at,actor:staff.uid,action:`media.${action}`,targetType:'media',targetId:id,target:id,outcome:'ok'})}
const safeDTO = m => ({id:m.id,assetId:m.id,kind:'image',stage:m.stage,rev:m.rev,alt:m.alt,caption:m.caption,folder:m.folder,rights:m.rights,scope:m.scope,rightsEnd:m.rightsEnd||null,reviewer:m.reviewer||null,owner:m.owner,createdAt:m.createdAt,updatedAt:m.updatedAt,previewUrl:Object.keys(m.variants||{}).length&&!['deleted','withdrawn'].includes(m.stage)?`${BASE}/${m.id}/preview`:null,url:`/m/${m.id}/display`})
function checkedImage(file,maxUploadBytes=MAX){
  if(!file?.buffer)fail(422,'file_required','Choose one image.');const b=file.buffer
  if(!b.length||b.length>maxUploadBytes)fail(413,'file_size',`Images must be at most ${maxUploadBytes/1024/1024} MiB.`)
  let format; if(b.length>=4&&b[0]===255&&b[1]===216&&b[2]===255&&b.at(-2)===255&&b.at(-1)===217)format='jpeg'
  else if(b.length>=45&&b.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex'))&&b.subarray(-12).equals(Buffer.from('0000000049454e44ae426082','hex'))){format='png';for(let p=8;p<b.length;){if(p+12>b.length||b.readUInt32BE(p)>b.length-p-12||b.toString('ascii',p+4,p+8)==='acTL')fail(415,'invalid_image','Only valid, single-frame images are supported.');p+=12+b.readUInt32BE(p)}}
  else if(b.length>=20&&b.toString('ascii',0,4)==='RIFF'&&b.toString('ascii',8,12)==='WEBP'&&b.readUInt32LE(4)===b.length-8)format='webp'
  const ext=path.extname(file.originalname||'').slice(1).toLowerCase();if(!format||kinds[format][0]!==file.mimetype||!kinds[format].slice(1).includes(ext))fail(415,'invalid_type','The extension, MIME type and content must match a JPEG, PNG or WebP image.');return format
}
const pipeline=bytes=>sharp(bytes,{failOn:'warning',limitInputPixels:PIXELS,sequentialRead:true}).timeout({seconds:12})
async function imageMeta(bytes,format){try{const m=await pipeline(bytes).metadata();if(m.format!==format||!m.width||!m.height||m.width*m.height>PIXELS||(m.pages||1)!==1||m.width>32000||m.height>32000)throw Error();return m}catch{fail(415,'invalid_image','The image cannot be decoded within the image limits.')}}
const WEEK=7*86400000
function partialKeys(m,lease){if(!lease)return [];return [320,640,960,1440,1920].flatMap(w=>['webp','jpg'].map(ext=>({key:`clean/${m.id}/${lease}/w${w}.${ext}`})))}
function claim(m,token,now){if(m.lease){m.cleanup??=[];m.cleanup.push(...partialKeys(m,m.lease));m.cleanupDueAt=new Date(now).toISOString()}m.lease=token;m.leaseUntil=now+180000}
async function writeVariants(bytes,m,storage,writeKeys,generation){
  const meta=await imageMeta(bytes,m.format), width=([5,6,7,8].includes(meta.orientation)?meta.height:meta.width),sizes=[320,640,960,1440,1920],variants={},names=[]
  for(const size of sizes){const w=Math.min(size,width);names.push(size);for(const ext of ['webp','jpg']){
    let result;try{const p=pipeline(bytes).rotate().resize({width:w,withoutEnlargement:true}).toColourspace('srgb');result=await (ext==='webp'?p.webp({quality:78,effort:3}):p.flatten({background:'#ffffff'}).jpeg({quality:80})).toBuffer({resolveWithObject:true})}catch{fail(415,'invalid_image','The image could not be safely processed.')}
    const name=`w${size}.${ext}`,key=`clean/${m.id}/${generation}/${name}`,mime=ext==='webp'?'image/webp':'image/jpeg';const objGen=await storage.put(key,result.data,mime);writeKeys.push({key,generation:objGen});variants[name]={key,generation:objGen,width:result.info.width,height:result.info.height,mime,bytes:result.data.length,checksum:sha(result.data)}
  } if(w===width)break }
  return {variants,aliases:{thumb:`w${names[0]}.webp`,display:`w${names.at(-1)}.webp`,jpeg:`w${names.at(-1)}.jpg`}}
}

const multipartParser=max=>multer({storage:multer.memoryStorage(),limits:{files:1,fileSize:max+1,fields:4,parts:6,fieldSize:2048,fieldNameSize:32,headerPairs:64}}).single('file')
async function uploadParts(req,res,multipart,maxUploadBytes){
  if(!req.is('multipart/form-data'))fail(415,'multipart_required','Send the image as multipart form data.')
  if(Number(req.get('content-length'))>maxUploadBytes+16384 || req.rawBody?.length>maxUploadBytes+16384)fail(413,'file_size',`Images must be at most ${maxUploadBytes/1024/1024} MiB.`)
  // Cloud Functions pre-buffers the body; Multer needs a readable stream, not
  // the exhausted IncomingMessage. Auth and CSRF ran before this parser.
  const r=Buffer.isBuffer(req.rawBody)?Object.assign(Readable.from([req.rawBody]),{headers:{...req.headers,'content-length':String(req.rawBody.length)},method:req.method}):req
  await new Promise((resolve,reject)=>multipart(r,res,err=>err?reject(new MediaError(err.code==='LIMIT_FILE_SIZE'?413:400,'invalid_upload','Invalid or oversized multipart upload.')):resolve()));return r
}
function stageIs(m,...stages){if(!stages.includes(m.stage))fail(409,'invalid_stage','The media is no longer in the required stage.')}
function checkRev(m,body){if(!Number.isSafeInteger(body?.expectedRev)||m.rev!==body.expectedRev)fail(409,'revision_conflict','The media changed. Refresh and review it again.')}
function publicRecord(m){return {assetId:m.id,id:m.id,stage:m.stage,rev:m.rev}}
function recheckSession(state,req,now){
  // The shared CMS session can be revoked while a multipart body is arriving.
  if(!req.sessionKey)return
  const a=state.sessions?.[req.sessionKey],u=a&&state.staff?.[a.uid];if(!u?.active||a.roleVersion!==u.roleVersion||u.uid!==req.staff?.uid||u.role!==req.staff.role||!(a.expiresAt>now&&now-a.lastSeenAt<1800000)||req.get('x-csrf-token')!==a.csrf)fail(401,'session_changed','Sign in again before changing media.');if(now-a.lastSeenAt>=300000)a.lastSeenAt=now
}
export function createMediaRouter({store,storage,requireStaff,requireCsrf,getReleasedItems,scan,clock=Date.now,maxUploadBytes=MAX}){
  if(!Number.isSafeInteger(maxUploadBytes)||maxUploadBytes<1||maxUploadBytes>MAX)throw Error('Invalid media upload limit.')
  const multipart=multipartParser(maxUploadBytes)
  if(!store?.transaction||!storage?.put||![requireStaff,requireCsrf,getReleasedItems].every(f=>typeof f==='function'))throw Error('Media router requires private storage, shared authorization, transactions and active release selection.')
  const router=express.Router(),iso=()=>new Date(clock()).toISOString()
  const txn=(fn)=>store.transaction(async state=>{if(!state)fail(503,'unavailable','Website configuration is unavailable.');state.media??={};const result=await fn(state);return {state,result}})
  const getState=()=>store.readPublic?store.readPublic():store.read()
  const find=(s,id)=>{if(!idPattern.test(id)||!s?.media?.[id])missing();return s.media[id]}
  const asset=async id=>{if(!idPattern.test(id))missing();const m=store.getMedia?await store.getMedia(id):(await getState())?.media?.[id];if(!m||m.stage==='deleted')missing();return m}
  const allowed=what=>(req,res,next)=>{permitted(req.staff,what);next()}
  let busy=0
  const limited=async(fn)=>{if(busy>=3)fail(429,'busy','The image processor is busy. Retry shortly.');busy++;try{return await fn()}finally{busy--}}
  const scanner=scan||(async bytes=>{const port=Number(process.env.MEDIA_CLAMD_PORT),host=process.env.MEDIA_CLAMD_TLS_HOST,configured=host||process.env.MEDIA_CLAMD_PORT;if(!configured)return storage.mode==='preview'?'preview-only':'unavailable';if(!Number.isInteger(port)||port<1||port>65535)return 'unavailable';let remote;if(host){const {MEDIA_CLAMD_CA_PEM:ca,MEDIA_CLAMD_CERT_PEM:cert,MEDIA_CLAMD_KEY_PEM:key}=process.env;if(!/^[a-z0-9][a-z0-9.-]{0,250}[a-z0-9]$/i.test(host)||!ca||!cert||!key)return 'unavailable';remote={host,ca,cert,key}}try{return await scanClamd(bytes,port,remote)}catch{return 'unavailable'}})
  async function cleanKeys(objects){for(const v of objects||[])await storage.remove(v.key,v.generation)}
  async function purge(id){const m=store.getMedia?await store.getMedia(id):find(await getState(),id);if(!m?.cleanup?.length||m.hold||m.legalHold)return;const pending=m.cleanup;await cleanKeys(pending);await txn(s=>{const a=find(s,id);a.cleanup=(a.cleanup||[]).filter(k=>!pending.some(v=>k.key===v.key&&k.generation===v.generation));if(!a.cleanup.length&&!a.sourceKey)delete a.cleanupDueAt})}
  async function processUpload(m,token,bytes,staff){
    const writes=[];let result,committed=false
    try{
      const gen=await storage.put(m.sourceKey,bytes,'application/octet-stream');const scanResult=await scanner(bytes);let stage='quarantine',variants={},aliases={}
      if(scanResult==='clean'||(storage.mode==='preview'&&scanResult==='preview-only')){({variants,aliases}=await writeVariants(bytes,m,storage,writes,token));stage='review'}else if(scanResult==='infected')stage='failed'
      result=await txn(s=>{const a=find(s,m.id);if(a.lease!==token)fail(409,'superseded','The upload is no longer active.');Object.assign(a,{sourceGeneration:gen,scan:stage==='quarantine'?'unavailable':scanResult,stage,variants,aliases,rev:a.rev+1,updatedAt:iso(),lease:null,leaseUntil:0});if(stage!=='quarantine'){a.cleanup??=[];a.cleanup.push({key:m.sourceKey,generation:gen});a.cleanupDueAt=iso();a.sourceKey=null};audit(s,staff,stage,a.id,iso());return publicRecord(a)});committed=true
      if(result.stage!=='quarantine')await purge(m.id)
      if(result.stage==='failed')fail(415,'unsafe_image','The image did not pass safety checks.');return result
    }catch(e){if(!committed){await txn(s=>{const a=find(s,m.id);if(Object.values(a.variants||{}).some(v=>v.key.startsWith(`clean/${m.id}/${token}/`)))return; // an ambiguous commit may already have made these the current derivatives
      a.cleanup??=[];for(const k of partialKeys(m,token))if(!a.cleanup.some(x=>x.key===k.key))a.cleanup.push(k);a.cleanupDueAt=iso();if(a.lease===token){Object.assign(a,{lease:null,leaseUntil:0,stage:e instanceof MediaError&&e.status===415?'failed':'quarantine',rev:a.rev+1,updatedAt:iso()});audit(s,staff,a.stage,a.id,iso())}else if(['deleted','withdrawn'].includes(a.stage)&&m.sourceKey&&!a.cleanup.some(k=>k.key===m.sourceKey)){a.cleanup.push({key:m.sourceKey})}});await purge(m.id)}throw e}
  }
  router.use(BASE,(req,res,next)=>{cache(res);next()},requireStaff,allowed(roles.team))
  router.get(BASE,async(req,res)=>{
    keys(req.query,['limit','cursor']);const limit=Number(req.query.limit??25);if(!Number.isSafeInteger(limit)||limit<1||limit>50)fail(422,'invalid_limit','Use a page size of 1 to 50.')
    let after=null;if(req.query.cursor){try{const c=Buffer.from(req.query.cursor,'base64url').toString();after=JSON.parse(c);if(!Array.isArray(after)||after.length!==2||!/^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(after[0])||!idPattern.test(after[1]))throw Error()}catch{fail(422,'invalid_cursor','Invalid media page cursor.')}}
    const list=store.listMedia?await store.listMedia(limit+1,after):Object.values((await getState())?.media||{}).filter(m=>m.stage!=='deleted'&&(!after||m.createdAt<after[0]||(m.createdAt===after[0]&&m.id<after[1]))).sort((a,b)=>b.createdAt.localeCompare(a.createdAt)||b.id.localeCompare(a.id)).slice(0,limit+1)
    const page=list.slice(0,limit),last=page.at(-1);res.json({items:page.map(safeDTO),...(list.length>limit?{nextCursor:Buffer.from(JSON.stringify([last.createdAt,last.id])).toString('base64url')}:{})})
  })
  router.get(`${BASE}/:id`,async(req,res)=>res.json(safeDTO(await asset(req.params.id))))
  router.post(`${BASE}/uploads`,requireCsrf,allowed(roles.ingest),async(req,res)=>limited(async()=>{
    const r=await uploadParts(req,res,multipart,maxUploadBytes),format=checkedImage(r.file,maxUploadBytes),b=r.body;keys(b,['uploadId','alt','caption','folder']);if(typeof b.uploadId!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(b.uploadId))fail(422,'upload_id','Provide a random v4 upload UUID.')
    const alt=text(b.alt,240,true),caption=text(b.caption??'',600),folder=text(b.folder??'',80);const bytes=r.file.buffer;await imageMeta(bytes,format);const digest=sha(bytes),fingerprint=sha(JSON.stringify([digest,alt,caption,folder])),id=`m_${sha(`${req.staff.uid}\0${b.uploadId.toLowerCase()}`).slice(0,32)}`,token=randomUUID()
    const m=await txn(s=>{recheckSession(s,req,clock());let a=s.media[id];if(a){if(a.fingerprint!==fingerprint)fail(409,'upload_conflict','The upload ID is already bound to different content.');if(a.stage!=='quarantine'||(a.lease&&a.leaseUntil>clock()))return {...publicRecord(a),done:true}}else{s.media[id]=a={id,kind:'image',createdAt:iso(),updatedAt:iso(),owner:req.staff.uid,submittedBy:req.staff.uid,rev:1,alt,caption,folder,fingerprint,format,cleanupDueAt:new Date(clock()+WEEK).toISOString(),sourceKey:`quarantine/${id}/${digest}`,scan:'pending',stage:'quarantine',rights:'pending',scope:[],aliases:{},variants:{},listed:true};audit(s,req.staff,'upload',id,iso())}claim(a,token,clock());return {...a}})
    if(m.done){delete m.done;return res.status(202).json(m)}res.status(202).json(await processUpload(m,token,bytes,req.staff))
  }))
  async function sendBytes(req,res,m,v){const spec=rendition(m,v);if(!spec||!validMediaObjectKey(spec.key)||!spec.key.startsWith(`clean/${m.id}/`))missing();if(req.get('range'))fail(416,'range_not_supported','Partial image requests are not supported.');const bytes=await storage.get(spec.key,spec.generation);if(bytes.length!==spec.bytes||sha(bytes)!==spec.checksum)fail(503,'unavailable','Media is temporarily unavailable.');res.set({'Content-Type':spec.mime,'Content-Length':String(bytes.length),'Content-Disposition':'inline','Accept-Ranges':'none'});res.end(req.method==='HEAD'?undefined:bytes)}
  router.get(`${BASE}/:id/preview`,async(req,res)=>{const m=await asset(req.params.id);if(!['review','approved','rejected'].includes(m.stage))missing();await sendBytes(req,res,m,'display')})
  router.get('/m/:id/:variant',async(req,res)=>{cache(res);const {id,variant}=req.params;if(!idPattern.test(id)||!variantPattern.test(variant)||Object.keys(req.query).length)missing();const state=store.readMediaDelivery?await store.readMediaDelivery(id):await getState(),m=find(state,id);if(!uses(state,id,getReleasedItems,clock(),true))missing();await sendBytes(req,res,m,variant)})
  const action=async(req,res)=>{
    if(Number(req.get('content-length'))>8192||req.rawBody?.length>8192)fail(413,'body_size','Media action payload exceeds 8 KiB.')
    const id=req.params.id,act=req.method==='DELETE'?'safe-delete':req.params.action,b=req.body,staff=req.staff
    if(!['submit-review','approve','reject','withdraw','safe-delete','record-consent','retry-processing','edit'].includes(act))missing()
    permitted(staff,act==='record-consent'?['super']:['approve','reject'].includes(act)?roles.review:act==='withdraw'?roles.team:roles.ingest)
    const allowedFields={approve:['scope','rights','reviewed','rightsEnd','consentCaseId'],'record-consent':['scope','rights','verified','rightsEnd','consentCaseId'],edit:['alt','caption','folder']}[act]||[];keys(b,['expectedRev',...allowedFields]);
    if(act==='retry-processing'){return limited(async()=>{const token=randomUUID();const m=await txn(s=>{recheckSession(s,req,clock());const a=find(s,id);checkRev(a,b);stageIs(a,'quarantine');if(a.lease&&a.leaseUntil>clock())fail(409,'busy','This upload is processing.');if(!a.sourceKey)fail(409,'retry_upload','Resend the original upload.');claim(a,token,clock());return {...a}});const bytes=await storage.get(m.sourceKey,m.sourceGeneration);res.json(await processUpload(m,token,bytes,staff))})}
    const outcome=await txn(s=>{recheckSession(s,req,clock());const m=find(s,id);checkRev(m,b)
      if(act==='edit'){stageIs(m,'review','rejected');if(Object.hasOwn(b,'alt'))m.alt=text(b.alt,240,true);if(Object.hasOwn(b,'caption'))m.caption=text(b.caption,600);if(Object.hasOwn(b,'folder'))m.folder=text(b.folder,80)}
      if(act==='submit-review'){stageIs(m,'review','rejected');if(!rendition(m,'display'))fail(409,'not_processed','Processing must finish first.');m.stage='review'}
      if(act==='record-consent'){stageIs(m,'review','rejected');if(b.verified!==true||!['adult-approved','guardian-verified'].includes(b.rights)||typeof b.consentCaseId!=='string'||!/^case_[a-zA-Z0-9_-]{6,64}$/.test(b.consentCaseId))fail(422,'invalid_consent','Provide the verified private case reference, rights, scope and expiry.');m.consent={assetId:id,caseId:b.consentCaseId,scope:exactScope(b.scope),rights:b.rights,endsAt:endDate(b.rightsEnd,clock(),true),verifiedBy:staff.uid,verifiedRole:staff.role,verifiedAt:iso()}}
      if(['edit','submit-review'].includes(act))m.submittedBy=staff.uid
      if(act==='approve'){stageIs(m,'review');if(!m.submittedBy||[m.owner,m.submittedBy].includes(staff.uid))fail(403,'independent_review','A different authorized reviewer must approve this image.');if(!rendition(m,'display')||!(m.scan==='clean'||(storage.mode==='preview'&&m.scan==='preview-only')))fail(409,'not_processed','A clean, processed image is required.');if(!m.alt||b.reviewed!==true||!['campus-owned','adult-approved','guardian-verified'].includes(b.rights))fail(422,'review_required','Confirm the visual and rights review.');const scope=exactScope(b.scope),ends=endDate(b.rightsEnd,clock(),b.rights!=='campus-owned');if(b.rights!=='campus-owned'){const c=m.consent;if(!c||c.caseId!==b.consentCaseId||c.rights!==b.rights||c.assetId!==id||scope.some(k=>!c.scope.includes(k))||Date.parse(c.endsAt)<Date.parse(ends))fail(422,'consent_required','Verified asset-specific consent must cover every selected use and its expiry.');m.consentCaseId=c.caseId}else if(b.consentCaseId||m.consent)fail(422,'rights_mismatch','Use the verified identifying-media rights.');Object.assign(m,{rights:b.rights,rightsEnd:ends,scope,reviewer:staff.uid,reviewerRole:staff.role,reviewedAt:iso(),stage:'approved'})}
      if(act==='reject'){stageIs(m,'review');m.stage='rejected'}
      if(act==='withdraw'||act==='safe-delete'){
        if(act==='safe-delete'&&(m.hold||m.legalHold))fail(409,'media_hold','This asset is on hold. Withdraw it to stop public access.');if(act==='safe-delete'&&uses(s,id,getReleasedItems,clock(),false))fail(409,'in_use','Remove the asset from live releases or withdraw it for privacy first.');if(act==='withdraw'&&m.stage==='deleted')missing()
        m.cleanupDueAt=iso();m.cleanup??=[];m.cleanup.push(...partialKeys(m,m.lease),...Object.values(m.variants).map(({key,generation})=>({key,generation})));if(m.sourceKey)m.cleanup.push({key:m.sourceKey,...(m.sourceGeneration?{generation:m.sourceGeneration}:{})});Object.assign(m,{stage:act==='withdraw'?'withdrawn':'deleted',rights:'withdrawn',listed:act!=='safe-delete',scope:[],variants:{},aliases:{},sourceKey:null,lease:null,alt:'',caption:'',folder:''});delete m.consent;delete m.consentCaseId
      }
      m.updatedAt=iso();m.rev++;audit(s,staff,act,id,m.updatedAt);return publicRecord(m)
    });if(['withdraw','safe-delete'].includes(act))await purge(id);res.json(outcome)
  }
  const parseAction=express.json({limit:'8kb',strict:true});router.post(`${BASE}/:id/actions/:action`,requireCsrf,parseAction,action);router.delete(`${BASE}/:id`,requireCsrf,parseAction,action)
  router.use([BASE,'/m'],(req,res)=>{cache(res);res.status(404).json({code:'not_found',message:'Media is unavailable.'})})
  router.use((err,req,res,next)=>{if(res.headersSent||!req.path.startsWith(BASE)&&!req.path.startsWith('/m/'))return next(err);cache(res);const e=err instanceof MediaError?err:err.type==='entity.parse.failed'?new MediaError(400,'invalid_json','Invalid JSON.'):err.type==='entity.too.large'?new MediaError(413,'body_size','Request is too large.'):new MediaError(503,'unavailable','Media is temporarily unavailable.');res.status(e.status).json({code:e.code,message:e.message,requestId:req.apiRequestId||randomUUID()})})
  return router
}
