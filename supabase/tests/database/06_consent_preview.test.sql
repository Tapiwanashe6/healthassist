-- Consent preview and patient-facing consent read models.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(9);

\set alice_user  '\'00000000-0000-4000-a000-000000000021\''
\set samuel_user '\'00000000-0000-4000-a000-000000000022\''
\set keza        '\'00000000-0000-4000-a000-000000000011\''
\set mugisha     '\'00000000-0000-4000-a000-000000000012\''

set local role authenticated;

select set_config('request.jwt.claims', json_build_object('sub', :alice_user, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select results_eq($$select count(*)::int from public.preview_consent_exposure('full_history')$$, array[9],
  'full history covers every record type');
select ok((select bool_and(includes_future) from public.preview_consent_exposure('full_history')),
  'the preview states that future records are included');
select results_eq($$select resource_type::text from public.preview_consent_exposure('selected', array['diagnosis']::record_resource_type[])$$,
  array['diagnosis'], 'a selected consent covers only the chosen types');
select throws_ok($$select * from public.preview_consent_exposure('selected', array[]::record_resource_type[])$$,
  '22023', 'selected_scope_requires_items', 'a selected consent needs at least one type');
select is((public.get_my_consent_detail((select id from public.sharing_consents limit 1)) ->> 'grantee_name'),
  'Inzira Demo Hospital (fictional)', 'the patient sees consent detail');

select results_eq($$select name from public.get_sharing_recipients() where kind = 'hospital' order by name$$,
  array['Amahoro Demo Health Centre (fictional)', 'Bwiza Demo Hospital (fictional)', 'Inzira Demo Hospital (fictional)'],
  'only active hospitals can receive a consent (not the pending Umucyo clinic)');
select is_empty(format($$select 1 from public.get_sharing_recipients() where id = %L$$, :mugisha),
  'doctors without a verified licence are not offered');

select set_config('request.jwt.claims', json_build_object('sub', :samuel_user, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select is(public.get_my_consent_detail('00000000-0000-0000-0000-000000000000'), null, 'unknown or foreign consents return nothing');

select set_config('request.jwt.claims', json_build_object('sub', :keza, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select throws_ok($$select * from public.preview_consent_exposure('full_history')$$, '42501', 'not_a_patient',
  'only patients preview their own exposure');

select * from finish();
rollback;
