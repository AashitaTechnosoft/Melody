-- Accounts made with a passkey only (fingerprint, face or device PIN), with no email: email and
-- password_hash are both null. Guests already had no email; now a full account may have none either.
-- (0001's "email and password" check was dropped in 0014; this drops 0014's "account has an email".)
alter table users drop constraint if exists users_account_has_email;

-- Just in case a database still has 0001's unnamed check (normally users_check), drop any check on
-- users that still requires an email or a password.
do $$
declare c text;
begin
  for c in
    select conname from pg_constraint
     where conrelid = 'users'::regclass and contype = 'c'
       and (pg_get_constraintdef(oid) like '%email IS NOT NULL%' or pg_get_constraintdef(oid) like '%password_hash IS NOT NULL%')
  loop
    execute format('alter table users drop constraint %I', c);
  end loop;
end $$;
