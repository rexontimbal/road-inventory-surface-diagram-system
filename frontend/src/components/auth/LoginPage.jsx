import { useState } from 'react'
import GoogleSignInButton from './GoogleSignInButton'

const FALLBACK_ERROR_MESSAGE = "This account isn't allowed yet. Please contact the administrator."

function EyeIcon({ visible }) {
  return visible ? (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7-10-7-10-7Z"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="12" cy="12" r="3" stroke="currentColor" strokeWidth="1.6" />
    </svg>
  ) : (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M3 3l18 18M10.6 10.6a3 3 0 0 0 4.2 4.2M6.5 6.7C4 8.3 2 12 2 12s3.6 7 10 7c1.8 0 3.3-.4 4.6-1.1M17.9 17.9C20.4 16.1 22 12 22 12s-1.1-2.1-3-4"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

// Full-page sign-in gate -- the system has no guest/anonymous access, so
// this is what renders in place of the entire app shell until sign-in
// succeeds (see App.jsx). Dark-glass card styling deliberately reuses the
// exact recipe already defined for .toast-pill (App.css) -- the one other
// place in this app with a "premium dark glass" surface -- rather than
// inventing a third visual language. Two ways in: Google and an
// admin-created email/password account -- but Google is link-only, not
// sign-up (see backend/app/routers/auth.py's auth_google): every account
// is admin-created, Google just authenticates one that already exists.
export default function LoginPage({
  onCredential,
  onPasswordLogin,
  systemName = 'Road Inventory & Surface Diagram System',
  agencyName = 'Road Inventory Management',
  logoUrl = null,
}) {
  const [verifying, setVerifying] = useState(false)
  const [error, setError] = useState(null)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [submitting, setSubmitting] = useState(false)

  async function handleCredential(idToken) {
    setVerifying(true)
    setError(null)
    try {
      await onCredential(idToken)
    } catch (err) {
      // This catch only fires once a credential was actually obtained and
      // OUR backend rejected it (no account for that email, email not
      // verified, etc.) -- Google's own GIS-level failures (popup blocked,
      // FedCM unavailable) go through handleGoogleError below instead, so
      // err.message here is always a real, safe-to-show backend detail.
      console.error('Google sign-in rejected:', err)
      setError(err.message || FALLBACK_ERROR_MESSAGE)
      setVerifying(false)
    }
  }

  function handleGoogleError(message) {
    setError(message)
    setVerifying(false)
  }

  async function handlePasswordSubmit(e) {
    e.preventDefault()
    setSubmitting(true)
    setError(null)
    try {
      await onPasswordLogin(email.trim(), password)
    } catch (err) {
      setError(err.message || 'Invalid email or password.')
    } finally {
      setSubmitting(false)
    }
  }

  const busy = verifying || submitting

  return (
    <div className="login-page">
      <div className="login-card">
        <div className="login-page-hero">
          <div className="login-page-hero-content">
            <img src={logoUrl || '/logo.svg'} alt="" className="login-page-logo-badge" />
            <div className="login-page-hero-text">
              <h1 className="login-page-title">{systemName}</h1>
              <p className="login-page-subtitle">{agencyName}</p>
            </div>
          </div>
          <svg className="login-page-hero-wave" viewBox="0 0 400 32" preserveAspectRatio="none" aria-hidden="true">
            <path d="M0,16 C100,32 300,0 400,16 L400,32 L0,32 Z" fill="#0f172a" />
          </svg>
        </div>

        <div className="login-page-divider" aria-hidden="true" />

        <p className="login-page-message">Sign in to access the system.</p>

        {error && <p className="login-page-error">{error}</p>}

        <div className="login-page-google-wrap">
          {verifying ? (
            <div className="login-page-verifying">
              <span className="login-page-spinner" /> Signing in…
            </div>
          ) : (
            <GoogleSignInButton onCredential={handleCredential} onError={handleGoogleError} />
          )}
        </div>

        <div className="login-page-divider login-page-divider-labeled" aria-hidden="true">
          <span>or sign in with your account</span>
        </div>

        <form className="login-page-password-form" onSubmit={handlePasswordSubmit}>
          <input
            type="email"
            className="login-page-input"
            placeholder="Email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            disabled={busy}
            required
          />
          <div className="admin-password-field">
            <input
              type={showPassword ? 'text' : 'password'}
              className="login-page-input admin-form-input"
              placeholder="Password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              disabled={busy}
              required
            />
            <button
              type="button"
              className="admin-password-toggle"
              onClick={() => setShowPassword((v) => !v)}
              tabIndex={-1}
              aria-label={showPassword ? 'Hide password' : 'Show password'}
            >
              <EyeIcon visible={showPassword} />
            </button>
          </div>
          <button type="submit" className="login-page-submit-btn" disabled={busy || !email.trim() || !password}>
            {submitting ? 'Signing in…' : 'Sign in'}
          </button>
        </form>

        <p className="login-page-note">We only use your name, email, and profile photo.</p>
      </div>
    </div>
  )
}
