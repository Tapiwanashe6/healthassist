-- =============================================================================
-- Phase 6 · Longitudinal record. D36–D40, ARCHITECTURE §5.3, §6.4.
--
-- * Medication list (D36): entries plus a final change (stopped / entered in
--   error), both append-only. Signing a visit adds its prescriptions; doctors
--   record medicines from elsewhere; patients may add their own (labelled).
--   No medicine catalogue.
-- * Investigations and results (D37): ordered on a visit, resulted later at the
--   same hospital, corrections are new versions. Patients see a result only
--   after a doctor has reviewed (released) it.
-- * Documents (D38): private bucket `patient-documents`, path
--   patients/{patient_id}/{document_id}. Storage access is tied to the
--   document row. No virus scanning yet (required before production).
-- * Treatment outcomes (D39): patient-reported or clinician-recorded; a
--   patient's outcome belongs to the hospital of the visit it is about.
-- * Allergy status: resolved / entered in error, append-only.
-- * Every table: RLS SELECT only, writes through SECURITY DEFINER functions,
--   audited. Hospital admins read nothing clinical (D4).
-- =============================================================================

create type public.medication_source as enum ('prescription', 'clinician', 'patient');
create type public.record_change_kind as enum ('stopped', 'resolved', 'entered_in_error');
create type public.investigation_kind as enum ('laboratory', 'imaging', 'other');
create type public.result_interpretation as enum ('normal', 'abnormal', 'inconclusive');
create type public.document_category as enum ('lab_report', 'imaging', 'letter', 'discharge_summary', 'other');
create type public.document_status as enum ('pending', 'available', 'withdrawn');
create type public.record_reporter as enum ('patient', 'clinician');
create type public.outcome_rating as enum ('better', 'same', 'worse', 'resolved');

-- -----------------------------------------------------------------------------
-- Prescriptions remember the prescription they were copied from in a
-- correction, so the medication list follows the original (D36).
-- -----------------------------------------------------------------------------
alter table public.prescriptions add column origin_id uuid references public.prescriptions (id) on delete restrict;
create index prescriptions_origin_idx on public.prescriptions (origin_id);

-- -----------------------------------------------------------------------------
-- Medications (D36)
-- -----------------------------------------------------------------------------
create table public.medications (
  id              uuid primary key default gen_random_uuid(),
  patient_id      uuid not null references public.patient_profiles (id) on delete restrict,
  -- Null for a medicine the patient added themselves.
  hospital_id     uuid references public.hospitals (id) on delete restrict,
  source          public.medication_source not null,
  prescription_id uuid unique references public.prescriptions (id) on delete restrict,
  encounter_id    uuid references public.encounters (id) on delete restrict,
  medicine        text not null check (char_length(medicine) between 2 and 200),
  strength        text check (char_length(strength) <= 100),
  route           text check (char_length(route) <= 60),
  frequency       text check (char_length(frequency) <= 100),
  duration        text check (char_length(duration) <= 100),
  instructions    text check (char_length(instructions) <= 1000),
  started_on      date,
  recorded_by     uuid not null references public.profiles (id) on delete restrict,
  created_at      timestamptz not null default now(),
  constraint medications_patient_source check ((source = 'patient') = (hospital_id is null)),
  constraint medications_prescription_source check ((source = 'prescription') = (prescription_id is not null))
);
create index medications_patient_idx on public.medications (patient_id);
create index medications_hospital_idx on public.medications (hospital_id);
create index medications_encounter_idx on public.medications (encounter_id);
create index medications_recorded_by_idx on public.medications (recorded_by);

-- A medicine's one final change: stopped, or entered in error.
create table public.medication_changes (
  id            uuid primary key default gen_random_uuid(),
  medication_id uuid not null unique references public.medications (id) on delete restrict,
  patient_id    uuid not null references public.patient_profiles (id) on delete restrict,
  -- The hospital of the doctor who made the change; null when the patient did.
  hospital_id   uuid references public.hospitals (id) on delete restrict,
  kind          public.record_change_kind not null check (kind in ('stopped', 'entered_in_error')),
  reason        text not null check (char_length(reason) between 5 and 500),
  changed_by    uuid not null references public.profiles (id) on delete restrict,
  created_at    timestamptz not null default now()
);
create index medication_changes_patient_idx on public.medication_changes (patient_id);
create index medication_changes_hospital_idx on public.medication_changes (hospital_id);
create index medication_changes_changed_by_idx on public.medication_changes (changed_by);

-- -----------------------------------------------------------------------------
-- Investigations and results (D37)
-- -----------------------------------------------------------------------------
create table public.investigations (
  id             uuid primary key default gen_random_uuid(),
  encounter_id   uuid not null references public.encounters (id) on delete restrict,
  patient_id     uuid not null references public.patient_profiles (id) on delete restrict,
  hospital_id    uuid not null references public.hospitals (id) on delete restrict,
  kind           public.investigation_kind not null,
  name           text not null check (char_length(name) between 2 and 200),
  clinical_notes text check (char_length(clinical_notes) <= 1000),
  ordered_by     uuid not null references public.doctor_profiles (user_id) on delete restrict,
  created_at     timestamptz not null default now()
);
create index investigations_encounter_idx on public.investigations (encounter_id);
create index investigations_patient_idx on public.investigations (patient_id);
create index investigations_hospital_idx on public.investigations (hospital_id);
create index investigations_ordered_by_idx on public.investigations (ordered_by);

create table public.investigation_results (
  id                uuid primary key default gen_random_uuid(),
  investigation_id  uuid not null references public.investigations (id) on delete restrict,
  patient_id        uuid not null references public.patient_profiles (id) on delete restrict,
  hospital_id       uuid not null references public.hospitals (id) on delete restrict,
  result_text       text not null check (char_length(result_text) between 1 and 4000),
  interpretation    public.result_interpretation not null,
  resulted_on       date not null,
  -- A correction is a new version; the earlier one stays.
  supersedes_id     uuid unique references public.investigation_results (id) on delete restrict,
  correction_reason text check (char_length(correction_reason) between 5 and 500),
  recorded_by       uuid not null references public.doctor_profiles (user_id) on delete restrict,
  created_at        timestamptz not null default now(),
  constraint investigation_results_correction check ((supersedes_id is null) = (correction_reason is null))
);
-- One original result per investigation; later versions are corrections.
create unique index investigation_results_one_original
  on public.investigation_results (investigation_id) where supersedes_id is null;
create index investigation_results_patient_idx on public.investigation_results (patient_id);
create index investigation_results_hospital_idx on public.investigation_results (hospital_id);
create index investigation_results_recorded_by_idx on public.investigation_results (recorded_by);

-- D37: a doctor's review releases a result to the patient.
create table public.result_reviews (
  id                  uuid primary key default gen_random_uuid(),
  result_id           uuid not null unique references public.investigation_results (id) on delete restrict,
  patient_id          uuid not null references public.patient_profiles (id) on delete restrict,
  hospital_id         uuid not null references public.hospitals (id) on delete restrict,
  comment_for_patient text check (char_length(comment_for_patient) <= 2000),
  reviewed_by         uuid not null references public.doctor_profiles (user_id) on delete restrict,
  created_at          timestamptz not null default now()
);
create index result_reviews_patient_idx on public.result_reviews (patient_id);
create index result_reviews_hospital_idx on public.result_reviews (hospital_id);
create index result_reviews_reviewed_by_idx on public.result_reviews (reviewed_by);

-- -----------------------------------------------------------------------------
-- Documents (D38)
-- -----------------------------------------------------------------------------
create table public.documents (
  id               uuid primary key default gen_random_uuid(),
  patient_id       uuid not null references public.patient_profiles (id) on delete restrict,
  -- Null for a patient's own upload (shared only by consent).
  hospital_id      uuid references public.hospitals (id) on delete restrict,
  encounter_id     uuid references public.encounters (id) on delete restrict,
  uploader         public.record_reporter not null,
  uploaded_by      uuid not null references public.profiles (id) on delete restrict,
  title            text not null check (char_length(title) between 2 and 200),
  category         public.document_category not null,
  mime_type        text not null check (mime_type in ('application/pdf', 'image/jpeg', 'image/png')),
  size_bytes       integer not null check (size_bytes between 1 and 10485760),
  storage_path     text not null unique,
  status           public.document_status not null default 'pending',
  available_at     timestamptz,
  withdrawn_at     timestamptz,
  withdrawn_reason text check (char_length(withdrawn_reason) <= 500),
  created_at       timestamptz not null default now(),
  constraint documents_uploader_hospital check ((uploader = 'patient') = (hospital_id is null)),
  constraint documents_path check (storage_path = 'patients/' || patient_id::text || '/' || id::text),
  constraint documents_available check ((status = 'pending') = (available_at is null)),
  constraint documents_withdrawn check ((status = 'withdrawn') = (withdrawn_at is not null)),
  constraint documents_withdraw_own check (status <> 'withdrawn' or uploader = 'patient')
);
create index documents_patient_idx on public.documents (patient_id, status);
create index documents_hospital_idx on public.documents (hospital_id);
create index documents_encounter_idx on public.documents (encounter_id);
create index documents_uploaded_by_idx on public.documents (uploaded_by);

-- -----------------------------------------------------------------------------
-- Treatment outcomes (D39)
-- -----------------------------------------------------------------------------
create table public.treatment_outcomes (
  id           uuid primary key default gen_random_uuid(),
  encounter_id uuid not null references public.encounters (id) on delete restrict,
  patient_id   uuid not null references public.patient_profiles (id) on delete restrict,
  -- Always the hospital of the visit (D39).
  hospital_id  uuid not null references public.hospitals (id) on delete restrict,
  reported_by  public.record_reporter not null,
  rating       public.outcome_rating not null,
  note         text check (char_length(note) <= 1000),
  recorded_by  uuid not null references public.profiles (id) on delete restrict,
  created_at   timestamptz not null default now()
);
create index treatment_outcomes_encounter_idx on public.treatment_outcomes (encounter_id);
create index treatment_outcomes_patient_idx on public.treatment_outcomes (patient_id);
create index treatment_outcomes_hospital_idx on public.treatment_outcomes (hospital_id);
create index treatment_outcomes_recorded_by_idx on public.treatment_outcomes (recorded_by);

-- -----------------------------------------------------------------------------
-- Allergy status (resolved / entered in error), one final change per allergy.
-- -----------------------------------------------------------------------------
create table public.allergy_status_changes (
  id          uuid primary key default gen_random_uuid(),
  allergy_id  uuid not null unique references public.allergies (id) on delete restrict,
  patient_id  uuid not null references public.patient_profiles (id) on delete restrict,
  hospital_id uuid not null references public.hospitals (id) on delete restrict,
  kind        public.record_change_kind not null check (kind in ('resolved', 'entered_in_error')),
  reason      text not null check (char_length(reason) between 5 and 500),
  changed_by  uuid not null references public.doctor_profiles (user_id) on delete restrict,
  created_at  timestamptz not null default now()
);
create index allergy_status_changes_patient_idx on public.allergy_status_changes (patient_id);
create index allergy_status_changes_hospital_idx on public.allergy_status_changes (hospital_id);
create index allergy_status_changes_changed_by_idx on public.allergy_status_changes (changed_by);

-- -----------------------------------------------------------------------------
-- Guards and audit
-- -----------------------------------------------------------------------------
create trigger medications_append_only before update or delete on public.medications
  for each row execute function private.forbid_modification();
create trigger medication_changes_append_only before update or delete on public.medication_changes
  for each row execute function private.forbid_modification();
-- Orders follow their visit: removable only while it is a draft.
create trigger investigations_guard before update or delete on public.investigations
  for each row execute function private.guard_encounter_item();
create trigger investigation_results_append_only before update or delete on public.investigation_results
  for each row execute function private.forbid_modification();
create trigger result_reviews_append_only before update or delete on public.result_reviews
  for each row execute function private.forbid_modification();
create trigger treatment_outcomes_append_only before update or delete on public.treatment_outcomes
  for each row execute function private.forbid_modification();
create trigger allergy_status_changes_append_only before update or delete on public.allergy_status_changes
  for each row execute function private.forbid_modification();

-- Documents: pending -> available (upload confirmed); available -> withdrawn
-- (patient's own upload). Nothing else changes; nothing is deleted.
create function private.guard_document_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE'
     and (to_jsonb(new) - 'status' - 'available_at' - 'withdrawn_at' - 'withdrawn_reason')
         = (to_jsonb(old) - 'status' - 'available_at' - 'withdrawn_at' - 'withdrawn_reason')
     and ((old.status = 'pending' and new.status = 'available'
           and new.withdrawn_at is null and new.withdrawn_reason is null)
          or (old.status = 'available' and new.status = 'withdrawn'
              and new.available_at = old.available_at)) then
    return new;
  end if;
  raise exception 'Documents cannot be changed or deleted' using errcode = 'P0001';
end;
$$;
create trigger documents_guard before update or delete on public.documents
  for each row execute function private.guard_document_update();

create trigger audit_medications after insert on public.medications
  for each row execute function private.audit_row_change();
create trigger audit_medication_changes after insert on public.medication_changes
  for each row execute function private.audit_row_change();
create trigger audit_investigations after insert or delete on public.investigations
  for each row execute function private.audit_row_change();
create trigger audit_investigation_results after insert on public.investigation_results
  for each row execute function private.audit_row_change();
create trigger audit_result_reviews after insert on public.result_reviews
  for each row execute function private.audit_row_change();
create trigger audit_documents after insert or update on public.documents
  for each row execute function private.audit_row_change();
create trigger audit_treatment_outcomes after insert on public.treatment_outcomes
  for each row execute function private.audit_row_change();
create trigger audit_allergy_status_changes after insert on public.allergy_status_changes
  for each row execute function private.audit_row_change();

-- -----------------------------------------------------------------------------
-- Access helpers. All reads go through can_view_patient_record (§5.3).
-- -----------------------------------------------------------------------------
create function private.can_view_medication(p_medication_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.medications m
                 where m.id = p_medication_id
                   and public.can_view_patient_record(m.patient_id, m.hospital_id, 'medication', m.id));
$$;

create function private.can_view_allergy(p_allergy_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.allergies a
                 where a.id = p_allergy_id
                   and public.can_view_patient_record(a.patient_id, a.hospital_id, 'allergy', a.id));
$$;

create function private.can_view_investigation(p_investigation_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.investigations i
                 where i.id = p_investigation_id
                   and private.can_view_encounter(i.encounter_id, 'investigation', i.id));
$$;

-- D37: clinicians with access see results at once; the patient only once a
-- doctor has reviewed (released) that version.
create function private.can_view_result(p_result_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.investigation_results r
    where r.id = p_result_id
      and case
            when r.patient_id = private.current_patient_id() then
              exists (select 1 from public.result_reviews v where v.result_id = r.id)
            else private.can_view_investigation(r.investigation_id)
          end
  );
$$;

-- D38: available documents follow the access rules; withdrawn ones are seen
-- only by the patient; a pending one only by its uploader.
create function private.can_view_document(p_document_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.documents d
    where d.id = p_document_id
      and case d.status
            when 'available' then public.can_view_patient_record(d.patient_id, d.hospital_id, 'document', d.id)
            when 'withdrawn' then d.patient_id = private.current_patient_id()
            else d.uploaded_by = (select auth.uid())
          end
  );
$$;

-- D31: the hospital holds records once it has signed or recorded one.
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
                 where a.patient_id = p_patient_id and a.hospital_id = p_hospital_id)
      or exists (select 1 from public.medications m
                 where m.patient_id = p_patient_id and m.hospital_id = p_hospital_id)
      or exists (select 1 from public.documents d
                 where d.patient_id = p_patient_id and d.hospital_id = p_hospital_id and d.status = 'available');
$$;

-- "Review before sharing" counts now cover every record type.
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
    when 'medication' then
      (select count(*)::int from public.medications m where m.patient_id = p_patient_id)
    when 'investigation' then
      (select count(*)::int from public.investigations i join public.encounters e on e.id = i.encounter_id
       where i.patient_id = p_patient_id and e.status in ('signed', 'superseded'))
    when 'document' then
      (select count(*)::int from public.documents d where d.patient_id = p_patient_id and d.status = 'available')
    when 'treatment_outcome' then
      (select count(*)::int from public.treatment_outcomes o where o.patient_id = p_patient_id)
    else 0
  end;
$$;

-- D35 check ignores allergies marked resolved or entered in error.
create or replace function private.prescription_allergy_matches(p_patient_id uuid, p_medicine text)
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
      and not exists (select 1 from public.allergy_status_changes c where c.allergy_id = a.id)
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

-- -----------------------------------------------------------------------------
-- RLS: SELECT only.
-- -----------------------------------------------------------------------------
alter table public.medications enable row level security;
alter table public.medication_changes enable row level security;
alter table public.investigations enable row level security;
alter table public.investigation_results enable row level security;
alter table public.result_reviews enable row level security;
alter table public.documents enable row level security;
alter table public.treatment_outcomes enable row level security;
alter table public.allergy_status_changes enable row level security;

grant select on public.medications, public.medication_changes, public.investigations, public.investigation_results,
  public.result_reviews, public.documents, public.treatment_outcomes, public.allergy_status_changes to authenticated;

create policy medications_read on public.medications
  for select to authenticated using (public.can_view_patient_record(patient_id, hospital_id, 'medication', id));
create policy medication_changes_read on public.medication_changes
  for select to authenticated using (private.can_view_medication(medication_id));
create policy investigations_read on public.investigations
  for select to authenticated using (private.can_view_encounter(encounter_id, 'investigation', id));
create policy investigation_results_read on public.investigation_results
  for select to authenticated using (private.can_view_result(id));
create policy result_reviews_read on public.result_reviews
  for select to authenticated using (private.can_view_result(result_id));
create policy documents_read on public.documents
  for select to authenticated using (private.can_view_document(id));
create policy treatment_outcomes_read on public.treatment_outcomes
  for select to authenticated using (public.can_view_patient_record(patient_id, hospital_id, 'treatment_outcome', id));
create policy allergy_status_changes_read on public.allergy_status_changes
  for select to authenticated using (private.can_view_allergy(allergy_id));

-- -----------------------------------------------------------------------------
-- Storage (D38): a private bucket; objects can be written only to the path of
-- a pending document the caller registered in the last 15 minutes, and read
-- only when the document row is readable. No update or delete policies.
-- -----------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('patient-documents', 'patient-documents', false, 10485760,
        array['application/pdf', 'image/jpeg', 'image/png'])
on conflict (id) do update
  set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

create function private.can_upload_document_object(p_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.documents d
                 where d.storage_path = p_name and d.status = 'pending'
                   and d.uploaded_by = (select auth.uid())
                   and d.created_at > now() - interval '15 minutes');
$$;

create function private.can_read_document_object(p_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.documents d
                 where d.storage_path = p_name and private.can_view_document(d.id));
$$;

create policy patient_documents_insert on storage.objects
  for insert to authenticated
  with check (bucket_id = 'patient-documents' and private.can_upload_document_object(name));
create policy patient_documents_select on storage.objects
  for select to authenticated
  using (bucket_id = 'patient-documents' and private.can_read_document_object(name));

-- -----------------------------------------------------------------------------
-- Visit records: corrections keep each prescription's origin (D36); signing
-- updates the medication list. Otherwise unchanged from Phase 5.
-- -----------------------------------------------------------------------------
create or replace function public.amend_encounter(p_encounter_id uuid, p_reason text)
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
                                    quantity, instructions, allergy_matches, allergy_acknowledged, created_by, origin_id)
  select v_id, r.patient_id, r.hospital_id, r.medicine, r.strength, r.route, r.frequency, r.duration, r.quantity,
         r.instructions, r.allergy_matches, r.allergy_acknowledged, v_uid, coalesce(r.origin_id, r.id)
  from public.prescriptions r where r.encounter_id = v_e.id order by r.created_at;
  -- Investigations stay with the version they were ordered on; results attach
  -- to them, and the record shows them for every version.
  return v_id;
end;
$$;

create or replace function public.sign_encounter(p_encounter_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_e    public.encounters%rowtype := private.editable_encounter(p_encounter_id);
  v_uid  uuid := (select auth.uid());
  v_user uuid;
begin
  if coalesce(trim(v_e.reason_for_visit), '') = '' or coalesce(trim(v_e.assessment), '') = ''
     or coalesce(trim(v_e.plan), '') = '' or coalesce(trim(v_e.patient_summary), '') = '' then
    raise exception 'encounter_incomplete' using errcode = '22023';
  end if;
  update public.encounters set status = 'signed', signed_at = now() where id = p_encounter_id;
  if v_e.amends_id is not null then
    update public.encounters set status = 'superseded' where id = v_e.amends_id and status = 'signed';
    -- A prescription removed in the correction leaves the medication list.
    insert into public.medication_changes (medication_id, patient_id, hospital_id, kind, reason, changed_by)
    select m.id, m.patient_id, v_e.hospital_id, 'entered_in_error',
           left('Removed when the visit record was corrected: ' || v_e.amendment_reason, 500), v_uid
    from public.medications m
    where m.prescription_id in (select coalesce(o.origin_id, o.id) from public.prescriptions o
                                where o.encounter_id = v_e.amends_id)
      and m.prescription_id not in (select coalesce(n.origin_id, n.id) from public.prescriptions n
                                    where n.encounter_id = v_e.id)
      and not exists (select 1 from public.medication_changes c where c.medication_id = m.id);
  end if;
  -- New prescriptions join the medication list (D36).
  insert into public.medications (patient_id, hospital_id, source, prescription_id, encounter_id, medicine, strength,
                                  route, frequency, duration, instructions, started_on, recorded_by)
  select r.patient_id, r.hospital_id, 'prescription', r.id, r.encounter_id, r.medicine, r.strength, r.route,
         r.frequency, r.duration, r.instructions, current_date, v_uid
  from public.prescriptions r
  where r.encounter_id = v_e.id and r.origin_id is null
  order by r.created_at;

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

create or replace function public.remove_encounter_item(p_encounter_id uuid, p_kind text, p_item_id uuid)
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
  elsif p_kind = 'investigation' then
    delete from public.investigations where id = p_item_id and encounter_id = p_encounter_id;
  else
    raise exception 'invalid_input' using errcode = '22023';
  end if;
end;
$$;

-- -----------------------------------------------------------------------------
-- Medications (D36)
-- -----------------------------------------------------------------------------

-- A doctor records a medicine the patient takes (e.g. prescribed elsewhere).
create function public.add_medication(
  p_patient_id   uuid,
  p_hospital_id  uuid,
  p_medicine     text,
  p_strength     text default null,
  p_route        text default null,
  p_frequency    text default null,
  p_instructions text default null,
  p_started_on   date default null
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
  if char_length(trim(coalesce(p_medicine, ''))) not between 2 and 200 or char_length(p_strength) > 100
     or char_length(p_route) > 60 or char_length(p_frequency) > 100 or char_length(p_instructions) > 1000
     or p_started_on > current_date then
    raise exception 'invalid_medication' using errcode = '22023';
  end if;
  insert into public.medications (patient_id, hospital_id, source, medicine, strength, route, frequency,
                                  instructions, started_on, recorded_by)
  values (p_patient_id, p_hospital_id, 'clinician', trim(p_medicine), nullif(trim(p_strength), ''),
          nullif(trim(p_route), ''), nullif(trim(p_frequency), ''), nullif(trim(p_instructions), ''),
          p_started_on, (select auth.uid()))
  returning id into v_id;
  return v_id;
end;
$$;

-- The patient adds a medicine they take (labelled as patient-reported).
create function public.add_my_medication(
  p_medicine     text,
  p_strength     text default null,
  p_frequency    text default null,
  p_instructions text default null,
  p_started_on   date default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_patient uuid := private.current_patient_id();
  v_id      uuid;
begin
  if v_patient is null then
    raise exception 'no_patient_profile' using errcode = '42501';
  end if;
  if char_length(trim(coalesce(p_medicine, ''))) not between 2 and 200 or char_length(p_strength) > 100
     or char_length(p_frequency) > 100 or char_length(p_instructions) > 1000 or p_started_on > current_date then
    raise exception 'invalid_medication' using errcode = '22023';
  end if;
  if (select count(*) from public.medications m
      where m.patient_id = v_patient and m.source = 'patient' and m.created_at > now() - interval '1 day') >= 30 then
    raise exception 'rate_limited' using errcode = '54000';
  end if;
  insert into public.medications (patient_id, hospital_id, source, medicine, strength, frequency, instructions,
                                  started_on, recorded_by)
  values (v_patient, null, 'patient', trim(p_medicine), nullif(trim(p_strength), ''), nullif(trim(p_frequency), ''),
          nullif(trim(p_instructions), ''), p_started_on, (select auth.uid()))
  returning id into v_id;
  return v_id;
end;
$$;

-- Stopping or striking out a medicine. Patients may change only the ones they
-- added; doctors any medicine they can see, from a hospital where they can
-- write.
create function public.stop_medication(
  p_medication_id uuid,
  p_kind          public.record_change_kind,
  p_reason        text,
  p_hospital_id   uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_m  public.medications%rowtype;
  v_id uuid;
begin
  select * into v_m from public.medications where id = p_medication_id for update;
  if not found then
    raise exception 'medication_not_found' using errcode = '42501';
  end if;
  if v_m.patient_id = private.current_patient_id() then
    if v_m.source <> 'patient' then
      raise exception 'medication_not_yours' using errcode = '42501';
    end if;
    p_hospital_id := null;
  else
    perform private.assert_can_write_record(v_m.patient_id, p_hospital_id);
    if not private.can_view_medication(p_medication_id) then
      raise exception 'medication_not_found' using errcode = '42501';
    end if;
  end if;
  if p_kind not in ('stopped', 'entered_in_error') then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  if char_length(trim(coalesce(p_reason, ''))) not between 5 and 500 then
    raise exception 'change_reason_required' using errcode = '22023';
  end if;
  if exists (select 1 from public.medication_changes c where c.medication_id = p_medication_id) then
    raise exception 'medication_already_stopped' using errcode = '22023';
  end if;
  insert into public.medication_changes (medication_id, patient_id, hospital_id, kind, reason, changed_by)
  values (p_medication_id, v_m.patient_id, p_hospital_id, p_kind, trim(p_reason), (select auth.uid()))
  returning id into v_id;
  return v_id;
end;
$$;

-- -----------------------------------------------------------------------------
-- Investigations and results (D37)
-- -----------------------------------------------------------------------------
create function public.order_investigation(
  p_encounter_id   uuid,
  p_kind           public.investigation_kind,
  p_name           text,
  p_clinical_notes text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_e  public.encounters%rowtype := private.editable_encounter(p_encounter_id);
  v_id uuid;
begin
  if char_length(trim(coalesce(p_name, ''))) not between 2 and 200 or char_length(p_clinical_notes) > 1000
     or p_kind is null then
    raise exception 'invalid_investigation' using errcode = '22023';
  end if;
  insert into public.investigations (encounter_id, patient_id, hospital_id, kind, name, clinical_notes, ordered_by)
  values (v_e.id, v_e.patient_id, v_e.hospital_id, p_kind, trim(p_name), nullif(trim(p_clinical_notes), ''),
          (select auth.uid()))
  returning id into v_id;
  return v_id;
end;
$$;

-- Releasing a result to the patient (D37): notified and audited.
create function private.release_result(p_result_id uuid, p_comment text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_r    public.investigation_results%rowtype;
  v_user uuid;
begin
  select * into v_r from public.investigation_results where id = p_result_id;
  if exists (select 1 from public.result_reviews v where v.result_id = p_result_id) then
    raise exception 'result_already_reviewed' using errcode = '22023';
  end if;
  if char_length(p_comment) > 2000 then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  insert into public.result_reviews (result_id, patient_id, hospital_id, comment_for_patient, reviewed_by)
  values (p_result_id, v_r.patient_id, v_r.hospital_id, nullif(trim(p_comment), ''), (select auth.uid()));
  select p.user_id into v_user from public.patient_profiles p where p.id = v_r.patient_id;
  if v_user is not null then
    insert into public.notifications (user_id, type, payload)
    values (v_user, 'result.released', jsonb_build_object('investigation_id', v_r.investigation_id));
  end if;
  perform private.write_audit('result.released', 'investigation_results', p_result_id, v_r.hospital_id,
                              v_r.patient_id, '{}'::jsonb);
end;
$$;

create function public.record_investigation_result(
  p_investigation_id  uuid,
  p_result_text       text,
  p_interpretation    public.result_interpretation,
  p_resulted_on       date,
  p_supersedes_id     uuid default null,
  p_correction_reason text default null,
  p_release           boolean default false,
  p_comment           text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_i      public.investigations%rowtype;
  v_status public.encounter_status;
  v_id     uuid;
begin
  select * into v_i from public.investigations where id = p_investigation_id;
  if not found then
    raise exception 'investigation_not_found' using errcode = '42501';
  end if;
  -- Results are recorded at the hospital that ordered the test.
  perform private.assert_can_write_record(v_i.patient_id, v_i.hospital_id);
  if not private.can_view_investigation(p_investigation_id) then
    raise exception 'investigation_not_found' using errcode = '42501';
  end if;
  select e.status into v_status from public.encounters e where e.id = v_i.encounter_id;
  if v_status not in ('signed', 'superseded') then
    raise exception 'encounter_not_signed' using errcode = '22023';
  end if;
  if char_length(trim(coalesce(p_result_text, ''))) not between 1 and 4000 or p_interpretation is null
     or p_resulted_on is null or p_resulted_on > current_date then
    raise exception 'invalid_result' using errcode = '22023';
  end if;
  if p_supersedes_id is null then
    if exists (select 1 from public.investigation_results r where r.investigation_id = p_investigation_id) then
      raise exception 'result_exists' using errcode = '22023';
    end if;
  else
    if not exists (select 1 from public.investigation_results r
                   where r.id = p_supersedes_id and r.investigation_id = p_investigation_id) then
      raise exception 'invalid_input' using errcode = '22023';
    end if;
    if exists (select 1 from public.investigation_results r where r.supersedes_id = p_supersedes_id) then
      raise exception 'result_already_corrected' using errcode = '22023';
    end if;
    if char_length(trim(coalesce(p_correction_reason, ''))) not between 5 and 500 then
      raise exception 'change_reason_required' using errcode = '22023';
    end if;
  end if;
  insert into public.investigation_results (investigation_id, patient_id, hospital_id, result_text, interpretation,
                                            resulted_on, supersedes_id, correction_reason, recorded_by)
  values (p_investigation_id, v_i.patient_id, v_i.hospital_id, trim(p_result_text), p_interpretation, p_resulted_on,
          p_supersedes_id, case when p_supersedes_id is not null then trim(p_correction_reason) end,
          (select auth.uid()))
  returning id into v_id;
  if coalesce(p_release, false) then
    perform private.release_result(v_id, p_comment);
  end if;
  return v_id;
end;
$$;

create function public.review_investigation_result(p_result_id uuid, p_comment text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_r public.investigation_results%rowtype;
begin
  select * into v_r from public.investigation_results where id = p_result_id;
  if not found then
    raise exception 'result_not_found' using errcode = '42501';
  end if;
  perform private.assert_can_write_record(v_r.patient_id, v_r.hospital_id);
  if not private.can_view_investigation(v_r.investigation_id) then
    raise exception 'result_not_found' using errcode = '42501';
  end if;
  perform private.release_result(p_result_id, p_comment);
end;
$$;

-- -----------------------------------------------------------------------------
-- Documents (D38)
-- -----------------------------------------------------------------------------

-- Step 1: register (pending). The caller then uploads to the returned path
-- with their own session, and confirms.
create function public.register_document(
  p_patient_id   uuid,
  p_title        text,
  p_category     public.document_category,
  p_mime_type    text,
  p_size_bytes   integer,
  p_hospital_id  uuid default null,
  p_encounter_id uuid default null
)
returns table (document_id uuid, storage_path text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid      uuid := (select auth.uid());
  v_id       uuid := gen_random_uuid();
  v_path     text;
  v_uploader public.record_reporter;
begin
  if p_patient_id is not null and p_patient_id = private.current_patient_id() then
    v_uploader := 'patient';
    p_hospital_id := null;
    p_encounter_id := null;
  else
    perform private.assert_can_write_record(p_patient_id, p_hospital_id);
    v_uploader := 'clinician';
    if p_encounter_id is not null and not exists (
         select 1 from public.encounters e
         where e.id = p_encounter_id and e.patient_id = p_patient_id and e.hospital_id = p_hospital_id
           and e.status <> 'discarded') then
      raise exception 'encounter_not_found' using errcode = '42501';
    end if;
  end if;
  if char_length(trim(coalesce(p_title, ''))) not between 2 and 200 or p_category is null
     or p_mime_type not in ('application/pdf', 'image/jpeg', 'image/png') then
    raise exception 'invalid_document' using errcode = '22023';
  end if;
  if p_size_bytes is null or p_size_bytes not between 1 and 10485760 then
    raise exception 'document_too_large' using errcode = '22023';
  end if;
  if (select count(*) from public.documents d
      where d.uploaded_by = v_uid and d.created_at > now() - interval '1 hour') >= 20 then
    raise exception 'rate_limited' using errcode = '54000';
  end if;
  v_path := 'patients/' || p_patient_id::text || '/' || v_id::text;
  insert into public.documents (id, patient_id, hospital_id, encounter_id, uploader, uploaded_by, title, category,
                                mime_type, size_bytes, storage_path)
  values (v_id, p_patient_id, p_hospital_id, p_encounter_id, v_uploader, v_uid, trim(p_title), p_category,
          p_mime_type, p_size_bytes, v_path);
  return query select v_id, v_path;
end;
$$;

-- Step 2: the object must exist and match what was registered.
create function public.confirm_document_upload(p_document_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_d public.documents%rowtype;
begin
  select * into v_d from public.documents where id = p_document_id for update;
  if not found or v_d.uploaded_by <> (select auth.uid()) or v_d.status <> 'pending' then
    raise exception 'document_not_found' using errcode = '42501';
  end if;
  if not exists (
       select 1 from storage.objects o
       where o.bucket_id = 'patient-documents' and o.name = v_d.storage_path
         and coalesce((o.metadata ->> 'size')::bigint, -1) = v_d.size_bytes
         and o.metadata ->> 'mimetype' = v_d.mime_type) then
    raise exception 'document_upload_missing' using errcode = '22023';
  end if;
  update public.documents set status = 'available', available_at = now() where id = p_document_id;
  perform private.write_audit('document.uploaded', 'documents', p_document_id, v_d.hospital_id, v_d.patient_id,
                              jsonb_build_object('uploader', v_d.uploader, 'category', v_d.category));
end;
$$;

-- Every opening is audited; returns the path to sign (storage RLS checks again).
create function public.open_document(p_document_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_d public.documents%rowtype;
begin
  select * into v_d from public.documents where id = p_document_id;
  if not found or v_d.status = 'pending' or not private.can_view_document(p_document_id) then
    raise exception 'document_not_found' using errcode = '42501';
  end if;
  perform private.write_audit('document.opened', 'documents', p_document_id, v_d.hospital_id, v_d.patient_id,
                              '{}'::jsonb);
  return v_d.storage_path;
end;
$$;

-- D38: a patient may withdraw their own upload; clinicians then no longer see it.
create function public.withdraw_my_document(p_document_id uuid, p_reason text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_d public.documents%rowtype;
begin
  select * into v_d from public.documents where id = p_document_id for update;
  if not found or v_d.patient_id is distinct from private.current_patient_id() then
    raise exception 'document_not_found' using errcode = '42501';
  end if;
  if v_d.uploader <> 'patient' or v_d.status <> 'available' then
    raise exception 'document_not_withdrawable' using errcode = '22023';
  end if;
  if char_length(p_reason) > 500 then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  update public.documents
     set status = 'withdrawn', withdrawn_at = now(), withdrawn_reason = nullif(trim(p_reason), '')
   where id = p_document_id;
end;
$$;

-- -----------------------------------------------------------------------------
-- Treatment outcomes (D39)
-- -----------------------------------------------------------------------------
create function public.report_treatment_outcome(
  p_encounter_id uuid,
  p_rating       public.outcome_rating,
  p_note         text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_e  public.encounters%rowtype;
  v_id uuid;
begin
  select * into v_e from public.encounters where id = p_encounter_id;
  if not found or v_e.patient_id is distinct from private.current_patient_id()
     or v_e.status not in ('signed', 'superseded') then
    raise exception 'encounter_not_found' using errcode = '42501';
  end if;
  if p_rating is null or char_length(p_note) > 1000 then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  if (select count(*) from public.treatment_outcomes o
      where o.encounter_id = p_encounter_id and o.reported_by = 'patient') >= 20 then
    raise exception 'rate_limited' using errcode = '54000';
  end if;
  insert into public.treatment_outcomes (encounter_id, patient_id, hospital_id, reported_by, rating, note, recorded_by)
  values (v_e.id, v_e.patient_id, v_e.hospital_id, 'patient', p_rating, nullif(trim(p_note), ''), (select auth.uid()))
  returning id into v_id;
  return v_id;
end;
$$;

create function public.record_clinical_outcome(
  p_encounter_id uuid,
  p_rating       public.outcome_rating,
  p_note         text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_e  public.encounters%rowtype;
  v_id uuid;
begin
  select * into v_e from public.encounters where id = p_encounter_id;
  if not found then
    raise exception 'encounter_not_found' using errcode = '42501';
  end if;
  perform private.assert_can_write_record(v_e.patient_id, v_e.hospital_id);
  if not private.can_view_encounter(p_encounter_id) or v_e.status not in ('signed', 'superseded') then
    raise exception 'encounter_not_found' using errcode = '42501';
  end if;
  if p_rating is null or char_length(p_note) > 1000 then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  insert into public.treatment_outcomes (encounter_id, patient_id, hospital_id, reported_by, rating, note, recorded_by)
  values (v_e.id, v_e.patient_id, v_e.hospital_id, 'clinician', p_rating, nullif(trim(p_note), ''),
          (select auth.uid()))
  returning id into v_id;
  return v_id;
end;
$$;

-- -----------------------------------------------------------------------------
-- Allergy status
-- -----------------------------------------------------------------------------
create function public.change_allergy_status(
  p_allergy_id  uuid,
  p_hospital_id uuid,
  p_kind        public.record_change_kind,
  p_reason      text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_a  public.allergies%rowtype;
  v_id uuid;
begin
  select * into v_a from public.allergies where id = p_allergy_id;
  if not found then
    raise exception 'allergy_not_found' using errcode = '42501';
  end if;
  perform private.assert_can_write_record(v_a.patient_id, p_hospital_id);
  if not private.can_view_allergy(p_allergy_id) then
    raise exception 'allergy_not_found' using errcode = '42501';
  end if;
  if p_kind not in ('resolved', 'entered_in_error') then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  if char_length(trim(coalesce(p_reason, ''))) not between 5 and 500 then
    raise exception 'change_reason_required' using errcode = '22023';
  end if;
  if exists (select 1 from public.allergy_status_changes c where c.allergy_id = p_allergy_id) then
    raise exception 'allergy_already_changed' using errcode = '22023';
  end if;
  insert into public.allergy_status_changes (allergy_id, patient_id, hospital_id, kind, reason, changed_by)
  values (p_allergy_id, v_a.patient_id, p_hospital_id, p_kind, trim(p_reason), (select auth.uid()))
  returning id into v_id;
  return v_id;
end;
$$;

-- -----------------------------------------------------------------------------
-- Execute grants
-- -----------------------------------------------------------------------------
revoke execute on all functions in schema private from public, anon;
grant execute on all functions in schema private to authenticated, service_role;

revoke execute on function public.add_medication(uuid, uuid, text, text, text, text, text, date) from public, anon;
revoke execute on function public.add_my_medication(text, text, text, text, date) from public, anon;
revoke execute on function public.stop_medication(uuid, public.record_change_kind, text, uuid) from public, anon;
revoke execute on function public.order_investigation(uuid, public.investigation_kind, text, text) from public, anon;
revoke execute on function public.record_investigation_result(uuid, text, public.result_interpretation, date, uuid, text, boolean, text) from public, anon;
revoke execute on function public.review_investigation_result(uuid, text) from public, anon;
revoke execute on function public.register_document(uuid, text, public.document_category, text, integer, uuid, uuid) from public, anon;
revoke execute on function public.confirm_document_upload(uuid) from public, anon;
revoke execute on function public.open_document(uuid) from public, anon;
revoke execute on function public.withdraw_my_document(uuid, text) from public, anon;
revoke execute on function public.report_treatment_outcome(uuid, public.outcome_rating, text) from public, anon;
revoke execute on function public.record_clinical_outcome(uuid, public.outcome_rating, text) from public, anon;
revoke execute on function public.change_allergy_status(uuid, uuid, public.record_change_kind, text) from public, anon;

grant execute on function public.add_medication(uuid, uuid, text, text, text, text, text, date) to authenticated;
grant execute on function public.add_my_medication(text, text, text, text, date) to authenticated;
grant execute on function public.stop_medication(uuid, public.record_change_kind, text, uuid) to authenticated;
grant execute on function public.order_investigation(uuid, public.investigation_kind, text, text) to authenticated;
grant execute on function public.record_investigation_result(uuid, text, public.result_interpretation, date, uuid, text, boolean, text) to authenticated;
grant execute on function public.review_investigation_result(uuid, text) to authenticated;
grant execute on function public.register_document(uuid, text, public.document_category, text, integer, uuid, uuid) to authenticated;
grant execute on function public.confirm_document_upload(uuid) to authenticated;
grant execute on function public.open_document(uuid) to authenticated;
grant execute on function public.withdraw_my_document(uuid, text) to authenticated;
grant execute on function public.report_treatment_outcome(uuid, public.outcome_rating, text) to authenticated;
grant execute on function public.record_clinical_outcome(uuid, public.outcome_rating, text) to authenticated;
grant execute on function public.change_allergy_status(uuid, uuid, public.record_change_kind, text) to authenticated;
