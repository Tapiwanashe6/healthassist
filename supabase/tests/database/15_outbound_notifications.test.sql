-- Email and SMS notifications (Phase 9, D56–D60).
--   D56: only listed notification types leave the app, as a template key.
--   D57: preferences (security email always on), verified phone, quiet hours.
--   D58: the outbox: digest, worker claim/complete, retries, audit.
--   D60: unsubscribe (never security), bounces pause a channel, retention.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(77);

\set alice_user  '\'00000000-0000-4000-a000-000000000021\''
\set samuel_user '\'00000000-0000-4000-a000-000000000022\''
\set padmin      '\'00000000-0000-4000-a000-000000000001\''

select is_empty('select * from private.security_posture_problems()',
  'D45 posture holds with the Phase 9 tables');

-- ---------------------------------------------------------------------------
-- D56: the template list
-- ---------------------------------------------------------------------------
select is(private.notification_category('message.received'), 'messages', 'a message is in "messages"');
select is(private.notification_category('access.emergency_opened'), 'security', 'emergency access is security');
select is(private.notification_category('security.alert'), 'security', 'a security alert is security');
select is(private.notification_category('appointment.rescheduled'), 'appointments', 'appointments by prefix');
select is(private.notification_category('licence.verified'), 'account', 'licence decisions are account');
select is(private.notification_category('result.released'), 'record', 'released results are record');
select is(private.notification_category('delivery.paused'), null, 'a paused-channel notice stays in the app');
select is(private.notification_category('document.opened'), null, 'unlisted types never leave the app');
select throws_ok($$insert into public.notification_deliveries (user_id, channel, category, template)
  values ('00000000-0000-4000-a000-000000000021', 'email', 'record', 'document.opened')$$,
  '23514', null, 'the outbox refuses an unlisted template');

-- ---------------------------------------------------------------------------
-- D58: queueing and the digest
-- ---------------------------------------------------------------------------
insert into public.notifications (user_id, type, payload) values (:alice_user, 'message.received', '{}');
select results_eq(
  format($$select channel::text, category::text, item_count, status::text from public.notification_deliveries
           where user_id = %L and category = 'messages'$$, :alice_user),
  $$values ('email', 'messages', 1, 'pending')$$,
  'a new message queues one email (no text message without a verified phone)');
insert into public.notifications (user_id, type, payload) values (:alice_user, 'message.received', '{}');
select results_eq(
  format($$select count(*)::integer, max(item_count) from public.notification_deliveries
           where user_id = %L and category = 'messages'$$, :alice_user),
  $$values (1, 2)$$, 'a second one joins the waiting email (digest)');
insert into public.notifications (user_id, type, payload) values (:alice_user, 'access.emergency_opened', '{}');
insert into public.notifications (user_id, type, payload) values (:alice_user, 'access.emergency_opened', '{}');
select is((select count(*)::integer from public.notification_deliveries
           where user_id = :alice_user and category = 'security'), 2, 'security emails are never merged');
insert into public.notifications (user_id, type, payload) values (:alice_user, 'delivery.paused', '{"kind":"email"}');
select is((select count(*)::integer from public.notification_deliveries
           where user_id = :alice_user and template = 'delivery.paused'), 0, 'unlisted types queue nothing');

-- ---------------------------------------------------------------------------
-- D57: preferences
-- ---------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', :alice_user, 'role', 'authenticated')::text, true);
select lives_ok($$select public.set_notification_preference('messages', 'email', false)$$,
  'a patient turns off message emails');
select throws_ok($$select public.set_notification_preference('security', 'email', false)$$,
  '42501', 'security_email_required', 'but cannot turn off security emails');
select throws_ok($$select public.set_notification_preference('record', 'sms', true)$$,
  '55000', 'phone_not_verified', 'nor turn on text messages without a verified number');
select throws_ok(format($$insert into public.notification_preferences (user_id, category, channel, enabled)
  values (%L, 'record', 'email', false)$$, :alice_user), '42501', null, 'preferences are written only through the function');
select results_eq('select category::text, channel::text, enabled from public.notification_preferences',
  $$values ('messages', 'email', false)$$, 'she reads her own preferences');
select isnt_empty('select 1 from public.notification_deliveries', 'and her own deliveries');
select throws_ok($$update public.notification_deliveries set status = 'sent'$$, '42501', null,
  'clients cannot change deliveries');
select throws_ok('select * from public.claim_notification_deliveries(10)', '42501', null,
  'clients cannot claim deliveries');
select throws_ok(format($$select public.complete_notification_delivery(%L, 'sent')$$, gen_random_uuid()),
  '42501', null, 'nor complete them');
select throws_ok(format($$select public.begin_phone_verification(%L, '+250788000123')$$, :alice_user),
  '42501', null, 'nor obtain a phone verification code');
select throws_ok(format($$select public.unsubscribe_notification(%L, 'record', 'email')$$, :samuel_user),
  '42501', null, 'nor unsubscribe someone else');
select throws_ok($$select public.configure_delivery_worker('https://example.test/run', repeat('x', 40))$$,
  '42501', null, 'nor configure the worker');
select throws_ok('select * from public.get_delivery_counts()', '42501', null, 'nor read delivery totals');

select set_config('request.jwt.claims', json_build_object('sub', :samuel_user, 'role', 'authenticated')::text, true);
select is_empty(format('select 1 from public.notification_preferences where user_id = %L', :alice_user),
  'another patient sees none of her preferences');
select is_empty(format('select 1 from public.notification_deliveries where user_id = %L', :alice_user),
  'nor her deliveries');

reset role;
insert into public.notifications (user_id, type, payload) values (:alice_user, 'message.received', '{}');
select is((select max(item_count) from public.notification_deliveries
           where user_id = :alice_user and category = 'messages'), 2, 'with emails off, nothing more is queued');

-- ---------------------------------------------------------------------------
-- D58: the worker
-- ---------------------------------------------------------------------------
set local role service_role;
create temporary table claimed on commit drop as select * from public.claim_notification_deliveries(200);
reset role;
select is((select status::text || '/' || last_error from public.notification_deliveries
           where user_id = :alice_user and category = 'messages'), 'skipped/preference_off',
  'a waiting email is skipped when the person has since turned it off');
select results_eq(format($$select email, phone, locale from claimed where user_id = %L and category = 'security' limit 1$$, :alice_user),
  $$values ('patient.alice@example.test'::text, null::text, 'en'::text)$$,
  'the worker gets the address and language, nothing else about the person');
select is((select count(*)::integer from public.notification_deliveries d join claimed c on c.id = d.id
           where d.status = 'sending' and d.attempts = 1), (select count(*)::integer from claimed),
  'claimed deliveries are marked sending');
select id as sec1 from claimed where user_id = :alice_user and category = 'security' order by id limit 1 \gset
select id as sec2 from claimed where user_id = :alice_user and category = 'security' order by id desc limit 1 \gset

set local role service_role;
select is(public.complete_notification_delivery(:'sec1', 'sent'), 'sent', 'a delivery is completed as sent');
select throws_ok(format($$select public.complete_notification_delivery(%L, 'sent')$$, :'sec1'), '55000',
  'delivery_not_claimed', 'only a claimed delivery can be completed');
select throws_ok(format($$select public.complete_notification_delivery(%L, 'sent', 'Not A Code')$$, :'sec2'), '22023',
  'invalid_input', 'error codes are short words, never provider text');
select is(public.complete_notification_delivery(:'sec2', 'retry', 'smtp_unavailable'), 'pending', 'a temporary failure is retried');
reset role;
select is((select not_before from public.notification_deliveries where id = :'sec2'), now() + interval '2 minutes',
  'after a backoff');
select results_eq(format($$select metadata - 'items' from public.audit_logs where action = 'notification.sent' and entity_id = %L$$, :'sec1'),
  $$values ('{"error": null, "channel": "email", "template": "access.emergency_opened"}'::jsonb)$$,
  'a send is audited with the channel and template only');
update public.notification_deliveries set status = 'sending', attempts = 5 where id = :'sec2';
set local role service_role;
select is(public.complete_notification_delivery(:'sec2', 'retry'), 'failed', 'after five tries it fails');
reset role;

-- At most one email per category every 15 minutes.
update public.notification_deliveries set status = 'sent', sent_at = now()
where user_id = :alice_user and category = 'messages';
insert into public.notification_preferences (user_id, category, channel, enabled) values (:alice_user, 'record', 'email', true);
insert into public.notifications (user_id, type, payload) values (:alice_user, 'result.released', '{}');
update public.notification_deliveries set status = 'sent', sent_at = now() where user_id = :alice_user and category = 'record';
insert into public.notifications (user_id, type, payload) values (:alice_user, 'result.released', '{}');
select is((select not_before from public.notification_deliveries where user_id = :alice_user and category = 'record' and status = 'pending'),
  now() + interval '15 minutes', 'the next email in a category waits 15 minutes after the last');

-- ---------------------------------------------------------------------------
-- D57: the verified phone number and quiet hours
-- ---------------------------------------------------------------------------
set local role service_role;
select throws_ok(format($$select public.begin_phone_verification(%L, '0788000123')$$, :alice_user), '22023',
  'invalid_phone', 'numbers are in international format');
select public.begin_phone_verification(:alice_user, '+250788000123') as code \gset
reset role;
select ok(:'code' ~ '^[0-9]{6}$', 'a six-digit code is made for the server to send');
select is((select code_hash <> :'code' from private.contact_phones where user_id = :alice_user), true,
  'only its hash is stored');

set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', :alice_user, 'role', 'authenticated')::text, true);
select is(public.confirm_my_phone(lpad(((:'code'::integer + 1) % 1000000)::text, 6, '0')), false, 'a wrong code is refused');
select is(public.confirm_my_phone(:'code'), true, 'the right code verifies the number');
select results_eq('select phone_masked, phone_verified, phone_pending from public.get_my_contact()',
  $$values ('+250 … 123'::text, true, false)$$, 'she sees the number masked');
select throws_ok($$select public.confirm_my_phone('123456')$$, '55000', 'no_pending_verification',
  'a code works once');
select lives_ok($$select public.set_notification_preference('appointments', 'sms', true)$$,
  'with a verified number she can turn on text messages');
select lives_ok($$select public.set_notification_preference('security', 'sms', true)$$,
  'including security texts');
reset role;

select is(private.after_quiet_hours(:alice_user, '2026-12-07 20:30+00'), '2026-12-08 05:00+00'::timestamptz,
  'a text at 22:30 in Kigali waits until 07:00');
select is(private.after_quiet_hours(:alice_user, '2026-12-08 03:00+00'), '2026-12-08 05:00+00'::timestamptz,
  'and one at 05:00 too');
select is(private.after_quiet_hours(:alice_user, '2026-12-07 10:00+00'), '2026-12-07 10:00+00'::timestamptz,
  'daytime texts go at once');
insert into public.notifications (user_id, type, payload) values (:alice_user, 'access.emergency_opened', '{}');
select is((select not_before from public.notification_deliveries
           where user_id = :alice_user and channel = 'sms' and category = 'security'), now(),
  'security texts ignore quiet hours');
select is((select count(*)::integer from public.notification_deliveries
           where user_id = :alice_user and channel = 'sms' and category = 'record'), 0,
  'categories without text messages turned on send none');

set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', :alice_user, 'role', 'authenticated')::text, true);
select lives_ok('select public.remove_my_phone()', 'she removes her number');
select is((select enabled from public.notification_preferences where category = 'appointments' and channel = 'sms'), false,
  'and text messages are turned off with it');
reset role;
set local role service_role;
select is(private.channel_enabled(:alice_user, 'security', 'sms'), false, 'no number, no texts');
select public.begin_phone_verification(:alice_user, '+250788000999') as code2 \gset
select public.begin_phone_verification(:alice_user, '+250788000999') as code3 \gset
select throws_ok(format($$select public.begin_phone_verification(%L, '+250788000999')$$, :alice_user), '54000',
  'rate_limited', 'three codes an hour at most');
reset role;
update private.contact_phones set code_expires_at = now() - interval '1 minute' where user_id = :alice_user;
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', :alice_user, 'role', 'authenticated')::text, true);
select throws_ok(format($$select public.confirm_my_phone(%L)$$, :'code3'), '55000', 'no_pending_verification',
  'an expired code is refused');
reset role;

-- ---------------------------------------------------------------------------
-- D60: unsubscribe, bounces, retention
-- ---------------------------------------------------------------------------
set local role service_role;
select lives_ok(format($$select public.unsubscribe_notification(%L, 'appointments', 'email')$$, :samuel_user),
  'a signed link unsubscribes one category');
select throws_ok(format($$select public.unsubscribe_notification(%L, 'security', 'email')$$, :samuel_user), '42501',
  'security_email_required', 'but never from security emails');
reset role;
select is((select enabled from public.notification_preferences
           where user_id = :samuel_user and category = 'appointments' and channel = 'email'), false,
  'the preference is recorded');
select isnt_empty(format($$select 1 from public.audit_logs where action = 'notification.unsubscribed' and entity_id = %L$$, :samuel_user),
  'and audited');

insert into public.notification_deliveries (user_id, channel, category, template, status, claimed_at, attempts)
select :samuel_user, 'email', 'security', 'security.mfa_removed', 'sending', now(), 1 from generate_series(1, 3);
set local role service_role;
select is((select count(*)::integer from (
  select public.complete_notification_delivery(d.id, 'bounced') from public.notification_deliveries d
  where d.user_id = :samuel_user and d.status = 'sending') x), 3, 'three bounces are recorded');
reset role;
select isnt_empty(format($$select 1 from public.notifications where user_id = %L and type = 'delivery.paused'$$, :samuel_user),
  'three bounces in a row pause email, and the person is told in the app');
select is(private.channel_enabled(:samuel_user, 'security', 'email'), false, 'nothing more is sent to that address');
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', :samuel_user, 'role', 'authenticated')::text, true);
select is((select email_paused from public.get_my_contact()), true, 'he sees email is paused');
select lives_ok($$select public.resume_my_channel('email')$$, 'and can resume it');
reset role;
select is(private.channel_enabled(:samuel_user, 'security', 'email'), true, 'email is sent again');

insert into public.notification_deliveries (user_id, channel, category, template, status, sent_at, created_at)
values (:samuel_user, 'email', 'record', 'result.released', 'sent', now(), now() - interval '100 days');
select private.prune_notification_deliveries();
select is_empty(format($$select 1 from public.notification_deliveries where user_id = %L and created_at < now() - interval '90 days'$$, :samuel_user),
  'the delivery log is kept 90 days');

-- Platform totals and the scheduler
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', :padmin, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select isnt_empty('select * from public.get_delivery_counts(7)', 'the platform admin sees delivery totals');
reset role;
select lives_ok('select private.kick_delivery_worker()', 'the scheduled job does nothing until configured');
set local role service_role;
select throws_ok($$select public.configure_delivery_worker('ftp://x', repeat('x', 40))$$, '22023', 'invalid_input',
  'the worker address must be http(s)');
select lives_ok($$select public.configure_delivery_worker('http://host.docker.internal:3100/api/internal/deliveries/run', repeat('s', 40))$$,
  'the operator stores the worker address and secret in Vault');
reset role;
insert into public.notifications (user_id, type, payload) values (:samuel_user, 'security.mfa_removed', '{}');
select private.kick_delivery_worker();
select isnt_empty($$select 1 from net.http_request_queue where url like '%/api/internal/deliveries/run'$$,
  'then the job asks the worker to run when something is due');

select is_empty('select * from private.security_posture_problems()', 'the posture check passes at the end');

select * from finish();
rollback;
