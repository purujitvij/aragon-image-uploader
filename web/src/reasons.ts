// What each rejection means, and what to do about it. The codes come from the API and from checkFile.
const REASONS: Record<string, { title: string; fix: string }> = {
  UNSUPPORTED_TYPE: { title: 'Not a JPG, PNG or HEIC', fix: 'Export it as a JPG and add it again.' },
  FILE_TOO_SMALL: { title: 'File is under 10 KB', fix: 'Add the original photo, not a thumbnail.' },
  FILE_TOO_LARGE: { title: 'File is over 15 MB', fix: 'Export it at a smaller size and add it again.' },
  RESOLUTION_TOO_LOW: { title: 'Not enough pixels', fix: 'The shorter side needs at least 512 pixels. Add the original photo.' },
  RESOLUTION_TOO_HIGH: { title: 'Too many pixels', fix: 'Export it at 50 megapixels or less.' },
  UNREADABLE: { title: 'File is damaged', fix: 'Download or export it again, then add the new copy.' },
  BLURRY: { title: 'Blurry', fix: 'Use a photo that’s in focus, taken with a steady hand.' },
  TOO_SIMILAR: { title: 'Too similar', fix: 'It nearly matches an accepted photo. Pick a different pose or place.' },
  MULTIPLE_FACES: { title: 'More than one face', fix: 'Crop it to one person, or pick a solo photo.' },
  FACE_TOO_SMALL: { title: 'Face is too small', fix: 'Crop in closer, or pick a photo taken from nearer.' },
}

export const explain = (code: string | undefined) =>
  REASONS[code ?? ''] ?? { title: 'Didn’t pass our checks', fix: 'Try a different photo.' }
