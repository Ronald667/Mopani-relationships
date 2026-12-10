import { useState } from 'react'
import { Download, Share, X } from 'lucide-react'
import { usePWAInstall } from '@/hooks/usePWAInstall'

interface PWAInstallButtonProps {
  compact?: boolean
}

export function PWAInstallButton({ compact = false }: PWAInstallButtonProps) {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall()
  const [showIOSGuide, setShowIOSGuide] = useState(false)

  if (isInstalled) {
    return null
  }

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={() => void install()}
        className={
          compact
            ? 'bg-rose-50 border border-rose-200 text-rose-700 hover:bg-rose-100 text-xs font-bold px-2.5 py-2 rounded-xl shadow-xs flex items-center gap-1 whitespace-nowrap shrink-0 transition'
            : 'px-3 py-2 rounded-xl text-sm font-bold text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 transition flex items-center gap-1.5 whitespace-nowrap shrink-0'
        }
      >
        <Download className={compact ? 'w-3.5 h-3.5' : 'w-4 h-4'} />
        <span>Install</span>
      </button>
    )
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          className={
            compact
              ? 'bg-rose-50 border border-rose-200 text-rose-700 hover:bg-rose-100 text-xs font-bold px-2.5 py-2 rounded-xl shadow-xs flex items-center gap-1 whitespace-nowrap shrink-0 transition'
              : 'px-3 py-2 rounded-xl text-sm font-bold text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 transition flex items-center gap-1.5 whitespace-nowrap shrink-0'
          }
        >
          <Download className={compact ? 'w-3.5 h-3.5' : 'w-4 h-4'} />
          <span>Install</span>
        </button>

        {showIOSGuide && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs">
            <div className="w-full max-w-sm rounded-3xl bg-white p-6 shadow-2xl border border-rose-100 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-lg font-bold text-gray-900">Install on iPhone / iPad</h3>
                <button
                  type="button"
                  onClick={() => setShowIOSGuide(false)}
                  aria-label="Close install instructions"
                  className="p-1.5 rounded-lg text-gray-400 hover:text-gray-700 hover:bg-gray-100 transition"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="text-sm text-gray-600 space-y-2 leading-relaxed">
                <p className="flex items-center gap-1.5">
                  <span>1. Tap the</span>
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-gray-100 text-gray-900 font-semibold text-xs">
                    <Share className="w-3.5 h-3.5" /> Share
                  </span>
                  <span>button in Safari.</span>
                </p>
                <p>
                  2. Scroll down and tap <strong>Add to Home Screen</strong>.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="w-full rounded-xl bg-rose-700 hover:bg-rose-800 py-2.5 text-sm font-bold text-white transition"
              >
                Got It
              </button>
            </div>
          </div>
        )}
      </>
    )
  }

  return null
}
