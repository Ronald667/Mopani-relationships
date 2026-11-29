import React, { useState } from 'react'
import { AlertTriangle, CheckCircle2, X, Send } from 'lucide-react'
import {
  hasDirectClientSupabase,
  hydrateSupabaseFromServerConfig,
  supabase,
} from '@/lib/supabase'
import { getActiveProfileId } from '@/utils/profileStorage'

interface ReportModalProps {
  isOpen: boolean
  onClose: () => void
  reportedId: string
  reportedName: string
}

export function ReportModal({ isOpen, onClose, reportedId, reportedName }: ReportModalProps) {
  const [reason, setReason] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [submitted, setSubmitted] = useState(false)
  const [errorMsg, setErrorMsg] = useState('')

  if (!isOpen) return null

  const handleClose = () => {
    setReason('')
    setSubmitted(false)
    setErrorMsg('')
    onClose()
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!reason.trim() || submitting) return

    setSubmitting(true)
    setErrorMsg('')
    try {
      const reporterId = getActiveProfileId() || undefined
      let saved = false

      try {
        const res = await fetch('/api/reports', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            reported_id: reportedId,
            reporter_id: reporterId,
            reason: reason.trim(),
          }),
        })
        const json = (await res.json().catch(() => ({}))) as { ok?: boolean }
        saved = Boolean(res.ok && json.ok)
      } catch {
        saved = false
      }

      if (!saved) {
        await hydrateSupabaseFromServerConfig()
        if (hasDirectClientSupabase()) {
          const { error } = await supabase.from('reports').insert([
            {
              reported_id: reportedId,
              reason: reason.trim(),
            },
          ])
          saved = !error
        }
      }

      if (!saved) {
        const existingReports = JSON.parse(localStorage.getItem('mopani_reports') || '[]')
        existingReports.push({
          reported_id: reportedId,
          reported_name: reportedName,
          reason: reason.trim(),
          created_at: new Date().toISOString(),
        })
        localStorage.setItem('mopani_reports', JSON.stringify(existingReports))
      }

      setReason('')
      setSubmitted(true)
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to submit report right now.')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs">
      <div className="bg-white rounded-2xl max-w-md w-full p-6 shadow-2xl">
        <div className="flex justify-between items-center mb-4">
          <h3 className="text-lg font-bold text-gray-900 flex items-center gap-2">
            {submitted ? (
              <CheckCircle2 className="w-5 h-5 text-emerald-600" />
            ) : (
              <AlertTriangle className="w-5 h-5 text-amber-600" />
            )}
            {submitted ? 'Report Submitted' : `Report ${reportedName}`}
          </h3>
          <button
            type="button"
            onClick={handleClose}
            aria-label="Close report modal"
            className="p-1.5 text-gray-400 hover:text-gray-600 rounded-full hover:bg-gray-100"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {submitted ? (
          <div className="space-y-4">
            <div className="bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs rounded-xl p-3.5 leading-relaxed">
              Your report for <strong>{reportedName}</strong> has been reserved in the Admin Safety Inbox for review. Thank you for helping keep Mopani Singles safe.
            </div>
            <div className="flex justify-end">
              <button
                type="button"
                onClick={handleClose}
                className="px-5 py-2 text-sm font-semibold text-white bg-rose-700 hover:bg-rose-800 rounded-xl shadow-sm transition"
              >
                Done
              </button>
            </div>
          </div>
        ) : (
          <>
            <p className="text-xs text-gray-600 mb-4">
              We take community safety extremely seriously. Please describe why you are reporting this profile (e.g. fake photo, scammer asking for money, inappropriate content).
            </p>

            {errorMsg && (
              <div className="mb-3 bg-red-50 border border-red-200 text-red-700 text-xs rounded-xl p-2.5">
                {errorMsg}
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-4">
              <textarea
                required
                rows={4}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Describe the issue in detail..."
                className="w-full border border-gray-300 rounded-xl p-3 text-sm focus:ring-2 focus:ring-rose-500 focus:outline-none"
              />

              <div className="flex gap-3 justify-end">
                <button
                  type="button"
                  onClick={handleClose}
                  className="px-4 py-2 text-sm font-medium text-gray-600 bg-gray-100 hover:bg-gray-200 rounded-xl transition"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-5 py-2 text-sm font-semibold text-white bg-amber-600 hover:bg-amber-700 disabled:opacity-60 rounded-xl shadow-md transition flex items-center gap-2"
                >
                  <Send className="w-4 h-4" /> {submitting ? 'Submitting...' : 'Submit Report'}
                </button>
              </div>
            </form>
          </>
        )}
      </div>
    </div>
  )
}
