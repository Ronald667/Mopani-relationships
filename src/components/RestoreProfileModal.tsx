import React, { useEffect, useState } from 'react'
import {
  AlertCircle,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  LogIn,
  MailCheck,
  RefreshCw,
  ShieldCheck,
  UserPlus,
  X,
} from 'lucide-react'
import {
  sendEmailVerificationOtp,
  signInWithEmailPassword,
  signInWithGoogle,
  verifyEmailOtpCode,
} from '@/lib/supabase'
import { Profile, restoreProfileByAuthToken } from '@/utils/profileStorage'
import { fetchAdminStatus, setStoredAdminToken } from '@/utils/adminSession'

export const PENDING_RESTORE_SESSION_KEY = 'mopani_pending_restore_signin'

interface RestoreProfileModalProps {
  isOpen: boolean
  initialEmail?: string
  onClose: () => void
  onRestored: (profile: Profile) => void
  onNeedsRegistration: (verifiedEmail: string) => void
  onAdminSignIn?: () => void
}

export function RestoreProfileModal({
  isOpen,
  initialEmail = '',
  onClose,
  onRestored,
  onNeedsRegistration,
  onAdminSignIn,
}: RestoreProfileModalProps) {
  const [authMode, setAuthMode] = useState<'password' | 'otp'>('password')
  const [step, setStep] = useState<'email' | 'otp' | 'missing'>('email')
  const [email, setEmail] = useState(initialEmail)
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [otpCode, setOtpCode] = useState('')
  const [cooldown, setCooldown] = useState(0)
  const [sending, setSending] = useState(false)
  const [verifying, setVerifying] = useState(false)
  const [errorMsg, setErrorMsg] = useState('')
  const [infoMsg, setInfoMsg] = useState('')
  const [verifiedEmptyEmail, setVerifiedEmptyEmail] = useState('')
  const [adminEmail, setAdminEmail] = useState('phasharonny@gmail.com')
  const [adminSessionUnlocked, setAdminSessionUnlocked] = useState(false)

  useEffect(() => {
    if (!isOpen) return
    setAuthMode('password')
    setStep('email')
    setEmail(initialEmail)
    setPassword('')
    setShowPassword(false)
    setOtpCode('')
    setErrorMsg('')
    setInfoMsg('')
    setVerifiedEmptyEmail('')
    setAdminSessionUnlocked(false)
    void fetchAdminStatus().then((status) => {
      setAdminEmail(status.adminEmail)
    })
  }, [isOpen, initialEmail])

  useEffect(() => {
    if (cooldown <= 0) return
    const timer = window.setInterval(() => {
      setCooldown((prev) => (prev <= 1 ? 0 : prev - 1))
    }, 1000)
    return () => window.clearInterval(timer)
  }, [cooldown])

  if (!isOpen) return null

  const completeSignInWithToken = async (cleanEmail: string, accessToken: string) => {
    const restored = await restoreProfileByAuthToken(accessToken)
    try {
      sessionStorage.removeItem(PENDING_RESTORE_SESSION_KEY)
    } catch {
      // ignore
    }

    if (cleanEmail === adminEmail.toLowerCase()) {
      try {
        const adminLoginRes = await fetch('/api/admin/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            email: cleanEmail,
            supabaseAccessToken: accessToken,
          }),
        })
        const adminJson = (await adminLoginRes.json().catch(() => ({}))) as {
          ok?: boolean
          token?: string
        }
        if (adminLoginRes.ok && adminJson.ok && adminJson.token) {
          setStoredAdminToken(adminJson.token)
          setAdminSessionUnlocked(true)
        }
      } catch {
        // ignore
      }
    }

    if (!restored.ok) {
      setErrorMsg(restored.error || 'Could not restore your profile.')
      return
    }

    if (!restored.profile) {
      setVerifiedEmptyEmail(restored.email || cleanEmail)
      setStep('missing')
      return
    }

    onRestored(restored.profile)
  }

  const handlePasswordLogin = async (e: React.FormEvent) => {
    e.preventDefault()
    if (verifying) return
    setErrorMsg('')
    setInfoMsg('')

    const cleanEmail = email.trim().toLowerCase()
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setErrorMsg('Please enter the email address linked to your profile.')
      return
    }
    if (!password || password.length < 6) {
      setErrorMsg('Please enter your password.')
      return
    }

    setVerifying(true)
    try {
      const loginRes = await signInWithEmailPassword(cleanEmail, password)
      if (!loginRes.ok || !loginRes.accessToken) {
        setErrorMsg(loginRes.error || 'Invalid email or password.')
        return
      }
      await completeSignInWithToken(cleanEmail, loginRes.accessToken)
    } finally {
      setVerifying(false)
    }
  }

  const handleSendCode = async (e?: React.FormEvent) => {
    if (e) e.preventDefault()
    if (sending) return
    setErrorMsg('')
    setInfoMsg('')

    const cleanEmail = email.trim().toLowerCase()
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setErrorMsg('Please enter the email address linked to your profile.')
      return
    }

    try {
      sessionStorage.setItem(PENDING_RESTORE_SESSION_KEY, '1')
    } catch {
      // ignore storage errors
    }

    setSending(true)
    try {
      const res = await sendEmailVerificationOtp(cleanEmail)
      if (!res.ok) {
        setErrorMsg(res.error || 'Could not send sign-in code.')
        return
      }
      setCooldown(60)
      setOtpCode('')
      setStep('otp')
      setInfoMsg(`We sent a sign-in code and link to ${cleanEmail}. Check your inbox or spam folder.`)
    } finally {
      setSending(false)
    }
  }

  const handleVerifyAndRestore = async (e: React.FormEvent) => {
    e.preventDefault()
    if (verifying) return
    setErrorMsg('')

    const cleanEmail = email.trim().toLowerCase()
    if (!otpCode.trim()) {
      setErrorMsg('Please enter the verification code from your email.')
      return
    }

    setVerifying(true)
    try {
      const otpRes = await verifyEmailOtpCode(cleanEmail, otpCode)
      if (!otpRes.ok || !otpRes.accessToken) {
        setErrorMsg(otpRes.error || 'Invalid or expired code. Please request a new code.')
        return
      }
      await completeSignInWithToken(cleanEmail, otpRes.accessToken)
    } finally {
      setVerifying(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-xs">
      <div className="bg-white rounded-3xl max-w-md w-full p-6 sm:p-7 shadow-2xl border border-rose-100 space-y-5">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-10 h-10 rounded-full bg-rose-50 text-rose-700 flex items-center justify-center shrink-0">
              <KeyRound className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-lg font-bold text-gray-900">Log In to Your Profile</h3>
              <p className="text-xs text-gray-500">Access your Mopani Singles profile on any device</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close sign-in modal"
            className="min-h-[44px] min-w-[44px] flex items-center justify-center text-gray-400 hover:text-gray-700 rounded-xl hover:bg-gray-100 transition"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {step !== 'missing' && (
          <div className="space-y-3">
            <button
              type="button"
              onClick={async () => {
                setErrorMsg('')
                const res = await signInWithGoogle()
                if (!res.ok) {
                  setErrorMsg(res.error || 'Could not launch Google Sign-In.')
                }
              }}
              className="w-full min-h-[46px] bg-white hover:bg-gray-50 border border-gray-300 text-gray-800 font-bold px-4 py-3 rounded-xl shadow-xs transition flex items-center justify-center gap-2.5 text-sm"
            >
              <svg className="w-5 h-5 shrink-0" viewBox="0 0 24 24">
                <path
                  fill="#4285F4"
                  d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.66-5.17 3.66-9.17z"
                />
                <path
                  fill="#34A853"
                  d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.13 0-5.78-2.11-6.73-4.96H1.19v3.15C3.17 21.36 7.23 24 12 24z"
                />
                <path
                  fill="#FBBC05"
                  d="M5.27 14.24c-.25-.72-.38-1.49-.38-2.24s.13-1.52.38-2.24V6.61H1.19C.43 8.15 0 9.89 0 12s.43 3.85 1.19 5.39l4.08-3.15z"
                />
                <path
                  fill="#EA4335"
                  d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.23 0 3.17 2.64 1.19 6.61l4.08 3.15c.95-2.85 3.6-4.96 6.73-4.96z"
                />
              </svg>
              <span>Continue with Google</span>
            </button>

            <div className="relative flex py-0.5 items-center">
              <div className="flex-grow border-t border-gray-200"></div>
              <span className="flex-shrink mx-3 text-xs font-semibold text-gray-400 uppercase">Or email</span>
              <div className="flex-grow border-t border-gray-200"></div>
            </div>
          </div>
        )}

        {step !== 'missing' && (
          <div className="grid grid-cols-2 gap-1.5 bg-gray-100 p-1 rounded-xl">
            <button
              type="button"
              onClick={() => {
                setAuthMode('password')
                setStep('email')
                setErrorMsg('')
                setInfoMsg('')
              }}
              className={`min-h-[38px] rounded-lg text-xs font-bold transition flex items-center justify-center gap-1.5 ${
                authMode === 'password'
                  ? 'bg-white text-rose-800 shadow-xs'
                  : 'text-gray-600 hover:text-gray-900'
              }`}
            >
              <Lock className="w-3.5 h-3.5" /> Email &amp; Password
            </button>
            <button
              type="button"
              onClick={() => {
                setAuthMode('otp')
                setStep('email')
                setErrorMsg('')
                setInfoMsg('')
              }}
              className={`min-h-[38px] rounded-lg text-xs font-bold transition flex items-center justify-center gap-1.5 ${
                authMode === 'otp'
                  ? 'bg-white text-rose-800 shadow-xs'
                  : 'text-gray-600 hover:text-gray-900'
              }`}
            >
              <MailCheck className="w-3.5 h-3.5" /> Email Code
            </button>
          </div>
        )}

        {errorMsg && (
          <div className="bg-red-50 border border-red-200 text-red-700 px-3.5 py-2.5 rounded-xl text-xs font-semibold flex items-start gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{errorMsg}</span>
          </div>
        )}

        {infoMsg && step !== 'missing' && (
          <div className="bg-emerald-50 border border-emerald-200 text-emerald-800 px-3.5 py-2.5 rounded-xl text-xs font-semibold flex items-start gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{infoMsg}</span>
          </div>
        )}

        {authMode === 'password' && step !== 'missing' && (
          <form onSubmit={handlePasswordLogin} className="space-y-4">
            <div>
              <label className="block text-xs font-semibold text-gray-700 mb-1">
                Email Address
              </label>
              <input
                required
                type="email"
                autoComplete="email"
                placeholder="you@example.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full min-h-[44px] border border-gray-300 rounded-xl px-3.5 py-2.5 text-sm focus:ring-2 focus:ring-rose-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-gray-700 mb-1">
                Password
              </label>
              <div className="relative">
                <input
                  required
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="current-password"
                  placeholder="Enter your password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full min-h-[44px] border border-gray-300 rounded-xl pl-3.5 pr-11 py-2.5 text-sm focus:ring-2 focus:ring-rose-500 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  className="absolute right-2 top-1/2 -translate-y-1/2 min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-gray-500 hover:text-gray-800 hover:bg-gray-100 transition"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={verifying}
              className="w-full min-h-[46px] bg-rose-700 hover:bg-rose-800 disabled:opacity-60 text-white font-bold px-4 py-3 rounded-xl shadow-md transition flex items-center justify-center gap-2 text-sm"
            >
              <LogIn className="w-4 h-4" />
              {verifying ? 'Logging In...' : 'Log In'}
            </button>

            <div className="text-center pt-1">
              <button
                type="button"
                onClick={() => {
                  setAuthMode('otp')
                  setStep('email')
                  setErrorMsg('')
                  setInfoMsg('')
                }}
                className="text-xs font-semibold text-rose-700 hover:text-rose-900 underline"
              >
                Forgot password or no password set yet? Sign in with Email Code
              </button>
            </div>
          </form>
        )}

        {authMode === 'otp' && step === 'email' && (
          <form onSubmit={handleSendCode} className="space-y-4">
            <p className="text-xs sm:text-sm text-gray-600 leading-relaxed">
              Enter your registered email address to receive a one-time sign-in code. Once signed in, you can set or update your login password anytime in My Profile.
            </p>
            <div>
              <label className="block text-xs font-semibold text-gray-700 mb-1">
                Registered Email Address
              </label>
              <input
                required
                type="email"
                placeholder="you@example.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full min-h-[44px] border border-gray-300 rounded-xl px-3.5 py-2.5 text-sm focus:ring-2 focus:ring-rose-500 focus:outline-none"
              />
            </div>
            <button
              type="submit"
              disabled={sending}
              className="w-full min-h-[46px] bg-rose-700 hover:bg-rose-800 disabled:opacity-60 text-white font-bold px-4 py-3 rounded-xl shadow-md transition flex items-center justify-center gap-2 text-sm"
            >
              <MailCheck className="w-4 h-4" />
              {sending ? 'Sending Code...' : 'Send Sign-In Code'}
            </button>
          </form>
        )}

        {authMode === 'otp' && step === 'otp' && (
          <form onSubmit={handleVerifyAndRestore} className="space-y-4">
            <div>
              <label className="block text-xs font-semibold text-gray-700 mb-1">
                Verification Code
              </label>
              <input
                required
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                placeholder="Enter code from email"
                value={otpCode}
                onChange={(e) => setOtpCode(e.target.value.replace(/[^0-9a-zA-Z]/g, '').slice(0, 12))}
                className="w-full min-h-[48px] border border-gray-300 rounded-xl px-3.5 py-2.5 text-center text-lg font-mono tracking-widest focus:ring-2 focus:ring-rose-500 focus:outline-none"
              />
            </div>

            <button
              type="submit"
              disabled={verifying || !otpCode.trim()}
              className="w-full min-h-[46px] bg-rose-700 hover:bg-rose-800 disabled:opacity-60 text-white font-bold px-4 py-3 rounded-xl shadow-md transition text-sm"
            >
              {verifying ? 'Restoring Profile...' : 'Verify & Log In'}
            </button>

            <div className="flex items-center justify-between text-xs pt-1">
              <button
                type="button"
                onClick={() => {
                  setStep('email')
                  setErrorMsg('')
                  setInfoMsg('')
                }}
                className="text-gray-600 hover:text-gray-900 underline"
              >
                Use different email
              </button>
              <button
                type="button"
                disabled={cooldown > 0 || sending}
                onClick={() => void handleSendCode()}
                className="text-rose-700 font-semibold disabled:opacity-50 flex items-center gap-1"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${sending ? 'animate-spin' : ''}`} />
                {cooldown > 0 ? `Resend in ${cooldown}s` : 'Resend Code'}
              </button>
            </div>
          </form>
        )}

        {step === 'missing' && (
          <div className="space-y-4">
            <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4 text-xs sm:text-sm text-amber-950 leading-relaxed">
              Your email <strong>{verifiedEmptyEmail}</strong> is verified, and no existing profile is linked to it yet. You can create your profile now without re-verifying your email.
            </div>
            {adminSessionUnlocked && onAdminSignIn && (
              <button
                type="button"
                onClick={onAdminSignIn}
                className="w-full min-h-[46px] bg-gray-900 hover:bg-black text-white font-bold px-4 py-3 rounded-xl shadow-md transition flex items-center justify-center gap-2 text-sm"
              >
                <ShieldCheck className="w-4 h-4 text-amber-400" />
                Open Admin Safety &amp; Reports
              </button>
            )}
            <button
              type="button"
              onClick={() => onNeedsRegistration(verifiedEmptyEmail)}
              className="w-full min-h-[46px] bg-rose-700 hover:bg-rose-800 text-white font-bold px-4 py-3 rounded-xl shadow-md transition flex items-center justify-center gap-2 text-sm"
            >
              <UserPlus className="w-4 h-4" />
              Create Profile with {verifiedEmptyEmail}
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
