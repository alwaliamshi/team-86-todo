import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { after, before, beforeEach, test } from 'node:test'
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
} from '@firebase/rules-unit-testing'
import {
  Timestamp,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore'

const projectId = 'demo-team-86-todo'
const aliceUid = 'alice-uid'
const bobUid = 'bob-uid'
const deletingUid = 'deleting-uid'
const newUserUid = 'new-user-uid'
const firestorePort = Number(process.env.FIRESTORE_TEST_PORT ?? 8080)

if (!Number.isInteger(firestorePort) || firestorePort < 1 || firestorePort > 65535) {
  throw new RangeError('FIRESTORE_TEST_PORT must be a valid TCP port.')
}

let testEnv

function profile(uid, status = 'active') {
  const timestamp = Timestamp.fromDate(new Date('2026-01-01T00:00:00.000Z'))
  return {
    uid,
    status,
    createdAt: timestamp,
    updatedAt: timestamp,
  }
}

function list(ownerId, state = 'active') {
  const timestamp = Timestamp.fromDate(new Date('2026-01-01T00:00:00.000Z'))
  return {
    ownerId,
    name: `${ownerId} list`,
    state,
    createdAt: timestamp,
    updatedAt: timestamp,
  }
}

function task(ownerId, listId) {
  const timestamp = Timestamp.fromDate(new Date('2026-01-01T00:00:00.000Z'))
  return {
    ownerId,
    listId,
    title: 'Seed task',
    completed: false,
    createdAt: timestamp,
    updatedAt: timestamp,
  }
}

async function seedDocuments() {
  await testEnv.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore()
    await Promise.all([
      setDoc(doc(db, 'users', aliceUid), profile(aliceUid)),
      setDoc(doc(db, 'users', bobUid), profile(bobUid)),
      setDoc(doc(db, 'users', deletingUid), profile(deletingUid, 'deleting')),
      setDoc(doc(db, 'lists', 'alice-list'), list(aliceUid)),
      setDoc(doc(db, 'lists', 'alice-deleting-list'), list(aliceUid, 'deleting')),
      setDoc(doc(db, 'lists', 'bob-list'), list(bobUid)),
      setDoc(doc(db, 'lists', 'deleting-list'), list(deletingUid, 'deleting')),
      setDoc(doc(db, 'tasks', 'alice-task'), task(aliceUid, 'alice-list')),
      setDoc(doc(db, 'tasks', 'alice-deleting-task'), task(aliceUid, 'alice-deleting-list')),
      setDoc(doc(db, 'tasks', 'bob-task'), task(bobUid, 'bob-list')),
      setDoc(doc(db, 'tasks', 'deleting-task'), task(deletingUid, 'deleting-list')),
    ])
  })
}

before(async () => {
  const rules = await readFile(new URL('../firestore.rules', import.meta.url), 'utf8')
  testEnv = await initializeTestEnvironment({
    projectId,
    firestore: {
      host: '127.0.0.1',
      port: firestorePort,
      rules,
    },
  })
})

beforeEach(async () => {
  await testEnv.clearFirestore()
  await seedDocuments()
})

after(async () => {
  if (testEnv) {
    await testEnv.cleanup()
  }
})

test('a newly authenticated user can create only their own active profile', async () => {
  const db = testEnv.authenticatedContext(newUserUid).firestore()

  await assertSucceeds(setDoc(doc(db, 'users', newUserUid), {
    uid: newUserUid,
    status: 'active',
    displayName: 'New user',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  }))

  await assertFails(setDoc(doc(db, 'users', bobUid), {
    uid: bobUid,
    status: 'active',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  }))
})

test('unauthenticated requests cannot read or create protected records', async () => {
  const db = testEnv.unauthenticatedContext().firestore()

  await assertFails(getDoc(doc(db, 'users', aliceUid)))
  await assertFails(getDoc(doc(db, 'lists', 'alice-list')))
  await assertFails(getDoc(doc(db, 'tasks', 'alice-task')))
  await assertFails(setDoc(doc(db, 'lists', 'unauth-list'), {
    ownerId: aliceUid,
    name: 'Unauthenticated',
    state: 'active',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  }))
  await assertFails(updateDoc(doc(db, 'lists', 'alice-list'), {
    name: 'Unauthenticated update',
    updatedAt: serverTimestamp(),
  }))
  await assertFails(deleteDoc(doc(db, 'tasks', 'alice-task')))
})

test('an active user can create a valid list with server timestamps', async () => {
  const db = testEnv.authenticatedContext(aliceUid).firestore()
  const listRef = doc(collection(db, 'lists'))

  await assertSucceeds(setDoc(listRef, {
    ownerId: aliceUid,
    name: 'Weekly goals',
    state: 'active',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  }))

  const snapshot = await getDoc(listRef)
  assert.equal(snapshot.exists(), true)
  assert.equal(snapshot.data().ownerId, aliceUid)
  assert.equal(snapshot.data().name, 'Weekly goals')
  assert.equal(snapshot.data().state, 'active')
  assert.ok(snapshot.data().createdAt instanceof Timestamp)
  assert.ok(snapshot.data().updatedAt instanceof Timestamp)
})

test('owners can read and update their own profile, lists, and tasks', async () => {
  const db = testEnv.authenticatedContext(aliceUid).firestore()

  await assertSucceeds(getDoc(doc(db, 'users', aliceUid)))
  await assertSucceeds(getDoc(doc(db, 'lists', 'alice-list')))
  await assertSucceeds(getDoc(doc(db, 'tasks', 'alice-task')))

  const lists = await assertSucceeds(getDocs(query(
    collection(db, 'lists'),
    where('ownerId', '==', aliceUid),
  )))
  assert.equal(lists.size, 2)

  const tasks = await assertSucceeds(getDocs(query(
    collection(db, 'tasks'),
    where('ownerId', '==', aliceUid),
  )))
  assert.equal(tasks.size, 2)

  await assertSucceeds(updateDoc(doc(db, 'users', aliceUid), {
    displayName: 'Alice',
    updatedAt: serverTimestamp(),
  }))
  await assertSucceeds(updateDoc(doc(db, 'lists', 'alice-list'), {
    name: 'Renamed list',
    updatedAt: serverTimestamp(),
  }))
  await assertSucceeds(updateDoc(doc(db, 'tasks', 'alice-task'), {
    completed: true,
    updatedAt: serverTimestamp(),
  }))
  await assertSucceeds(deleteDoc(doc(db, 'tasks', 'alice-task')))
})

test('a second authenticated user cannot access or change the first user’s records', async () => {
  const db = testEnv.authenticatedContext(bobUid).firestore()

  await assertFails(getDoc(doc(db, 'users', aliceUid)))
  await assertFails(getDoc(doc(db, 'lists', 'alice-list')))
  await assertFails(getDoc(doc(db, 'tasks', 'alice-task')))
  await assertFails(getDocs(collection(db, 'lists')))
  await assertFails(getDocs(query(
    collection(db, 'lists'),
    where('ownerId', '==', aliceUid),
  )))
  await assertFails(getDocs(query(
    collection(db, 'tasks'),
    where('ownerId', '==', aliceUid),
  )))
  await assertFails(updateDoc(doc(db, 'tasks', 'alice-task'), {
    title: 'Unauthorized task update',
    updatedAt: serverTimestamp(),
  }))
  await assertFails(updateDoc(doc(db, 'lists', 'alice-list'), {
    name: 'Unauthorized rename',
    updatedAt: serverTimestamp(),
  }))
  await assertFails(deleteDoc(doc(db, 'tasks', 'alice-task')))
})

test('users cannot spoof list ownership or create tasks for another user’s list', async () => {
  const db = testEnv.authenticatedContext(aliceUid).firestore()

  await assertFails(setDoc(doc(db, 'lists', 'spoofed-list'), {
    ...list(bobUid),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  }))

  await assertFails(setDoc(doc(db, 'tasks', 'wrong-list-task'), {
    ...task(aliceUid, 'bob-list'),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  }))

  await assertSucceeds(setDoc(doc(db, 'tasks', 'new-alice-task'), {
    ...task(aliceUid, 'alice-list'),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  }))
})

test('owners can create, rename, complete, reopen, and delete their tasks', async () => {
  const db = testEnv.authenticatedContext(aliceUid).firestore()
  const taskRef = doc(db, 'tasks', 'task-lifecycle')

  await assertSucceeds(setDoc(taskRef, {
    ...task(aliceUid, 'alice-list'),
    title: 'Review project notes',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  }))

  const created = await getDoc(taskRef)
  assert.equal(created.exists(), true)
  assert.equal(created.data().ownerId, aliceUid)
  assert.equal(created.data().listId, 'alice-list')
  assert.equal(created.data().title, 'Review project notes')
  assert.equal(created.data().completed, false)
  assert.ok(created.data().createdAt instanceof Timestamp)
  assert.ok(created.data().updatedAt instanceof Timestamp)
  const createdAt = created.data().createdAt

  await assertSucceeds(updateDoc(taskRef, {
    title: 'Review updated project notes',
    updatedAt: serverTimestamp(),
  }))
  await assertSucceeds(updateDoc(taskRef, {
    completed: true,
    updatedAt: serverTimestamp(),
  }))
  await assertSucceeds(updateDoc(taskRef, {
    completed: false,
    updatedAt: serverTimestamp(),
  }))

  const reopened = await getDoc(taskRef)
  assert.equal(reopened.data().title, 'Review updated project notes')
  assert.equal(reopened.data().completed, false)
  assert.equal(reopened.data().createdAt.isEqual(createdAt), true)
  assert.ok(reopened.data().updatedAt instanceof Timestamp)

  await assertSucceeds(deleteDoc(taskRef))
})

test('unfinished task counts are scoped to both owner and selected list', async () => {
  await testEnv.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore()
    await Promise.all([
      setDoc(doc(db, 'lists', 'alice-other-list'), list(aliceUid)),
      setDoc(doc(db, 'tasks', 'alice-completed-task'), {
        ...task(aliceUid, 'alice-list'),
        completed: true,
      }),
      setDoc(doc(db, 'tasks', 'alice-other-list-task'), task(aliceUid, 'alice-other-list')),
    ])
  })

  const db = testEnv.authenticatedContext(aliceUid).firestore()
  const selectedListTasks = await assertSucceeds(getDocs(query(
    collection(db, 'tasks'),
    where('ownerId', '==', aliceUid),
    where('listId', '==', 'alice-list'),
  )))
  const unfinishedCount = selectedListTasks.docs.filter(
    (taskDocument) => !taskDocument.data().completed,
  ).length

  assert.equal(selectedListTasks.size, 2)
  assert.equal(unfinishedCount, 1)
})

test('task updates preserve owner, list, and creation time and require an active owned list', async () => {
  const db = testEnv.authenticatedContext(aliceUid).firestore()

  await assertFails(updateDoc(doc(db, 'tasks', 'alice-task'), {
    ownerId: bobUid,
    updatedAt: serverTimestamp(),
  }))
  await assertFails(updateDoc(doc(db, 'tasks', 'alice-task'), {
    listId: 'bob-list',
    updatedAt: serverTimestamp(),
  }))
  await assertFails(updateDoc(doc(db, 'tasks', 'alice-task'), {
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  }))
  await assertFails(updateDoc(doc(db, 'tasks', 'alice-deleting-task'), {
    title: 'Updated while list is deleting',
    updatedAt: serverTimestamp(),
  }))
})

test('task reads, updates, and deletes reject missing or foreign lists', async () => {
  await testEnv.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore()
    await Promise.all([
      setDoc(doc(db, 'tasks', 'misaligned-task'), task(aliceUid, 'bob-list')),
      setDoc(doc(db, 'tasks', 'orphan-task'), task(aliceUid, 'missing-list')),
    ])
  })

  const db = testEnv.authenticatedContext(aliceUid).firestore()
  await assertFails(getDoc(doc(db, 'tasks', 'misaligned-task')))
  await assertFails(updateDoc(doc(db, 'tasks', 'misaligned-task'), {
    title: 'Attempt to update mismatched task',
    updatedAt: serverTimestamp(),
  }))
  await assertFails(deleteDoc(doc(db, 'tasks', 'misaligned-task')))
  await assertFails(deleteDoc(doc(db, 'tasks', 'orphan-task')))
})

test('users cannot change their profile UID or creation timestamp', async () => {
  const db = testEnv.authenticatedContext(aliceUid).firestore()

  await assertFails(updateDoc(doc(db, 'users', aliceUid), {
    uid: bobUid,
    updatedAt: serverTimestamp(),
  }))
  await assertFails(updateDoc(doc(db, 'users', aliceUid), {
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  }))
})

test('document validation rejects extra fields and invalid types', async () => {
  const db = testEnv.authenticatedContext(aliceUid).firestore()

  await assertFails(setDoc(doc(db, 'lists', 'extra-field-list'), {
    ...list(aliceUid),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    unexpected: true,
  }))
  await assertFails(setDoc(doc(db, 'lists', 'blank-name-list'), {
    ...list(aliceUid),
    name: '   ',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  }))
  await assertFails(setDoc(doc(db, 'lists', 'oversized-name-list'), {
    ...list(aliceUid),
    name: 'x'.repeat(101),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  }))
  await assertFails(setDoc(doc(db, 'lists', 'invalid-state-list'), {
    ...list(aliceUid, 'archived'),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  }))
  await assertFails(setDoc(doc(db, 'lists', 'invalid-owner-list'), {
    ...list(bobUid),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  }))
  const fixedTimestamp = Timestamp.fromDate(new Date('2026-01-01T00:00:00.000Z'))
  await assertFails(setDoc(doc(db, 'lists', 'fixed-timestamp-list'), {
    ...list(aliceUid),
    createdAt: fixedTimestamp,
    updatedAt: fixedTimestamp,
  }))
  await assertFails(updateDoc(doc(db, 'lists', 'alice-list'), {
    name: '   ',
    updatedAt: serverTimestamp(),
  }))
  await assertFails(setDoc(doc(db, 'tasks', 'invalid-type-task'), {
    ...task(aliceUid, 'alice-list'),
    completed: 'false',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  }))
  await assertFails(setDoc(doc(db, 'tasks', 'blank-title-task'), {
    ...task(aliceUid, 'alice-list'),
    title: '   ',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  }))
  await assertFails(setDoc(doc(db, 'tasks', 'oversized-title-task'), {
    ...task(aliceUid, 'alice-list'),
    title: 'x'.repeat(201),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  }))
  await assertFails(setDoc(doc(db, 'tasks', 'extra-field-task'), {
    ...task(aliceUid, 'alice-list'),
    unexpected: true,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  }))
  await assertFails(setDoc(doc(db, 'tasks', 'spoofed-owner-task'), {
    ...task(bobUid, 'alice-list'),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  }))
  await assertFails(setDoc(doc(db, 'tasks', 'invalid-description-type'), {
    ...task(aliceUid, 'alice-list'),
    description: 123,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  }))
  await assertFails(setDoc(doc(db, 'tasks', 'oversized-description'), {
    ...task(aliceUid, 'alice-list'),
    description: 'x'.repeat(2001),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  }))
  await assertFails(setDoc(doc(db, 'tasks', 'invalid-due-date-type'), {
    ...task(aliceUid, 'alice-list'),
    dueAt: '2026-12-20',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  }))
  await assertFails(setDoc(doc(db, 'tasks', 'null-due-date'), {
    ...task(aliceUid, 'alice-list'),
    dueAt: null,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  }))
})

test('client writes cannot alter deletion state or directly delete a list or profile', async () => {
  const db = testEnv.authenticatedContext(aliceUid).firestore()

  await assertFails(updateDoc(doc(db, 'users', aliceUid), {
    status: 'deleting',
    updatedAt: serverTimestamp(),
  }))
  await assertFails(updateDoc(doc(db, 'lists', 'alice-list'), {
    state: 'deleting',
    updatedAt: serverTimestamp(),
  }))
  await assertFails(deleteDoc(doc(db, 'users', aliceUid)))
  await assertFails(deleteDoc(doc(db, 'lists', 'alice-list')))
})

test('accounts and lists marked deleting cannot be used for new client writes', async () => {
  const db = testEnv.authenticatedContext(deletingUid).firestore()

  await assertFails(getDoc(doc(db, 'lists', 'deleting-list')))
  await assertFails(setDoc(doc(db, 'lists', 'new-list'), {
    ...list(deletingUid),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  }))

  const aliceDb = testEnv.authenticatedContext(aliceUid).firestore()
  await assertFails(setDoc(doc(aliceDb, 'tasks', 'task-on-deleting-list'), {
    ...task(aliceUid, 'alice-deleting-list'),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  }))
})

test('unknown nested task paths are denied', async () => {
  const db = testEnv.authenticatedContext(aliceUid).firestore()

  await assertFails(getDoc(doc(
    db,
    'users',
    aliceUid,
    'lists',
    'alice-list',
    'tasks',
    'nested-task',
  )))
})
