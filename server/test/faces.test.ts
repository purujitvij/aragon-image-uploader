import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import sharp, { type Sharp } from 'sharp'
import { findFaces } from '../src/faces.ts'
import { inspect } from '../src/inspect.ts'
import { scene } from './scene.ts'

// NASA's portrait of Eileen Collins (public domain). Her face is about 18% as wide as the picture.
const portrait = fileURLToPath(new URL('./fixtures/portrait.jpg', import.meta.url))
const jpeg = (image: Sharp) => image.jpeg({ quality: 90 }).toBuffer()
const reasons = async (image: Sharp) => (await inspect(await jpeg(image), 'image/jpeg')).reasons

/** A busy 1600x1200 picture with the portrait pasted in, once for each given width. */
async function crowd(...widths: number[]) {
  const people = await Promise.all(widths.map((width) => sharp(portrait).resize(width).toBuffer()))
  return sharp(await scene().flatten({ background: '#888' }).png().toBuffer()).composite(
    people.map((input, i) => ({ input, left: 50 + i * 780, top: 100 })),
  )
}

test('a portrait of one person passes', async () => {
  assert.deepEqual(await reasons(sharp(portrait)), [])
})

test('a photo without any face passes', async () => {
  assert.deepEqual(await findFaces(await crowd()), [])
  assert.deepEqual(await reasons(await crowd()), [])
})

test('two people are rejected', async () => {
  assert.deepEqual(await reasons(await crowd(700, 700)), ['MULTIPLE_FACES'])
})

test('a second person counts even when far away', async () => {
  assert.deepEqual(await reasons(await crowd(700, 200)), ['MULTIPLE_FACES'])
})

test('a face must be at least a tenth as wide as the short side of the photo', async () => {
  assert.deepEqual(await reasons(await crowd(560)), ['FACE_TOO_SMALL'])
  assert.deepEqual(await reasons(await crowd(200)), ['FACE_TOO_SMALL'], 'very far away')
  assert.deepEqual(await reasons(await crowd(800)), [])
})

test('face width is measured the same at any resolution', async () => {
  for (const width of [600, 1000, 3000]) {
    const [face, ...others] = await findFaces(sharp(await sharp(portrait).resize(width).toBuffer()))
    assert.equal(others.length, 0)
    assert.ok(face! > 0.15 && face! < 0.21, `${face} at ${width} px`)
  }
})

test('a face that fills the whole photo is found, once', async () => {
  const closeUp = sharp(portrait).extract({ left: 420, top: 230, width: 150, height: 180 })
  const found = await findFaces(sharp(await closeUp.resize(1300).toBuffer()))
  assert.equal(found.length, 1)
  assert.ok(found[0]! > 0.5, `${found[0]}`)
})

test('black and white photos work too', async () => {
  const grey = await sharp(portrait).toColourspace('b-w').jpeg().toBuffer()
  assert.equal((await sharp(grey).metadata()).channels, 1)
  assert.equal((await findFaces(sharp(grey))).length, 1)
})

test('faces are found in phone photos stored sideways', async () => {
  const sideways = sharp(await sharp(await jpeg(await crowd(700, 700))).rotate(-90).toBuffer()).withMetadata({ orientation: 6 })
  assert.deepEqual(await reasons(sideways), ['MULTIPLE_FACES'])
})
