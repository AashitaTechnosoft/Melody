-- Simple sign-in: Google, passkeys and emailed codes next to email + password, and a count of every
-- sign-up and sign-in (auth_events, shown on the admin page).

-- An account no longer needs a password (Google, emailed code) or even an email (passkey only).
alter table users drop constraint if exists users_check;

-- The Google account's id ("sub"): the email can change on Google's side, the sub never does.
alter table users add column if not exists google_sub text unique;

create table if not exists passkeys (
  id            text primary key,                -- credential id, base64url
  user_id       uuid not null references users(id) on delete cascade,
  public_key    bytea not null,
  counter       bigint not null default 0,
  transports    text[] not null default '{}',
  created_at    timestamptz not null default now(),
  last_used_at  timestamptz
);
create index if not exists passkeys_user on passkeys (user_id);

-- One live sign-in code per email; only its hash is kept.
create table if not exists email_codes (
  email       citext primary key,
  code_hash   text not null,
  expires_at  timestamptz not null,
  attempts    integer not null default 0
);

-- A passkey challenge, used once. user_id: adding a passkey to that account.
create table if not exists auth_challenges (
  id          text primary key,
  challenge   text not null,
  user_id     uuid references users(id) on delete cascade,
  expires_at  timestamptz not null
);

create table if not exists auth_events (
  id          bigserial primary key,
  user_id     uuid references users(id) on delete set null,
  kind        text not null check (kind in ('signup', 'signin', 'guest')),
  method      text not null check (method in ('password', 'google', 'email_code', 'passkey', 'guest')),
  created_at  timestamptz not null default now()
);
create index if not exists auth_events_created on auth_events (created_at);

-- Proven by Google or an emailed code. Password sign-ups never proved theirs: the first proven
-- sign-in to such an account drops its password and its other sessions (see Repo.markEmailVerified),
-- so whoever made it with someone else's email loses it to the email's owner.
alter table users add column if not exists email_verified boolean not null default false;
