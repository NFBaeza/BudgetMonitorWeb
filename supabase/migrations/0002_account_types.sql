-- Split the credit account type into national vs international.
--
-- Account types become: debit | credit_national | credit_international | investment
-- (previously: debit | credit | investment). The split lets the app pick the
-- right statement parser AND know the currency: credit_international cards are in
-- USD, everything else in CLP.
--
-- Run this once in the Supabase SQL editor. It is idempotent-ish: it drops any
-- existing CHECK constraint on accounts that references `type` (names vary across
-- environments), migrates existing rows, then recreates the constraints.

-- 1. Drop any CHECK constraint on accounts that mentions `type` (the old
--    type-whitelist check and the "credit needs a limit" check both do).
do $$
declare c record;
begin
  for c in
    select conname
    from pg_constraint
    where conrelid = 'accounts'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) ilike '%type%'
  loop
    execute format('alter table accounts drop constraint %I', c.conname);
  end loop;
end $$;

-- 2. Migrate existing credit rows to the national variant.
update accounts set type = 'credit_national' where type = 'credit';

-- 3. Recreate the type whitelist.
alter table accounts
  add constraint accounts_type_check
  check (type in ('debit', 'credit_national', 'credit_international', 'investment'));

-- 4. Recreate "credit accounts require a limit" for both credit variants.
alter table accounts
  add constraint accounts_credit_limit_check
  check (type not in ('credit_national', 'credit_international') or "limit" is not null);
