import { auth, db } from '../../lib/firebase'
import {
  Timestamp,
  addDoc,
  collection,
  deleteDoc,
  doc,
  onSnapshot,
  query,
  serverTimestamp,
  updateDoc,
  where,
  type Unsubscribe,
} from 'firebase/firestore'

export interface TodoTask {
  id: string
  ownerId: string
  listId: string
  title: string
  completed: boolean
  createdAt: Timestamp
  updatedAt: Timestamp
  description?: string
  dueAt?: Timestamp
}

interface TodoTaskRecord extends Record<string, unknown> {
  ownerId: string
  listId: string
  title: string
  completed: boolean
  createdAt: Timestamp
  updatedAt: Timestamp
  description?: string
  dueAt?: Timestamp
}

export type TaskServiceErrorCode =
  | 'invalid-title'
  | 'invalid-task-id'
  | 'invalid-list-id'
  | 'not-authenticated'
  | 'permission-denied'
  | 'unavailable'
  | 'invalid-data'
  | 'unknown'

export class TaskServiceError extends Error {
  readonly code: TaskServiceErrorCode

  constructor(code: TaskServiceErrorCode, message: string) {
    super(message)
    this.name = 'TaskServiceError'
    this.code = code
  }
}

type TaskListener = (tasks: TodoTask[]) => void
type TaskErrorListener = (error: TaskServiceError) => void

const requiredTaskFields = new Set([
  'ownerId',
  'listId',
  'title',
  'completed',
  'createdAt',
  'updatedAt',
])
const allowedTaskFields = new Set([
  ...requiredTaskFields,
  'description',
  'dueAt',
])

function getCurrentUserId(): string {
  const uid = auth.currentUser?.uid
  if (!uid) {
    throw new TaskServiceError(
      'not-authenticated',
      'Sign in before managing tasks.',
    )
  }

  return uid
}

function normalizeTaskTitle(value: string): string {
  if (typeof value !== 'string') {
    throw new TaskServiceError(
      'invalid-title',
      'Task titles must contain 1 to 200 non-blank characters.',
    )
  }

  const title = value.trim()
  if (!title || title.length > 200) {
    throw new TaskServiceError(
      'invalid-title',
      'Task titles must contain 1 to 200 non-blank characters.',
    )
  }

  return title
}

function normalizeDocumentId(value: string, kind: 'task' | 'list'): string {
  if (typeof value !== 'string') {
    throw new TaskServiceError(
      kind === 'task' ? 'invalid-task-id' : 'invalid-list-id',
      kind === 'task' ? 'Select a valid task.' : 'Select a valid list.',
    )
  }

  const id = value.trim()
  if (!id || id.length > 1500 || id.includes('/')) {
    throw new TaskServiceError(
      kind === 'task' ? 'invalid-task-id' : 'invalid-list-id',
      kind === 'task' ? 'Select a valid task.' : 'Select a valid list.',
    )
  }

  return id
}

function isTodoTaskData(
  data: Record<string, unknown>,
  ownerId: string,
  listId: string,
): data is TodoTaskRecord {
  const fields = Object.keys(data)
  const hasRequiredFields = [...requiredTaskFields].every((field) =>
    Object.prototype.hasOwnProperty.call(data, field),
  )
  const hasOnlyAllowedFields = fields.every((field) =>
    allowedTaskFields.has(field),
  )

  return (
    hasRequiredFields
    && hasOnlyAllowedFields
    && data.ownerId === ownerId
    && data.listId === listId
    && typeof data.title === 'string'
    && data.title.trim().length > 0
    && data.title.length <= 200
    && typeof data.completed === 'boolean'
    && data.createdAt instanceof Timestamp
    && data.updatedAt instanceof Timestamp
    && (
      !Object.prototype.hasOwnProperty.call(data, 'description')
      || (
        typeof data.description === 'string'
        && data.description.length <= 2000
      )
    )
    && (
      !Object.prototype.hasOwnProperty.call(data, 'dueAt')
      || data.dueAt instanceof Timestamp
    )
  )
}

function mapTaskError(
  error: unknown,
  action: 'load' | 'write' | 'delete',
): TaskServiceError {
  if (error instanceof TaskServiceError) {
    return error
  }

  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? error.code
      : undefined

  if (code === 'permission-denied') {
    return new TaskServiceError(
      'permission-denied',
      'You do not have permission to access that task.',
    )
  }

  if (code === 'unavailable' || code === 'deadline-exceeded') {
    return new TaskServiceError(
      'unavailable',
      'Tasks are temporarily unavailable. Check your connection and try again.',
    )
  }

  return new TaskServiceError(
    'unknown',
    action === 'load'
      ? 'We could not load tasks for this list. Please try again.'
      : action === 'delete'
        ? 'We could not delete that task. Please try again.'
        : 'We could not save that task. Please try again.',
  )
}

export function subscribeToTasksForList(
  listId: string,
  onTasks: TaskListener,
  onError: TaskErrorListener,
): Unsubscribe {
  const ownerId = getCurrentUserId()
  const selectedListId = normalizeDocumentId(listId, 'list')
  const tasksQuery = query(
    collection(db, 'tasks'),
    where('ownerId', '==', ownerId),
    where('listId', '==', selectedListId),
  )

  return onSnapshot(
    tasksQuery,
    (snapshot) => {
      const tasks: TodoTask[] = []

      for (const taskDocument of snapshot.docs) {
        const data = taskDocument.data({ serverTimestamps: 'estimate' })
        if (!isTodoTaskData(data, ownerId, selectedListId)) {
          onError(
            new TaskServiceError(
              'invalid-data',
              'A task could not be loaded because its data is invalid.',
            ),
          )
          return
        }

        tasks.push({
          id: taskDocument.id,
          ownerId: data.ownerId,
          listId: data.listId,
          title: data.title,
          completed: data.completed,
          createdAt: data.createdAt,
          updatedAt: data.updatedAt,
          ...(data.description === undefined
            ? {}
            : { description: data.description }),
          ...(data.dueAt === undefined ? {} : { dueAt: data.dueAt }),
        })
      }

      tasks.sort((left, right) => left.createdAt.toMillis() - right.createdAt.toMillis())
      onTasks(tasks)
    },
    (error) => onError(mapTaskError(error, 'load')),
  )
}

export async function createTask(
  listId: string,
  title: string,
): Promise<string> {
  const ownerId = getCurrentUserId()
  const selectedListId = normalizeDocumentId(listId, 'list')
  const normalizedTitle = normalizeTaskTitle(title)

  try {
    const task = await addDoc(collection(db, 'tasks'), {
      ownerId,
      listId: selectedListId,
      title: normalizedTitle,
      completed: false,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    })
    return task.id
  } catch (error) {
    throw mapTaskError(error, 'write')
  }
}

export async function renameTask(
  taskId: string,
  title: string,
): Promise<void> {
  getCurrentUserId()
  const selectedTaskId = normalizeDocumentId(taskId, 'task')
  const normalizedTitle = normalizeTaskTitle(title)

  try {
    await updateDoc(doc(db, 'tasks', selectedTaskId), {
      title: normalizedTitle,
      updatedAt: serverTimestamp(),
    })
  } catch (error) {
    throw mapTaskError(error, 'write')
  }
}

export async function setTaskCompleted(
  taskId: string,
  completed: boolean,
): Promise<void> {
  getCurrentUserId()
  const selectedTaskId = normalizeDocumentId(taskId, 'task')
  if (typeof completed !== 'boolean') {
    throw new TaskServiceError(
      'invalid-data',
      'Task completion status must be true or false.',
    )
  }

  try {
    await updateDoc(doc(db, 'tasks', selectedTaskId), {
      completed,
      updatedAt: serverTimestamp(),
    })
  } catch (error) {
    throw mapTaskError(error, 'write')
  }
}

export async function deleteTask(taskId: string): Promise<void> {
  getCurrentUserId()
  const selectedTaskId = normalizeDocumentId(taskId, 'task')

  try {
    await deleteDoc(doc(db, 'tasks', selectedTaskId))
  } catch (error) {
    throw mapTaskError(error, 'delete')
  }
}
