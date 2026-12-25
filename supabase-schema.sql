-- =====================================================================
-- Delta Medical Center & Mother and Child Hospital
-- Supabase SQL Schema, RLS Policies, Atomic Serial RPCs & Realtime
-- Safe to run repeatedly in Supabase Dashboard -> SQL Editor
-- =====================================================================

-- =====================================================================
-- 0. Clinic Staff Allowlist & Authorization Helper (Zero-Lockout Safe)
-- Prevents random signed-up Auth accounts from accessing patient PII,
-- doctor management, or doctor-photos storage.
-- =====================================================================

create table if not exists public.staff_users (
  user_id uuid primary key references auth.users(id) on delete cascade,
  email text,
  role text not null default 'reception'
    check (role in ('admin', 'reception')),
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

alter table public.staff_users enable row level security;

-- Auto-seed existing Supabase Auth users as Director/Admin ('admin') so current
-- accounts are NEVER locked out when running this migration.
-- To add a Reception-only staff account later:
--   insert into public.staff_users (user_id, email, role, is_active)
--   values ('<auth-user-uuid>', 'desk@deltamedical.com', 'reception', true)
--   on conflict (user_id) do update set role = excluded.role, is_active = excluded.is_active;
insert into public.staff_users (user_id, email, role, is_active)
select u.id, u.email, 'admin', true
from auth.users u
on conflict (user_id) do nothing;

-- Staff can only read their own allowlist entry; no public/anon access
drop policy if exists "Staff can read own staff_users row" on public.staff_users;
create policy "Staff can read own staff_users row"
  on public.staff_users
  for select
  to authenticated
  using (user_id = auth.uid());

-- Helper 1: Any active clinic staff (Reception OR Director/Admin)
create or replace function public.is_clinic_staff()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.staff_users
    where user_id = auth.uid()
      and is_active = true
      and role in ('admin', 'reception')
  );
$$;

revoke all on function public.is_clinic_staff() from public;
grant execute on function public.is_clinic_staff() to authenticated;

-- Helper 2: Director / Admin only (full CRUD, Delete, Doctor Management, Reports)
create or replace function public.is_clinic_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.staff_users
    where user_id = auth.uid()
      and is_active = true
      and role = 'admin'
  );
$$;

revoke all on function public.is_clinic_admin() from public;
grant execute on function public.is_clinic_admin() to authenticated;

create table if not exists public.appointments (
  id uuid primary key default gen_random_uuid(),
  serial_no integer,
  patient_name text not null,
  patient_phone text not null,
  patient_phone_norm text,
  doctor_name text not null,
  department text not null,
  appointment_date date not null,
  status text not null default 'Pending'
    check (status in ('Pending', 'Confirmed', 'Completed', 'Cancelled')),
  notes text,
  created_at timestamptz not null default now()
);

-- Safe idempotent migration for normalized phone indexing
alter table public.appointments add column if not exists patient_phone_norm text;

alter table public.appointments enable row level security;

-- 1. Block direct anon SELECT/INSERT/UPDATE/DELETE on public.appointments so all public
--    writes MUST go through create_public_booking and lookups through lookup_patient_serials
drop policy if exists "Public can insert appointments" on public.appointments;

-- 2. Split Reception vs Director/Admin permissions on public.appointments:
--    • Reception & Admin: SELECT, INSERT, UPDATE (book, confirm, complete, cancel)
--    • Director/Admin ONLY: DELETE (protects historical appointment records)
drop policy if exists "Authenticated staff full access" on public.appointments;
drop policy if exists "Staff can read appointments" on public.appointments;
drop policy if exists "Staff can insert appointments" on public.appointments;
drop policy if exists "Staff can update appointments" on public.appointments;
drop policy if exists "Admin can delete appointments" on public.appointments;

create policy "Staff can read appointments"
  on public.appointments
  for select
  to authenticated
  using (public.is_clinic_staff());

create policy "Staff can insert appointments"
  on public.appointments
  for insert
  to authenticated
  with check (public.is_clinic_staff());

create policy "Staff can update appointments"
  on public.appointments
  for update
  to authenticated
  using (public.is_clinic_staff())
  with check (public.is_clinic_staff());

create policy "Admin can delete appointments"
  on public.appointments
  for delete
  to authenticated
  using (public.is_clinic_admin());

-- Shared Bangladeshi phone normalizer (Bangla/ASCII digits, strips +88 / 88 prefix)
create or replace function public.normalize_bd_phone(p_raw text)
returns text
language plpgsql
immutable
set search_path = pg_catalog, public
as $$
declare
  v_phone text;
begin
  v_phone := regexp_replace(
    translate(coalesce(p_raw, ''), '০১২৩৪৫৬৭৮৯', '0123456789'),
    '[^0-9]',
    '',
    'g'
  );
  if v_phone ~ '^8801[3-9][0-9]{8}$' then
    v_phone := substring(v_phone from 3);
  elsif v_phone ~ '^1[3-9][0-9]{8}$' then
    v_phone := '0' || v_phone;
  end if;
  return v_phone;
end;
$$;

-- Trigger to keep patient_phone_norm synced automatically on insert or phone edits
create or replace function public.trg_set_patient_phone_norm()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.patient_phone_norm := public.normalize_bd_phone(new.patient_phone);
  return new;
end;
$$;

drop trigger if exists trg_appointments_set_phone_norm on public.appointments;
create trigger trg_appointments_set_phone_norm
  before insert or update of patient_phone on public.appointments
  for each row
  execute function public.trg_set_patient_phone_norm();

-- Idempotent backfill for existing appointments rows
update public.appointments
   set patient_phone_norm = public.normalize_bd_phone(patient_phone)
 where patient_phone_norm is distinct from public.normalize_bd_phone(patient_phone);

-- Performance indexes for atomic serial assignment, <1ms phone lookup, rate limiting & reports
create index if not exists idx_appointments_doc_date_serial
  on public.appointments (lower(trim(doctor_name)), appointment_date, serial_no);

-- DB-level unique serial guard per (doctor, date) when serial_no is assigned
-- Wrapped safely so existing historical duplicates (if any) won't abort migration
do $$
begin
  create unique index if not exists uniq_appointments_doc_date_serial
    on public.appointments (lower(trim(doctor_name)), appointment_date, serial_no)
    where serial_no is not null;
exception when unique_violation then
  raise notice 'Skipped uniq_appointments_doc_date_serial because historical duplicate serials exist.';
end;
$$;

drop index if exists public.idx_appointments_phone_date;
create index if not exists idx_appointments_phone_norm_date
  on public.appointments (patient_phone_norm, appointment_date);

create index if not exists idx_appointments_phone_norm_created
  on public.appointments (patient_phone_norm, created_at desc);

create index if not exists idx_appointments_date_created
  on public.appointments (appointment_date desc, created_at desc);

create index if not exists idx_appointments_created_at
  on public.appointments (created_at desc);

-- =====================================================================
-- Doctors Chamber Directory Table & RLS Policies
-- =====================================================================

create table if not exists public.doctors (
  id uuid primary key default gen_random_uuid(),
  name_bn text not null,
  name_en text not null,
  qualifications text,
  specialty_bn text not null,
  specialty_en text not null,
  visiting_days text not null,
  visiting_hours text not null,
  room_no text,
  photo_url text,
  display_order integer generated by default as identity,
  current_serial integer not null default 0,
  queue_updated_date date,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

-- Safe idempotent migration for existing databases
alter table public.doctors add column if not exists photo_url text;

alter table public.doctors enable row level security;

-- 1. Allow public website visitors (anon + authenticated) to view ACTIVE doctors only
drop policy if exists "Public can read doctors" on public.doctors;
create policy "Public can read doctors"
  on public.doctors
  for select
  to anon, authenticated
  using (is_active = true);

-- 2. Split Reception vs Director/Admin permissions on public.doctors:
--    • Reception & Admin: SELECT all doctors & UPDATE (advance live serial queue / duty status)
--    • Director/Admin ONLY: INSERT & DELETE doctors
drop policy if exists "Authenticated staff full access on doctors" on public.doctors;
drop policy if exists "Staff can read all doctors" on public.doctors;
drop policy if exists "Staff can update doctors" on public.doctors;
drop policy if exists "Admin can insert doctors" on public.doctors;
drop policy if exists "Admin can delete doctors" on public.doctors;

create policy "Staff can read all doctors"
  on public.doctors
  for select
  to authenticated
  using (public.is_clinic_staff());

create policy "Staff can update doctors"
  on public.doctors
  for update
  to authenticated
  using (public.is_clinic_staff())
  with check (public.is_clinic_staff());

create policy "Admin can insert doctors"
  on public.doctors
  for insert
  to authenticated
  with check (public.is_clinic_admin());

create policy "Admin can delete doctors"
  on public.doctors
  for delete
  to authenticated
  using (public.is_clinic_admin());

-- =====================================================================
-- RPC 1: Public Booking (Atomic Lock + Duplicate Guard + Anti-Spam Rate Limits)
-- Matches duplicates on (normalized phone + patient_name + doctor + date)
-- where status <> 'Cancelled' so double-taps return the existing SL-XX while
-- parents can still book multiple family members using one phone.
-- Rate limits protect against bot/spam floods without CAPTCHA:
--   • Max 5 bookings per phone per 10 minutes
--   • Max 5 active (non-Cancelled) bookings per phone per 24 hours (supports a whole family)
--   • Global burst circuit breaker: max 150 bookings per minute
-- =====================================================================

drop function if exists public.create_public_booking(text, text, text, text, date);

create or replace function public.create_public_booking(
  p_patient_name text,
  p_patient_phone text,
  p_doctor_name text,
  p_department text,
  p_appointment_date date
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_name text;
  v_phone text;
  v_doctor text;
  v_dept text;
  v_dhaka_today date;
  v_existing_serial integer;
  v_existing_status text;
  v_recent_phone_count integer;
  v_daily_phone_count integer;
  v_global_minute_count integer;
  v_next_serial integer;
begin
  v_name := trim(coalesce(p_patient_name, ''));
  v_doctor := trim(coalesce(p_doctor_name, ''));
  v_dept := trim(coalesce(p_department, ''));
  v_dhaka_today := (now() at time zone 'Asia/Dhaka')::date;
  v_phone := public.normalize_bd_phone(p_patient_phone);

  if length(v_name) < 2 or length(v_name) > 120 then
    raise exception 'Patient name must be between 2 and 120 characters';
  end if;
  if v_phone !~ '^01[3-9][0-9]{8}$' then
    raise exception 'Please enter a valid 11-digit Bangladeshi mobile number';
  end if;
  if v_doctor = '' or v_dept = '' or p_appointment_date is null then
    raise exception 'Doctor, department, and appointment date are required';
  end if;
  if length(v_doctor) > 160 or length(v_dept) > 160 then
    raise exception 'Doctor or department name is too long';
  end if;
  if p_appointment_date < v_dhaka_today then
    raise exception 'Appointment date cannot be in the past';
  end if;

  -- Lock hierarchy Level 1 (phone) -> Level 2 (doctor|date) prevents both
  -- parallel rate-limit bypass and concurrent serial number collisions.
  perform pg_advisory_xact_lock(hashtext('phone|' || v_phone));
  perform pg_advisory_xact_lock(
    hashtext(lower(v_doctor) || '|' || p_appointment_date::text)
  );

  -- Family-friendly duplicate guard using indexed patient_phone_norm (<1ms B-tree lookup)
  select a.serial_no, a.status
    into v_existing_serial, v_existing_status
  from public.appointments a
  where a.patient_phone_norm = v_phone
    and a.appointment_date = p_appointment_date
    and lower(trim(a.patient_name)) = lower(v_name)
    and lower(trim(a.doctor_name)) = lower(v_doctor)
    and a.status <> 'Cancelled'
  order by a.created_at asc
  limit 1;

  if found then
    return jsonb_build_object(
      'serial_no', coalesce(v_existing_serial, 1),
      'is_duplicate', true,
      'status', coalesce(v_existing_status, 'Pending')
    );
  end if;

  -- Anti-spam guard 1: max 5 bookings per phone in 10 minutes (indexed)
  select count(*)
    into v_recent_phone_count
  from public.appointments a
  where a.patient_phone_norm = v_phone
    and a.created_at >= now() - interval '10 minutes';

  if v_recent_phone_count >= 5 then
    raise exception 'অতিরিক্ত সিরিয়াল অনুরোধ: এই নম্বর থেকে ১০ মিনিটে সর্বোচ্চ ৫টি সিরিয়াল বুক করা যায়। অনুগ্রহ করে কিছুক্ষণ পর চেষ্টা করুন অথবা ০১৭২৪-৩৬৩৮৩৮ নম্বরে কল করুন।';
  end if;

  -- Anti-spam guard 2: max 5 active bookings per phone per 24 hours (indexed; supports a whole family)
  select count(*)
    into v_daily_phone_count
  from public.appointments a
  where a.patient_phone_norm = v_phone
    and a.created_at >= now() - interval '24 hours'
    and a.status <> 'Cancelled';

  if v_daily_phone_count >= 5 then
    raise exception 'দৈনিক সীমা অতিক্রম: এই নম্বর থেকে দিনে সর্বোচ্চ ৫টি সক্রিয় সিরিয়াল বুক করা যায়। অতিরিক্ত সিরিয়ালের জন্য ০১৭২৪-৩৬৩৮৩৮ নম্বরে কল করুন।';
  end if;

  -- Anti-spam guard 3: global bot-flood circuit breaker (150 bookings / minute)
  select count(*)
    into v_global_minute_count
  from public.appointments a
  where a.created_at >= now() - interval '1 minute';

  if v_global_minute_count >= 150 then
    raise exception 'সার্ভারে অতিরিক্ত চাপ রয়েছে। অনুগ্রহ করে ১ মিনিট পর আবার চেষ্টা করুন অথবা ০১৭২৪-৩৬৩৮৩৮ নম্বরে কল করুন।';
  end if;

  select coalesce(max(serial_no), 0) + 1
    into v_next_serial
  from public.appointments
  where lower(trim(doctor_name)) = lower(v_doctor)
    and appointment_date = p_appointment_date;

  insert into public.appointments (
    serial_no,
    patient_name,
    patient_phone,
    patient_phone_norm,
    doctor_name,
    department,
    appointment_date,
    status
  ) values (
    v_next_serial,
    v_name,
    v_phone,
    v_phone,
    v_doctor,
    v_dept,
    p_appointment_date,
    'Pending'
  );

  return jsonb_build_object(
    'serial_no', v_next_serial,
    'is_duplicate', false,
    'status', 'Pending'
  );
end;
$$;

revoke all on function public.create_public_booking(text, text, text, text, date) from public;
grant execute on function public.create_public_booking(text, text, text, text, date) to anon, authenticated;

-- =====================================================================
-- RPC 2: Admin Walk-In / Phone Booking (Shares Same Atomic Serial Lock)
-- Authenticated reception staff only.
-- =====================================================================

drop function if exists public.create_admin_booking(text, text, text, text, date, text, text);

create or replace function public.create_admin_booking(
  p_patient_name text,
  p_patient_phone text,
  p_doctor_name text,
  p_department text,
  p_appointment_date date,
  p_status text default 'Confirmed',
  p_notes text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_name text;
  v_phone text;
  v_doctor text;
  v_dept text;
  v_status text;
  v_next_serial integer;
  v_new_id text;
begin
  if not public.is_clinic_staff() then
    raise exception 'Unauthorized';
  end if;

  v_name := trim(coalesce(p_patient_name, ''));
  v_doctor := trim(coalesce(p_doctor_name, ''));
  v_dept := trim(coalesce(p_department, ''));
  v_status := case
    when p_status in ('Pending', 'Confirmed', 'Completed', 'Cancelled') then p_status
    else 'Pending'
  end;

  v_phone := public.normalize_bd_phone(p_patient_phone);

  if length(v_name) < 2 then
    raise exception 'Patient name is required';
  end if;
  if length(v_phone) < 7 then
    raise exception 'Valid phone number is required';
  end if;
  if v_doctor = '' or v_dept = '' or p_appointment_date is null then
    raise exception 'Doctor, department, and appointment date are required';
  end if;

  -- Shares the exact same advisory lock key as create_public_booking
  perform pg_advisory_xact_lock(
    hashtext(lower(v_doctor) || '|' || p_appointment_date::text)
  );

  select coalesce(max(serial_no), 0) + 1
    into v_next_serial
  from public.appointments
  where lower(trim(doctor_name)) = lower(v_doctor)
    and appointment_date = p_appointment_date;

  insert into public.appointments (
    serial_no,
    patient_name,
    patient_phone,
    patient_phone_norm,
    doctor_name,
    department,
    appointment_date,
    status,
    notes
  ) values (
    v_next_serial,
    v_name,
    v_phone,
    v_phone,
    v_doctor,
    v_dept,
    p_appointment_date,
    v_status,
    nullif(trim(coalesce(p_notes, '')), '')
  )
  returning id::text into v_new_id;

  return jsonb_build_object(
    'id', v_new_id,
    'serial_no', v_next_serial
  );
end;
$$;

revoke all on function public.create_admin_booking(text, text, text, text, date, text, text) from public;
grant execute on function public.create_admin_booking(text, text, text, text, date, text, text) to authenticated;

-- =====================================================================
-- RPC 3: Privacy-Safe Patient "Check My Serial" Lookup
-- Requires exact 11-digit Bangladeshi mobile number; never exposes
-- internal notes, row IDs, or other patients' records.
-- =====================================================================

drop function if exists public.lookup_patient_serials(text, date);

create or replace function public.lookup_patient_serials(
  p_patient_phone text,
  p_appointment_date date default null
)
returns table (
  serial_no integer,
  patient_name text,
  patient_phone text,
  doctor_name text,
  department text,
  appointment_date date,
  status text,
  doctor_name_bn text,
  room_no text,
  current_serial integer,
  queue_updated_date date
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_phone text;
  v_dhaka_today date;
begin
  v_phone := public.normalize_bd_phone(p_patient_phone);

  -- Require exact 11-digit BD mobile number to prevent partial-phone scraping
  if v_phone !~ '^01[3-9][0-9]{8}$' then
    return;
  end if;

  v_dhaka_today := (now() at time zone 'Asia/Dhaka')::date;

  return query
  select
    a.serial_no,
    a.patient_name,
    a.patient_phone,
    a.doctor_name,
    a.department,
    a.appointment_date,
    a.status,
    d.name_bn as doctor_name_bn,
    d.room_no,
    coalesce(d.current_serial, 0) as current_serial,
    d.queue_updated_date
  from public.appointments a
  left join lateral (
    select doc.name_bn, doc.room_no, doc.current_serial, doc.queue_updated_date
    from public.doctors doc
    where lower(trim(doc.name_en)) = lower(trim(a.doctor_name))
       or trim(doc.name_bn) = trim(a.doctor_name)
    order by doc.is_active desc, doc.display_order asc nulls last, doc.id asc
    limit 1
  ) d on true
  where a.patient_phone_norm = v_phone
    and (
      (p_appointment_date is not null and a.appointment_date = p_appointment_date)
      or (p_appointment_date is null and a.appointment_date >= v_dhaka_today)
    )
  order by a.appointment_date asc, a.created_at desc
  limit 10;
end;
$$;

revoke all on function public.lookup_patient_serials(text, date) from public;
grant execute on function public.lookup_patient_serials(text, date) to anon, authenticated;

-- =====================================================================
-- RPC 4: Privacy-Safe Patient Self-Cancellation ("আমার সিরিয়াল চেক")
-- Matches exact 11-digit BD mobile + doctor_name + date + serial_no.
-- Only cancels active (Pending/Confirmed) today-or-future appointments
-- so reception's "N left" counter stays accurate in real time.
-- =====================================================================

drop function if exists public.cancel_patient_serial(text, text, date, integer);

create or replace function public.cancel_patient_serial(
  p_patient_phone text,
  p_doctor_name text,
  p_appointment_date date,
  p_serial_no integer
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_phone text;
  v_doctor text;
  v_dhaka_today date;
  v_target_id uuid;
begin
  v_phone := public.normalize_bd_phone(p_patient_phone);
  v_doctor := trim(coalesce(p_doctor_name, ''));
  v_dhaka_today := (now() at time zone 'Asia/Dhaka')::date;

  if v_phone !~ '^01[3-9][0-9]{8}$' then
    raise exception 'Invalid mobile number';
  end if;
  if v_doctor = '' or p_appointment_date is null or p_serial_no is null or p_serial_no <= 0 then
    raise exception 'Valid appointment details are required';
  end if;
  if p_appointment_date < v_dhaka_today then
    raise exception 'Past appointments cannot be cancelled';
  end if;

  select a.id
    into v_target_id
  from public.appointments a
  where a.patient_phone_norm = v_phone
    and lower(trim(a.doctor_name)) = lower(v_doctor)
    and a.appointment_date = p_appointment_date
    and a.serial_no = p_serial_no
    and a.status in ('Pending', 'Confirmed')
  order by a.created_at desc
  limit 1;

  if v_target_id is null then
    raise exception 'Active serial not found or already completed/cancelled';
  end if;

  update public.appointments
     set status = 'Cancelled',
         notes = case
           when coalesce(trim(notes), '') = '' then 'Patient self-cancelled online'
           when position('Patient self-cancelled online' in notes) > 0 then notes
           else trim(notes) || ' | Patient self-cancelled online'
         end
   where id = v_target_id;

  return jsonb_build_object(
    'cancelled', true,
    'serial_no', p_serial_no,
    'status', 'Cancelled'
  );
end;
$$;

revoke all on function public.cancel_patient_serial(text, text, date, integer) from public;
grant execute on function public.cancel_patient_serial(text, text, date, integer) to anon, authenticated;

-- =====================================================================
-- Enable Supabase Realtime on doctors & appointments (idempotent)
-- =====================================================================

do $$
begin
  begin
    alter publication supabase_realtime add table public.doctors;
  exception when duplicate_object or undefined_object then
    null;
  end;

  begin
    alter publication supabase_realtime add table public.appointments;
  exception when duplicate_object or undefined_object then
    null;
  end;
end;
$$;

-- =====================================================================
-- Supabase Storage Bucket & RLS Policies for Doctor Photos
-- Public read for website visitors; authenticated staff upload/manage.
-- =====================================================================

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'doctor-photos',
  'doctor-photos',
  true,
  5242880,
  array['image/webp', 'image/jpeg', 'image/png']
)
on conflict (id) do update
  set public = true,
      file_size_limit = 5242880,
      allowed_mime_types = array['image/webp', 'image/jpeg', 'image/png'];

drop policy if exists "Public can view doctor photos" on storage.objects;
create policy "Public can view doctor photos"
  on storage.objects
  for select
  to anon, authenticated
  using (bucket_id = 'doctor-photos');

drop policy if exists "Authenticated staff can upload doctor photos" on storage.objects;
create policy "Authenticated staff can upload doctor photos"
  on storage.objects
  for insert
  to authenticated
  with check (
    bucket_id = 'doctor-photos'
    and public.is_clinic_admin()
    and lower(storage.extension(name)) in ('webp', 'jpg', 'jpeg', 'png')
  );

drop policy if exists "Authenticated staff can update doctor photos" on storage.objects;
create policy "Authenticated staff can update doctor photos"
  on storage.objects
  for update
  to authenticated
  using (
    bucket_id = 'doctor-photos'
    and public.is_clinic_admin()
  )
  with check (
    bucket_id = 'doctor-photos'
    and public.is_clinic_admin()
    and lower(storage.extension(name)) in ('webp', 'jpg', 'jpeg', 'png')
  );

drop policy if exists "Authenticated staff can delete doctor photos" on storage.objects;
create policy "Authenticated staff can delete doctor photos"
  on storage.objects
  for delete
  to authenticated
  using (
    bucket_id = 'doctor-photos'
    and public.is_clinic_admin()
  );
