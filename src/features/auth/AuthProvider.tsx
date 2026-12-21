import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { onAuthStateChanged, type User } from 'firebase/auth'
import { auth } from '../../lib/firebase'
import {
  AuthContext,
  type ProfileSetupStatus,
} from './authContext'
import {
  retryUserProfileCreation,
  verifyUserProfile,
} from './authService'

const authStateError =
  'We could not check your sign-in session. Refresh the page and try again.'

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null)
  const [loading, setLoading] = useState(true)
  const [profileStatus, setProfileStatus] =
    useState<ProfileSetupStatus>('checking')
  const [authError, setAuthError] = useState<string | null>(null)
  const operationId = useRef(0)

  useEffect(() => {
    let active = true
    const unsubscribe = onAuthStateChanged(
      auth,
      (nextUser) => {
        const currentOperation = ++operationId.current
        setUser(nextUser)
        setAuthError(null)

        if (!nextUser) {
          setProfileStatus('not-required')
          setLoading(false)
          return
        }

        setProfileStatus('checking')
        setLoading(true)
        void verifyUserProfile(nextUser)
          .then((isValid) => {
            if (!active || currentOperation !== operationId.current) {
              return
            }
            setProfileStatus(isValid ? 'ready' : 'needs-retry')
          })
          .catch(() => {
            if (!active || currentOperation !== operationId.current) {
              return
            }
            setProfileStatus('needs-retry')
          })
          .finally(() => {
            if (active && currentOperation === operationId.current) {
              setLoading(false)
            }
          })
      },
      () => {
        operationId.current += 1
        setUser(null)
        setProfileStatus('unavailable')
        setAuthError(authStateError)
        setLoading(false)
      },
    )

    return () => {
      active = false
      operationId.current += 1
      unsubscribe()
    }
  }, [])

  const refreshProfileStatus = useCallback(async () => {
    const currentUser = auth.currentUser
    const currentOperation = ++operationId.current
    setAuthError(null)

    if (!currentUser) {
      setUser(null)
      setProfileStatus('not-required')
      setLoading(false)
      return
    }

    setUser(currentUser)
    setProfileStatus('checking')
    setLoading(true)

    try {
      const isValid = await verifyUserProfile(currentUser)
      if (
        currentOperation === operationId.current
        && auth.currentUser?.uid === currentUser.uid
      ) {
        setProfileStatus(isValid ? 'ready' : 'needs-retry')
      }
    } catch {
      if (
        currentOperation === operationId.current
        && auth.currentUser?.uid === currentUser.uid
      ) {
        setProfileStatus('needs-retry')
      }
    } finally {
      if (
        currentOperation === operationId.current
        && auth.currentUser?.uid === currentUser.uid
      ) {
        setLoading(false)
      }
    }
  }, [])

  const retryProfileCreation = useCallback(async () => {
    const currentUser = auth.currentUser
    const currentOperation = ++operationId.current
    setAuthError(null)

    if (currentUser) {
      setUser(currentUser)
    }

    try {
      await retryUserProfileCreation()
      if (
        currentUser
        && currentOperation === operationId.current
        && auth.currentUser?.uid === currentUser.uid
      ) {
        setProfileStatus('ready')
      }
    } catch (error) {
      if (
        currentOperation === operationId.current
        && (!currentUser || auth.currentUser?.uid === currentUser.uid)
      ) {
        setProfileStatus(currentUser ? 'needs-retry' : 'not-required')
      }
      throw error
    }
  }, [])

  const value = useMemo(
    () => ({
      user,
      loading,
      profileStatus,
      authError,
      refreshProfileStatus,
      retryProfileCreation,
    }),
    [
      user,
      loading,
      profileStatus,
      authError,
      refreshProfileStatus,
      retryProfileCreation,
    ],
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}
