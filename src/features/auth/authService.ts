import {
  browserLocalPersistence,
  createUserWithEmailAndPassword as createFirebaseUser,
  setPersistence,
  signInWithEmailAndPassword as signInWithFirebase,
  signOut as signOutFromFirebase,
  type User,
} from 'firebase/auth'
import {
  Timestamp,
  doc,
  getDoc,
  serverTimestamp,
  setDoc,
} from 'firebase/firestore'
import { auth, db } from '../../lib/firebase'

export type AuthServiceErrorCode =
  | 'invalid-email'
  | 'weak-password'
  | 'invalid-credentials'
  | 'too-many-attempts'
  | 'network'
  | 'auth-unavailable'
  | 'persistence'
  | 'profile-setup'
  | 'not-authenticated'
  | 'unknown'

export class AuthServiceError extends Error {
  readonly code: AuthServiceErrorCode

  constructor(
    code: AuthServiceErrorCode,
    message: string,
  ) {
    super(message)
    this.name = 'AuthServiceError'
    this.code = code
  }
}

const profileSetupError = () =>
  new AuthServiceError(
    'profile-setup',
    'Your account is signed in, but profile setup could not be confirmed. Please retry; if the problem continues, contact support.',
  )

function getFirebaseErrorCode(error: unknown): string | undefined {
  if (typeof error === 'object' && error !== null && 'code' in error) {
    const code = error.code
    if (typeof code === 'string') {
      return code
    }
  }

  return undefined
}

function mapAuthError(
  error: unknown,
  operation: 'register' | 'login' | 'logout' | 'persistence',
): AuthServiceError {
  const code = getFirebaseErrorCode(error)

  switch (code) {
    case 'auth/invalid-email':
      return new AuthServiceError('invalid-email', 'Enter a valid email address.')
    case 'auth/email-already-in-use':
      return new AuthServiceError('unknown', 'We could not create your account. Check your details or try signing in.')
    case 'auth/weak-password':
      return new AuthServiceError('weak-password', 'Choose a stronger password.')
    case 'auth/invalid-credential':
    case 'auth/user-not-found':
    case 'auth/wrong-password':
      return new AuthServiceError('invalid-credentials', 'Email or password is incorrect.')
    case 'auth/too-many-requests':
      return new AuthServiceError('too-many-attempts', 'Too many attempts. Wait a while and try again.')
    case 'auth/network-request-failed':
      return new AuthServiceError('network', 'A network error occurred. Check your connection and try again.')
    case 'auth/user-disabled':
      return new AuthServiceError('invalid-credentials', 'Email or password is incorrect.')
    case 'auth/operation-not-allowed':
      return new AuthServiceError('auth-unavailable', 'Email and password sign-in is currently unavailable.')
  }

  switch (operation) {
    case 'register':
      return new AuthServiceError('unknown', 'We could not create your account. Please try again.')
    case 'login':
      return new AuthServiceError('unknown', 'We could not sign you in. Please try again.')
    case 'logout':
      return new AuthServiceError('unknown', 'We could not sign you out. Please try again.')
    case 'persistence':
      return new AuthServiceError('persistence', 'We could not save your sign-in session. Please try again.')
  }
}

async function setBrowserPersistence(): Promise<void> {
  try {
    await setPersistence(auth, browserLocalPersistence)
  } catch (error) {
    throw mapAuthError(error, 'persistence')
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isValidActiveProfile(data: unknown, uid: string): boolean {
  if (!isRecord(data)) {
    return false
  }

  const requiredFields = ['uid', 'status', 'createdAt', 'updatedAt']
  const allowedFields = new Set([...requiredFields, 'displayName'])
  const fields = Object.keys(data)

  if (
    !requiredFields.every((field) =>
      Object.prototype.hasOwnProperty.call(data, field),
    )
    || fields.some((field) => !allowedFields.has(field))
  ) {
    return false
  }

  const displayNameIsValid =
    !Object.prototype.hasOwnProperty.call(data, 'displayName')
    || (
      typeof data.displayName === 'string'
      && data.displayName.length >= 1
      && data.displayName.length <= 80
      && /\S/.test(data.displayName)
    )

  return data.uid === uid
    && data.status === 'active'
    && data.createdAt instanceof Timestamp
    && data.updatedAt instanceof Timestamp
    && displayNameIsValid
}

async function createOrConfirmUserProfile(user: User): Promise<void> {
  const profileRef = doc(db, 'users', user.uid)

  try {
    const existingProfile = await getDoc(profileRef)
    if (existingProfile.exists()) {
      if (isValidActiveProfile(existingProfile.data(), user.uid)) {
        return
      }

      throw profileSetupError()
    }
  } catch (error) {
    if (error instanceof AuthServiceError) {
      throw error
    }
  }

  try {
    await setDoc(profileRef, {
      uid: user.uid,
      status: 'active',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    })
  } catch {
    try {
      const profileSnapshot = await getDoc(profileRef)
      if (
        profileSnapshot.exists()
        && isValidActiveProfile(profileSnapshot.data(), user.uid)
      ) {
        return
      }
    } catch {
      throw profileSetupError()
    }

    throw profileSetupError()
  }
}

export async function verifyUserProfile(user: User): Promise<boolean> {
  try {
    const profileSnapshot = await getDoc(doc(db, 'users', user.uid))
    return profileSnapshot.exists()
      && isValidActiveProfile(profileSnapshot.data(), user.uid)
  } catch {
    throw profileSetupError()
  }
}

export async function registerWithEmailAndPassword(
  email: string,
  password: string,
): Promise<User> {
  const normalizedEmail = email.trim()
  if (!normalizedEmail) {
    throw new AuthServiceError('invalid-email', 'Enter a valid email address.')
  }

  await setBrowserPersistence()

  let user: User
  try {
    const credential = await createFirebaseUser(auth, normalizedEmail, password)
    user = credential.user
  } catch (error) {
    throw mapAuthError(error, 'register')
  }

  await createOrConfirmUserProfile(user)
  return user
}

export async function retryUserProfileCreation(): Promise<void> {
  const user = auth.currentUser
  if (!user) {
    throw new AuthServiceError(
      'not-authenticated',
      'Sign in before retrying profile setup.',
    )
  }

  await createOrConfirmUserProfile(user)
}

export async function loginWithEmailAndPassword(
  email: string,
  password: string,
): Promise<User> {
  const normalizedEmail = email.trim()
  if (!normalizedEmail) {
    throw new AuthServiceError('invalid-email', 'Enter a valid email address.')
  }

  await setBrowserPersistence()

  try {
    const credential = await signInWithFirebase(auth, normalizedEmail, password)
    return credential.user
  } catch (error) {
    throw mapAuthError(error, 'login')
  }
}

export async function logout(): Promise<void> {
  try {
    await signOutFromFirebase(auth)
  } catch (error) {
    throw mapAuthError(error, 'logout')
  }
}
