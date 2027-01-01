-- Run once in the SQL Editor, after schema.sql. CHANGE THE EMAIL to the barber's login.
create or replace function is_admin() returns boolean language sql stable as
$$ select coalesce(auth.jwt()->>'email','') = 'barber@example.com' $$;

grant select on settings, media to anon, authenticated;
grant insert, update, delete on settings, media to authenticated;
grant select, insert, update, delete on appointments, slots to authenticated;

create policy read_settings on settings for select using (true);
create policy read_media on media for select using (true);
create policy admin_settings on settings for all to authenticated using (is_admin()) with check (is_admin());
create policy admin_media on media for all to authenticated using (is_admin()) with check (is_admin());
create policy admin_appointments on appointments for all to authenticated using (is_admin()) with check (is_admin());
create policy admin_slots on slots for all to authenticated using (is_admin()) with check (is_admin());
create policy admin_files on storage.objects for all to authenticated
  using (bucket_id='media' and is_admin()) with check (bucket_id='media' and is_admin());

-- Customers never read appointments; they only use these two functions.
create or replace function open_slots() returns setof slots
language sql security definer set search_path=public as $$
  select * from slots s where (select booking_enabled from settings where id=1) and s.starts_at > now()
  and not exists (select 1 from appointments a where tstzrange(a.starts_at,a.ends_at) && tstzrange(s.starts_at,s.ends_at))
  order by s.starts_at $$;

create or replace function book_slot(slot bigint, name text, phone text, service text) returns void
language plpgsql security definer set search_path=public as $$
begin
  if coalesce(trim(name),'')='' or coalesce(trim(phone),'')='' then raise exception 'Name and phone required'; end if;
  insert into appointments(customer_name,phone,service,starts_at,ends_at)
  select left(name,80), left(phone,30), left(service,80), starts_at, ends_at from open_slots() where id=slot;
  if not found then raise exception 'That time was just taken'; end if;
end $$;
