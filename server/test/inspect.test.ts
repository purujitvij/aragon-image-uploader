import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import sharp, { type Sharp } from 'sharp'
import { inspect } from '../src/inspect.ts'
import { scene } from './scene.ts'

const sharpPhoto = await scene().flatten({ background: '#888' }).png().toBuffer()
const jpeg = (image: Sharp) => image.jpeg({ quality: 90 }).toBuffer()
const reasons = async (file: Buffer, type: Parameters<typeof inspect>[1] = 'image/jpeg') =>
  (await inspect(file, type)).reasons

test('a sharp photo passes and an out-of-focus one is rejected as blurry', async () => {
  assert.deepEqual(await reasons(await jpeg(sharp(sharpPhoto))), [])
  assert.deepEqual(await reasons(await jpeg(sharp(sharpPhoto).blur(6))), ['BLURRY'])
})

test('camera shake is caught in every direction', async () => {
  const size = 25
  const directions: Record<string, (x: number, y: number) => boolean> = {
    horizontal: (_x, y) => y === 12,
    vertical: (x) => x === 12,
    'diagonal down': (x, y) => x === y,
    'diagonal up': (x, y) => x + y === size - 1,
  }
  for (const [name, onLine] of Object.entries(directions)) {
    const kernel = Array.from({ length: size * size }, (_, i) => Number(onLine(i % size, Math.floor(i / size))))
    const shaken = sharp(sharpPhoto).convolve({ width: size, height: size, kernel })
    assert.deepEqual(await reasons(await jpeg(shaken)), ['BLURRY'], name)
  }
})

test('a dark but sharp photo is not mistaken for a blurry one', async () => {
  assert.deepEqual(await reasons(await jpeg(sharp(sharpPhoto).linear(0.3, 0))), [])
})

test('a sharp subject in front of a blurred background passes', async () => {
  const subject = await sharp(sharpPhoto).extract({ left: 500, top: 300, width: 600, height: 700 }).toBuffer()
  const portrait = sharp(await sharp(sharpPhoto).blur(12).toBuffer()).composite([{ input: subject, left: 500, top: 300 }])
  assert.deepEqual(await reasons(await jpeg(portrait)), [])
})

test('blur is judged the same at any resolution', async () => {
  for (const width of [800, 1600, 4000]) {
    const resized = await sharp(sharpPhoto).resize(width).toBuffer()
    assert.deepEqual(await reasons(await jpeg(sharp(resized))), [], `sharp at ${width}`)
    assert.deepEqual(await reasons(await jpeg(sharp(resized).blur((6 * width) / 1600))), ['BLURRY'], `blurry at ${width}`)
  }
})

test('transparent and 16-bit PNGs are judged like any other', async () => {
  const transparent = await scene().png().toBuffer()
  assert.equal((await sharp(transparent).metadata()).hasAlpha, true)
  const deep = (image: Sharp) => image.toColourspace('rgb16').png().toBuffer()
  assert.deepEqual(await reasons(transparent, 'image/png'), [])
  assert.deepEqual(await reasons(await deep(sharp(sharpPhoto)), 'image/png'), [])
  assert.deepEqual(await reasons(await sharp(transparent).blur(6).png().toBuffer(), 'image/png'), ['BLURRY'])
  assert.deepEqual(await reasons(await deep(sharp(sharpPhoto).blur(6)), 'image/png'), ['BLURRY'])
})

test('a blurry HEIC is rejected, and still converted so it can be previewed', async () => {
  const result = await inspect(await readFile(new URL('./fixtures/blurry.heic', import.meta.url)), 'image/heic')
  assert.deepEqual(result.reasons, ['BLURRY'])
  assert.equal((await sharp(result.jpeg).metadata()).format, 'jpeg')
})
