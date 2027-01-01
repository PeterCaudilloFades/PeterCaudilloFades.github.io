-- Run once. Completed appointments stay saved but no longer block their time.
alter table appointments add column if not exists completed boolean not null default false;
alter table appointments drop constraint if exists appointments_tstzrange_excl;
alter table appointments add constraint appointments_tstzrange_excl
  exclude using gist (tstzrange(starts_at, ends_at) with &&) where (not completed);

create or replace function open_slots() returns setof slots
language sql security definer set search_path=public as $$
  select * from slots s where (select booking_enabled from settings where id=1) and s.starts_at > now()
  and not exists (select 1 from appointments a where not a.completed
    and tstzrange(a.starts_at,a.ends_at) && tstzrange(s.starts_at,s.ends_at))
  order by s.starts_at $$;
