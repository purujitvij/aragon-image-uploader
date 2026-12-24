import { randomUUIDv7 } from 'node:crypto'
import { Router, type RequestHandler } from 'express'
import { rateLimit } from 'express-rate-limit'
import multer from 'multer'
import { z } from 'zod'
import { db } from './db.ts'
import { HttpError } from './httpError.ts'
import { detectImageType, extensionFor, type ImageType } from './imageType.ts'
import { deleteObject, putObject, signedUrl } from './storage.ts'

const MIN_FILE_BYTES = 10 * 1024
const MAX_FILE_BYTES = 15 * 1024 * 1024
const STATUSES = ['pending', 'processing', 'accepted', 'rejected', 'failed'] as const

interface ImageRow {
  id: string
  original_name: string
  storage_key: string
  mime_type: ImageType
  size_bytes: number
  status: (typeof STATUSES)[number]
  rejection_reasons: string[]
  created_at: Date
}

const toJson = async (row: ImageRow) => ({
  id: row.id,
  originalName: row.original_name,
  mimeType: row.mime_type,
  sizeBytes: row.size_bytes,
  status: row.status,
  rejectionReasons: row.rejection_reasons,
  createdAt: row.created_at,
  url: await signedUrl(row.storage_key),
})

// ponytail: files are held in memory, so at most 15 MB per upload in flight.
// Move to presigned uploads straight to S3 when concurrent uploads outgrow the server's RAM.
const parseFile = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_FILE_BYTES, files: 1, fields: 0 },
  defParamCharset: 'utf8',
}).single('image')

const receiveFile: RequestHandler = (req, res, next) =>
  parseFile(req, res, (err: any) => {
    if (!err) return next()
    if (err.code === 'LIMIT_FILE_SIZE') return next(new HttpError(413, 'FILE_TOO_LARGE', 'The file is over 15 MB.'))
    next(new HttpError(400, 'INVALID_UPLOAD', 'Send one file, in a multipart field named "image".'))
  })

// ponytail: counts are per process. Use a shared store once there is more than one API instance.
const uploadLimit = rateLimit({
  windowMs: 60_000,
  limit: 100,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  handler: () => {
    throw new HttpError(429, 'RATE_LIMITED', 'Too many uploads. Try again in a minute.')
  },
})

async function findImage(id: unknown) {
  const row = z.uuid().safeParse(id).success && (await db<ImageRow>('app.images').where({ id: id as string }).first())
  if (!row) throw new HttpError(404, 'NOT_FOUND', 'Image not found.')
  return row
}

export const images = Router()

images.post('/', uploadLimit, receiveFile, async (req, res) => {
  if (!req.file) throw new HttpError(400, 'FILE_REQUIRED', 'Send one file, in a multipart field named "image".')
  const { buffer, originalname } = req.file

  const type = detectImageType(buffer)
  if (!type) throw new HttpError(415, 'UNSUPPORTED_TYPE', 'Only JPG, PNG and HEIC images are supported.')
  if (buffer.length < MIN_FILE_BYTES) throw new HttpError(422, 'FILE_TOO_SMALL', 'The file is under 10 KB.')

  const id = randomUUIDv7()
  const storage_key = `originals/${id}.${extensionFor(type)}` // never built from the client's file name

  // File first, row second: once the row exists a worker may claim it, so the file has to be there.
  await putObject(storage_key, buffer, type)
  try {
    const [row] = await db<ImageRow>('app.images')
      .insert({
        id,
        original_name: originalname.replace(/\p{Cc}/gu, '').slice(0, 255),
        storage_key,
        mime_type: type,
        size_bytes: buffer.length,
      })
      .returning('*')
    res.status(202).location(`/api/images/${id}`).json(await toJson(row!))
  } catch (err) {
    await deleteObject(storage_key).catch((cleanup) => console.error('orphaned file', storage_key, cleanup))
    throw err
  }
})

const listQuery = z.object({
  status: z.enum(STATUSES).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  cursor: z.uuid().optional(),
})

images.get('/', async (req, res) => {
  const query = listQuery.safeParse(req.query)
  if (!query.success) throw new HttpError(400, 'INVALID_QUERY', z.prettifyError(query.error))
  const { status, limit, cursor } = query.data

  // Keyset paging: page 1,000 costs the same as page 1, and new uploads don't shift the pages.
  const rows = await db<ImageRow>('app.images')
    .modify((q) => {
      if (status) q.where({ status })
      if (cursor) q.where('id', '<', cursor)
    })
    .orderBy('id', 'desc')
    .limit(limit + 1)
  const page = rows.slice(0, limit)
  res.json({
    data: await Promise.all(page.map(toJson)),
    nextCursor: rows.length > limit ? page.at(-1)!.id : null,
  })
})

images.get('/:id', async (req, res) => {
  res.json(await toJson(await findImage(req.params.id)))
})

// File first here too: if the second step fails the row is still there, so the delete can be retried.
images.delete('/:id', async (req, res) => {
  const { id, storage_key } = await findImage(req.params.id)
  await deleteObject(storage_key)
  await db('app.images').where({ id }).delete()
  res.status(204).end()
})
