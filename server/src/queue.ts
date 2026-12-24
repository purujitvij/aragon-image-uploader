import { db, type ImageRow } from './db.ts'
import { inspect } from './inspect.ts'
import { deleteObject, getObject, putObject } from './storage.ts'

const MAX_ATTEMPTS = 3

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
const finish = (job: ImageRow, changes: object) =>
  db('app.images').where({ id: job.id, status: 'processing', attempts: job.attempts }).update(changes)

async function run(job: ImageRow) {
  const { width, height, reasons, jpeg } = await inspect(await getObject(job.storage_key), job.mime_type)
  const result = { width, height, rejection_reasons: reasons, status: reasons.length ? 'rejected' : 'accepted' }
  if (!jpeg) return void (await finish(job, result))

  const storage_key = `converted/${job.id}-${job.attempts}.jpg`
  await putObject(storage_key, jpeg, 'image/jpeg')
  const saved = await finish(job, { ...result, storage_key, mime_type: 'image/jpeg', size_bytes: jpeg.length })
  // Not saved means the image was deleted or taken over while we worked, so our copy is the one to drop.
  await deleteObject(saved ? job.storage_key : storage_key)
}
