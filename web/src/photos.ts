import type { ServerImage } from './api.ts'

export interface Photo {
  key: string // never changes, so a card keeps its place from selection to verdict
  id?: string // set once the server has the photo
  name: string
  mimeType?: string
  preview?: string
  phase: 'waiting' | 'uploading' | 'checking' | 'accepted' | 'rejected' | 'failed'
  progress: number // 0 to 1, while uploading
  reasons: string[]
  size?: string // "400 × 300", once measured
  problem?: string // what went wrong, when failed
  file?: File // kept until it's uploaded, so a failed upload can be retried
  fresh?: boolean // the verdict arrived while the page was open
}

export type Action =
  | { type: 'added'; photos: Photo[] }
  | { type: 'progress'; key: string; progress: number }
  | { type: 'uploaded'; key: string; image: ServerImage }
  | { type: 'refused'; key: string; reason: string }
  | { type: 'uploadFailed'; key: string; problem: string }
  | { type: 'retried'; key: string }
  | { type: 'loaded'; images: ServerImage[] }
  | { type: 'polled'; asked: string[]; images: ServerImage[] }
  | { type: 'removed'; key: string }

const MIN_BYTES = 10 * 1024
const MAX_BYTES = 15 * 1024 * 1024

// Instant feedback before anything is sent. The server checks the file's real contents again.
export function checkFile(file: { name: string; type: string; size: number }): string | null {
  const isImage = ['image/jpeg', 'image/png', 'image/heic'].includes(file.type) || /\.(jpe?g|png|heic)$/i.test(file.name)
  if (!isImage) return 'UNSUPPORTED_TYPE'
  if (file.size < MIN_BYTES) return 'FILE_TOO_SMALL'
  if (file.size > MAX_BYTES) return 'FILE_TOO_LARGE'
  return null
}

const PHASES = { pending: 'checking', processing: 'checking', accepted: 'accepted', rejected: 'rejected', failed: 'failed' } as const

function withServerImage(photo: Photo, image: ServerImage): Photo {
  const phase = PHASES[image.status]
  return {
    ...photo,
    id: image.id,
    mimeType: image.mimeType,
    // Links are signed anew in every answer, so keep the first one or the browser downloads the photo
    // again each time. A HEIC is the exception: its file changes to a JPEG that browsers can show.
    preview: photo.preview && photo.mimeType === image.mimeType ? photo.preview : image.url,
    phase,
    reasons: image.rejectionReasons,
    size: image.width ? `${image.width} × ${image.height}` : undefined,
    problem: phase === 'failed' ? 'We couldn’t check this photo. Remove it and add it again.' : undefined,
  }
}

const fromServer = (image: ServerImage) =>
  withServerImage({ key: image.id, name: image.originalName, phase: 'checking', progress: 1, reasons: [] }, image)

export function photosReducer(photos: Photo[], action: Action): Photo[] {
  const change = (key: string, changes: Partial<Photo>) =>
    photos.map((photo) => (photo.key === key ? { ...photo, ...changes } : photo))

  switch (action.type) {
    case 'added':
      return [...action.photos, ...photos]
    case 'progress':
      return change(action.key, { phase: 'uploading', progress: action.progress })
    case 'refused':
      return change(action.key, { phase: 'rejected', reasons: [action.reason], file: undefined, fresh: true })
    case 'uploadFailed':
      return change(action.key, { phase: 'failed', problem: action.problem })
    case 'retried':
      return change(action.key, { phase: 'waiting', progress: 0, problem: undefined })
    case 'uploaded':
      return photos
        .filter((photo) => photo.key === action.key || photo.id !== action.image.id)
        .map((photo) =>
          photo.key === action.key
            ? withServerImage({ ...photo, mimeType: action.image.mimeType, file: undefined }, action.image)
            : photo,
        )
    case 'loaded': {
      const known = new Set(photos.map((photo) => photo.id))
      return [...photos, ...action.images.filter((image) => !known.has(image.id)).map(fromServer)]
    }
    case 'polled': {
      const answers = new Map(action.images.map((image) => [image.id, image]))
      return photos.flatMap((photo) => {
        if (!photo.id || !action.asked.includes(photo.id)) return [photo]
        const image = answers.get(photo.id)
        if (!image) return [] // deleted elsewhere
        const updated = withServerImage(photo, image)
        return [{ ...updated, fresh: updated.phase !== 'checking' }]
      })
    }
    case 'removed':
      return photos.filter((photo) => photo.key !== action.key)
  }
}
