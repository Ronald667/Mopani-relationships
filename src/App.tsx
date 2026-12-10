import { useCallback, useEffect, useState } from 'react'
import { APIProvider } from '@vis.gl/react-google-maps'
import { Navbar } from './components/Navbar'
import { Discover } from './pages/Discover'
import { Matches } from './pages/Matches'
import { Chat } from './pages/Chat'
import { Register } from './pages/Register'
import { MyProfile } from './pages/MyProfile'
import { Safety } from './pages/Safety'
import { Privacy } from './pages/Privacy'
import { DeleteData } from './pages/DeleteData'
import { Admin } from './pages/Admin'
import { Logo } from './components/Logo'
import { SupabaseDiagnosticAlert } from './components/SupabaseDiagnosticAlert'
import { OfflineIndicator } from './components/OfflineIndicator'
import { getGoogleMapsApiKey, isGmpQuotaError } from './lib/googleMaps'
import { consumeEmailVerificationFromUrl, signOutAccountSession, supabase, setVerifiedAuthToken, hasDirectClientSupabase } from './lib/supabase'
import {
  clearActiveSessionProfiles,
  confirmBoostCheckout,
  restoreProfileByAuthToken,
} from './utils/profileStorage'
import { PENDING_RESTORE_SESSION_KEY, RestoreProfileModal } from './components/RestoreProfileModal'
import {
  clearStoredAdminToken,
  exchangeSupabaseSessionForAdminToken,
  fetchAdminStatus,
} from './utils/adminSession'

const GOOGLE_MAPS_LIBRARIES = ['marker', 'routes', 'places', 'geometry']

export default function App() {
  const [activeTab, setActiveTab] = useState<string>(() => {
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search)
      if (
        window.location.pathname.toLowerCase() === '/admin' ||
        params.get('admin') === '1' ||
        window.location.hash.toLowerCase() === '#admin'
      ) {
        return 'admin'
      }
    }
    return 'discover'
  })
  const [selectedChatRecipientId, setSelectedChatRecipientId] = useState<string>('')
  const [mapsQuotaExceeded, setMapsQuotaExceeded] = useState<boolean>(false)
  const [boostBanner, setBoostBanner] = useState<{ ok: boolean; text: string } | null>(null)
  const [loginModalOpen, setLoginModalOpen] = useState<boolean>(false)
  const [authLinkStatus, setAuthLinkStatus] = useState<{
    verified: boolean
    email?: string
    error?: string
  } | null>(null)
  const mapsApiKey = getGoogleMapsApiKey()

  const handleMapsApiError = useCallback((err: unknown) => {
    if (isGmpQuotaError(err)) {
      setMapsQuotaExceeded(true)
    }
  }, [])

  useEffect(() => {
    const handleQuotaExceeded = () => setMapsQuotaExceeded(true)
    window.addEventListener('gmp-quota-exceeded', handleQuotaExceeded)
    return () => {
      window.removeEventListener('gmp-quota-exceeded', handleQuotaExceeded)
    }
  }, [])

  useEffect(() => {
    let active = true
    
    // Check direct Supabase OAuth session on mount (e.g. Google sign in return)
    if (hasDirectClientSupabase()) {
      supabase.auth.getSession().then(async ({ data }) => {
        if (!active || !data?.session?.access_token) return
        const accessToken = data.session.access_token
        const userEmail = data.session.user?.email || ''
        const authUserId = data.session.user?.id || ''
        const fullName =
          data.session.user?.user_metadata?.full_name ||
          data.session.user?.user_metadata?.name ||
          ''
        if (accessToken && userEmail) {
          setVerifiedAuthToken(userEmail, accessToken, authUserId)
          const restored = await restoreProfileByAuthToken(accessToken)
          if (!active) return
          if (restored.ok && restored.profile) {
            setBoostBanner({
              ok: true,
              text: `Welcome back, ${restored.profile.full_name}! Signed in with Google.`,
            })
            setActiveTab('myprofile')
            return
          }
          if (restored.ok && !restored.profile) {
            try {
              sessionStorage.setItem('mopani_google_oauth_name', fullName)
            } catch {
              // ignore
            }
            setAuthLinkStatus({ verified: true, email: userEmail })
            setActiveTab('register')
            return
          }
        }
      }).catch(() => {})
    }

    void consumeEmailVerificationFromUrl().then(async (res) => {
      if (!active || !res) return
      let pendingRestore = false
      let hasDraft = false
      try {
        pendingRestore = sessionStorage.getItem(PENDING_RESTORE_SESSION_KEY) === '1'
        hasDraft = Boolean(sessionStorage.getItem('mopani_pending_registration_draft'))
        sessionStorage.removeItem(PENDING_RESTORE_SESSION_KEY)
      } catch {
        // ignore storage errors
      }

      if (res.verified && res.accessToken && (pendingRestore || !hasDraft)) {
        const status = await fetchAdminStatus()
        const adminExchanged = await exchangeSupabaseSessionForAdminToken(status.adminEmail)
        const restored = await restoreProfileByAuthToken(res.accessToken)
        if (!active) return
        if (restored.ok && restored.profile) {
          setBoostBanner({
            ok: true,
            text: `Welcome back, ${restored.profile.full_name}! Your profile has been restored on this device.`,
          })
          setActiveTab('myprofile')
          return
        }
        if (adminExchanged.ok) {
          setBoostBanner({
            ok: true,
            text: 'Admin session verified! Open My Profile for moderation or Messages for the Safety Reports Inbox.',
          })
          setActiveTab('myprofile')
          return
        }
      }

      setAuthLinkStatus({ verified: res.verified, email: res.email, error: res.error })
      setActiveTab('register')
    })

    const params = new URLSearchParams(window.location.search)
    const boostCheckout = params.get('boost_checkout')
    if (boostCheckout === 'cancelled') {
      setBoostBanner({ ok: false, text: 'Boost payment checkout was cancelled.' })
      window.history.replaceState({}, '', window.location.pathname)
    } else if (boostCheckout === 'success') {
      const gateway = params.get('gateway')
      const profileId = params.get('profile_id') || ''
      const reference = params.get('session_id') || params.get('reference') || params.get('trxref') || ''
      if ((gateway === 'stripe' || gateway === 'paystack') && profileId && reference) {
        void confirmBoostCheckout({ profileId, gateway, reference }).then((res) => {
          if (!active) return
          if (res.ok) {
            setBoostBanner({
              ok: true,
              text: 'Payment confirmed! Your profile is now boosted at the top of Discover for 24 hours.',
            })
            setActiveTab('discover')
          } else {
            setBoostBanner({ ok: false, text: res.error || 'Unable to verify boost payment.' })
          }
          window.history.replaceState({}, '', window.location.pathname)
        })
      }
    }

    return () => {
      active = false
    }
  }, [])

  const handleStartPrivateChat = (profileId: string) => {
    setSelectedChatRecipientId(profileId)
    setActiveTab('chat')
  }

  const handleSelectTab = useCallback((tab: string) => {
    if (tab !== 'chat') {
      setSelectedChatRecipientId('')
    } else {
      setSelectedChatRecipientId('')
    }
    setActiveTab(tab)
  }, [])

  const handleGlobalLogout = async () => {
    await signOutAccountSession()
    clearActiveSessionProfiles()
    clearStoredAdminToken()
    setBoostBanner({ ok: true, text: 'You have been logged out cleanly.' })
    setActiveTab('discover')
  }

  const content = (
    <div className="min-h-screen bg-gradient-to-br from-rose-50/60 via-gray-50 to-amber-50/40 flex flex-col font-sans text-gray-800">
      {mapsQuotaExceeded && (
        <div className="bg-amber-50 border-b border-amber-200 text-amber-900 px-4 py-2.5 text-xs md:text-sm text-center sticky top-0 z-50 shadow-sm">
          <span>
            Google Maps Platform quota reached. If you are the app owner, visit{' '}
            <a
              href="https://developers.google.com/maps/ai/ai-studio?utm_campaign=gmp_mcp_codeassist_v1_aistudio#quota_exceeded_errors"
              target="_blank"
              rel="noopener noreferrer"
              className="underline font-semibold text-amber-950 hover:text-amber-800"
            >
              maps developer site
            </a>{' '}
            for instructions to update your account.
          </span>
        </div>
      )}

      <Navbar
        activeTab={activeTab}
        setActiveTab={handleSelectTab}
        onOpenLogin={() => setLoginModalOpen(true)}
        onLogout={() => void handleGlobalLogout()}
      />
      <SupabaseDiagnosticAlert mode="banner" />
      {boostBanner && (
        <div
          className={`px-4 py-2.5 text-xs md:text-sm text-center font-semibold border-b flex items-center justify-center gap-3 ${
            boostBanner.ok
              ? 'bg-amber-50 border-amber-200 text-amber-950'
              : 'bg-red-50 border-red-200 text-red-800'
          }`}
        >
          <span>{boostBanner.text}</span>
          <button
            type="button"
            onClick={() => setBoostBanner(null)}
            className="underline font-bold"
          >
            Dismiss
          </button>
        </div>
      )}

      <main className="flex-1">
        {activeTab === 'discover' && (
          <Discover
            onGoRegister={() => setActiveTab('register')}
            onStartChat={handleStartPrivateChat}
          />
        )}
        {activeTab === 'matches' && (
          <Matches
            onStartChat={handleStartPrivateChat}
            onGoRegister={() => setActiveTab('register')}
            onBack={() => setActiveTab('discover')}
          />
        )}
        {activeTab === 'chat' && (
          <Chat
            initialChatId={selectedChatRecipientId}
            onGoRegister={() => setActiveTab('register')}
            onGoMyProfile={() => setActiveTab('myprofile')}
            onBack={() => setActiveTab('discover')}
          />
        )}
        {activeTab === 'myprofile' && (
          <MyProfile
            onGoRegister={() => setActiveTab('register')}
            onOpenChat={() => handleSelectTab('chat')}
            onBack={() => setActiveTab('discover')}
          />
        )}
        {activeTab === 'register' && (
          <Register
            onComplete={() => setActiveTab('discover')}
            onGoMyProfile={() => setActiveTab('myprofile')}
            onBack={() => setActiveTab('discover')}
            authLinkStatus={authLinkStatus}
          />
        )}
        {activeTab === 'safety' && <Safety onBack={() => setActiveTab('discover')} />}
        {activeTab === 'privacy' && <Privacy onBack={() => setActiveTab('discover')} />}
        {activeTab === 'delete' && <DeleteData onBack={() => setActiveTab('discover')} />}
        {activeTab === 'admin' && (
          <Admin onBack={() => setActiveTab('discover')} onOpenInbox={() => setActiveTab('chat')} />
        )}
      </main>

      <footer className="bg-white border-t border-rose-100 py-8 px-4 sm:px-6 lg:px-8 mt-16 text-center text-xs text-gray-500">
        <div className="max-w-7xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-4">
          <div className="flex items-center gap-2">
            <Logo className="w-8 h-8" />
            <span className="font-bold text-gray-800">Mopani Singles-v2</span>
          </div>
          <div className="space-y-1">
            <p>© {new Date().getFullYear()} Mopani Singles-v2 • Limpopo Romance & Community Safety. POPIA Compliant.</p>
            <p className="text-[11px] text-gray-400">
              Location & distance features use Google Maps (
              <a
                href="https://maps.google.com/help/terms_maps/?utm_campaign=gmp_mcp_codeassist_v1_aistudio"
                target="_blank"
                rel="noopener noreferrer"
                className="underline hover:text-gray-600"
              >
                Google Maps Terms
              </a>
              {' • '}
              <a
                href="https://policies.google.com/privacy?utm_campaign=gmp_mcp_codeassist_v1_aistudio"
                target="_blank"
                rel="noopener noreferrer"
                className="underline hover:text-gray-600"
              >
                Google Privacy Policy
              </a>
              ).
            </p>
          </div>
          <div className="flex gap-4">
            <button onClick={() => setActiveTab('matches')} className="hover:text-rose-700 transition">
              Smart Matches
            </button>
            <button onClick={() => setActiveTab('myprofile')} className="hover:text-rose-700 transition">
              My Profile
            </button>
            <button onClick={() => setActiveTab('safety')} className="hover:text-rose-700 transition">
              Safety
            </button>
            <button onClick={() => setActiveTab('privacy')} className="hover:text-rose-700 transition">
              POPIA Privacy
            </button>
          </div>
        </div>
      </footer>

      <RestoreProfileModal
        isOpen={loginModalOpen}
        onClose={() => setLoginModalOpen(false)}
        onRestored={(restoredProfile) => {
          setLoginModalOpen(false)
          setBoostBanner({
            ok: true,
            text: `Welcome back, ${restoredProfile.full_name}! You are now logged in.`,
          })
          setActiveTab('myprofile')
        }}
        onNeedsRegistration={(verifiedEmail) => {
          setLoginModalOpen(false)
          setAuthLinkStatus({ verified: true, email: verifiedEmail })
          setActiveTab('register')
        }}
        onAdminSignIn={() => {
          setLoginModalOpen(false)
          setBoostBanner({
            ok: true,
            text: 'Admin session verified! Open My Profile for moderation or Messages for the Safety Reports Inbox.',
          })
          setActiveTab('myprofile')
        }}
      />
      <OfflineIndicator />
    </div>
  )

  if (!mapsApiKey) {
    return content
  }

  return (
    <APIProvider
      apiKey={mapsApiKey}
      language="en"
      region="ZA"
      libraries={GOOGLE_MAPS_LIBRARIES}
      onError={handleMapsApiError}
    >
      {content}
    </APIProvider>
  )
}
