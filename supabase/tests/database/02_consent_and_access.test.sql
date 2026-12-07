-- Consent, chart access, revocation and append-only tests. Run with: pnpm db:test
-- Uses the fictional users from supabase/seed.sql.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(27);

\set alice_user   '\'00000000-0000-4000-a000-000000000021\''
\set samuel_user  '\'00000000-0000-4000-a000-000000000022\''
\set alice        '\'00000000-0000-4000-d000-000000000021\''
\set samuel       '\'00000000-0000-4000-d000-000000000022\''
\set diane        '\'00000000-0000-4000-d000-000000000023\''
\set keza         '\'00000000-0000-4000-a000-000000000011\''
\set mugisha      '\'00000000-0000-4000-a000-000000000012\''
\set hadmin       '\'00000000-0000-4000-a000-000000000002\''
\set hospital     '\'00000000-0000-4000-b000-000000000001\''
\set report_a     '\'11111111-1111-4111-8111-111111111111\''
\set report_b     '\'22222222-2222-4222-8222-222222222222\''

set local role authenticated;

-- ---------------------------------------------------------------------------
-- Opening charts: the three preconditions (§5.3)
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims', json_build_object('sub', :keza, 'role', 'authenticated', 'aal', 'aal2')::text, true);

select ok(not public.can_view_patient_record(:alice::uuid, null, 'encounter', null),
  'before opening the chart, a doctor cannot read even a consenting patient');
select lives_ok(format('select public.open_patient_chart(%L, %L, %L)', :alice, :hospital, 'Follow-up visit'),
  'verified doctor with care relationship and consent can open the chart');
select ok(public.can_view_patient_record(:alice::uuid, null, 'encounter', null),
  'after opening, a full-history consent covers records from other hospitals');
select public.open_patient_chart(:samuel::uuid, :hospital::uuid) as samuel_session \gset
select is((select basis::text from public.record_access_sessions where id = :'samuel_session'), 'own_hospital',
  'D31: a treating doctor without consent opens the chart on the own-hospital basis');
select throws_ok(format('select public.open_patient_chart(%L, %L)', :diane, :hospital),
  '42501', 'no_care_relationship', 'no care relationship is refused');
select throws_ok(format('select public.open_patient_chart(%L, %L, null, true, %L)', :alice, :hospital, 'Unconscious'),
  '22023', 'emergency_justification_required', 'emergency access needs a real justification (D41)');

select set_config('request.jwt.claims', json_build_object('sub', :mugisha, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select throws_ok(format('select public.open_patient_chart(%L, %L)', :alice, :hospital),
  '42501', 'not_an_active_verified_doctor', 'an unverified doctor cannot open a chart');

-- Reopening supersedes the previous session.
select set_config('request.jwt.claims', json_build_object('sub', :keza, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select public.open_patient_chart(:alice::uuid, :hospital::uuid);
select results_eq(
  format($$select count(*)::int from public.record_access_sessions where patient_id = %L and closed_at is null$$, :alice),
  array[1], 'only one open session per doctor, patient and hospital');

-- ---------------------------------------------------------------------------
-- Patient sees who accessed their record
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims', json_build_object('sub', :alice_user, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select results_eq('select count(*)::int from public.record_access_sessions', array[2],
  'the patient sees every access session (access history)');

-- ---------------------------------------------------------------------------
-- Revocation (D2)
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims', json_build_object('sub', :samuel_user, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select throws_ok(
  format($$select public.revoke_sharing_consent((select id from public.sharing_consents where patient_id = %L limit 1))$$, :alice),
  '42501', 'consent_not_found', 'another patient cannot revoke Alice''s consent');

select set_config('request.jwt.claims', json_build_object('sub', :alice_user, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select lives_ok('select public.revoke_sharing_consent((select id from public.sharing_consents limit 1), ''Changing hospitals'')',
  'the patient can revoke their consent');
select throws_ok('select public.revoke_sharing_consent((select id from public.sharing_consents limit 1))',
  '22023', 'consent_already_revoked', 'a revoked consent cannot be revoked again');

select set_config('request.jwt.claims', json_build_object('sub', :keza, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select ok(not public.can_view_patient_record(:alice::uuid, null, 'encounter', null),
  'revocation stops access immediately');
-- (Sessions opened in one test transaction share now(), so check by reason.)
select results_eq(
  format($$select count(*) filter (where closed_at is null)::int || '/' || count(*) filter (where closed_reason = 'consent_revoked')::int
           from public.record_access_sessions where patient_id = %L$$, :alice),
  array['0/1'], 'revocation closes the open session and leaves none open');
select public.open_patient_chart(:alice::uuid, :hospital::uuid);
select ok(not public.can_view_patient_record(:alice::uuid, null, 'encounter', null),
  'after revocation, a reopened chart (own hospital only) no longer shows other hospitals'' records');

-- ---------------------------------------------------------------------------
-- Selected-records consent
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims', json_build_object('sub', :samuel_user, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select lives_ok(format($$select public.grant_sharing_consent(
    'selected',
    (select id from public.consent_policies where kind = 'record_sharing' and locale = 'en' order by version desc limit 1),
    %L, null,
    jsonb_build_array(jsonb_build_object('resource_type', 'pre_consultation_report', 'resource_id', %L)),
    null, 'report_share')$$, :hospital, :report_a),
  'a patient can share a single report');
select throws_ok(format($$select public.grant_sharing_consent(
    'full_history', (select id from public.consent_policies where kind = 'terms' limit 1), %L)$$, :hospital),
  '22023', 'invalid_or_outdated_policy', 'a consent must reference the record-sharing policy');
select throws_ok(format($$select public.grant_sharing_consent(
    'full_history', (select id from public.consent_policies where kind = 'record_sharing' limit 1), %L, %L)$$, :hospital, :keza),
  '22023', 'exactly_one_grantee_required', 'a consent names exactly one grantee');
select throws_ok(format($$insert into public.policy_acceptances (user_id, policy_id, action)
    select %L, id, 'accepted' from public.consent_policies where kind = 'record_sharing' limit 1$$, :samuel_user),
  '42501', null, 'record-sharing acceptance cannot be faked outside the consent function');

select set_config('request.jwt.claims', json_build_object('sub', :keza, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select lives_ok(format('select public.open_patient_chart(%L, %L)', :samuel, :hospital),
  'the shared report gives a basis to open the chart');
select ok(public.can_view_patient_record(:samuel::uuid, null, 'pre_consultation_report', :report_a::uuid),
  'the doctor can read the shared report');
select ok(not public.can_view_patient_record(:samuel::uuid, null, 'pre_consultation_report', :report_b::uuid),
  'the doctor cannot read a report that was not shared');
select ok(not public.can_view_patient_record(:samuel::uuid, null, 'diagnosis', null),
  'the doctor cannot read other record types');

-- Suspending the doctor's membership ends access.
select set_config('request.jwt.claims', json_build_object('sub', :hadmin, 'role', 'authenticated', 'aal', 'aal2')::text, true);
update public.hospital_memberships set status = 'suspended' where user_id = :keza and role = 'doctor';
select set_config('request.jwt.claims', json_build_object('sub', :keza, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select ok(not public.can_view_patient_record(:samuel::uuid, null, 'pre_consultation_report', :report_a::uuid),
  'a suspended doctor loses access immediately');

-- ---------------------------------------------------------------------------
-- Append-only guarantees hold even for the database owner
-- ---------------------------------------------------------------------------
reset role;
select throws_ok('delete from public.sharing_consents', 'P0001', null, 'consents can never be deleted');
select throws_ok($$update public.sharing_consents set status = 'active', revoked_at = null, revoked_reason = null where status = 'revoked'$$,
  'P0001', null, 'a revoked consent cannot be reactivated');
select throws_ok('update public.audit_logs set action = ''tampered''', 'P0001', null, 'audit logs cannot be modified');

select * from finish();
rollback;
