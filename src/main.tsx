import { createRoot } from 'react-dom/client'
import { Capacitor } from '@capacitor/core'
import { registerSW } from 'virtual:pwa-register'
import App from './App.tsx'
import { hydrateSupabaseFromServerConfig } from './lib/supabase'
import { hydrateGoogleMapsConfig, triggerGmpQuotaExceeded } from './lib/googleMaps'
import './index.css'

const DEFAULT_NATIVE_API_BASE_URL = 'https://mopani-relationships.vercel.app'

function installNativeApiFetchBridge() {
  if (typeof window === 'undefined') return
  const configuredBase = (
    (import.meta.env.VITE_API_BASE_URL as string | undefined) || ''
  )
    .trim()
    .replace(/\/+$/, '')
  const isNative = Capacitor.isNativePlatform()
  const apiBase = configuredBase || (isNative ? DEFAULT_NATIVE_API_BASE_URL : '')
  if (!apiBase) return

  const nativeFetch = window.fetch.bind(window)
  window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    if (typeof input === 'string' && input.startsWith('/api/')) {
      return nativeFetch(`${apiBase}${input}`, init)
    }
    if (input instanceof URL && input.origin === window.location.origin && input.pathname.startsWith('/api/')) {
      return nativeFetch(`${apiBase}${input.pathname}${input.search}`, init)
    }
    return nativeFetch(input, init)
  }
}

installNativeApiFetchBridge()

;(window as unknown as { gm_authFailure?: () => void }).gm_authFailure = () => {
  triggerGmpQuotaExceeded()
}

const origConsoleError = console.error
console.error = (...args: unknown[]) => {
  origConsoleError.apply(console, args)
  const msg = args.map((a) => String(a)).join(' ')
  if (msg.includes('OverQuotaMapError') || msg.includes('QuotaExceededError')) {
    triggerGmpQuotaExceeded()
  }
}

async function bootstrap() {
  if (!Capacitor.isNativePlatform() && 'serviceWorker' in navigator) {
    try {
      registerSW({ immediate: true })
    } catch {
      // ignore if service worker registration is blocked in embedded preview
    }
  }
  await Promise.all([hydrateSupabaseFromServerConfig(), hydrateGoogleMapsConfig()])
  createRoot(document.getElementById('root')!).render(<App />)
}

bootstrap()
