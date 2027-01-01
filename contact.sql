-- Run once: lets the contact field hold up to 80 characters
create or replace function book_slot(slot bigint, name text, phone text, service text) returns void
language plpgsql security definer set search_path=public as $$
begin
  if coalesce(trim(name),'')='' or coalesce(trim(phone),'')='' then raise exception 'Name and contact info required'; end if;
  insert into appointments(customer_name,phone,service,starts_at,ends_at)
  select left(name,80), left(phone,80), left(service,80), starts_at, ends_at from open_slots() where id=slot;
  if not found then raise exception 'That time was just taken'; end if;
end $$;
