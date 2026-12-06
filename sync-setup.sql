create table sync_secret (hash text primary key);
alter table sync_secret enable row level security;
revoke all on sync_secret from anon, authenticated;

create function sync_trip(p_secret text, p_data jsonb) returns void
language plpgsql security definer set search_path = public, extensions as $$
begin
  if not exists (select 1 from sync_secret where hash = encode(digest(coalesce(p_secret, ''), 'sha256'), 'hex')) then
    perform pg_sleep(1);
    raise exception 'denied';
  end if;
  insert into trip values (1, p_data)
  on conflict (id) do update set data = trip.data || excluded.data;
end $$;

revoke all on function sync_trip(text, jsonb) from public;
grant execute on function sync_trip(text, jsonb) to anon;
