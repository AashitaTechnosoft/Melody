-- "For someone": one person's details, the shayari (tribute) written for them, the song made for them and the
-- recitation of the tribute. id comes from the client. data holds everything except the ids and times (person,
-- photo ids, tribute, recitation, credit). song_id and video_id may point to things deleted since.
-- data is json, not jsonb: jsonb refuses some text people can type (half an emoji, a NUL).
create table dedications (
  user_id     uuid not null references users (id) on delete cascade,
  id          uuid not null,
  data        json not null,
  song_id     text,
  video_id    text,
  created_at  timestamptz not null,
  updated_at  timestamptz not null,
  primary key (user_id, id)
);
create index dedications_user_updated_idx on dedications (user_id, updated_at desc);
