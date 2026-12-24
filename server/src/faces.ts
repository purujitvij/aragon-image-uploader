import { fileURLToPath } from 'node:url'
import { InferenceSession, Tensor } from 'onnxruntime-node'
import type { Sharp } from 'sharp'

// YuNet, OpenCV's small face detector. It runs in this process, so photos never leave the machine.
const model = await InferenceSession.create(fileURLToPath(new URL('../models/yunet.onnx', import.meta.url)), {
  intraOpNumThreads: 1, // plenty for a model this small, and leaves the other cores to other workers
})

// YuNet only knows faces from about 10 to 300 px, so one pass isn't enough:
// the small size finds close-ups, and the large size finds people far away.
const SIDES = [320, 640]
const STRIDES = [8, 16, 32] // the model answers on three grids, with cells this many pixels wide
const MIN_CONFIDENCE = 0.8

interface Face {
  left: number
  top: number
  width: number
  height: number
  confidence: number
}

/** The width of each face found, as a fraction of the image's short side. */
export async function findFaces(image: Sharp): Promise<number[]> {
  const candidates: Face[] = []
  for (const side of SIDES) candidates.push(...(await detect(image, side)))
  candidates.sort((a, b) => b.confidence - a.confidence)

  const faces: Face[] = []
  for (const face of candidates) if (!faces.some((found) => isSameFace(found, face))) faces.push(face)
  return faces.map((face) => face.width)
}

async function detect(image: Sharp, side: number): Promise<Face[]> {
  const { data, info } = await image
    .clone()
    .flatten({ background: '#fff' })
    .toColourspace('srgb')
    .resize(side, side, { fit: 'inside' })
    .raw({ depth: 'uchar' })
    .toBuffer({ resolveWithObject: true })

  // The model wants all blue values, then green, then red, on a canvas whose sides divide by 32.
  const width = Math.ceil(info.width / 32) * 32
  const height = Math.ceil(info.height / 32) * 32
  const input = new Float32Array(3 * width * height)
  for (let y = 0; y < info.height; y++) {
    for (let x = 0; x < info.width; x++) {
      const pixel = (y * info.width + x) * info.channels
      for (let c = 0; c < 3; c++) input[c * width * height + y * width + x] = data[pixel + 2 - c]!
    }
  }
  const output = await model.run({ input: new Tensor('float32', input, [1, 3, height, width]) })
  const values = (name: string) => output[name]!.data as Float32Array

  const shortSide = Math.min(info.width, info.height)
  return STRIDES.flatMap((stride) => {
    const [isFace, isObject, boxes] = [values(`cls_${stride}`), values(`obj_${stride}`), values(`bbox_${stride}`)]
    const columns = width / stride
    const unit = stride / shortSide // from grid cells to fractions of the short side
    const faces: Face[] = []
    for (let i = 0; i < isFace.length; i++) {
      const confidence = Math.sqrt(clamp(isFace[i]!) * clamp(isObject[i]!))
      if (confidence < MIN_CONFIDENCE) continue
      const [x, y, w, h] = boxes.subarray(i * 4, i * 4 + 4) as unknown as [number, number, number, number]
      const faceWidth = Math.exp(w) * unit
      const faceHeight = Math.exp(h) * unit
      faces.push({
        left: ((i % columns) + x) * unit - faceWidth / 2,
        top: (Math.floor(i / columns) + y) * unit - faceHeight / 2,
        width: faceWidth,
        height: faceHeight,
        confidence,
      })
    }
    return faces
  })
}

const clamp = (value: number) => Math.min(1, Math.max(0, value))

// The model reports each face many times over. Boxes that cover half of the smaller one are the same face.
function isSameFace(a: Face, b: Face) {
  const width = Math.min(a.left + a.width, b.left + b.width) - Math.max(a.left, b.left)
  const height = Math.min(a.top + a.height, b.top + b.height) - Math.max(a.top, b.top)
  if (width <= 0 || height <= 0) return false
  return width * height > 0.5 * Math.min(a.width * a.height, b.width * b.height)
}
