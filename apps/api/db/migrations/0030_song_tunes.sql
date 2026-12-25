-- Other tunes of a song: music made for it that isn't the one it plays now. Either made in the background
-- as an alternative, or kept when the music was made again. data holds the audio URLs and what belongs to
-- that music (lines with their times, bpm, key, style); null while it is being made. updated_at is the
-- heartbeat of one being made. (0027-0029 are on the lyric-video-points branch.)
-- data is json, not jsonb: jsonb refuses some text people can type (half an emoji, a NUL).
create table song_tunes (
  id          uuid primary key,
  user_id     uuid not null references users (id) on delete cascade,
  song_id     text not null references songs (id) on delete cascade,
  status      text not null check (status in ('making', 'ready', 'failed')),
  data        json,
  created_at  timestamptz not null,
  updated_at  timestamptz not null
);
create index song_tunes_song_idx on song_tunes (song_id, created_at desc);
create unique index song_tunes_one_making_per_song on song_tunes (song_id) where status = 'making';
