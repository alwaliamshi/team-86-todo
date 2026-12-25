import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { createRequire } from 'node:module'
import { after, afterEach, before, test } from 'node:test'
import {
  deleteDoc,
  doc,
  getDoc,
  serverTimestamp,
  updateDoc,
} from 'firebase/firestore'
import { httpsCallable } from 'firebase/functions'
import { createServer } from 'vite'

const demoProjectId = 'demo-team-86-todo'
const testRunId = randomUUID()
const testPassword = 'LocalTestPass-123!'
const functionsRequire = createRequire(
  new URL('../functions/package.json', import.meta.url),
)
const { initializeApp: initializeAdminApp, deleteApp: deleteAdminApp } =
  functionsRequire('firebase-admin/app')
const { getFirestore: getAdminFirestore, Timestamp } =
  functionsRequire('firebase-admin/firestore')

let server
let apiHandler
let originalFetch
let auth
let db
let functions
let authService
let listService
let taskService
let listDeletionService
let adminApp
let adminDb

function testEmail(name) {
  return `${name}-${testRunId}@example.test`
}

function assertCallableError(promise, code) {
  return assert.rejects(promise, (error) => {
    assert.equal(error.code, `functions/${code}`)
    return true
  })
}

async function registerUser(name) {
  return authService.registerWithEmailAndPassword(
    testEmail(name),
    testPassword,
  )
}

async function makeList(name) {
  const id = await listService.createList(name)
  return id
}

async function seedTask(ownerId, listId, title = 'Seeded task') {
  const reference = adminDb.collection('tasks').doc()
  const timestamp = Timestamp.now()
  await reference.set({
    ownerId,
    listId,
    title,
    completed: false,
    createdAt: timestamp,
    updatedAt: timestamp,
  })
  return reference.id
}

async function getTasksForList(listId) {
  return getAdminFirestoreQuery(listId)
}

async function getAdminFirestoreQuery(listId) {
  return adminDb.collection('tasks').where('listId', '==', listId).get()
}

before(async () => {
  assert.equal(
    process.env.FIRESTORE_EMULATOR_HOST,
    '127.0.0.1:8081',
    'The list deletion suite must use the isolated Firestore emulator.',
  )
  assert.equal(
    process.env.FIREBASE_AUTH_EMULATOR_HOST,
    '127.0.0.1:9199',
    'The list deletion suite must use its isolated Auth emulator.',
  )

  adminApp = initializeAdminApp({ projectId: demoProjectId })
  adminDb = getAdminFirestore(adminApp)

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
      'import.meta.env.VITE_FIREBASE_AUTH_EMULATOR_PORT': JSON.stringify('9199'),
      'import.meta.env.VITE_FIREBASE_FIRESTORE_EMULATOR_PORT':
        JSON.stringify('8081'),
      'import.meta.env.VITE_FIREBASE_FUNCTIONS_EMULATOR_PORT':
        JSON.stringify('5002'),
    },
  })

  const apiModule = await server.ssrLoadModule('/api/delete-list.ts')
  apiHandler = apiModule.POST

  const firebase = await server.ssrLoadModule('/src/lib/firebase.ts')
  authService = await server.ssrLoadModule('/src/features/auth/authService.ts')
  listService = await server.ssrLoadModule('/src/features/todo/listService.ts')
  taskService = await server.ssrLoadModule('/src/features/todo/taskService.ts')
  listDeletionService = await server.ssrLoadModule(
    '/src/features/todo/listDeletionService.ts',
  )
  auth = firebase.auth
  db = firebase.db
  functions = firebase.functions

  originalFetch = globalThis.fetch

  globalThis.fetch = async (input, init) => {
    const url = typeof input === 'string'
      ? input
      : input instanceof URL
        ? input.href
        : input.url

    if (url === '/api/delete-list' || url.endsWith('/api/delete-list')) {
      const request = new Request(
        'http://localhost/api/delete-list',
        init,
      )

      return apiHandler(request)
    }

    return originalFetch(input, init)
  }

  assert.equal(firebase.firebaseApp.options.projectId, demoProjectId)
  assert.equal(db._settings.host, '127.0.0.1:8081')
})

afterEach(async () => {
  if (auth?.currentUser) {
    await authService.logout()
  }
})

after(async () => {
  if (originalFetch) {
    globalThis.fetch = originalFetch
  }

  if (server) {
    await server.close()
  }
  if (adminApp) {
    await deleteAdminApp(adminApp)
  }
})

test('the callable rejects unauthenticated deletion requests', async () => {
  const callDelete = httpsCallable(functions, 'deleteList')
  await assertCallableError(callDelete({ listId: 'private-list' }), 'unauthenticated')
})

test('the callable requires an active user profile', async () => {
  const user = await registerUser('inactive')
  await adminDb.collection('users').doc(user.uid).update({ status: 'suspended' })

  const callDelete = httpsCallable(functions, 'deleteList')
  await assertCallableError(callDelete({ listId: 'private-list' }), 'permission-denied')
})

test('nonexistent and another user’s list IDs do not authorize deletion', async () => {
  await registerUser('owner')
  const foreignListId = await makeList('Owned by first user')
  await authService.logout()

  await registerUser('other-user')
  const callDelete = httpsCallable(functions, 'deleteList')

  await assertCallableError(callDelete({ listId: foreignListId }), 'permission-denied')
  assert.deepEqual((await callDelete({ listId: 'missing-list' })).data, {
    status: 'already-absent',
  })
  assert.equal((await adminDb.doc(`lists/${foreignListId}`).get()).exists, true)
  await assertCallableError(callDelete({ listId: 'invalid/list/id' }), 'invalid-argument')
})

test('a missing list with orphaned tasks is not reported as successfully deleted', async () => {
  const user = await registerUser('orphan')
  const orphanListId = `missing-${randomUUID()}`
  const taskId = await seedTask(user.uid, orphanListId, 'Orphan task')

  await assertCallableError(
    httpsCallable(functions, 'deleteList')({ listId: orphanListId }),
    'failed-precondition',
  )
  assert.equal((await adminDb.doc(`tasks/${taskId}`).get()).exists, true)
  assert.equal((await adminDb.doc(`lists/${orphanListId}`).get()).exists, false)
})

test('successful deletion removes only tasks in the owned list', async () => {
  const user = await registerUser('success')
  const targetListId = await makeList('Target list')
  const unrelatedListId = await makeList('Keep this list')
  const targetTaskId = await seedTask(user.uid, targetListId, 'Target task')
  const unrelatedTaskId = await seedTask(user.uid, unrelatedListId, 'Unrelated task')

  const result = await listDeletionService.deleteList(targetListId)

  assert.deepEqual(result, { status: 'deleted' })
  assert.equal((await adminDb.doc(`lists/${targetListId}`).get()).exists, false)
  assert.equal((await adminDb.doc(`tasks/${targetTaskId}`).get()).exists, false)
  assert.equal((await adminDb.doc(`lists/${unrelatedListId}`).get()).exists, true)
  assert.equal((await adminDb.doc(`tasks/${unrelatedTaskId}`).get()).exists, true)
})

test('direct client deletion remains denied and leaves the list intact', async () => {
  await registerUser('direct-delete')
  const listId = await makeList('Client deletion is denied')

  await assert.rejects(
    deleteDoc(doc(db, 'lists', listId)),
    (error) => error.code === 'permission-denied',
  )
  assert.equal((await getDoc(doc(db, 'lists', listId))).exists(), true)
})

test('tombstoned lists remain valid in subscriptions and reject client task writes', async () => {
  const user = await registerUser('tombstone')
  const listId = await makeList('Tombstone check')
  const taskId = await seedTask(user.uid, listId)
  await adminDb.collection('lists').doc(listId).update({ state: 'deleting' })

  const loadedDeletingList = new Promise((resolve, reject) => {
    let unsubscribe
    const timer = setTimeout(() => {
      unsubscribe?.()
      reject(new Error('The deleting list was not emitted by its subscription.'))
    }, 5000)
    unsubscribe = listService.subscribeToLists((lists) => {
      const deletingList = lists.find(
        (list) => list.id === listId && list.state === 'deleting',
      )
      if (deletingList) {
        clearTimeout(timer)
        unsubscribe?.()
        resolve(deletingList)
      }
    }, reject)
  })

  const deletingList = await loadedDeletingList
  assert.equal(deletingList.state, 'deleting')
  await assert.rejects(
    taskService.createTask(listId, 'Blocked while deleting'),
    (error) => error.code === 'permission-denied',
  )
  await assert.rejects(
    updateDoc(doc(db, 'tasks', taskId), {
      title: 'Blocked update',
      updatedAt: serverTimestamp(),
    }),
    (error) => error.code === 'permission-denied',
  )
})

test('repeated callable requests are idempotent', async () => {
  await registerUser('repeat')
  const listId = await makeList('Delete once')
  const callDelete = httpsCallable(functions, 'deleteList')

  assert.deepEqual((await callDelete({ listId })).data, { status: 'deleted' })
  assert.deepEqual((await callDelete({ listId })).data, {
    status: 'already-absent',
  })
})

test('a partially completed cleanup can be retried', async () => {
  const user = await registerUser('partial')
  const listId = await makeList('Retry cleanup')
  await Promise.all([
    seedTask(user.uid, listId, 'Page one'),
    seedTask(user.uid, listId, 'Page two'),
    seedTask(user.uid, listId, 'Page three'),
  ])
  const { deleteOwnedList } = await import('../functions/lib/deleteList.js')

  await assert.rejects(
    deleteOwnedList(user.uid, listId, {
      pageSize: 2,
      afterPage: async (pageCount) => {
        if (pageCount === 1) {
          throw new Error('injected partial cleanup failure')
        }
      },
    }),
    /injected partial cleanup failure/,
  )
  assert.equal((await adminDb.doc(`lists/${listId}`).get()).data().state, 'deleting')
  assert.equal((await getTasksForList(listId)).size, 1)

  assert.deepEqual(
    (await httpsCallable(functions, 'deleteList')({ listId })).data,
    { status: 'deleted' },
  )
  assert.equal((await getTasksForList(listId)).size, 0)
  assert.equal((await adminDb.doc(`lists/${listId}`).get()).exists, false)
})

test('cleanup deletes lists larger than one page', async () => {
  const user = await registerUser('large-list')
  const listId = await makeList('Many tasks')
  const batchSize = 400
  let batch = adminDb.batch()

  for (let index = 0; index < batchSize; index += 1) {
    const reference = adminDb.collection('tasks').doc()
    const timestamp = Timestamp.now()
    batch.set(reference, {
      ownerId: user.uid,
      listId,
      title: `Task ${index}`,
      completed: false,
      createdAt: timestamp,
      updatedAt: timestamp,
    })
  }
  await batch.commit()

  assert.deepEqual(
    (await httpsCallable(functions, 'deleteList')({ listId })).data,
    { status: 'deleted' },
  )
  assert.equal((await getTasksForList(listId)).size, 0)
  assert.equal((await adminDb.doc(`lists/${listId}`).get()).exists, false)
})

test('concurrent callable requests coordinate and leave no partial list', async () => {
  const user = await registerUser('concurrent')
  const listId = await makeList('Concurrent requests')
  await Promise.all(
    Array.from({ length: 5 }, (_, index) =>
      seedTask(user.uid, listId, `Concurrent task ${index}`),
    ),
  )
  const callDelete = httpsCallable(functions, 'deleteList')
  const results = await Promise.all(
    Array.from({ length: 3 }, () => callDelete({ listId })),
  )

  assert.ok(
    results.every(({ data }) =>
      ['deleted', 'already-absent', 'in-progress'].includes(data.status),
    ),
  )
  assert.equal((await getTasksForList(listId)).size, 0)
  assert.equal((await adminDb.doc(`lists/${listId}`).get()).exists, false)
})

test('an ownership mismatch halts cleanup and preserves the parent list', async () => {
  await registerUser('mismatch-owner')
  const listId = await makeList('Do not delete on mismatch')
  const otherOwner = await registerUser('mismatch-task-owner')
  await authService.logout()
  await authService.loginWithEmailAndPassword(
    testEmail('mismatch-owner'),
    testPassword,
  )
  await seedTask(otherOwner.uid, listId, 'Foreign task')

  await assertCallableError(
    httpsCallable(functions, 'deleteList')({ listId }),
    'failed-precondition',
  )
  const listSnapshot = await adminDb.doc(`lists/${listId}`).get()
  assert.equal(listSnapshot.exists, true)
  assert.equal(listSnapshot.data().state, 'deleting')
  assert.equal((await getTasksForList(listId)).size, 1)

  await adminDb.collection('tasks').where('listId', '==', listId).get().then(
    async (tasks) => {
      await Promise.all(tasks.docs.map((taskDocument) => taskDocument.ref.delete()))
    },
  )
  assert.deepEqual(
    (await httpsCallable(functions, 'deleteList')({ listId })).data,
    { status: 'deleted' },
  )
  assert.equal((await adminDb.doc(`lists/${listId}`).get()).exists, false)
})

test('task creation racing with deletion is either included or rejected', async () => {
  await registerUser('task-race')
  const listId = await makeList('Creation race')
  const callDelete = httpsCallable(functions, 'deleteList')

  const [deletion, creation] = await Promise.allSettled([
    callDelete({ listId }),
    taskService.createTask(listId, 'Racing task'),
  ])

  assert.equal(deletion.status, 'fulfilled')
  assert.ok(['deleted', 'already-absent'].includes(deletion.value.data.status))
  if (creation.status === 'rejected') {
    assert.equal(creation.reason.code, 'permission-denied')
  }

  const remainingTasks = await getTasksForList(listId)
  assert.equal(remainingTasks.size, 0)
  assert.equal((await adminDb.doc(`lists/${listId}`).get()).exists, false)
})
