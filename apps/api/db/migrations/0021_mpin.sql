-- MPIN: 6 digits a person sets after an email-code sign-in, then signs in with instead of a code.
-- Scrypt hash like password_hash, but its own column: the password login must never take an MPIN.
-- pin_failures: wrong MPINs in a row; 5 lock it until a new MPIN is set.
alter table users add column pin_hash text, add column pin_failures integer not null default 0;
-- Until when this session may set an MPIN (30 minutes after an email-code sign-in). Null: never.
alter table sessions add column pin_setup_until timestamptz;
