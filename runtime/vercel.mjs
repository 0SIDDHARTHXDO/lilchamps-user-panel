import express from 'express'
import {createApp,createPanelBoundary} from './app.mjs'

// Each exported repository supplies a code-pinned panel. The environment may
// confirm that pin, never change it into the other Vercel project's authority.
export function createVercelHandler({panel,env=process.env,createApplication=createApp}={}){
  if(panel!==undefined&&!['public','staff'].includes(panel))throw Error('Invalid Vercel panel pin')
  const handler=express();handler.disable('x-powered-by')
  let initialization
  handler.use((req,res,next)=>{
    try{
      const fixed=panel??env.SCHOOL_PANEL,mode=env.SCHOOL_MODE||'production'
      if(env.SCHOOL_BACKEND!=='realtime'||!['production','staging','emulator'].includes(mode)||!['public','staff'].includes(fixed)||env.SCHOOL_PANEL&&env.SCHOOL_PANEL!==fixed)throw Error('Invalid hosted runtime configuration')
      if(env.SCHOOL_ADMIN_PASSWORD)throw Error('Plaintext password environment variables are not supported')
      if(fixed==='public'&&(env.SCHOOL_ADMIN_EMAIL||env.SCHOOL_ADMIN_PASSWORD_HASH))throw Error('Public project must not possess administrator credentials')
      createPanelBoundary({siteOrigin:env.SITE_ORIGIN,adminOrigin:env.ADMIN_ORIGIN,mode,panel:fixed})(req,res,next)
    }catch{res.set('Cache-Control','private, no-store').status(503).json({message:'The school website is temporarily unavailable.'})}
  })
  handler.use(async(req,res,next)=>{
    if(!initialization){
      initialization=Promise.resolve().then(()=>createApplication({cloud:true,panel:panel??env.SCHOOL_PANEL,env}))
      initialization.catch(()=>{initialization=undefined})
    }
    try{const app=await initialization;return app(req,res,next)}
    catch{if(!res.headersSent)res.set('Cache-Control','private, no-store').status(503).json({message:'The school website is temporarily unavailable.'});else res.end()}
  })
  return handler
}
export const handler=createVercelHandler()
export default handler
