import type { Knex } from 'knex'

export async function up(knex: Knex) {
  await knex.raw(`
    alter table app.images
      add column width     integer,
      add column height    integer,
      add column attempts  integer not null default 0,
      -- When a worker may next take this image. Claiming it moves this forward, so if that
      -- worker dies the image frees itself. A failed attempt uses it as the retry delay.
      add column run_after timestamptz not null default now();

    -- Holds only unfinished images, so it stays small however many have been processed.
    create index images_queue_idx on app.images (run_after) where status in ('pending', 'processing');
  `)
}

export async function down(knex: Knex) {
  await knex.raw(`
    alter table app.images
      drop column width, drop column height, drop column attempts, drop column run_after
  `)
}
