-- "Continue with Apple / phone / Discord / Facebook / Microsoft": the provider's id for the person (the
-- phone number itself, for phone). Google keeps its own column (users.google_sub, 0014).
create table user_identities (
  provider    text not null,
  subject     text not null,
  user_id     uuid not null references users (id) on delete cascade,
  created_at  timestamptz not null default now(),
  primary key (provider, subject)
);
create index user_identities_user on user_identities (user_id);
