import type { Area } from 'react-easy-crop'

export const MAX_PROFILE_IMAGE_SIZE = 500
export const TARGET_PROFILE_IMAGE_BYTES = 220 * 1024
export const MAX_GALLERY_FILE_BYTES = 25 * 1024 * 1024

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image()
    image.addEventListener('load', () => resolve(image))
    image.addEventListener('error', () => reject(new Error('Failed to load selected image')))
    if (/^https?:\/\//i.test(src)) {
      image.crossOrigin = 'anonymous'
    }
    image.src = src
  })
}

function getRadianAngle(degreeValue: number): number {
  return (degreeValue * Math.PI) / 180
}

function getRotatedSize(width: number, height: number, rotation: number) {
  const rotRad = getRadianAngle(rotation)
  return {
    width: Math.abs(Math.cos(rotRad) * width) + Math.abs(Math.sin(rotRad) * height),
    height: Math.abs(Math.sin(rotRad) * width) + Math.abs(Math.cos(rotRad) * height),
  }
}

function canvasToJpegBlob(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (result) => {
        if (result) {
          resolve(result)
        } else {
          reject(new Error('Could not generate compressed image blob'))
        }
      },
      'image/jpeg',
      quality
    )
  })
}

function blobToDataUrlLocal(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onloadend = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result)
      } else {
        reject(new Error('Could not encode compressed image'))
      }
    }
    reader.onerror = () => reject(new Error('Could not read compressed image'))
    reader.readAsDataURL(blob)
  })
}

async function encodeCanvasCompressed(
  canvas: HTMLCanvasElement,
  targetBytes = TARGET_PROFILE_IMAGE_BYTES
): Promise<{ blob: Blob; dataUrl: string; quality: number }> {
  const qualitySteps = [0.86, 0.78, 0.7, 0.62, 0.54]
  let bestBlob = await canvasToJpegBlob(canvas, qualitySteps[0])
  let usedQuality = qualitySteps[0]

  for (let i = 1; i < qualitySteps.length && bestBlob.size > targetBytes; i++) {
    const nextQuality = qualitySteps[i]
    const nextBlob = await canvasToJpegBlob(canvas, nextQuality)
    bestBlob = nextBlob
    usedQuality = nextQuality
  }

  const dataUrl = await blobToDataUrlLocal(bestBlob)
  return { blob: bestBlob, dataUrl, quality: usedQuality }
}

export interface CroppedImageResult {
  blob: Blob
  dataUrl: string
  width: number
  height: number
  compressedSize: number
  quality: number
}

export interface CompressedImageResult extends CroppedImageResult {
  originalSize: number
  originalWidth: number
  originalHeight: number
  mimeType: string
}

export async function getCroppedResizedImage(
  imageSrc: string,
  pixelCrop: Area,
  rotation = 0,
  maxSize = MAX_PROFILE_IMAGE_SIZE
): Promise<CroppedImageResult> {
  const image = await loadImage(imageSrc)

  const rotCanvas = document.createElement('canvas')
  const rotCtx = rotCanvas.getContext('2d')
  if (!rotCtx) {
    throw new Error('Canvas 2D context is unavailable')
  }

  const rotRad = getRadianAngle(rotation)
  const { width: bBoxWidth, height: bBoxHeight } = getRotatedSize(
    image.naturalWidth || image.width,
    image.naturalHeight || image.height,
    rotation
  )

  rotCanvas.width = Math.max(1, Math.round(bBoxWidth))
  rotCanvas.height = Math.max(1, Math.round(bBoxHeight))

  rotCtx.translate(rotCanvas.width / 2, rotCanvas.height / 2)
  rotCtx.rotate(rotRad)
  rotCtx.translate(
    -(image.naturalWidth || image.width) / 2,
    -(image.naturalHeight || image.height) / 2
  )
  rotCtx.drawImage(image, 0, 0)

  const cropWidth = Math.max(1, Math.round(pixelCrop.width))
  const cropHeight = Math.max(1, Math.round(pixelCrop.height))
  const cropSide = Math.max(cropWidth, cropHeight)
  const targetSide = Math.min(maxSize, cropSide)

  const outCanvas = document.createElement('canvas')
  outCanvas.width = targetSide
  outCanvas.height = targetSide

  const outCtx = outCanvas.getContext('2d')
  if (!outCtx) {
    throw new Error('Output canvas 2D context is unavailable')
  }

  outCtx.fillStyle = '#ffffff'
  outCtx.fillRect(0, 0, targetSide, targetSide)
  outCtx.imageSmoothingEnabled = true
  outCtx.imageSmoothingQuality = 'high'

  outCtx.drawImage(
    rotCanvas,
    Math.max(0, Math.round(pixelCrop.x)),
    Math.max(0, Math.round(pixelCrop.y)),
    cropWidth,
    cropHeight,
    0,
    0,
    targetSide,
    targetSide
  )

  const { blob, dataUrl, quality } = await encodeCanvasCompressed(outCanvas)

  // Release canvas memory eagerly on mobile devices
  rotCanvas.width = 0
  rotCanvas.height = 0
  outCanvas.width = 0
  outCanvas.height = 0

  return {
    blob,
    dataUrl,
    width: targetSide,
    height: targetSide,
    compressedSize: blob.size,
    quality,
  }
}

export function isSupportedImageFile(file: File): boolean {
  if (file.type && file.type.startsWith('image/')) return true
  // Some mobile galleries omit MIME type on picker return; fall back to file extension
  return /\.(jpe?g|png|webp|gif|heic|heif|avif|bmp)$/i.test(file.name || '')
}

/**
 * Decodes a device gallery image (respecting EXIF orientation where supported),
 * center-square-crops with a slight upper-center bias for portraits, scales down
 * to maxSize x maxSize, and adaptively compresses to JPEG for fast mobile upload.
 */
export async function compressProfileImageFile(
  file: File | Blob,
  options?: { maxSize?: number; targetBytes?: number }
): Promise<CompressedImageResult> {
  const maxSize = options?.maxSize ?? MAX_PROFILE_IMAGE_SIZE
  const targetBytes = options?.targetBytes ?? TARGET_PROFILE_IMAGE_BYTES
  const originalSize = file.size

  let source: CanvasImageSource | null = null
  let sourceWidth = 0
  let sourceHeight = 0
  let bitmapToClose: ImageBitmap | null = null
  let objectUrlToRevoke: string | null = null

  try {
    if (typeof createImageBitmap === 'function') {
      try {
        bitmapToClose = await createImageBitmap(file, {
          imageOrientation: 'from-image',
        })
        source = bitmapToClose
        sourceWidth = bitmapToClose.width
        sourceHeight = bitmapToClose.height
      } catch {
        // Fallback to standard HTMLImageElement decoding below
      }
    }

    if (!source) {
      objectUrlToRevoke = URL.createObjectURL(file)
      const img = await loadImage(objectUrlToRevoke)
      source = img
      sourceWidth = img.naturalWidth || img.width
      sourceHeight = img.naturalHeight || img.height
    }

    if (!sourceWidth || !sourceHeight) {
      throw new Error('Could not read image dimensions. Please try a JPG, PNG, or WebP photo.')
    }

    const squareSide = Math.min(sourceWidth, sourceHeight)
    const sx = Math.max(0, Math.round((sourceWidth - squareSide) / 2))
    // Bias portrait crop slightly upward (35% from top excess) to avoid cutting off faces
    const sy =
      sourceHeight > sourceWidth
        ? Math.max(0, Math.round((sourceHeight - squareSide) * 0.35))
        : 0

    const targetSide = Math.min(maxSize, squareSide)
    const outCanvas = document.createElement('canvas')
    outCanvas.width = targetSide
    outCanvas.height = targetSide

    const outCtx = outCanvas.getContext('2d')
    if (!outCtx) {
      throw new Error('Canvas 2D context is unavailable')
    }

    outCtx.fillStyle = '#ffffff'
    outCtx.fillRect(0, 0, targetSide, targetSide)
    outCtx.imageSmoothingEnabled = true
    outCtx.imageSmoothingQuality = 'high'
    outCtx.drawImage(source, sx, sy, squareSide, squareSide, 0, 0, targetSide, targetSide)

    const { blob, dataUrl, quality } = await encodeCanvasCompressed(outCanvas, targetBytes)

    outCanvas.width = 0
    outCanvas.height = 0

    return {
      blob,
      dataUrl,
      width: targetSide,
      height: targetSide,
      originalSize,
      compressedSize: blob.size,
      originalWidth: sourceWidth,
      originalHeight: sourceHeight,
      mimeType: 'image/jpeg',
      quality,
    }
  } catch (err: unknown) {
    if (err instanceof Error) {
      if (/heic|heif/i.test(file.type || (file instanceof File ? file.name : ''))) {
        throw new Error(
          'HEIC photos could not be decoded on this browser. Please select a JPG, PNG, or WebP image.'
        )
      }
      throw err
    }
    throw new Error('Unable to compress the selected photo.')
  } finally {
    if (bitmapToClose && typeof bitmapToClose.close === 'function') {
      bitmapToClose.close()
    }
    if (objectUrlToRevoke) {
      URL.revokeObjectURL(objectUrlToRevoke)
    }
  }
}
