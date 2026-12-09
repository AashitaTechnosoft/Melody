-- Signing in with a 6-digit code sent by email. One live code per email: a new code replaces the old
-- one. Only sha256(email:code) is kept. The code works for 10 minutes, once, and is gone after 5 wrong
-- tries (the API's limits; see src/email-code.ts).
create table email_codes (
  email       citext primary key,
  code_hash   text not null,
  expires_at  timestamptz not null,
  tries       integer not null default 0,
  created_at  timestamptz not null default now()
);
create index email_codes_expiry on email_codes (expires_at);
