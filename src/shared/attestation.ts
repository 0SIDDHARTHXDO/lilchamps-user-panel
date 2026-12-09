import { schoolFirebase } from './firebase'
let provider: Promise<import('firebase/app-check').AppCheck> | undefined
export async function publicAttestationHeaders(): Promise<Record<string,string>> {
  const siteKey = import.meta.env.VITE_RECAPTCHA_ENTERPRISE_SITE_KEY
  if (!siteKey) return {}
  const lib = await import('firebase/app-check')
  provider ??= (async () => {
    const app = schoolFirebase('school-public')
    return lib.initializeAppCheck(app,{provider:new lib.ReCaptchaEnterpriseProvider(siteKey),isTokenAutoRefreshEnabled:true})
  })()
  const { token } = await lib.getToken(await provider)
  return {'X-Firebase-AppCheck':token}
}
