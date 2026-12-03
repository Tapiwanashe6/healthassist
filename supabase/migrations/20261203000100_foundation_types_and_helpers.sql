-- =============================================================================
-- Phase 1 · Migration 1: extensions, enums, shared trigger functions
-- See docs/ARCHITECTURE.md §6.1. Migrations are never edited after merge.
-- =============================================================================

create extension if not exists pgcrypto with schema extensions;

-- Internal helpers live in `private`, which is NOT exposed through the Data API.
create schema if not exists private;
revoke all on schema private from public, anon, authenticated;
grant usage on schema private to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- Enums
-- -----------------------------------------------------------------------------
create type public.hospital_status as enum ('pending', 'active', 'suspended');
create type public.membership_role as enum ('admin', 'doctor');
create type public.membership_status as enum ('invited', 'active', 'suspended');
create type public.sex_at_birth as enum ('female', 'male', 'intersex', 'prefer_not_to_say');

create type public.policy_kind as enum ('terms', 'privacy', 'ai_processing', 'record_sharing');
create type public.policy_action as enum ('accepted', 'withdrawn');

create type public.consent_scope as enum ('full_history', 'selected');
create type public.consent_purpose as enum ('treatment');
-- 'expired' is derived from expires_at and never stored.
create type public.consent_status as enum ('active', 'revoked');
create type public.consent_created_via as enum ('patient_portal', 'report_share', 'staff_recorded');

create type public.record_resource_type as enum (
  'pre_consultation_report',
  'encounter',
  'diagnosis',
  'prescription',
  'investigation',
  'document',
  'allergy',
  'treatment_outcome'
);

create type public.access_basis as enum ('consent', 'own_hospital', 'emergency');
create type public.emergency_review_outcome as enum ('justified', 'unjustified', 'needs_follow_up');

-- -----------------------------------------------------------------------------
-- Shared trigger functions
-- -----------------------------------------------------------------------------

-- Keeps updated_at current on mutable tables.
create function private.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- Blocks UPDATE and DELETE on append-only tables (audit log, policy texts,
-- policy acceptances). Applies to every role, including table owners, because
-- it is a trigger rather than a privilege.
create function private.forbid_modification()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'Table %.% is append-only: % is not allowed',
    tg_table_schema, tg_table_name, tg_op
    using errcode = 'P0001';
end;
$$;
