import { randomUUID } from 'node:crypto'
import { cert, getApps, initializeApp } from 'firebase-admin/app'
import { getAuth } from 'firebase-admin/auth'
import {
  FieldValue,
  getFirestore,
  Timestamp,
  type Firestore,
} from 'firebase-admin/firestore'

const EXPECTED_PROJECT_ID = 'team-86-todo'
const EMULATOR_PROJECT_ID = 'demo-team-86-todo'
const PAGE_SIZE = 200
const LEASE_DURATION_MS = 2 * 60 * 1000

type DeletionErrorCode =
  | 'permission-denied'
  | 'failed-precondition'
  | 'aborted'

class ListDeletionError extends Error {
  constructor(
    readonly code: DeletionErrorCode,
    message: string,
  ) {
    super(message)
    this.name = 'ListDeletionError'
  }
}

type DeletionResult =
  | { status: 'deleted' }
  | { status: 'already-absent' }
  | { status: 'continue' }
  | { status: 'busy'; retryAfterMs: number }

interface ServiceAccountKey {
  type?: string
  project_id?: string
  client_email?: string
  private_key?: string
}

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    },
  })
}

function getAdminServices() {
  const useEmulators =
    process.env.LIST_DELETION_USE_EMULATORS === 'true'

  const authEmulatorHost =
    process.env.FIREBASE_AUTH_EMULATOR_HOST

  const firestoreEmulatorHost =
    process.env.FIRESTORE_EMULATOR_HOST

  if (useEmulators) {
    if (
      authEmulatorHost !== '127.0.0.1:9199' ||
      firestoreEmulatorHost !== '127.0.0.1:8081'
    ) {
      throw new Error(
        'The required local Firebase emulators are not configured correctly.',
      )
    }

    const existingApp = getApps().find(
      (app) => app.name === 'team-86-todo-admin',
    )

    const app =
      existingApp ??
      initializeApp(
        { projectId: EMULATOR_PROJECT_ID },
        'team-86-todo-admin',
      )

    return {
      auth: getAuth(app),
      db: getFirestore(app),
    }
  }

  if (authEmulatorHost || firestoreEmulatorHost) {
    throw new Error(
      'Firebase emulator hosts are configured without explicit emulator mode.',
    )
  }

  const existingApp = getApps().find(
    (app) => app.name === 'team-86-todo-admin',
  )

  if (existingApp) {
    return {
      auth: getAuth(existingApp),
      db: getFirestore(existingApp),
    }
  }

  const rawKey = process.env.FIREBASE_SERVICE_ACCOUNT_KEY

  if (!rawKey) {
    throw new Error('The server Firebase credential is not configured.')
  }

  let serviceAccount: ServiceAccountKey

  try {
    serviceAccount = JSON.parse(rawKey) as ServiceAccountKey
  } catch {
    throw new Error('The server Firebase credential is not valid JSON.')
  }

  if (
    serviceAccount.type !== 'service_account' ||
    serviceAccount.project_id !== EXPECTED_PROJECT_ID ||
    !serviceAccount.client_email ||
    !serviceAccount.private_key
  ) {
    throw new Error(
      'The server Firebase credential is invalid or belongs to another project.',
    )
  }

  const app = initializeApp(
    {
      credential: cert({
        projectId: serviceAccount.project_id,
        clientEmail: serviceAccount.client_email,
        privateKey: serviceAccount.private_key,
      }),
      projectId: EXPECTED_PROJECT_ID,
    },
    'team-86-todo-admin',
  )

  return {
    auth: getAuth(app),
    db: getFirestore(app),
  }
}

function validateListId(value: unknown): string {
  if (typeof value !== 'string') {
    throw new ListDeletionError(
      'failed-precondition',
      'A valid list ID is required.',
    )
  }

  const listId = value.trim()

  if (
    !listId ||
    listId.length > 1500 ||
    listId.includes('/')
  ) {
    throw new ListDeletionError(
      'failed-precondition',
      'A valid list ID is required.',
    )
  }

  return listId
}

async function claimDeletion(
  db: Firestore,
  uid: string,
  listId: string,
  token: string,
): Promise<'claimed' | 'already-absent' | { status: 'busy'; retryAfterMs: number }> {
  const listRef = db.collection('lists').doc(listId)
  const lockRef = db.collection('listDeletionLocks').doc(listId)

  return db.runTransaction(async (transaction) => {
    const [listSnapshot, lockSnapshot] = await Promise.all([
      transaction.get(listRef),
      transaction.get(lockRef),
    ])

    if (!listSnapshot.exists) {
      const orphanTasks = await transaction.get(
        db.collection('tasks').where('listId', '==', listId).limit(1),
      )

      if (!orphanTasks.empty) {
        throw new ListDeletionError(
          'failed-precondition',
          'The list record is missing while associated tasks remain. No task data was deleted.',
        )
      }

      return 'already-absent'
    }

    const list = listSnapshot.data()

    if (list?.ownerId !== uid) {
      throw new ListDeletionError(
        'permission-denied',
        'You cannot delete this list.',
      )
    }

    if (list.state !== 'active' && list.state !== 'deleting') {
      throw new ListDeletionError(
        'failed-precondition',
        'The list has an unsupported state and cannot be deleted.',
      )
    }

    if (lockSnapshot.exists) {
      const lock = lockSnapshot.data()

      if (lock?.ownerId !== uid || lock?.listId !== listId) {
        throw new ListDeletionError(
          'failed-precondition',
          'Deletion coordination data is inconsistent.',
        )
      }

      if (!(lock.leaseUntil instanceof Timestamp)) {
        throw new ListDeletionError(
          'failed-precondition',
          'The deletion lease is invalid and requires intervention.',
        )
      }

      const remainingMs = lock.leaseUntil.toMillis() - Date.now()

      if (remainingMs > 0) {
        return {
          status: 'busy',
          retryAfterMs: Math.min(Math.max(remainingMs, 1000), 10000),
        }
      }
    }

    const now = Date.now()

    transaction.set(lockRef, {
      listId,
      ownerId: uid,
      leaseToken: token,
      leaseUntil: Timestamp.fromMillis(now + LEASE_DURATION_MS),
      updatedAt: FieldValue.serverTimestamp(),
      ...(lockSnapshot.exists
        ? {}
        : { createdAt: FieldValue.serverTimestamp() }),
    })

    if (list.state === 'active') {
      transaction.update(listRef, {
        state: 'deleting',
        updatedAt: FieldValue.serverTimestamp(),
      })
    }

    return 'claimed'
  })
}

async function renewLease(
  db: Firestore,
  uid: string,
  listId: string,
  token: string,
): Promise<'renewed' | 'already-absent'> {
  const listRef = db.collection('lists').doc(listId)
  const lockRef = db.collection('listDeletionLocks').doc(listId)

  return db.runTransaction(async (transaction) => {
    const [listSnapshot, lockSnapshot] = await Promise.all([
      transaction.get(listRef),
      transaction.get(lockRef),
    ])

    if (!listSnapshot.exists) {
      return 'already-absent'
    }

    const list = listSnapshot.data()
    const lock = lockSnapshot.data()

    if (
      list?.ownerId !== uid ||
      list.state !== 'deleting' ||
      lock?.ownerId !== uid ||
      lock?.listId !== listId ||
      lock?.leaseToken !== token
    ) {
      throw new ListDeletionError(
        'aborted',
        'Another deletion attempt owns this list. Retry shortly.',
      )
    }

    transaction.update(lockRef, {
      leaseUntil: Timestamp.fromMillis(Date.now() + LEASE_DURATION_MS),
      updatedAt: FieldValue.serverTimestamp(),
    })

    return 'renewed'
  })
}

async function releaseLease(
  db: Firestore,
  uid: string,
  listId: string,
  token: string,
): Promise<void> {
  const lockRef = db.collection('listDeletionLocks').doc(listId)

  await db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(lockRef)
    const lock = snapshot.data()

    if (
      snapshot.exists &&
      lock?.ownerId === uid &&
      lock?.leaseToken === token
    ) {
      transaction.delete(lockRef)
    }
  })
}

async function finishDeletion(
  db: Firestore,
  uid: string,
  listId: string,
  token: string,
): Promise<'deleted' | 'already-absent'> {
  const listRef = db.collection('lists').doc(listId)
  const lockRef = db.collection('listDeletionLocks').doc(listId)

  return db.runTransaction(async (transaction) => {
    const [listSnapshot, lockSnapshot, remainingTasks] = await Promise.all([
      transaction.get(listRef),
      transaction.get(lockRef),
      transaction.get(
        db.collection('tasks').where('listId', '==', listId).limit(1),
      ),
    ])

    if (!listSnapshot.exists) {
      if (lockSnapshot.get('leaseToken') === token) {
        transaction.delete(lockRef)
      }

      return 'already-absent'
    }

    const list = listSnapshot.data()
    const lock = lockSnapshot.data()

    if (list?.ownerId !== uid || list.state !== 'deleting') {
      throw new ListDeletionError(
        'failed-precondition',
        'The list changed during deletion and was not removed.',
      )
    }

    if (
      lock?.ownerId !== uid ||
      lock?.listId !== listId ||
      lock?.leaseToken !== token
    ) {
      throw new ListDeletionError(
        'aborted',
        'Another deletion attempt owns this list. Retry shortly.',
      )
    }

    if (!remainingTasks.empty) {
      const task = remainingTasks.docs[0].data()

      if (task.ownerId !== uid || task.listId !== listId) {
        throw new ListDeletionError(
          'failed-precondition',
          'Cleanup paused because a task has inconsistent ownership data.',
        )
      }

      throw new ListDeletionError(
        'aborted',
        'A task was added during cleanup. Retry to remove it safely.',
      )
    }

    transaction.delete(listRef)
    transaction.delete(lockRef)

    return 'deleted'
  })
}

async function deleteOnePage(
  db: Firestore,
  uid: string,
  listId: string,
): Promise<DeletionResult> {
  const token = randomUUID()

  const claim = await claimDeletion(db, uid, listId, token)

  if (claim === 'already-absent') {
    return { status: 'already-absent' }
  }

  if (claim !== 'claimed') {
    return claim
  }

  try {
    const leaseStatus = await renewLease(db, uid, listId, token)

    if (leaseStatus === 'already-absent') {
      return { status: 'already-absent' }
    }

    const taskPage = await db
      .collection('tasks')
      .where('listId', '==', listId)
      .limit(PAGE_SIZE)
      .get()

    if (!taskPage.empty) {
      for (const taskDocument of taskPage.docs) {
        const task = taskDocument.data()

        if (task.ownerId !== uid || task.listId !== listId) {
          throw new ListDeletionError(
            'failed-precondition',
            'Cleanup paused because a task has inconsistent ownership data.',
          )
        }
      }

      const batch = db.batch()

      for (const taskDocument of taskPage.docs) {
        batch.delete(taskDocument.ref)
      }

      await batch.commit()

      await releaseLease(db, uid, listId, token)

      return { status: 'continue' }
    }

    const status = await finishDeletion(db, uid, listId, token)

    return { status }
  } catch (error) {
    try {
      await releaseLease(db, uid, listId, token)
    } catch {
      throw new Error(
        'Cleanup failed and its coordination lease could not be released. It will expire and can then be retried.',
      )
    }

    throw error
  }
}

function errorResponse(error: unknown): Response {
  if (error instanceof ListDeletionError) {
    const status =
      error.code === 'permission-denied'
        ? 403
        : error.code === 'aborted'
          ? 409
          : 400

    return jsonResponse(status, {
      error: {
        code: error.code,
        message: error.message,
      },
    })
  }

  const details =
    error instanceof Error
      ? {
          name: error.name,
          message: error.message,
          stack: error.stack,
          code:
            'code' in error
              ? String(error.code)
              : undefined,
        }
      : {
          type: typeof error,
          message: String(error),
        }

  console.error('[api/delete-list] Unexpected error:', details)

  return jsonResponse(500, {
    error: {
      code: 'internal',
      message: 'List cleanup could not be completed. Please retry.',
    },
  })
}

export const config = {
  maxDuration: 60,
}

export async function POST(
  request: Request,
): Promise<Response> {
  if (request.method !== 'POST') {
    return jsonResponse(405, {
      error: {
        code: 'method-not-allowed',
        message: 'Use POST for this endpoint.',
      },
    })
  }

  if (!request.headers.get('content-type')?.includes('application/json')) {
    return jsonResponse(415, {
      error: {
        code: 'unsupported-media-type',
        message: 'A JSON request body is required.',
      },
    })
  }

  const authorization = request.headers.get('authorization')
  const match = authorization?.match(/^Bearer\s+(.+)$/i)

  if (!match) {
    return jsonResponse(401, {
      error: {
        code: 'unauthenticated',
        message: 'Sign in again before deleting a list.',
      },
    })
  }

  let body: unknown

  try {
    body = await request.json()
  } catch {
    return jsonResponse(400, {
      error: {
        code: 'invalid-argument',
        message: 'The request body must contain valid JSON.',
      },
    })
  }

  if (
    typeof body !== 'object' ||
    body === null ||
    Array.isArray(body) ||
    Object.keys(body).length !== 1 ||
    !('listId' in body)
  ) {
    return jsonResponse(400, {
      error: {
        code: 'invalid-argument',
        message: 'The request must contain only a listId.',
      },
    })
  }

  try {
    const listId = validateListId(body.listId)
    const { auth, db } = getAdminServices()

    const decodedToken = await auth.verifyIdToken(match[1])

    const userSnapshot = await db
      .collection('users')
      .doc(decodedToken.uid)
      .get()

    const user = userSnapshot.data()

    if (
      !userSnapshot.exists ||
      user?.uid !== decodedToken.uid ||
      user.status !== 'active'
    ) {
      return jsonResponse(403, {
        error: {
          code: 'permission-denied',
          message: 'Your account is not authorised to delete lists.',
        },
      })
    }

    const result = await deleteOnePage(
      db,
      decodedToken.uid,
      listId,
    )

    return jsonResponse(200, result)
  } catch (error) {
    if (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      typeof error.code === 'string' &&
      error.code.startsWith('auth/')
    ) {
      return jsonResponse(401, {
        error: {
          code: 'unauthenticated',
          message: 'Your session has expired. Sign in again.',
        },
      })
    }

    return errorResponse(error)
  }
}
