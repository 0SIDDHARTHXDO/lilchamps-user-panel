import express from 'express'
import {createApp,createPanelBoundary} from './app.mjs'

// Logs retain the actionable failure while the public response exposes only a
// stable, non-secret diagnostic category.
function unavailable(res,error,stage){
  if(error)console.error('[lil-champs] '+stage+' failed:',error)
  const message=String(error?.message||error||'')
  const code=error?.code==='NOT_READY'?'DATABASE_SEED_REQUIRED'
    :/FIREBASE_SERVICE_ACCOUNT_JSON/.test(message)?'SERVICE_ACCOUNT_JSON'
    :/Service account/.test(message)?'SERVICE_ACCOUNT_MISMATCH'
    :/(Missing or conflicting|FIREBASE_CONFIG|RTDB (project|URL|storage bucket|runtime))/.test(message)?'FIREBASE_IDENTITY'
    :/SITE_ORIGIN/.test(message)?'SITE_ORIGIN'
    :/ADMIN_ORIGIN/.test(message)?'ADMIN_ORIGIN'
    :/(Pinned panel|Split entries)/.test(message)?'ORIGIN_PAIR'
    :/(credential|access token|invalid_grant|ENOTFOUND|ECONN|ETIMEDOUT)/i.test(message)?'FIREBASE_UNAVAILABLE'
    :/(hosted|panel|password|administrator)/i.test(message)?'HOSTED_CONFIGURATION'
    :'RUNTIME_STARTUP'
  res.set('Cache-Control','private, no-store').status(503).json({message:'The school website is temporarily unavailable.',code})
}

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
    }catch(error){unavailable(res,error,'configuration')}
  })
  handler.use(async(req,res,next)=>{
    if(!initialization){
      initialization=Promise.resolve().then(()=>createApplication({cloud:true,panel:panel??env.SCHOOL_PANEL,env}))
      initialization.catch(()=>{initialization=undefined})
    }
    try{const app=await initialization;return app(req,res,next)}
    catch(error){if(!res.headersSent)unavailable(res,error,'initialization');else res.end()}
  })
  return handler
}
export const handler=createVercelHandler()
export default handler
