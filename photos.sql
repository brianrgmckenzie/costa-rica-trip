alter table members add column if not exists can_upload boolean not null default true;
update members set can_upload = false where name = 'Jason';

create table photos (
  id uuid primary key default gen_random_uuid(),
  owner text not null references members(name),
  taken_at timestamptz,
  lat double precision,
  lng double precision,
  note text not null default '',
  thumb text not null,
  full_img text not null,
  created_at timestamptz not null default now()
);
alter table photos enable row level security;
revoke all on photos from anon, authenticated;

create function session_name(p_token text) returns text
language sql security definer set search_path = public, extensions as $$
  select name from sessions
  where token_hash = encode(digest(coalesce(p_token, ''), 'sha256'), 'hex')
    and now() <= '2027-01-10'::timestamptz
$$;
revoke all on function session_name(text) from public, anon, authenticated;

create function photos_list(p_token text) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if session_name(p_token) is null then return null; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'owner', owner, 'taken_at', taken_at,
    'lat', lat, 'lng', lng, 'note', note, 'thumb', thumb) order by coalesce(taken_at, created_at)), '[]'::jsonb) from photos);
end $$;

create function photo_get(p_token text, p_id uuid) returns text
language plpgsql security definer set search_path = public as $$
begin
  if session_name(p_token) is null then return null; end if;
  return (select full_img from photos where id = p_id);
end $$;

create function photo_add(p_token text, p_taken timestamptz, p_lat double precision, p_lng double precision,
                          p_note text, p_thumb text, p_full text) returns uuid
language plpgsql security definer set search_path = public as $$
declare who text := session_name(p_token); new_id uuid;
begin
  if who is null or not (select can_upload from members where name = who) then
    raise exception 'denied';
  end if;
  if p_thumb !~ '^[A-Za-z0-9+/]+=*$' or p_full !~ '^[A-Za-z0-9+/]+=*$' then raise exception 'bad image'; end if;
  if length(p_thumb) > 150000 or length(p_full) > 1500000 then raise exception 'too large'; end if;
  if (select count(*) from photos where owner = who) >= 200 then raise exception 'limit'; end if;
  insert into photos (owner, taken_at, lat, lng, note, thumb, full_img)
    values (who, p_taken, p_lat, p_lng, left(coalesce(p_note, ''), 300), p_thumb, p_full)
    returning id into new_id;
  return new_id;
end $$;

create function photo_delete(p_token text, p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare who text := session_name(p_token);
begin
  if who is null then raise exception 'denied'; end if;
  delete from photos where id = p_id and owner = who;
end $$;

revoke all on function photos_list(text), photo_get(text, uuid),
  photo_add(text, timestamptz, double precision, double precision, text, text, text),
  photo_delete(text, uuid) from public;
grant execute on function photos_list(text), photo_get(text, uuid),
  photo_add(text, timestamptz, double precision, double precision, text, text, text),
  photo_delete(text, uuid) to anon;

create or replace function resume(p_token text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare s_name text;
begin
  if now() > '2027-01-10'::timestamptz then return null; end if;
  select name into s_name from sessions
    where token_hash = encode(digest(coalesce(p_token, ''), 'sha256'), 'hex');
  if s_name is null then return null; end if;
  return jsonb_build_object('name', s_name,
    'can_upload', (select can_upload from members where name = s_name),
    'trip', (select data from trip where id = 1), 'roster', roster());
end $$;

create or replace function login(p_name text, p_code text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare
  m members;
  tok text;
  lock_ts timestamptz;
begin
  if now() > '2027-01-10'::timestamptz then
    return jsonb_build_object('error', 'closed');
  end if;

  select * into m from members where name = p_name for update;
  if not found then
    perform pg_sleep(1);
    return jsonb_build_object('error', 'bad');
  end if;

  if m.locked_until is not null and m.locked_until > now() then
    return jsonb_build_object('error', 'locked', 'until', m.locked_until);
  end if;

  if m.passcode_hash <> crypt(upper(trim(p_code)), m.passcode_hash) then
    update members set
      failed_count = case when failed_count + 1 >= 5 then 0 else failed_count + 1 end,
      locked_until = case when failed_count + 1 >= 5 then now() + interval '5 minutes' else null end
    where name = p_name
    returning locked_until into lock_ts;
    perform pg_sleep(1);
    if lock_ts is not null then
      return jsonb_build_object('error', 'locked', 'until', lock_ts);
    end if;
    return jsonb_build_object('error', 'bad');
  end if;

  update members set login_count = login_count + 1, last_login = now(),
    failed_count = 0, locked_until = null
  where name = p_name;

  tok := encode(gen_random_bytes(24), 'hex');
  insert into sessions (token_hash, name)
    values (encode(digest(tok, 'sha256'), 'hex'), p_name);

  return jsonb_build_object('name', p_name, 'token', tok, 'can_upload', m.can_upload,
    'trip', (select data from trip where id = 1), 'roster', roster());
end $$;
