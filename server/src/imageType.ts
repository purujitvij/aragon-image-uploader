const EXTENSIONS = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/heic': 'heic' } as const
export type ImageType = keyof typeof EXTENSIONS
export const extensionFor = (type: ImageType) => EXTENSIONS[type]

const JPEG = Buffer.from([0xff, 0xd8, 0xff])
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const HEIC_BRANDS = new Set(['heic', 'heix', 'hevc', 'hevx', 'mif1', 'msf1'])

// Reads the file's signature. The name and Content-Type come from the client, so neither is trusted.
export function detectImageType(bytes: Buffer): ImageType | null {
  if (bytes.subarray(0, 3).equals(JPEG)) return 'image/jpeg'
  if (bytes.subarray(0, 8).equals(PNG)) return 'image/png'
  const box = bytes.toString('latin1', 4, 12) // e.g. "ftypheic"
  if (box.startsWith('ftyp') && HEIC_BRANDS.has(box.slice(4))) return 'image/heic'
  return null
}
