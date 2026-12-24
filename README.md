# Aragon image uploader

Upload photos and see them sorted into Accepted or Rejected, with the reasons.

## How it works

The page, the API and the worker are separate programs. This is what happens to one photo:

```mermaid
sequenceDiagram
    autonumber
    participant Page as Page<br/>React
    participant API as API<br/>Express
    participant S3 as S3 storage<br/>private bucket
    participant DB as Postgres<br/>also the queue
    participant Worker as Worker<br/>Node, one or more

    Page->>API: upload
    Note over API: real type, size
    API->>S3: save the file
    API->>DB: add a row, status "pending"
    API-->>Page: 202, being checked
    Worker->>DB: claim the photo that has waited longest
    Worker->>S3: read the file
    Note over Worker: resolution, blur, faces
    Worker->>S3: store a JPEG, if it was a HEIC
    Worker->>DB: compare with accepted photos, save the result
    loop every second, until done
        Page->>API: any results?
        API-->>Page: status, reasons, signed link
    end
    Page->>S3: load the preview from the link
```

## Run it

Needs Node 26+, Postgres and an S3-compatible bucket (this project uses Supabase for both).

```sh
cd server
npm install
cp .env.example .env    # fill in the database password and S3 keys
npm run migrate
npm run dev             # API on http://localhost:3000
npm run worker          # in a second terminal; start more to process faster
```

```sh
cd web                  # in a third terminal
npm install
npm run dev             # the page, on http://localhost:5173
```

The page calls `/api` on its own address, and Vite passes that on to the API. In production, serve `web/dist` and the API from one domain.

Run `npm test` in `server` or `web`. The server tests need a local Postgres with a database called `aragon_image_uploader_test`:

```sh
createdb aragon_image_uploader_test
```

## API

| Request | Answer |
|---|---|
| `POST /api/images` (multipart, one file in `image`) | `202` with the new image and a `Location` to poll |
| `GET /api/images?status=&limit=&cursor=` | `200` with `{ data, nextCursor }`, newest first |
| `GET /api/images?ids=` | The same, for up to 100 comma-separated ids. The page uses it to follow the photos being checked |
| `GET /api/images/:id` | `200`, or `404` |
| `DELETE /api/images/:id` | `204`, or `404` |

An image's `status` is `pending`, `processing`, `accepted`, `rejected` or `failed`.
`rejected` comes with `rejectionReasons`. `failed` means we couldn't check the image, not that anything is wrong with it.
Errors look like `{ "error": { "code": "UNSUPPORTED_TYPE", "message": "..." } }`.

## Rejection reasons

| Reason | Rule |
|---|---|
| `RESOLUTION_TOO_LOW` | The short side is under 512 px |
| `RESOLUTION_TOO_HIGH` | Over 50 megapixels. A safety limit, checked before the image is unpacked into memory |
| `UNREADABLE` | The file is damaged or incomplete |
| `BLURRY` | Sharpness score under 60. In a 15-photo sample, clearly blurred or shaken copies scored 29 or less and untouched photos 206 or more |
| `TOO_SIMILAR` | The fingerprint differs from an accepted image's in 8 bits or fewer, out of 64. In testing, no two different photos came that close in about 35,000 pairs |
| `MULTIPLE_FACES` | More than one face, however small |
| `FACE_TOO_SMALL` | The only face is narrower than 10% of the photo's short side |

Photos without a face are accepted: the brief only rules out several faces and small ones.

To see how your own photos score before changing a threshold (nothing is uploaded):

```sh
cd server
npm run scores -- ~/Pictures/test/*
```

## Decisions

### Server

- **One file per request.** Each file gets its own status code, progress and retry, so one bad file can't fail a batch.
- **202, then poll.** The request only does the cheap checks (file signature and size). Decoding and face detection are slow, so they happen outside it.
- **The images table is the queue.** `status = 'pending'` is the backlog, so there is no second system to run or keep in sync.
- **Workers claim with `FOR UPDATE SKIP LOCKED`.** Several can run side by side and never take the same image.
- **One timestamp covers crashes and retries.** Claiming an image moves its `run_after` two minutes ahead, so if the worker dies the image frees itself. Errors such as a storage outage use the same field as a retry delay, and the third failure is final.
- **A slow worker can't undo a newer result.** Results are only saved if the attempt number still matches.
- **HEIC is converted by libheif, then sharp.** sharp's prebuilt binaries can't read HEIC. The JPEG replaces the original, since most browsers can't show HEIC.
- **Blur is the variance of the Laplacian, adjusted for real photos.** Contrast is evened out first, so dark photos aren't mistaken for blurry ones. Each direction is scored separately, which catches camera shake. The image is scored in tiles, so a sharp person in front of a blurred background passes.
- **Similar photos are found with a perceptual hash (pHash).** Resized, recompressed, recoloured or lightly trimmed copies still match. The more common dHash gave false matches on plain photos such as skies.
- **Accepting an image takes a short database lock.** Otherwise two similar photos processed at the same moment would each find no match, and both would be accepted.
- **Fingerprints are compared with a plain scan.** That takes about 0.15 s per million images and needs no extension. pgvector's Hamming index is the next step.
- **Faces are found on our own machine.** YuNet, a 230 KB model from OpenCV (MIT licence, in `server/models`), runs inside the worker at about 30 ms per photo. There is no paid API, and photos aren't sent to one.
- **Each photo is searched at two sizes.** The model only knows faces from about 10 to 300 px. The small size finds close-ups and the large one finds people far away; each misses photos that the other gets right.
- **Checks run cheapest first and stop at the first problem**, so an image is rejected for one reason at a time.
- **Files refused at the door are never stored.** An unsupported type or a bad size gets a 4xx, and nothing is written to the bucket or the database.
- **The file's signature decides its type.** The name and `Content-Type` come from the client, so neither is trusted, and storage keys are generated.
- **Private bucket, signed links.** Links expire after an hour.
- **Uploads pass through the API.** Simple, and files are checked before they are stored, but each upload uses up to 15 MB of memory. Presigned uploads straight to S3 are the next step for scale.
- **Tables live in the `app` schema.** Supabase publishes `public` over its REST API, so nothing is kept there.

### Web

- **One list, one reducer.** Every photo is in one array with a `phase`, and the sections are filters over it, so a photo can't be in two places. `photosReducer` is a pure function, which is what the tests cover.
- **React hooks, no state library.** One hook, `usePhotos`, owns the list, the uploads and the polling. The components only draw.
- **Files are checked in the browser first.** A wrong type or size is rejected at once, without using any bandwidth. The server repeats the check on the file's contents, because the browser can only go by the name and the type it reports.
- **Three uploads at a time.** Each has its own progress and retry.
- **One poll a second, only while something is being checked.** A single request covers up to 100 photos. Server-sent events would save requests, at the cost of a way for workers to notify the API.
- **Previews appear straight away**, from the file on disk. Browsers that can't show HEIC get the file type until the converted JPEG is ready.
- **Refused and failed are different.** Rejected photos say what to change. Failed ones, such as when the connection drops, offer "Try again" and keep the file.

## Known limits

- No sign-in: anyone who can reach the API can list and delete images.
- Rate limits are counted per process.
- Files refused before they are stored (wrong type or size) disappear from Rejected when the page is refreshed.
- The page shows the newest 100 photos and loads older ones on request, so its counts cover only what is loaded.
- Blur is judged on the whole picture, so a blurry face passes if something else in the photo is sharp.
- Pets, dolls and people in posters can count as faces.
- Copies cropped by about 5% or more on each side often get through, and mirrored copies always do.
- When similar photos are uploaded together, the first one processed is kept, which may not be the best one.
- Converted HEICs lose their wide-colour profile, so vivid colours can look slightly duller.
- The largest HEICs (48 MP) take about 4 s and 1.5 GB of memory each, so size worker machines for that.
