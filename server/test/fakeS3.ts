import { createServer } from 'node:http'

// Just enough of the S3 wire protocol to run the real AWS client against, in memory.
export const objects = new Map<string, { body: Buffer; type?: string }>()
export const outage = { active: false }
export const hooks: { beforePut?: () => Promise<unknown>; beforeDelete?: () => Promise<unknown> } = {}

export const fakeS3 = createServer(async (req, res) => {
  const key = new URL(req.url!, 'http://s3').pathname
  const chunks: Buffer[] = []
  for await (const chunk of req) chunks.push(chunk)

  if (outage.active) return void res.writeHead(500).end()
  if (req.method === 'PUT') {
    await hooks.beforePut?.()
    objects.set(key, { body: Buffer.concat(chunks), type: req.headers['content-type'] })
    return void res.writeHead(200).end()
  }
  if (req.method === 'DELETE') {
    await hooks.beforeDelete?.()
    objects.delete(key)
    return void res.writeHead(204).end()
  }
  const found = objects.get(key)
  if (!found) return void res.writeHead(404).end()
  res.writeHead(200, { 'content-type': found.type }).end(found.body)
})
