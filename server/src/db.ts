import knex from 'knex'
import { config } from './config.ts'

export const db = knex({ client: 'pg', connection: config.DATABASE_URL, pool: { min: 0, max: 10 } })
