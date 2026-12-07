-- FHIR read API for hospital systems (Phase 10, D61–D65).
--   D62: client registration (hospital admin), approval (platform admin),
--        revocation, assertion replay protection, service-role-only reads.
--   D63: one rule: patients registered at the client's hospital; that
--        hospital's own records, others only by an active consent.
--   D64: per-day access rows the patient sees, counts for admins, audit
--        without contents, the fhir_volume alert.
-- The key below is a public test key only (fictional; no private part).
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(62);

\set padmin      '\'00000000-0000-4000-a000-000000000001\''
\set hadmin      '\'00000000-0000-4000-a000-000000000002\''
\set alice_user  '\'00000000-0000-4000-a000-000000000021\''
\set esther_user '\'00000000-0000-4000-a000-000000000025\''
\set inzira      '\'00000000-0000-4000-b000-000000000001\''
\set bwiza       '\'00000000-0000-4000-b000-000000000003\''
\set esther      '\'00000000-0000-4000-d000-000000000025\''
\set diane       '\'00000000-0000-4000-d000-000000000023\''
\set jwks        '\'{"keys":[{"kty":"EC","crv":"P-384","x":"oEkPFBadx8PbRQE8qYU2up6jwHHa_DoP435uJMuAPLXzg_mkqsmdR67h_STuVIIh","y":"x9QfA2FxQ-B8Wn8HILsi9zAH49_IR8NUy36kqzmNUEoyr1gu8zHrtufbO3m9iiUz","kid":"test-1"}]}\''

select is_empty('select * from private.security_posture_problems()',
  'D45 posture holds with the Phase 10 tables');

-- ---------------------------------------------------------------------------
-- D62: key sets are public keys only
-- ---------------------------------------------------------------------------
select ok(private.jwks_is_public(:jwks::jsonb), 'a P-384 public key set is accepted');
select ok(not private.jwks_is_public(jsonb_set(:jwks::jsonb, '{keys,0,d}', '"secret"')),
  'a key set with a private part is refused');
select ok(not private.jwks_is_public(
  '{"keys":[{"kty":"EC","crv":"P-256","x":"RFmlnLo8_sJckuRZdmJEJ9yNLX17NNiV23jkJFLLvBg","y":"fmSTfhAWqluDufWGf3zl8kTig_MtPDvE7kIlaEs8ZK4","kid":"p256"}]}'),
  'a P-256 key is refused (ES384 only)');
select ok(not private.jwks_is_public(:jwks::jsonb #- '{keys,0,kid}'), 'a key needs a kid');
select ok(not private.jwks_is_public('{"keys":[{"kty":"oct","k":"c2VjcmV0","kid":"x"}]}'),
  'a shared secret is refused');

-- ---------------------------------------------------------------------------
-- D62: registration
-- ---------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', :alice_user, 'role', 'authenticated', 'aal', 'aal1')::text, true);
select throws_ok(format($$select public.register_fhir_client(%L, 'Alice system', %L)$$, :inzira, :jwks),
  '42501', 'not_hospital_admin', 'a patient cannot register a system');
select is_empty('select 1 from public.fhir_clients', 'a patient sees no systems');

select set_config('request.jwt.claims', json_build_object('sub', :hadmin, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select throws_ok(format($$select public.register_fhir_client(%L, 'Inzira EHR', '{"keys":[]}')$$, :inzira),
  '22023', 'invalid_jwks', 'an empty key set is refused');
select throws_ok(format($$select public.register_fhir_client(%L, 'x', %L)$$, :inzira, :jwks),
  '22023', 'fhir_client_name_required', 'a name is required');
select throws_ok(format($$select public.register_fhir_client(%L, 'Inzira EHR', %L, array['Binary'])$$, :inzira, :jwks),
  '22023', 'invalid_input', 'only supported resource types');
select throws_ok(format($$select public.register_fhir_client(%L, 'Bwiza EHR', %L)$$, :bwiza, :jwks),
  '42501', 'not_hospital_admin', 'only for a hospital the admin runs');
select public.register_fhir_client(:inzira, 'Inzira EHR (fictional)', :jwks) as client \gset
select public.register_fhir_client(:inzira, 'Inzira lab feed (fictional)', :jwks, array['Patient']) as narrow \gset
select is((select status::text from public.fhir_clients where id = :'client'), 'pending', 'a new system waits for approval');
select throws_ok(format($$select public.approve_fhir_client(%L)$$, :'client'),
  '42501', 'not_platform_admin', 'a hospital admin cannot approve their own system');
reset role;

select ok((select count(*) from public.notifications where type = 'fhir.client_pending'
           and user_id = :padmin) >= 1, 'platform admins are told a system is waiting');
select isnt_empty(format($$select 1 from public.audit_logs where entity = 'fhir_clients' and entity_id = %L$$, :'client'),
  'registration is audited');

set local role service_role;
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
select throws_ok(format($$select public.fhir_search(%L, 'Patient', p_identifier => 'HA-EMK8V4N6')$$, :'client'),
  '42501', 'fhir_client_inactive', 'a pending system reads nothing');
select throws_ok(format($$select public.record_fhir_assertion(%L, 'jti-0', now() + interval '4 minutes')$$, :'client'),
  '42501', 'fhir_client_inactive', 'a pending system gets no token');
reset role;

set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', :padmin, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select lives_ok(format($$select public.approve_fhir_client(%L)$$, :'client'), 'a platform admin approves');
select lives_ok(format($$select public.approve_fhir_client(%L)$$, :'narrow'), 'and the narrow one');
select throws_ok(format($$select public.approve_fhir_client(%L)$$, :'client'),
  '55000', 'fhir_client_not_pending', 'approval happens once');
reset role;
select ok(exists (select 1 from public.notifications where type = 'fhir.client_approved' and user_id = :hadmin),
  'the registering admin is told');

-- Signed-in users can never call the read or token functions.
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', :hadmin, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select throws_ok(format($$select public.fhir_search(%L, 'Patient', p_identifier => 'HA-EMK8V4N6')$$, :'client'),
  '42501', null, 'a signed-in user cannot call fhir_search');
select throws_ok(format($$select public.fhir_everything(%L, %L)$$, :'client', :esther),
  '42501', null, 'nor fhir_everything');
select throws_ok(format($$select public.record_fhir_assertion(%L, 'jti-x', now() + interval '4 minutes')$$, :'client'),
  '42501', null, 'nor record_fhir_assertion');
select throws_ok(format($$select * from public.fhir_client_for_auth(%L)$$, :'client'),
  '42501', null, 'nor read a client''s keys for authentication');
reset role;

-- ---------------------------------------------------------------------------
-- D62: assertions
-- ---------------------------------------------------------------------------
set local role service_role;
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
select lives_ok(format($$select public.record_fhir_assertion(%L, 'jti-1', now() + interval '4 minutes')$$, :'client'),
  'a fresh assertion is accepted');
select throws_ok(format($$select public.record_fhir_assertion(%L, 'jti-1', now() + interval '4 minutes')$$, :'client'),
  '42501', 'assertion_replayed', 'the same assertion cannot be used twice');
select throws_ok(format($$select public.record_fhir_assertion(%L, 'jti-2', now() + interval '1 hour')$$, :'client'),
  '22023', 'invalid_assertion', 'a long-lived assertion is refused');
select is((select status::text from public.fhir_client_for_auth(:'client')), 'active', 'the token endpoint sees it active');
reset role;
select isnt_empty(format($$select 1 from public.audit_logs where action = 'fhir.token_issued' and entity_id = %L$$, :'client'),
  'each token is audited');

-- ---------------------------------------------------------------------------
-- D63: what an Inzira system can read about Esther (registered at three
-- hospitals, no consent yet)
-- ---------------------------------------------------------------------------
set local role service_role;
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
select is((select r -> 'data' ->> 'hospital_mrn' from jsonb_array_elements(
           public.fhir_search(:'client', 'Patient', p_identifier => 'ha-emk8v4n6')) r),
  'INZ-000104', 'a registered patient is found by record number, with this hospital''s MRN');
select is(jsonb_array_length(public.fhir_search(:'client', 'Patient', p_identifier => 'HA-DGN5T6W2')), 0,
  'a patient not registered here is not found');
select is(jsonb_array_length(public.fhir_search(:'client', 'Patient', p_id => :diane)), 0,
  'not even by id');
select results_eq(format($$select r ->> 'id' from jsonb_array_elements(public.fhir_search(%L, 'Encounter', p_patient_id => %L)) r$$,
                         :'client', :esther),
  $$values ('00000000-0000-4000-7000-0000000000e3')$$, 'only this hospital''s signed visit');
select results_eq(format($$select r -> 'data' ->> 'icd10_code' from jsonb_array_elements(public.fhir_search(%L, 'Condition', p_patient_id => %L)) r$$,
                         :'client', :esther),
  $$values ('D50.9')$$, 'only this hospital''s diagnosis');
select results_eq(format($$select r ->> 'id' from jsonb_array_elements(public.fhir_search(%L, 'MedicationStatement', p_patient_id => %L)) r$$,
                         :'client', :esther),
  $$values ('00000000-0000-4000-3000-0000000000e3')$$, 'no other hospital''s and no patient-reported medicine');
select is(jsonb_array_length(public.fhir_search(:'client', 'Observation', p_patient_id => :esther)), 0,
  'an unreleased result is never sent');
select is(jsonb_array_length(public.fhir_search(:'client', 'AllergyIntolerance', p_patient_id => :esther)), 0,
  'another hospital''s allergy needs consent');
reset role;

-- With a full-history consent to Inzira, the other hospitals' records follow.
insert into public.sharing_consents (patient_id, grantee_hospital_id, scope, policy_id, created_via, created_by)
values (:esther, :inzira, 'full_history', (select id from public.consent_policies where kind = 'record_sharing'),
        'patient_portal', :esther_user)
returning id as consent \gset
set local role service_role;
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
select is(jsonb_array_length(public.fhir_search(:'client', 'Encounter', p_patient_id => :esther)), 3,
  'with consent: all three signed visits');
select is(jsonb_array_length(public.fhir_search(:'client', 'Observation', p_patient_id => :esther)), 2,
  'the two released results (still not the unreleased one)');
select is(jsonb_array_length(public.fhir_search(:'client', 'AllergyIntolerance', p_patient_id => :esther)), 1,
  'and the allergy');
select is(jsonb_array_length(public.fhir_search(:'client', 'MedicationStatement', p_patient_id => :esther)), 3,
  'but never the patient-reported medicine');
select is((select count(*)::integer from jsonb_array_elements(public.fhir_everything(:'client', :esther)) e
           where e ->> 'type' = 'Patient'), 1, '$everything starts with the patient');
select is((select count(distinct e ->> 'type')::integer from jsonb_array_elements(public.fhir_everything(:'client', :esther)) e
           where e ->> 'type' in ('Organization', 'Practitioner')), 0, '$everything has no directory resources');
select is(jsonb_array_length(public.fhir_everything(:'client', :diane)), 0,
  '$everything for a patient not registered here is empty');
select throws_ok(format($$select public.fhir_search(%L, 'Encounter', p_patient_id => %L)$$, :'narrow', :esther),
  '42501', 'fhir_scope_denied', 'a client registered for Patient only cannot read visits');
select throws_ok(format($$select public.fhir_search(%L, 'Patient', p_limit => 500)$$, :'client'),
  '22023', 'invalid_input', 'page size is bounded');
select is((select r -> 'data' ->> 'licence_verified' from jsonb_array_elements(
           public.fhir_search(:'client', 'Practitioner', p_id => '00000000-0000-4000-a000-000000000011')) r),
  'true', 'a practitioner carries their licence status only');
reset role;

update public.sharing_consents set status = 'revoked', revoked_at = now() where id = :'consent';
set local role service_role;
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
select is(jsonb_array_length(public.fhir_search(:'client', 'Encounter', p_patient_id => :esther)), 1,
  'revoking the consent takes the other hospitals'' records away at once');
reset role;

-- ---------------------------------------------------------------------------
-- D64: what people see, the audit and the alert
-- ---------------------------------------------------------------------------
select ok((select requests from public.fhir_access_days where client_id = :'client' and patient_id = :esther) > 1,
  'reads are counted per patient per day');
select is((select metadata from public.audit_logs where action = 'fhir.read' and entity_id = :'client'
           and metadata ->> 'resource' = 'Condition' limit 1),
  '{"count": 1, "patients": 1, "resource": "Condition"}'::jsonb, 'the audit holds counts, never contents');

set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', :esther_user, 'role', 'authenticated', 'aal', 'aal1')::text, true);
select results_eq($$select hospital_name, client_name from public.get_my_system_access(90)$$,
  $$values ('Inzira Demo Hospital (fictional)'::text, 'Inzira EHR (fictional)'::text)$$,
  'Esther sees which hospital system read her record');
select is_empty('select 1 from public.get_fhir_client_usage(7)', 'a patient sees no client usage');
select set_config('request.jwt.claims', json_build_object('sub', :alice_user, 'role', 'authenticated', 'aal', 'aal1')::text, true);
select is_empty('select 1 from public.get_my_system_access(90)', 'Alice sees nothing of Esther''s');
select is_empty('select 1 from public.fhir_access_days', 'nor her access rows');
select set_config('request.jwt.claims', json_build_object('sub', :hadmin, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select is((select patients::integer from public.get_fhir_client_usage(7) where client_id = :'client'), 1,
  'the hospital admin sees how many patients, not which');
reset role;

update public.jurisdictions set alert_fhir_patients_1h = 1 where code = 'RW';
set local role service_role;
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
select public.fhir_search(:'client', 'Patient', p_identifier => 'HA-EMK8V4N6') is not null as searched \gset
reset role;
select isnt_empty(format($$select 1 from public.security_alerts where kind = 'fhir_volume' and subject_key = %L$$, :'client'),
  'many patients in an hour raises a fhir_volume alert');

-- ---------------------------------------------------------------------------
-- D62: revocation is immediate
-- ---------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', :hadmin, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select throws_ok(format($$select public.revoke_fhir_client(%L, 'short')$$, :'client'),
  '22023', 'revoke_reason_required', 'revoking needs a reason');
select lives_ok(format($$select public.revoke_fhir_client(%L, 'Key rotated after a fictional test')$$, :'client'),
  'the hospital admin revokes the system');
reset role;
set local role service_role;
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
select throws_ok(format($$select public.fhir_search(%L, 'Patient', p_identifier => 'HA-EMK8V4N6')$$, :'client'),
  '42501', 'fhir_client_inactive', 'a revoked system reads nothing, even with a token it already has');
reset role;

select is_empty('select * from private.security_posture_problems()', 'the posture check passes at the end');

select * from finish();
rollback;
