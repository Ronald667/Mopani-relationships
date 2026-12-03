import { useState, useEffect, useCallback, useMemo, useRef } from 'react'
import { supabase } from '@/lib/supabase'
import { ReportModal } from '@/components/ReportModal'
import { ProfileAvatar } from '@/components/ProfileAvatar'
import { Logo } from '@/components/Logo'
import { DistanceMapPanel } from '@/components/DistanceMapPanel'
import { EmailVerificationModal } from '@/components/EmailVerificationModal'
import { SelfieVerificationModal } from '@/components/SelfieVerificationModal'
import { VerificationChoiceModal } from '@/components/VerificationChoiceModal'
import { BoostModal } from '@/components/BoostModal'
import { LocalEventsSection } from '@/components/LocalEventsSection'
import { useLocationDistances } from '@/hooks/useLocationDistances'
import { formatDistanceKm, formatTravelDuration } from '@/lib/googleMaps'
import {
  AUTH_CHANGED_EVENT,
  Profile,
  fetchApprovedProfiles,
  getActiveProfile,
  getActiveProfileId,
  getBoostRemainingLabel,
  getProfileVerificationStatus,
  isProfileBoosted,
  isProfileEmailVerified,
  isProfileIdentityVerified,
  isProfileVerifiedForConnect,
  normalizePhone,
  sortProfilesBoostFirst,
  syncMyProfilesStatus,
} from '@/utils/profileStorage'
import {
  AlertCircle,
  MapPin,
  MessageCircle,
  ShieldCheck,
  Camera,
  Heart,
  Sparkles,
  Filter,
  Search,
  Lock,
  MailCheck,
  RefreshCw,
  Compass,
  Route as RouteIcon,
  Zap,
  Flag,
} from 'lucide-react'
import { MOPANI_VILLAGES } from '@/data/mopaniLocations'

const VILLAGES = MOPANI_VILLAGES

type DiscoverGenderPreference = '' | 'Male' | 'Female'

const DISCOVER_GENDER_PREF_KEY = 'mopani_discover_gender_preference'

function getSavedDiscoverGenderPreference(profileId?: string): DiscoverGenderPreference {
  try {
    const scoped = profileId
      ? localStorage.getItem(`${DISCOVER_GENDER_PREF_KEY}_${profileId}`)
      : null
    const raw = scoped ?? localStorage.getItem(DISCOVER_GENDER_PREF_KEY) ?? ''
    if (raw === 'Male' || raw === 'Female') return raw
  } catch {
    // ignore storage errors
  }
  return ''
}

function saveDiscoverGenderPreference(value: DiscoverGenderPreference, profileId?: string): void {
  try {
    localStorage.setItem(DISCOVER_GENDER_PREF_KEY, value)
    if (profileId) {
      localStorage.setItem(`${DISCOVER_GENDER_PREF_KEY}_${profileId}`, value)
    }
  } catch {
    // ignore storage errors
  }
}

export function Discover({
  onGoRegister,
  onStartChat,
}: {
  onGoRegister: () => void
  onStartChat: (profileId: string) => void
}) {
  const [profiles, setProfiles] = useState<Profile[]>([])
  const [loading, setLoading] = useState(true)
  const [activeProfileId, setActiveProfileIdState] = useState(() => getActiveProfileId())
  const [activeProfile, setActiveProfile] = useState<Profile | null>(() => getActiveProfile())

  const [selectedMunicipality, setSelectedMunicipality] = useState('')
  const [selectedVillage, setSelectedVillage] = useState('')
  const [selectedIntention, setSelectedIntention] = useState('')
  const [selectedGender, setSelectedGender] = useState<DiscoverGenderPreference>(() =>
    getSavedDiscoverGenderPreference(getActiveProfileId())
  )
  const [searchQuery, setSearchQuery] = useState('')

  const handleSelectGenderPreference = useCallback(
    (preference: DiscoverGenderPreference) => {
      setSelectedGender(preference)
      saveDiscoverGenderPreference(preference, activeProfileId)
    },
    [activeProfileId]
  )

  const [maxDistanceKm, setMaxDistanceKm] = useState<number | null>(null)
  const [sortByDistance, setSortByDistance] = useState(false)
  const [focusedProfileId, setFocusedProfileId] = useState<string | null>(null)
  const mapSectionRef = useRef<HTMLDivElement | null>(null)

  const [reportModalOpen, setReportModalOpen] = useState(false)
  const [reportingProfile, setReportingProfile] = useState<{ id: string; name: string } | null>(null)
  const [verifyModalOpen, setVerifyModalOpen] = useState(false)
  const [selfieModalOpen, setSelfieModalOpen] = useState(false)
  const [choiceModalOpen, setChoiceModalOpen] = useState(false)
  const [boostModalOpen, setBoostModalOpen] = useState(false)
  const [boostNotice, setBoostNotice] = useState('')
  const [verificationNotice, setVerificationNotice] = useState('')
  const [pendingConnection, setPendingConnection] = useState<
    | { type: 'chat'; profileId: string }
    | { type: 'whatsapp'; whatsapp: string; name: string }
    | null
  >(null)

  const {
    mapsEnabled,
    origin,
    profileCoords,
    distances,
    loadingDistances,
    locatingGps,
    locationError,
    requestGpsLocation,
    setCustomOrigin,
    clearOriginOverride,
    updateSingleProfileDistance,
  } = useLocationDistances(profiles, activeProfile)

  const fetchProfiles = useCallback(async () => {
    setLoading(true)
    try {
      const approved = await fetchApprovedProfiles()
      setProfiles(approved)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    fetchProfiles()
    void syncMyProfilesStatus().then(() => {
      const nextId = getActiveProfileId()
      setActiveProfileIdState(nextId)
      setActiveProfile(getActiveProfile())
    })

    const channel = supabase
      .channel('public:profiles-discover')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'profiles' },
        () => {
          fetchProfiles()
        }
      )
      .subscribe()

    const handleAuthChanged = () => {
      const nextId = getActiveProfileId()
      setActiveProfileIdState(nextId)
      setActiveProfile(getActiveProfile())
      setSelectedGender(getSavedDiscoverGenderPreference(nextId))
    }
    window.addEventListener(AUTH_CHANGED_EVENT, handleAuthChanged)

    return () => {
      window.removeEventListener(AUTH_CHANGED_EVENT, handleAuthChanged)
      supabase.removeChannel(channel)
    }
  }, [fetchProfiles])

  const filteredProfiles = useMemo(() => {
    const matched = profiles.filter((p) => {
      if (selectedMunicipality && p.municipality !== selectedMunicipality) return false
      if (selectedVillage && p.village !== selectedVillage) return false
      if (selectedIntention && p.intention !== selectedIntention) return false
      if (selectedGender && p.gender !== selectedGender) return false
      if (searchQuery) {
        const q = searchQuery.toLowerCase()
        const matchName = p.full_name?.toLowerCase().includes(q)
        const matchBio = p.bio?.toLowerCase().includes(q)
        const matchVillage = p.village?.toLowerCase().includes(q)
        if (!matchName && !matchBio && !matchVillage) return false
      }
      if (maxDistanceKm !== null) {
        const dist = distances[p.id]
        if (!dist || dist.distanceMeters > maxDistanceKm * 1000) return false
      }
      return true
    })

    if (!sortByDistance) {
      return sortProfilesBoostFirst(matched)
    }

    return [...matched].sort((a, b) => {
      const aBoosted = isProfileBoosted(a)
      const bBoosted = isProfileBoosted(b)
      if (aBoosted && !bBoosted) return -1
      if (!aBoosted && bBoosted) return 1
      const distA = distances[a.id]?.distanceMeters ?? Number.POSITIVE_INFINITY
      const distB = distances[b.id]?.distanceMeters ?? Number.POSITIVE_INFINITY
      return distA - distB
    })
  }, [
    profiles,
    selectedMunicipality,
    selectedVillage,
    selectedIntention,
    selectedGender,
    searchQuery,
    maxDistanceKm,
    sortByDistance,
    distances,
  ])

  const handleFocusHandled = useCallback(() => {
    setFocusedProfileId(null)
  }, [])

  const handleFocusOnMap = (profileId: string) => {
    setFocusedProfileId(profileId)
    mapSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  const openWhatsApp = (whatsappNumber: string, name: string) => {
    const cleanNum = normalizePhone(whatsappNumber)
    if (!cleanNum) return
    const message = encodeURIComponent(`Hi ${name}, I saw your profile on Mopani Singles-v2. I would love to connect!`)
    window.open(`https://wa.me/${cleanNum}?text=${message}`, '_blank')
  }

  const handleConnect = (
    action:
      | { type: 'chat'; profileId: string }
      | { type: 'whatsapp'; whatsapp: string; name: string }
  ) => {
    const current = getActiveProfile()
    setActiveProfile(current)
    setActiveProfileIdState(getActiveProfileId())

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

  const hasActiveFilters = Boolean(
    selectedMunicipality ||
      selectedVillage ||
      selectedIntention ||
      selectedGender ||
      searchQuery ||
      maxDistanceKm !== null ||
      sortByDistance
  )

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
      <div className="relative bg-gradient-to-r from-rose-900 via-rose-800 to-amber-700 rounded-3xl p-8 md:p-12 text-white shadow-xl mb-10 overflow-hidden flex flex-col md:flex-row items-center justify-between gap-8">
        <div className="absolute right-0 top-0 w-96 h-96 bg-white/10 rounded-full blur-3xl pointer-events-none" />
        <div className="relative z-10 max-w-2xl">
          <div className="inline-flex items-center gap-2 bg-rose-950/60 backdrop-blur-md px-3 py-1 rounded-full text-xs font-medium text-rose-200 mb-4 border border-rose-500/30">
            <Sparkles className="w-3.5 h-3.5 text-amber-400" /> Verified Mopani District Singles
          </div>
          <h1 className="text-3xl md:text-5xl font-black tracking-tight mb-4">
            Find Your Special Someone in Mopani
          </h1>
          <p className="text-rose-100 text-sm md:text-base mb-6 leading-relaxed">
            Connecting real singles across Maruleng, Greater Tzaneen, Greater Letaba, Ba-Phalaborwa, and Greater Giyani with real-time private chat and file sharing.
          </p>
          <div className="flex flex-wrap gap-4">
            {activeProfile ? (
              <button
                type="button"
                onClick={() => {
                  setActiveProfile(getActiveProfile() || activeProfile)
                  setBoostModalOpen(true)
                }}
                className="min-h-[44px] bg-amber-400 hover:bg-amber-300 text-gray-900 font-bold px-6 py-3 rounded-2xl shadow-lg transition flex items-center gap-2 text-sm"
              >
                <Zap className="w-4 h-4 fill-gray-900" />
                {isProfileBoosted(activeProfile) ? 'Boost Active (24h)' : 'Boost My Profile (24h)'}
              </button>
            ) : (
              <button
                onClick={onGoRegister}
                className="min-h-[44px] bg-amber-500 hover:bg-amber-600 text-gray-900 font-bold px-6 py-3 rounded-2xl shadow-lg transition flex items-center gap-2 text-sm"
              >
                <Heart className="w-4 h-4 fill-gray-900" /> Create Profile Free
              </button>
            )}
          </div>
        </div>

        <div className="relative z-10 hidden md:flex items-center justify-center shrink-0">
          <div className="p-3 rounded-[2.25rem] bg-white/10 backdrop-blur-md border border-amber-200/30 shadow-2xl">
            <Logo className="w-40 h-40" />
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

      {boostNotice && (
        <div className="mb-6 bg-amber-50 border border-amber-300 text-amber-950 px-4 py-3 rounded-2xl text-xs sm:text-sm font-semibold flex items-center justify-between gap-3">
          <span className="flex items-center gap-2">
            <Zap className="w-4 h-4 text-amber-600 shrink-0" />
            <span>{boostNotice}</span>
          </span>
          <button
            type="button"
            onClick={() => setBoostNotice('')}
            className="text-xs font-bold text-rose-700 hover:underline shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      <div ref={mapSectionRef} className="scroll-mt-20">
        <DistanceMapPanel
          mapsEnabled={mapsEnabled}
          profiles={filteredProfiles}
          origin={origin}
          profileCoords={profileCoords}
          distances={distances}
          loadingDistances={loadingDistances}
          locatingGps={locatingGps}
          locationError={locationError}
          maxDistanceKm={maxDistanceKm}
          sortByDistance={sortByDistance}
          focusedProfileId={focusedProfileId}
          onMaxDistanceChange={setMaxDistanceKm}
          onSortByDistanceChange={setSortByDistance}
          onRequestGps={requestGpsLocation}
          onSelectCustomOrigin={setCustomOrigin}
          onClearOriginOverride={clearOriginOverride}
          onFocusHandled={handleFocusHandled}
          onRouteComputed={updateSingleProfileDistance}
          onStartChat={(profileId) => handleConnect({ type: 'chat', profileId })}
        />
      </div>

      <div className="bg-white rounded-2xl p-5 shadow-md border border-rose-100 mb-8 space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-bold text-gray-900 flex items-center gap-2">
            <Filter className="w-4 h-4 text-rose-600" /> Filter Singles ({filteredProfiles.length})
          </h2>
          <div className="flex items-center gap-3">
            {hasActiveFilters && (
              <button
                onClick={() => {
                  setSelectedMunicipality('')
                  setSelectedVillage('')
                  setSelectedIntention('')
                  handleSelectGenderPreference('')
                  setSearchQuery('')
                  setMaxDistanceKm(null)
                  setSortByDistance(false)
                }}
                className="text-xs text-rose-700 hover:underline font-semibold"
              >
                Reset Filters
              </button>
            )}
            <button
              onClick={fetchProfiles}
              disabled={loading}
              className="text-xs text-gray-600 hover:text-rose-700 font-semibold flex items-center gap-1"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} /> Refresh
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 bg-rose-50/60 border border-rose-100 rounded-xl px-3.5 py-2.5">
          <div className="text-xs font-bold text-gray-800">
            Show me profiles:
          </div>
          <div
            role="group"
            aria-label="Gender viewing preference"
            className="inline-flex bg-white border border-rose-200 rounded-xl p-1 shadow-xs"
          >
            {(
              [
                { value: '', label: 'Everyone' },
                { value: 'Male', label: 'Men' },
                { value: 'Female', label: 'Women' },
              ] as Array<{ value: DiscoverGenderPreference; label: string }>
            ).map((opt) => {
              const active = selectedGender === opt.value
              return (
                <button
                  key={opt.label}
                  type="button"
                  onClick={() => handleSelectGenderPreference(opt.value)}
                  className={`min-h-[34px] px-4 py-1.5 rounded-lg text-xs font-bold transition ${
                    active
                      ? 'bg-rose-700 text-white shadow-xs'
                      : 'text-gray-700 hover:bg-rose-50 hover:text-rose-800'
                  }`}
                >
                  {opt.label}
                </button>
              )
            })}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="relative">
            <Search className="absolute left-3 top-3 w-4 h-4 text-gray-400" />
            <input
              type="text"
              placeholder="Search name, bio..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full pl-9 pr-3 py-2 bg-gray-50 border border-gray-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-rose-500"
            />
          </div>

          <select
            value={selectedMunicipality}
            onChange={(e) => {
              setSelectedMunicipality(e.target.value)
              setSelectedVillage('')
            }}
            className="w-full py-2 px-3 bg-gray-50 border border-gray-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-rose-500"
          >
            <option value="">All Municipalities</option>
            {Object.keys(VILLAGES).map((m) => (
              <option key={m} value={m}>{m}</option>
            ))}
          </select>

          <select
            value={selectedVillage}
            onChange={(e) => setSelectedVillage(e.target.value)}
            disabled={!selectedMunicipality}
            className="w-full py-2 px-3 bg-gray-50 border border-gray-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-rose-500 disabled:opacity-50"
          >
            <option value="">All Villages / Towns</option>
            {selectedMunicipality &&
              VILLAGES[selectedMunicipality]?.map((v) => (
                <option key={v} value={v}>{v}</option>
              ))}
          </select>

          <select
            value={selectedIntention}
            onChange={(e) => setSelectedIntention(e.target.value)}
            className="w-full py-2 px-3 bg-gray-50 border border-gray-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-rose-500"
          >
            <option value="">All Intentions</option>
            <option value="Marriage">Marriage</option>
            <option value="Dating">Dating</option>
            <option value="Friendship">Friendship</option>
          </select>
        </div>
      </div>

      {loading ? (
        <div className="text-center py-20 text-gray-500">Loading verified Mopani singles...</div>
      ) : filteredProfiles.length === 0 ? (
        <div className="bg-white rounded-2xl p-12 text-center border border-gray-200 shadow-sm">
          <Heart className="w-12 h-12 text-gray-300 mx-auto mb-3" />
          <h3 className="text-lg font-bold text-gray-800 mb-1">
            {profiles.length === 0 ? 'No profiles registered yet' : 'No matching profiles found'}
          </h3>
          <p className="text-sm text-gray-500 mb-4 max-w-md mx-auto">
            {profiles.length === 0
              ? 'Be the first to register a real profile in Mopani District to connect and chat with other users.'
              : 'Try adjusting your filters or create a new profile in this area.'}
          </p>
          <div className="flex flex-wrap items-center justify-center gap-3">
            {selectedGender && profiles.length > 0 && (
              <button
                type="button"
                onClick={() => handleSelectGenderPreference('')}
                className="bg-amber-50 hover:bg-amber-100 border border-amber-200 text-amber-950 px-5 py-2.5 rounded-xl text-sm font-semibold transition"
              >
                Show Everyone
              </button>
            )}
            <button
              onClick={onGoRegister}
              className="bg-rose-700 hover:bg-rose-800 text-white px-5 py-2.5 rounded-xl text-sm font-semibold shadow-md transition"
            >
              Create Profile Now
            </button>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-6">
          {filteredProfiles.map((p) => {
            const isActiveSelf = p.id === activeProfileId
            const boosted = isProfileBoosted(p)
            const boostRemaining = getBoostRemainingLabel(p.boosted_until)
            const distanceInfo = distances[p.id]
            const canShowRoute = mapsEnabled && Boolean(profileCoords[p.id])

            return (
              <div
                key={p.id}
                className={`bg-white rounded-2xl overflow-hidden transition-all duration-300 flex flex-col group ${
                  boosted
                    ? 'border-2 border-amber-400 shadow-lg ring-2 ring-amber-200/70 hover:shadow-xl'
                    : 'border border-rose-100 shadow-md hover:shadow-xl'
                }`}
              >
                {boosted && (
                  <div className="bg-gradient-to-r from-amber-500 via-amber-400 to-rose-600 text-gray-950 text-[11px] font-bold px-3.5 py-1.5 flex items-center justify-between gap-2">
                    <span className="flex items-center gap-1.5">
                      <Zap className="w-3.5 h-3.5 fill-gray-950" /> Featured Boost
                    </span>
                    <span className="font-mono tabular-nums text-white bg-black/25 px-2 py-0.5 rounded">
                      {boostRemaining}
                    </span>
                  </div>
                )}

                <div className="relative h-64 w-full bg-gray-200 overflow-hidden">
                  <ProfileAvatar
                    src={p.photo_url}
                    name={p.full_name}
                    className="w-full h-full group-hover:scale-105 transition duration-500"
                    textSizeClass="text-4xl"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-transparent to-transparent" />

                  <div className="absolute top-3 left-3 flex gap-2">
                    {isProfileIdentityVerified(p) ? (
                      <span className="bg-gradient-to-r from-emerald-600 to-teal-700 backdrop-blur-md text-white text-xs px-3 py-1 rounded-full font-bold flex items-center gap-1.5 shadow-md border border-emerald-400/40">
                        <ShieldCheck className="w-4 h-4 text-amber-300" /> Trust Verified
                      </span>
                    ) : isProfileEmailVerified(p) ? (
                      <span className="bg-sky-700/90 backdrop-blur-md text-white text-xs px-2.5 py-1 rounded-full font-bold flex items-center gap-1 shadow-sm border border-sky-400/40">
                        <MailCheck className="w-3.5 h-3.5 text-sky-200" /> Email Verified
                      </span>
                    ) : (
                      <span className="bg-amber-950/85 backdrop-blur-md text-amber-200 text-xs px-2.5 py-1 rounded-full font-bold flex items-center gap-1 shadow-sm border border-amber-400/50">
                        <AlertCircle className="w-3.5 h-3.5 text-amber-400" /> Not Verified
                      </span>
                    )}
                  </div>

                  <div className="absolute top-3 right-3">
                    <span className="bg-rose-700/90 backdrop-blur-md text-white text-xs px-2.5 py-1 rounded-full font-bold">
                      {p.intention || 'Dating'}
                    </span>
                  </div>

                  <div className="absolute bottom-3 left-3 right-3 text-white">
                    <h3 className="text-xl font-bold flex items-center gap-2">
                      {p.full_name}, {p.age}
                    </h3>
                    <p className="text-xs text-rose-200 flex items-center gap-1 mt-0.5">
                      <MapPin className="w-3.5 h-3.5 shrink-0" /> {p.village}, {p.municipality}
                    </p>
                  </div>
                </div>

                <div className="p-5 flex-1 flex flex-col justify-between space-y-4">
                  <div className="space-y-2">
                    {distanceInfo && (
                      <div className="bg-amber-50 border border-amber-200 text-amber-950 rounded-lg px-2.5 py-1.5 text-xs font-semibold flex items-center gap-1.5">
                        <Compass className="w-3.5 h-3.5 text-rose-700 shrink-0" />
                        <span>
                          {formatDistanceKm(distanceInfo.distanceMeters)} away
                          {distanceInfo.durationSeconds
                            ? ` • ${formatTravelDuration(distanceInfo.durationSeconds)}`
                            : ' (approx.)'}
                        </span>
                      </div>
                    )}

                    <div className="flex items-center gap-2 text-xs text-gray-500 font-medium">
                      <span className="bg-gray-100 px-2 py-0.5 rounded">Language: {p.language || 'Sepedi'}</span>
                      <span className="bg-rose-50 text-rose-700 px-2 py-0.5 rounded font-semibold">
                        {p.gender}
                      </span>
                    </div>
                    <p className="text-sm text-gray-700 line-clamp-3 leading-relaxed">
                      "{p.bio}"
                    </p>
                  </div>

                  <div className="pt-2 border-t border-gray-100 space-y-2">
                    {!isActiveSelf ? (
                      <div className="flex items-center gap-2">
                        <button
                          onClick={() => handleConnect({ type: 'chat', profileId: p.id })}
                          className="flex-1 bg-rose-700 hover:bg-rose-800 text-white font-semibold py-2.5 px-3 rounded-xl shadow-md transition flex items-center justify-center gap-1.5 text-xs"
                        >
                          <Lock className="w-3.5 h-3.5" /> Private Chat
                        </button>
                        {p.whatsapp && (
                          <button
                            onClick={() =>
                              handleConnect({
                                type: 'whatsapp',
                                whatsapp: p.whatsapp,
                                name: p.full_name,
                              })
                            }
                            className="bg-rose-50 hover:bg-rose-100 text-rose-800 font-semibold py-2.5 px-3 rounded-xl transition flex items-center justify-center gap-1 text-xs"
                          >
                            <MessageCircle className="w-3.5 h-3.5" /> WhatsApp
                          </button>
                        )}
                      </div>
                    ) : (
                      <div className="space-y-2">
                        <div className="text-center text-xs font-semibold text-rose-700 bg-rose-50 py-2 rounded-xl">
                          {isProfileBoosted(activeProfile || p)
                            ? `Your Profile · Boosted (${getBoostRemainingLabel(
                                (activeProfile || p).boosted_until
                              )})`
                            : isProfileIdentityVerified(activeProfile || p)
                            ? 'Your Profile · Trust Verified'
                            : isProfileEmailVerified(activeProfile || p)
                            ? 'Your Profile · Email Verified'
                            : getProfileVerificationStatus(activeProfile || p) === 'pending'
                            ? 'Your Profile · Not Verified (Selfie Pending)'
                            : 'Your Profile · Not Verified'}
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setActiveProfile(getActiveProfile() || p)
                            setBoostModalOpen(true)
                          }}
                          className="w-full min-h-[40px] bg-rose-700 hover:bg-rose-800 text-white font-bold py-2 px-3 rounded-xl text-xs transition flex items-center justify-center gap-1.5"
                        >
                          <Zap className="w-3.5 h-3.5 text-amber-300" />
                          {isProfileBoosted(activeProfile || p) ? 'Extend 24h Boost' : 'Boost Profile (24h)'}
                        </button>
                        {!isProfileVerifiedForConnect(activeProfile || p) ? (
                          <button
                            type="button"
                            onClick={() => {
                              setActiveProfile(getActiveProfile() || p)
                              setChoiceModalOpen(true)
                            }}
                            className="w-full min-h-[40px] bg-amber-500 hover:bg-amber-600 text-gray-900 font-bold py-2 px-3 rounded-xl text-xs transition flex items-center justify-center gap-1.5"
                          >
                            <ShieldCheck className="w-3.5 h-3.5" />
                            Verify to Connect (Email or Selfie)
                          </button>
                        ) : (
                          !isProfileIdentityVerified(activeProfile || p) && (
                            <button
                              type="button"
                              onClick={() => {
                                setActiveProfile(getActiveProfile() || p)
                                setSelfieModalOpen(true)
                              }}
                              className="w-full min-h-[40px] bg-amber-500 hover:bg-amber-600 text-gray-900 font-bold py-2 px-3 rounded-xl text-xs transition flex items-center justify-center gap-1.5"
                            >
                              <Camera className="w-3.5 h-3.5" />
                              {getProfileVerificationStatus(activeProfile || p) === 'pending'
                                ? 'Update Verification Selfie'
                                : 'Get Trust Badge (Selfie)'}
                            </button>
                          )
                        )}
                      </div>
                    )}

                    {!isActiveSelf && (
                      <div className="flex items-center justify-between pt-0.5">
                        {canShowRoute ? (
                          <button
                            type="button"
                            onClick={() => handleFocusOnMap(p.id)}
                            className="text-xs text-rose-700 hover:text-rose-900 font-semibold flex items-center gap-1 transition"
                          >
                            <RouteIcon className="w-3.5 h-3.5" /> Map & Route
                          </button>
                        ) : (
                          <span />
                        )}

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
                    )}
                  </div>
                </div>
              </div>
            )
          })}
        </div>
      )}

      <LocalEventsSection />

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
        actionLabel="message or contact members"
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
          void fetchProfiles()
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
            'Selfie submitted for admin review! Connecting unlocks once approved, or you can verify with Email anytime for instant access.'
          )
          void fetchProfiles()
        }}
      />

      <BoostModal
        isOpen={boostModalOpen}
        profile={activeProfile}
        onClose={() => setBoostModalOpen(false)}
        onBoosted={(updatedProfile, message) => {
          setActiveProfile(updatedProfile)
          setBoostModalOpen(false)
          setBoostNotice(message)
          void fetchProfiles()
        }}
      />
    </div>
  )
}
