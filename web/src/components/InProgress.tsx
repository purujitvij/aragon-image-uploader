import type { Photo } from '../photos.ts'
import { Preview } from './Preview.tsx'

interface Props {
  photos: Photo[]
  onRetry: (photo: Photo) => void
  onRemove: (photo: Photo) => void
}

export function InProgress({ photos, onRetry, onRemove }: Props) {
  if (!photos.length) return null
  return (
    <section className="in-progress" aria-labelledby="in-progress">
      <h2 id="in-progress">
        In progress <span>{photos.length}</span>
      </h2>
      <ul>
        {photos.map((photo) => (
          <li key={photo.key} data-phase={photo.phase}>
            <div className="frame">
              <Preview photo={photo} />
            </div>
            <div>
              <span className="name" title={photo.name}>
                {photo.name}
              </span>
              <span className="status">{describe(photo)}</span>
              {photo.phase === 'uploading' && <progress value={photo.progress} aria-label={`Uploading ${photo.name}`} />}
              {photo.phase === 'failed' && (
                <span className="actions">
                  {photo.file && (
                    <button type="button" onClick={() => onRetry(photo)}>
                      Try again
                    </button>
                  )}
                  <button type="button" onClick={() => onRemove(photo)}>
                    Remove
                  </button>
                </span>
              )}
            </div>
          </li>
        ))}
      </ul>
    </section>
  )
}

function describe({ phase, progress, problem }: Photo) {
  if (phase === 'failed') return problem
  if (phase === 'uploading') return `Uploading, ${Math.round(progress * 100)}%`
  return phase === 'checking' ? 'Checking' : 'Waiting'
}
