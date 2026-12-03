-- Migrare 008: vehicul atribuit șoferului + Kilometraj zilnic (dimineața / seara, blocat după salvare)
-- Cere migrarea 005 (securitate) rulată înainte.
-- Aditivă: nu șterge date. Poate fi rulată de mai multe ori.

-- 1) Vehiculul atribuit de administrator
alter table public.users
  add column if not exists assigned_vehicle_id uuid references public.vehicles(id) on delete set null;

-- 2) Șoferul (rol „employee") folosește automat vehiculul atribuit, indiferent ce trimite aplicația.
--    Dacă nu are vehicul atribuit, înregistrarea este refuzată.
create or replace function public.force_assigned_vehicle()
returns trigger language plpgsql security definer set search_path = public as $$
declare r text; a uuid;
begin
  select role, assigned_vehicle_id into r, a from public.users where id = auth.uid();
  if r = 'employee' then
    if a is null then
      raise exception 'Nu ai un vehicul atribuit. Cere administratorului să ți-l atribuie.';
    end if;
    new.vehicle_id := a;
  end if;
  return new;
end;
$$;

drop trigger if exists fuel_force_vehicle on public.fuel_logs;
create trigger fuel_force_vehicle before insert on public.fuel_logs
  for each row execute function public.force_assigned_vehicle();

-- 3) Kilometraj zilnic
create table if not exists public.daily_km (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null default auth.uid() references public.users(id) on delete cascade,
  vehicle_id     uuid not null references public.vehicles(id) on delete cascade,
  work_date      date not null default ((now() at time zone 'Europe/Berlin')::date),
  start_km       integer not null check (start_km >= 0),
  start_at       timestamptz not null default now(),
  start_comment  text,
  end_km         integer check (end_km is null or end_km >= 0),
  end_at         timestamptz,
  end_comment    text,
  distance_km    integer generated always as (end_km - start_km) stored,   -- calculat automat
  created_at     timestamptz not null default now(),
  constraint daily_km_end_ge_start check (end_km is null or end_km >= start_km),
  constraint daily_km_one_per_day unique (user_id, work_date)
);
create index if not exists daily_km_date_idx on public.daily_km (work_date desc);
create index if not exists daily_km_vehicle_idx on public.daily_km (vehicle_id, work_date desc);

alter table public.daily_km enable row level security;

drop policy if exists daily_km_select on public.daily_km;
create policy daily_km_select on public.daily_km for select to authenticated
  using (user_id = auth.uid() or public.has_role(array['admin', 'super_admin', 'manager']));

drop policy if exists daily_km_insert on public.daily_km;
create policy daily_km_insert on public.daily_km for insert to authenticated
  with check (user_id = auth.uid());

drop policy if exists daily_km_update on public.daily_km;
create policy daily_km_update on public.daily_km for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists daily_km_admin on public.daily_km;
create policy daily_km_admin on public.daily_km for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

grant select, insert, update, delete on public.daily_km to authenticated;

-- Reguli de blocare pentru șofer:
--  * la început: data, ora și vehiculul se setează pe server; kilometrajul de seară rămâne gol
--  * la sfârșit: se poate completa O SINGURĂ DATĂ doar kilometrajul și comentariul de seară
--  * după ce a fost închisă, tura nu mai poate fi modificată (administratorul poate corecta, cu urmă în Audit)
create or replace function public.daily_km_guard()
returns trigger language plpgsql security definer set search_path = public as $$
declare r text;
begin
  select role into r from public.users where id = auth.uid();
  if r is distinct from 'employee' then return new; end if;

  if tg_op = 'INSERT' then
    new.user_id := auth.uid();
    new.work_date := (now() at time zone 'Europe/Berlin')::date;
    new.start_at := now();
    new.end_km := null; new.end_at := null; new.end_comment := null;
  else
    if old.end_km is not null then
      raise exception 'Tura a fost închisă și nu mai poate fi modificată.';
    end if;
    new.user_id := old.user_id;
    new.vehicle_id := old.vehicle_id;
    new.work_date := old.work_date;
    new.start_km := old.start_km;
    new.start_at := old.start_at;
    new.start_comment := old.start_comment;
    if new.end_km is null then
      raise exception 'Introdu kilometrajul de seară.';
    end if;
    new.end_at := now();
  end if;
  return new;
end;
$$;

drop trigger if exists daily_km_guard_trg on public.daily_km;
create trigger daily_km_guard_trg before insert or update on public.daily_km
  for each row execute function public.daily_km_guard();

drop trigger if exists daily_km_vehicle_trg on public.daily_km;
create trigger daily_km_vehicle_trg before insert on public.daily_km
  for each row execute function public.force_assigned_vehicle();

-- Audit
drop trigger if exists audit_daily_km on public.daily_km;
create trigger audit_daily_km after insert or update or delete on public.daily_km
  for each row execute function public.audit_trigger();
