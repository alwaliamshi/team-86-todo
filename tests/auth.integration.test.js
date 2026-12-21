import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import http from 'node:http'
import https from 'node:https'
import { after, afterEach, before, test } from 'node:test'
import {
  createUserWithEmailAndPassword,
} from 'firebase/auth'
import {
  doc,
  getDoc,
  Timestamp,
  updateDoc,
} from 'firebase/firestore'
import { createServer } from 'vite'

const demoProjectId = 'demo-team-86-todo'
const testRunId = randomUUID()
const testPassword = 'LocalTestPass-123!'
const authEmulatorPort = Number(
  process.env.VITE_FIREBASE_AUTH_EMULATOR_PORT ?? 9099,
)
const firestoreEmulatorPort = Number(
  process.env.VITE_FIREBASE_FIRESTORE_EMULATOR_PORT ?? 8080,
)
const nativeFetch = globalThis.fetch
const nativeHttpRequest = http.request
const nativeHttpGet = http.get
const nativeHttpsRequest = https.request
const nativeHttpsGet = https.get
const localEmulatorHosts = new Set(['127.0.0.1', 'localhost'])

let server
let auth
let db
let authService

// This guards Fetch and Node HTTP(S); it is not an OS-level sandbox and does
// not intercept raw sockets, worker processes, or other future transports.
function installLocalNetworkGuard() {
  function assertLocalUrl(url) {
    if (!localEmulatorHosts.has(url.hostname)) {
      throw new Error('Blocked a non-emulator network request in auth tests.')
    }
  }

  function getNodeRequestUrl(args, defaultProtocol) {
    const [input] = args
    if (input instanceof URL) {
      return new URL(input.href)
    }
    if (typeof input === 'string' && /^[a-z][a-z\d+.-]*:\/\//i.test(input)) {
      return new URL(input)
    }

    const options =
      args.find((argument) => typeof argument === 'object' && argument !== null) ??
      {}
    const authority = options.hostname ?? options.host
    if (typeof authority !== 'string' || authority.length === 0) {
      throw new Error('Blocked a network request with an unverifiable destination.')
    }

    const requestUrl = new URL(`${options.protocol ?? defaultProtocol}//${authority}`)
    if (options.port && !requestUrl.port) {
      requestUrl.port = String(options.port)
    }
    return requestUrl
  }

  globalThis.fetch = async (input, init) => {
    const requestUrl = new URL(
      typeof input === 'string' || input instanceof URL ? input : input.url,
    )
    assertLocalUrl(requestUrl)

    const response = await nativeFetch(input, { ...init, redirect: 'manual' })
    if (response.status >= 300 && response.status < 400) {
      throw new Error('Blocked an HTTP redirect in auth tests.')
    }
    return response
  }

  http.request = function (...args) {
    assertLocalUrl(getNodeRequestUrl(args, 'http:'))
    return nativeHttpRequest.apply(this, args)
  }
  http.get = function (...args) {
    assertLocalUrl(getNodeRequestUrl(args, 'http:'))
    return nativeHttpGet.apply(this, args)
  }
  https.request = function (...args) {
    assertLocalUrl(getNodeRequestUrl(args, 'https:'))
    return nativeHttpsRequest.apply(this, args)
  }
  https.get = function (...args) {
    assertLocalUrl(getNodeRequestUrl(args, 'https:'))
    return nativeHttpsGet.apply(this, args)
  }
}

function testEmail(name) {
  return `${name}-${testRunId}@example.test`
}

before(async () => {
  installLocalNetworkGuard()
  await assert.rejects(
    globalThis.fetch('https://example.com'),
    /Blocked a non-emulator network request/,
  )
  assert.throws(
    () => http.request('https://example.com'),
    /Blocked a non-emulator network request/,
  )
  assert.throws(
    () => https.get('https://example.com'),
    /Blocked a non-emulator network request/,
  )

  server = await createServer({
    configFile: false,
    envDir: false,
    mode: 'development',
    appType: 'custom',
    logLevel: 'silent',
    server: { middlewareMode: true },
    define: {
      'import.meta.env.VITE_FIREBASE_API_KEY': JSON.stringify('demo-api-key'),
      'import.meta.env.VITE_FIREBASE_AUTH_DOMAIN': JSON.stringify('localhost'),
      'import.meta.env.VITE_FIREBASE_PROJECT_ID':
        JSON.stringify('production-must-not-be-used'),
      'import.meta.env.VITE_FIREBASE_STORAGE_BUCKET':
        JSON.stringify('demo.invalid'),
      'import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID': JSON.stringify('0'),
      'import.meta.env.VITE_FIREBASE_APP_ID': JSON.stringify('demo-app'),
      'import.meta.env.VITE_FIREBASE_AUTH_EMULATOR_PORT':
        JSON.stringify(String(authEmulatorPort)),
      'import.meta.env.VITE_FIREBASE_FIRESTORE_EMULATOR_PORT':
        JSON.stringify(String(firestoreEmulatorPort)),
    },
  })

  const firebase = await server.ssrLoadModule('/src/lib/firebase.ts')
  authService = await server.ssrLoadModule(
    '/src/features/auth/authService.ts',
  )
  auth = firebase.auth
  db = firebase.db

  assert.equal(firebase.firebaseApp.options.projectId, demoProjectId)
  assert.deepEqual(
    auth.emulatorConfig && {
      host: auth.emulatorConfig.host,
      port: auth.emulatorConfig.port,
      protocol: auth.emulatorConfig.protocol,
    },
    { host: '127.0.0.1', port: authEmulatorPort, protocol: 'http' },
  )
  assert.equal(db._settings.host, `127.0.0.1:${firestoreEmulatorPort}`)
})

afterEach(async () => {
  if (auth?.currentUser) {
    await authService.logout()
  }
})

after(async () => {
  if (server) {
    await server.close()
  }
  globalThis.fetch = nativeFetch
  http.request = nativeHttpRequest
  http.get = nativeHttpGet
  https.request = nativeHttpsRequest
  https.get = nativeHttpsGet
})

test('registration creates an authenticated user and valid profile', async () => {
  const email = testEmail('register')
  const user = await authService.registerWithEmailAndPassword(
    email,
    testPassword,
  )
  const profileSnapshot = await getDoc(doc(db, 'users', user.uid))

  assert.equal(user.email, email)
  assert.equal(profileSnapshot.exists(), true)
  assert.deepEqual(Object.keys(profileSnapshot.data()).sort(), [
    'createdAt',
    'status',
    'uid',
    'updatedAt',
  ])
  assert.equal(profileSnapshot.data().uid, user.uid)
  assert.equal(profileSnapshot.data().status, 'active')
  assert.ok(profileSnapshot.data().createdAt instanceof Timestamp)
  assert.ok(profileSnapshot.data().updatedAt instanceof Timestamp)
})

test('login and logout use the Auth Emulator', async () => {
  const email = testEmail('login')
  const registeredUser = await authService.registerWithEmailAndPassword(
    email,
    testPassword,
  )
  await authService.logout()
  assert.equal(auth.currentUser, null)

  const loggedInUser = await authService.loginWithEmailAndPassword(
    email,
    testPassword,
  )
  assert.equal(loggedInUser.uid, registeredUser.uid)
  assert.equal(auth.currentUser?.uid, registeredUser.uid)

  await authService.logout()
  assert.equal(auth.currentUser, null)
})

test('duplicate registration returns a generic error', async () => {
  const email = testEmail('duplicate')
  await authService.registerWithEmailAndPassword(email, testPassword)

  await assert.rejects(
    authService.registerWithEmailAndPassword(email, testPassword),
    (error) => {
      assert.equal(error.code, 'unknown')
      assert.equal(error.message.includes(email), false)
      assert.equal(error.message.includes('already exists'), false)
      return true
    },
  )
})

test('invalid credentials return a safe error', async () => {
  const email = testEmail('invalid-credentials')
  await authService.registerWithEmailAndPassword(email, testPassword)
  await authService.logout()

  await assert.rejects(
    authService.loginWithEmailAndPassword(email, 'incorrect-password'),
    (error) => {
      assert.equal(error.code, 'invalid-credentials')
      assert.equal(error.message.includes(email), false)
      assert.equal(error.message.includes('incorrect-password'), false)
      return true
    },
  )
})

test('profile retry creates a missing profile for the authenticated user', async () => {
  const credential = await createUserWithEmailAndPassword(
    auth,
    testEmail('profile-retry'),
    testPassword,
  )

  await authService.retryUserProfileCreation()

  const profileSnapshot = await getDoc(
    doc(db, 'users', credential.user.uid),
  )
  assert.equal(profileSnapshot.exists(), true)
  assert.equal(profileSnapshot.data().uid, credential.user.uid)
  assert.equal(profileSnapshot.data().status, 'active')
  assert.ok(profileSnapshot.data().createdAt instanceof Timestamp)
  assert.ok(profileSnapshot.data().updatedAt instanceof Timestamp)
})

test('another authenticated user cannot read or modify a profile', async () => {
  const alice = await authService.registerWithEmailAndPassword(
    testEmail('alice'),
    testPassword,
  )
  await authService.logout()

  const bob = await authService.registerWithEmailAndPassword(
    testEmail('bob'),
    testPassword,
  )
  const aliceProfile = doc(db, 'users', alice.uid)

  await assert.rejects(
    getDoc(aliceProfile),
    (error) => error.code === 'permission-denied',
  )
  await assert.rejects(
    updateDoc(aliceProfile, { status: 'deleting' }),
    (error) => error.code === 'permission-denied',
  )

  const bobProfile = await getDoc(doc(db, 'users', bob.uid))
  assert.equal(bobProfile.exists(), true)
  assert.equal(bobProfile.data().uid, bob.uid)
})
