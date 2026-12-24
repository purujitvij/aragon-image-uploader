import type { Photo } from '../photos.ts'
import { Preview } from './Preview.tsx'
import { RemoveButton } from './RemoveButton.tsx'
import { WaxMark } from './WaxMark.tsx'

export function AcceptedSheet({ photos, onRemove }: { photos: Photo[]; onRemove: (photo: Photo) => void }) {
  return (
    <section className="sheet" aria-labelledby="accepted">
      <h2 id="accepted">
        Accepted <span>{photos.length}</span>
      </h2>
      {photos.length ? (
        <ul>
          {photos.map((photo) => (
            <li key={photo.key}>
              <div className="frame">
                <Preview photo={photo} />
                <WaxMark shape="circle" fresh={photo.fresh} />
              </div>
              <span className="name" title={photo.name}>
                {photo.name}
              </span>
              <RemoveButton name={photo.name} onClick={() => onRemove(photo)} />
            </li>
          ))}
        </ul>
      ) : (
        <p>Photos that pass every check land here.</p>
      )}
    </section>
  )
}
