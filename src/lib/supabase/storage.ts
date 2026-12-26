import {
  hasDirectClientSupabase,
  hydrateSupabaseFromServerConfig,
  supabase,
  SUPABASE_PROFILES_BUCKET,
  SUPABASE_STORAGE_BUCKET,
} from './client'

export interface UploadedFileResult {
  url: string
  path: string
  fileName: string
  fileType: string
  fileSize: number
  storedInSupabase: boolean
  error?: string
}

export interface ChatFileAttachment {
  url: string
  name: string
  mime: string
  size: number
  caption?: string
  storedInSupabase?: boolean
}

const FILE_MESSAGE_PREFIX = '__MOPANI_FILE__:'

function randomSuffix(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID().slice(0, 8)
  }
  return Math.random().toString(36).slice(2, 10)
}

function sanitizeFileName(name: string): string {
  const cleaned = (name || 'file')
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .replace(/_+/g, '_')
  return cleaned.slice(0, 80) || 'file'
}

export function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onloadend = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result)
      } else {
        reject(new Error('Failed to read file'))
      }
    }
    reader.onerror = () => reject(new Error('Failed to convert file'))
    reader.readAsDataURL(blob)
  })
}

export function dataUrlToBlob(dataUrl: string): Blob {
  const parts = dataUrl.split(',')
  const mimeMatch = parts[0].match(/:(.*?);/)
  const mime = mimeMatch ? mimeMatch[1] : 'image/jpeg'
  const byteString = atob(parts[1] || '')
  const buffer = new Uint8Array(byteString.length)
  for (let i = 0; i < byteString.length; i++) {
    buffer[i] = byteString.charCodeAt(i)
  }
  return new Blob([buffer], { type: mime })
}

async function uploadProfilePhotoViaServer(
  fileOrDataUrl: Blob | string,
  profileId: string,
  originalName: string
): Promise<UploadedFileResult> {
  const dataUrl =
    typeof fileOrDataUrl === 'string' ? fileOrDataUrl : await blobToDataUrl(fileOrDataUrl)
  const res = await fetch('/api/profiles/photo', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ profileId, dataUrl }),
  })
  const json = (await res.json().catch(() => ({}))) as {
    ok?: boolean
    url?: string
    path?: string
    fileName?: string
    fileType?: string
    fileSize?: number
    error?: string
  }
  if (!res.ok || !json.ok || !json.url) {
    throw new Error(json.error || `Server photo upload failed (HTTP ${res.status})`)
  }
  return {
    url: json.url,
    path: json.path || '',
    fileName: json.fileName || originalName,
    fileType: json.fileType || 'image/jpeg',
    fileSize:
      typeof json.fileSize === 'number'
        ? json.fileSize
        : typeof fileOrDataUrl === 'string'
        ? dataUrl.length
        : fileOrDataUrl.size,
    storedInSupabase: true,
  }
}

export interface ChatUploadContext {
  senderId?: string
  receiverId?: string
  adminToken?: string
}

async function uploadChatFileViaServer(
  file: Blob,
  originalName: string,
  chatContext: ChatUploadContext
): Promise<UploadedFileResult> {
  const dataUrl = await blobToDataUrl(file)
  const res = await fetch('/api/chat/upload', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      sender_id: chatContext.senderId,
      receiver_id: chatContext.receiverId,
      file_name: originalName,
      mime_type: file.type || 'application/octet-stream',
      data_url: dataUrl,
      ...(chatContext.adminToken ? { admin_token: chatContext.adminToken } : {}),
    }),
  })
  const json = (await res.json().catch(() => ({}))) as {
    ok?: boolean
    url?: string
    path?: string
    fileName?: string
    fileType?: string
    fileSize?: number
    error?: string
  }
  if (!res.ok || !json.ok || !json.url) {
    throw new Error(json.error || `Server attachment upload failed (HTTP ${res.status})`)
  }
  return {
    url: json.url,
    path: json.path || '',
    fileName: json.fileName || originalName,
    fileType: json.fileType || file.type || 'application/octet-stream',
    fileSize: typeof json.fileSize === 'number' ? json.fileSize : file.size,
    storedInSupabase: true,
  }
}

async function uploadBlobToBucket(
  bucketName: string,
  storagePath: string,
  file: File | Blob,
  originalName: string,
  upsert = false,
  chatContext?: ChatUploadContext
): Promise<UploadedFileResult> {
  const contentType = file.type || 'application/octet-stream'
  const profileIdFromPath = storagePath.split('/')[0] || 'profile'

  await hydrateSupabaseFromServerConfig()

  if (!hasDirectClientSupabase() && bucketName === SUPABASE_PROFILES_BUCKET) {
    try {
      return await uploadProfilePhotoViaServer(file, profileIdFromPath, originalName)
    } catch (serverErr: unknown) {
      let fallbackUrl = ''
      if (file.size <= 2 * 1024 * 1024) {
        try {
          fallbackUrl = await blobToDataUrl(file)
        } catch {
          fallbackUrl = ''
        }
      }
      return {
        url: fallbackUrl,
        path: '',
        fileName: originalName,
        fileType: contentType,
        fileSize: file.size,
        storedInSupabase: false,
        error:
          serverErr instanceof Error
            ? serverErr.message
            : 'Could not upload profile photo to Supabase Storage',
      }
    }
  }

  if (!hasDirectClientSupabase() && bucketName === SUPABASE_STORAGE_BUCKET && chatContext?.senderId && chatContext?.receiverId) {
    try {
      return await uploadChatFileViaServer(file, originalName, chatContext)
    } catch (serverErr: unknown) {
      return {
        url: '',
        path: '',
        fileName: originalName,
        fileType: contentType,
        fileSize: file.size,
        storedInSupabase: false,
        error:
          serverErr instanceof Error
            ? serverErr.message
            : 'Could not upload file to Supabase Storage',
      }
    }
  }

  try {
    if (!hasDirectClientSupabase()) {
      throw new Error('Supabase browser storage client is not configured')
    }

    let { data, error } = await supabase.storage
      .from(bucketName)
      .upload(storagePath, file, {
        cacheControl: '3600',
        upsert,
        contentType,
      })

    if (error && /bucket not found/i.test(error.message || '')) {
      try {
        await fetch('/api/storage/ensure-bucket', { method: 'POST' })
        const retry = await supabase.storage
          .from(bucketName)
          .upload(storagePath, file, {
            cacheControl: '3600',
            upsert,
            contentType,
          })
        data = retry.data
        error = retry.error
      } catch {
        // fall through to error handler
      }
    }

    if (error || !data) {
      throw new Error(error?.message || 'Supabase Storage upload failed')
    }

    const { data: urlData } = supabase.storage
      .from(bucketName)
      .getPublicUrl(data.path)

    return {
      url: urlData.publicUrl,
      path: data.path,
      fileName: originalName,
      fileType: contentType,
      fileSize: file.size,
      storedInSupabase: true,
    }
  } catch (err: any) {
    if (bucketName === SUPABASE_PROFILES_BUCKET) {
      try {
        return await uploadProfilePhotoViaServer(file, profileIdFromPath, originalName)
      } catch {
        // fall back to local data URL below
      }
    } else if (bucketName === SUPABASE_STORAGE_BUCKET && chatContext?.senderId && chatContext?.receiverId) {
      try {
        return await uploadChatFileViaServer(file, originalName, chatContext)
      } catch (serverErr: unknown) {
        return {
          url: '',
          path: '',
          fileName: originalName,
          fileType: contentType,
          fileSize: file.size,
          storedInSupabase: false,
          error:
            serverErr instanceof Error
              ? serverErr.message
              : err?.message || 'Could not upload file to Supabase Storage',
        }
      }
    }

    let fallbackUrl = ''
    if (bucketName === SUPABASE_PROFILES_BUCKET && file.size <= 2 * 1024 * 1024) {
      try {
        fallbackUrl = await blobToDataUrl(file)
      } catch {
        fallbackUrl = ''
      }
    }

    return {
      url: fallbackUrl,
      path: '',
      fileName: originalName,
      fileType: contentType,
      fileSize: file.size,
      storedInSupabase: false,
      error: err?.message || 'Could not upload file to Supabase Storage',
    }
  }
}

export async function uploadProfilePhotoBlob(
  blob: Blob,
  profileId: string
): Promise<UploadedFileResult> {
  const safeId = sanitizeFileName(profileId || 'profile')
  const fileName = `${safeId}-${Date.now()}-${randomSuffix()}.jpg`
  const storagePath = `${safeId}/${fileName}`
  return uploadBlobToBucket(SUPABASE_PROFILES_BUCKET, storagePath, blob, fileName, true)
}

export async function uploadFileToSupabase(
  file: File | Blob,
  folder: 'profiles' | 'chat' | 'shared',
  customFileName?: string,
  subPath?: string,
  chatContext?: ChatUploadContext
): Promise<UploadedFileResult> {
  const originalName =
    customFileName ||
    (file instanceof File ? file.name : undefined) ||
    (file.type.startsWith('image/') ? 'photo.jpg' : 'attachment')
  const safeName = sanitizeFileName(originalName)
  const contentType = file.type || 'application/octet-stream'
  const fileToUpload =
    file.type === contentType ? file : new Blob([file], { type: contentType })

  if (folder === 'profiles') {
    const profileKey = sanitizeFileName(
      (subPath || originalName.replace(/\.[^/.]+$/, '') || 'profile')
    )
    const storagePath = `${profileKey}/${Date.now()}-${randomSuffix()}-${safeName}`
    return uploadBlobToBucket(SUPABASE_PROFILES_BUCKET, storagePath, fileToUpload, originalName, true)
  }

  const prefix = subPath ? `${folder}/${subPath}` : folder
  const storagePath = `${prefix}/${Date.now()}-${randomSuffix()}-${safeName}`
  return uploadBlobToBucket(
    SUPABASE_STORAGE_BUCKET,
    storagePath,
    fileToUpload,
    originalName,
    false,
    chatContext
  )
}

export async function uploadDataUrlToSupabase(
  dataUrl: string,
  folder: 'profiles' | 'chat' | 'shared',
  fileName = 'profile-photo.jpg'
): Promise<UploadedFileResult> {
  if (!dataUrl.startsWith('data:')) {
    return {
      url: dataUrl,
      path: '',
      fileName,
      fileType: 'image/jpeg',
      fileSize: 0,
      storedInSupabase: dataUrl.includes('/storage/v1/object/'),
    }
  }

  const blob = dataUrlToBlob(dataUrl)
  const result =
    folder === 'profiles'
      ? await uploadProfilePhotoBlob(blob, fileName.replace(/\.[^/.]+$/, ''))
      : await uploadFileToSupabase(blob, folder, fileName)
  if (!result.url) {
    return { ...result, url: dataUrl }
  }
  return result
}

export function isSupabasePublicStorageUrl(url: string): boolean {
  const trimmed = (url || '').trim()
  if (!trimmed || !/^https?:\/\//i.test(trimmed)) return false
  return trimmed.includes(`/storage/v1/object/public/${SUPABASE_PROFILES_BUCKET}/`)
}

export async function deleteStorageFileByUrl(publicUrl: string): Promise<void> {
  if (!publicUrl) return

  const candidateBuckets = Array.from(
    new Set([SUPABASE_PROFILES_BUCKET, SUPABASE_STORAGE_BUCKET])
  )

  for (const bucket of candidateBuckets) {
    const marker = `/storage/v1/object/public/${bucket}/`
    const idx = publicUrl.indexOf(marker)
    if (idx === -1) continue

    const storagePath = decodeURIComponent(publicUrl.slice(idx + marker.length).split('?')[0])
    if (!storagePath) return

    try {
      await supabase.storage.from(bucket).remove([storagePath])
    } catch {
      // best-effort cleanup
    }
    return
  }
}

export function encodeFileMessageContent(attachment: ChatFileAttachment): string {
  return `${FILE_MESSAGE_PREFIX}${JSON.stringify(attachment)}`
}

export function isSafeAttachmentUrl(url: string): boolean {
  const trimmed = (url || '').trim()
  if (!trimmed) return false
  if (/^https?:\/\//i.test(trimmed)) return true
  if (/^data:image\/(?:jpeg|jpg|png|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(trimmed)) {
    return true
  }
  return false
}

export function parseMessageContent(content: string): {
  isFile: boolean
  text: string
  attachment?: ChatFileAttachment
} {
  if (!content || !content.startsWith(FILE_MESSAGE_PREFIX)) {
    return { isFile: false, text: content || '' }
  }

  try {
    const parsed = JSON.parse(content.slice(FILE_MESSAGE_PREFIX.length)) as ChatFileAttachment
    if (parsed && parsed.url && isSafeAttachmentUrl(parsed.url)) {
      return {
        isFile: true,
        text: parsed.caption || '',
        attachment: parsed,
      }
    }
  } catch {
    // fall back to raw content
  }

  return { isFile: false, text: content }
}

export function getMessagePreviewText(content: string): string {
  const parsed = parseMessageContent(content)
  if (!parsed.isFile || !parsed.attachment) {
    return parsed.text
  }
  const isImage = parsed.attachment.mime?.startsWith('image/')
  const label = isImage ? `Photo: ${parsed.attachment.name}` : `File: ${parsed.attachment.name}`
  return parsed.attachment.caption ? `${label} — ${parsed.attachment.caption}` : label
}

export function formatFileSize(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}
