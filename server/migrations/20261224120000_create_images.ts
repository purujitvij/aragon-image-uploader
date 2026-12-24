import type { Knex } from 'knex'

export async function up(knex: Knex) {
  await knex.raw(`
    create table app.images (
      id                uuid primary key,  -- UUIDv7: unguessable, and sorts by creation time
      original_name     text not null,
      storage_key       text not null unique,
      mime_type         text not null check (mime_type in ('image/jpeg', 'image/png', 'image/heic')),
      size_bytes        integer not null check (size_bytes > 0),
      status            text not null default 'pending'
                        check (status in ('pending', 'processing', 'accepted', 'rejected', 'failed')),
      rejection_reasons text[] not null default '{}',
      created_at        timestamptz not null default now(),
      check ((status = 'rejected') = (cardinality(rejection_reasons) > 0))
    );

    -- Serves the Accepted/Rejected lists (newest first) and, read backwards, the oldest pending job.
    create index images_status_id_idx on app.images (status, id desc);

    alter table app.images enable row level security;
  `)
}

export async function down(knex: Knex) {
  await knex.raw('drop table app.images')
}
