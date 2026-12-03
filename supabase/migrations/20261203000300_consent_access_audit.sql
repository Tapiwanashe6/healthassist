-- =============================================================================
-- Phase 1 · Migration 3: policies, consent, access sessions, audit log,
-- notifications. ARCHITECTURE.md §5, §6.1. Decisions D1, D2, D11, D12, D14.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Versioned legal texts per jurisdiction and locale. Immutable once inserted:
-- a change is a new version.
-- -----------------------------------------------------------------------------
create table public.consent_policies (
  id                uuid primary key default gen_random_uuid(),
  kind              public.policy_kind not null,
  jurisdiction_code char(2) not null references public.jurisdictions (code),
  locale            text not null,
  version           integer not null check (version > 0),
  title             text not null,
  summary           text not null,
  body              text not null,
  effective_from    timestamptz not null default now(),
  created_at        timestamptz not null default now(),
  unique (kind, jurisdiction_code, locale, version)
);

create index consent_policies_lookup_idx
  on public.consent_policies (kind, jurisdiction_code, locale, effective_from desc);

create trigger consent_policies_immutable
  before update or delete on public.consent_policies
  for each row execute function private.forbid_modification();

-- Acceptance and withdrawal are both new rows; nothing is ever deleted.
create table public.policy_acceptances (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references public.profiles (id) on delete restrict,
  policy_id  uuid not null references public.consent_policies (id) on delete restrict,
  action     public.policy_action not null,
  created_at timestamptz not null default now()
);

create index policy_acceptances_user_idx on public.policy_acceptances (user_id, policy_id, created_at desc);
create index policy_acceptances_policy_idx on public.policy_acceptances (policy_id);

create trigger policy_acceptances_append_only
  before update or delete on public.policy_acceptances
  for each row execute function private.forbid_modification();

-- -----------------------------------------------------------------------------
-- Sharing consents (§5.2)
-- -----------------------------------------------------------------------------
create table public.sharing_consents (
  id                      uuid primary key default gen_random_uuid(),
  patient_id              uuid not null references public.patient_profiles (id) on delete restrict,
  grantee_hospital_id     uuid references public.hospitals (id) on delete restrict,
  grantee_professional_id uuid references public.doctor_profiles (user_id) on delete restrict,
  scope                   public.consent_scope not null,
  purpose                 public.consent_purpose not null default 'treatment',
  status                  public.consent_status not null default 'active',
  policy_id               uuid not null references public.consent_policies (id) on delete restrict,
  granted_at              timestamptz not null default now(),
  expires_at              timestamptz,
  revoked_at              timestamptz,
  revoked_reason          text check (char_length(revoked_reason) <= 500),
  created_via             public.consent_created_via not null,
  created_by              uuid not null references public.profiles (id),
  created_at              timestamptz not null default now(),
  constraint sharing_consents_exactly_one_grantee
    check (num_nonnulls(grantee_hospital_id, grantee_professional_id) = 1),
  constraint sharing_consents_valid_period
    check (expires_at is null or expires_at > granted_at),
  constraint sharing_consents_revocation_consistent
    check ((status = 'revoked') = (revoked_at is not null))
);

create index sharing_consents_patient_idx on public.sharing_consents (patient_id, status);
create index sharing_consents_hospital_idx on public.sharing_consents (grantee_hospital_id) where grantee_hospital_id is not null;
create index sharing_consents_professional_idx on public.sharing_consents (grantee_professional_id) where grantee_professional_id is not null;
create index sharing_consents_policy_idx on public.sharing_consents (policy_id);
create index sharing_consents_created_by_idx on public.sharing_consents (created_by);

-- The only permitted change to a consent is revoking an active one. Every
-- other column is frozen, and consents can never be deleted (D2).
create function private.guard_sharing_consent_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'Sharing consents cannot be deleted' using errcode = 'P0001';
  end if;

  if old.status <> 'active' or new.status <> 'revoked' then
    raise exception 'A sharing consent can only change from active to revoked' using errcode = 'P0001';
  end if;

  if (new.id, new.patient_id, new.grantee_hospital_id, new.grantee_professional_id, new.scope,
      new.purpose, new.policy_id, new.granted_at, new.expires_at, new.created_via,
      new.created_by, new.created_at)
     is distinct from
     (old.id, old.patient_id, old.grantee_hospital_id, old.grantee_professional_id, old.scope,
      old.purpose, old.policy_id, old.granted_at, old.expires_at, old.created_via,
      old.created_by, old.created_at)
  then
    raise exception 'Only the revocation fields of a sharing consent can change' using errcode = 'P0001';
  end if;

  return new;
end;
$$;

create trigger sharing_consents_guard
  before update or delete on public.sharing_consents
  for each row execute function private.guard_sharing_consent_update();

-- Records covered by a 'selected' consent. resource_id null = every record of
-- that type for this patient.
create table public.sharing_consent_items (
  id            uuid primary key default gen_random_uuid(),
  consent_id    uuid not null references public.sharing_consents (id) on delete restrict,
  resource_type public.record_resource_type not null,
  resource_id   uuid,
  created_at    timestamptz not null default now()
);

create unique index sharing_consent_items_unique_idx
  on public.sharing_consent_items (consent_id, resource_type, coalesce(resource_id, '00000000-0000-0000-0000-000000000000'::uuid));
create index sharing_consent_items_resource_idx
  on public.sharing_consent_items (resource_type, resource_id);

create trigger sharing_consent_items_append_only
  before update or delete on public.sharing_consent_items
  for each row execute function private.forbid_modification();

-- -----------------------------------------------------------------------------
-- Record access sessions (§5.3, D11): every chart opening, with its basis.
-- -----------------------------------------------------------------------------
create table public.record_access_sessions (
  id            uuid primary key default gen_random_uuid(),
  patient_id    uuid not null references public.patient_profiles (id) on delete restrict,
  accessor_id   uuid not null references public.doctor_profiles (user_id) on delete restrict,
  hospital_id   uuid not null references public.hospitals (id) on delete restrict,
  basis         public.access_basis not null,
  consent_id    uuid references public.sharing_consents (id) on delete restrict,
  reason        text check (char_length(reason) <= 500),
  justification text check (char_length(justification) <= 2000),
  opened_at     timestamptz not null default now(),
  expires_at    timestamptz not null,
  closed_at     timestamptz,
  closed_reason text check (closed_reason in ('closed_by_user', 'consent_revoked', 'superseded', 'membership_ended')),
  constraint record_access_sessions_valid_period check (expires_at > opened_at),
  constraint record_access_sessions_consent_basis check (basis <> 'consent' or consent_id is not null),
  constraint record_access_sessions_emergency_justified
    check (basis <> 'emergency' or char_length(coalesce(justification, '')) >= 20),
  constraint record_access_sessions_close_consistent check ((closed_at is null) = (closed_reason is null))
);

create index record_access_sessions_patient_idx on public.record_access_sessions (patient_id, opened_at desc);
create index record_access_sessions_open_idx
  on public.record_access_sessions (accessor_id, patient_id) where closed_at is null;
create index record_access_sessions_hospital_idx on public.record_access_sessions (hospital_id, opened_at desc);
create index record_access_sessions_consent_idx on public.record_access_sessions (consent_id) where consent_id is not null;

-- Sessions are never deleted; the only change allowed is closing an open one.
create function private.guard_access_session_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'Access sessions cannot be deleted' using errcode = 'P0001';
  end if;

  if old.closed_at is not null then
    raise exception 'A closed access session cannot change' using errcode = 'P0001';
  end if;

  if (new.id, new.patient_id, new.accessor_id, new.hospital_id, new.basis, new.consent_id,
      new.reason, new.justification, new.opened_at, new.expires_at)
     is distinct from
     (old.id, old.patient_id, old.accessor_id, old.hospital_id, old.basis, old.consent_id,
      old.reason, old.justification, old.opened_at, old.expires_at)
  then
    raise exception 'Only the closing fields of an access session can change' using errcode = 'P0001';
  end if;

  return new;
end;
$$;

create trigger record_access_sessions_guard
  before update or delete on public.record_access_sessions
  for each row execute function private.guard_access_session_update();

-- Emergency access review (D12). Workflow arrives in Phase 7.
create table public.emergency_access_reviews (
  id          uuid primary key default gen_random_uuid(),
  session_id  uuid not null unique references public.record_access_sessions (id) on delete restrict,
  reviewer_id uuid not null references public.profiles (id) on delete restrict,
  outcome     public.emergency_review_outcome not null,
  notes       text check (char_length(notes) <= 4000),
  reviewed_at timestamptz not null default now()
);

create index emergency_access_reviews_reviewer_idx on public.emergency_access_reviews (reviewer_id);

create trigger emergency_access_reviews_append_only
  before update or delete on public.emergency_access_reviews
  for each row execute function private.forbid_modification();

-- -----------------------------------------------------------------------------
-- Audit log: append-only for every role (§6.1)
-- -----------------------------------------------------------------------------
create table public.audit_logs (
  id          bigint generated always as identity primary key,
  actor_id    uuid references public.profiles (id) on delete restrict,
  hospital_id uuid references public.hospitals (id) on delete restrict,
  patient_id  uuid references public.patient_profiles (id) on delete restrict,
  action      text not null check (action ~ '^[a-z_]+(\.[a-z_]+)*$'),
  entity      text not null,
  entity_id   uuid,
  metadata    jsonb not null default '{}'::jsonb,
  created_at  timestamptz not null default now()
);

create index audit_logs_hospital_idx on public.audit_logs (hospital_id, created_at desc);
create index audit_logs_patient_idx on public.audit_logs (patient_id, created_at desc);
create index audit_logs_actor_idx on public.audit_logs (actor_id, created_at desc);
create index audit_logs_entity_idx on public.audit_logs (entity, entity_id);

create trigger audit_logs_append_only
  before update or delete on public.audit_logs
  for each row execute function private.forbid_modification();

-- -----------------------------------------------------------------------------
-- Notifications
-- -----------------------------------------------------------------------------
create table public.notifications (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references public.profiles (id) on delete restrict,
  type       text not null check (type ~ '^[a-z_]+(\.[a-z_]+)*$'),
  payload    jsonb not null default '{}'::jsonb,
  read_at    timestamptz,
  created_at timestamptz not null default now()
);

create index notifications_user_idx on public.notifications (user_id, created_at desc);
create index notifications_unread_idx on public.notifications (user_id) where read_at is null;
