import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const projectRoot = fileURLToPath(new URL('../', import.meta.url))
const firebaseCli = fileURLToPath(
  new URL('../node_modules/firebase-tools/lib/bin/firebase.js', import.meta.url),
)

const result = spawnSync(
  process.execPath,
  [
    firebaseCli,
    'emulators:exec',
    '--config',
    'firebase.auth-isolated.json',
    '--project',
    'demo-team-86-todo',
    '--only',
    'auth,firestore',
    'npm run test:auth',
  ],
  {
    cwd: projectRoot,
    env: {
      ...process.env,
      FIRESTORE_TEST_PORT: '8182',
      VITE_FIREBASE_AUTH_EMULATOR_PORT: '9399',
      VITE_FIREBASE_FIRESTORE_EMULATOR_PORT: '8182',
    },
    stdio: 'inherit',
  },
)

if (result.error) {
  throw result.error
}

process.exitCode = result.status ?? 1
