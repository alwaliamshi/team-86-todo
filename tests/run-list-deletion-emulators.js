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
    'firebase.list-deletion.json',
    '--project',
    'demo-team-86-todo',
    '--only',
    'auth,firestore,functions',
    'npm run test:list-deletion:unit',
  ],
  {
    cwd: projectRoot,
    env: {
      ...process.env,
      LIST_DELETION_USE_EMULATORS: 'true',
      FIRESTORE_TEST_PORT: '8081',
      VITE_FIREBASE_AUTH_EMULATOR_PORT: '9199',
      VITE_FIREBASE_FIRESTORE_EMULATOR_PORT: '8081',
      VITE_FIREBASE_FUNCTIONS_EMULATOR_PORT: '5002',
    },
    stdio: 'inherit',
  },
)

if (result.error) {
  throw result.error
}

process.exitCode = result.status ?? 1
