import knex from 'knex'
import { config } from './config.ts'
import type { ImageType } from './imageType.ts'

export const db = knex({
  client: 'pg',
  // As an object, so that pg reads the string. Knex's own older parser ignores uselibpqcompat, and Supabase then refuses.
  connection: { connectionString: config.DATABASE_URL },
  pool: { min: 0, max: 10 },
})

export const STATUSES = ['pending', 'processing', 'accepted', 'rejected', 'failed'] as const

export interface ImageRow {
  id: string
  original_name: string
  storage_key: string
  mime_type: ImageType
  size_bytes: number
  width: number | null
  height: number | null
  status: (typeof STATUSES)[number]
  rejection_reasons: string[]
  fingerprint: string | null
  attempts: number
  run_after: Date
  created_at: Date
}
