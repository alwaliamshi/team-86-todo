import { useState, type FormEvent } from 'react'
import {
  AuthServiceError,
  loginWithEmailAndPassword,
  registerWithEmailAndPassword,
} from './authService'
import { useAuth } from './authContext'
import './AuthScreen.css'

type AuthMode = 'login' | 'register'

export function AuthScreen() {
  const { authError, refreshProfileStatus } = useAuth()
  const [mode, setMode] = useState<AuthMode>('login')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setFormError(null)

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setFormError('Enter a valid email address.')
      return
    }
    if (!password) {
      setFormError('Enter your password.')
      return
    }
    if (mode === 'register' && password.length < 6) {
      setFormError('Choose a password with at least 6 characters.')
      return
    }

    setSubmitting(true)
    try {
      if (mode === 'register') {
        await registerWithEmailAndPassword(email, password)
      } else {
        await loginWithEmailAndPassword(email, password)
      }
      await refreshProfileStatus()
    } catch (error) {
      setFormError(
        error instanceof AuthServiceError
          ? error.message
          : 'We could not complete that request. Please try again.',
      )
    } finally {
      setSubmitting(false)
    }
  }

  function changeMode(nextMode: AuthMode) {
    setMode(nextMode)
    setFormError(null)
    setPassword('')
    setShowPassword(false)
  }

  return (
    <main className="auth-page">
      <section className="auth-intro" aria-label="Team 86 ToDo">
        <div className="brand-lockup">
          <span className="brand-mark" aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="none">
              <path d="m5 12.5 4.3 4.2L19 7" />
            </svg>
          </span>
          <span>Team 86 <strong>ToDo</strong></span>
        </div>
        <div className="intro-copy">
          <p className="eyebrow">A little more focus, every day</p>
          <h1>Make room for what matters.</h1>
          <p className="intro-description">
            Keep your plans clear and your next step close. Your personal
            workspace is ready when you are.
          </p>
        </div>
        <p className="intro-footer">Built for Team 86 · ATF Warm-up Challenge</p>
      </section>

      <section className="auth-panel" aria-labelledby="auth-title">
        <div className="auth-card">
          <div className="mobile-brand brand-lockup">
            <span className="brand-mark" aria-hidden="true">
              <svg viewBox="0 0 24 24" fill="none">
                <path d="m5 12.5 4.3 4.2L19 7" />
              </svg>
            </span>
            <span>Team 86 <strong>ToDo</strong></span>
          </div>
          <p className="eyebrow">{mode === 'login' ? 'Welcome back' : 'Get started'}</p>
          <h2 id="auth-title">
            {mode === 'login' ? 'Sign in to your account' : 'Create your account'}
          </h2>
          <p className="auth-subtitle">
            {mode === 'login'
              ? 'Enter your details to continue to your workspace.'
              : 'A few details and you can start planning.'}
          </p>

          {(formError || authError) && (
            <div className="form-alert" role="alert">
              {formError || authError}
            </div>
          )}

          <form onSubmit={handleSubmit} noValidate>
            <label htmlFor="auth-email">Email address</label>
            <input
              id="auth-email"
              type="email"
              name="email"
              autoComplete="email"
              inputMode="email"
              placeholder="you@example.com"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              disabled={submitting}
              required
            />

            <label htmlFor="auth-password">Password</label>
            <div className="password-field">
              <input
                id="auth-password"
                type={showPassword ? 'text' : 'password'}
                name="password"
                autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                placeholder="Enter your password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                disabled={submitting}
                required
                minLength={mode === 'register' ? 6 : undefined}
              />
              <button
                className="password-toggle"
                type="button"
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                aria-pressed={showPassword}
                onClick={() => setShowPassword((visible) => !visible)}
                disabled={submitting}
              >
                {showPassword ? 'Hide' : 'Show'}
              </button>
            </div>

            <button className="submit-button" type="submit" disabled={submitting}>
              {submitting && <span className="button-spinner" aria-hidden="true" />}
              {submitting
                ? 'Please wait…'
                : mode === 'login'
                  ? 'Sign in'
                  : 'Create account'}
            </button>
          </form>

          <p className="mode-switch">
            {mode === 'login' ? 'New to Team 86 ToDo?' : 'Already have an account?'}
            {' '}
            <button
              type="button"
              onClick={() => changeMode(mode === 'login' ? 'register' : 'login')}
              disabled={submitting}
            >
              {mode === 'login' ? 'Create an account' : 'Sign in'}
            </button>
          </p>
        </div>
      </section>
    </main>
  )
}
