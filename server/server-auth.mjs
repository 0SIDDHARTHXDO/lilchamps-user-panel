// Hosted password authentication is deliberately separate from Firebase Authentication.
// Only the staff deployment receives credential environment variables. The public
// deployment shares the server store, never a password or its environment hash.
import {isIP} from 'node:net'
import {digest, fail} from './api-store.mjs'

export const ADMIN_UID='school-admin'
const HASH=/^[A-Za-z0-9_-]{16,128}:[a-fA-F0-9]{128}$/
export const validPasswordHash=value=>typeof value==='string'&&HASH.test(value)
const unavailable=()=>fail(503,'NOT_READY','This service is not configured or is temporarily unavailable.')
export function validatePasswordStore(store){
  if(!store||typeof store.read!=='function'||typeof store.transaction!=='function'||store.directory)throw Error('Hosted password authentication requires a server store with atomic transactions')
  return store
}
export function validateAdminCredentials({email,passwordHash}){
  if(typeof email!=='string'||email.length>254||!/^\S+@[^\s@]+\.[^\s@]+$/.test(email)||typeof passwordHash!=='string'||!HASH.test(passwordHash))throw Error('Configure SCHOOL_ADMIN_EMAIL and a valid SCHOOL_ADMIN_PASSWORD_HASH on the staff project')
  const [salt,encoded]=passwordHash.split(':')
  return {email:email.trim().toLowerCase(),passwordHash:`${salt}:${encoded.toLowerCase()}`}
}
function authState(s){
  const map=value=>value!==null&&typeof value==='object'&&!Array.isArray(value)
  if(s?.schemaVersion!==1||s.settings?.preview!==false||![s.staff,s.sessions,s.limits].every(map)||typeof s.digestKey!=='string'||!/^[\w-]{43,128}$/.test(s.digestKey))unavailable()
  return s
}
export async function syncAdminCredentials(store,{email,passwordHash,uid=ADMIN_UID,name='School administrator'}){
  validatePasswordStore(store)
  const credentials=validateAdminCredentials({email,passwordHash})
  if(uid!==ADMIN_UID)throw Error('Unexpected hosted administrator UID')
  return store.transaction(async state=>{
    const s=authState(state),previous=s.staff[uid]
    if(previous&&(previous.uid!==uid||!Number.isSafeInteger(previous.roleVersion)||previous.roleVersion<1||typeof previous.active!=='boolean'||!['super','content','media','admission'].includes(previous.role)))throw Error('Invalid administrator membership metadata')
    if(Object.values(s.staff).some(u=>u.uid!==uid&&u.email?.toLowerCase()===credentials.email))throw Error('Administrator email conflicts with an existing account')
    const changed=!previous||previous.email!==credentials.email||previous.passwordHash!==credentials.passwordHash
    if(changed){
      s.staff[uid]={...previous,uid,name:previous?.name||name,role:previous?.role||'super',active:previous?.active??true,roleVersion:(previous?.roleVersion||0)+1,...credentials}
      // A changed bootstrap credential is a security boundary for every active
      // session, not just the process which noticed the environment change.
      for(const key of Object.keys(s.sessions))delete s.sessions[key]
    }
    return {state:s,result:{uid,changed}}
  })
}
export function requestNetworkAddress(req,{vercel=false}={}){
  // Vercel overwrites x-forwarded-for at ingress. Never trust a caller-supplied
  // forwarding header in preview, emulators, or a non-Vercel Express deployment.
  const address=vercel?req.get('x-forwarded-for'):req.socket?.remoteAddress
  const value=typeof address==='string'?address.trim():''
  if(!isIP(value))unavailable()
  return value
}
export async function consumePasswordLoginAttempt(store,{email,ip,now,emailLimit=10,networkLimit=30,windowMs=600000}){
  validatePasswordStore(store)
  return store.transaction(async state=>{
    const s=authState(state)
    for(const [key,v] of Object.entries(s.limits))if(v.until<=now)delete s.limits[key]
    const keys=[['email',email,emailLimit],['network',ip,networkLimit]]
      .map(([kind,value,max])=>({key:'login-'+digest(s.digestKey,`login:${kind}:${value}`),max}))
    if(Object.keys(s.limits).length+keys.filter(v=>!Object.hasOwn(s.limits,v.key)).length>8192)unavailable()
    let allowed=true
    for(const {key,max} of keys){
      const v=s.limits[key]||{n:0,until:now+windowMs}
      if(!Number.isSafeInteger(v.n)||v.n<0||!Number.isFinite(v.until))unavailable()
      v.n=Math.min(v.n+1,max+1)
      if(v.n>max)allowed=false
      s.limits[key]=v
    }
    // Return rather than throw: failed/blocked attempts must commit across
    // instances, including a login with a nonexistent email or wrong password.
    return {state:s,result:allowed}
  })
}
