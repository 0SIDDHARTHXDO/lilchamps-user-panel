import { copyFile, mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { fileURLToPath, pathToFileURL } from 'node:url'
import path from 'node:path'

const hash=b=>createHash('sha256').update(b).digest('hex')
export async function finishVercel(root,{check=false}={}) {
  const p=(...parts)=>path.join(root,...parts)
  const panel=JSON.parse(await readFile(p('panel.json'),'utf8'))
  if(!['public','staff'].includes(panel.panel))throw Error('Invalid panel manifest')
  const client=await readFile(p('dist/client/.vite/manifest.json'))
  const manifest=JSON.parse(client)
  const entries=Object.values(manifest).filter(v=>v.isEntry)
  if(entries.length!==1||!manifest[panel.entry])throw Error('Build must contain exactly this panel entry')
  if(!check){
    await mkdir(p('dist/ssr'),{recursive:true})
    await writeFile(p('dist/ssr/client-entries.json'),client)
    if(panel.panel==='public')for(const name of ['nunito','manrope'])await copyFile(p(`node_modules/@fontsource-variable/${name}/LICENSE`),p(`dist/client/assets/${name}-OFL.txt`))
    await mkdir(p('vercel-static'),{recursive:true})
    await writeFile(p('vercel-static/.gitkeep'),'')
  }
  if(!(await readFile(p('dist/ssr/client-entries.json'))).equals(client))throw Error('Client and runtime manifests differ')
  if(panel.panel==='public')await readFile(p('dist/ssr/entry-server.js'))
  const files={}
  async function walk(rel){
    for(const e of await readdir(p(rel),{withFileTypes:true})){
      const name=rel+'/'+e.name
      if(e.isSymbolicLink())throw Error('Linked build inputs are not permitted')
      if(e.isDirectory())await walk(name)
      else if(e.isFile())files[name]=hash(await readFile(p(name)))
    }
  }
  for(const rel of ['dist','api','runtime','server','src','public','.school-photos'])await walk(rel)
  if(panel.panel==='public')await walk('config')
  for(const rel of ['package.json','package-lock.json','panel.json','vite.config.ts','vercel.json','database.rules.json','database.seed.json'])files[rel]=hash(await readFile(p(rel)))
  const index=p('.vercel-build.json')
  if(check){
    const previous=JSON.parse(await readFile(index,'utf8'))
    if(JSON.stringify(previous)!==JSON.stringify(files))throw Error('Build is outdated. Run npm run build.')
  }else await writeFile(index,JSON.stringify(files))
  console.log(`${panel.folder}: Vercel build verified; ${Object.keys(files).length} runtime/build files. No deployment performed.`)
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href){
  await finishVercel(fileURLToPath(new URL('../',import.meta.url)),{check:process.argv.includes('--check')})
}
