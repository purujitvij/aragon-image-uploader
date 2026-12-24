import type { Knex } from 'knex'

export async function up(knex: Knex) {
  // No index: matching is by number of differing bits, which a B-tree can't search.
  await knex.raw('alter table app.images add column fingerprint bit(64)')
}

export async function down(knex: Knex) {
  await knex.raw('alter table app.images drop column fingerprint')
}
