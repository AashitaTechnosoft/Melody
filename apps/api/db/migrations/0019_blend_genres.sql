-- Styles mixed in with the song's main genre (at most two), e.g. {sufiRock,thumri}. The genre stays
-- the main style. Null: none (every song made before this).
alter table songs add column blend_genres text[] check (cardinality(blend_genres) <= 2);
