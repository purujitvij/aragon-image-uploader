export interface ServerImage {
  id: string
  originalName: string
  mimeType: string
  width: number | null
  height: number | null
  status: 'pending' | 'processing' | 'accepted' | 'rejected' | 'failed'
  rejectionReasons: string[]
  url: string
}

export class ApiError extends Error {
  status: number
  code?: string
  constructor(status: number, body: { error?: { code: string; message: string } } | null) {
    super(status === 0 ? 'Can’t reach the server.' : status >= 500 ? 'The upload didn’t go through.' : (body?.error?.message ?? 'The upload was refused.'))
    this.status = status
    this.code = body?.error?.code
  }
}

async function request(path: string, init?: RequestInit) {
  const res = await fetch(`/api/images${path}`, init).catch(() => {
    throw new ApiError(0, null)
  })
  if (!res.ok) throw new ApiError(res.status, await res.json().catch(() => null))
  return res
}

export async function listImages(query: { cursor?: string; ids?: string[] } = {}) {
  const params = new URLSearchParams({ limit: '100' })
  if (query.cursor) params.set('cursor', query.cursor)
  if (query.ids) params.set('ids', query.ids.join())
  return (await request(`?${params}`)).json() as Promise<{ data: ServerImage[]; nextCursor: string | null }>
}

export const deleteImage = (id: string) => request(`/${id}`, { method: 'DELETE' })

// XMLHttpRequest, because fetch can't report how much of an upload has been sent.
export function uploadImage(file: File, onProgress: (progress: number) => void) {
  return new Promise<ServerImage>((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('POST', '/api/images')
    xhr.responseType = 'json'
    xhr.upload.onprogress = (e) => onProgress(e.loaded / e.total)
    xhr.onload = () => (xhr.status === 202 ? resolve(xhr.response) : reject(new ApiError(xhr.status, xhr.response)))
    xhr.onerror = () => reject(new ApiError(0, null))
    const form = new FormData()
    form.append('image', file)
    xhr.send(form)
  })
}
