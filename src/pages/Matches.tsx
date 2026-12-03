import { useState, useEffect, useCallback, useMemo } from 'react'
import { supabase } from '@/lib/supabase'
import { calculateCompatibility, MatchResult } from '@/utils/matchingAlgorithm'
import { BackButton } from '@/components/BackButton'
import { ProfileAvatar } from '@/components/ProfileAvatar'
import { EmailVerificationModal } from '@/components/EmailVerificationModal'
import { SelfieVerificationModal } from '@/components/SelfieVerificationModal'
import { VerificationChoiceModal } from '@/components/VerificationChoiceModal'
import { ReportModal } from '@/components/ReportModal'
import { useLocationDistances } from '@/hooks/useLocationDistances'
import { formatDistanceKm, formatTravelDuration } from '@/lib/googleMaps'
import {
  AUTH_CHANGED_EVENT,
  Profile,
  fetchApprovedProfiles,
  getActiveProfile,
  getActiveProfileId,
  isProfileEmailVerified,
  isProfileIdentityVerified,
  isProfileVerifiedForConnect,
  normalizePhone,
  syncMyProfilesStatus,
} from '@/utils/profileStorage'
import {
  AlertCircle,
  Sparkles,
  Heart,
  MapPin,
  MailCheck,
  MessageCircle,
  ShieldCheck,
  Sliders,
  Check,
  Lock,
  Compass,
  Flag,
} from 'lucide-react'
import { MOPANI_VILLAGES } from '@/data/mopaniLocations'

const VILLAGES = MOPANI_VILLAGES

export function Matches({
  onStartChat,
  onGoRegister,
  onBack,
}: {
  onStartChat: (profileId: string) => void
  onGoRegister: () => void
  onBack: () => void
}) {
  const [activeProfile, setActiveProfile] = useState<Profile | null>(() => getActiveProfile())
  const [preferences, setPreferences] = useState(() => ({
    intention: activeProfile?.intention || 'Marriage',
    municipality: activeProfile?.municipality || 'Greater Tzaneen',
    village: activeProfile?.village || '',
    language: activeProfile?.language || 'Sepedi',
    age: activeProfile?.age || 27,
  }))

  const [matches, setMatches] = useState<MatchResult[]>([])
  const [loading, setLoading] = useState(true)
  const [choiceModalOpen, setChoiceModalOpen] = useState(false)
  const [verifyModalOpen, setVerifyModalOpen] = useState(false)
  const [selfieModalOpen, setSelfieModalOpen] = useState(false)
  const [verificationNotice, setVerificationNotice] = useState('')
  const [reportModalOpen, setReportModalOpen] = useState(false)
  const [reportingProfile, setReportingProfile] = useState<{ id: string; name: string } | null>(
    null
  )
  const [pendingConnection, setPendingConnection] = useState<
    | { type: 'chat'; profileId: string }
    | { type: 'whatsapp'; whatsapp: string; name: string }
    | null
  >(null)

  const matchProfiles = useMemo(() => matches.map((m) => m.profile), [matches])
  const { mapsEnabled, origin, distances } = useLocationDistances(matchProfiles, activeProfile)

  const fetchAndCalculateMatches = useCallback(async () => {
    setLoading(true)
    try {
      const approved = await fetchApprovedProfiles()
      const activeId = getActiveProfileId()
      const candidates = approved.filter((p) => p.id !== activeId)

      const scored: MatchResult[] = candidates.map((candidate) =>
        calculateCompatibility(preferences, candidate)
      )
      scored.sort((a, b) => b.score - a.score)

      setMatches(scored)
    } finally {
      setLoading(false)
    }
  }, [preferences])

  useEffect(() => {
    fetchAndCalculateMatches()
    void syncMyProfilesStatus().then(() => {
      setActiveProfile(getActiveProfile())
    })

    const channel = supabase
      .channel('public:profiles-matches')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'profiles' },
        () => {
          fetchAndCalculateMatches()
        }
      )
      .subscribe()

    const handleAuthChanged = () => {
      setActiveProfile(getActiveProfile())
      fetchAndCalculateMatches()
    }
    window.addEventListener(AUTH_CHANGED_EVENT, handleAuthChanged)

    return () => {
      window.removeEventListener(AUTH_CHANGED_EVENT, handleAuthChanged)
      supabase.removeChannel(channel)
    }
  }, [fetchAndCalculateMatches])

  const openWhatsApp = (cleanWa: string, name: string) => {
    if (!cleanWa) return
    const text = encodeURIComponent(`Hi ${name}, we matched on Mopani Singles-v2!`)
    window.open(`https://wa.me/${cleanWa}?text=${text}`, '_blank')
  }

  const handleConnect = (
    action:
      | { type: 'chat'; profileId: string }
      | { type: 'whatsapp'; whatsapp: string; name: string }
  ) => {
    const current = getActiveProfile()
    setActiveProfile(current)
    if (!current) {
      onGoRegister()
      return
    }
    if (!isProfileVerifiedForConnect(current)) {
      setPendingConnection(action)
      setChoiceModalOpen(true)
      return
    }
    if (action.type === 'chat') {
      onStartChat(action.profileId)
    } else {
      openWhatsApp(action.whatsapp, action.name)
    }
  }

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
      <BackButton onClick={onBack} label="Back to Discover" />

      <div className="bg-gradient-to-r from-rose-900 via-rose-800 to-amber-700 rounded-3xl p-8 text-white shadow-xl mb-8 flex flex-col md:flex-row justify-between items-center gap-6">
        <div>
          <div className="inline-flex items-center gap-2 bg-rose-950/65 backdrop-blur-md px-3 py-1 rounded-full text-xs font-medium text-rose-200 mb-3 border border-rose-500/35">
            <Sparkles className="w-3.5 h-3.5 text-amber-400" /> Compatibility Matching
          </div>
          <h1 className="text-3xl font-black tracking-tight mb-2">Smart Matches for You</h1>
          <p className="text-rose-100 text-sm max-w-xl">
            Matches real approved Mopani Singles profiles based on your preferred location, intention, language, and age range.
          </p>
          {mapsEnabled && origin && (
            <p className="text-xs text-amber-200 mt-3 flex items-center gap-1.5 font-medium">
              <Compass className="w-3.5 h-3.5 shrink-0" />
              Road distances calculated from {origin.label}
            </p>
          )}
        </div>

        <div className="bg-white/10 backdrop-blur-md p-5 rounded-2xl border border-white/20 w-full md:w-80 space-y-3">
          <h3 className="text-xs font-bold uppercase tracking-wider text-amber-300 flex items-center gap-1.5">
            <Sliders className="w-3.5 h-3.5" /> Your Match Preferences
          </h3>

          <div>
            <label className="block text-[11px] text-rose-200 mb-1">Intention</label>
            <select
              value={preferences.intention}
              onChange={(e) => setPreferences({ ...preferences, intention: e.target.value })}
              className="w-full bg-white/20 border border-white/30 rounded-xl px-3 py-2 text-xs text-white focus:outline-none"
            >
              <option value="Marriage" className="text-gray-900">Marriage</option>
              <option value="Dating" className="text-gray-900">Dating</option>
              <option value="Friendship" className="text-gray-900">Friendship</option>
            </select>
          </div>

          <div>
            <label className="block text-[11px] text-rose-200 mb-1">Preferred Municipality</label>
            <select
              value={preferences.municipality}
              onChange={(e) =>
                setPreferences({ ...preferences, municipality: e.target.value, village: '' })
              }
              className="w-full bg-white/20 border border-white/30 rounded-xl px-3 py-2 text-xs text-white focus:outline-none"
            >
              {Object.keys(VILLAGES).map((m) => (
                <option key={m} value={m} className="text-gray-900">{m}</option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[11px] text-rose-200 mb-1">Preferred Village / Town</label>
            <select
              value={preferences.village}
              onChange={(e) => setPreferences({ ...preferences, village: e.target.value })}
              className="w-full bg-white/20 border border-white/30 rounded-xl px-3 py-2 text-xs text-white focus:outline-none"
            >
              <option value="" className="text-gray-900">Any Village / Town</option>
              {VILLAGES[preferences.municipality]?.map((v) => (
                <option key={v} value={v} className="text-gray-900">{v}</option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {verificationNotice && (
        <div className="mb-6 bg-emerald-50 border border-emerald-200 text-emerald-900 px-4 py-3 rounded-2xl text-xs sm:text-sm font-semibold flex items-center justify-between gap-3">
          <span className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0" />
            <span>{verificationNotice}</span>
          </span>
          <button
            type="button"
            onClick={() => setVerificationNotice('')}
            className="text-xs font-bold text-emerald-800 hover:underline shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      {loading ? (
        <div className="text-center py-16 text-gray-500">Calculating compatibility scores...</div>
      ) : matches.length === 0 ? (
        <div className="bg-white rounded-2xl p-12 text-center border border-gray-200 space-y-4">
          <Heart className="w-12 h-12 text-gray-300 mx-auto" />
          <h3 className="text-lg font-bold text-gray-800">No real matches available yet</h3>
          <p className="text-sm text-gray-500 max-w-md mx-auto">
            There are currently no other profiles to match with. Create a profile or wait for other community members to join.
          </p>
          <button
            onClick={onGoRegister}
            className="bg-rose-700 hover:bg-rose-800 text-white px-5 py-2.5 rounded-xl text-sm font-semibold shadow-md transition"
          >
            Create a Profile
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {matches.map((item) => {
            const p = item.profile
            const cleanWa = normalizePhone(p.whatsapp)
            const distanceInfo = distances[p.id]

            return (
              <div key={p.id} className="bg-white rounded-3xl overflow-hidden border border-rose-100 shadow-lg flex flex-col transition hover:scale-[1.01]">
                <div className="relative h-64 bg-gray-200">
                  <ProfileAvatar
                    src={p.photo_url}
                    name={p.full_name}
                    className="w-full h-full"
                    textSizeClass="text-4xl"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-transparent to-transparent" />

                  <div className="absolute top-3 right-3 bg-rose-600 text-white font-black text-xs px-3 py-1.5 rounded-full shadow-lg flex items-center gap-1">
                    <Sparkles className="w-3.5 h-3.5 text-amber-300" /> {item.score}% Match
                  </div>

                  {isProfileIdentityVerified(p) ? (
                    <div className="absolute top-3 left-3 bg-gradient-to-r from-emerald-600 to-teal-700 backdrop-blur-md text-white text-xs px-3 py-1 rounded-full font-bold flex items-center gap-1.5 shadow-md border border-emerald-400/40">
                      <ShieldCheck className="w-4 h-4 text-amber-300" /> Trust Verified
                    </div>
                  ) : isProfileEmailVerified(p) ? (
                    <div className="absolute top-3 left-3 bg-sky-700/90 backdrop-blur-md text-white text-xs px-2.5 py-1 rounded-full font-bold flex items-center gap-1 shadow-sm border border-sky-400/40">
                      <MailCheck className="w-3.5 h-3.5 text-sky-200" /> Email Verified
                    </div>
                  ) : (
                    <div className="absolute top-3 left-3 bg-amber-950/85 backdrop-blur-md text-amber-200 text-xs px-2.5 py-1 rounded-full font-bold flex items-center gap-1 shadow-sm border border-amber-400/50">
                      <AlertCircle className="w-3.5 h-3.5 text-amber-400" /> Not Verified
                    </div>
                  )}

                  <div className="absolute bottom-3 left-3 right-3 text-white">
                    <h3 className="text-xl font-bold">{p.full_name}, {p.age}</h3>
                    <p className="text-xs text-rose-200 flex items-center gap-1 mt-0.5">
                      <MapPin className="w-3.5 h-3.5" /> {p.village}, {p.municipality}
                    </p>
                  </div>
                </div>

                <div className="p-5 flex-1 flex flex-col justify-between space-y-4">
                  <div>
                    {distanceInfo && (
                      <div className="bg-amber-50 border border-amber-200 text-amber-950 rounded-lg px-2.5 py-1.5 text-xs font-semibold inline-flex items-center gap-1.5 mb-2.5">
                        <Compass className="w-3.5 h-3.5 text-rose-700 shrink-0" />
                        <span>
                          {formatDistanceKm(distanceInfo.distanceMeters)} away
                          {distanceInfo.durationSeconds
                            ? ` • ${formatTravelDuration(distanceInfo.durationSeconds)}`
                            : ' (approx.)'}
                        </span>
                      </div>
                    )}

                    <div className="flex flex-wrap gap-1.5 mb-3">
                      {item.matchReasons.map((reason, idx) => (
                        <span key={idx} className="bg-rose-50 text-rose-700 text-[11px] font-semibold px-2.5 py-1 rounded-lg flex items-center gap-1">
                          <Check className="w-3 h-3 text-rose-600" /> {reason}
                        </span>
                      ))}
                    </div>
                    <p className="text-xs text-gray-600 line-clamp-3 leading-relaxed">"{p.bio}"</p>
                  </div>

                  <div className="pt-3 border-t border-gray-100 space-y-2">
                    <div className="flex gap-2">
                      <button
                        onClick={() => handleConnect({ type: 'chat', profileId: p.id })}
                        className="flex-1 bg-rose-700 hover:bg-rose-800 text-white font-semibold py-2.5 rounded-xl text-xs shadow-md transition flex items-center justify-center gap-1.5"
                      >
                        <Lock className="w-3.5 h-3.5" /> Start Private Chat
                      </button>
                      {cleanWa && (
                        <button
                          type="button"
                          onClick={() =>
                            handleConnect({
                              type: 'whatsapp',
                              whatsapp: cleanWa,
                              name: p.full_name,
                            })
                          }
                          className="bg-rose-100 hover:bg-rose-200 text-rose-800 font-semibold py-2.5 px-3 rounded-xl text-xs transition flex items-center justify-center gap-1"
                        >
                          <MessageCircle className="w-3.5 h-3.5" /> WhatsApp
                        </button>
                      )}
                    </div>
                    <div className="flex justify-end">
                      <button
                        type="button"
                        onClick={() => {
                          setReportingProfile({ id: p.id, name: p.full_name })
                          setReportModalOpen(true)
                        }}
                        aria-label={`Report ${p.full_name}`}
                        title="Report suspicious profile to Admin Inbox"
                        className="text-xs font-medium text-gray-500 hover:text-red-600 hover:bg-red-50 px-2 py-1 rounded-lg transition inline-flex items-center gap-1"
                      >
                        <Flag className="w-3.5 h-3.5" /> Report
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            )
          })}
        </div>
      )}

      {reportingProfile && (
        <ReportModal
          isOpen={reportModalOpen}
          onClose={() => {
            setReportModalOpen(false)
            setReportingProfile(null)
          }}
          reportedId={reportingProfile.id}
          reportedName={reportingProfile.name}
        />
      )}

      <VerificationChoiceModal
        isOpen={choiceModalOpen}
        profile={activeProfile}
        actionLabel="message or contact matches"
        onClose={() => {
          setChoiceModalOpen(false)
          setPendingConnection(null)
        }}
        onChooseEmail={() => {
          setChoiceModalOpen(false)
          setVerifyModalOpen(true)
        }}
        onChooseSelfie={() => {
          setChoiceModalOpen(false)
          setSelfieModalOpen(true)
        }}
      />

      <EmailVerificationModal
        isOpen={verifyModalOpen}
        profile={activeProfile}
        onClose={() => {
          setVerifyModalOpen(false)
          setPendingConnection(null)
        }}
        onVerified={(updatedProfile) => {
          setActiveProfile(updatedProfile)
          setVerifyModalOpen(false)
          const action = pendingConnection
          setPendingConnection(null)
          if (action?.type === 'chat') {
            onStartChat(action.profileId)
          } else if (action?.type === 'whatsapp') {
            openWhatsApp(action.whatsapp, action.name)
          }
          void fetchAndCalculateMatches()
        }}
      />

      <SelfieVerificationModal
        isOpen={selfieModalOpen}
        profile={activeProfile}
        onClose={() => {
          setSelfieModalOpen(false)
          setPendingConnection(null)
        }}
        onSubmitted={(updatedProfile) => {
          setActiveProfile(updatedProfile)
          setSelfieModalOpen(false)
          setPendingConnection(null)
          setVerificationNotice(
            'Selfie submitted for admin review! Connecting unlocks once approved, or verify with Email for instant access.'
          )
          void fetchAndCalculateMatches()
        }}
      />
    </div>
  )
}
