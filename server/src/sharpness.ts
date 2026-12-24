import type { Sharp } from 'sharp'

const SIDE = 512 // every photo is judged at the smallest size we accept, so scores are comparable
const TILE = 64

/**
 * How much fine detail an image has: about 0 when badly blurred, in the hundreds when sharp.
 * This is the variance of the Laplacian, with three changes:
 * - Contrast is evened out first, so a dark photo doesn't look like a blurry one.
 * - Each direction is scored on its own and the lowest counts. Camera shake only smears detail
 *   along its own direction, so the other directions would hide it.
 * - The image is scored in tiles and the 90th percentile counts, so a sharp subject passes in
 *   front of a blurred background.
 */
export async function sharpness(image: Sharp): Promise<number> {
  const { data, info } = await image
    .clone()
    .flatten({ background: '#fff' })
    .greyscale()
    .resize({ width: SIDE, height: SIDE, fit: 'outside' })
    .normalise()
    .raw({ depth: 'uchar' })
    .toBuffer({ resolveWithObject: true })
  const { width, height, channels } = info
  if (channels !== 1) throw new Error(`expected 1 channel, got ${channels}`)

  const directions = [1, width, width + 1, width - 1] // the step to the next pixel: across, down, both diagonals
  const scores = directions.map((step) => {
    const tiles: number[] = []
    for (let top = 1; top + TILE < height; top += TILE) {
      for (let left = 1; left + TILE < width; left += TILE) {
        let sum = 0
        let squares = 0
        for (let y = top; y < top + TILE; y++) {
          for (let i = y * width + left; i < y * width + left + TILE; i++) {
            const change = data[i - step]! + data[i + step]! - 2 * data[i]!
            sum += change
            squares += change * change
          }
        }
        const pixels = TILE * TILE
        tiles.push(squares / pixels - (sum / pixels) ** 2)
      }
    }
    return tiles.sort((a, b) => a - b)[Math.floor((tiles.length - 1) * 0.9)]!
  })
  return Math.min(...scores)
}
