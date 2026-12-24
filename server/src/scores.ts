import { readFile } from 'node:fs/promises'
import { detectImageType } from './imageType.ts'
import { inspect } from './inspect.ts'

// Shows how local photos would be judged, for choosing thresholds: npm run scores -- ~/Pictures/test/*
for (const path of process.argv.slice(2)) {
  const file = await readFile(path)
  const type = detectImageType(file)
  if (!type) {
    console.log('     -  not a JPG, PNG or HEIC', path)
    continue
  }
  const { sharpness, reasons } = await inspect(file, type)
  console.log((sharpness?.toFixed(0) ?? '-').padStart(6), '', reasons.join(', ') || 'accepted', path)
}
