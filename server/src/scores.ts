import { readFile } from 'node:fs/promises'
import { detectImageType } from './imageType.ts'
import { inspect } from './inspect.ts'

// Shows how local photos would be judged, for choosing thresholds: npm run scores -- ~/Pictures/test/*
const seen: { path: string; fingerprint: string }[] = []
for (const path of process.argv.slice(2)) {
  const file = await readFile(path)
  const type = detectImageType(file)
  if (!type) {
    console.log(`${path}: not a JPG, PNG or HEIC`)
    continue
  }
  const { sharpness, faces, fingerprint, reasons } = await inspect(file, type)
  const notes = [reasons.join(', ') || 'passes']
  if (sharpness !== undefined) notes.push(`sharpness ${sharpness.toFixed(0)}`)
  if (faces) notes.push(faces.length ? `face width ${faces.map((f) => `${(f * 100).toFixed(0)}%`).join(' + ')}` : 'no face')
  if (fingerprint) {
    const [closest] = seen
      .map((other) => ({ path: other.path, bits: [...fingerprint].filter((bit, i) => bit !== other.fingerprint[i]).length }))
      .sort((a, b) => a.bits - b.bits)
    if (closest) notes.push(`${closest.bits} bits from ${closest.path}`)
    seen.push({ path, fingerprint })
  }
  console.log(`${path}: ${notes.join(', ')}`)
}
