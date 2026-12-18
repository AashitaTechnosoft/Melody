-- A line said, not sung: a spoken intro or outro ("[Spoken Intro]").
alter table song_lines add column spoken boolean not null default false;
