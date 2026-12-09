-- The style in the person's own words ("90s Bollywood, soft tabla, female lead"), added to the music
-- prompt after the genre's words. Null: none given (every song made before this).
alter table songs add column style_text text check (char_length(style_text) <= 200);
