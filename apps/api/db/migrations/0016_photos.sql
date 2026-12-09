-- Photos added to an idea (POST /api/photos): the file is in storage under photos/<id>.jpg|png|webp,
-- the row says whose it is and what the AI saw in it (edited or cleared by the person).
create table photos (
  id           uuid primary key,
  user_id      uuid not null references users (id) on delete cascade,
  url          text not null,
  width        integer not null check (width > 0),
  height       integer not null check (height > 0),
  description  text not null default '',
  created_at   timestamptz not null default now()
);
create index photos_user_created_idx on photos (user_id, created_at desc);

-- The photos a song was made with and the one behind its lyric picture: { list: PhotoRef[], background }
-- (packages/shared/src/photos.ts). json, not jsonb, like songs.picture.
alter table songs add column photos json;

-- Slideshow videos made from photos (src/photos/videos.ts). photo_ids: the photos in order, as json.
create table photo_videos (
  id           text primary key,
  user_id      uuid not null references users (id) on delete cascade,
  song_id      text references songs (id) on delete set null,
  photo_ids    json not null,
  status       text not null default 'queued' check (status in ('queued', 'running', 'done', 'failed')),
  progress     smallint not null default 0 check (progress between 0 and 100),
  step         text not null default '',
  error        text,
  url          text,
  duration_ms  integer,
  created_at   timestamptz not null default now(),
  -- Set by the API while it works, like tool_runs.updated_at: an old time means the API stopped.
  updated_at   timestamptz not null default now()
);
create index photo_videos_user_created_idx on photo_videos (user_id, created_at desc);
