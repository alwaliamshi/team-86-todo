import { auth } from '../../lib/firebase'

export type ListDeletionResult =
  | { status: 'deleted' }
  | { status: 'already-absent' }

export type ListDeletionErrorCode =
  | 'not-authenticated'
  | 'permission-denied'
  | 'invalid-list'
  | 'retryable'
  | 'integrity'
  | 'unknown'

export class ListDeletionServiceError extends Error {
  readonly code: ListDeletionErrorCode

  constructor(code: ListDeletionErrorCode, message: string) {
    super(message)
    this.name = 'ListDeletionServiceError'
    this.code = code
  }
}

interface ApiErrorResponse {
  error?: {
    code?: string
    message?: string
  }
}

type ApiSuccessResponse =
  | { status: 'deleted' }
  | { status: 'already-absent' }
  | { status: 'continue' }
  | { status: 'busy'; retryAfterMs?: number }

const MAX_BUSY_WAIT_MS = 150_000

function mapDeletionError(code: string | undefined): ListDeletionServiceError {
  switch (code) {
    case 'unauthenticated':
      return new ListDeletionServiceError(
        'not-authenticated',
        'Sign in again before deleting a list.',
      )

    case 'permission-denied':
      return new ListDeletionServiceError(
        'permission-denied',
        'You do not have permission to delete this list.',
      )

    case 'invalid-argument':
    case 'not-found':
      return new ListDeletionServiceError(
        'invalid-list',
        'This list could not be found. Refresh your lists and try again.',
      )

    case 'failed-precondition':
      return new ListDeletionServiceError(
        'integrity',
        'Cleanup paused because list or task data is inconsistent. No unsafe deletion was completed; contact support before retrying.',
      )

    case 'aborted':
    case 'unavailable':
    case 'deadline-exceeded':
    case 'internal':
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

function wait(milliseconds: number): Promise<void> {
  return new Promise((resolve) => {
    window.setTimeout(resolve, milliseconds)
  })
}

export async function deleteList(
  listId: string,
): Promise<ListDeletionResult> {
  const user = auth.currentUser

  if (!user) {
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

  const busyWaitStartedAt = Date.now()

  while (true) {
    if (auth.currentUser?.uid !== user.uid) {
      throw new ListDeletionServiceError(
        'not-authenticated',
        'Your session changed. Sign in again before continuing.',
      )
    }

    let response: Response

    try {
      const idToken = await user.getIdToken()

      response = await fetch('/api/delete-list', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({ listId: normalizedListId }),
      })
    } catch {
      throw new ListDeletionServiceError(
        'retryable',
        'We could not reach the server. Please try again.',
      )
    }

    let data: ApiSuccessResponse | ApiErrorResponse

    try {
      data = await response.json()
    } catch {
      throw new ListDeletionServiceError(
        'retryable',
        'The server returned an invalid response. Please try again.',
      )
    }

    if (!response.ok) {
      const errorData = data as ApiErrorResponse
      throw mapDeletionError(errorData.error?.code)
    }

    const result = data as ApiSuccessResponse

    switch (result.status) {
      case 'deleted':
      case 'already-absent':
        return result

      case 'continue':
        continue

      case 'busy': {
        const elapsed = Date.now() - busyWaitStartedAt

        if (elapsed >= MAX_BUSY_WAIT_MS) {
          throw new ListDeletionServiceError(
            'retryable',
            'Another cleanup is still running. Please try resuming this deletion shortly.',
          )
        }

        const requestedDelay = result.retryAfterMs ?? 2000
        const delay = Math.min(
          Math.max(requestedDelay, 1000),
          10_000,
          MAX_BUSY_WAIT_MS - elapsed,
        )

        await wait(delay)
        continue
      }

      default:
        throw new ListDeletionServiceError(
          'unknown',
          'The server returned an unexpected deletion status.',
        )
    }
  }
}