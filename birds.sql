-- Bird list. Run once in the Supabase SQL editor (after photos.sql).
create table if not exists bird_sightings (
  owner text not null references members(name),
  bird text not null check (char_length(bird) between 1 and 60),
  seen_at timestamptz not null default now()
);
create unique index if not exists bird_sightings_uniq on bird_sightings (owner, lower(bird));
alter table bird_sightings enable row level security;
revoke all on bird_sightings from anon, authenticated;

create or replace function birds_all(p_token text) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if session_name(p_token) is null then return null; end if;
  return coalesce((select jsonb_object_agg(owner, birds) from (
    select owner, jsonb_agg(bird order by bird) as birds from bird_sightings group by owner) s), '{}'::jsonb);
end $$;

create or replace function bird_set(p_token text, p_bird text, p_seen boolean) returns void
language plpgsql security definer set search_path = public as $$
declare who text := session_name(p_token); b text := btrim(regexp_replace(coalesce(p_bird, ''), '\s+', ' ', 'g'));
begin
  if who is null then raise exception 'denied'; end if;
  if char_length(b) not between 1 and 60 then raise exception 'bad bird'; end if;
  if p_seen then
    if (select count(*) from bird_sightings where owner = who) >= 120 then raise exception 'limit'; end if;
    insert into bird_sightings (owner, bird) values (who, b) on conflict do nothing;
  else
    delete from bird_sightings where owner = who and lower(bird) = lower(b);
  end if;
end $$;

revoke all on function birds_all(text), bird_set(text, text, boolean) from public;
grant execute on function birds_all(text), bird_set(text, text, boolean) to anon;
