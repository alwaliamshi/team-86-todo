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
    'firebase.rules-isolated.json',
    '--project',
    'demo-team-86-todo',
    '--only',
    'firestore',
    'npm run test:rules:unit',
  ],
  {
    cwd: projectRoot,
    env: { ...process.env, FIRESTORE_TEST_PORT: '8081' },
    stdio: 'inherit',
  },
)

if (result.error) {
  throw result.error
}

process.exitCode = result.status ?? 1
