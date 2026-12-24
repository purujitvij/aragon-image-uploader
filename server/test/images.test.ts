import assert from 'node:assert/strict'
import type { AddressInfo } from 'node:net'
import type { Server } from 'node:http'
import { after, before, beforeEach, test } from 'node:test'
import { app } from '../src/app.ts'
import { db } from '../src/db.ts'
import { fakeS3, hooks, objects, outage } from './fakeS3.ts'

const KB = 1024
const pad = (header: Buffer, size = 50 * KB) => Buffer.concat([header, Buffer.alloc(size - header.length)])
const jpeg = pad(Buffer.from([0xff, 0xd8, 0xff, 0xe0]))
const png = pad(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
const heic = pad(Buffer.from('\0\0\0\x18ftypheic', 'latin1'))
const gif = pad(Buffer.from('GIF89a'))

let server: Server
let base: string

before(async () => {
  await new Promise<void>((done) => fakeS3.listen(4569, '127.0.0.1', done))
  await new Promise<void>((done) => (server = app.listen(0, () => done())))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/images`
})
beforeEach(async () => {
  objects.clear()
  await db.raw('truncate app.images')
})
after(async () => {
  server.close()
  fakeS3.close()
  await db.destroy()
})

function upload(bytes: Buffer, name = 'photo.jpg', type = 'image/jpeg', field = 'image') {
  const form = new FormData()
  form.append(field, new Blob([new Uint8Array(bytes)], { type }), name)
  return fetch(base, { method: 'POST', body: form })
}
async function errorCode(res: Response) {
  return ((await res.json()) as any).error?.code
}
async function assertNothingStored() {
  assert.equal(objects.size, 0)
  assert.equal((await db('app.images')).length, 0)
}

test('a valid upload is stored and queued, and answers 202 with where to poll', async () => {
  const res = await upload(jpeg)
  assert.equal(res.status, 202)
  const body: any = await res.json()
  assert.equal(res.headers.get('location'), `/api/images/${body.id}`)
  assert.equal(body.status, 'pending')
  assert.equal(body.originalName, 'photo.jpg')
  assert.equal(body.sizeBytes, jpeg.length)
  assert.deepEqual(body.rejectionReasons, [])
  assert.deepEqual([body.width, body.height], [null, null], 'not measured yet')

  const stored = objects.get(`/images/originals/${body.id}.jpg`)
  assert.deepEqual(stored?.body, jpeg)
  assert.equal((await db('app.images').where({ id: body.id })).length, 1)
})

test('the type comes from the file contents, not from what the client claims', async () => {
  const body: any = await (await upload(png, 'really-a-png.jpg', 'image/jpeg')).json()
  assert.equal(body.mimeType, 'image/png')
  assert.equal(objects.get(`/images/originals/${body.id}.png`)?.type, 'image/png')
})

test('HEIC is accepted even when the browser sends no type for it', async () => {
  const res = await upload(heic, 'IMG_0001.HEIC', '')
  assert.equal(res.status, 202)
  assert.equal(((await res.json()) as any).mimeType, 'image/heic')
})

test('a GIF renamed to .jpg is refused and never stored', async () => {
  const res = await upload(gif, 'photo.jpg', 'image/jpeg')
  assert.equal(res.status, 415)
  assert.equal(await errorCode(res), 'UNSUPPORTED_TYPE')
  await assertNothingStored()
})

test('a file over 15 MB is refused', async () => {
  const res = await upload(pad(jpeg, 15 * KB * KB + 1))
  assert.equal(res.status, 413)
  assert.equal(await errorCode(res), 'FILE_TOO_LARGE')
  await assertNothingStored()
})

test('a file under 10 KB is refused', async () => {
  const res = await upload(jpeg.subarray(0, 10 * KB - 1))
  assert.equal(res.status, 422)
  assert.equal(await errorCode(res), 'FILE_TOO_SMALL')
  await assertNothingStored()
})

test('a request without an image is a 400', async () => {
  const none = await fetch(base, { method: 'POST' })
  assert.equal(none.status, 400)
  assert.equal(await errorCode(none), 'FILE_REQUIRED')
  assert.equal((await upload(jpeg, 'a.jpg', 'image/jpeg', 'wrong')).status, 400)
})

test('a truncated multipart body is a 400, not a server error', async () => {
  const res = await fetch(base, {
    method: 'POST',
    headers: { 'content-type': 'multipart/form-data; boundary=x' },
    body: '--x\r\nContent-Disposition: form-data; name="image"; filename="a.jpg"\r\n\r\nabc',
  })
  assert.equal(res.status, 400)
})

test('file names keep their accents and lose control characters', async () => {
  const body: any = await (await upload(jpeg, 'été 写真\n\u0085.jpg')).json()
  assert.equal(body.originalName, 'été 写真.jpg')
})

test('if the database write fails, the stored file is cleaned up', async (t) => {
  t.mock.method(console, 'error', () => {})
  await db.raw('alter table app.images rename to images_gone')
  try {
    assert.equal((await upload(jpeg)).status, 500)
  } finally {
    await db.raw('alter table app.images_gone rename to images')
  }
  assert.equal(objects.size, 0)
})

test('if storage is down, the client gets a plain 500 and no row is left behind', async (t) => {
  t.mock.method(console, 'error', () => {})
  outage.active = true
  try {
    const res = await upload(jpeg)
    assert.equal(res.status, 500)
    assert.deepEqual(await res.json(), { error: { code: 'INTERNAL', message: 'Something went wrong.' } })
  } finally {
    outage.active = false
  }
  await assertNothingStored()
})

test('uploads are rate limited', async () => {
  assert.ok((await upload(jpeg)).headers.get('ratelimit'))
})

test('one image can be fetched, with a signed link to the file', async () => {
  const { id }: any = await (await upload(jpeg)).json()
  const body: any = await (await fetch(`${base}/${id}`)).json()
  assert.equal(body.id, id)
  assert.match(body.url, /X-Amz-Expires=3600/)
  assert.deepEqual(Buffer.from(await (await fetch(body.url)).arrayBuffer()), jpeg)
})

test('an unknown or malformed id is a 404', async () => {
  for (const id of [crypto.randomUUID(), 'not-an-id']) {
    const res = await fetch(`${base}/${id}`)
    assert.equal(res.status, 404)
    assert.equal(await errorCode(res), 'NOT_FOUND')
  }
})

test('the list is newest first, filters by status, and pages without gaps', async () => {
  const ids: string[] = []
  for (let i = 0; i < 4; i++) ids.push(((await (await upload(jpeg)).json()) as any).id)
  await db('app.images').where({ id: ids[1] }).update({ status: 'accepted' })
  const pending = [ids[3], ids[2], ids[0]]

  const first: any = await (await fetch(`${base}?status=pending&limit=2`)).json()
  assert.deepEqual(first.data.map((i: any) => i.id), pending.slice(0, 2))
  const second: any = await (await fetch(`${base}?status=pending&limit=2&cursor=${first.nextCursor}`)).json()
  assert.deepEqual(second.data.map((i: any) => i.id), pending.slice(2))
  assert.equal(second.nextCursor, null)
})

test('the list can be narrowed to certain ids, leaving out any that are gone', async () => {
  const ids: string[] = []
  for (let i = 0; i < 3; i++) ids.push(((await (await upload(jpeg)).json()) as any).id)
  const body: any = await (await fetch(`${base}?ids=${ids[0]},${ids[2]},${crypto.randomUUID()}`)).json()
  assert.deepEqual(body.data.map((i: any) => i.id), [ids[2], ids[0]])
})

test('a bad list query is a 400', async () => {
  for (const query of ['status=nope', 'limit=0', 'limit=1000', 'cursor=abc', 'ids=abc', 'ids=']) {
    assert.equal((await fetch(`${base}?${query}`)).status, 400, query)
  }
})

test('deleting an image removes the row and the file', async () => {
  const { id }: any = await (await upload(jpeg)).json()
  assert.equal((await fetch(`${base}/${id}`, { method: 'DELETE' })).status, 204)
  await assertNothingStored()
  assert.equal((await fetch(`${base}/${id}`, { method: 'DELETE' })).status, 404)
})

test('a worker cannot swap in a converted file while the image is being deleted', async () => {
  const { id }: any = await (await upload(heic)).json()
  let swap: Promise<number> | undefined
  hooks.beforeDelete = async () => {
    swap = db('app.images').where({ id }).update({ storage_key: 'converted/new.jpg' }).then((rows) => rows)
    await new Promise((done) => setTimeout(done, 100)) // time for the swap to land, if nothing stops it
  }
  try {
    assert.equal((await fetch(`${base}/${id}`, { method: 'DELETE' })).status, 204)
  } finally {
    delete hooks.beforeDelete
  }
  assert.equal(await swap, 0, 'the worker must learn that the image is gone, so it can clean up')
})

test('if storage is down during a delete, the image stays and can be deleted later', async (t) => {
  t.mock.method(console, 'error', () => {})
  const { id }: any = await (await upload(jpeg)).json()
  outage.active = true
  try {
    assert.equal((await fetch(`${base}/${id}`, { method: 'DELETE' })).status, 500)
  } finally {
    outage.active = false
  }
  assert.equal((await fetch(`${base}/${id}`)).status, 200)
  assert.equal((await fetch(`${base}/${id}`, { method: 'DELETE' })).status, 204)
})
