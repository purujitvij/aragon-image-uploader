import assert from 'node:assert/strict'
import { randomBytes, randomUUIDv7 } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { after, afterEach, before, beforeEach, test } from 'node:test'
import sharp from 'sharp'
import { db } from '../src/db.ts'
import { processNext } from '../src/queue.ts'
import { fakeS3, hooks, objects, outage } from './fakeS3.ts'
import { scene } from './scene.ts'

// Big enough to be stored as a grid of tiles, like a phone photo. Small HEICs fail differently when damaged.
const heic = await readFile(new URL('./fixtures/photo.heic', import.meta.url))

const photo = (width: number, height: number) =>
  sharp(randomBytes(width * height * 3), { raw: { width, height, channels: 3 } })

before(() => new Promise<void>((done) => fakeS3.listen(4569, '127.0.0.1', done)))
beforeEach(async () => {
  objects.clear()
  await db.raw('truncate app.images')
})
afterEach(() => {
  outage.active = false
  delete hooks.beforePut
})
after(async () => {
  fakeS3.close()
  await db.destroy()
})

async function queue(body: Buffer, mime_type = 'image/jpeg', extra = {}) {
  const id = randomUUIDv7()
  const storage_key = `originals/${id}`
  objects.set(`/images/${storage_key}`, { body, type: mime_type })
  await db('app.images').insert({ id, original_name: 'x', storage_key, mime_type, size_bytes: body.length, ...extra })
  return id
}
const get = (id: string) => db('app.images').where({ id }).first()
const secondsFromNow = (s: number) => new Date(Date.now() + s * 1000)

test('a good photo is accepted and its size recorded', async () => {
  const id = await queue(await photo(800, 600).jpeg().toBuffer())
  assert.equal(await processNext(), true)
  const row = await get(id)
  assert.equal(row.status, 'accepted')
  assert.deepEqual([row.width, row.height], [800, 600])
})

test('an empty queue reports there was nothing to do', async () => {
  assert.equal(await processNext(), false)
})

test('the short side must be at least 512 px', async () => {
  const small = await queue(await photo(2000, 511).jpeg().toBuffer())
  const enough = await queue(await photo(512, 512).png().toBuffer(), 'image/png')
  await processNext()
  await processNext()
  assert.equal((await get(small)).status, 'rejected')
  assert.deepEqual((await get(small)).rejection_reasons, ['RESOLUTION_TOO_LOW'])
  assert.equal((await get(enough)).status, 'accepted')
})

test('a sideways phone photo is measured the right way up', async () => {
  const id = await queue(await photo(800, 600).jpeg().withMetadata({ orientation: 6 }).toBuffer())
  await processNext()
  const row = await get(id)
  assert.deepEqual([row.width, row.height], [600, 800])
})

test('HEIC becomes a JPEG and the original is removed', async () => {
  const id = await queue(heic, 'image/heic')
  await processNext()
  const row = await get(id)
  assert.equal(row.status, 'accepted')
  assert.equal(row.mime_type, 'image/jpeg')
  assert.deepEqual([...objects.keys()], [`/images/${row.storage_key}`])

  const stored = objects.get(`/images/${row.storage_key}`)!
  assert.equal(stored.type, 'image/jpeg')
  assert.equal(row.size_bytes, stored.body.length)
  const { format, width, height } = await sharp(stored.body).metadata()
  assert.deepEqual([format, width, height], ['jpeg', 1600, 1200])
  // The white circle survived, so these are the real pixels and not a blank canvas.
  const [r, g, b] = await sharp(stored.body).extract({ left: 500, top: 600, width: 1, height: 1 }).raw().toBuffer()
  assert.ok(r! > 240 && g! > 240 && b! > 240, `${r},${g},${b}`)
})

test('damaged files are rejected, not retried', async () => {
  const whole = await photo(800, 600).jpeg().toBuffer()
  const cutOff = await queue(whole.subarray(0, whole.length / 2))
  const heicHeaderOnly = await queue(Buffer.concat([heic.subarray(0, 40), Buffer.alloc(20_000)]), 'image/heic')
  await processNext()
  await processNext()
  for (const id of [cutOff, heicHeaderOnly]) {
    assert.equal((await get(id)).status, 'rejected')
    assert.deepEqual((await get(id)).rejection_reasons, ['UNREADABLE'])
  }
})

test('a HEIC that was cut short is rejected, wherever the cut is', async () => {
  for (const kept of [0.1, 0.25, 0.5, 0.9, 0.999]) {
    const id = await queue(heic.subarray(0, Math.floor(heic.length * kept)), 'image/heic')
    await processNext()
    assert.deepEqual((await get(id)).rejection_reasons, ['UNREADABLE'], `${kept * 100}% of the file`)
  }
})

test('extra bytes after a complete HEIC, which some phones add, are fine', async () => {
  const id = await queue(Buffer.concat([heic, Buffer.from('SEFH trailing vendor data')]), 'image/heic')
  await processNext()
  assert.equal((await get(id)).status, 'accepted')
})

test('an image with an enormous pixel count is refused before it is decoded', async () => {
  const bomb = await sharp({ create: { width: 10_000, height: 6_000, channels: 3, background: 'red' } }).png().toBuffer()
  const id = await queue(bomb, 'image/png')
  await processNext()
  assert.deepEqual((await get(id)).rejection_reasons, ['RESOLUTION_TOO_HIGH'])
})

test('a storage outage is retried after a delay, and fails for good on the third attempt', async (t) => {
  t.mock.method(console, 'error', () => {})
  const id = await queue(await photo(600, 600).jpeg().toBuffer())
  outage.active = true

  await processNext()
  assert.equal((await get(id)).status, 'pending')
  assert.equal(await processNext(), false, 'it should wait before retrying')

  for (let attempt = 2; attempt <= 3; attempt++) {
    await db('app.images').where({ id }).update({ run_after: secondsFromNow(-1) })
    await processNext()
  }
  assert.equal((await get(id)).status, 'failed')
  assert.equal((await get(id)).attempts, 3)
})

test('an image whose worker died is picked up again, but not while that worker may still be busy', async () => {
  const body = await photo(600, 600).jpeg().toBuffer()
  await queue(body, 'image/jpeg', { status: 'processing', attempts: 1, run_after: secondsFromNow(60) })
  const abandoned = await queue(body, 'image/jpeg', { status: 'processing', attempts: 1, run_after: secondsFromNow(-1) })
  assert.equal(await processNext(), true)
  assert.equal((await get(abandoned)).status, 'accepted')
  assert.equal(await processNext(), false)
})

test('an image that keeps killing its worker is given up on without being opened again', async (t) => {
  t.mock.method(console, 'error', () => {})
  const id = await queue(await photo(600, 600).jpeg().toBuffer(), 'image/jpeg', {
    status: 'processing',
    attempts: 3,
    run_after: secondsFromNow(-1),
  })
  await processNext()
  assert.equal((await get(id)).status, 'failed')
})

test('workers running side by side never take the same image', async () => {
  const body = await photo(600, 600).jpeg().toBuffer()
  const ids = [await queue(body), await queue(body), await queue(body)]
  assert.deepEqual(await Promise.all([processNext(), processNext(), processNext(), processNext()]).then((r) => r.sort()), [false, true, true, true])
  for (const id of ids) assert.equal((await get(id)).attempts, 1)
})

test('the image that has waited longest goes first', async () => {
  const body = await photo(600, 600).jpeg().toBuffer()
  const newer = await queue(body, 'image/jpeg', { run_after: secondsFromNow(-10) })
  const older = await queue(body, 'image/jpeg', { run_after: secondsFromNow(-20) })
  await processNext()
  assert.equal((await get(older)).status, 'accepted')
  assert.equal((await get(newer)).status, 'pending')
})

test('a worker that lost its claim cannot overwrite the newer result', async () => {
  const id = await queue(heic, 'image/heic')
  // While this worker is converting, another one takes over and rejects the image.
  hooks.beforePut = () =>
    db('app.images').where({ id }).update({ attempts: 2, status: 'rejected', rejection_reasons: ['UNREADABLE'] })
  await processNext()
  assert.equal((await get(id)).status, 'rejected')
  assert.deepEqual([...objects.keys()], [`/images/originals/${id}`])
})

const picture = (seed: number) => scene(1200, 900, seed).flatten({ background: '#888' }).png().toBuffer()
const outcome = async (id: string) => {
  const { status, rejection_reasons } = await get(id)
  return [status, ...rejection_reasons].join(' ')
}

test('edited copies of an accepted photo are rejected as too similar', async () => {
  const original = await picture(1)
  const first = await queue(original, 'image/png')
  await processNext()
  assert.equal(await outcome(first), 'accepted')

  const copies = {
    'the same file': sharp(original),
    'smaller and recompressed': sharp(original).resize(800).jpeg({ quality: 50 }),
    'brightened': sharp(original).linear(1.2, 10),
    'black and white': sharp(original).greyscale(),
    'trimmed slightly': sharp(original).extract({ left: 20, top: 15, width: 1160, height: 870 }),
  }
  for (const [name, copy] of Object.entries(copies)) {
    const id = await queue(await copy.toBuffer())
    await processNext()
    assert.equal(await outcome(id), 'rejected TOO_SIMILAR', name)
  }
})

test('different photos do not count as similar', async () => {
  for (let seed = 1; seed <= 5; seed++) {
    const id = await queue(await picture(seed), 'image/png')
    await processNext()
    assert.equal(await outcome(id), 'accepted', `picture ${seed}`)
  }
})

test('a phone photo stored sideways matches its upright copy', async () => {
  const upright = await picture(1)
  const sideways = await sharp(await sharp(upright).rotate(-90).toBuffer()).withMetadata({ orientation: 6 }).jpeg().toBuffer()
  await queue(upright, 'image/png')
  const copy = await queue(sideways)
  await processNext()
  await processNext()
  assert.equal(await outcome(copy), 'rejected TOO_SIMILAR')
})

test('a HEIC matches its JPEG copy', async () => {
  const first = await queue(heic, 'image/heic')
  await processNext()
  const copy = await queue(objects.get(`/images/${(await get(first)).storage_key}`)!.body)
  await processNext()
  assert.equal(await outcome(copy), 'rejected TOO_SIMILAR')
})

test('of several similar photos processed at the same moment, exactly one is accepted', async () => {
  const body = await picture(1)
  const ids = await Promise.all(Array.from({ length: 6 }, () => queue(body, 'image/png')))
  await Promise.all(ids.map(() => processNext()))
  const outcomes = await Promise.all(ids.map(outcome))
  assert.deepEqual(outcomes.sort(), ['accepted', ...Array(5).fill('rejected TOO_SIMILAR')])
})

test('once the accepted photo is deleted, a similar one is welcome again', async () => {
  const body = await picture(1)
  const first = await queue(body, 'image/png')
  await processNext()
  await db('app.images').where({ id: first }).delete()
  const second = await queue(body, 'image/png')
  await processNext()
  assert.equal(await outcome(second), 'accepted')
})
