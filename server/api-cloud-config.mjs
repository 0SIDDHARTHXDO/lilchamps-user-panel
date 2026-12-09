// Read Firebase's platform-provided identity or explicit non-reserved operator settings.
// Conflicting identifiers must never silently select a second database or bucket.
export function cloudIdentity(env=process.env) {
  let platform={}
  if(env.FIREBASE_CONFIG){try{platform=JSON.parse(env.FIREBASE_CONFIG)}catch{throw Error('Invalid Firebase platform configuration')}}
  function one(label,values){const options=[...new Set(values.filter(Boolean))];if(options.length!==1)throw Error(`Missing or conflicting ${label}`);return options[0]}
  const projectId=one('Firebase project',[env.SCHOOL_PROJECT_ID,env.FIREBASE_PROJECT_ID,env.GCLOUD_PROJECT,env.GOOGLE_CLOUD_PROJECT,platform.projectId])
  const bucketName=one('Firebase bucket',[env.SCHOOL_STORAGE_BUCKET,env.FIREBASE_STORAGE_BUCKET,platform.storageBucket])
  return {projectId,bucketName}
}
