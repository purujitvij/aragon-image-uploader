# Aragon image uploader

Upload photos and see them sorted into Accepted or Rejected, with the reasons.

## Run the API

Needs Node 26+, Postgres and an S3-compatible bucket (this project uses Supabase for both).

```sh
cd server
npm install
cp .env.example .env    # fill in the database password and S3 keys
npm run migrate
npm run dev             # http://localhost:3000
```

Tests need a local Postgres with a database called `aragon_image_uploader_test`:

```sh
createdb aragon_image_uploader_test
npm test
```

## API

| Request | Answer |
|---|---|
| `POST /api/images` (multipart, one file in `image`) | `202` with the new image and a `Location` to poll |
| `GET /api/images?status=&limit=&cursor=` | `200` with `{ data, nextCursor }`, newest first |
| `GET /api/images/:id` | `200`, or `404` |
| `DELETE /api/images/:id` | `204`, or `404` |

An image's `status` is `pending`, `processing`, `accepted`, `rejected` or `failed`.
Errors look like `{ "error": { "code": "UNSUPPORTED_TYPE", "message": "..." } }`.

## Decisions

- **One file per request.** Each file gets its own status code, progress and retry, so one bad file can't fail a batch.
- **202, then poll.** The request only does the cheap checks (file signature and size). Decoding and face detection are slow, so they happen outside it.
- **The images table is the queue.** `status = 'pending'` is the backlog, so there is no second system to run or keep in sync.
- **Files refused at the door are never stored.** An unsupported type or a bad size gets a 4xx, and nothing is written to the bucket or the database.
- **The file's signature decides its type.** The name and `Content-Type` come from the client, so neither is trusted, and storage keys are generated.
- **Private bucket, signed links.** Links expire after an hour.
- **Uploads pass through the API.** Simple, and files are checked before they are stored, but each upload uses up to 15 MB of memory. Presigned uploads straight to S3 are the next step for scale.
- **Tables live in the `app` schema.** Supabase publishes `public` over its REST API, so nothing is kept there.

## Known limits

- No sign-in: anyone who can reach the API can list and delete images.
- Rate limits are counted per process.
