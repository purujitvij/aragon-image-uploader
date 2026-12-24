import { setTimeout as sleep } from 'node:timers/promises'
import { db } from './db.ts'
import { processNext } from './queue.ts'

// Its own process, because decoding blocks the thread. Handles one image at a time: start more to go faster.
let running = true
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => (running = false))

console.log('worker started')
while (running) {
  const busy = await processNext().catch((err) => console.error('queue unavailable:', err))
  if (!busy) await sleep(1000)
}
await db.destroy()
console.log('worker stopped')
