import { auth, functions } from '../../lib/firebase'
import { httpsCallable } from 'firebase/functions'

export type ListDeletionResult =
  | { status: 'deleted' }
  | { status: 'already-absent' }
  | { status: 'in-progress' }

export type ListDeletionErrorCode =
  | 'not-authenticated'
  | 'permission-denied'
  | 'invalid-list'
  | 'retryable'
  | 'integrity'
  | 'unknown'

export class ListDeletionServiceError extends Error {
  readonly code: ListDeletionErrorCode

  constructor(
    code: ListDeletionErrorCode,
    message: string,
  ) {
    super(message)
    this.name = 'ListDeletionServiceError'
    this.code = code
  }
}

const deleteListCallable = httpsCallable<{ listId: string }, ListDeletionResult>(
  functions,
  'deleteList',
  { timeout: 540_000 },
)

function mapDeletionError(error: unknown): ListDeletionServiceError {
  if (error instanceof ListDeletionServiceError) {
    return error
  }

  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? error.code
      : undefined

  switch (code) {
    case 'functions/unauthenticated':
      return new ListDeletionServiceError(
        'not-authenticated',
        'Sign in again before deleting a list.',
      )
    case 'functions/permission-denied':
      return new ListDeletionServiceError(
        'permission-denied',
        'You do not have permission to delete this list.',
      )
    case 'functions/invalid-argument':
    case 'functions/not-found':
      return new ListDeletionServiceError(
        'invalid-list',
        'This list could not be found. Refresh your lists and try again.',
      )
    case 'functions/failed-precondition':
      return new ListDeletionServiceError(
        'integrity',
        'Cleanup paused because list or task data is inconsistent. No unsafe deletion was completed; contact support before retrying.',
      )
    case 'functions/aborted':
    case 'functions/unavailable':
    case 'functions/deadline-exceeded':
    case 'functions/internal':
      return new ListDeletionServiceError(
        'retryable',
        'List cleanup did not finish. The list is safe to retry.',
      )
    default:
      return new ListDeletionServiceError(
        'unknown',
        'We could not delete this list. Please try again.',
      )
  }
}

export async function deleteList(listId: string): Promise<ListDeletionResult> {
  if (!auth.currentUser) {
    throw new ListDeletionServiceError(
      'not-authenticated',
      'Sign in before deleting a list.',
    )
  }

  const normalizedListId = listId.trim()
  if (
    !normalizedListId ||
    normalizedListId.length > 1500 ||
    normalizedListId.includes('/')
  ) {
    throw new ListDeletionServiceError(
      'invalid-list',
      'Select a valid list to delete.',
    )
  }

  try {
    const result = await deleteListCallable({ listId: normalizedListId })
    return result.data
  } catch (error) {
    throw mapDeletionError(error)
  }
}
