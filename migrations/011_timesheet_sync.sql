-- Migrare 011: Sincronizare „Foaie Pontaj Excel" între dispozitive (calculator, telefon)
-- Cere migrările 005 (is_admin) și 010 (driver_excel_profiles) rulate înainte.
-- Aditivă: nu șterge date. Poate fi rulată de mai multe ori.
-- Tot conținutul este accesibil DOAR administratorilor (RLS).
--
--   timesheet_settings  – șablonul Excel (fișierul stă în Storage) și orele implicite; un singur rând
--   timesheet_days      – orele introduse (Beginn/Pause/Ende), câte un rând pe profil și zi
--   timesheet_months    – „Stunden soll" pe profil și lună

create table if not exists public.timesheet_settings (
  id                    text primary key default 'main' check (id = 'main'),
  template_name         text,
  template_size         integer,
  template_path         text,                       -- cale în bucket-ul „timesheet-files"
  template_updated_at   timestamptz,
  defaults              jsonb not null default '{"b":"08:00","p":"30","e":"17:00"}'::jsonb,
  updated_at            timestamptz not null default now(),
  updated_by            uuid default auth.uid()
);
insert into public.timesheet_settings (id) values ('main') on conflict (id) do nothing;

create table if not exists public.timesheet_days (
  profile_id   uuid not null references public.driver_excel_profiles(id) on delete cascade,
  work_date    date not null,
  begin_txt    text,                                -- ex. 08:30
  pause_txt    text,                                -- minute, ex. 30
  end_txt      text,                                -- ex. 17:00
  updated_at   timestamptz not null default now(),
  updated_by   uuid default auth.uid(),
  primary key (profile_id, work_date)
);

create table if not exists public.timesheet_months (
  profile_id   uuid not null references public.driver_excel_profiles(id) on delete cascade,
  month_start  date not null,                       -- prima zi a lunii
  soll         numeric(6, 2),
  updated_at   timestamptz not null default now(),
  updated_by   uuid default auth.uid(),
  primary key (profile_id, month_start)
);

create or replace function public.timesheet_touch()
returns trigger language plpgsql as $$
begin
  new.updated_at := now();
  new.updated_by := auth.uid();
  return new;
end;
$$;

do $$ declare t text; begin
  foreach t in array array['timesheet_settings', 'timesheet_days', 'timesheet_months'] loop
    execute format('drop trigger if exists %I on public.%I', t || '_touch', t);
    execute format('create trigger %I before insert or update on public.%I for each row execute function public.timesheet_touch()', t || '_touch', t);
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists %I on public.%I', t || '_admin', t);
    execute format('create policy %I on public.%I for all to authenticated using (public.is_admin()) with check (public.is_admin())', t || '_admin', t);
    execute format('revoke all on public.%I from anon', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
  end loop;
end $$;

-- Fișierul șablon: bucket privat, doar administratorii
insert into storage.buckets (id, name, public) values ('timesheet-files', 'timesheet-files', false)
on conflict (id) do nothing;

drop policy if exists "timesheet_files_admin" on storage.objects;
create policy "timesheet_files_admin" on storage.objects for all to authenticated
  using (bucket_id = 'timesheet-files' and public.is_admin())
  with check (bucket_id = 'timesheet-files' and public.is_admin());

-- Actualizare în timp real între dispozitive
do $$ declare t text; begin
  foreach t in array array['timesheet_settings', 'timesheet_days'] loop
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;
