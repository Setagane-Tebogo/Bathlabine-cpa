create table if not exists public.members (
  id text primary key,
  name text not null,
  id_number text not null,
  phone text not null,
  ward text not null,
  paid boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists public.payments (
  id text primary key,
  -- Keep member_id unconstrained so payment history survives member deletion.
  member_id text not null,
  amount numeric(12, 2),
  payment_date date not null,
  note text not null default '',
  reversed boolean not null default false
);

create table if not exists public.member_documents (
  member_id text not null,
  kind text not null check (kind in ('idDoc', 'affidavit', 'letter')),
  name text not null,
  data_url text not null,
  primary key (member_id, kind),
  foreign key (member_id) references public.members(id) on delete cascade
);

create table if not exists public.workspace_members (
  user_id uuid primary key references auth.users(id) on delete cascade,
  role text not null default 'user' check (role in ('admin', 'user'))
);

alter table public.workspace_members
  add column if not exists role text not null default 'user';
do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'workspace_members_role_check'
      and conrelid = 'public.workspace_members'::regclass
  ) then
    alter table public.workspace_members
      add constraint workspace_members_role_check check (role in ('admin', 'user'));
  end if;
end;
$$;

create table if not exists public.workspace_meta (
  id integer primary key check (id = 1),
  revision bigint not null default 0
);
insert into public.workspace_meta(id) values (1) on conflict (id) do nothing;

alter table public.members enable row level security;
alter table public.payments enable row level security;
alter table public.member_documents enable row level security;
alter table public.workspace_members enable row level security;
alter table public.workspace_meta enable row level security;

create or replace function public.is_workspace_member()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.workspace_members
    where user_id = (select auth.uid())
  );
$$;

revoke all on function public.is_workspace_member() from public, anon;
grant execute on function public.is_workspace_member() to authenticated;

drop policy if exists "Members belong to their signed-in owner" on public.members;
drop policy if exists "Workspace members can manage members" on public.members;
create policy "Workspace members can manage members" on public.members
  for all to authenticated
  using (public.is_workspace_member())
  with check (public.is_workspace_member());

drop policy if exists "Payments belong to their signed-in owner" on public.payments;
drop policy if exists "Workspace members can manage payments" on public.payments;
create policy "Workspace members can manage payments" on public.payments
  for all to authenticated
  using (public.is_workspace_member())
  with check (public.is_workspace_member());

drop policy if exists "Documents belong to their signed-in owner" on public.member_documents;
drop policy if exists "Workspace members can manage documents" on public.member_documents;
create policy "Workspace members can manage documents" on public.member_documents
  for all to authenticated
  using (public.is_workspace_member())
  with check (public.is_workspace_member());

revoke all on public.workspace_members from anon, authenticated;
revoke all on public.workspace_meta from anon, authenticated;
grant select on public.workspace_meta to authenticated;
drop policy if exists "Workspace members can read the revision" on public.workspace_meta;
create policy "Workspace members can read the revision" on public.workspace_meta
  for select to authenticated
  using (public.is_workspace_member());

create or replace function public.load_workspace()
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  member_rows jsonb;
  payment_rows jsonb;
  current_revision bigint;
begin
  if auth.uid() is null then
    raise exception 'Sign in is required';
  end if;
  if not public.is_workspace_member() then
    raise exception 'Workspace access has not been granted. Contact the workspace administrator.';
  end if;
  select revision into current_revision from public.workspace_meta where id = 1;

  select coalesce(jsonb_agg(
    jsonb_build_object(
      'key', m.id,
      'name', m.name,
      'idNumber', m.id_number,
      'phone', m.phone,
      'ward', m.ward,
      'paid', m.paid,
      'docs', coalesce((
        select jsonb_object_agg(d.kind, jsonb_build_object('name', d.name, 'data', d.data_url))
        from public.member_documents d
        where d.member_id = m.id
      ), '{}'::jsonb)
    ) order by m.created_at, m.id
  ), '[]'::jsonb)
  into member_rows
  from public.members m;

  select coalesce(jsonb_agg(
    jsonb_build_object(
      'key', p.id,
      'member', p.member_id,
      'amount', p.amount,
      'date', p.payment_date,
      'note', p.note,
      'reversed', p.reversed
    ) order by p.payment_date, p.id
  ), '[]'::jsonb)
  into payment_rows
  from public.payments p;

  return jsonb_build_object('members', member_rows, 'payments', payment_rows, 'revision', current_revision);
end;
$$;

create or replace function public.save_workspace(workspace jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  member_row jsonb;
  payment_row jsonb;
  doc_row record;
  current_revision bigint;
begin
  if auth.uid() is null then
    raise exception 'Sign in is required';
  end if;
  if not public.is_workspace_member() then
    raise exception 'Workspace access has not been granted. Contact the workspace administrator.';
  end if;
  if jsonb_typeof(workspace->'members') is distinct from 'array'
     or jsonb_typeof(workspace->'payments') is distinct from 'array' then
    raise exception 'Invalid workspace data';
  end if;

  select revision into current_revision
  from public.workspace_meta
  where id = 1
  for update;
  if (workspace->>'revision')::bigint is distinct from current_revision then
    raise exception using
      errcode = '40001',
      message = 'Another workspace member saved changes. Reload the page before trying again.';
  end if;

  -- This RPC replaces the complete workspace snapshot; keep a predicate for safe-update checks.
  delete from public.payments where id is not null;
  delete from public.members where id is not null;

  for member_row in select value from jsonb_array_elements(workspace->'members')
  loop
    insert into public.members(id, name, id_number, phone, ward, paid)
    values (
      member_row->>'key',
      member_row->>'name',
      member_row->>'idNumber',
      member_row->>'phone',
      member_row->>'ward',
      coalesce((member_row->>'paid')::boolean, false)
    );

    for doc_row in
      select key as kind, value as document
      from jsonb_each(coalesce(member_row->'docs', '{}'::jsonb))
    loop
      if doc_row.kind not in ('idDoc', 'affidavit', 'letter') then
        raise exception 'Invalid document type';
      end if;
      insert into public.member_documents(member_id, kind, name, data_url)
      values (
        member_row->>'key',
        doc_row.kind,
        doc_row.document->>'name',
        doc_row.document->>'data'
      );
    end loop;
  end loop;

  for payment_row in select value from jsonb_array_elements(workspace->'payments')
  loop
    insert into public.payments(id, member_id, amount, payment_date, note, reversed)
    values (
      payment_row->>'key',
      payment_row->>'member',
      nullif(payment_row->>'amount', 'null')::numeric,
      (payment_row->>'date')::date,
      coalesce(payment_row->>'note', ''),
      coalesce((payment_row->>'reversed')::boolean, false)
    );
  end loop;

  update public.workspace_meta set revision = current_revision + 1 where id = 1;
  return jsonb_build_object('ok', true, 'revision', current_revision + 1);
end;
$$;

revoke all on function public.load_workspace() from public, anon;
revoke all on function public.save_workspace(jsonb) from public, anon;
grant execute on function public.load_workspace() to authenticated;
grant execute on function public.save_workspace(jsonb) to authenticated;

revoke all on public.members, public.payments, public.member_documents from anon;
grant select, insert, update, delete on public.members, public.payments, public.member_documents to authenticated;
