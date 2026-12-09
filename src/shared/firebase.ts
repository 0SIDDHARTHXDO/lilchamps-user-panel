import { getApps, initializeApp } from 'firebase/app'

// Firebase web identifiers are public. Database access stays behind the school API.
export const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY || 'AIzaSyDj9Z_QPGF79-KFkD1tquOS79Nn4DhD3NY',
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN || 'lilchamps-2c3d5.firebaseapp.com',
  databaseURL: import.meta.env.VITE_FIREBASE_DATABASE_URL || 'https://lilchamps-2c3d5-default-rtdb.firebaseio.com',
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID || 'lilchamps-2c3d5',
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET || 'lilchamps-2c3d5.firebasestorage.app',
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID || '891462944991',
  appId: import.meta.env.VITE_FIREBASE_APP_ID || '1:891462944991:web:96b103c33d120e3c88c16a'
}
export function schoolFirebase(name: string) {
  return getApps().find(app => app.name === name) ?? initializeApp(firebaseConfig, name)
}
