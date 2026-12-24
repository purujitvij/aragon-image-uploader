import { useEffect, useEffectEvent, useState } from 'react'

export function Dropzone({ onFiles }: { onFiles: (files: File[]) => void }) {
  const [over, setOver] = useState(false)
  const addFiles = useEffectEvent(onFiles)

  // The whole window takes drops. Otherwise a near miss makes the browser open the file and leave the page.
  useEffect(() => {
    const listeners = new AbortController()
    const on = (type: 'dragover' | 'dragleave' | 'drop', handle: (e: DragEvent) => void) =>
      window.addEventListener(type, handle, { signal: listeners.signal })
    on('dragover', (e) => {
      e.preventDefault()
      setOver(e.dataTransfer?.types.includes('Files') ?? false)
    })
    on('dragleave', (e) => {
      if (!e.relatedTarget) setOver(false) // the pointer left the window, not just an element
    })
    on('drop', (e) => {
      e.preventDefault()
      setOver(false)
      const files = [...(e.dataTransfer?.files ?? [])]
      if (files.length) addFiles(files)
    })
    return () => listeners.abort()
  }, [])

  return (
    <label className="dropzone" data-over={over}>
      <input
        type="file"
        multiple
        accept=".jpg,.jpeg,.png,.heic,image/jpeg,image/png,image/heic"
        onChange={(e) => {
          onFiles([...(e.target.files ?? [])])
          e.target.value = '' // so the same file can be picked again
        }}
      />
      <span className="button">Choose photos</span>
      <span>{over ? 'Let go to add them' : 'or drop them anywhere on this page'}</span>
    </label>
  )
}
