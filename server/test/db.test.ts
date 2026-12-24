import assert from 'node:assert/strict'
import { test } from 'node:test'

process.env.DATABASE_URL = 'postgresql://user:pass@localhost:5432/db?uselibpqcompat=true&sslmode=require'
const { db } = await import('../src/db.ts')

test('the encryption options in .env.example reach the Postgres driver', () => {
  const { ssl } = new db.client.driver.Client(db.client.connectionSettings).connectionParameters
  assert.deepEqual(ssl, { rejectUnauthorized: false })
})
