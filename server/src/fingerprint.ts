import type { Sharp } from 'sharp'

const SIZE = 32
const KEEP = 8
const WAVES = Array.from({ length: KEEP }, (_, wave) =>
  Array.from({ length: SIZE }, (_, i) => Math.cos(((2 * i + 1) * wave * Math.PI) / (2 * SIZE))),
)

/**
 * A 64-bit perceptual hash (pHash), as a string of 0s and 1s. Similar images differ in few bits.
 * It records which broad patterns of light and dark are strong, using the 8x8 lowest frequencies of
 * a cosine transform, so resizing, recompressing or recolouring an image barely changes it.
 */
export async function fingerprint(image: Sharp): Promise<string> {
  const pixels = await image
    .clone()
    .flatten({ background: '#fff' })
    .greyscale()
    .resize(SIZE, SIZE, { fit: 'fill' })
    .raw({ depth: 'uchar' })
    .toBuffer()

  // The transform in two passes, first along each row and then down each column.
  const rows = Array.from({ length: SIZE }, (_, y) =>
    WAVES.map((wave) => wave.reduce((sum, w, x) => sum + w * pixels[y * SIZE + x]!, 0)),
  )
  const strengths = WAVES.flatMap((wave) =>
    Array.from({ length: KEEP }, (_, column) => wave.reduce((sum, w, y) => sum + w * rows[y]![column]!, 0)),
  )
  const median = strengths.slice(1).sort((a, b) => a - b)[31]! // without the first, which is just overall brightness
  return strengths.map((s) => (s > median ? '1' : '0')).join('')
}
