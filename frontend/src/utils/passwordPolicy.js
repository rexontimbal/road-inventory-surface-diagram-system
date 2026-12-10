// Shared by ChangePasswordPage (forced first-login change) and
// MyChangePasswordModal (self-service, from the user menu) -- both need the
// exact same criteria so "strong" means the same thing everywhere, and so
// they match the one policy the backend actually enforces (see
// backend/app/routers/auth.py's change_password: these are the same checks,
// made MANDATORY server-side only when SystemSettings.enforce_strong_passwords
// is on -- otherwise they're advisory, which is why the UI labels them
// "(recommended)").
export const MIN_PASSWORD_LENGTH = 8
export const PASSWORD_CRITERIA = [
  { label: 'At least 8 characters', test: (pw) => pw.length >= MIN_PASSWORD_LENGTH },
  { label: 'One uppercase letter', test: (pw) => /[A-Z]/.test(pw) },
  { label: 'One number', test: (pw) => /[0-9]/.test(pw) },
  { label: 'One special character', test: (pw) => /[^A-Za-z0-9]/.test(pw) },
]

// A simple, deterministic 3-tier read of the same criteria above -- not a
// separate/fancier entropy calculation, so the meter's color never
// disagrees with the checklist sitting right below it.
export function getPasswordStrength(password) {
  if (!password) return { level: 0, label: 'Empty' }
  const metCount = PASSWORD_CRITERIA.filter((c) => c.test(password)).length
  if (metCount <= 1) return { level: 1, label: 'Weak' }
  if (metCount <= 3) return { level: 2, label: 'Fair' }
  return { level: 3, label: 'Strong' }
}
