import { useEffect, useEffectEvent, useReducer, useRef, useState } from 'react'
import { ApiError, deleteImage, listImages, uploadImage } from './api.ts'
import { checkFile, photosReducer, type Photo } from './photos.ts'

const PARALLEL_UPLOADS = 3
const POLL_MS = 1000

export function usePhotos() {
  const [photos, dispatch] = useReducer(photosReducer, [])
  const [nextCursor, setNextCursor] = useState<string | null>(null)
  const [problem, setProblem] = useState<{ text: string; again?: () => void } | null>(null)

  async function load(cursor?: string) {
    try {
      const page = await listImages({ cursor })
      dispatch({ type: 'loaded', images: page.data })
      setNextCursor(page.nextCursor)
      setProblem(null)
    } catch {
      setProblem({ text: 'Your earlier photos didn’t load.', again: () => load(cursor) })
    }
  }
  useEffect(() => void load(), [])

  // Uploads run a few at a time, from a queue outside React's state so that re-renders can't start one twice.
  const queue = useRef<Photo[]>([])
  const running = useRef(0)

  function startUploads() {
    while (running.current < PARALLEL_UPLOADS && queue.current.length) {
      running.current++
      void upload(queue.current.shift()!).finally(() => {
        running.current--
        startUploads()
      })
    }
  }

  async function upload({ key, file }: Photo) {
    dispatch({ type: 'progress', key, progress: 0 })
    try {
      const image = await uploadImage(file!, (progress) => dispatch({ type: 'progress', key, progress }))
      dispatch({ type: 'uploaded', key, image })
    } catch (err) {
      const { status, code, message } = err as ApiError
      const refused = [413, 415, 422].includes(status) && code // the file itself is the problem, so retrying won't help
      dispatch(refused ? { type: 'refused', key, reason: refused } : { type: 'uploadFailed', key, problem: message })
    }
  }

  function add(files: File[]) {
    const added = files.map((file): Photo => {
      const reason = checkFile(file)
      const photo = { key: crypto.randomUUID(), name: file.name, preview: URL.createObjectURL(file), progress: 0 }
      return reason
        ? { ...photo, phase: 'rejected', reasons: [reason], fresh: true }
        : { ...photo, phase: 'waiting', reasons: [], file }
    })
    dispatch({ type: 'added', photos: added })
    queue.current.push(...added.filter((photo) => photo.file))
    startUploads()
  }

  function retry(photo: Photo) {
    dispatch({ type: 'retried', key: photo.key })
    queue.current.push(photo)
    startUploads()
  }

  async function remove(photo: Photo) {
    try {
      if (photo.id) await deleteImage(photo.id)
    } catch (err) {
      if ((err as ApiError).status !== 404) {
        return setProblem({ text: `${photo.name} wasn’t removed.`, again: () => remove(photo) })
      }
    }
    if (photo.preview?.startsWith('blob:')) URL.revokeObjectURL(photo.preview)
    dispatch({ type: 'removed', key: photo.key })
    setProblem(null)
  }

  // One steady poll while anything is being checked. Each tick reads the current list, so adding more
  // photos in the meantime doesn't hold up the verdicts on earlier ones.
  const poll = useEffectEvent(async () => {
    const asked = photos.flatMap((photo) => (photo.phase === 'checking' ? [photo.id!] : [])).slice(-100) // oldest first
    try {
      const { data } = await listImages({ ids: asked })
      dispatch({ type: 'polled', asked, images: data })
      setProblem((current) => (current?.again ? current : null))
    } catch {
      setProblem({ text: 'Can’t reach the server. Still trying.' })
    }
  })
  const checking = photos.some((photo) => photo.phase === 'checking')
  useEffect(() => {
    if (!checking) return
    let stopped = false
    let timer = setTimeout(tick, POLL_MS)
    async function tick() {
      await poll()
      if (!stopped) timer = setTimeout(tick, POLL_MS)
    }
    return () => {
      stopped = true
      clearTimeout(timer)
    }
  }, [checking])

  return { photos, problem, add, retry, remove, loadOlder: nextCursor ? () => load(nextCursor) : undefined }
}
