-- An own-voice song made while the GPU box is off waits for it (Seed-VC runs only there).
alter table jobs drop constraint jobs_step_check;
alter table jobs add constraint jobs_step_check check (step in (
  'downloading', 'waiting_for_gpu', 'composing', 'recording_voices', 'splitting_parts', 'converting_voice', 'done'));
