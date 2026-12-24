import { useState } from 'react'
import type { Photo } from '../photos.ts'

/** The photo, or its file type when the browser can't show it (a HEIC before it's converted, or a PDF). */
export function Preview({ photo }: { photo: Photo }) {
  const [broken, setBroken] = useState<string>()
  if (!photo.preview || broken === photo.preview) {
    return <span className="no-preview">{photo.name.match(/\.(\w{1,5})$/)?.[1] ?? 'File'}</span>
  }
  return <img src={photo.preview} alt={photo.name} loading="lazy" onError={() => setBroken(photo.preview)} />
}
