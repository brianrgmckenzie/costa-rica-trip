-- Photo competition checklist. Run once in the Supabase SQL editor (after photos.sql).
create table if not exists checklist (
  owner text not null references members(name),
  category text not null check (char_length(category) between 1 and 60),
  done_at timestamptz not null default now(),
  primary key (owner, category)
);
alter table checklist enable row level security;
revoke all on checklist from anon, authenticated;

-- Everyone signed in can read everyone's ticks.
create or replace function checklist_all(p_token text) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if session_name(p_token) is null then return null; end if;
  return coalesce((select jsonb_object_agg(owner, cats) from (
    select owner, jsonb_agg(category order by category) as cats from checklist group by owner) s), '{}'::jsonb);
end $$;

-- Only the signed-in person can change their own ticks.
create or replace function checklist_set(p_token text, p_cat text, p_done boolean) returns void
language plpgsql security definer set search_path = public as $$
declare who text := session_name(p_token);
begin
  if who is null or not (select can_upload from members where name = who) then
    raise exception 'denied';
  end if;
  if p_cat is null or char_length(p_cat) not between 1 and 60 then raise exception 'bad category'; end if;
  if p_done then
    if (select count(*) from checklist where owner = who) >= 50 then raise exception 'limit'; end if;
    insert into checklist (owner, category) values (who, p_cat) on conflict do nothing;
  else
    delete from checklist where owner = who and category = p_cat;
  end if;
end $$;

revoke all on function checklist_all(text), checklist_set(text, text, boolean) from public;
grant execute on function checklist_all(text), checklist_set(text, text, boolean) to anon;
