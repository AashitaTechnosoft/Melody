-- When each photo was taken (packages/shared/src/photo-age.ts): "YYYY", "YYYY-MM-DD" or with the time,
-- from the camera's EXIF record or the AI's guess, so a video can show someone's photos oldest first.
alter table photos
  add column taken_at text,
  add column taken_from text check (taken_from in ('camera', 'ai'));
