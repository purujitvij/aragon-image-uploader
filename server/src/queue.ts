import type { Knex } from 'knex'
import { db, type ImageRow } from './db.ts'
import { inspect } from './inspect.ts'
import { deleteObject, getObject, putObject } from './storage.ts'

const MAX_ATTEMPTS = 3
const MAX_DIFFERENT_BITS = 8 // of 64. Up to this many, two fingerprints count as the same picture
const ACCEPT_LOCK = 1 // any number, as long as nothing else in this database uses it

/** Processes the image that has waited longest. Returns false when there is nothing to do. */
export async function processNext(): Promise<boolean> {
  const job = await claim()
  if (!job) return false
  try {
    // Only possible when earlier attempts died without reporting back, so don't open the file again.
    if (job.attempts > MAX_ATTEMPTS) throw new Error('every attempt killed its worker')
    await run(job)
  } catch (err) {
    console.error(`image ${job.id}, attempt ${job.attempts}:`, err)
    await finish(
      job,
      job.attempts < MAX_ATTEMPTS
        ? { status: 'pending', run_after: db.raw(`now() + ? * interval '5 seconds'`, [job.attempts]) }
        : { status: 'failed' },
    )
  }
  return true
}

// SKIP LOCKED lets workers claim side by side without waiting for, or taking, each other's image.
// Images still "processing" after two minutes belong to a worker that died, so they are claimable too.
async function claim(): Promise<ImageRow | undefined> {
  const { rows } = await db.raw(`
    update app.images
    set status = 'processing', attempts = attempts + 1, run_after = now() + interval '2 minutes'
    where id = (
      select id from app.images
      where status in ('pending', 'processing') and run_after <= now()
      order by run_after
      limit 1
      for update skip locked
    )
    returning *
  `)
  return rows[0]
}

// Matching on "attempts" means a worker that was presumed dead can't overwrite the result of its replacement.
const finish = (job: ImageRow, changes: object, connection: Knex = db) =>
  connection('app.images').where({ id: job.id, status: 'processing', attempts: job.attempts }).update(changes)

const rejected = (reasons: string[]) => ({ status: 'rejected', rejection_reasons: reasons })

// Accepting happens one at a time. Otherwise two similar photos processed at the same moment would
// each find no match, and both get in. The lock is released when the transaction ends.
// ponytail: compares with every accepted image, about 0.15 s per million. Past that, use pgvector's Hamming index.
const acceptUnlessSimilar = (job: ImageRow, changes: object, fingerprint: string) =>
  db.transaction(async (trx) => {
    await trx.raw('select pg_advisory_xact_lock(?)', [ACCEPT_LOCK])
    const similar = await trx('app.images')
      .where({ status: 'accepted' })
      .whereRaw('bit_count(fingerprint # ?::bit(64)) <= ?', [fingerprint, MAX_DIFFERENT_BITS])
      .first('id')
    const verdict = similar ? rejected(['TOO_SIMILAR']) : { status: 'accepted', fingerprint }
    return finish(job, { ...changes, ...verdict }, trx)
  })

async function run(job: ImageRow) {
  const { width, height, reasons, fingerprint, jpeg } = await inspect(await getObject(job.storage_key), job.mime_type)
  const save = (changes: object) =>
    fingerprint ? acceptUnlessSimilar(job, changes, fingerprint) : finish(job, { ...changes, ...rejected(reasons) })
  if (!jpeg) return void (await save({ width, height }))

  const storage_key = `converted/${job.id}-${job.attempts}.jpg`
  await putObject(storage_key, jpeg, 'image/jpeg')
  const saved = await save({ width, height, storage_key, mime_type: 'image/jpeg', size_bytes: jpeg.length })
  // Not saved means the image was deleted or taken over while we worked, so our copy is the one to drop.
  await deleteObject(saved ? job.storage_key : storage_key)
}
