-- =============================================================================
-- Phase 5 · Doctor workspace: the clinician-verified record. D31–D35,
-- ARCHITECTURE §5.3 and §6.4.
--
-- * Encounters (visit records) with diagnoses and prescriptions, and verified
--   allergies. Written only through SECURITY DEFINER functions that check: an
--   active, licence-verified doctor at the hospital, a care relationship, and
--   an open chart session (D11). Clients have SELECT only.
-- * D31: a treating doctor can always open the chart on the `own_hospital`
--   basis and create and read their own hospital's records. Other hospitals'
--   records still need the patient's consent (can_view_patient_record).
-- * D32: drafts are editable and visible only to their author. Signing locks a
--   record; corrections are amendments (a new version with a reason) and the
--   old version stays, marked superseded.
-- * D33: patients see every signed record (never drafts).
-- * D34: diagnoses are free text with an optional, format-checked ICD-10 code.
-- * D35: prescriptions are structured free text. A possible allergy match is a
--   warning the doctor must acknowledge (recorded), not a block.
-- * Hospital admins never read any of it (D4). Every change is audited.
-- =============================================================================

create type public.encounter_status as enum ('draft', 'signed', 'superseded', 'discarded');
create type public.diagnosis_status as enum ('provisional', 'confirmed', 'ruled_out');

-- -----------------------------------------------------------------------------
-- Tables
-- -----------------------------------------------------------------------------
create table public.encounters (
  id                  uuid primary key default gen_random_uuid(),
  patient_id          uuid not null references public.patient_profiles (id) on delete restrict,
  hospital_id         uuid not null references public.hospitals (id) on delete restrict,
  doctor_id           uuid not null references public.doctor_profiles (user_id) on delete restrict,
  appointment_id      uuid references public.appointments (id) on delete restrict,
  pre_consultation_id uuid references public.pre_consultations (id) on delete restrict,
  amends_id           uuid references public.encounters (id) on delete restrict,
  amendment_reason    text check (char_length(amendment_reason) between 5 and 500),
  status              public.encounter_status not null default 'draft',
  reason_for_visit    text check (char_length(reason_for_visit) <= 2000),
  history             text check (char_length(history) <= 8000),
  examination         text check (char_length(examination) <= 8000),
  assessment          text check (char_length(assessment) <= 8000),
  plan                text check (char_length(plan) <= 8000),
  follow_up           text check (char_length(follow_up) <= 1000),
  patient_summary     text check (char_length(patient_summary) <= 4000),
  report_reviewed_at  timestamptz,
  started_at          timestamptz not null default now(),
  signed_at           timestamptz,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  constraint encounters_amendment_reason check ((amends_id is null) = (amendment_reason is null)),
  constraint encounters_signed_at check ((status in ('signed', 'superseded')) = (signed_at is not null))
);

-- One visit record per appointment (amendments are versions of it).
create unique index encounters_one_per_appointment
  on public.encounters (appointment_id) where amends_id is null and status <> 'discarded';
-- One live amendment per version.
create unique index encounters_one_amendment
  on public.encounters (amends_id) where status <> 'discarded';
create index encounters_patient_idx on public.encounters (patient_id, hospital_id);
create index encounters_hospital_idx on public.encounters (hospital_id);
create index encounters_doctor_idx on public.encounters (doctor_id, status);
create index encounters_pre_consultation_idx on public.encounters (pre_consultation_id);

create table public.diagnoses (
  id           uuid primary key default gen_random_uuid(),
  encounter_id uuid not null references public.encounters (id) on delete restrict,
  patient_id   uuid not null references public.patient_profiles (id) on delete restrict,
  hospital_id  uuid not null references public.hospitals (id) on delete restrict,
  description  text not null check (char_length(description) between 2 and 300),
  -- D34: optional ICD-10 code, format-checked only (e.g. J20.9, I10, O80).
  icd10_code   text check (icd10_code ~ '^[A-Z][0-9]{2}(\.[0-9A-Z]{1,4})?$'),
  status       public.diagnosis_status not null default 'provisional',
  notes        text check (char_length(notes) <= 1000),
  created_by   uuid not null references public.profiles (id),
  created_at   timestamptz not null default now()
);
create index diagnoses_encounter_idx on public.diagnoses (encounter_id);
create index diagnoses_patient_idx on public.diagnoses (patient_id);
create index diagnoses_hospital_idx on public.diagnoses (hospital_id);
create index diagnoses_created_by_idx on public.diagnoses (created_by);

create table public.prescriptions (
  id                    uuid primary key default gen_random_uuid(),
  encounter_id          uuid not null references public.encounters (id) on delete restrict,
  patient_id            uuid not null references public.patient_profiles (id) on delete restrict,
  hospital_id           uuid not null references public.hospitals (id) on delete restrict,
  medicine              text not null check (char_length(medicine) between 2 and 200),
  strength              text check (char_length(strength) <= 100),
  route                 text not null check (char_length(route) between 2 and 60),
  frequency             text not null check (char_length(frequency) between 2 and 100),
  duration              text check (char_length(duration) <= 100),
  quantity              text check (char_length(quantity) <= 60),
  instructions          text check (char_length(instructions) <= 1000),
  -- D35: the allergies this medicine may match, and that the doctor went ahead.
  allergy_matches       text[] not null default '{}',
  allergy_acknowledged  boolean not null default false,
  created_by            uuid not null references public.profiles (id),
  created_at            timestamptz not null default now(),
  constraint prescriptions_allergy_ack check (cardinality(allergy_matches) = 0 or allergy_acknowledged)
);
create index prescriptions_encounter_idx on public.prescriptions (encounter_id);
create index prescriptions_patient_idx on public.prescriptions (patient_id);
create index prescriptions_hospital_idx on public.prescriptions (hospital_id);
create index prescriptions_created_by_idx on public.prescriptions (created_by);

-- Clinician-verified allergies (patient-reported ones stay in reported_allergies).
create table public.allergies (
  id                  uuid primary key default gen_random_uuid(),
  patient_id          uuid not null references public.patient_profiles (id) on delete restrict,
  hospital_id         uuid not null references public.hospitals (id) on delete restrict,
  substance           text not null check (char_length(substance) between 2 and 200),
  reaction            text check (char_length(reaction) <= 300),
  severity            public.symptom_severity not null default 'unknown',
  encounter_id        uuid references public.encounters (id) on delete restrict,
  reported_allergy_id uuid references public.reported_allergies (id) on delete restrict,
  recorded_by         uuid not null references public.doctor_profiles (user_id) on delete restrict,
  created_at          timestamptz not null default now()
);
create index allergies_patient_idx on public.allergies (patient_id);
create index allergies_hospital_idx on public.allergies (hospital_id);
create index allergies_encounter_idx on public.allergies (encounter_id);
create index allergies_reported_idx on public.allergies (reported_allergy_id);
create index allergies_recorded_by_idx on public.allergies (recorded_by);

-- Draft allergy cross-reactivity terms for the prescribing warning (D35).
-- DRAFT: must be reviewed by a pharmacist before real use.
create table private.allergy_class_members (
  class_term text not null,
  member     text not null,
  primary key (class_term, member)
);
insert into private.allergy_class_members (class_term, member) values
  ('penicillin', 'amoxicillin'), ('penicillin', 'ampicillin'), ('penicillin', 'cloxacillin'),
  ('penicillin', 'flucloxacillin'), ('penicillin', 'piperacillin'), ('penicillin', 'benzylpenicillin'),
  ('penicillin', 'phenoxymethylpenicillin'), ('penicillin', 'co-amoxiclav'), ('penicillin', 'augmentin'),
  ('sulfa', 'sulfamethoxazole'), ('sulfa', 'cotrimoxazole'), ('sulfa', 'co-trimoxazole'), ('sulfa', 'sulfadoxine'),
  ('sulpha', 'sulfamethoxazole'), ('sulpha', 'cotrimoxazole'), ('sulpha', 'co-trimoxazole'),
  ('aspirin', 'ibuprofen'), ('aspirin', 'diclofenac'), ('aspirin', 'naproxen'),
  ('nsaid', 'ibuprofen'), ('nsaid', 'diclofenac'), ('nsaid', 'naproxen'), ('nsaid', 'aspirin'),
  ('cephalosporin', 'ceftriaxone'), ('cephalosporin', 'cefalexin'), ('cephalosporin', 'cefuroxime'),
  ('codeine', 'morphine'), ('codeine', 'tramadol');

-- -----------------------------------------------------------------------------
-- Guards: drafts change, signed records don't (D32); items follow their visit.
-- -----------------------------------------------------------------------------
create function private.guard_encounter_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if old.status = 'draft' then
    if new.status in ('draft', 'signed', 'discarded')
       and (new.id, new.patient_id, new.hospital_id, new.doctor_id, new.appointment_id, new.amends_id,
            new.amendment_reason, new.started_at, new.created_at)
           is not distinct from
           (old.id, old.patient_id, old.hospital_id, old.doctor_id, old.appointment_id, old.amends_id,
            old.amendment_reason, old.started_at, old.created_at) then
      return new;
    end if;
  elsif old.status = 'signed' and new.status = 'superseded'
        and (to_jsonb(new) - 'status' - 'updated_at') = (to_jsonb(old) - 'status' - 'updated_at') then
    return new;
  end if;
  raise exception 'Signed records cannot be changed; amend them instead' using errcode = 'P0001';
end;
$$;

create trigger encounters_guard before update on public.encounters
  for each row execute function private.guard_encounter_update();
create trigger encounters_no_delete before delete on public.encounters
  for each row execute function private.forbid_modification();
create trigger encounters_set_updated_at before update on public.encounters
  for each row execute function private.set_updated_at();

-- Diagnoses and prescriptions are never edited; they can be removed only
-- while their visit record is a draft.
create function private.guard_encounter_item()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE'
     and exists (select 1 from public.encounters e where e.id = old.encounter_id and e.status = 'draft') then
    return old;
  end if;
  raise exception 'Clinical record items are append-only' using errcode = 'P0001';
end;
$$;

create trigger diagnoses_guard before update or delete on public.diagnoses
  for each row execute function private.guard_encounter_item();
create trigger prescriptions_guard before update or delete on public.prescriptions
  for each row execute function private.guard_encounter_item();
create trigger allergies_append_only before update or delete on public.allergies
  for each row execute function private.forbid_modification();

-- Audit: which columns changed, never their values (private.audit_row_change).
create trigger audit_encounters after insert or update on public.encounters
  for each row execute function private.audit_row_change();
create trigger audit_diagnoses after insert or delete on public.diagnoses
  for each row execute function private.audit_row_change();
create trigger audit_prescriptions after insert or delete on public.prescriptions
  for each row execute function private.audit_row_change();
create trigger audit_allergies after insert on public.allergies
  for each row execute function private.audit_row_change();

-- -----------------------------------------------------------------------------
-- Access helpers
-- -----------------------------------------------------------------------------

-- The caller has an open chart session for the patient at this hospital.
create function private.has_open_session(p_patient_id uuid, p_hospital_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.is_active_doctor_at(p_hospital_id) and exists (
    select 1 from public.record_access_sessions s
    where s.patient_id = p_patient_id and s.accessor_id = (select auth.uid())
      and s.hospital_id = p_hospital_id and s.closed_at is null and s.expires_at > now()
  );
$$;

-- Every write: active verified doctor + care relationship + open chart session.
create function private.assert_can_write_record(p_patient_id uuid, p_hospital_id uuid)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not private.is_active_doctor_at(p_hospital_id) then
    raise exception 'not_an_active_verified_doctor' using errcode = '42501';
  end if;
  if not private.has_care_relationship(p_patient_id, (select auth.uid()), p_hospital_id) then
    raise exception 'no_care_relationship' using errcode = '42501';
  end if;
  if not private.has_open_session(p_patient_id, p_hospital_id) then
    raise exception 'chart_session_required' using errcode = '42501';
  end if;
end;
$$;

-- Visit records: signed versions follow can_view_patient_record (the encounter
-- itself, or the item's own type when a consent selects it); drafts are
-- visible only to their author while they can practise there.
create function private.can_view_encounter(
  p_encounter_id uuid,
  p_item_type    public.record_resource_type default 'encounter',
  p_item_id      uuid default null
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.encounters e
    where e.id = p_encounter_id
      and (
        (e.status in ('signed', 'superseded')
         and (public.can_view_patient_record(e.patient_id, e.hospital_id, 'encounter', e.id)
              or (p_item_id is not null
                  and public.can_view_patient_record(e.patient_id, e.hospital_id, p_item_type, p_item_id))))
        or (e.status = 'draft' and e.doctor_id = (select auth.uid()) and private.is_active_doctor_at(e.hospital_id))
      )
  );
$$;

-- A draft the caller may edit (author, still able to write).
create function private.editable_encounter(p_encounter_id uuid)
returns public.encounters
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_e public.encounters%rowtype;
begin
  select * into v_e from public.encounters where id = p_encounter_id for update;
  if not found or v_e.doctor_id <> (select auth.uid()) or v_e.status <> 'draft' then
    if found and v_e.doctor_id = (select auth.uid()) then
      raise exception 'encounter_not_editable' using errcode = '22023';
    end if;
    raise exception 'encounter_not_found' using errcode = '42501';
  end if;
  perform private.assert_can_write_record(v_e.patient_id, v_e.hospital_id);
  return v_e;
end;
$$;

-- D31: the hospital holds records once it has signed one.
create or replace function private.hospital_holds_records(p_patient_id uuid, p_hospital_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.encounters e
                 where e.patient_id = p_patient_id and e.hospital_id = p_hospital_id
                   and e.status in ('signed', 'superseded'))
      or exists (select 1 from public.allergies a
                 where a.patient_id = p_patient_id and a.hospital_id = p_hospital_id);
$$;

-- "Review before sharing" counts now include the clinical record (current
-- signed versions only).
create or replace function private.count_patient_records(p_patient_id uuid, p_resource_type public.record_resource_type)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select case p_resource_type
    when 'pre_consultation_report' then
      (select count(*)::int from public.pre_consultations pc where pc.patient_id = p_patient_id and pc.status = 'shared')
    when 'encounter' then
      (select count(*)::int from public.encounters e where e.patient_id = p_patient_id and e.status = 'signed')
    when 'diagnosis' then
      (select count(*)::int from public.diagnoses d join public.encounters e on e.id = d.encounter_id
       where d.patient_id = p_patient_id and e.status = 'signed')
    when 'prescription' then
      (select count(*)::int from public.prescriptions r join public.encounters e on e.id = r.encounter_id
       where r.patient_id = p_patient_id and e.status = 'signed')
    when 'allergy' then
      (select count(*)::int from public.allergies a where a.patient_id = p_patient_id)
    else 0
  end;
$$;

-- -----------------------------------------------------------------------------
-- open_patient_chart (§5.3), D31: with a care relationship, the doctor always
-- has the `own_hospital` basis; a consent (preferred) adds other hospitals'
-- records. Otherwise unchanged from Phase 1.
-- -----------------------------------------------------------------------------
create or replace function public.open_patient_chart(
  p_patient_id    uuid,
  p_hospital_id   uuid,
  p_reason        text default null,
  p_emergency     boolean default false,
  p_justification text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid        uuid := (select auth.uid());
  v_basis      public.access_basis;
  v_consent_id uuid;
  v_minutes    integer;
  v_session_id uuid;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;
  -- Emergency access needs patient notification and admin review (D12);
  -- that workflow ships in Phase 7.
  if p_emergency then
    raise exception 'emergency_access_not_enabled' using errcode = '42501';
  end if;
  if not private.is_active_doctor_at(p_hospital_id) then
    raise exception 'not_an_active_verified_doctor' using errcode = '42501';
  end if;
  if not private.has_care_relationship(p_patient_id, v_uid, p_hospital_id) then
    raise exception 'no_care_relationship' using errcode = '42501';
  end if;

  select c.id into v_consent_id
  from public.sharing_consents c
  where c.patient_id = p_patient_id
    and c.status = 'active'
    and c.granted_at <= now()
    and (c.expires_at is null or c.expires_at > now())
    and (c.grantee_hospital_id = p_hospital_id or c.grantee_professional_id = v_uid)
  order by (c.scope = 'full_history') desc, c.granted_at desc
  limit 1;

  v_basis := case when v_consent_id is not null then 'consent' else 'own_hospital' end;

  select h.access_session_minutes into v_minutes from public.hospitals h where h.id = p_hospital_id;

  update public.record_access_sessions
     set closed_at = now(), closed_reason = 'superseded'
   where accessor_id = v_uid and patient_id = p_patient_id and hospital_id = p_hospital_id
     and closed_at is null;

  insert into public.record_access_sessions (
    patient_id, accessor_id, hospital_id, basis, consent_id, reason, expires_at
  ) values (
    p_patient_id, v_uid, p_hospital_id, v_basis, v_consent_id, left(p_reason, 500),
    now() + make_interval(mins => v_minutes)
  )
  returning id into v_session_id;

  perform private.write_audit(
    'chart.opened', 'record_access_sessions', v_session_id, p_hospital_id, p_patient_id,
    jsonb_build_object('basis', v_basis, 'consent_id', v_consent_id,
                       'holds_records', private.hospital_holds_records(p_patient_id, p_hospital_id))
  );
  return v_session_id;
end;
$$;

-- -----------------------------------------------------------------------------
-- RLS: SELECT only; writes go through the functions below.
-- -----------------------------------------------------------------------------
alter table public.encounters enable row level security;
alter table public.diagnoses enable row level security;
alter table public.prescriptions enable row level security;
alter table public.allergies enable row level security;
alter table private.allergy_class_members enable row level security;

grant select on public.encounters, public.diagnoses, public.prescriptions, public.allergies to authenticated;

create policy encounters_read on public.encounters
  for select to authenticated using (private.can_view_encounter(id));
create policy diagnoses_read on public.diagnoses
  for select to authenticated using (private.can_view_encounter(encounter_id, 'diagnosis', id));
create policy prescriptions_read on public.prescriptions
  for select to authenticated using (private.can_view_encounter(encounter_id, 'prescription', id));
create policy allergies_read on public.allergies
  for select to authenticated using (public.can_view_patient_record(patient_id, hospital_id, 'allergy', id));

-- -----------------------------------------------------------------------------
-- Doctor functions
-- -----------------------------------------------------------------------------
create function public.start_encounter(p_patient_id uuid, p_hospital_id uuid, p_appointment_id uuid default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid  uuid := (select auth.uid());
  v_appt public.appointments%rowtype;
  v_pc   uuid;
  v_id   uuid;
  v_doc  uuid;
begin
  perform private.assert_can_write_record(p_patient_id, p_hospital_id);

  if p_appointment_id is not null then
    select * into v_appt from public.appointments where id = p_appointment_id;
    if not found or v_appt.patient_id <> p_patient_id or v_appt.hospital_id <> p_hospital_id
       or v_appt.doctor_id is distinct from v_uid
       or v_appt.status in ('requested', 'cancelled', 'no_show') then
      raise exception 'appointment_not_for_encounter' using errcode = '22023';
    end if;
    select e.id, e.doctor_id into v_id, v_doc from public.encounters e
    where e.appointment_id = p_appointment_id and e.amends_id is null and e.status <> 'discarded';
    if v_id is not null then
      if v_doc = v_uid then
        return v_id;
      end if;
      raise exception 'encounter_exists' using errcode = '22023';
    end if;
    -- The summary the patient shared for this appointment, if still shared.
    select pc.id into v_pc from public.pre_consultations pc
    where pc.appointment_id = p_appointment_id and pc.status = 'shared'
      and public.can_view_patient_record(pc.patient_id, null, 'pre_consultation_report', pc.id)
    limit 1;
  end if;

  insert into public.encounters (patient_id, hospital_id, doctor_id, appointment_id, pre_consultation_id, reason_for_visit)
  values (p_patient_id, p_hospital_id, v_uid, p_appointment_id, v_pc, left(v_appt.reason, 2000))
  returning id into v_id;
  return v_id;
end;
$$;

create function public.save_encounter_draft(
  p_encounter_id     uuid,
  p_reason_for_visit text,
  p_history          text,
  p_examination      text,
  p_assessment       text,
  p_plan             text,
  p_follow_up        text,
  p_patient_summary  text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.editable_encounter(p_encounter_id);
  if char_length(p_reason_for_visit) > 2000 or char_length(p_history) > 8000 or char_length(p_examination) > 8000
     or char_length(p_assessment) > 8000 or char_length(p_plan) > 8000 or char_length(p_follow_up) > 1000
     or char_length(p_patient_summary) > 4000 then
    raise exception 'encounter_too_long' using errcode = '22023';
  end if;
  update public.encounters
     set reason_for_visit = nullif(trim(p_reason_for_visit), ''),
         history          = nullif(trim(p_history), ''),
         examination      = nullif(trim(p_examination), ''),
         assessment       = nullif(trim(p_assessment), ''),
         plan             = nullif(trim(p_plan), ''),
         follow_up        = nullif(trim(p_follow_up), ''),
         patient_summary  = nullif(trim(p_patient_summary), '')
   where id = p_encounter_id;
end;
$$;

create function public.add_diagnosis(
  p_encounter_id uuid,
  p_description  text,
  p_icd10_code   text default null,
  p_status       public.diagnosis_status default 'provisional',
  p_notes        text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_e    public.encounters%rowtype := private.editable_encounter(p_encounter_id);
  v_code text := nullif(upper(trim(p_icd10_code)), '');
  v_id   uuid;
begin
  if char_length(trim(coalesce(p_description, ''))) not between 2 and 300 or char_length(p_notes) > 1000 then
    raise exception 'invalid_diagnosis' using errcode = '22023';
  end if;
  if v_code is not null and v_code !~ '^[A-Z][0-9]{2}(\.[0-9A-Z]{1,4})?$' then
    raise exception 'invalid_icd10_code' using errcode = '22023';
  end if;
  insert into public.diagnoses (encounter_id, patient_id, hospital_id, description, icd10_code, status, notes, created_by)
  values (v_e.id, v_e.patient_id, v_e.hospital_id, trim(p_description), v_code, coalesce(p_status, 'provisional'),
          nullif(trim(p_notes), ''), (select auth.uid()))
  returning id into v_id;
  return v_id;
end;
$$;

-- Allergies (verified, or patient-reported in a summary) that the caller can
-- see and that the medicine may match: by name, or by a draft drug class.
create function private.prescription_allergy_matches(p_patient_id uuid, p_medicine text)
returns text[]
language sql
stable
security definer
set search_path = ''
as $$
  with m as (select lower(trim(p_medicine)) as med),
  known as (
    select a.substance from public.allergies a
    where a.patient_id = p_patient_id
      and public.can_view_patient_record(a.patient_id, a.hospital_id, 'allergy', a.id)
    union
    select r.substance from public.reported_allergies r
    where r.patient_id = p_patient_id
      and public.can_view_patient_record(r.patient_id, null, 'pre_consultation_report', r.pre_consultation_id)
  )
  select coalesce(array_agg(distinct k.substance order by k.substance), '{}')
  from known k, m
  where char_length(trim(k.substance)) >= 3
    and (
      (char_length(split_part(lower(trim(k.substance)), ' ', 1)) >= 4
       and m.med like '%' || split_part(lower(trim(k.substance)), ' ', 1) || '%')
      or (char_length(split_part(m.med, ' ', 1)) >= 4
          and lower(k.substance) like '%' || split_part(m.med, ' ', 1) || '%')
      or exists (select 1 from private.allergy_class_members c
                 where lower(k.substance) like '%' || c.class_term || '%' and m.med like '%' || c.member || '%')
    );
$$;

create function public.add_prescription(
  p_encounter_id         uuid,
  p_medicine             text,
  p_route                text,
  p_frequency            text,
  p_strength             text default null,
  p_duration             text default null,
  p_quantity             text default null,
  p_instructions         text default null,
  p_allergy_acknowledged boolean default false
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_e       public.encounters%rowtype := private.editable_encounter(p_encounter_id);
  v_matches text[];
  v_id      uuid;
begin
  if char_length(trim(coalesce(p_medicine, ''))) not between 2 and 200
     or char_length(trim(coalesce(p_route, ''))) not between 2 and 60
     or char_length(trim(coalesce(p_frequency, ''))) not between 2 and 100
     or char_length(p_strength) > 100 or char_length(p_duration) > 100 or char_length(p_quantity) > 60
     or char_length(p_instructions) > 1000 then
    raise exception 'invalid_prescription' using errcode = '22023';
  end if;
  v_matches := private.prescription_allergy_matches(v_e.patient_id, p_medicine);
  if cardinality(v_matches) > 0 and not coalesce(p_allergy_acknowledged, false) then
    raise exception 'allergy_conflict' using errcode = '22023', detail = array_to_string(v_matches, ', ');
  end if;
  insert into public.prescriptions (encounter_id, patient_id, hospital_id, medicine, strength, route, frequency,
                                    duration, quantity, instructions, allergy_matches, allergy_acknowledged, created_by)
  values (v_e.id, v_e.patient_id, v_e.hospital_id, trim(p_medicine), nullif(trim(p_strength), ''), trim(p_route),
          trim(p_frequency), nullif(trim(p_duration), ''), nullif(trim(p_quantity), ''), nullif(trim(p_instructions), ''),
          v_matches, cardinality(v_matches) > 0, (select auth.uid()))
  returning id into v_id;
  return v_id;
end;
$$;

create function public.remove_encounter_item(p_encounter_id uuid, p_kind text, p_item_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.editable_encounter(p_encounter_id);
  if p_kind = 'diagnosis' then
    delete from public.diagnoses where id = p_item_id and encounter_id = p_encounter_id;
  elsif p_kind = 'prescription' then
    delete from public.prescriptions where id = p_item_id and encounter_id = p_encounter_id;
  else
    raise exception 'invalid_input' using errcode = '22023';
  end if;
end;
$$;

create function public.mark_pre_consultation_reviewed(p_encounter_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_e public.encounters%rowtype := private.editable_encounter(p_encounter_id);
begin
  if v_e.pre_consultation_id is null
     or not public.can_view_patient_record(v_e.patient_id, null, 'pre_consultation_report', v_e.pre_consultation_id) then
    raise exception 'no_access' using errcode = '42501';
  end if;
  update public.encounters set report_reviewed_at = now() where id = p_encounter_id;
end;
$$;

-- Signing locks the record (D32) and tells the patient it is ready.
create function public.sign_encounter(p_encounter_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_e    public.encounters%rowtype := private.editable_encounter(p_encounter_id);
  v_user uuid;
begin
  if coalesce(trim(v_e.reason_for_visit), '') = '' or coalesce(trim(v_e.assessment), '') = ''
     or coalesce(trim(v_e.plan), '') = '' or coalesce(trim(v_e.patient_summary), '') = '' then
    raise exception 'encounter_incomplete' using errcode = '22023';
  end if;
  update public.encounters set status = 'signed', signed_at = now() where id = p_encounter_id;
  if v_e.amends_id is not null then
    update public.encounters set status = 'superseded' where id = v_e.amends_id and status = 'signed';
  end if;
  select p.user_id into v_user from public.patient_profiles p where p.id = v_e.patient_id;
  if v_user is not null then
    insert into public.notifications (user_id, type, payload)
    values (v_user, case when v_e.amends_id is null then 'encounter.signed' else 'encounter.amended' end,
            jsonb_build_object('encounter_id', p_encounter_id));
  end if;
  perform private.write_audit(case when v_e.amends_id is null then 'encounter.signed' else 'encounter.amended' end,
    'encounters', p_encounter_id, v_e.hospital_id, v_e.patient_id,
    jsonb_build_object('amends_id', v_e.amends_id));
end;
$$;

create function public.discard_encounter_draft(p_encounter_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.editable_encounter(p_encounter_id);
  update public.encounters set status = 'discarded' where id = p_encounter_id;
end;
$$;

-- Corrections (D32): a new draft version, with a reason, copying the visit's
-- diagnoses and prescriptions. Any treating doctor at the hospital may amend.
create function public.amend_encounter(p_encounter_id uuid, p_reason text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_e   public.encounters%rowtype;
  v_id  uuid;
begin
  select * into v_e from public.encounters where id = p_encounter_id for update;
  if not found then
    raise exception 'encounter_not_found' using errcode = '42501';
  end if;
  -- Doctor, care relationship and open chart first, then the record itself.
  perform private.assert_can_write_record(v_e.patient_id, v_e.hospital_id);
  if not private.can_view_encounter(p_encounter_id) then
    raise exception 'encounter_not_found' using errcode = '42501';
  end if;
  if v_e.status <> 'signed' then
    raise exception 'encounter_not_editable' using errcode = '22023';
  end if;
  if char_length(trim(coalesce(p_reason, ''))) not between 5 and 500 then
    raise exception 'amendment_reason_required' using errcode = '22023';
  end if;
  if exists (select 1 from public.encounters where amends_id = p_encounter_id and status = 'draft') then
    raise exception 'amendment_in_progress' using errcode = '22023';
  end if;

  insert into public.encounters (patient_id, hospital_id, doctor_id, appointment_id, pre_consultation_id, amends_id,
                                 amendment_reason, reason_for_visit, history, examination, assessment, plan,
                                 follow_up, patient_summary, report_reviewed_at)
  values (v_e.patient_id, v_e.hospital_id, v_uid, v_e.appointment_id, v_e.pre_consultation_id, v_e.id, trim(p_reason),
          v_e.reason_for_visit, v_e.history, v_e.examination, v_e.assessment, v_e.plan, v_e.follow_up,
          v_e.patient_summary, v_e.report_reviewed_at)
  returning id into v_id;

  insert into public.diagnoses (encounter_id, patient_id, hospital_id, description, icd10_code, status, notes, created_by)
  select v_id, d.patient_id, d.hospital_id, d.description, d.icd10_code, d.status, d.notes, v_uid
  from public.diagnoses d where d.encounter_id = v_e.id order by d.created_at;
  insert into public.prescriptions (encounter_id, patient_id, hospital_id, medicine, strength, route, frequency, duration,
                                    quantity, instructions, allergy_matches, allergy_acknowledged, created_by)
  select v_id, r.patient_id, r.hospital_id, r.medicine, r.strength, r.route, r.frequency, r.duration, r.quantity,
         r.instructions, r.allergy_matches, r.allergy_acknowledged, v_uid
  from public.prescriptions r where r.encounter_id = v_e.id order by r.created_at;
  return v_id;
end;
$$;

create function public.record_allergy(
  p_patient_id          uuid,
  p_hospital_id         uuid,
  p_substance           text,
  p_reaction            text default null,
  p_severity            public.symptom_severity default 'unknown',
  p_reported_allergy_id uuid default null,
  p_encounter_id        uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  perform private.assert_can_write_record(p_patient_id, p_hospital_id);
  if char_length(trim(coalesce(p_substance, ''))) not between 2 and 200 or char_length(p_reaction) > 300 then
    raise exception 'invalid_allergy' using errcode = '22023';
  end if;
  if p_reported_allergy_id is not null and not exists (
       select 1 from public.reported_allergies r
       where r.id = p_reported_allergy_id and r.patient_id = p_patient_id
         and public.can_view_patient_record(r.patient_id, null, 'pre_consultation_report', r.pre_consultation_id)) then
    raise exception 'no_access' using errcode = '42501';
  end if;
  if p_encounter_id is not null and not exists (
       select 1 from public.encounters e
       where e.id = p_encounter_id and e.patient_id = p_patient_id and e.hospital_id = p_hospital_id) then
    raise exception 'encounter_not_found' using errcode = '42501';
  end if;
  insert into public.allergies (patient_id, hospital_id, substance, reaction, severity, encounter_id,
                                reported_allergy_id, recorded_by)
  values (p_patient_id, p_hospital_id, trim(p_substance), nullif(trim(p_reaction), ''), coalesce(p_severity, 'unknown'),
          p_encounter_id, p_reported_allergy_id, (select auth.uid()))
  returning id into v_id;
  return v_id;
end;
$$;

-- -----------------------------------------------------------------------------
-- Read helpers
-- -----------------------------------------------------------------------------

-- Names of the clinicians who wrote records the caller can see (a directory
-- fact, not patient data); only doctor accounts are resolved.
create function public.get_record_authors(p_ids uuid[])
returns table (id uuid, full_name text)
language sql
stable
security definer
set search_path = ''
as $$
  select p.id, p.full_name from public.profiles p
  join public.doctor_profiles d on d.user_id = p.id
  where p.id = any (p_ids)
  limit 200;
$$;

-- Pre-consultation summaries of this patient that the caller may open now.
create function public.get_patient_shared_reports(p_patient_id uuid)
returns table (pre_consultation_id uuid, appointment_id uuid, appointment_starts_at timestamptz, shared_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select pc.id, pc.appointment_id, a.starts_at, pc.shared_at
  from public.pre_consultations pc
  join public.appointments a on a.id = pc.appointment_id
  where pc.patient_id = p_patient_id and pc.status = 'shared'
    and private.current_patient_id() is distinct from p_patient_id
    and public.can_view_patient_record(pc.patient_id, null, 'pre_consultation_report', pc.id)
  order by pc.shared_at desc;
$$;

-- -----------------------------------------------------------------------------
-- Execute grants
-- -----------------------------------------------------------------------------
revoke execute on all functions in schema private from public, anon;
grant execute on all functions in schema private to authenticated, service_role;

revoke execute on function public.start_encounter(uuid, uuid, uuid) from public, anon;
revoke execute on function public.save_encounter_draft(uuid, text, text, text, text, text, text, text) from public, anon;
revoke execute on function public.add_diagnosis(uuid, text, text, public.diagnosis_status, text) from public, anon;
revoke execute on function public.add_prescription(uuid, text, text, text, text, text, text, text, boolean) from public, anon;
revoke execute on function public.remove_encounter_item(uuid, text, uuid) from public, anon;
revoke execute on function public.mark_pre_consultation_reviewed(uuid) from public, anon;
revoke execute on function public.sign_encounter(uuid) from public, anon;
revoke execute on function public.discard_encounter_draft(uuid) from public, anon;
revoke execute on function public.amend_encounter(uuid, text) from public, anon;
revoke execute on function public.record_allergy(uuid, uuid, text, text, public.symptom_severity, uuid, uuid) from public, anon;
revoke execute on function public.get_record_authors(uuid[]) from public, anon;
revoke execute on function public.get_patient_shared_reports(uuid) from public, anon;

grant execute on function public.start_encounter(uuid, uuid, uuid) to authenticated;
grant execute on function public.save_encounter_draft(uuid, text, text, text, text, text, text, text) to authenticated;
grant execute on function public.add_diagnosis(uuid, text, text, public.diagnosis_status, text) to authenticated;
grant execute on function public.add_prescription(uuid, text, text, text, text, text, text, text, boolean) to authenticated;
grant execute on function public.remove_encounter_item(uuid, text, uuid) to authenticated;
grant execute on function public.mark_pre_consultation_reviewed(uuid) to authenticated;
grant execute on function public.sign_encounter(uuid) to authenticated;
grant execute on function public.discard_encounter_draft(uuid) to authenticated;
grant execute on function public.amend_encounter(uuid, text) to authenticated;
grant execute on function public.record_allergy(uuid, uuid, text, text, public.symptom_severity, uuid, uuid) to authenticated;
grant execute on function public.get_record_authors(uuid[]) to authenticated;
grant execute on function public.get_patient_shared_reports(uuid) to authenticated;
