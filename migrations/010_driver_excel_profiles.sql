-- Migrare 010: Profiluri Șoferi pentru fișa de pontaj Excel (pagina „Foaie Pontaj Excel")
-- Cere migrarea 005 (funcția public.is_admin()) rulată înainte.
-- Aditivă: nu șterge date. Poate fi rulată de mai multe ori.
-- Tabelul conține nume și adrese: este vizibil și modificabil DOAR de administratori (RLS).

create table if not exists public.driver_excel_profiles (
  id              uuid primary key default gen_random_uuid(),
  label           text not null check (char_length(btrim(label)) between 1 and 80),           -- nume scurt (ex. Sterbina)
  employee_text   text not null check (char_length(btrim(employee_text)) between 1 and 300),  -- textul din „Mitarbeiter: Name, Adresse"
  personal_number text check (personal_number is null or char_length(personal_number) <= 20), -- „Pers.-Nr."
  user_id         uuid references public.users(id) on delete set null,                       -- cont din aplicație (opțional)
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

-- etichete unice, fără deosebire între litere mari și mici
create unique index if not exists driver_excel_profiles_label_uq on public.driver_excel_profiles (lower(btrim(label)));

alter table public.driver_excel_profiles enable row level security;

drop policy if exists driver_excel_profiles_admin on public.driver_excel_profiles;
create policy driver_excel_profiles_admin on public.driver_excel_profiles for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

revoke all on public.driver_excel_profiles from anon;
grant select, insert, update, delete on public.driver_excel_profiles to authenticated;
