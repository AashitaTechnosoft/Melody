-- The person's own lyrics, sung exactly as written: no AI rewrites, and takes that leave words out are sung again.
alter table songs add column lyrics_locked boolean not null default false;
