import heicDecode from 'heic-decode'
import sharp, { type Sharp } from 'sharp'
import { findFaces } from './faces.ts'
import { fingerprint } from './fingerprint.ts'
import type { ImageType } from './imageType.ts'
import { sharpness } from './sharpness.ts'

const MIN_SIDE = 512
const MIN_SHARPNESS = 60
const MIN_FACE_WIDTH = 0.1 // of the photo's short side
const MAX_PIXELS = 50_000_000 // just above a 48 MP phone photo, which already unpacks to about 200 MB

export interface Inspection {
  width: number | null
  height: number | null
  reasons: string[] // why the image is rejected; empty means accepted
  sharpness?: number // missing when the image was rejected before this was measured
  faces?: number[] // the width of each face, as a fraction of the photo's short side
  fingerprint?: string // only for images that pass, to compare with the ones already accepted
  jpeg?: Buffer // the converted file, when the upload was HEIC
}

export async function inspect(file: Buffer, type: ImageType): Promise<Inspection> {
  try {
    return type === 'image/heic' ? await inspectHeic(file) : await inspectJpegOrPng(file)
  } catch {
    return { width: null, height: null, reasons: ['UNREADABLE'] }
  }
}

async function inspectJpegOrPng(file: Buffer): Promise<Inspection> {
  const image = sharp(file, { autoOrient: true, failOn: 'error', limitInputPixels: false }) // checkSize does the limiting
  const { width, height } = (await image.metadata()).autoOrient
  const reasons = checkSize(width, height)
  if (reasons.length) return { width, height, reasons }
  return { width, height, ...(await checkContent(image)) }
}

// sharp's prebuilt binaries can't read HEIC, so libheif (as WebAssembly) unpacks it and sharp writes the JPEG.
// ponytail: this drops the Display P3 profile, so vivid colours fade slightly. Copy the profile across if that matters.
async function inspectHeic(file: Buffer): Promise<Inspection> {
  if (isCutShort(file)) throw new Error('HEIC file is incomplete')
  const images = await heicDecode.all({ buffer: file })
  try {
    const { width, height } = images[0]!
    const reasons = checkSize(width, height)
    if (reasons.includes('RESOLUTION_TOO_HIGH')) return { width, height, reasons }

    // Converted even when it's too small: most browsers can't show HEIC, and rejected images need a preview too.
    const { data } = await images[0]!.decode()
    const image = sharp(data, { raw: { width, height, channels: 4 } }).removeAlpha()
    const jpeg = await image.clone().jpeg({ quality: 90 }).toBuffer()
    if (reasons.length) return { width, height, reasons, jpeg }
    return { width, height, jpeg, ...(await checkContent(image)) }
  } finally {
    images.dispose()
  }
}

// libheif paints over missing data instead of failing, so incomplete files have to be caught here.
// A HEIC is a row of boxes that each state their own length: in a cut-off file, one runs past the end.
// Only the boxes that make up the picture count, since some phones append data of their own.
function isCutShort(file: Buffer) {
  let start = 0
  while (start + 16 <= file.length) {
    const type = file.toString('latin1', start + 4, start + 8)
    const size = file.readUInt32BE(start)
    const length = size === 1 ? Number(file.readBigUInt64BE(start + 8)) : size // 1 means a 64-bit length follows
    if (start + length > file.length) return ['ftyp', 'meta', 'mdat'].includes(type)
    if (length < 8) return false // 0 means "to the end of the file"; anything else isn't a box
    start += length
  }
  return false
}

async function checkContent(image: Sharp) {
  const score = await sharpness(image)
  if (score < MIN_SHARPNESS) return { sharpness: score, reasons: ['BLURRY'] }

  const faces = await findFaces(image)
  if (faces.length > 1) return { sharpness: score, faces, reasons: ['MULTIPLE_FACES'] }
  if (faces.length === 1 && faces[0]! < MIN_FACE_WIDTH) return { sharpness: score, faces, reasons: ['FACE_TOO_SMALL'] }
  return { sharpness: score, faces, reasons: [], fingerprint: await fingerprint(image) }
}

function checkSize(width: number, height: number) {
  if (width * height > MAX_PIXELS) return ['RESOLUTION_TOO_HIGH']
  if (Math.min(width, height) < MIN_SIDE) return ['RESOLUTION_TOO_LOW']
  return []
}
