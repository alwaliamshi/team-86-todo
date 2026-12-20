import { getApps, initializeApp, type FirebaseOptions } from 'firebase/app'

const requiredEnvironmentVariables = {
  VITE_FIREBASE_API_KEY: import.meta.env.VITE_FIREBASE_API_KEY,
  VITE_FIREBASE_AUTH_DOMAIN: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  VITE_FIREBASE_PROJECT_ID: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  VITE_FIREBASE_STORAGE_BUCKET: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
  VITE_FIREBASE_MESSAGING_SENDER_ID:
    import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  VITE_FIREBASE_APP_ID: import.meta.env.VITE_FIREBASE_APP_ID,
}

const missingEnvironmentVariables = Object.entries(
  requiredEnvironmentVariables,
)
  .filter(([, value]) => typeof value !== 'string' || value.trim() === '')
  .map(([name]) => name)

if (missingEnvironmentVariables.length > 0) {
  throw new Error(
    `Missing Firebase environment variables: ${missingEnvironmentVariables.join(', ')}. Add them to .env.local.`,
  )
}

const firebaseConfig: FirebaseOptions = {
  apiKey: requiredEnvironmentVariables.VITE_FIREBASE_API_KEY,
  authDomain: requiredEnvironmentVariables.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: requiredEnvironmentVariables.VITE_FIREBASE_PROJECT_ID,
  storageBucket: requiredEnvironmentVariables.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId:
    requiredEnvironmentVariables.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: requiredEnvironmentVariables.VITE_FIREBASE_APP_ID,
}

export const firebaseApp =
  getApps().find((app) => app.name === '[DEFAULT]') ??
  initializeApp(firebaseConfig)
