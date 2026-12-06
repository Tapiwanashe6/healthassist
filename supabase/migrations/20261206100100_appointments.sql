-- =============================================================================
-- Phase 3 · Appointments & assignment. D24, D25, D26.
--
-- * doctor_schedules: weekly working hours, managed by hospital admins only
--   (D25). Slots are computed from schedules, never stored.
-- * appointments: requested by patients, booked into open slots, or created by
--   staff. Double-booking of a doctor or a patient is impossible: exclusion
--   constraints, so even simultaneous bookings cannot both succeed.
-- * Every change goes through a SECURITY DEFINER function; clients have SELECT
--   only. A guard trigger enforces the status machine, an audit trigger records
--   every status change, reschedule and reassignment (D26: in place, old and
--   new values kept in the audit log), and a notification trigger tells the
--   people concerned.
-- * Booking at a hospital that doesn't yet hold the patient's record registers
--   the patient there, only after the patient confirms what the hospital will
--   see (D24).
-- * An assigned appointment is a care relationship: basic identity only.
--   Records still require the patient's consent.
-- =============================================================================

create extension if not exists btree_gist with schema extensions;

create type public.appointment_status as enum (
  'requested', 'scheduled', 'checked_in', 'in_progress', 'completed', 'cancelled', 'no_show'
);
create type public.appointment_created_via as enum ('patient', 'staff');
create type public.day_period as enum ('morning', 'afternoon', 'any');

-- -----------------------------------------------------------------------------
-- Helpers
-- -----------------------------------------------------------------------------
create function private.hospital_timezone(p_hospital_id uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select j.timezone
  from public.hospitals h
  join public.jurisdictions j on j.code = h.jurisdiction_code
  where h.id = p_hospital_id;
$$;

-- The last day the doctor's currently verified licence(s) cover.
create function private.doctor_licence_valid_until(p_doctor_id uuid)
returns date
language sql
stable
security definer
set search_path = ''
as $$
  select max(l.expires_on) from public.doctor_licences l
  where l.doctor_id = p_doctor_id and private.licence_status(l.id) = 'verified';
$$;

-- -----------------------------------------------------------------------------
-- Doctor schedules (D25: hospital admins manage; doctors read their own)
-- -----------------------------------------------------------------------------
create table public.doctor_schedules (
  id            uuid primary key default gen_random_uuid(),
  doctor_id     uuid not null references public.profiles (id) on delete restrict,
  hospital_id   uuid not null references public.hospitals (id) on delete restrict,
  department_id uuid references public.departments (id) on delete restrict,
  weekday       smallint not null check (weekday between 1 and 7), -- ISO: 1 = Monday
  start_time    time not null,
  end_time      time not null,
  slot_minutes  integer not null check (slot_minutes between 5 and 240),
  valid_from    date not null default current_date,
  valid_to      date,
  created_by    uuid not null references public.profiles (id),
  created_at    timestamptz not null default now(),
  ended_at      timestamptz,
  ended_by      uuid references public.profiles (id),
  constraint doctor_schedules_times
    check (end_time > start_time and end_time - start_time >= make_interval(mins => slot_minutes)),
  constraint doctor_schedules_validity check (valid_to is null or valid_to >= valid_from),
  constraint doctor_schedules_end_complete check ((ended_at is null) = (ended_by is null)),
  -- A doctor cannot be scheduled twice at the same time, at any hospital.
  constraint doctor_schedules_no_overlap exclude using gist (
    doctor_id with =,
    weekday with =,
    tsrange(date '2000-01-01' + start_time, date '2000-01-01' + end_time) with &&,
    daterange(valid_from, valid_to, '[]') with &&
  ) where (ended_at is null)
);

create index doctor_schedules_hospital_idx on public.doctor_schedules (hospital_id);
create index doctor_schedules_department_idx on public.doctor_schedules (department_id);
create index doctor_schedules_created_by_idx on public.doctor_schedules (created_by);
create index doctor_schedules_ended_by_idx on public.doctor_schedules (ended_by);

-- Only ending a schedule is allowed; its hours are never rewritten.
create function private.guard_doctor_schedule_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if old.ended_at is not null
     or (new.doctor_id, new.hospital_id, new.department_id, new.weekday, new.start_time, new.end_time,
         new.slot_minutes, new.valid_from, new.valid_to, new.created_by, new.created_at)
        is distinct from
        (old.doctor_id, old.hospital_id, old.department_id, old.weekday, old.start_time, old.end_time,
         old.slot_minutes, old.valid_from, old.valid_to, old.created_by, old.created_at) then
    raise exception 'A schedule can only be ended' using errcode = 'P0001';
  end if;
  return new;
end;
$$;

create trigger doctor_schedules_guard_update
  before update on public.doctor_schedules
  for each row execute function private.guard_doctor_schedule_update();

create trigger doctor_schedules_no_delete
  before delete on public.doctor_schedules
  for each row execute function private.forbid_modification();

create trigger audit_doctor_schedules after insert or update on public.doctor_schedules
  for each row execute function private.audit_row_change();

-- -----------------------------------------------------------------------------
-- Appointments
-- -----------------------------------------------------------------------------
create table public.appointments (
  id                  uuid primary key default gen_random_uuid(),
  patient_id          uuid not null references public.patient_profiles (id) on delete restrict,
  hospital_id         uuid not null references public.hospitals (id) on delete restrict,
  department_id       uuid references public.departments (id) on delete restrict,
  doctor_id           uuid references public.profiles (id) on delete restrict,
  starts_at           timestamptz,
  ends_at             timestamptz,
  status              public.appointment_status not null,
  reason              text check (char_length(reason) <= 500),
  preferred_date      date,
  preferred_period    public.day_period,
  created_by          uuid not null references public.profiles (id),
  created_via         public.appointment_created_via not null,
  checked_in_at       timestamptz,
  started_at          timestamptz,
  completed_at        timestamptz,
  cancelled_at        timestamptz,
  cancelled_by        uuid references public.profiles (id),
  cancellation_reason text check (char_length(cancellation_reason) between 3 and 500),
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  constraint appointments_time_pair check ((starts_at is null) = (ends_at is null)),
  constraint appointments_time_order check (ends_at > starts_at),
  constraint appointments_booked_complete
    check (status in ('requested', 'cancelled') or (doctor_id is not null and starts_at is not null)),
  constraint appointments_cancel_complete
    check ((status = 'cancelled') = (cancelled_at is not null and cancelled_by is not null
                                     and cancellation_reason is not null)),
  -- No double-booking (Phase 3 exit criterion), enforced by the database.
  constraint appointments_no_doctor_overlap exclude using gist (
    doctor_id with =, tstzrange(starts_at, ends_at) with &&
  ) where (status in ('scheduled', 'checked_in', 'in_progress', 'completed')),
  constraint appointments_no_patient_overlap exclude using gist (
    patient_id with =, tstzrange(starts_at, ends_at) with &&
  ) where (status in ('scheduled', 'checked_in', 'in_progress', 'completed'))
);

create index appointments_patient_idx on public.appointments (patient_id, starts_at);
create index appointments_hospital_idx on public.appointments (hospital_id, starts_at);
create index appointments_hospital_status_idx on public.appointments (hospital_id, status);
create index appointments_doctor_idx on public.appointments (doctor_id, starts_at);
create index appointments_department_idx on public.appointments (department_id);
create index appointments_created_by_idx on public.appointments (created_by);
create index appointments_cancelled_by_idx on public.appointments (cancelled_by);

create trigger appointments_set_updated_at
  before update on public.appointments
  for each row execute function private.set_updated_at();

create trigger appointments_no_delete
  before delete on public.appointments
  for each row execute function private.forbid_modification();

-- The status machine, enforced whatever path makes the change.
create function private.guard_appointment_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (new.id, new.patient_id, new.hospital_id, new.created_by, new.created_via, new.created_at, new.reason)
     is distinct from
     (old.id, old.patient_id, old.hospital_id, old.created_by, old.created_via, old.created_at, old.reason) then
    raise exception 'Appointment identity cannot change' using errcode = 'P0001';
  end if;
  if old.status in ('completed', 'cancelled', 'no_show') then
    raise exception 'invalid_status_transition' using errcode = '22023';
  end if;
  if new.status <> old.status and not (
       (old.status = 'requested'   and new.status in ('scheduled', 'cancelled'))
    or (old.status = 'scheduled'   and new.status in ('checked_in', 'cancelled', 'no_show'))
    or (old.status = 'checked_in'  and new.status in ('in_progress', 'cancelled', 'no_show'))
    or (old.status = 'in_progress' and new.status = 'completed')
  ) then
    raise exception 'invalid_status_transition' using errcode = '22023';
  end if;
  -- Doctor, time and department change only before the visit starts.
  if (new.doctor_id, new.starts_at, new.ends_at, new.department_id)
     is distinct from (old.doctor_id, old.starts_at, old.ends_at, old.department_id)
     and old.status not in ('requested', 'scheduled') then
    raise exception 'invalid_status_transition' using errcode = '22023';
  end if;
  return new;
end;
$$;

create trigger appointments_guard_update
  before update on public.appointments
  for each row execute function private.guard_appointment_update();

-- Every creation, status change, reschedule and reassignment is audited with
-- before/after values. Free text from patients stays out of the audit log;
-- a staff reschedule reason is recorded (passed via app.change_reason).
create function private.audit_appointment_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    perform private.write_audit(
      'appointment.created', 'appointments', new.id, new.hospital_id, new.patient_id,
      jsonb_strip_nulls(jsonb_build_object(
        'new_status', new.status, 'created_via', new.created_via,
        'new_doctor_id', new.doctor_id, 'new_starts_at', new.starts_at))
    );
  elsif (new.status, new.doctor_id, new.starts_at, new.ends_at, new.department_id)
        is distinct from (old.status, old.doctor_id, old.starts_at, old.ends_at, old.department_id) then
    perform private.write_audit(
      case when new.status <> old.status then 'appointment.status_changed' else 'appointment.rescheduled' end,
      'appointments', new.id, new.hospital_id, new.patient_id,
      jsonb_strip_nulls(jsonb_build_object(
        'previous_status', old.status, 'new_status', new.status,
        'previous_doctor_id', old.doctor_id, 'new_doctor_id', new.doctor_id,
        'previous_starts_at', old.starts_at, 'new_starts_at', new.starts_at,
        'previous_ends_at', old.ends_at, 'new_ends_at', new.ends_at,
        'reason', nullif(current_setting('app.change_reason', true), '')))
    );
  end if;
  return null;
end;
$$;

create trigger audit_appointments after insert or update on public.appointments
  for each row execute function private.audit_appointment_change();

-- Tell the people concerned (never the person who made the change).
create function private.notify_appointment_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor      uuid := (select auth.uid());
  v_patient    uuid;
  v_type       text;
  v_recipients uuid[];
  v_payload    jsonb;
begin
  select p.user_id into v_patient from public.patient_profiles p where p.id = new.patient_id;

  if tg_op = 'INSERT' then
    if new.status = 'requested' then
      v_type := 'appointment.requested';
      select array_agg(m.user_id) into v_recipients
      from public.hospital_memberships m
      where m.hospital_id = new.hospital_id and m.role = 'admin' and m.status = 'active';
    else
      v_type := 'appointment.scheduled';
      v_recipients := array[v_patient, new.doctor_id];
    end if;
  else
    if new.status = old.status
       and (new.doctor_id, new.starts_at) is not distinct from (old.doctor_id, old.starts_at) then
      return null;
    end if;
    v_type := case
      when new.status = 'cancelled' then 'appointment.cancelled'
      when new.status = 'no_show' then 'appointment.no_show'
      when old.status = 'requested' and new.status = 'scheduled' then 'appointment.scheduled'
      when new.status = 'scheduled' then 'appointment.rescheduled'
    end;
    if v_type is null then
      return null; -- check-in, start and completion need no notification
    end if;
    v_recipients := array[v_patient, new.doctor_id, old.doctor_id];
    if new.status = 'cancelled' and new.cancelled_by = v_patient then
      v_recipients := v_recipients || array(
        select m.user_id from public.hospital_memberships m
        where m.hospital_id = new.hospital_id and m.role = 'admin' and m.status = 'active');
    end if;
  end if;

  v_payload := jsonb_strip_nulls(jsonb_build_object(
    'appointment_id', new.id,
    'hospital_id', new.hospital_id,
    'hospital_name', (select h.name from public.hospitals h where h.id = new.hospital_id),
    'starts_at', new.starts_at,
    'status', new.status));

  insert into public.notifications (user_id, type, payload)
  select distinct r, v_type, v_payload
  from unnest(v_recipients) as r
  where r is not null and r is distinct from v_actor;

  return null;
end;
$$;

create trigger notify_appointments after insert or update on public.appointments
  for each row execute function private.notify_appointment_change();

-- -----------------------------------------------------------------------------
-- Row level security: read only. Every write goes through a function below.
-- -----------------------------------------------------------------------------
alter table public.doctor_schedules enable row level security;
alter table public.appointments enable row level security;

grant select on public.doctor_schedules to authenticated;
grant select on public.appointments to authenticated;

create policy doctor_schedules_read_hospital_admin on public.doctor_schedules
  for select to authenticated
  using ((select private.is_hospital_admin(hospital_id)));

create policy doctor_schedules_read_own on public.doctor_schedules
  for select to authenticated
  using (doctor_id = (select auth.uid()));

create policy appointments_read_patient on public.appointments
  for select to authenticated
  using (patient_id = (select private.current_patient_id()));

create policy appointments_read_hospital_admin on public.appointments
  for select to authenticated
  using (hospital_id in (select private.admin_hospital_ids()));

create policy appointments_read_doctor on public.appointments
  for select to authenticated
  using (doctor_id = (select auth.uid()));

-- -----------------------------------------------------------------------------
-- Care relationship: an assigned appointment counts from scheduling until 30
-- days after completion. It gives the doctor the patient's basic identity;
-- records still need the patient's consent (open_patient_chart).
-- -----------------------------------------------------------------------------
create function private.has_appointment_relationship(p_patient_id uuid, p_doctor_id uuid, p_hospital_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.appointments a
    where a.patient_id = p_patient_id
      and a.doctor_id = p_doctor_id
      and (p_hospital_id is null or a.hospital_id = p_hospital_id)
      and private.is_active_doctor_at(a.hospital_id, p_doctor_id)
      and (a.status in ('scheduled', 'checked_in', 'in_progress')
           or (a.status = 'completed' and a.completed_at > now() - interval '30 days'))
  );
$$;

create or replace function private.has_care_relationship(p_patient_id uuid, p_doctor_id uuid, p_hospital_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.care_assignments c
    where c.patient_id = p_patient_id
      and c.doctor_id = p_doctor_id
      and c.hospital_id = p_hospital_id
      and c.starts_at <= now()
      and (c.ends_at is null or c.ends_at > now())
  ) or private.has_appointment_relationship(p_patient_id, p_doctor_id, p_hospital_id);
$$;

create policy patient_profiles_read_appointment_doctor on public.patient_profiles
  for select to authenticated
  using (private.has_appointment_relationship(id, (select auth.uid()), null));

-- -----------------------------------------------------------------------------
-- Internal helpers for the write functions
-- -----------------------------------------------------------------------------
create function private.assert_doctor_bookable(p_hospital_id uuid, p_doctor_id uuid, p_starts_at timestamptz)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if p_doctor_id is null or not private.is_active_doctor_at(p_hospital_id, p_doctor_id) then
    raise exception 'doctor_not_bookable' using errcode = '22023';
  end if;
  if (p_starts_at at time zone private.hospital_timezone(p_hospital_id))::date
     > private.doctor_licence_valid_until(p_doctor_id) then
    raise exception 'licence_expires_before_appointment' using errcode = '22023';
  end if;
end;
$$;

-- D24: a patient booking at a hospital that doesn't hold their record is
-- registered there only after confirming what the hospital will see.
create function private.ensure_patient_registered(p_patient_id uuid, p_hospital_id uuid, p_confirmed boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_registration_id uuid;
begin
  if private.is_registered_at(p_patient_id, p_hospital_id) then
    return;
  end if;
  if not coalesce(p_confirmed, false) then
    raise exception 'registration_confirmation_required' using errcode = '22023';
  end if;
  insert into public.hospital_patient_registrations (hospital_id, patient_id, registered_by)
  values (p_hospital_id, p_patient_id, (select auth.uid()))
  returning id into v_registration_id;
  perform private.write_audit(
    'patient.self_registered', 'hospital_patient_registrations', v_registration_id, p_hospital_id, p_patient_id,
    jsonb_build_object('via', 'appointment', 'identity_disclosure_confirmed', true)
  );
end;
$$;

-- Open = requested, or booked and not yet started.
create function private.open_appointment_count(p_patient_id uuid, p_hospital_id uuid)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select count(*)::int from public.appointments a
  where a.patient_id = p_patient_id and a.hospital_id = p_hospital_id
    and (a.status = 'requested' or (a.status in ('scheduled', 'checked_in') and a.starts_at > now()));
$$;

create function private.validated_reason(p_reason text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
begin
  if char_length(trim(coalesce(p_reason, ''))) > 500 then
    raise exception 'invalid_reason' using errcode = '22023';
  end if;
  return nullif(trim(p_reason), '');
end;
$$;

create function private.validated_department(p_hospital_id uuid, p_department_id uuid)
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if p_department_id is not null and not exists (
    select 1 from public.departments d
    where d.id = p_department_id and d.hospital_id = p_hospital_id and d.active
  ) then
    raise exception 'invalid_department' using errcode = '22023';
  end if;
  return p_department_id;
end;
$$;

create function private.doctor_department_at(p_hospital_id uuid, p_doctor_id uuid)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select m.department_id from public.hospital_memberships m
  where m.hospital_id = p_hospital_id and m.user_id = p_doctor_id and m.role = 'doctor' and m.status = 'active';
$$;

create function private.require_active_hospital(p_hospital_id uuid)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not exists (select 1 from public.hospitals h where h.id = p_hospital_id and h.status = 'active') then
    raise exception 'hospital_not_active' using errcode = '22023';
  end if;
end;
$$;

-- -----------------------------------------------------------------------------
-- Available slots: computed from schedules minus booked time, in the
-- hospital's timezone. Only currently verified doctors, only up to the end of
-- their licence, only in the future, at most 31 days at a time.
-- -----------------------------------------------------------------------------
create function public.get_available_slots(
  p_hospital_id   uuid,
  p_from          date default null,
  p_days          integer default 14,
  p_doctor_id     uuid default null,
  p_department_id uuid default null
)
returns table (
  doctor_id       uuid,
  doctor_name     text,
  department_id   uuid,
  department_name text,
  starts_at       timestamptz,
  ends_at         timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
  with h as (
    select h.id, j.timezone, (now() at time zone j.timezone)::date as today
    from public.hospitals h
    join public.jurisdictions j on j.code = h.jurisdiction_code
    where h.id = p_hospital_id and h.status = 'active' and (select auth.uid()) is not null
  ),
  days as (
    select h.id as hospital_id, h.timezone, d::date as day
    from h, generate_series(
      greatest(coalesce(p_from, h.today), h.today),
      greatest(coalesce(p_from, h.today), h.today) + (least(greatest(coalesce(p_days, 14), 1), 31) - 1),
      interval '1 day') as d
  ),
  candidates as (
    select s.doctor_id, s.department_id,
           (dy.day + s.start_time + make_interval(mins => k * s.slot_minutes)) at time zone dy.timezone as starts_at,
           (dy.day + s.start_time + make_interval(mins => (k + 1) * s.slot_minutes)) at time zone dy.timezone as ends_at
    from days dy
    join public.doctor_schedules s
      on s.hospital_id = dy.hospital_id
     and s.ended_at is null
     and s.weekday = extract(isodow from dy.day)
     and dy.day >= s.valid_from
     and (s.valid_to is null or dy.day <= s.valid_to)
    cross join lateral generate_series(
      0, (extract(epoch from (s.end_time - s.start_time))::int / 60) / s.slot_minutes - 1) as k
    where (p_doctor_id is null or s.doctor_id = p_doctor_id)
      and (p_department_id is null or s.department_id = p_department_id)
      and private.is_active_doctor_at(s.hospital_id, s.doctor_id)
      and dy.day <= private.doctor_licence_valid_until(s.doctor_id)
  )
  select c.doctor_id, p.full_name, c.department_id, dep.name, c.starts_at, c.ends_at
  from candidates c
  join public.profiles p on p.id = c.doctor_id
  left join public.departments dep on dep.id = c.department_id
  where c.starts_at > now()
    and not exists (
      select 1 from public.appointments a
      where a.doctor_id = c.doctor_id
        and a.status in ('scheduled', 'checked_in', 'in_progress', 'completed')
        and tstzrange(a.starts_at, a.ends_at) && tstzrange(c.starts_at, c.ends_at)
    )
  order by c.starts_at, p.full_name;
$$;

-- -----------------------------------------------------------------------------
-- Patients: request, book, cancel
-- -----------------------------------------------------------------------------
create function public.request_appointment(
  p_hospital_id          uuid,
  p_preferred_date       date,
  p_department_id        uuid default null,
  p_preferred_period     public.day_period default 'any',
  p_reason               text default null,
  p_confirm_registration boolean default false
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_patient uuid := private.current_patient_id();
  v_today   date;
  v_reason  text;
  v_id      uuid;
begin
  if v_patient is null then
    raise exception 'not_a_patient' using errcode = '42501';
  end if;
  perform private.require_active_hospital(p_hospital_id);
  perform private.validated_department(p_hospital_id, p_department_id);
  v_reason := private.validated_reason(p_reason);
  v_today := (now() at time zone private.hospital_timezone(p_hospital_id))::date;
  if p_preferred_date is null or p_preferred_date < v_today or p_preferred_date > v_today + 90 then
    raise exception 'invalid_preferred_date' using errcode = '22023';
  end if;

  -- Serialise this patient's requests at this hospital so the limit holds.
  perform pg_advisory_xact_lock(hashtextextended('appointments:' || v_patient || ':' || p_hospital_id, 0));
  if private.open_appointment_count(v_patient, p_hospital_id) >= 3 then
    raise exception 'too_many_open_appointments' using errcode = '22023';
  end if;
  perform private.ensure_patient_registered(v_patient, p_hospital_id, p_confirm_registration);

  insert into public.appointments (
    patient_id, hospital_id, department_id, status, reason, preferred_date, preferred_period,
    created_by, created_via
  ) values (
    v_patient, p_hospital_id, p_department_id, 'requested', v_reason, p_preferred_date,
    coalesce(p_preferred_period, 'any'), (select auth.uid()), 'patient'
  )
  returning id into v_id;
  return v_id;
end;
$$;

create function public.book_appointment(
  p_hospital_id          uuid,
  p_doctor_id            uuid,
  p_starts_at            timestamptz,
  p_reason               text default null,
  p_confirm_registration boolean default false
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_patient    uuid := private.current_patient_id();
  v_slot       record;
  v_reason     text;
  v_id         uuid;
  v_constraint text;
begin
  if v_patient is null then
    raise exception 'not_a_patient' using errcode = '42501';
  end if;
  perform private.require_active_hospital(p_hospital_id);
  v_reason := private.validated_reason(p_reason);

  -- Only a slot the schedule actually offers, and only while it is free.
  select s.* into v_slot
  from public.get_available_slots(
    p_hospital_id, (p_starts_at at time zone private.hospital_timezone(p_hospital_id))::date, 1, p_doctor_id
  ) s
  where s.starts_at = p_starts_at
  limit 1;
  if not found then
    raise exception 'slot_unavailable' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('appointments:' || v_patient || ':' || p_hospital_id, 0));
  if private.open_appointment_count(v_patient, p_hospital_id) >= 3 then
    raise exception 'too_many_open_appointments' using errcode = '22023';
  end if;
  perform private.ensure_patient_registered(v_patient, p_hospital_id, p_confirm_registration);

  begin
    insert into public.appointments (
      patient_id, hospital_id, department_id, doctor_id, starts_at, ends_at, status, reason,
      created_by, created_via
    ) values (
      v_patient, p_hospital_id, v_slot.department_id, p_doctor_id, v_slot.starts_at, v_slot.ends_at,
      'scheduled', v_reason, (select auth.uid()), 'patient'
    )
    returning id into v_id;
  exception when exclusion_violation then
    get stacked diagnostics v_constraint = constraint_name;
    if v_constraint = 'appointments_no_patient_overlap' then
      raise exception 'patient_time_conflict' using errcode = '23P01';
    end if;
    raise exception 'slot_unavailable' using errcode = '23P01';
  end;
  return v_id;
end;
$$;

-- Patients cancel their own appointment before it starts; admins cancel any
-- appointment that hasn't started. A reason is always required.
create function public.cancel_appointment(p_appointment_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_appt     public.appointments%rowtype;
  v_is_admin boolean;
  v_is_owner boolean;
begin
  select * into v_appt from public.appointments where id = p_appointment_id for update;
  if not found then
    raise exception 'appointment_not_found' using errcode = '42501';
  end if;
  v_is_admin := private.is_hospital_admin(v_appt.hospital_id);
  v_is_owner := v_appt.patient_id is not distinct from private.current_patient_id();
  if not (v_is_admin or v_is_owner) then
    raise exception 'appointment_not_found' using errcode = '42501';
  end if;
  if char_length(trim(coalesce(p_reason, ''))) < 3 then
    raise exception 'cancellation_reason_required' using errcode = '22023';
  end if;
  if char_length(trim(p_reason)) > 500 then
    raise exception 'invalid_reason' using errcode = '22023';
  end if;
  if v_appt.status not in ('requested', 'scheduled', 'checked_in')
     or (not v_is_admin and (v_appt.status = 'checked_in'
                             or (v_appt.starts_at is not null and v_appt.starts_at <= now()))) then
    raise exception 'invalid_status_transition' using errcode = '22023';
  end if;

  update public.appointments
     set status = 'cancelled', cancelled_at = now(), cancelled_by = (select auth.uid()),
         cancellation_reason = trim(p_reason)
   where id = p_appointment_id;
end;
$$;

-- -----------------------------------------------------------------------------
-- Staff (hospital admins): create, schedule / reassign / reschedule, status
-- -----------------------------------------------------------------------------
create function private.local_timestamp(p_hospital_id uuid, p_date date, p_time time)
returns timestamptz
language sql
stable
security definer
set search_path = ''
as $$
  select (p_date + p_time) at time zone private.hospital_timezone(p_hospital_id);
$$;

create function public.create_appointment(
  p_hospital_id   uuid,
  p_patient_id    uuid,
  p_doctor_id     uuid,
  p_date          date,
  p_time          time,
  p_minutes       integer,
  p_department_id uuid default null,
  p_reason        text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_starts     timestamptz;
  v_reason     text;
  v_id         uuid;
  v_constraint text;
begin
  if not private.is_hospital_admin(p_hospital_id) then
    raise exception 'not_hospital_admin' using errcode = '42501';
  end if;
  perform private.require_active_hospital(p_hospital_id);
  if not private.is_registered_at(p_patient_id, p_hospital_id) then
    raise exception 'patient_not_registered' using errcode = '22023';
  end if;
  v_reason := private.validated_reason(p_reason);
  perform private.validated_department(p_hospital_id, p_department_id);
  if p_date is null or p_time is null or p_minutes is null or p_minutes not between 5 and 240 then
    raise exception 'invalid_appointment_time' using errcode = '22023';
  end if;
  v_starts := private.local_timestamp(p_hospital_id, p_date, p_time);
  if v_starts <= now() then
    raise exception 'invalid_appointment_time' using errcode = '22023';
  end if;
  perform private.assert_doctor_bookable(p_hospital_id, p_doctor_id, v_starts);

  begin
    insert into public.appointments (
      patient_id, hospital_id, department_id, doctor_id, starts_at, ends_at, status, reason,
      created_by, created_via
    ) values (
      p_patient_id, p_hospital_id,
      coalesce(p_department_id, private.doctor_department_at(p_hospital_id, p_doctor_id)),
      p_doctor_id, v_starts, v_starts + make_interval(mins => p_minutes), 'scheduled', v_reason,
      (select auth.uid()), 'staff'
    )
    returning id into v_id;
  exception when exclusion_violation then
    get stacked diagnostics v_constraint = constraint_name;
    if v_constraint = 'appointments_no_patient_overlap' then
      raise exception 'patient_time_conflict' using errcode = '23P01';
    end if;
    raise exception 'slot_unavailable' using errcode = '23P01';
  end;
  return v_id;
end;
$$;

-- Schedules a request, or reassigns / reschedules a scheduled appointment in
-- place (D26). Changing a scheduled appointment needs a reason, which is kept
-- in the audit log with the old and new doctor and time.
create function public.schedule_appointment(
  p_appointment_id uuid,
  p_doctor_id      uuid,
  p_date           date,
  p_time           time,
  p_minutes        integer,
  p_reason         text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_appt       public.appointments%rowtype;
  v_starts     timestamptz;
  v_constraint text;
begin
  select * into v_appt from public.appointments where id = p_appointment_id for update;
  if not found or not private.is_hospital_admin(v_appt.hospital_id) then
    raise exception 'appointment_not_found' using errcode = '42501';
  end if;
  if v_appt.status not in ('requested', 'scheduled') then
    raise exception 'invalid_status_transition' using errcode = '22023';
  end if;
  if v_appt.status = 'scheduled' and char_length(trim(coalesce(p_reason, ''))) < 3 then
    raise exception 'reschedule_reason_required' using errcode = '22023';
  end if;
  if char_length(trim(coalesce(p_reason, ''))) > 500 then
    raise exception 'invalid_reason' using errcode = '22023';
  end if;
  if p_date is null or p_time is null or p_minutes is null or p_minutes not between 5 and 240 then
    raise exception 'invalid_appointment_time' using errcode = '22023';
  end if;
  v_starts := private.local_timestamp(v_appt.hospital_id, p_date, p_time);
  if v_starts <= now() then
    raise exception 'invalid_appointment_time' using errcode = '22023';
  end if;
  perform private.assert_doctor_bookable(v_appt.hospital_id, p_doctor_id, v_starts);

  perform set_config('app.change_reason', coalesce(left(trim(p_reason), 500), ''), true);
  begin
    update public.appointments
       set status = 'scheduled',
           doctor_id = p_doctor_id,
           starts_at = v_starts,
           ends_at = v_starts + make_interval(mins => p_minutes),
           department_id = coalesce(
             case when v_appt.doctor_id is not distinct from p_doctor_id then v_appt.department_id end,
             private.doctor_department_at(v_appt.hospital_id, p_doctor_id),
             v_appt.department_id)
     where id = p_appointment_id;
  exception when exclusion_violation then
    get stacked diagnostics v_constraint = constraint_name;
    if v_constraint = 'appointments_no_patient_overlap' then
      raise exception 'patient_time_conflict' using errcode = '23P01';
    end if;
    raise exception 'slot_unavailable' using errcode = '23P01';
  end;
  perform set_config('app.change_reason', '', true);
end;
$$;

-- Visit progress. Check-in: hospital admin, on the day. Start and complete:
-- the assigned doctor, while able to practise. No-show: admin or the assigned
-- doctor, once the start time has passed.
create function public.update_appointment_status(p_appointment_id uuid, p_status public.appointment_status)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_appt      public.appointments%rowtype;
  v_uid       uuid := (select auth.uid());
  v_is_admin  boolean;
  v_is_doctor boolean;
  v_tz        text;
begin
  select * into v_appt from public.appointments where id = p_appointment_id for update;
  if not found then
    raise exception 'appointment_not_found' using errcode = '42501';
  end if;
  v_is_admin := private.is_hospital_admin(v_appt.hospital_id);
  v_is_doctor := v_appt.doctor_id = v_uid;
  if not (v_is_admin or v_is_doctor) then
    raise exception 'appointment_not_found' using errcode = '42501';
  end if;
  v_tz := private.hospital_timezone(v_appt.hospital_id);

  if p_status = 'checked_in' then
    if not v_is_admin then
      raise exception 'not_allowed' using errcode = '42501';
    end if;
    if v_appt.status <> 'scheduled' then
      raise exception 'invalid_status_transition' using errcode = '22023';
    end if;
    if (v_appt.starts_at at time zone v_tz)::date <> (now() at time zone v_tz)::date then
      raise exception 'check_in_not_open' using errcode = '22023';
    end if;
    update public.appointments set status = 'checked_in', checked_in_at = now() where id = p_appointment_id;

  elsif p_status in ('in_progress', 'completed') then
    if not v_is_doctor then
      raise exception 'not_allowed' using errcode = '42501';
    end if;
    if not private.is_active_doctor_at(v_appt.hospital_id) then
      raise exception 'not_an_active_verified_doctor' using errcode = '42501';
    end if;
    if (p_status = 'in_progress' and v_appt.status <> 'checked_in')
       or (p_status = 'completed' and v_appt.status <> 'in_progress') then
      raise exception 'invalid_status_transition' using errcode = '22023';
    end if;
    if p_status = 'in_progress' then
      update public.appointments set status = 'in_progress', started_at = now() where id = p_appointment_id;
    else
      update public.appointments set status = 'completed', completed_at = now() where id = p_appointment_id;
    end if;

  elsif p_status = 'no_show' then
    if v_appt.status not in ('scheduled', 'checked_in') then
      raise exception 'invalid_status_transition' using errcode = '22023';
    end if;
    if v_appt.starts_at > now() then
      raise exception 'appointment_not_started' using errcode = '22023';
    end if;
    update public.appointments set status = 'no_show' where id = p_appointment_id;

  else
    -- scheduled / cancelled / requested have their own functions.
    raise exception 'invalid_status_transition' using errcode = '22023';
  end if;
end;
$$;

-- -----------------------------------------------------------------------------
-- Schedules (D25): hospital admins only
-- -----------------------------------------------------------------------------
-- One call adds the same hours on several weekdays, all or nothing.
create function public.add_doctor_schedule(
  p_hospital_id   uuid,
  p_doctor_id     uuid,
  p_weekdays      smallint[],
  p_start_time    time,
  p_end_time      time,
  p_slot_minutes  integer,
  p_valid_from    date default null,
  p_valid_to      date default null,
  p_department_id uuid default null
)
returns uuid[]
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ids   uuid[];
  v_from  date;
begin
  if not private.is_hospital_admin(p_hospital_id) then
    raise exception 'not_hospital_admin' using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.hospital_memberships m
    where m.hospital_id = p_hospital_id and m.user_id = p_doctor_id and m.role = 'doctor' and m.status = 'active'
  ) then
    raise exception 'doctor_not_at_hospital' using errcode = '22023';
  end if;
  perform private.validated_department(p_hospital_id, p_department_id);
  v_from := coalesce(p_valid_from, (now() at time zone private.hospital_timezone(p_hospital_id))::date);
  if p_weekdays is null or cardinality(p_weekdays) = 0
     or exists (select 1 from unnest(p_weekdays) w where w is null or w not between 1 and 7)
     or p_start_time is null or p_end_time is null or p_end_time <= p_start_time
     or p_slot_minutes is null or p_slot_minutes not between 5 and 240
     or p_end_time - p_start_time < make_interval(mins => p_slot_minutes)
     or (p_valid_to is not null and p_valid_to < v_from) then
    raise exception 'invalid_schedule' using errcode = '22023';
  end if;

  begin
    with inserted as (
      insert into public.doctor_schedules (
        doctor_id, hospital_id, department_id, weekday, start_time, end_time, slot_minutes,
        valid_from, valid_to, created_by
      )
      select p_doctor_id, p_hospital_id,
             coalesce(p_department_id, private.doctor_department_at(p_hospital_id, p_doctor_id)),
             w, p_start_time, p_end_time, p_slot_minutes, v_from, p_valid_to, (select auth.uid())
      from (select distinct unnest(p_weekdays) as w) days
      returning id
    )
    select array_agg(id) into v_ids from inserted;
  exception when exclusion_violation then
    raise exception 'schedule_overlaps' using errcode = '23P01';
  end;
  return v_ids;
end;
$$;

-- Ending a schedule removes future slots. Booked appointments stay; admins
-- reschedule them if needed.
create function public.end_doctor_schedule(p_schedule_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_hospital uuid;
begin
  select hospital_id into v_hospital from public.doctor_schedules where id = p_schedule_id and ended_at is null;
  if v_hospital is null or not private.is_hospital_admin(v_hospital) then
    raise exception 'schedule_not_found' using errcode = '42501';
  end if;
  update public.doctor_schedules set ended_at = now(), ended_by = (select auth.uid()) where id = p_schedule_id;
end;
$$;

-- -----------------------------------------------------------------------------
-- Read models (names joined server-side; each caller sees only their rows)
-- -----------------------------------------------------------------------------
create function public.get_my_appointments()
returns table (
  id                  uuid,
  hospital_id         uuid,
  hospital_name       text,
  timezone            text,
  department_name     text,
  doctor_name         text,
  starts_at           timestamptz,
  ends_at             timestamptz,
  status              public.appointment_status,
  reason              text,
  preferred_date      date,
  preferred_period    public.day_period,
  created_via         public.appointment_created_via,
  cancellation_reason text,
  cancelled_by_me     boolean,
  created_at          timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
  select a.id, a.hospital_id, h.name, j.timezone, dep.name, doc.full_name, a.starts_at, a.ends_at,
         a.status, a.reason, a.preferred_date, a.preferred_period, a.created_via, a.cancellation_reason,
         a.cancelled_by = (select auth.uid()), a.created_at
  from public.appointments a
  join public.hospitals h on h.id = a.hospital_id
  join public.jurisdictions j on j.code = h.jurisdiction_code
  left join public.departments dep on dep.id = a.department_id
  left join public.profiles doc on doc.id = a.doctor_id
  where a.patient_id = private.current_patient_id()
  order by coalesce(a.starts_at, a.preferred_date::timestamptz, a.created_at) desc;
$$;

create function public.get_hospital_appointments(
  p_hospital_id    uuid,
  p_from           timestamptz default null,
  p_to             timestamptz default null,
  p_statuses       public.appointment_status[] default null,
  p_appointment_id uuid default null
)
returns table (
  id                  uuid,
  patient_id          uuid,
  patient_name        text,
  record_number       text,
  department_id       uuid,
  department_name     text,
  doctor_id           uuid,
  doctor_name         text,
  doctor_can_practise boolean,
  starts_at           timestamptz,
  ends_at             timestamptz,
  status              public.appointment_status,
  reason              text,
  preferred_date      date,
  preferred_period    public.day_period,
  created_via         public.appointment_created_via,
  cancellation_reason text,
  checked_in_at       timestamptz,
  started_at          timestamptz,
  completed_at        timestamptz,
  cancelled_at        timestamptz,
  created_at          timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not private.is_hospital_admin(p_hospital_id) then
    raise exception 'not_hospital_admin' using errcode = '42501';
  end if;
  return query
  select a.id, a.patient_id, p.full_name, p.record_number, a.department_id, dep.name, a.doctor_id,
         doc.full_name,
         case when a.doctor_id is null then null
              else private.is_active_doctor_at(a.hospital_id, a.doctor_id)
                   and (a.starts_at at time zone private.hospital_timezone(a.hospital_id))::date
                       <= coalesce(private.doctor_licence_valid_until(a.doctor_id), '-infinity'::date) end,
         a.starts_at, a.ends_at, a.status, a.reason, a.preferred_date, a.preferred_period, a.created_via,
         a.cancellation_reason, a.checked_in_at, a.started_at, a.completed_at, a.cancelled_at, a.created_at
  from public.appointments a
  join public.patient_profiles p on p.id = a.patient_id
  left join public.departments dep on dep.id = a.department_id
  left join public.profiles doc on doc.id = a.doctor_id
  where a.hospital_id = p_hospital_id
    and (p_appointment_id is null or a.id = p_appointment_id)
    and (p_from is null or a.starts_at >= p_from)
    and (p_to is null or a.starts_at < p_to)
    and (p_statuses is null or a.status = any (p_statuses))
  order by coalesce(a.starts_at, a.preferred_date::timestamptz, a.created_at), a.created_at
  limit 500;
end;
$$;

create function public.get_doctor_appointments(p_from timestamptz default null, p_to timestamptz default null)
returns table (
  id              uuid,
  hospital_id     uuid,
  hospital_name   text,
  timezone        text,
  patient_name    text,
  record_number   text,
  department_name text,
  starts_at       timestamptz,
  ends_at         timestamptz,
  status          public.appointment_status,
  reason          text
)
language sql
stable
security definer
set search_path = ''
as $$
  select a.id, a.hospital_id, h.name, j.timezone, p.full_name, p.record_number, dep.name,
         a.starts_at, a.ends_at, a.status, a.reason
  from public.appointments a
  join public.hospitals h on h.id = a.hospital_id
  join public.jurisdictions j on j.code = h.jurisdiction_code
  join public.patient_profiles p on p.id = a.patient_id
  left join public.departments dep on dep.id = a.department_id
  where a.doctor_id = (select auth.uid())
    and a.status <> 'requested'
    and (p_from is null or a.starts_at >= p_from)
    and (p_to is null or a.starts_at < p_to)
  order by a.starts_at
  limit 500;
$$;

-- -----------------------------------------------------------------------------
-- Execute grants
-- -----------------------------------------------------------------------------
revoke execute on all functions in schema private from public, anon;
grant execute on all functions in schema private to authenticated, service_role;

revoke execute on function public.get_available_slots(uuid, date, integer, uuid, uuid) from public, anon;
revoke execute on function public.request_appointment(uuid, date, uuid, public.day_period, text, boolean) from public, anon;
revoke execute on function public.book_appointment(uuid, uuid, timestamptz, text, boolean) from public, anon;
revoke execute on function public.cancel_appointment(uuid, text) from public, anon;
revoke execute on function public.create_appointment(uuid, uuid, uuid, date, time, integer, uuid, text) from public, anon;
revoke execute on function public.schedule_appointment(uuid, uuid, date, time, integer, text) from public, anon;
revoke execute on function public.update_appointment_status(uuid, public.appointment_status) from public, anon;
revoke execute on function public.add_doctor_schedule(uuid, uuid, smallint[], time, time, integer, date, date, uuid) from public, anon;
revoke execute on function public.end_doctor_schedule(uuid) from public, anon;
revoke execute on function public.get_my_appointments() from public, anon;
revoke execute on function public.get_hospital_appointments(uuid, timestamptz, timestamptz, public.appointment_status[], uuid) from public, anon;
revoke execute on function public.get_doctor_appointments(timestamptz, timestamptz) from public, anon;

grant execute on function public.get_available_slots(uuid, date, integer, uuid, uuid) to authenticated;
grant execute on function public.request_appointment(uuid, date, uuid, public.day_period, text, boolean) to authenticated;
grant execute on function public.book_appointment(uuid, uuid, timestamptz, text, boolean) to authenticated;
grant execute on function public.cancel_appointment(uuid, text) to authenticated;
grant execute on function public.create_appointment(uuid, uuid, uuid, date, time, integer, uuid, text) to authenticated;
grant execute on function public.schedule_appointment(uuid, uuid, date, time, integer, text) to authenticated;
grant execute on function public.update_appointment_status(uuid, public.appointment_status) to authenticated;
grant execute on function public.add_doctor_schedule(uuid, uuid, smallint[], time, time, integer, date, date, uuid) to authenticated;
grant execute on function public.end_doctor_schedule(uuid) to authenticated;
grant execute on function public.get_my_appointments() to authenticated;
grant execute on function public.get_hospital_appointments(uuid, timestamptz, timestamptz, public.appointment_status[], uuid) to authenticated;
grant execute on function public.get_doctor_appointments(timestamptz, timestamptz) to authenticated;
