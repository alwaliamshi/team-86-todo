import { useState } from 'react'
import type { User } from 'firebase/auth'
import { AuthScreen } from './features/auth/AuthScreen'
import { useAuth } from './features/auth/authContext'
import { AuthServiceError, logout } from './features/auth/authService'
import './App.css'

function App() {
  const { user, loading, profileStatus, retryProfileCreation } = useAuth()

  if (loading || profileStatus === 'checking') {
    return <LoadingScreen label="Checking your account…" />
  }

  if (!user) {
    return <AuthScreen />
  }

  if (profileStatus !== 'ready') {
    return <ProfileSetupScreen onRetry={retryProfileCreation} user={user} />
  }

  return <WelcomeScreen user={user} />
}

function LoadingScreen({ label }: { label: string }) {
  return (
    <main className="status-screen" aria-live="polite">
      <span className="loading-spinner" aria-hidden="true" />
      <p>{label}</p>
    </main>
  )
}

function ProfileSetupScreen({
  onRetry,
  user,
}: {
  onRetry: () => Promise<void>
  user: User
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [logoutBusy, setLogoutBusy] = useState(false)

  async function handleRetry() {
    setBusy(true)
    setError(null)
    try {
      await onRetry()
    } catch (retryError) {
      setError(
        retryError instanceof AuthServiceError
          ? retryError.message
          : 'Profile setup could not be completed. Please try again.',
      )
    } finally {
      setBusy(false)
    }
  }

  async function handleLogout() {
    setLogoutBusy(true)
    setError(null)
    try {
      await logout()
    } catch (logoutError) {
      setError(
        logoutError instanceof AuthServiceError
          ? logoutError.message
          : 'We could not sign you out. Please try again.',
      )
      setLogoutBusy(false)
    }
  }

  return (
    <main className="status-screen">
      <section className="status-card">
        <Brand />
        <div className="status-icon" aria-hidden="true">!</div>
        <p className="eyebrow">One more step</p>
        <h1>Finish setting up your account</h1>
        <p className="status-description">
          We could not verify the profile for {user.email || 'your account'}.
          Your workspace stays locked until setup is confirmed.
        </p>
        {error && <p className="status-error" role="alert">{error}</p>}
        <button
          className="primary-button"
          type="button"
          onClick={handleRetry}
          disabled={busy || logoutBusy}
        >
          {busy ? 'Retrying…' : 'Retry profile setup'}
        </button>
        <button
          className="text-button"
          type="button"
          onClick={handleLogout}
          disabled={busy || logoutBusy}
        >
          {logoutBusy ? 'Signing out…' : 'Sign out'}
        </button>
      </section>
    </main>
  )
}

function WelcomeScreen({ user }: { user: User }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const name = user.displayName || user.email?.split('@')[0] || 'there'

  async function handleLogout() {
    setBusy(true)
    setError(null)
    try {
      await logout()
    } catch (logoutError) {
      setError(
        logoutError instanceof AuthServiceError
          ? logoutError.message
          : 'We could not sign you out. Please try again.',
      )
      setBusy(false)
    }
  }

  return (
    <main className="welcome-page">
      <header className="welcome-header">
        <Brand />
        <button
          className="signout-button"
          type="button"
          onClick={handleLogout}
          disabled={busy}
        >
          {busy ? 'Signing out…' : 'Sign out'}
        </button>
      </header>
      <section className="welcome-content">
        <p className="eyebrow">Your workspace</p>
        <h1>Welcome, {name}.</h1>
        <p className="welcome-description">
          You’re signed in and your account is ready. List and task management
          will be available here in a future step.
        </p>
        {error && <p className="status-error" role="alert">{error}</p>}
        <div className="welcome-placeholder">
          <span className="placeholder-check" aria-hidden="true">✓</span>
          <div>
            <strong>You’re all set</strong>
            <p>Your personal ToDo space is ready.</p>
          </div>
        </div>
      </section>
    </main>
  )
}

function Brand() {
  return (
    <div className="app-brand">
      <span className="brand-mark" aria-hidden="true">
        <svg viewBox="0 0 24 24" fill="none">
          <path d="m5 12.5 4.3 4.2L19 7" />
        </svg>
      </span>
      <span>Team 86 <strong>ToDo</strong></span>
    </div>
  )
}

export default App
