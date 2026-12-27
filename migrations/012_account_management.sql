-- Migrare 012: blocarea/ștergerea conturilor din aplicație + actualizarea automată a kilometrajului vehiculului
-- Cere migrările 005 (securitate) și 008 (kilometraj zilnic) rulate înainte.
-- Aditivă: nu șterge date. Poate fi rulată de mai multe ori.

-- ============ 1. Blocarea și ștergerea conturilor (doar administratori) ============
alter table public.users add column if not exists is_blocked boolean not null default false;
alter table public.users add column if not exists blocked_at timestamptz;

-- conturile blocate înainte cu scriptul „dezactiveaza_utilizator.sql” apar și ele ca blocate
update public.users u set is_blocked = true, blocked_at = coalesce(u.blocked_at, now())
from auth.users a
where a.id = u.id and a.banned_until is not null and a.banned_until > now() and not u.is_blocked;

create or replace function public.admin_set_user_blocked(p_user uuid, p_blocked boolean)
returns void language plpgsql security definer set search_path = public, auth as $$
declare target_role text;
begin
  if not public.is_admin() then raise exception 'Doar administratorii pot bloca conturi.'; end if;
  if p_user = auth.uid() then raise exception 'Nu îți poți bloca propriul cont.'; end if;
  select role into target_role from public.users where id = p_user;
  if target_role is null then raise exception 'Utilizatorul nu există.'; end if;
  if target_role in ('admin', 'super_admin') and not public.has_role(array['super_admin']) then
    raise exception 'Doar Super Administratorul poate bloca un administrator.';
  end if;

  update auth.users
  set banned_until = case when p_blocked then now() + interval '876000 hours' else null end, updated_at = now()
  where id = p_user;
  if p_blocked then delete from auth.sessions where user_id = p_user; end if;   -- deconectat imediat de pe toate dispozitivele

  update public.users
  set is_blocked = p_blocked, blocked_at = case when p_blocked then now() else null end
  where id = p_user;
end;
$$;

-- Ștergere definitivă: șterge contul și TOATE datele introduse de el (alimentări, defecțiuni, istoric, mesaje etc.)
create or replace function public.admin_delete_user(p_user uuid)
returns void language plpgsql security definer set search_path = public, auth as $$
declare target_role text; t record;
begin
  if not public.is_admin() then raise exception 'Doar administratorii pot șterge conturi.'; end if;
  if p_user = auth.uid() then raise exception 'Nu îți poți șterge propriul cont.'; end if;
  select role into target_role from public.users where id = p_user;
  if target_role is null then raise exception 'Utilizatorul nu există.'; end if;
  if target_role in ('admin', 'super_admin') then
    if not public.has_role(array['super_admin']) then raise exception 'Doar Super Administratorul poate șterge un administrator.'; end if;
    if (select count(*) from public.users where role in ('admin', 'super_admin')) <= 1 then
      raise exception 'Nu poți șterge ultimul administrator.';
    end if;
  end if;

  for t in
    select * from (values
      ('fuel_logs', 'user_id'), ('defects', 'reported_by'), ('driver_history', 'user_id'),
      ('group_chat', 'user_id'), ('vehicle_checks', 'user_id'), ('driver_documents', 'user_id'),
      ('login_events', 'user_id')
    ) as x(tbl, col)
  loop
    if to_regclass('public.' || t.tbl) is not null then
      execute format('delete from public.%I where %I = $1', t.tbl, t.col) using p_user;
    end if;
  end loop;

  delete from auth.users where id = p_user;      -- se șterg automat și profilul, kilometrajul zilnic, mesajele private, calendarul etc.
end;
$$;

revoke all on function public.admin_set_user_blocked(uuid, boolean) from public, anon;
revoke all on function public.admin_delete_user(uuid) from public, anon;
grant execute on function public.admin_set_user_blocked(uuid, boolean) to authenticated;
grant execute on function public.admin_delete_user(uuid) to authenticated;

-- ============ 2. Kilometrajul vehiculului se actualizează automat din kilometrajul zilnic al șoferilor ============
alter table public.vehicles add column if not exists km_updated_at timestamptz;
alter table public.vehicles add column if not exists km_source text;          -- de unde provine ultimul kilometraj
alter table public.daily_km add column if not exists km_note text;            -- avertisment pentru valori suspecte

-- Regula: se acceptă valorile care nu scad kilometrajul vehiculului și nu sar cu peste 5.000 km.
-- Valorile suspecte (sub kilometrajul curent sau cu salt mare) NU modifică vehiculul și sunt marcate cu o notă.
create or replace function public.daily_km_check(p_vehicle uuid, p_km integer)
returns text language plpgsql stable security definer set search_path = public as $$
declare cur integer;
begin
  select current_km into cur from public.vehicles where id = p_vehicle;
  if cur is null or p_km = cur then return null; end if;
  if p_km < cur then return 'Sub kilometrajul vehiculului (' || cur || ' km): vehiculul nu a fost actualizat'; end if;
  if p_km - cur > 5000 then return 'Salt neobișnuit (+' || (p_km - cur) || ' km): vehiculul nu a fost actualizat'; end if;
  return null;
end;
$$;

create or replace function public.daily_km_note()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' or new.start_km is distinct from old.start_km or new.end_km is distinct from old.end_km then
    new.km_note := public.daily_km_check(new.vehicle_id, coalesce(new.end_km, new.start_km));
  end if;
  return new;
end;
$$;

drop trigger if exists daily_km_note_trg on public.daily_km;
create trigger daily_km_note_trg before insert or update on public.daily_km
  for each row execute function public.daily_km_note();

create or replace function public.daily_km_apply_to_vehicle()
returns trigger language plpgsql security definer set search_path = public as $$
declare v integer; mail text;
begin
  if new.km_note is not null then return new; end if;
  v := coalesce(new.end_km, new.start_km);
  select email into mail from public.users where id = new.user_id;
  update public.vehicles
  set current_km = v, km_updated_at = now(), km_source = 'Kilometraj zilnic · ' || split_part(coalesce(mail, ''), '@', 1)
  where id = new.vehicle_id and (current_km is null or v > current_km);
  return new;
end;
$$;

drop trigger if exists daily_km_vehicle_sync_trg on public.daily_km;
create trigger daily_km_vehicle_sync_trg after insert or update of start_km, end_km on public.daily_km
  for each row execute function public.daily_km_apply_to_vehicle();

-- Alimentările (Tankbuch) ridică și ele kilometrajul, cu sursa afișată
create or replace function public.update_vehicle_km()
returns trigger language plpgsql security definer set search_path = public as $$
declare mail text;
begin
  select email into mail from public.users where id = new.user_id;
  update public.vehicles
  set current_km = new.kilometers, km_updated_at = now(), km_source = 'Alimentare · ' || split_part(coalesce(mail, ''), '@', 1)
  where id = new.vehicle_id and (current_km is null or new.kilometers > current_km);
  return new;
end;
$$;

drop trigger if exists fuel_log_updates_km on public.fuel_logs;
create trigger fuel_log_updates_km after insert on public.fuel_logs
  for each row execute function public.update_vehicle_km();

-- Aducem vehiculele la zi, o singură dată, cu ultimul kilometraj raportat de șoferi (aceeași regulă de siguranță)
update public.vehicles v
set current_km = x.km, km_updated_at = now(), km_source = 'Kilometraj zilnic · actualizare inițială'
from (
  select distinct on (vehicle_id) vehicle_id, coalesce(end_km, start_km) as km
  from public.daily_km
  order by vehicle_id, work_date desc, created_at desc
) x
where x.vehicle_id = v.id and (v.current_km is null or (x.km > v.current_km and x.km - v.current_km <= 5000));
