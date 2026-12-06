create extension if not exists pgcrypto with schema extensions;

create table members (
  name text primary key,
  passcode_hash text not null,
  login_count int not null default 0,
  last_login timestamptz,
  failed_count int not null default 0,
  locked_until timestamptz
);
create table sessions (
  token_hash text primary key,
  name text not null references members(name),
  created_at timestamptz not null default now()
);
create table trip (id int primary key check (id = 1), data jsonb not null);

alter table members enable row level security;
alter table sessions enable row level security;
alter table trip enable row level security;
revoke all on members, sessions, trip from anon, authenticated;

create function roster() returns jsonb
language sql security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'name', name, 'last_login', last_login, 'login_count', login_count) order by name), '[]'::jsonb)
  from members
$$;

create function login(p_name text, p_code text) returns jsonb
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

  return jsonb_build_object('name', p_name, 'token', tok,
    'trip', (select data from trip where id = 1), 'roster', roster());
end $$;

create function resume(p_token text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare s_name text;
begin
  if now() > '2027-01-10'::timestamptz then return null; end if;
  select name into s_name from sessions
    where token_hash = encode(digest(coalesce(p_token, ''), 'sha256'), 'hex');
  if s_name is null then return null; end if;
  return jsonb_build_object('name', s_name,
    'trip', (select data from trip where id = 1), 'roster', roster());
end $$;

create function logout(p_token text) returns void
language sql security definer set search_path = public, extensions as $$
  delete from sessions where token_hash = encode(digest(coalesce(p_token, ''), 'sha256'), 'hex')
$$;

revoke all on function roster() from public, anon, authenticated;
revoke all on function login(text, text) from public;
revoke all on function resume(text) from public;
revoke all on function logout(text) from public;
grant execute on function login(text, text) to anon;
grant execute on function resume(text) to anon;
grant execute on function logout(text) to anon;
