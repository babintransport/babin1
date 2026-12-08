-- Migrare 009: „Curse & Calendar" – jurnal zilnic al șoferului + istoric complet al modificărilor
-- Cere migrarea 005 (funcția public.is_admin()) rulată înainte.
-- Aditivă: nu șterge date. Poate fi rulată de mai multe ori.
--
--  public.shift_runs         – înregistrările șoferilor (o înregistrare pe zi pentru fiecare șofer)
--  public.shift_run_history  – istoricul modificărilor, scris DOAR de trigger; vizibil DOAR administratorilor
--
-- first_written_at = coloana created_at (nu se poate modifica niciodată)

-- ============ 1. Tabelul principal ============
create table if not exists public.shift_runs (
  id                  uuid primary key default gen_random_uuid(),
  user_id             uuid not null default auth.uid() references public.users(id) on delete cascade,
  run_date            date not null,
  location            text not null check (char_length(btrim(location)) between 1 and 120),
  shift_code          text not null check (char_length(btrim(shift_code)) between 1 and 40),
  packages_delivered  integer not null check (packages_delivered >= 0),
  notes               text check (notes is null or char_length(notes) <= 2000),
  created_at          timestamptz not null default now(),     -- prima scriere (first_written_at)
  updated_at          timestamptz not null default now(),
  last_changed_at     timestamptz,                            -- ultima modificare reală a valorilor
  edit_count          integer not null default 0,             -- de câte ori s-au schimbat valorile
  constraint shift_runs_one_per_day unique (user_id, run_date)
);
create index if not exists shift_runs_date_idx on public.shift_runs (run_date desc);
create index if not exists shift_runs_user_idx on public.shift_runs (user_id, run_date desc);

-- ============ 2. Istoricul modificărilor ============
create table if not exists public.shift_run_history (
  id                bigint generated always as identity primary key,
  run_id            uuid not null,        -- fără cheie externă: istoricul rămâne chiar dacă înregistrarea dispare
  owner_id          uuid not null,        -- șoferul căruia îi aparține înregistrarea
  changed_at        timestamptz not null default now(),
  changed_by        uuid,
  changed_by_email  text,
  action            text not null check (action in ('INSERT', 'UPDATE', 'DELETE')),
  old_data          jsonb,                -- valorile dinainte
  new_data          jsonb,                -- valorile după
  changed_fields    text[]                -- câmpurile schimbate (la UPDATE)
);
create index if not exists shift_run_history_run_idx on public.shift_run_history (run_id, changed_at);
create index if not exists shift_run_history_owner_idx on public.shift_run_history (owner_id, changed_at desc);

-- ============ 3. Logica de protecție a înregistrărilor ============
-- (ignorată când nu există utilizator autentificat, adică din SQL Editor)
create or replace function public.shift_runs_guard()
returns trigger language plpgsql security definer set search_path = public as $$
declare adm boolean;
begin
  if auth.uid() is null then return new; end if;
  adm := public.is_admin();

  new.location := btrim(new.location);
  new.shift_code := btrim(new.shift_code);
  new.notes := nullif(btrim(coalesce(new.notes, '')), '');

  if tg_op = 'INSERT' then
    if not adm then new.user_id := auth.uid(); end if;
    new.created_at := now();
    new.updated_at := now();
    new.last_changed_at := null;
    new.edit_count := 0;
  else
    new.id := old.id;
    new.user_id := old.user_id;
    new.created_at := old.created_at;              -- prima scriere nu se poate falsifica
    if (new.run_date, new.location, new.shift_code, new.packages_delivered, new.notes)
       is distinct from (old.run_date, old.location, old.shift_code, old.packages_delivered, old.notes) then
      new.edit_count := old.edit_count + 1;
      new.last_changed_at := now();
      new.updated_at := now();
    else
      new.edit_count := old.edit_count;
      new.last_changed_at := old.last_changed_at;
      new.updated_at := old.updated_at;
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists shift_runs_guard_trg on public.shift_runs;
create trigger shift_runs_guard_trg before insert or update on public.shift_runs
  for each row execute function public.shift_runs_guard();

-- ============ 4. Audit automat în shift_run_history ============
create or replace function public.shift_runs_audit()
returns trigger language plpgsql security definer set search_path = public as $$
declare o jsonb; n jsonb; fields text[]; mail text;
begin
  select email into mail from public.users where id = auth.uid();

  if tg_op = 'DELETE' then
    insert into public.shift_run_history (run_id, owner_id, changed_by, changed_by_email, action, old_data)
    values (old.id, old.user_id, auth.uid(), mail, 'DELETE',
            jsonb_build_object('run_date', old.run_date, 'location', old.location, 'shift_code', old.shift_code,
                               'packages_delivered', old.packages_delivered, 'notes', old.notes));
    return old;
  end if;

  n := jsonb_build_object('run_date', new.run_date, 'location', new.location, 'shift_code', new.shift_code,
                          'packages_delivered', new.packages_delivered, 'notes', new.notes);

  if tg_op = 'INSERT' then
    insert into public.shift_run_history (run_id, owner_id, changed_at, changed_by, changed_by_email, action, new_data)
    values (new.id, new.user_id, new.created_at, auth.uid(), mail, 'INSERT', n);
  else
    o := jsonb_build_object('run_date', old.run_date, 'location', old.location, 'shift_code', old.shift_code,
                            'packages_delivered', old.packages_delivered, 'notes', old.notes);
    select array_agg(k order by k) into fields
    from jsonb_object_keys(n) as k
    where (n -> k) is distinct from (o -> k);
    if fields is not null then
      insert into public.shift_run_history (run_id, owner_id, changed_at, changed_by, changed_by_email, action, old_data, new_data, changed_fields)
      values (new.id, new.user_id, now(), auth.uid(), mail, 'UPDATE', o, n, fields);
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists shift_runs_audit_trg on public.shift_runs;
create trigger shift_runs_audit_trg after insert or update or delete on public.shift_runs
  for each row execute function public.shift_runs_audit();

-- ============ 5. Securitate (RLS) ============
alter table public.shift_runs enable row level security;
alter table public.shift_run_history enable row level security;

-- Înregistrări: fiecare șofer vede, adaugă și modifică DOAR ale lui; administratorul le vede și le gestionează pe toate.
-- Șoferii nu pot șterge înregistrări.
drop policy if exists shift_runs_driver_select on public.shift_runs;
create policy shift_runs_driver_select on public.shift_runs for select to authenticated
  using (user_id = auth.uid());

drop policy if exists shift_runs_driver_insert on public.shift_runs;
create policy shift_runs_driver_insert on public.shift_runs for insert to authenticated
  with check (user_id = auth.uid());

drop policy if exists shift_runs_driver_update on public.shift_runs;
create policy shift_runs_driver_update on public.shift_runs for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists shift_runs_admin on public.shift_runs;
create policy shift_runs_admin on public.shift_runs for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- Istoric: doar administratorul îl poate citi; nimeni nu îl poate scrie, modifica sau șterge din aplicație.
drop policy if exists shift_run_history_admin_select on public.shift_run_history;
create policy shift_run_history_admin_select on public.shift_run_history for select to authenticated
  using (public.is_admin());

revoke all on public.shift_runs from anon;
revoke all on public.shift_run_history from anon, authenticated;
grant select, insert, update, delete on public.shift_runs to authenticated;
grant select on public.shift_run_history to authenticated;
