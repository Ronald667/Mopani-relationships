import React, { useCallback, useEffect, useState } from 'react'
import {
  ProfilePhotoUploader,
  type PhotoSyncState,
  type PhotoUploadStatus,
} from '@/components/ProfilePhotoUploader'
import { BackButton } from '@/components/BackButton'
import { SupabaseDiagnosticAlert } from '@/components/SupabaseDiagnosticAlert'
import { RestoreProfileModal } from '@/components/RestoreProfileModal'
import { EmailVerificationModal } from '@/components/EmailVerificationModal'
import { SelfieVerificationModal } from '@/components/SelfieVerificationModal'
import {
  getLatestVerifiedEmailSession,
  getVerifiedAuthToken,
  sendEmailVerificationOtp,
  setAccountPassword,
  signInWithGoogle,
  verifyEmailOtpCode,
} from '@/lib/supabase'
import {
  isSupabasePublicStorageUrl,
  uploadDataUrlToSupabase,
  uploadProfilePhotoBlob,
} from '@/lib/supabase/storage'
import {
  AUTH_CHANGED_EVENT,
  Profile,
  addMyProfile,
  generateProfileId,
  getMyProfiles,
  getProfileVerificationStatus,
  isProfileEmailVerified,
  isProfileIdentityVerified,
  saveProfileToSupabase,
} from '@/utils/profileStorage'
import {
  AlertCircle,
  ArrowLeft,
  Camera,
  CheckCircle2,
  Clock,
  Database,
  MailCheck,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  UserPlus,
  KeyRound,
  Eye,
  EyeOff,
  Lock,
} from 'lucide-react'
import { MOPANI_VILLAGES } from '@/data/mopaniLocations'

const VILLAGES = MOPANI_VILLAGES

const PENDING_DRAFT_KEY = 'mopani_pending_registration_draft'

type VerificationChoice = 'later' | 'selfie' | 'email'

const initialFormState = {
  full_name: '',
  age: 25,
  gender: 'Female',
  municipality: 'Greater Tzaneen',
  village: 'Nkowankowa',
  language: 'Sepedi',
  intention: 'Marriage',
  bio: '',
  whatsapp: '',
  email: '',
  password: '',
  confirmPassword: '',
  email_notifications: true,
  photo_url: '',
  consent_popia: false,
  verificationChoice: 'later' as VerificationChoice,
}

type RegistrationFormState = typeof initialFormState & {
  draft_id?: string
}

function savePendingDraft(form: RegistrationFormState): void {
  try {
    const { password: _pw, confirmPassword: _cpw, ...safeDraft } = form
    // Avoid exceeding mobile sessionStorage quota with large inline data URLs
    const draftToSave =
      safeDraft.photo_url && safeDraft.photo_url.startsWith('data:')
        ? { ...safeDraft, photo_url: '' }
        : safeDraft
    sessionStorage.setItem(PENDING_DRAFT_KEY, JSON.stringify(draftToSave))
  } catch {
    // ignore storage quota errors
  }
}

function loadPendingDraft(): RegistrationFormState | null {
  try {
    const raw = sessionStorage.getItem(PENDING_DRAFT_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<RegistrationFormState>
    if (!parsed || typeof parsed !== 'object') return null
    return { ...initialFormState, ...parsed }
  } catch {
    return null
  }
}

function clearPendingDraft(): void {
  try {
    sessionStorage.removeItem(PENDING_DRAFT_KEY)
  } catch {
    // ignore
  }
}

export function Register({
  onComplete,
  onGoMyProfile,
  onBack,
  authLinkStatus,
}: {
  onComplete: () => void
  onGoMyProfile: () => void
  onBack: () => void
  authLinkStatus?: { verified: boolean; email?: string; error?: string } | null
}) {
  const [draftProfileId] = useState<string>(() => {
    const draft = loadPendingDraft()
    return draft?.draft_id || generateProfileId()
  })
  const [form, setForm] = useState<RegistrationFormState>(() => {
    const draft = loadPendingDraft()
    return draft
      ? { ...draft, draft_id: draft.draft_id || draftProfileId }
      : { ...initialFormState, draft_id: draftProfileId }
  })
  const [photoBlob, setPhotoBlob] = useState<Blob | null>(null)
  const [photoUploadStatus, setPhotoUploadStatus] = useState<PhotoUploadStatus>(() =>
    form.photo_url && isSupabasePublicStorageUrl(form.photo_url) ? 'synced' : 'idle'
  )
  const [existingProfile, setExistingProfile] = useState<Profile | null>(
    () => getMyProfiles()[0] || null
  )

  const [step, setStep] = useState<'details' | 'verify' | 'complete'>('details')
  const [otpCode, setOtpCode] = useState('')
  const [cooldown, setCooldown] = useState(0)
  const [sendingOtp, setSendingOtp] = useState(false)
  const [submitting, setSubmitting] = useState(false)

  const [errorMsg, setErrorMsg] = useState('')
  const [infoMsg, setInfoMsg] = useState('')
  const [syncNotice, setSyncNotice] = useState('')
  const [showDiagnostics, setShowDiagnostics] = useState(false)
  const [restoreModalOpen, setRestoreModalOpen] = useState(false)
  const [completeEmailModalOpen, setCompleteEmailModalOpen] = useState(false)
  const [completeSelfieModalOpen, setCompleteSelfieModalOpen] = useState(false)
  const [showPassword, setShowPassword] = useState(false)
  const [showConfirmPassword, setShowConfirmPassword] = useState(false)

  useEffect(() => {
    const handleAuthChanged = () => {
      setExistingProfile(getMyProfiles()[0] || null)
    }
    window.addEventListener(AUTH_CHANGED_EVENT, handleAuthChanged)
    return () => window.removeEventListener(AUTH_CHANGED_EVENT, handleAuthChanged)
  }, [])

  useEffect(() => {
    if (cooldown <= 0) return
    const timer = window.setInterval(() => {
      setCooldown((prev) => (prev <= 1 ? 0 : prev - 1))
    }, 1000)
    return () => window.clearInterval(timer)
  }, [cooldown])

  const publishVerifiedProfile = useCallback(
    async (
      sourceForm: RegistrationFormState,
      sourceBlob: Blob | null,
      authToken: string,
      authUserId: string,
      verifiedEmail: string
    ) => {
      setSubmitting(true)
      setErrorMsg('')
      setSyncNotice('')
      try {
        const profileId = sourceForm.draft_id || draftProfileId || generateProfileId()

        const alreadySyncedPublicUrl = isSupabasePublicStorageUrl(sourceForm.photo_url)
        const uploadResult = alreadySyncedPublicUrl
          ? {
              url: sourceForm.photo_url,
              storedInSupabase: true,
              error: undefined,
            }
          : sourceBlob
          ? await uploadProfilePhotoBlob(sourceBlob, profileId)
          : await uploadDataUrlToSupabase(sourceForm.photo_url, 'profiles', `${profileId}.jpg`)

        const resolvedPhotoUrl = uploadResult.url || sourceForm.photo_url

        const payload: Profile = {
          id: profileId,
          full_name: sourceForm.full_name.trim(),
          age: sourceForm.age,
          gender: sourceForm.gender,
          municipality: sourceForm.municipality,
          village: sourceForm.village,
          language: sourceForm.language,
          intention: sourceForm.intention,
          bio: sourceForm.bio.trim(),
          whatsapp: sourceForm.whatsapp.trim(),
          email: verifiedEmail.trim().toLowerCase(),
          email_verified: true,
          auth_user_id: authUserId,
          email_notifications: sourceForm.email_notifications,
          photo_url: resolvedPhotoUrl,
          consent_popia: sourceForm.consent_popia,
          is_approved: true,
          is_banned: false,
          created_at: new Date().toISOString(),
        }

        const { profile: savedProfile, syncedToSupabase, error: dbError } =
          await saveProfileToSupabase(payload, { authToken })

        if (!syncedToSupabase) {
          setErrorMsg(dbError || 'Could not publish your verified profile right now. Please try again.')
          return
        }

        if (!uploadResult.storedInSupabase && uploadResult.error) {
          setSyncNotice(`Profile published, with photo storage notice: ${uploadResult.error}`)
        }

        if (sourceForm.password && sourceForm.password.length >= 8) {
          const pwRes = await setAccountPassword(sourceForm.password, authToken)
          if (!pwRes.ok) {
            setSyncNotice((prev) =>
              prev
                ? `${prev} Also note: ${pwRes.error || 'Please set your login password in My Profile.'}`
                : pwRes.error || 'Profile published! You can set your login password inside My Profile.'
            )
          }
        }

        clearPendingDraft()
        const finalProfile: Profile = {
          ...savedProfile,
          email: verifiedEmail.trim().toLowerCase(),
          email_verified: true,
          auth_user_id: authUserId,
        }
        const updatedList = addMyProfile(finalProfile)
        setExistingProfile(updatedList[0] || finalProfile)
        setStep('complete')
      } catch (err: unknown) {
        setErrorMsg(
          'Submission error: ' + (err instanceof Error ? err.message : 'Unable to save profile')
        )
      } finally {
        setSubmitting(false)
      }
    },
    [draftProfileId]
  )

  const publishUnverifiedProfile = useCallback(
    async (
      sourceForm: RegistrationFormState,
      sourceBlob: Blob | null,
      openSelfieAfter: boolean
    ) => {
      setSubmitting(true)
      setErrorMsg('')
      setSyncNotice('')
      try {
        const profileId = sourceForm.draft_id || draftProfileId || generateProfileId()

        const alreadySyncedPublicUrl = isSupabasePublicStorageUrl(sourceForm.photo_url)
        const uploadResult = alreadySyncedPublicUrl
          ? {
              url: sourceForm.photo_url,
              storedInSupabase: true,
              error: undefined,
            }
          : sourceBlob
          ? await uploadProfilePhotoBlob(sourceBlob, profileId)
          : await uploadDataUrlToSupabase(sourceForm.photo_url, 'profiles', `${profileId}.jpg`)

        const resolvedPhotoUrl = uploadResult.url || sourceForm.photo_url
        const cleanEmail = sourceForm.email.trim().toLowerCase()

        const payload: Profile = {
          id: profileId,
          full_name: sourceForm.full_name.trim(),
          age: sourceForm.age,
          gender: sourceForm.gender,
          municipality: sourceForm.municipality,
          village: sourceForm.village,
          language: sourceForm.language,
          intention: sourceForm.intention,
          bio: sourceForm.bio.trim(),
          whatsapp: sourceForm.whatsapp.trim(),
          email: cleanEmail,
          email_verified: false,
          auth_user_id: null,
          email_notifications: Boolean(cleanEmail && sourceForm.email_notifications),
          photo_url: resolvedPhotoUrl,
          is_verified: false,
          verification_status: 'unverified',
          consent_popia: sourceForm.consent_popia,
          is_approved: true,
          is_banned: false,
          created_at: new Date().toISOString(),
        }

        const { profile: savedProfile, syncedToSupabase, error: dbError } =
          await saveProfileToSupabase(payload)

        if (!syncedToSupabase) {
          setErrorMsg(dbError || 'Could not publish your profile right now. Please try again.')
          return
        }

        if (!uploadResult.storedInSupabase && uploadResult.error) {
          setSyncNotice(`Profile published, with photo storage notice: ${uploadResult.error}`)
        }

        clearPendingDraft()
        const finalProfile: Profile = {
          ...savedProfile,
          email: cleanEmail,
          email_verified: false,
          is_verified: false,
          verification_status: 'unverified',
        }
        const updatedList = addMyProfile(finalProfile)
        setExistingProfile(updatedList[0] || finalProfile)
        setStep('complete')
        if (openSelfieAfter) {
          setCompleteSelfieModalOpen(true)
        }
      } catch (err: unknown) {
        setErrorMsg(
          'Submission error: ' + (err instanceof Error ? err.message : 'Unable to save profile')
        )
      } finally {
        setSubmitting(false)
      }
    },
    [draftProfileId]
  )

  useEffect(() => {
    if (!authLinkStatus) return
    if (authLinkStatus.error) {
      setErrorMsg(authLinkStatus.error)
      return
    }
    if (authLinkStatus.verified && authLinkStatus.email) {
      const googleName = sessionStorage.getItem('mopani_google_oauth_name') || ''
      try {
        sessionStorage.removeItem('mopani_google_oauth_name')
      } catch {
        // ignore
      }

      const session = getLatestVerifiedEmailSession()
      const draft = loadPendingDraft()
      if (
        session &&
        draft &&
        draft.full_name.trim() &&
        draft.bio.trim() &&
        draft.whatsapp.trim() &&
        draft.photo_url &&
        draft.consent_popia &&
        draft.email.trim().toLowerCase() === authLinkStatus.email.toLowerCase()
      ) {
        setForm(draft)
        void publishVerifiedProfile(
          draft,
          null,
          session.accessToken,
          session.authUserId,
          session.email
        )
      } else {
        setForm((prev) => ({
          ...prev,
          email: authLinkStatus.email || prev.email,
          full_name: googleName || prev.full_name,
          verificationChoice: 'email',
        }))
        setInfoMsg(
          `Google email ${authLinkStatus.email} confirmed! Complete your profile details below to publish.`
        )
      }
    }
  }, [authLinkStatus, publishVerifiedProfile])

  const handlePhotoSyncChange = useCallback(
    (state: PhotoSyncState) => {
      setPhotoUploadStatus(state.status)
      setPhotoBlob(state.blob)
      setForm((prev) => {
        const next: RegistrationFormState = {
          ...prev,
          draft_id: prev.draft_id || draftProfileId,
          photo_url: state.photoUrl,
        }
        if (state.storedInSupabase && state.photoUrl) {
          savePendingDraft(next)
        } else if (state.status === 'idle' && !state.photoUrl && loadPendingDraft()?.photo_url) {
          savePendingDraft(next)
        }
        return next
      })
      if (state.status !== 'idle') {
        setErrorMsg('')
      }
    },
    [draftProfileId]
  )

  const validateDetailsStep = (): string | null => {
    if (form.age < 18) return 'You must be 18+ to register.'
    if (!form.consent_popia) return 'POPIA consent is required.'
    if (photoUploadStatus === 'compressing' || photoUploadStatus === 'uploading') {
      return 'Please wait a moment while your profile photo finishes compressing and uploading.'
    }
    if (!form.photo_url) return 'Please select a profile photo from your gallery or camera.'

    const cleanEmail = form.email.trim().toLowerCase()
    if (cleanEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      return 'Please enter a valid email address or leave email blank.'
    }

    if (form.verificationChoice === 'email') {
      if (!cleanEmail) {
        return 'Please enter your email address to verify with Email, or choose Selfie / Verify Later.'
      }
      if (!form.password || form.password.length < 8) {
        return 'Please create a login password of at least 8 characters.'
      }
      if (form.password.length > 128) {
        return 'Password must be 128 characters or fewer.'
      }
      if (form.password !== form.confirmPassword) {
        return 'Passwords do not match.'
      }
    }
    return null
  }

  const handleContinueToVerification = async (e: React.FormEvent) => {
    e.preventDefault()
    setErrorMsg('')
    setInfoMsg('')

    const validationError = validateDetailsStep()
    if (validationError) {
      setErrorMsg(validationError)
      return
    }

    const cleanEmail = form.email.trim().toLowerCase()

    // If user chose to publish unverified or verify via selfie right after publish
    if (form.verificationChoice === 'later' || form.verificationChoice === 'selfie') {
      await publishUnverifiedProfile(
        { ...form, email: cleanEmail },
        photoBlob,
        form.verificationChoice === 'selfie'
      )
      return
    }

    savePendingDraft({ ...form, draft_id: form.draft_id || draftProfileId, email: cleanEmail })

    // If this email was already verified in the current session via confirmation link or Google
    const existingToken = getVerifiedAuthToken(cleanEmail)
    const latestSession = getLatestVerifiedEmailSession()
    if (existingToken && latestSession?.email === cleanEmail) {
      await publishVerifiedProfile(
        { ...form, email: cleanEmail },
        photoBlob,
        existingToken,
        latestSession.authUserId,
        cleanEmail
      )
      return
    }

    setSendingOtp(true)
    try {
      const otpRes = await sendEmailVerificationOtp(cleanEmail)
      if (!otpRes.ok) {
        setErrorMsg(otpRes.error || 'Could not send verification email.')
        return
      }
      setCooldown(60)
      setOtpCode('')
      setInfoMsg(
        `We sent a verification code and confirmation link to ${cleanEmail}. Check your inbox or spam folder.`
      )
      setStep('verify')
    } finally {
      setSendingOtp(false)
    }
  }

  const handleResendCode = async () => {
    if (cooldown > 0 || sendingOtp) return
    setErrorMsg('')
    setInfoMsg('')
    const cleanEmail = form.email.trim().toLowerCase()
    setSendingOtp(true)
    try {
      const otpRes = await sendEmailVerificationOtp(cleanEmail)
      if (!otpRes.ok) {
        setErrorMsg(otpRes.error || 'Could not resend verification email.')
        return
      }
      setCooldown(60)
      setInfoMsg(`A fresh verification email has been sent to ${cleanEmail}.`)
    } finally {
      setSendingOtp(false)
    }
  }

  const handleVerifyOtpAndPublish = async (e: React.FormEvent) => {
    e.preventDefault()
    setErrorMsg('')

    const cleanEmail = form.email.trim().toLowerCase()
    if (!otpCode.trim()) {
      setErrorMsg('Please enter the verification code from your email.')
      return
    }

    setSubmitting(true)
    try {
      const verifyRes = await verifyEmailOtpCode(cleanEmail, otpCode)
      if (!verifyRes.ok || !verifyRes.accessToken || !verifyRes.user) {
        setErrorMsg(verifyRes.error || 'Invalid or expired verification code.')
        setSubmitting(false)
        return
      }

      await publishVerifiedProfile(
        { ...form, email: verifyRes.user.email },
        photoBlob,
        verifyRes.accessToken,
        verifyRes.user.id,
        verifyRes.user.email
      )
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to verify email code.')
      setSubmitting(false)
    }
  }

  if (step === 'complete') {
    const publishedProfile = existingProfile
    const emailDone = isProfileEmailVerified(publishedProfile)
    const identityDone = isProfileIdentityVerified(publishedProfile)
    const selfieStatus = getProfileVerificationStatus(publishedProfile)
    const isReadyToConnect = emailDone || identityDone

    return (
      <div className="max-w-xl mx-auto px-4 py-16 text-center">
        <BackButton onClick={onBack} label="Back to Discover" />
        <div className="bg-white rounded-3xl p-8 md:p-12 shadow-xl border border-rose-100 space-y-6">
          <div
            className={`w-16 h-16 rounded-full flex items-center justify-center mx-auto ${
              isReadyToConnect
                ? 'bg-emerald-100 text-emerald-700'
                : selfieStatus === 'pending'
                ? 'bg-amber-100 text-amber-700'
                : 'bg-amber-100 text-amber-700'
            }`}
          >
            {isReadyToConnect ? (
              <CheckCircle2 className="w-10 h-10" />
            ) : selfieStatus === 'pending' ? (
              <Clock className="w-9 h-9" />
            ) : (
              <ShieldAlert className="w-9 h-9" />
            )}
          </div>

          <h2 className="text-2xl font-black text-gray-900">
            {emailDone
              ? 'Email Verified & Profile Live'
              : selfieStatus === 'pending'
              ? 'Profile Live · Selfie Submitted'
              : 'Profile Live (Not Verified Yet)'}
          </h2>

          <p className="text-sm text-gray-600 leading-relaxed">
            {emailDone ? (
              <>
                Your email ({publishedProfile?.email || form.email.trim().toLowerCase()}) has been verified and your profile is active. You can now connect privately with other Mopani Singles members, or request a selfie Trust Badge anytime.
              </>
            ) : selfieStatus === 'pending' ? (
              <>
                Your profile is live on Discover (currently marked <strong className="text-gray-900">Not Verified</strong> until an admin approves your selfie). Connecting with members will unlock once approved, or you can verify with Email right now for instant access.
              </>
            ) : (
              <>
                Your profile is live on Discover and marked <strong className="text-gray-900">Not Verified</strong>. To protect the community, connecting and messaging other members stays locked until you verify using either your <strong className="text-gray-900">Selfie</strong> or <strong className="text-gray-900">Email</strong>.
              </>
            )}
          </p>

          {!isReadyToConnect && publishedProfile && (
            <div className="bg-amber-50/70 border border-amber-200 rounded-2xl p-4 space-y-3">
              <p className="text-xs font-bold text-amber-950">
                Choose how you want to verify to unlock Private Chat &amp; WhatsApp:
              </p>
              <div className="flex flex-wrap gap-2.5 justify-center">
                <button
                  type="button"
                  onClick={() => setCompleteSelfieModalOpen(true)}
                  className="min-h-[42px] bg-gray-900 hover:bg-black text-white font-bold px-4 py-2 rounded-xl text-xs transition inline-flex items-center gap-1.5"
                >
                  <Camera className="w-4 h-4 text-amber-300" />
                  {selfieStatus === 'pending' ? 'Update Selfie' : 'Verify with Selfie (No Email)'}
                </button>
                <button
                  type="button"
                  onClick={() => setCompleteEmailModalOpen(true)}
                  className="min-h-[42px] bg-rose-700 hover:bg-rose-800 text-white font-bold px-4 py-2 rounded-xl text-xs transition inline-flex items-center gap-1.5"
                >
                  <MailCheck className="w-4 h-4" /> Verify with Email (Instant)
                </button>
              </div>
            </div>
          )}

          {syncNotice && (
            <div className="space-y-4 text-left">
              <div className="bg-amber-50 border border-amber-200 text-amber-800 text-xs rounded-2xl p-3">
                {syncNotice}
              </div>
              <SupabaseDiagnosticAlert mode="panel" />
            </div>
          )}

          <div className="pt-2 flex flex-wrap gap-3 justify-center">
            <button
              onClick={onGoMyProfile}
              className="min-h-[44px] bg-rose-700 hover:bg-rose-800 text-white font-semibold px-6 py-3 rounded-2xl shadow-md transition text-sm"
            >
              View My Profile
            </button>
            <button
              onClick={onComplete}
              className="min-h-[44px] bg-gray-100 hover:bg-gray-200 text-gray-700 font-semibold px-5 py-3 rounded-2xl transition text-sm"
            >
              Go to Discover
            </button>
          </div>
        </div>

        <EmailVerificationModal
          isOpen={completeEmailModalOpen}
          profile={publishedProfile}
          onClose={() => setCompleteEmailModalOpen(false)}
          onVerified={(updated) => {
            setExistingProfile(updated)
            setCompleteEmailModalOpen(false)
          }}
        />

        <SelfieVerificationModal
          isOpen={completeSelfieModalOpen}
          profile={publishedProfile}
          onClose={() => setCompleteSelfieModalOpen(false)}
          onSubmitted={(updated) => {
            setExistingProfile(updated)
            setCompleteSelfieModalOpen(false)
          }}
        />
      </div>
    )
  }

  if (existingProfile) {
    return (
      <div className="max-w-xl mx-auto px-4 py-16 text-center">
        <BackButton onClick={onBack} label="Back to Discover" />
        <div className="bg-white rounded-3xl p-8 md:p-10 shadow-xl border border-rose-100 space-y-5">
          <div className="w-14 h-14 bg-rose-100 text-rose-700 rounded-full flex items-center justify-center mx-auto">
            <ShieldCheck className="w-7 h-7" />
          </div>
          <h2 className="text-2xl font-black text-gray-900">One Profile Per User</h2>
          <p className="text-sm text-gray-600 leading-relaxed">
            You already have an active profile for <strong className="text-gray-900">{existingProfile.full_name}</strong> ({existingProfile.village}, {existingProfile.municipality}). Each member is limited to one profile to keep the community authentic.
          </p>
          <div className="pt-2 flex flex-wrap gap-3 justify-center">
            <button
              type="button"
              onClick={onGoMyProfile}
              className="min-h-[44px] bg-rose-700 hover:bg-rose-800 text-white font-bold px-6 py-3 rounded-2xl shadow-md transition text-sm"
            >
              Manage My Profile
            </button>
            <button
              type="button"
              onClick={onBack}
              className="min-h-[44px] bg-gray-100 hover:bg-gray-200 text-gray-700 font-semibold px-5 py-3 rounded-2xl transition text-sm"
            >
              Back to Discover
            </button>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="max-w-2xl mx-auto px-4 py-8">
      <BackButton onClick={onBack} label="Back to Discover" />

      <div className="bg-white rounded-3xl p-6 sm:p-10 shadow-xl border border-rose-100">
        <div className="text-center mb-6">
          <div className="inline-flex items-center gap-2 text-rose-700 text-xs font-semibold mb-2">
            <ShieldCheck className="w-4 h-4" />
            <span>18+ Verified Community</span>
            <span aria-hidden="true">·</span>
            <span>One Profile Per User</span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-black text-gray-900">
            Create Your Mopani Singles Profile
          </h1>
          <p className="text-xs sm:text-sm text-gray-500 mt-1">
            {step === 'details'
              ? 'Create your profile with or without an email address. Choose to verify with Selfie, Email, or verify later.'
              : 'Enter the verification code sent to your email to publish your profile.'}
          </p>

          {step === 'details' && (
            <div className="mt-5 max-w-sm mx-auto space-y-3">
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
                    d="M5.27 14.24c-.25-.72-.38-1.49-.38-2.24s.13-1.52.38-2.24H6.61V1.19C.43 8.15 0 9.89 0 12s.43 3.85 1.19 5.39l4.08-3.15z"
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
                <span className="flex-shrink mx-3 text-xs font-semibold text-gray-400 uppercase">Or fill details</span>
                <div className="flex-grow border-t border-gray-200"></div>
              </div>
            </div>
          )}

          <div className="mt-5 flex items-center justify-center gap-6 border-b border-gray-100 pb-3 text-xs font-semibold">
            <span
              className={`pb-2 border-b-2 transition ${
                step === 'details'
                  ? 'border-rose-700 text-rose-800'
                  : 'border-transparent text-emerald-700'
              }`}
            >
              01. Profile Details
            </span>
            <span
              className={`pb-2 border-b-2 transition ${
                step === 'verify'
                  ? 'border-rose-700 text-rose-800'
                  : 'border-transparent text-gray-400'
              }`}
            >
              02. Verification ({form.verificationChoice === 'email' ? 'Email' : form.verificationChoice === 'selfie' ? 'Selfie' : 'Optional'})
            </span>
          </div>

          <div className="mt-3 flex flex-wrap items-center justify-center gap-4">
            <button
              type="button"
              onClick={() => setRestoreModalOpen(true)}
              className="inline-flex items-center gap-1.5 text-xs font-bold text-rose-700 hover:text-rose-900 underline transition"
            >
              <KeyRound className="w-3.5 h-3.5" /> Already have a profile? Log in with Email &amp; Password
            </button>
            <button
              type="button"
              onClick={() => setShowDiagnostics((prev) => !prev)}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-gray-600 hover:text-rose-700 underline transition"
            >
              <Database className="w-3.5 h-3.5" />
              {showDiagnostics ? 'Hide Supabase Connection Check' : 'Check Supabase Connection'}
            </button>
          </div>
        </div>

        {showDiagnostics && (
          <div className="mb-6">
            <SupabaseDiagnosticAlert mode="panel" />
          </div>
        )}

        {errorMsg && (
          <div className="mb-5 bg-red-50 border border-red-200 text-red-700 px-4 py-3 rounded-xl text-xs font-semibold flex items-start gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{errorMsg}</span>
          </div>
        )}

        {infoMsg && (
          <div className="mb-5 bg-emerald-50 border border-emerald-200 text-emerald-800 px-4 py-3 rounded-xl text-xs font-semibold flex items-start gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{infoMsg}</span>
          </div>
        )}

        {step === 'verify' ? (
          <form onSubmit={handleVerifyOtpAndPublish} className="space-y-6">
            <div className="bg-rose-50/50 border border-rose-100 rounded-2xl p-5 text-center space-y-2">
              <div className="w-12 h-12 rounded-full bg-rose-100 text-rose-700 flex items-center justify-center mx-auto">
                <MailCheck className="w-6 h-6" />
              </div>
              <h2 className="text-lg font-bold text-gray-900">Check Your Email Inbox</h2>
              <p className="text-xs sm:text-sm text-gray-600">
                Verification email sent to{' '}
                <strong className="text-gray-900">{form.email.trim().toLowerCase()}</strong>.
                Enter the verification code below or open the confirmation link in that email.
              </p>
            </div>

            <div>
              <label className="block text-xs font-bold text-gray-700 mb-1.5">
                Verification Code *
              </label>
              <input
                required
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                placeholder="Enter 6-digit code"
                value={otpCode}
                onChange={(e) => setOtpCode(e.target.value.replace(/[^0-9a-zA-Z]/g, '').slice(0, 12))}
                className="w-full min-h-[52px] border border-gray-300 rounded-xl px-4 py-3 text-center text-xl font-mono tabular-nums tracking-widest focus:ring-2 focus:ring-rose-500 focus:outline-none"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
              <button
                type="button"
                onClick={() => {
                  setStep('details')
                  setErrorMsg('')
                  setInfoMsg('')
                }}
                className="min-h-[44px] inline-flex items-center gap-1.5 text-gray-600 hover:text-gray-900 font-semibold"
              >
                <ArrowLeft className="w-4 h-4" /> Edit Details or Email
              </button>

              <button
                type="button"
                disabled={cooldown > 0 || sendingOtp}
                onClick={() => void handleResendCode()}
                className="min-h-[44px] inline-flex items-center gap-1.5 text-rose-700 hover:underline disabled:text-gray-400 disabled:no-underline font-semibold tabular-nums"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${sendingOtp ? 'animate-spin' : ''}`} />
                {cooldown > 0 ? `Resend in ${cooldown}s` : 'Resend Verification Email'}
              </button>
            </div>

            <button
              type="submit"
              disabled={submitting || !otpCode.trim()}
              className="w-full min-h-[48px] bg-rose-700 hover:bg-rose-800 disabled:opacity-60 text-white font-bold py-3.5 rounded-2xl shadow-lg transition flex items-center justify-center gap-2 text-sm"
            >
              <CheckCircle2 className="w-4 h-4" />
              {submitting ? 'Verifying & Publishing Profile...' : 'Verify Email & Publish Profile'}
            </button>
          </form>
        ) : (
          <form onSubmit={handleContinueToVerification} className="space-y-5">
            <ProfilePhotoUploader
              profileId={form.draft_id || draftProfileId}
              value={form.photo_url}
              onChange={handlePhotoSyncChange}
              disabled={sendingOtp || submitting}
            />

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-bold text-gray-700 mb-1">Full Name / First Name *</label>
                <input
                  required
                  type="text"
                  placeholder="e.g. Thabo Mabaso"
                  value={form.full_name}
                  onChange={(e) => setForm({ ...form, full_name: e.target.value })}
                  className="w-full min-h-[44px] border border-gray-300 rounded-xl p-3 text-sm focus:ring-2 focus:ring-rose-500 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-gray-700 mb-1">Age (18+) *</label>
                <select
                  required
                  value={form.age}
                  onChange={(e) => setForm({ ...form, age: parseInt(e.target.value, 10) || 25 })}
                  className="w-full min-h-[44px] border border-gray-300 rounded-xl p-3 text-sm focus:ring-2 focus:ring-rose-500 focus:outline-none bg-white"
                >
                  {Array.from({ length: 53 }, (_, i) => i + 18).map((ageNum) => (
                    <option key={ageNum} value={ageNum}>{ageNum} Years Old</option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-bold text-gray-700 mb-1">Gender *</label>
                <select
                  required
                  value={form.gender}
                  onChange={(e) => setForm({ ...form, gender: e.target.value })}
                  className="w-full min-h-[44px] border border-gray-300 rounded-xl p-3 text-sm focus:ring-2 focus:ring-rose-500 focus:outline-none bg-white"
                >
                  <option value="Male">Male</option>
                  <option value="Female">Female</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-bold text-gray-700 mb-1">Relationship Intention *</label>
                <select
                  required
                  value={form.intention}
                  onChange={(e) => setForm({ ...form, intention: e.target.value })}
                  className="w-full min-h-[44px] border border-gray-300 rounded-xl p-3 text-sm focus:ring-2 focus:ring-rose-500 focus:outline-none bg-white"
                >
                  <option value="Marriage">Marriage</option>
                  <option value="Dating">Dating</option>
                  <option value="Friendship">Friendship</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-bold text-gray-700 mb-1">Municipality *</label>
                <select
                  required
                  value={form.municipality}
                  onChange={(e) => {
                    const mun = e.target.value
                    const firstVil = VILLAGES[mun]?.[0] || ''
                    setForm({ ...form, municipality: mun, village: firstVil })
                  }}
                  className="w-full min-h-[44px] border border-gray-300 rounded-xl p-3 text-sm focus:ring-2 focus:ring-rose-500 focus:outline-none bg-white"
                >
                  {Object.keys(VILLAGES).map((m) => (
                    <option key={m} value={m}>{m}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-bold text-gray-700 mb-1">Village / Town *</label>
                <select
                  required
                  value={form.village}
                  onChange={(e) => setForm({ ...form, village: e.target.value })}
                  className="w-full min-h-[44px] border border-gray-300 rounded-xl p-3 text-sm focus:ring-2 focus:ring-rose-500 focus:outline-none bg-white"
                >
                  {VILLAGES[form.municipality]?.map((v) => (
                    <option key={v} value={v}>{v}</option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold text-gray-700 mb-1">Language *</label>
              <select
                required
                value={form.language}
                onChange={(e) => setForm({ ...form, language: e.target.value })}
                className="w-full min-h-[44px] border border-gray-300 rounded-xl p-3 text-sm focus:ring-2 focus:ring-rose-500 focus:outline-none bg-white"
              >
                <option value="Sepedi">Sepedi</option>
                <option value="Xitsonga">Xitsonga</option>
                <option value="Tshivenda">Tshivenda</option>
                <option value="English">English</option>
              </select>
            </div>

            <div>
              <div className="flex justify-between items-center mb-1">
                <label className="block text-xs font-bold text-gray-700">Bio (Max 200 characters) *</label>
                <span className={`text-xs tabular-nums ${form.bio.length > 200 ? 'text-red-500 font-bold' : 'text-gray-400'}`}>
                  {form.bio.length}/200
                </span>
              </div>
              <textarea
                required
                maxLength={200}
                rows={3}
                placeholder="Tell us about yourself... No nude content, no phone numbers in bio."
                value={form.bio}
                onChange={(e) => setForm({ ...form, bio: e.target.value })}
                className="w-full border border-gray-300 rounded-xl p-3 text-sm focus:ring-2 focus:ring-rose-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-gray-700 mb-1">WhatsApp Number (Private, used for direct chat button only) *</label>
              <input
                required
                type="text"
                placeholder="e.g. 27821234567 or 0821234567"
                value={form.whatsapp}
                onChange={(e) => setForm({ ...form, whatsapp: e.target.value })}
                className="w-full min-h-[44px] border border-gray-300 rounded-xl p-3 text-sm focus:ring-2 focus:ring-rose-500 focus:outline-none"
              />
              <p className="text-[11px] text-gray-500 mt-1">Your WhatsApp number is kept private and secure. It is only opened when someone connects with you.</p>
            </div>

            <div className="bg-gray-50 border border-gray-200 rounded-2xl p-4 space-y-3">
              <div>
                <p className="text-xs font-bold text-gray-900">
                  Choose Verification Method
                </p>
                <p className="text-[11px] text-gray-500 mt-0.5">
                  Unverified profiles appear on Discover marked <strong>Not Verified</strong>. To connect or chat with others, verify using either <strong>Selfie</strong> or <strong>Email</strong>.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <button
                  type="button"
                  onClick={() => setForm((prev) => ({ ...prev, verificationChoice: 'later' }))}
                  className={`text-left rounded-xl p-3 border transition ${
                    form.verificationChoice === 'later'
                      ? 'bg-white border-rose-600 ring-2 ring-rose-500/20 shadow-xs'
                      : 'bg-white/70 border-gray-200 hover:border-gray-300'
                  }`}
                >
                  <div className="flex items-center gap-1.5 text-xs font-bold text-gray-900">
                    <ShieldAlert className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                    <span>Verify Later</span>
                  </div>
                  <p className="text-[11px] text-gray-500 mt-1 leading-snug">
                    No email needed. Marked Not Verified until verified.
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => setForm((prev) => ({ ...prev, verificationChoice: 'selfie' }))}
                  className={`text-left rounded-xl p-3 border transition ${
                    form.verificationChoice === 'selfie'
                      ? 'bg-white border-rose-600 ring-2 ring-rose-500/20 shadow-xs'
                      : 'bg-white/70 border-gray-200 hover:border-gray-300'
                  }`}
                >
                  <div className="flex items-center gap-1.5 text-xs font-bold text-gray-900">
                    <Camera className="w-3.5 h-3.5 text-rose-700 shrink-0" />
                    <span>Verify with Selfie</span>
                  </div>
                  <p className="text-[11px] text-gray-500 mt-1 leading-snug">
                    No email needed. Upload selfie for Trust Badge review.
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => setForm((prev) => ({ ...prev, verificationChoice: 'email' }))}
                  className={`text-left rounded-xl p-3 border transition ${
                    form.verificationChoice === 'email'
                      ? 'bg-white border-rose-600 ring-2 ring-rose-500/20 shadow-xs'
                      : 'bg-white/70 border-gray-200 hover:border-gray-300'
                  }`}
                >
                  <div className="flex items-center gap-1.5 text-xs font-bold text-gray-900">
                    <MailCheck className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                    <span>Verify with Email</span>
                  </div>
                  <p className="text-[11px] text-gray-500 mt-1 leading-snug">
                    Instant code &amp; password setup to connect right away.
                  </p>
                </button>
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold text-gray-700 mb-1">
                Email Address{' '}
                {form.verificationChoice === 'email'
                  ? '(Required for Email Verification) *'
                  : '(Optional — not needed if verifying later or with Selfie)'}
              </label>
              <input
                required={form.verificationChoice === 'email'}
                type="email"
                placeholder="e.g. you@example.com (optional)"
                value={form.email}
                onChange={(e) => setForm({ ...form, email: e.target.value })}
                className="w-full min-h-[44px] border border-gray-300 rounded-xl p-3 text-sm focus:ring-2 focus:ring-rose-500 focus:outline-none"
              />
              {form.email.trim() && (
                <label className="mt-2 flex items-center gap-2 text-xs text-gray-600 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={form.email_notifications}
                    onChange={(e) => setForm({ ...form, email_notifications: e.target.checked })}
                    className="w-4 h-4 text-rose-600 rounded accent-rose-600"
                  />
                  <span>Send me an email alert whenever I receive a new private chat message</span>
                </label>
              )}
            </div>

            {form.verificationChoice === 'email' && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-bold text-gray-700 mb-1">
                    Create Login Password (Min 8 chars) *
                  </label>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      required
                      minLength={8}
                      maxLength={128}
                      type={showPassword ? 'text' : 'password'}
                      autoComplete="new-password"
                      placeholder="At least 8 characters"
                      value={form.password}
                      onChange={(e) => setForm({ ...form, password: e.target.value })}
                      className="w-full min-h-[44px] border border-gray-300 rounded-xl pl-9 pr-11 py-2.5 text-sm focus:ring-2 focus:ring-rose-500 focus:outline-none"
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
                <div>
                  <label className="block text-xs font-bold text-gray-700 mb-1">
                    Confirm Password *
                  </label>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      required
                      minLength={8}
                      maxLength={128}
                      type={showConfirmPassword ? 'text' : 'password'}
                      autoComplete="new-password"
                      placeholder="Re-enter password"
                      value={form.confirmPassword}
                      onChange={(e) => setForm({ ...form, confirmPassword: e.target.value })}
                      className="w-full min-h-[44px] border border-gray-300 rounded-xl pl-9 pr-11 py-2.5 text-sm focus:ring-2 focus:ring-rose-500 focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setShowConfirmPassword((prev) => !prev)}
                      aria-label={showConfirmPassword ? 'Hide confirm password' : 'Show confirm password'}
                      className="absolute right-2 top-1/2 -translate-y-1/2 min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-gray-500 hover:text-gray-800 hover:bg-gray-100 transition"
                    >
                      {showConfirmPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>
              </div>
            )}

            <div className="bg-rose-50/70 p-4 rounded-2xl border border-rose-200 flex items-start gap-3">
              <input
                required
                type="checkbox"
                id="popia"
                checked={form.consent_popia}
                onChange={(e) => setForm({ ...form, consent_popia: e.target.checked })}
                className="mt-1 w-4 h-4 text-rose-600 rounded accent-rose-600"
              />
              <label htmlFor="popia" className="text-xs text-gray-700 leading-relaxed cursor-pointer">
                <strong className="text-gray-900 font-bold">POPIA &amp; Safety Consent:</strong> I confirm I am 18+, consent to the processing of my personal info under POPIA, agree to no nude/inappropriate content, and understand I can request deletion anytime.
              </label>
            </div>

            <button
              type="submit"
              disabled={
                sendingOtp ||
                submitting ||
                photoUploadStatus === 'compressing' ||
                photoUploadStatus === 'uploading'
              }
              className="w-full min-h-[48px] bg-rose-700 hover:bg-rose-800 text-white font-bold py-3.5 rounded-2xl shadow-lg transition flex items-center justify-center gap-2 text-sm disabled:opacity-60"
            >
              <UserPlus className="w-4 h-4" />
              {photoUploadStatus === 'compressing'
                ? 'Compressing Profile Photo...'
                : photoUploadStatus === 'uploading'
                ? 'Syncing Photo to Supabase...'
                : sendingOtp
                ? 'Sending Verification Email...'
                : submitting
                ? 'Publishing Profile...'
                : form.verificationChoice === 'email'
                ? 'Continue & Verify Email'
                : form.verificationChoice === 'selfie'
                ? 'Create Profile & Upload Selfie'
                : 'Publish Profile (Not Verified Yet)'}
            </button>
          </form>
        )}
      </div>

      <RestoreProfileModal
        isOpen={restoreModalOpen}
        initialEmail={form.email}
        onClose={() => setRestoreModalOpen(false)}
        onRestored={(restoredProfile) => {
          setExistingProfile(restoredProfile)
          setRestoreModalOpen(false)
          onGoMyProfile()
        }}
        onNeedsRegistration={(verifiedEmail) => {
          setForm((prev) => ({ ...prev, email: verifiedEmail }))
          setInfoMsg(
            `Email ${verifiedEmail} is verified! Complete your profile details below to publish.`
          )
          setRestoreModalOpen(false)
        }}
      />
    </div>
  )
}
