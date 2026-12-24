import { db } from './db.ts'

// Everything lives in "app", not "public": Supabase exposes "public" over its REST API,
// and that would include Knex's own bookkeeping tables.
await db.raw('create schema if not exists app')
const [, applied] = await db.migrate.latest({
  directory: new URL('../migrations', import.meta.url).pathname,
  schemaName: 'app',
})
console.log(applied.length ? `applied: ${applied.join(', ')}` : 'database is up to date')
await db.destroy()
