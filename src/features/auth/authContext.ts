import { createContext, useContext } from 'react'
import type { User } from 'firebase/auth'

export type ProfileSetupStatus =
  | 'not-required'
  | 'checking'
  | 'ready'
  | 'needs-retry'
  | 'unavailable'

export interface AuthContextValue {
  user: User | null
  loading: boolean
  profileStatus: ProfileSetupStatus
  authError: string | null
  refreshProfileStatus: () => Promise<void>
  retryProfileCreation: () => Promise<void>
}

export const AuthContext = createContext<AuthContextValue | null>(null)

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext)
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider.')
  }
  return context
}
