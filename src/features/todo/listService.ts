import { auth, db } from '../../lib/firebase'
import {
  Timestamp,
  addDoc,
  collection,
  doc,
  onSnapshot,
  query,
  serverTimestamp,
  updateDoc,
  where,
  type Unsubscribe,
} from 'firebase/firestore'

export interface TodoList {
  id: string
  ownerId: string
  name: string
  state: 'active' | 'deleting'
  createdAt: Timestamp
  updatedAt: Timestamp
}

interface TodoListRecord extends Record<string, unknown> {
  ownerId: string
  name: string
  state: 'active' | 'deleting'
  createdAt: Timestamp
  updatedAt: Timestamp
}

export type ListServiceErrorCode =
  | 'invalid-name'
  | 'not-authenticated'
  | 'permission-denied'
  | 'unavailable'
  | 'invalid-data'
  | 'unknown'

export class ListServiceError extends Error {
  readonly code: ListServiceErrorCode

  constructor(code: ListServiceErrorCode, message: string) {
    super(message)
    this.name = 'ListServiceError'
    this.code = code
  }
}

type ListListener = (lists: TodoList[]) => void
type ListErrorListener = (error: ListServiceError) => void

const allowedListFields = new Set([
  'ownerId',
  'name',
  'state',
  'createdAt',
  'updatedAt',
])

function getCurrentUserId(): string {
  const uid = auth.currentUser?.uid
  if (!uid) {
    throw new ListServiceError(
      'not-authenticated',
      'Sign in before managing lists.',
    )
  }

  return uid
}

function normalizeListName(value: string): string {
  const name = value.trim()
  if (!name || name.length > 100) {
    throw new ListServiceError(
      'invalid-name',
      'List names must contain 1 to 100 non-blank characters.',
    )
  }

  return name
}

function isTodoListData(
  data: Record<string, unknown>,
  ownerId: string,
): data is TodoListRecord {
  const fields = Object.keys(data)
  return (
    fields.every((field) => allowedListFields.has(field))
    && fields.length === allowedListFields.size
    && data.ownerId === ownerId
    && typeof data.name === 'string'
    && data.name.trim().length > 0
    && data.name.length <= 100
    && (data.state === 'active' || data.state === 'deleting')
    && data.createdAt instanceof Timestamp
    && data.updatedAt instanceof Timestamp
  )
}

function mapListError(error: unknown, action: 'load' | 'save'): ListServiceError {
  if (error instanceof ListServiceError) {
    return error
  }

  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? error.code
      : undefined

  if (code === 'permission-denied') {
    return new ListServiceError(
      'permission-denied',
      'You do not have permission to access that list.',
    )
  }

  if (code === 'unavailable' || code === 'deadline-exceeded') {
    return new ListServiceError(
      'unavailable',
      'Lists are temporarily unavailable. Check your connection and try again.',
    )
  }

  return new ListServiceError(
    'unknown',
    action === 'load'
      ? 'We could not load your lists. Please try again.'
      : 'We could not save your list. Please try again.',
  )
}

export function subscribeToLists(
  onLists: ListListener,
  onError: ListErrorListener,
): Unsubscribe {
  const ownerId = getCurrentUserId()
  const listsQuery = query(
    collection(db, 'lists'),
    where('ownerId', '==', ownerId),
  )

  return onSnapshot(
    listsQuery,
    (snapshot) => {
      const lists: TodoList[] = []

      for (const listDocument of snapshot.docs) {
        const data = listDocument.data({ serverTimestamps: 'estimate' })
        if (!isTodoListData(data, ownerId)) {
          onError(
            new ListServiceError(
              'invalid-data',
              'A list could not be loaded because its data is invalid.',
            ),
          )
          return
        }

        lists.push({
          id: listDocument.id,
          ownerId: data.ownerId,
          name: data.name,
          state: data.state,
          createdAt: data.createdAt,
          updatedAt: data.updatedAt,
        })
      }

      lists.sort((left, right) => right.createdAt.toMillis() - left.createdAt.toMillis())
      onLists(lists)
    },
    (error) => onError(mapListError(error, 'load')),
  )
}

export async function createList(name: string): Promise<string> {
  const ownerId = getCurrentUserId()
  const normalizedName = normalizeListName(name)

  try {
    const list = await addDoc(collection(db, 'lists'), {
      ownerId,
      name: normalizedName,
      state: 'active',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    })
    return list.id
  } catch (error) {
    throw mapListError(error, 'save')
  }
}

export async function renameList(listId: string, name: string): Promise<void> {
  getCurrentUserId()
  const normalizedName = normalizeListName(name)
  const normalizedListId = listId.trim()

  if (!normalizedListId) {
    throw new ListServiceError('invalid-data', 'Select a list to rename.')
  }

  try {
    await updateDoc(doc(db, 'lists', normalizedListId), {
      name: normalizedName,
      updatedAt: serverTimestamp(),
    })
  } catch (error) {
    throw mapListError(error, 'save')
  }
}
