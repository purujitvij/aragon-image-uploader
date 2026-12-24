import { AcceptedSheet } from './components/AcceptedSheet.tsx'
import { Dropzone } from './components/Dropzone.tsx'
import { InProgress } from './components/InProgress.tsx'
import { RejectedList } from './components/RejectedList.tsx'
import { usePhotos } from './usePhotos.ts'

export function App() {
  const { photos, problem, add, retry, remove, loadOlder } = usePhotos()
  const accepted = photos.filter((photo) => photo.phase === 'accepted')
  const rejected = photos.filter((photo) => photo.phase === 'rejected')
  const inProgress = photos.filter((photo) => photo.phase !== 'accepted' && photo.phase !== 'rejected')

  return (
    <main>
      <section className="add">
        <h1>Add your photos</h1>
        <p>We check each one as it arrives and circle the keepers.</p>
        <Dropzone onFiles={add} />
        <p className="rules">
          One person per photo, in focus, with the face clearly visible. JPG, PNG or HEIC, up to 15 MB each.
        </p>
        {problem && (
          <p className="problem" role="alert">
            {problem.text}{' '}
            {problem.again && (
              <button type="button" onClick={problem.again}>
                Try again
              </button>
            )}
          </p>
        )}
        <InProgress photos={inProgress} onRetry={retry} onRemove={remove} />
      </section>

      <div className="results">
        <AcceptedSheet photos={accepted} onRemove={remove} />
        <RejectedList photos={rejected} onRemove={remove} />
        {loadOlder && (
          <button type="button" className="button" onClick={loadOlder}>
            Show older photos
          </button>
        )}
      </div>

      {/* Read out by screen readers whenever the numbers change. */}
      <p className="visually-hidden" role="status">
        {photos.length > 0 &&
          `${accepted.length} accepted, ${rejected.length} rejected, ${inProgress.length} in progress`}
      </p>
    </main>
  )
}
