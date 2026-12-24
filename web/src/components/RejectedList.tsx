import type { Photo } from '../photos.ts'
import { explain } from '../reasons.ts'
import { Preview } from './Preview.tsx'
import { RemoveButton } from './RemoveButton.tsx'
import { WaxMark } from './WaxMark.tsx'

export function RejectedList({ photos, onRemove }: { photos: Photo[]; onRemove: (photo: Photo) => void }) {
  return (
    <section className="rejected" aria-labelledby="rejected">
      <h2 id="rejected">
        Rejected <span>{photos.length}</span>
      </h2>
      {photos.length ? (
        <ul>
          {photos.map((photo) => {
            const { title, fix } = explain(photo.reasons[0])
            return (
              <li key={photo.key}>
                <div className="frame">
                  <Preview photo={photo} />
                  <WaxMark shape="cross" fresh={photo.fresh} />
                </div>
                <div className="reason">
                  <h3>{title}</h3>
                  <p>{fix}</p>
                  <span className="name" title={photo.name}>
                    {[photo.name, photo.size].filter(Boolean).join(', ')}
                  </span>
                </div>
                <RemoveButton name={photo.name} onClick={() => onRemove(photo)} />
              </li>
            )
          })}
        </ul>
      ) : (
        <p>If a photo doesn’t pass, you’ll see why and how to fix it.</p>
      )}
    </section>
  )
}
