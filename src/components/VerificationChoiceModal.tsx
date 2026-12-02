import { Camera, Clock, MailCheck, ShieldAlert, ShieldCheck, X } from 'lucide-react'
import { Profile, getProfileVerificationStatus } from '@/utils/profileStorage'

interface VerificationChoiceModalProps {
  isOpen: boolean
  profile: Profile | null
  actionLabel?: string
  onClose: () => void
  onChooseEmail: () => void
  onChooseSelfie: () => void
}

export function VerificationChoiceModal({
  isOpen,
  profile,
  actionLabel = 'connect or contact other members',
  onClose,
  onChooseEmail,
  onChooseSelfie,
}: VerificationChoiceModalProps) {
  if (!isOpen || !profile) return null

  const selfieStatus = getProfileVerificationStatus(profile)

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-xs">
      <div className="bg-white rounded-3xl max-w-md w-full p-6 sm:p-7 shadow-2xl border border-rose-100 space-y-5">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-full bg-amber-100 text-amber-700 flex items-center justify-center shrink-0">
              <ShieldAlert className="w-6 h-6" />
            </div>
            <div>
              <h3 className="text-lg font-black text-gray-900">Verify Your Profile First</h3>
              <p className="text-xs text-gray-500">Profile: {profile.full_name} · Not Verified</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close verification options"
            className="min-h-[40px] min-w-[40px] flex items-center justify-center text-gray-400 hover:text-gray-700 rounded-xl hover:bg-gray-100 transition"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <p className="text-xs sm:text-sm text-gray-600 leading-relaxed">
          Unverified profiles are visible on Discover but cannot {actionLabel}. Choose how you would like to verify your account:
        </p>

        {selfieStatus === 'pending' && (
          <div className="bg-amber-50 border border-amber-200 text-amber-900 px-3.5 py-2.5 rounded-xl text-xs font-medium flex items-start gap-2">
            <Clock className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
            <span>
              Your selfie is currently pending admin review. Once approved, connecting unlocks automatically — or verify with Email right now for instant access.
            </span>
          </div>
        )}

        <div className="space-y-3">
          <button
            type="button"
            onClick={onChooseEmail}
            className="w-full text-left bg-rose-50/70 hover:bg-rose-50 border border-rose-200 hover:border-rose-400 rounded-2xl p-4 transition flex items-start gap-3 group"
          >
            <div className="w-10 h-10 rounded-xl bg-rose-700 text-white flex items-center justify-center shrink-0 shadow-xs">
              <MailCheck className="w-5 h-5" />
            </div>
            <div className="flex-1 min-w-0">
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-bold text-gray-900 group-hover:text-rose-800">
                  Verify with Email
                </span>
                <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-700 bg-emerald-100 px-2 py-0.5 rounded-full">
                  Instant
                </span>
              </div>
              <p className="text-xs text-gray-600 mt-0.5 leading-relaxed">
                Confirm an email address with a quick 6-digit code to start chatting immediately.
              </p>
            </div>
          </button>

          <button
            type="button"
            onClick={onChooseSelfie}
            className="w-full text-left bg-amber-50/60 hover:bg-amber-50 border border-amber-200 hover:border-amber-400 rounded-2xl p-4 transition flex items-start gap-3 group"
          >
            <div className="w-10 h-10 rounded-xl bg-gray-900 text-amber-300 flex items-center justify-center shrink-0 shadow-xs">
              <Camera className="w-5 h-5" />
            </div>
            <div className="flex-1 min-w-0">
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-bold text-gray-900 group-hover:text-amber-900">
                  {selfieStatus === 'pending' ? 'Update Verification Selfie' : 'Verify with Selfie'}
                </span>
                <span className="text-[10px] font-bold uppercase tracking-wider text-amber-800 bg-amber-100 px-2 py-0.5 rounded-full">
                  No Email Needed
                </span>
              </div>
              <p className="text-xs text-gray-600 mt-0.5 leading-relaxed">
                Take or upload a private selfie for admin approval. Earns the Trust Verified badge and unlocks connecting.
              </p>
            </div>
          </button>
        </div>

        <div className="flex items-center justify-between pt-1 text-[11px] text-gray-500">
          <span className="inline-flex items-center gap-1">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" /> Keeps Mopani Singles authentic
          </span>
          <button
            type="button"
            onClick={onClose}
            className="font-semibold text-gray-600 hover:text-gray-900"
          >
            Not Now
          </button>
        </div>
      </div>
    </div>
  )
}
