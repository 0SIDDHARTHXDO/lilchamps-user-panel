// Server-only RTDB identity validation. No ADC, credential files, Firebase Auth,
// or browser configuration is accepted by this backend.
export const REALTIME_PROJECT = Object.freeze({
  projectId: 'lilchamps-2c3d5',
  databaseURL: 'https://lilchamps-2c3d5-default-rtdb.firebaseio.com',
  bucketName: 'lilchamps-2c3d5.firebasestorage.app'
});
export function loopbackHost(value) {
  if (typeof value !== 'string' || !/^(localhost|127\.0\.0\.1|\[::1\]):[1-9]\d{0,4}$/.test(value)) return false;
  return Number(value.slice(value.lastIndexOf(':') + 1)) <= 65535;
}
export function realtimeIdentity(env = process.env) {
  let platform = {};
  if (env.FIREBASE_CONFIG) {
    try { platform = JSON.parse(env.FIREBASE_CONFIG); } catch { throw Error('FIREBASE_CONFIG must be inline JSON'); }
  }
  const one = (label, values) => {
    const found = [...new Set(values.filter(Boolean))];
    if (found.length !== 1) throw Error(`Missing or conflicting ${label}`);
    return found[0];
  };
  return {
    projectId: one('RTDB project', [env.FIREBASE_PROJECT_ID, env.SCHOOL_PROJECT_ID, env.GCLOUD_PROJECT, env.GOOGLE_CLOUD_PROJECT, platform.projectId]),
    databaseURL: one('RTDB URL', [env.FIREBASE_DATABASE_URL, env.SCHOOL_DATABASE_URL, platform.databaseURL]),
    bucketName: one('RTDB storage bucket', [env.FIREBASE_STORAGE_BUCKET, env.SCHOOL_STORAGE_BUCKET, platform.storageBucket])
  };
}
export function validateRealtimeConfig({ mode, projectId, databaseURL, bucketName }, env = process.env) {
  if (!['production', 'staging', 'emulator'].includes(mode) || typeof projectId !== 'string' || !/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(projectId)) throw Error('Explicit RTDB mode and project are required');
  if (![`${projectId}.appspot.com`, `${projectId}.firebasestorage.app`].includes(bucketName)) throw Error('RTDB bucket must belong to the same project');
  let url;
  try { url = new URL(databaseURL); } catch { throw Error('Invalid RTDB database URL'); }
  if (url.username || url.password || url.search || url.hash || url.pathname !== '/' || ![url.origin, url.origin + '/'].includes(databaseURL)) throw Error('RTDB URL must be a database origin');
  let platform = {};
  if (env.FIREBASE_CONFIG) {
    try { platform = JSON.parse(env.FIREBASE_CONFIG); } catch { throw Error('FIREBASE_CONFIG must be inline JSON'); }
  }
  for (const value of [env.FIREBASE_PROJECT_ID, env.SCHOOL_PROJECT_ID, env.GCLOUD_PROJECT, env.GOOGLE_CLOUD_PROJECT, platform.projectId]) if (value && value !== projectId) throw Error('RTDB runtime project mismatch');
  for (const value of [env.FIREBASE_STORAGE_BUCKET, env.SCHOOL_STORAGE_BUCKET, platform.storageBucket]) if (value && value !== bucketName) throw Error('RTDB runtime bucket mismatch');
  for (const value of [env.FIREBASE_DATABASE_URL, env.SCHOOL_DATABASE_URL, platform.databaseURL]) if (value && value.replace(/\/$/, '') !== url.origin) throw Error('RTDB runtime database mismatch');
  if (mode === 'emulator') {
    if (!projectId.startsWith('demo-') || !loopbackHost(env.FIREBASE_DATABASE_EMULATOR_HOST) || !loopbackHost(env.FIREBASE_STORAGE_EMULATOR_HOST) || url.protocol !== 'http:' || url.host !== env.FIREBASE_DATABASE_EMULATOR_HOST || env.STORAGE_EMULATOR_HOST && env.STORAGE_EMULATOR_HOST !== `http://${env.FIREBASE_STORAGE_EMULATOR_HOST}` || env.FIREBASE_SERVICE_ACCOUNT_JSON || env.GOOGLE_APPLICATION_CREDENTIALS) throw Error('Emulator mode requires a demo project, loopback RTDB/storage endpoints, and no cloud credentials');
    for (const [key, value] of Object.entries(env)) if (value && key.endsWith('_EMULATOR_HOST') && !['FIREBASE_DATABASE_EMULATOR_HOST', 'FIREBASE_STORAGE_EMULATOR_HOST', 'STORAGE_EMULATOR_HOST'].includes(key)) throw Error('Unrelated emulators are forbidden for RTDB');
    return { mode, projectId, databaseURL: url.origin, bucketName };
  }
  if (projectId.startsWith('demo-') || url.protocol !== 'https:' || url.port || ![`${projectId}-default-rtdb.firebaseio.com`, `${projectId}.firebaseio.com`].includes(url.hostname)) throw Error('Cloud RTDB URL must be the project default database');
  if (Object.entries(env).some(([key, value]) => value && (key.endsWith('_EMULATOR_HOST') || ['FIREBASE_EMULATOR_HUB', 'FUNCTIONS_EMULATOR', 'FIREBASE_APPCHECK_DEBUG_TOKEN'].includes(key)))) throw Error('Emulator/debug configuration is forbidden in cloud mode');
  let serviceAccount;
  try { serviceAccount = JSON.parse(env.FIREBASE_SERVICE_ACCOUNT_JSON); } catch { throw Error('FIREBASE_SERVICE_ACCOUNT_JSON must contain an inline service account'); }
  if (serviceAccount?.type !== 'service_account' || serviceAccount.project_id !== projectId || typeof serviceAccount.client_email !== 'string' || !serviceAccount.client_email.endsWith(`@${projectId}.iam.gserviceaccount.com`) || typeof serviceAccount.private_key !== 'string' || !/^-----BEGIN PRIVATE KEY-----\n[\s\S]+\n-----END PRIVATE KEY-----\n?$/.test(serviceAccount.private_key)) throw Error('Service account must match the RTDB project and contain a private key');
  return { mode, projectId, databaseURL: url.origin, bucketName, serviceAccount };
}
