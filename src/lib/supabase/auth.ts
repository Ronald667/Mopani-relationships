import { Capacitor } from '@capacitor/core'
import { hasDirectClientSupabase, hydrateSupabaseFromServerConfig, supabase } from './client'

export interface VerifiedEmailUser {
  id: string
  email: string
}

// Held strictly in JS memory (never persisted to localStorage/sessionStorage)
const verifiedTokensByEmail = new Map<string, string>()
let latestVerifiedSession: { email: string; authUserId: string; accessToken: string } | null = null

function normalizeEmail(email?: string): string {
  return (email || '').trim().toLowerCase()
}

export function setVerifiedAuthToken(
  email: string,
  accessToken: string,
  authUserId = ''
): void {
  const cleanEmail = normalizeEmail(email)
  if (!cleanEmail || !accessToken) return
  verifiedTokensByEmail.set(cleanEmail, accessToken)
  latestVerifiedSession = {
    email: cleanEmail,
    authUserId,
    accessToken,
  }
}

export function getVerifiedAuthToken(email?: string): string {
  const cleanEmail = normalizeEmail(email)
  if (!cleanEmail) return ''
  return verifiedTokensByEmail.get(cleanEmail) || ''
}

export function getLatestVerifiedEmailSession(): {
  email: string
  authUserId: string
  accessToken: string
} | null {
  return latestVerifiedSession
}

export function clearVerifiedAuthToken(email?: string): void {
  const cleanEmail = normalizeEmail(email)
  if (cleanEmail) {
    verifiedTokensByEmail.delete(cleanEmail)
    if (latestVerifiedSession?.email === cleanEmail) {
      latestVerifiedSession = null
    }
    return
  }
  verifiedTokensByEmail.clear()
  latestVerifiedSession = null
}

export async function sendEmailVerificationOtp(email: string): Promise<{
  ok: boolean
  email?: string
  error?: string
}> {
  const cleanEmail = normalizeEmail(email)
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    return { ok: false, error: 'Please enter a valid email address.' }
  }

  await hydrateSupabaseFromServerConfig()
  const nativeOrigin = (
    (import.meta.env.VITE_API_BASE_URL as string | undefined) || 'https://mopani-relationships.vercel.app'
  )
    .trim()
    .replace(/\/+$/, '')
  const redirectTo = Capacitor.isNativePlatform()
    ? nativeOrigin
    : typeof window !== 'undefined'
    ? `${window.location.origin}${window.location.pathname}`
    : undefined

  if (hasDirectClientSupabase()) {
    try {
      const { error } = await supabase.auth.signInWithOtp({
        email: cleanEmail,
        options: {
          shouldCreateUser: true,
          ...(redirectTo ? { emailRedirectTo: redirectTo } : {}),
        },
      })
      if (!error) {
        return { ok: true, email: cleanEmail }
      }
    } catch {
      // fall through to server proxy
    }
  }

  try {
    const res = await fetch('/api/auth/send-email-otp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: cleanEmail, redirectTo }),
    })
    const json = (await res.json().catch(() => ({}))) as {
      ok?: boolean
      email?: string
      error?: string
    }
    if (!res.ok || !json.ok) {
      return {
        ok: false,
        error: json.error || 'Could not send verification email right now.',
      }
    }
    return { ok: true, email: json.email || cleanEmail }
  } catch (err: unknown) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Unable to reach verification service.',
    }
  }
}

export async function verifyEmailOtpCode(
  email: string,
  token: string
): Promise<{
  ok: boolean
  accessToken?: string
  user?: VerifiedEmailUser
  error?: string
}> {
  const cleanEmail = normalizeEmail(email)
  const cleanCode = (token || '').trim().replace(/\s+/g, '')
  if (!cleanEmail || !cleanCode) {
    return { ok: false, error: 'Please enter the verification code from your email.' }
  }

  await hydrateSupabaseFromServerConfig()

  if (hasDirectClientSupabase()) {
    try {
      const { data, error } = await supabase.auth.verifyOtp({
        email: cleanEmail,
        token: cleanCode,
        type: 'email',
      })
      if (!error && data?.user && data?.session?.access_token) {
        const verifiedEmail = normalizeEmail(data.user.email || cleanEmail)
        setVerifiedAuthToken(verifiedEmail, data.session.access_token, data.user.id)
        return {
          ok: true,
          accessToken: data.session.access_token,
          user: { id: data.user.id, email: verifiedEmail },
        }
      }
    } catch {
      // fall through to server proxy
    }
  }

  try {
    const res = await fetch('/api/auth/verify-email-otp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: cleanEmail, token: cleanCode }),
    })
    const json = (await res.json().catch(() => ({}))) as {
      ok?: boolean
      accessToken?: string
      user?: VerifiedEmailUser
      error?: string
    }
    if (!res.ok || !json.ok || !json.accessToken || !json.user?.email) {
      return {
        ok: false,
        error: json.error || 'Invalid or expired verification code. Please try again.',
      }
    }
    const verifiedEmail = normalizeEmail(json.user.email)
    setVerifiedAuthToken(verifiedEmail, json.accessToken, json.user.id)
    return {
      ok: true,
      accessToken: json.accessToken,
      user: { id: json.user.id, email: verifiedEmail },
    }
  } catch (err: unknown) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Unable to verify code right now.',
    }
  }
}

export async function consumeEmailVerificationFromUrl(): Promise<{
  verified: boolean
  email?: string
  authUserId?: string
  accessToken?: string
  error?: string
} | null> {
  if (typeof window === 'undefined') return null

  const rawHash = window.location.hash.startsWith('#') ? window.location.hash.slice(1) : ''
  const hashParams = new URLSearchParams(rawHash)
  const searchParams = new URLSearchParams(window.location.search)

  const accessToken = hashParams.get('access_token') || ''
  const tokenHash = searchParams.get('token_hash') || hashParams.get('token_hash') || ''
  const type = searchParams.get('type') || hashParams.get('type') || 'email'
  const urlError =
    hashParams.get('error_description') ||
    searchParams.get('error_description') ||
    hashParams.get('error') ||
    searchParams.get('error') ||
    ''

  if (!accessToken && !tokenHash && !urlError) {
    return null
  }

  window.history.replaceState({}, document.title, window.location.pathname)

  if (urlError && !accessToken && !tokenHash) {
    return {
      verified: false,
      error: urlError.replace(/\+/g, ' '),
    }
  }

  try {
    const res = await fetch('/api/auth/verify-email-link', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...(accessToken ? { accessToken } : {}),
        ...(tokenHash ? { tokenHash, type } : {}),
      }),
    })
    const json = (await res.json().catch(() => ({}))) as {
      ok?: boolean
      accessToken?: string
      user?: VerifiedEmailUser
      error?: string
    }
    if (!res.ok || !json.ok || !json.accessToken || !json.user?.email) {
      return {
        verified: false,
        error: json.error || 'Verification link is invalid or expired. Please request a new code.',
      }
    }
    const verifiedEmail = normalizeEmail(json.user.email)
    setVerifiedAuthToken(verifiedEmail, json.accessToken, json.user.id)
    return {
      verified: true,
      email: verifiedEmail,
      authUserId: json.user.id,
      accessToken: json.accessToken,
    }
  } catch (err: unknown) {
    return {
      verified: false,
      error: err instanceof Error ? err.message : 'Unable to confirm verification link.',
    }
  }
}

export async function signInWithEmailPassword(
  email: string,
  password: string
): Promise<{
  ok: boolean
  accessToken?: string
  user?: VerifiedEmailUser
  error?: string
}> {
  const cleanEmail = normalizeEmail(email)
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    return { ok: false, error: 'Please enter a valid email address.' }
  }
  if (!password || password.length < 6) {
    return { ok: false, error: 'Please enter your password.' }
  }

  await hydrateSupabaseFromServerConfig()

  if (hasDirectClientSupabase()) {
    try {
      const { data, error } = await supabase.auth.signInWithPassword({
        email: cleanEmail,
        password,
      })
      if (!error && data?.user && data?.session?.access_token) {
        const verifiedEmail = normalizeEmail(data.user.email || cleanEmail)
        setVerifiedAuthToken(verifiedEmail, data.session.access_token, data.user.id)
        return {
          ok: true,
          accessToken: data.session.access_token,
          user: { id: data.user.id, email: verifiedEmail },
        }
      }
      if (error && /invalid login credentials/i.test(error.message || '')) {
        return {
          ok: false,
          error:
            'Invalid email or password. If you registered with a one-time code and have not set a password yet, sign in with a One-Time Email Code first.',
        }
      }
    } catch {
      // fall through to server proxy
    }
  }

  try {
    const res = await fetch('/api/auth/login-password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: cleanEmail, password }),
    })
    const json = (await res.json().catch(() => ({}))) as {
      ok?: boolean
      accessToken?: string
      user?: VerifiedEmailUser
      error?: string
    }
    if (!res.ok || !json.ok || !json.accessToken || !json.user?.email) {
      return {
        ok: false,
        error: json.error || 'Invalid email or password.',
      }
    }
    const verifiedEmail = normalizeEmail(json.user.email)
    setVerifiedAuthToken(verifiedEmail, json.accessToken, json.user.id)
    return {
      ok: true,
      accessToken: json.accessToken,
      user: { id: json.user.id, email: verifiedEmail },
    }
  } catch (err: unknown) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Unable to sign in right now.',
    }
  }
}

export async function setAccountPassword(
  password: string,
  explicitToken?: string
): Promise<{
  ok: boolean
  needsReauth?: boolean
  error?: string
}> {
  if (!password || password.length < 8 || password.length > 128) {
    return {
      ok: false,
      error: 'Password must be at least 8 characters long.',
    }
  }

  await hydrateSupabaseFromServerConfig()

  let token = (explicitToken || latestVerifiedSession?.accessToken || '').trim()

  if (!token && hasDirectClientSupabase()) {
    try {
      const { data } = await supabase.auth.getSession()
      if (data?.session?.access_token) {
        token = data.session.access_token
        const sessionEmail = normalizeEmail(data.session.user?.email)
        if (sessionEmail) {
          setVerifiedAuthToken(sessionEmail, token, data.session.user?.id || '')
        }
      }
    } catch {
      // ignore session lookup failure
    }
  }

  if (hasDirectClientSupabase() && !explicitToken) {
    try {
      const { data: sessionData } = await supabase.auth.getSession()
      if (sessionData?.session?.access_token) {
        const { error } = await supabase.auth.updateUser({ password })
        if (!error) {
          return { ok: true }
        }
      }
    } catch {
      // fall through to authenticated server endpoint
    }
  }

  if (!token) {
    return {
      ok: false,
      needsReauth: true,
      error: 'Please verify your email code once before setting or changing your password.',
    }
  }

  try {
    const res = await fetch('/api/auth/set-password', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Auth-Token': token,
      },
      body: JSON.stringify({ password }),
    })
    const json = (await res.json().catch(() => ({}))) as {
      ok?: boolean
      error?: string
    }
    if (!res.ok || !json.ok) {
      return {
        ok: false,
        needsReauth: res.status === 401,
        error: json.error || 'Could not update your password.',
      }
    }
    return { ok: true }
  } catch (err: unknown) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Unable to save password right now.',
    }
  }
}

export async function signOutAccountSession(): Promise<void> {
  clearVerifiedAuthToken()
  try {
    await hydrateSupabaseFromServerConfig()
    if (hasDirectClientSupabase()) {
      await supabase.auth.signOut().catch(() => {})
    }
  } catch {
    // ignore signOut errors
  }
}

export async function signInWithGoogle(): Promise<{ ok: boolean; error?: string }> {
  await hydrateSupabaseFromServerConfig()
  if (!hasDirectClientSupabase()) {
    return {
      ok: false,
      error: 'Google Sign-In requires Supabase direct client configuration.',
    }
  }
  const nativeOrigin = (
    (import.meta.env.VITE_API_BASE_URL as string | undefined) || 'https://mopani-relationships.vercel.app'
  )
    .trim()
    .replace(/\/+$/, '')
  const redirectTo = Capacitor.isNativePlatform()
    ? nativeOrigin
    : typeof window !== 'undefined'
    ? `${window.location.origin}${window.location.pathname}`
    : undefined

  try {
    const { error } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: {
        redirectTo,
        queryParams: {
          access_type: 'offline',
          prompt: 'select_account',
        },
      },
    })
    if (error) {
      const msg = error.message || ''
      const friendly = /unsupported provider|provider is not enabled/i.test(msg)
        ? 'Google Sign-In is not enabled in your Supabase project yet. Please open your Supabase Dashboard -> Authentication -> Providers -> Google, enable it, and save your credentials.'
        : msg
      return { ok: false, error: friendly }
    }
    return { ok: true }
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Unable to launch Google Sign-In'
    const friendly = /unsupported provider|provider is not enabled/i.test(msg)
      ? 'Google Sign-In is not enabled in your Supabase project yet. Please open your Supabase Dashboard -> Authentication -> Providers -> Google, enable it, and save your credentials.'
      : msg
    return {
      ok: false,
      error: friendly,
    }
  }
}

