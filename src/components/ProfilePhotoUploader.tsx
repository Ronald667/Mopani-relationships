import React, { useCallback, useEffect, useRef, useState } from 'react'
import {
  AlertCircle,
  Camera,
  CheckCircle2,
  Crop,
  Image as ImageIcon,
  Loader2,
  RefreshCw,
  Trash2,
} from 'lucide-react'
import { ImageCropperModal } from '@/components/ImageCropperModal'
import {
  compressProfileImageFile,
  isSupportedImageFile,
  MAX_GALLERY_FILE_BYTES,
  MAX_PROFILE_IMAGE_SIZE,
} from '@/utils/cropImage'
import {
  deleteStorageFileByUrl,
  formatFileSize,
  isSupabasePublicStorageUrl,
  uploadProfilePhotoBlob,
} from '@/lib/supabase/storage'

export type PhotoUploadStatus = 'idle' | 'compressing' | 'uploading' | 'synced' | 'error'

export interface PhotoSyncState {
  photoUrl: string
  blob: Blob | null
  status: PhotoUploadStatus
  storedInSupabase: boolean
  originalSize?: number
  compressedSize?: number
  error?: string
}

interface ProfilePhotoUploaderProps {
  profileId: string
  value: string
  onChange: (state: PhotoSyncState) => void
  disabled?: boolean
}

export function ProfilePhotoUploader({
  profileId,
  value,
  onChange,
  disabled = false,
}: ProfilePhotoUploaderProps) {
  const galleryInputRef = useRef<HTMLInputElement | null>(null)
  const cameraInputRef = useRef<HTMLInputElement | null>(null)
  const originalObjectUrlRef = useRef<string | null>(null)
  const uploadSeqRef = useRef(0)
  const lastDraftUploadedUrlRef = useRef<string>('')

  const [previewSrc, setPreviewSrc] = useState<string>(value || '')
  const [status, setStatus] = useState<PhotoUploadStatus>(() =>
    value && isSupabasePublicStorageUrl(value) ? 'synced' : 'idle'
  )
  const [statusError, setStatusError] = useState<string>('')
  const [stats, setStats] = useState<{
    originalSize?: number
    compressedSize?: number
  } | null>(null)
  const [pendingBlob, setPendingBlob] = useState<Blob | null>(null)
  const [pendingDataUrl, setPendingDataUrl] = useState<string>('')
  const [isDragging, setIsDragging] = useState(false)
  const [cropperOpen, setCropperOpen] = useState(false)
  const [cropperSourceUrl, setCropperSourceUrl] = useState<string | null>(null)

  const revokeOriginalUrl = useCallback(() => {
    if (originalObjectUrlRef.current) {
      URL.revokeObjectURL(originalObjectUrlRef.current)
      originalObjectUrlRef.current = null
    }
  }, [])

  useEffect(() => {
    return () => {
      revokeOriginalUrl()
    }
  }, [revokeOriginalUrl])

  // Keep local preview aligned if parent hydrates a draft URL on mount / OAuth return
  useEffect(() => {
    if (value && !previewSrc && status === 'idle') {
      setPreviewSrc(value)
      if (isSupabasePublicStorageUrl(value)) {
        setStatus('synced')
        lastDraftUploadedUrlRef.current = value
      }
    } else if (!value && previewSrc && status !== 'compressing' && status !== 'uploading') {
      setPreviewSrc('')
      setStatus('idle')
      setStats(null)
      setPendingBlob(null)
      setPendingDataUrl('')
      setStatusError('')
    }
  }, [value, previewSrc, status])

  const uploadCompressedAndSync = useCallback(
    async (
      blob: Blob,
      dataUrl: string,
      seq: number,
      meta?: { originalSize?: number; compressedSize?: number }
    ) => {
      setStatus('uploading')
      setStatusError('')
      setPendingBlob(blob)
      setPendingDataUrl(dataUrl)

      onChange({
        photoUrl: dataUrl,
        blob,
        status: 'uploading',
        storedInSupabase: false,
        originalSize: meta?.originalSize,
        compressedSize: meta?.compressedSize ?? blob.size,
      })

      const previousDraftUrl = lastDraftUploadedUrlRef.current
      const uploadRes = await uploadProfilePhotoBlob(blob, profileId)

      // Ignore stale upload results if the user selected another photo meanwhile
      if (seq !== uploadSeqRef.current) {
        if (uploadRes.storedInSupabase && uploadRes.url) {
          void deleteStorageFileByUrl(uploadRes.url)
        }
        return
      }

      if (uploadRes.storedInSupabase && uploadRes.url) {
        lastDraftUploadedUrlRef.current = uploadRes.url
        setPreviewSrc(uploadRes.url)
        setPendingBlob(null)
        setPendingDataUrl('')
        setStatus('synced')
        setStatusError('')

        if (previousDraftUrl && previousDraftUrl !== uploadRes.url) {
          void deleteStorageFileByUrl(previousDraftUrl)
        }

        onChange({
          photoUrl: uploadRes.url,
          blob: null,
          status: 'synced',
          storedInSupabase: true,
          originalSize: meta?.originalSize,
          compressedSize: meta?.compressedSize ?? blob.size,
        })
      } else {
        setPreviewSrc(dataUrl)
        setStatus('error')
        const message =
          uploadRes.error || 'Could not sync photo to Supabase yet. You can retry or submit to try again.'
        setStatusError(message)

        onChange({
          photoUrl: dataUrl,
          blob,
          status: 'error',
          storedInSupabase: false,
          originalSize: meta?.originalSize,
          compressedSize: meta?.compressedSize ?? blob.size,
          error: message,
        })
      }
    },
    [onChange, profileId]
  )

  const processSelectedFile = useCallback(
    async (file: File) => {
      if (disabled) return
      setStatusError('')

      if (!isSupportedImageFile(file)) {
        setStatusError('Please select a valid image from your gallery (JPG, PNG, or WebP).')
        return
      }

      if (file.size > MAX_GALLERY_FILE_BYTES) {
        setStatusError('Image file must be 25 MB or smaller.')
        return
      }

      const seq = ++uploadSeqRef.current
      revokeOriginalUrl()
      const rawUrl = URL.createObjectURL(file)
      originalObjectUrlRef.current = rawUrl
      setCropperSourceUrl(rawUrl)
      setPreviewSrc(rawUrl)
      setStatus('compressing')
      setStats({ originalSize: file.size })

      onChange({
        photoUrl: '',
        blob: null,
        status: 'compressing',
        storedInSupabase: false,
        originalSize: file.size,
      })

      try {
        const compressed = await compressProfileImageFile(file, {
          maxSize: MAX_PROFILE_IMAGE_SIZE,
        })
        if (seq !== uploadSeqRef.current) return

        setPreviewSrc(compressed.dataUrl)
        setStats({
          originalSize: compressed.originalSize,
          compressedSize: compressed.compressedSize,
        })

        await uploadCompressedAndSync(compressed.blob, compressed.dataUrl, seq, {
          originalSize: compressed.originalSize,
          compressedSize: compressed.compressedSize,
        })
      } catch (err: unknown) {
        if (seq !== uploadSeqRef.current) return
        revokeOriginalUrl()
        setCropperSourceUrl(null)
        setPreviewSrc('')
        setStats(null)
        setStatus('idle')
        const message =
          err instanceof Error
            ? err.message
            : 'Could not process the selected photo. Please try another image.'
        setStatusError(message)
        onChange({
          photoUrl: '',
          blob: null,
          status: 'idle',
          storedInSupabase: false,
          error: message,
        })
      }
    },
    [disabled, onChange, revokeOriginalUrl, uploadCompressedAndSync]
  )

  const handleFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    void processSelectedFile(file)
  }

  const handleRetryUpload = () => {
    if (disabled || !pendingBlob || !pendingDataUrl) return
    const seq = ++uploadSeqRef.current
    void uploadCompressedAndSync(pendingBlob, pendingDataUrl, seq, stats || undefined)
  }

  const handleRemovePhoto = () => {
    if (disabled) return
    uploadSeqRef.current += 1
    const oldDraftUrl = lastDraftUploadedUrlRef.current
    lastDraftUploadedUrlRef.current = ''
    if (oldDraftUrl) {
      void deleteStorageFileByUrl(oldDraftUrl)
    }
    revokeOriginalUrl()
    setCropperSourceUrl(null)
    setPreviewSrc('')
    setPendingBlob(null)
    setPendingDataUrl('')
    setStats(null)
    setStatus('idle')
    setStatusError('')
    onChange({
      photoUrl: '',
      blob: null,
      status: 'idle',
      storedInSupabase: false,
    })
  }

  const handleOpenCropper = () => {
    if (disabled) return
    const source = originalObjectUrlRef.current || pendingDataUrl || previewSrc || null
    setCropperSourceUrl(source)
    setCropperOpen(true)
  }

  const handleCropComplete = (croppedDataUrl: string, croppedBlob?: Blob) => {
    const seq = ++uploadSeqRef.current
    const nextBlob = croppedBlob
    setPreviewSrc(croppedDataUrl)
    const nextStats = {
      originalSize: stats?.originalSize,
      compressedSize: croppedBlob?.size,
    }
    setStats(nextStats)

    if (nextBlob) {
      void uploadCompressedAndSync(nextBlob, croppedDataUrl, seq, nextStats)
    } else {
      setStatus('error')
      setStatusError('Cropped photo ready — tap Retry Upload to sync to Supabase.')
      onChange({
        photoUrl: croppedDataUrl,
        blob: null,
        status: 'error',
        storedInSupabase: false,
        originalSize: stats?.originalSize,
      })
    }
  }

  const handleDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault()
    if (!disabled) setIsDragging(true)
  }

  const handleDragLeave = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault()
    setIsDragging(false)
  }

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault()
    setIsDragging(false)
    if (disabled) return
    const file = e.dataTransfer.files?.[0]
    if (file) {
      void processSelectedFile(file)
    }
  }

  const isBusy = status === 'compressing' || status === 'uploading'
  const savingsPercent =
    stats?.originalSize &&
    stats?.compressedSize &&
    stats.originalSize > stats.compressedSize
      ? Math.round(((stats.originalSize - stats.compressedSize) / stats.originalSize) * 100)
      : 0

  return (
    <div className="space-y-2.5">
      {/* Direct device gallery input (no capture attribute -> opens native gallery picker) */}
      <input
        ref={galleryInputRef}
        type="file"
        accept="image/*"
        className="sr-only"
        tabIndex={-1}
        aria-label="Choose profile photo from device gallery"
        onChange={handleFileInputChange}
        disabled={disabled}
      />
      {/* Front camera shortcut for mobile selfies */}
      <input
        ref={cameraInputRef}
        type="file"
        accept="image/*"
        capture="user"
        className="sr-only"
        tabIndex={-1}
        aria-label="Take profile selfie with camera"
        onChange={handleFileInputChange}
        disabled={disabled}
      />

      <div
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        className={`rounded-2xl border-2 border-dashed p-5 sm:p-6 transition ${
          isDragging
            ? 'border-rose-600 bg-rose-100/60'
            : status === 'synced'
            ? 'border-emerald-300 bg-emerald-50/40'
            : status === 'error'
            ? 'border-amber-300 bg-amber-50/50'
            : 'border-rose-200 bg-rose-50/50'
        }`}
      >
        {!previewSrc ? (
          <div className="flex flex-col items-center text-center">
            <button
              type="button"
              disabled={disabled}
              onClick={() => galleryInputRef.current?.click()}
              className="w-24 h-24 sm:w-28 sm:h-28 rounded-full bg-rose-100 hover:bg-rose-200 active:scale-95 text-rose-700 flex flex-col items-center justify-center mb-3.5 transition shadow-inner cursor-pointer disabled:opacity-60"
            >
              <ImageIcon className="w-9 h-9" />
              <span className="text-[10px] font-bold mt-1">Gallery</span>
            </button>

            <p className="text-sm font-bold text-gray-900">
              Add Profile Photo <span className="text-rose-700">*</span>
            </p>
            <p className="text-xs text-gray-500 mt-1 max-w-xs leading-relaxed">
              Opens your phone gallery directly. Photos are auto-compressed and synced to your Supabase profile.
            </p>

            <div className="mt-4 flex flex-col sm:flex-row gap-2.5 w-full max-w-sm">
              <button
                type="button"
                disabled={disabled}
                onClick={() => galleryInputRef.current?.click()}
                className="flex-1 min-h-[48px] bg-rose-700 hover:bg-rose-800 active:bg-rose-900 text-white text-sm font-bold px-4 py-3 rounded-xl shadow-md transition flex items-center justify-center gap-2 disabled:opacity-60"
              >
                <ImageIcon className="w-4 h-4 shrink-0" />
                <span>Choose from Gallery</span>
              </button>
              <button
                type="button"
                disabled={disabled}
                onClick={() => cameraInputRef.current?.click()}
                className="sm:w-auto min-h-[48px] bg-gray-900 hover:bg-black active:scale-[0.99] text-white text-sm font-semibold px-4 py-3 rounded-xl shadow-sm transition flex items-center justify-center gap-2 disabled:opacity-60"
              >
                <Camera className="w-4 h-4 text-amber-300 shrink-0" />
                <span>Take Selfie</span>
              </button>
            </div>
          </div>
        ) : (
          <div className="flex flex-col sm:flex-row items-center gap-4 sm:gap-5">
            <div className="relative shrink-0">
              <img
                src={previewSrc}
                alt="Profile preview"
                className={`w-28 h-28 sm:w-32 sm:h-32 rounded-full object-cover shadow-md border-4 transition ${
                  status === 'synced'
                    ? 'border-emerald-500'
                    : status === 'error'
                    ? 'border-amber-500'
                    : 'border-rose-600'
                } ${isBusy ? 'opacity-70' : 'opacity-100'}`}
              />

              {isBusy && (
                <div className="absolute inset-0 rounded-full bg-black/35 flex items-center justify-center">
                  <Loader2 className="w-7 h-7 text-white animate-spin" />
                </div>
              )}

              {!isBusy && status === 'synced' && (
                <span
                  title="Synced to Supabase"
                  className="absolute bottom-1 right-1 w-8 h-8 rounded-full bg-emerald-600 text-white border-2 border-white shadow-md flex items-center justify-center"
                >
                  <CheckCircle2 className="w-4 h-4" />
                </span>
              )}

              {!isBusy && status === 'error' && (
                <span
                  title="Upload needs retry"
                  className="absolute bottom-1 right-1 w-8 h-8 rounded-full bg-amber-500 text-white border-2 border-white shadow-md flex items-center justify-center"
                >
                  <AlertCircle className="w-4 h-4" />
                </span>
              )}
            </div>

            <div className="flex-1 w-full text-center sm:text-left space-y-2.5 min-w-0">
              <div>
                <p className="text-sm font-bold text-gray-900">
                  {status === 'compressing'
                    ? 'Compressing photo for mobile...'
                    : status === 'uploading'
                    ? 'Uploading to Supabase Storage...'
                    : status === 'synced'
                    ? 'Photo Ready & Synced'
                    : status === 'error'
                    ? 'Compressed Locally · Sync Pending'
                    : 'Profile Photo Selected'}
                </p>

                {stats?.originalSize && stats?.compressedSize ? (
                  <p className="text-xs text-gray-600 mt-0.5 tabular-nums">
                    Auto-compressed {formatFileSize(stats.originalSize)} →{' '}
                    <span className="font-bold text-gray-900">
                      {formatFileSize(stats.compressedSize)}
                    </span>
                    {savingsPercent > 0 ? ` (${savingsPercent}% smaller)` : ''}
                  </p>
                ) : status === 'synced' ? (
                  <p className="text-xs text-emerald-700 mt-0.5 font-medium">
                    Public photo URL ready to sync with your profile.
                  </p>
                ) : (
                  <p className="text-xs text-gray-500 mt-0.5">
                    Square portrait optimized up to {MAX_PROFILE_IMAGE_SIZE}×{MAX_PROFILE_IMAGE_SIZE} px.
                  </p>
                )}

                {isBusy && (
                  <div className="mt-2 h-1.5 w-full rounded-full bg-rose-100 overflow-hidden">
                    <div
                      className={`h-full rounded-full bg-rose-600 transition-all duration-500 ${
                        status === 'compressing' ? 'w-2/5 animate-pulse' : 'w-4/5 animate-pulse'
                      }`}
                    />
                  </div>
                )}
              </div>

              <div className="flex flex-wrap justify-center sm:justify-start gap-2">
                <button
                  type="button"
                  disabled={disabled || isBusy}
                  onClick={() => galleryInputRef.current?.click()}
                  className="min-h-[42px] bg-rose-700 hover:bg-rose-800 text-white text-xs font-bold px-3.5 py-2 rounded-xl shadow-xs transition inline-flex items-center gap-1.5 disabled:opacity-60"
                >
                  <ImageIcon className="w-3.5 h-3.5 shrink-0" />
                  <span>Gallery</span>
                </button>

                <button
                  type="button"
                  disabled={disabled || isBusy}
                  onClick={handleOpenCropper}
                  className="min-h-[42px] bg-white hover:bg-gray-50 border border-gray-300 text-gray-800 text-xs font-semibold px-3.5 py-2 rounded-xl transition inline-flex items-center gap-1.5 disabled:opacity-60"
                >
                  <Crop className="w-3.5 h-3.5 shrink-0" />
                  <span>Crop / Rotate</span>
                </button>

                <button
                  type="button"
                  disabled={disabled || isBusy}
                  onClick={() => cameraInputRef.current?.click()}
                  className="min-h-[42px] bg-gray-900 hover:bg-black text-white text-xs font-semibold px-3.5 py-2 rounded-xl transition inline-flex items-center gap-1.5 disabled:opacity-60"
                >
                  <Camera className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                  <span>Camera</span>
                </button>

                {status === 'error' && pendingBlob && (
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={handleRetryUpload}
                    className="min-h-[42px] bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold px-3.5 py-2 rounded-xl transition inline-flex items-center gap-1.5 disabled:opacity-60"
                  >
                    <RefreshCw className="w-3.5 h-3.5 shrink-0" />
                    <span>Retry Sync</span>
                  </button>
                )}

                <button
                  type="button"
                  disabled={disabled || isBusy}
                  onClick={handleRemovePhoto}
                  aria-label="Remove profile photo"
                  className="min-h-[42px] bg-white hover:bg-red-50 border border-gray-200 hover:border-red-200 text-gray-500 hover:text-red-700 text-xs font-semibold px-3 py-2 rounded-xl transition inline-flex items-center gap-1 disabled:opacity-60"
                >
                  <Trash2 className="w-3.5 h-3.5 shrink-0" />
                  <span className="sr-only sm:not-sr-only">Remove</span>
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      {statusError && (
        <div className="bg-amber-50 border border-amber-200 text-amber-800 px-3 py-2.5 rounded-xl text-xs font-medium flex items-start gap-2">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
          <span>{statusError}</span>
        </div>
      )}

      <ImageCropperModal
        isOpen={cropperOpen}
        onClose={() => setCropperOpen(false)}
        onCropComplete={handleCropComplete}
        initialImageSrc={cropperSourceUrl}
      />
    </div>
  )
}
