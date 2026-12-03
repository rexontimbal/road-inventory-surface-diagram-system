import { useState } from 'react'
import GoogleSignInButton from './GoogleSignInButton'

const FALLBACK_ERROR_MESSAGE = "This account isn't allowed yet. Please contact the administrator."

// Full-page sign-in gate -- the system has no guest/anonymous access, so
// this is what renders in place of the entire app shell until sign-in
// succeeds (see App.jsx). Dark-glass card styling deliberately reuses the
// exact recipe already defined for .toast-pill (App.css) -- the one other
// place in this app with a "premium dark glass" surface -- rather than
// inventing a third visual language. Two ways in: Google and an
// admin-created email/password account -- but Google is link-only, not
// sign-up (see backend/app/routers/auth.py's auth_google): every account
// is admin-created, Google just authenticates one that already exists.
export default function LoginPage({ onCredential, onPasswordLogin }) {
  const [verifying, setVerifying] = useState(false)
  const [error, setError] = useState(null)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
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
        <div className="login-page-logo-wrap">
          <img src="/favicon.svg" alt="" width="28" height="28" className="login-page-logo" />
        </div>
        <h1 className="login-page-title">Road Inventory &amp; Surface Diagram System</h1>
        <p className="login-page-subtitle">Excel-Based Road Inventory Management</p>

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
          <input
            type="password"
            className="login-page-input"
            placeholder="Password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            disabled={busy}
            required
          />
          <button type="submit" className="login-page-submit-btn" disabled={busy || !email.trim() || !password}>
            {submitting ? 'Signing in…' : 'Sign in'}
          </button>
        </form>

        <p className="login-page-note">We only use your name, email, and profile photo.</p>
      </div>
    </div>
  )
}
