import { hasDirectClientSupabase, hydrateSupabaseFromServerConfig, supabase } from '@/lib/supabase'

export const ADMIN_TOKEN_STORAGE_KEY = 'mopani_admin_session_token'

export interface AdminAuthStatus {
  adminEmail: string
  setupRequired: boolean
}

export function getStoredAdminToken(): string {
  try {
    return (sessionStorage.getItem(ADMIN_TOKEN_STORAGE_KEY) || '').trim()
  } catch {
    return ''
  }
}

export function setStoredAdminToken(token: string): void {
  try {
    if (token.trim()) {
      sessionStorage.setItem(ADMIN_TOKEN_STORAGE_KEY, token.trim())
    } else {
      sessionStorage.removeItem(ADMIN_TOKEN_STORAGE_KEY)
    }
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new Event('mopani-auth-changed'))
    }
  } catch {
    // ignore storage errors
  }
}

export function clearStoredAdminToken(): void {
  try {
    sessionStorage.removeItem(ADMIN_TOKEN_STORAGE_KEY)
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new Event('mopani-auth-changed'))
    }
  } catch {
    // ignore storage errors
  }
}

export async function fetchAdminStatus(): Promise<AdminAuthStatus> {
  try {
    const res = await fetch('/api/admin/auth/status')
    const json = (await res.json().catch(() => ({}))) as {
      ok?: boolean
      adminEmail?: string
      setupRequired?: boolean
    }
    if (res.ok && json.ok && json.adminEmail) {
      return {
        adminEmail: json.adminEmail.trim().toLowerCase(),
        setupRequired: Boolean(json.setupRequired),
      }
    }
  } catch {
    // ignore offline check
  }
  return {
    adminEmail: 'phasharonny@gmail.com',
    setupRequired: false,
  }
}

export async function exchangeSupabaseSessionForAdminToken(
  expectedAdminEmail?: string
): Promise<{ ok: boolean; token?: string; adminEmail?: string }> {
  const existing = getStoredAdminToken()
  if (existing) {
    return { ok: true, token: existing, adminEmail: expectedAdminEmail }
  }

  try {
    await hydrateSupabaseFromServerConfig()
    if (!hasDirectClientSupabase()) {
      return { ok: false }
    }
    const { data } = await supabase.auth.getSession()
    const session = data?.session
    const userEmail = session?.user?.email?.trim().toLowerCase() || ''
    if (!session?.access_token || !userEmail) {
      return { ok: false }
    }
    if (expectedAdminEmail && userEmail !== expectedAdminEmail.trim().toLowerCase()) {
      return { ok: false }
    }

    const res = await fetch('/api/admin/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: userEmail,
        supabaseAccessToken: session.access_token,
      }),
    })
    const json = (await res.json().catch(() => ({}))) as {
      ok?: boolean
      token?: string
      adminEmail?: string
    }
    if (res.ok && json.ok && json.token) {
      setStoredAdminToken(json.token)
      return { ok: true, token: json.token, adminEmail: json.adminEmail || userEmail }
    }
  } catch {
    // ignore
  }
  return { ok: false }
}
