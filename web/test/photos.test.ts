import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ServerImage } from '../src/api.ts'
import { checkFile, photosReducer, type Action, type Photo } from '../src/photos.ts'

const image = (id: string, changes: Partial<ServerImage> = {}): ServerImage => ({
  id, originalName: `${id}.jpg`, mimeType: 'image/jpeg', width: null, height: null,
  status: 'pending', rejectionReasons: [], url: `https://files/${id}?signature=1`, ...changes,
})
const picked = (key: string): Photo => ({ key, name: `${key}.jpg`, preview: `blob:${key}`, phase: 'waiting', progress: 0, reasons: [] })
const run = (...actions: Action[]) => actions.reduce(photosReducer, [] as Photo[])
const uploaded = (key: string, id: string, changes = {}): Action[] => [
  { type: 'added', photos: [picked(key)] },
  { type: 'uploaded', key, image: image(id, changes) },
]

test('only JPG, PNG and HEIC files of a sensible size get past the first check', () => {
  const size = 50_000
  for (const file of [
    { name: 'a.jpg', type: 'image/jpeg', size },
    { name: 'a.PNG', type: 'image/png', size },
    { name: 'IMG_1.HEIC', type: '', size }, // many browsers don't know HEIC
  ]) assert.equal(checkFile(file), null, file.name)
  assert.equal(checkFile({ name: 'a.gif', type: 'image/gif', size }), 'UNSUPPORTED_TYPE')
  assert.equal(checkFile({ name: 'cv.pdf', type: 'application/pdf', size }), 'UNSUPPORTED_TYPE')
  assert.equal(checkFile({ name: 'noextension', type: '', size }), 'UNSUPPORTED_TYPE')
  assert.equal(checkFile({ name: 'a.jpg', type: 'image/jpeg', size: 10 * 1024 - 1 }), 'FILE_TOO_SMALL')
  assert.equal(checkFile({ name: 'a.jpg', type: 'image/jpeg', size: 15 * 1024 * 1024 + 1 }), 'FILE_TOO_LARGE')
})

test('a photo goes from waiting to uploading to checking to a verdict, on the same card', () => {
  let photos = run({ type: 'added', photos: [picked('k')] })
  photos = photosReducer(photos, { type: 'progress', key: 'k', progress: 0.4 })
  assert.deepEqual([photos[0]!.phase, photos[0]!.progress], ['uploading', 0.4])
  photos = photosReducer(photos, { type: 'uploaded', key: 'k', image: image('1') })
  assert.deepEqual([photos[0]!.phase, photos[0]!.id], ['checking', '1'])
  photos = photosReducer(photos, { type: 'polled', asked: ['1'], images: [image('1', { status: 'processing' })] })
  assert.equal(photos[0]!.phase, 'checking')
  photos = photosReducer(photos, { type: 'polled', asked: ['1'], images: [image('1', { status: 'rejected', rejectionReasons: ['BLURRY'], width: 800, height: 600 })] })
  assert.deepEqual(
    [photos.length, photos[0]!.key, photos[0]!.phase, photos[0]!.reasons, photos[0]!.size, photos[0]!.fresh],
    [1, 'k', 'rejected', ['BLURRY'], '800 × 600', true],
  )
})

test('new photos go first, in the order they were picked', () => {
  const photos = run({ type: 'added', photos: [picked('a')] }, { type: 'added', photos: [picked('b'), picked('c')] })
  assert.deepEqual(photos.map((p) => p.key), ['b', 'c', 'a'])
})

test('polling keeps the preview, because every answer has a freshly signed link', () => {
  const photos = run({ type: 'loaded', images: [image('1')] }, { type: 'polled', asked: ['1'], images: [image('1', { status: 'accepted', url: 'https://files/1?signature=2' })] })
  assert.equal(photos[0]!.preview, 'https://files/1?signature=1')
})

test('a HEIC switches to the converted file, which browsers can show', () => {
  const photos = run(...uploaded('k', '1', { mimeType: 'image/heic' }), {
    type: 'polled', asked: ['1'], images: [image('1', { status: 'accepted', url: 'https://files/converted' })],
  })
  assert.equal(photos[0]!.preview, 'https://files/converted')
})

test('a file the server refuses is rejected with its reason', () => {
  const photos = run({ type: 'added', photos: [picked('k')] }, { type: 'refused', key: 'k', reason: 'UNSUPPORTED_TYPE' })
  assert.deepEqual([photos[0]!.phase, photos[0]!.reasons], ['rejected', ['UNSUPPORTED_TYPE']])
})

test('a failed upload says why and can be retried', () => {
  let photos = run({ type: 'added', photos: [picked('k')] }, { type: 'uploadFailed', key: 'k', problem: 'No connection.' })
  assert.deepEqual([photos[0]!.phase, photos[0]!.problem], ['failed', 'No connection.'])
  photos = photosReducer(photos, { type: 'retried', key: 'k' })
  assert.deepEqual([photos[0]!.phase, photos[0]!.problem], ['waiting', undefined])
})

test('older photos are added at the end, without repeating any', () => {
  const photos = run({ type: 'loaded', images: [image('3'), image('2')] }, { type: 'loaded', images: [image('2'), image('1', { status: 'accepted' })] })
  assert.deepEqual(photos.map((p) => p.id), ['3', '2', '1'])
  assert.ok(!photos[2]!.fresh, 'an old verdict is not news')
})

test('an upload that already arrived through the list does not show twice', () => {
  const photos = run({ type: 'added', photos: [picked('k')] }, { type: 'loaded', images: [image('1')] }, { type: 'uploaded', key: 'k', image: image('1') })
  assert.deepEqual(photos.map((p) => p.key), ['k'])
})

test('a photo deleted elsewhere disappears, and others are left alone', () => {
  const photos = run({ type: 'loaded', images: [image('1'), image('2'), image('3')] }, { type: 'polled', asked: ['1', '2'], images: [image('2')] })
  assert.deepEqual(photos.map((p) => p.id), ['2', '3'])
})

test('a photo can be removed', () => {
  assert.deepEqual(run({ type: 'added', photos: [picked('a'), picked('b')] }, { type: 'removed', key: 'a' }).map((p) => p.key), ['b'])
})
