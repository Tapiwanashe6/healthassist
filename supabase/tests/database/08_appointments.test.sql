-- Appointments (Phase 3, D24–D26): no double-booking, the status machine,
-- who may do what, patient self-registration on booking, schedules, the care
-- relationship an appointment creates, audit and notifications.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(73);

\set alice_user  '\'00000000-0000-4000-a000-000000000021\''
\set samuel_user '\'00000000-0000-4000-a000-000000000022\''
\set diane_user  '\'00000000-0000-4000-a000-000000000023\''
\set alice       '\'00000000-0000-4000-d000-000000000021\''
\set samuel      '\'00000000-0000-4000-d000-000000000022\''
\set diane       '\'00000000-0000-4000-d000-000000000023\''
\set jbosco      '\'00000000-0000-4000-d000-000000000024\''
\set keza        '\'00000000-0000-4000-a000-000000000011\''
\set mugisha     '\'00000000-0000-4000-a000-000000000012\''
\set hadmin      '\'00000000-0000-4000-a000-000000000002\''
\set officer     '\'00000000-0000-4000-a000-000000000003\''
\set admin2      '\'00000000-0000-4000-a000-0000000000a2\''
\set hospital    '\'00000000-0000-4000-b000-000000000001\''
\set hospital2   '\'00000000-0000-4000-b000-000000000002\''
\set lic_mug     '\'00000000-0000-4000-e000-000000000012\''
\set alice_next  '\'00000000-0000-4000-8000-000000000002\''
\set samuel_req  '\'00000000-0000-4000-8000-000000000003\''
\set today_appt  '\'00000000-0000-4000-8000-0000000000f1\''

-- Fixture: an admin of another hospital.
insert into auth.users (instance_id, id, aud, role, email, email_confirmed_at, raw_user_meta_data)
values ('00000000-0000-0000-0000-000000000000', :admin2, 'authenticated', 'authenticated', 'admin2@example.test', now(), '{}');
insert into public.hospital_memberships (user_id, hospital_id, role, status) values (:admin2, :hospital2, 'admin', 'active');

-- ---------------------------------------------------------------------------
-- Clients can read, never write directly
-- ---------------------------------------------------------------------------
select ok((select relrowsecurity from pg_class where oid = 'public.appointments'::regclass), 'appointments have RLS');
select ok((select relrowsecurity from pg_class where oid = 'public.doctor_schedules'::regclass), 'schedules have RLS');
select ok(not has_table_privilege('authenticated', 'public.appointments', 'INSERT'), 'no direct appointment inserts');
select ok(not has_table_privilege('authenticated', 'public.appointments', 'UPDATE'), 'no direct appointment updates');
select ok(not has_table_privilege('authenticated', 'public.appointments', 'DELETE'), 'no direct appointment deletes');
select ok(not has_table_privilege('authenticated', 'public.doctor_schedules', 'INSERT'), 'no direct schedule inserts');
select ok(not has_table_privilege('authenticated', 'public.doctor_schedules', 'UPDATE'), 'no direct schedule updates');

set local role authenticated;

-- ---------------------------------------------------------------------------
-- Slots
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims', json_build_object('sub', :alice_user, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select isnt_empty(format('select 1 from public.get_available_slots(%L)', :hospital), 'open slots are offered');
select is_empty(format('select 1 from public.get_available_slots(%L) where doctor_id <> %L', :hospital, :keza),
  'only doctors with a verified licence offer slots');
select is_empty(format($$select 1 from public.get_available_slots(%L, null, 31) s
                         join public.appointments a on a.id = %L
                         where tstzrange(s.starts_at, s.ends_at) && tstzrange(a.starts_at, a.ends_at)$$, :hospital, :alice_next),
  'booked time is not offered');
select is_empty(format('select 1 from public.get_available_slots(%L) where starts_at <= now()', :hospital),
  'past times are not offered');
select results_eq('select count(*)::int from public.get_my_appointments()', array[2], 'a patient sees their own appointments');
select is_empty(format('select 1 from public.appointments where patient_id <> %L', :alice),
  'a patient cannot read other patients'' appointments');

select set_config('request.jwt.claims', json_build_object('sub', :keza, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select is_empty(format('select 1 from public.patient_profiles where id = %L', :diane),
  'without a care relationship the doctor cannot see the patient');

-- ---------------------------------------------------------------------------
-- Staff: create, schedule, reschedule
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims', json_build_object('sub', :hadmin, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select throws_ok(format($$select public.create_appointment(%L, %L, %L, current_date + 3, '10:00', 30)$$, :hospital, :diane, :keza),
  '22023', 'patient_not_registered', 'staff book only patients registered at their hospital');
select throws_ok(format($$select public.schedule_appointment(%L, %L, current_date + 10, '14:00', 30)$$, :samuel_req, :mugisha),
  '22023', 'doctor_not_bookable', 'a doctor without a verified licence cannot be assigned');
select throws_ok(format($$select public.create_appointment(%L, %L, %L, current_date - 1, '10:00', 30)$$, :hospital, :jbosco, :keza),
  '22023', 'invalid_appointment_time', 'appointments cannot be made in the past');
select throws_ok(format($$select public.create_appointment(%L, %L, %L, current_date + 200, '10:00', 30)$$, :hospital, :jbosco, :keza),
  '22023', 'licence_expires_before_appointment', 'appointments cannot fall after the doctor''s licence expires');
select lives_ok(format($$select public.schedule_appointment(%L, %L, current_date + 10, '14:00', 30)$$, :samuel_req, :keza),
  'the admin schedules a patient''s request with a doctor');
select throws_ok(format($$select public.schedule_appointment(%L, %L, current_date + 11, '14:00', 30)$$, :samuel_req, :keza),
  '22023', 'reschedule_reason_required', 'rescheduling needs a reason');
select lives_ok(format($$select public.schedule_appointment(%L, %L, current_date + 11, '14:00', 30, 'Doctor in theatre')$$, :samuel_req, :keza),
  'the admin reschedules in place with a reason (D26)');

-- ---------------------------------------------------------------------------
-- Patient booking at a hospital that doesn't hold their record (D24)
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims', json_build_object('sub', :diane_user, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select starts_at as slot1,
       (starts_at at time zone 'Africa/Kigali')::date as slot1_date,
       (starts_at at time zone 'Africa/Kigali')::time as slot1_time
from public.get_available_slots(:hospital::uuid)
where (starts_at at time zone 'Africa/Kigali')::date > (now() at time zone 'Africa/Kigali')::date
order by starts_at offset 2 limit 1 \gset

select throws_ok(format('select public.book_appointment(%L, %L, %L)', :hospital, :keza, :'slot1'),
  '22023', 'registration_confirmation_required', 'booking at a new hospital needs the patient''s confirmation');
select lives_ok(format($$select public.book_appointment(%L, %L, %L, 'Cough (fictional)', true)$$, :hospital, :keza, :'slot1'),
  'the patient confirms and books an open slot');
select results_eq('select count(*)::int from public.get_my_appointments()', array[1], 'the booking is the patient''s');
select ok(exists (select 1 from public.hospital_patient_registrations where patient_id = :diane::uuid),
  'confirming registers the patient at the hospital');
select id as diane_appt from public.appointments where patient_id = :diane::uuid \gset

-- No double-booking.
select set_config('request.jwt.claims', json_build_object('sub', :alice_user, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select throws_ok(format('select public.book_appointment(%L, %L, %L)', :hospital, :keza, :'slot1'),
  '22023', 'slot_unavailable', 'a booked slot cannot be booked again');
select is_empty(format('select 1 from public.get_available_slots(%L, null, 31) where starts_at = %L', :hospital, :'slot1'),
  'the booked slot is no longer offered');

-- ---------------------------------------------------------------------------
-- The doctor
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims', json_build_object('sub', :keza, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select isnt_empty(format('select 1 from public.patient_profiles where id = %L', :diane),
  'an assigned appointment gives the doctor the patient''s basic identity');
select results_eq(format('select count(*)::int from public.get_doctor_appointments() where id = %L', :'diane_appt'), array[1],
  'the doctor sees the appointment in their schedule');
select throws_ok(format($$select public.add_doctor_schedule(%L, %L, array[6]::smallint[], '09:00', '11:00', 30)$$, :hospital, :keza),
  '42501', 'not_hospital_admin', 'doctors cannot set schedules (D25)');
select throws_ok(format($$select public.update_appointment_status(%L, 'checked_in')$$, :'diane_appt'),
  '42501', 'not_allowed', 'doctors do not check patients in');

select set_config('request.jwt.claims', json_build_object('sub', :hadmin, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select throws_ok(format($$select public.update_appointment_status(%L, 'checked_in')$$, :'diane_appt'),
  '22023', 'check_in_not_open', 'check-in opens on the day of the appointment');
select throws_ok(format($$select public.update_appointment_status(%L, 'no_show')$$, :'diane_appt'),
  '22023', 'appointment_not_started', 'no-show only after the start time');

-- A patient cannot be in two places at once (second verified doctor needed).
reset role;
insert into public.licence_reviews (licence_id, reviewer_id, decision, method, evidence_reference)
values (:lic_mug, :officer, 'verified', 'registry_lookup', 'Register entry DEMO-RMDC-0002');
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', :hadmin, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select throws_ok(format('select public.create_appointment(%L, %L, %L, %L, %L, 30)', :hospital, :diane, :mugisha, :'slot1_date', :'slot1_time'),
  '23P01', 'patient_time_conflict', 'a patient cannot have two appointments at the same time');

-- ---------------------------------------------------------------------------
-- A visit today: check-in → start → complete, each audited
-- ---------------------------------------------------------------------------
reset role;
insert into public.appointments (id, patient_id, hospital_id, doctor_id, starts_at, ends_at, status, created_by, created_via)
values (:today_appt, :jbosco, :hospital, :keza, now(), now() + interval '20 minutes', 'scheduled', :hadmin, 'staff');
set local role authenticated;

select set_config('request.jwt.claims', json_build_object('sub', :hadmin, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select lives_ok(format($$select public.update_appointment_status(%L, 'checked_in')$$, :today_appt), 'the admin checks the patient in');
select set_config('request.jwt.claims', json_build_object('sub', :keza, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select throws_ok(format($$select public.update_appointment_status(%L, 'completed')$$, :today_appt),
  '22023', 'invalid_status_transition', 'a visit is started before it is completed');
select lives_ok(format($$select public.update_appointment_status(%L, 'in_progress')$$, :today_appt), 'the doctor starts the visit');
select set_config('request.jwt.claims', json_build_object('sub', :mugisha, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select throws_ok(format($$select public.update_appointment_status(%L, 'completed')$$, :today_appt),
  '42501', 'appointment_not_found', 'another doctor cannot complete the visit');
select set_config('request.jwt.claims', json_build_object('sub', :keza, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select lives_ok(format($$select public.update_appointment_status(%L, 'completed')$$, :today_appt), 'the assigned doctor completes the visit');
select throws_ok(format($$update public.appointments set status = 'scheduled' where id = %L$$, :today_appt),
  '42501', null, 'appointments cannot be updated directly');
select set_config('request.jwt.claims', json_build_object('sub', :hadmin, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select throws_ok(format($$select public.cancel_appointment(%L, 'Patient left')$$, :today_appt),
  '22023', 'invalid_status_transition', 'a completed visit cannot be cancelled');

reset role;
select results_eq(
  format($$select (metadata ->> 'previous_status') || '>' || (metadata ->> 'new_status') from public.audit_logs
           where entity_id = %L and action = 'appointment.status_changed' order by id$$, :today_appt),
  array['scheduled>checked_in', 'checked_in>in_progress', 'in_progress>completed'],
  'every status change is in the audit log with before and after');
select throws_ok(format($$update public.appointments set status = 'cancelled' where id = %L$$, :today_appt),
  '22023', 'invalid_status_transition', 'a finished appointment is immutable, even for the owner role');
select throws_ok(format($$delete from public.appointments where id = %L$$, :today_appt),
  'P0001', null, 'appointments are never deleted');
select throws_ok(
  format($$insert into public.appointments (patient_id, hospital_id, doctor_id, starts_at, ends_at, status, created_by, created_via)
           values (%L, %L, %L, %L::timestamptz + interval '10 minutes', %L::timestamptz + interval '40 minutes', 'scheduled', %L, 'staff')$$,
         :jbosco, :hospital, :keza, :'slot1', :'slot1', :hadmin),
  '23P01', null, 'the database itself rejects an overlapping booking for the doctor (concurrent bookings cannot both succeed)');
select is((select metadata ->> 'reason' from public.audit_logs where entity_id = :samuel_req::uuid and action = 'appointment.rescheduled'),
  'Doctor in theatre', 'a reschedule keeps its reason in the audit log');
select ok((select metadata ? 'previous_starts_at' and metadata ? 'new_starts_at' from public.audit_logs
           where entity_id = :samuel_req::uuid and action = 'appointment.rescheduled'),
  'a reschedule keeps the old and new time in the audit log');
select isnt_empty(format($$select 1 from public.audit_logs where action = 'patient.self_registered' and patient_id = %L$$, :diane),
  'self-registration on booking is audited');
select isnt_empty(format($$select 1 from public.notifications where user_id = %L and type = 'appointment.scheduled'
                           and payload ->> 'appointment_id' = %L$$, :keza, :'diane_appt'),
  'the doctor is notified of a booking');
select isnt_empty(format($$select 1 from public.notifications where user_id = %L and type = 'appointment.rescheduled'$$, :samuel_user),
  'the patient is notified of a reschedule');
select is_empty(format($$select 1 from public.notifications where user_id = %L and payload ->> 'appointment_id' = %L and type in ('appointment.scheduled', 'appointment.rescheduled')$$, :hadmin, :samuel_req),
  'nobody is notified of their own change');

-- ---------------------------------------------------------------------------
-- Request limits
-- ---------------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', :samuel_user, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select throws_ok(format('select public.request_appointment(%L, current_date - 1)', :hospital),
  '22023', 'invalid_preferred_date', 'a preferred date cannot be in the past');
select lives_ok(format($$select public.request_appointment(%L, current_date + 3, null, 'morning', 'Check-up')$$, :hospital),
  'a patient requests an appointment');
select lives_ok(format('select public.request_appointment(%L, current_date + 4)', :hospital), 'a second request');
select throws_ok(format('select public.request_appointment(%L, current_date + 5)', :hospital),
  '22023', 'too_many_open_appointments', 'at most three open appointments per hospital');

reset role;
select isnt_empty(format($$select 1 from public.notifications where user_id = %L and type = 'appointment.requested'$$, :hadmin),
  'hospital admins are notified of requests');
set local role authenticated;

-- ---------------------------------------------------------------------------
-- Other hospitals and other patients
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims', json_build_object('sub', :admin2, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select throws_ok(format('select * from public.get_hospital_appointments(%L)', :hospital),
  '42501', 'not_hospital_admin', 'an admin of another hospital cannot list the appointments');
select is_empty('select 1 from public.appointments', 'an admin of another hospital reads no appointments');
select throws_ok(format($$select public.cancel_appointment(%L, 'Not mine')$$, :'diane_appt'),
  '42501', 'appointment_not_found', 'an admin of another hospital cannot cancel');

select set_config('request.jwt.claims', json_build_object('sub', :alice_user, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select throws_ok(format($$select public.cancel_appointment(%L, 'Not mine')$$, :'diane_appt'),
  '42501', 'appointment_not_found', 'a patient cannot cancel someone else''s appointment');

-- ---------------------------------------------------------------------------
-- Patient cancels: reason required; the care relationship ends
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims', json_build_object('sub', :diane_user, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select throws_ok(format($$select public.cancel_appointment(%L, ' ')$$, :'diane_appt'),
  '22023', 'cancellation_reason_required', 'cancelling needs a reason');
select lives_ok(format($$select public.cancel_appointment(%L, 'Feeling better')$$, :'diane_appt'),
  'the patient cancels their appointment');
select ok(not private.has_care_relationship(:diane::uuid, :keza::uuid, :hospital::uuid),
  'a cancelled appointment ends the care relationship');
select set_config('request.jwt.claims', json_build_object('sub', :keza, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select is_empty(format('select 1 from public.patient_profiles where id = %L', :diane),
  'after cancellation the doctor no longer sees the patient');
reset role;
select isnt_empty(format($$select 1 from public.notifications where user_id = %L and type = 'appointment.cancelled'$$, :hadmin),
  'hospital admins are told when a patient cancels');
set local role authenticated;

-- ---------------------------------------------------------------------------
-- Schedules (D25)
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims', json_build_object('sub', :hadmin, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select throws_ok(format($$select public.add_doctor_schedule(%L, %L, array[6, 1]::smallint[], '10:00', '11:00', 30)$$, :hospital, :keza),
  '23P01', 'schedule_overlaps', 'a doctor''s working hours cannot overlap, and nothing is saved when one day clashes');
select throws_ok(format($$select public.add_doctor_schedule(%L, %L, array[6]::smallint[], '11:00', '10:00', 30)$$, :hospital, :keza),
  '22023', 'invalid_schedule', 'working hours must make sense');
select (public.add_doctor_schedule(:hospital::uuid, :keza::uuid, array[6]::smallint[], '09:00', '11:00', 30))[1] as sat_id \gset
select isnt(:'sat_id'::uuid, null::uuid, 'the admin adds working hours');

select set_config('request.jwt.claims', json_build_object('sub', :keza, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select results_eq('select count(*)::int from public.doctor_schedules', array[6], 'a doctor reads their own schedule');
select throws_ok(format('select public.end_doctor_schedule(%L)', :'sat_id'),
  '42501', 'schedule_not_found', 'a doctor cannot end working hours');

select set_config('request.jwt.claims', json_build_object('sub', :alice_user, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select is_empty('select 1 from public.doctor_schedules', 'patients cannot read schedules');

select set_config('request.jwt.claims', json_build_object('sub', :hadmin, 'role', 'authenticated', 'aal', 'aal2')::text, true);
select lives_ok(format('select public.end_doctor_schedule(%L)', :'sat_id'), 'the admin ends working hours');
select throws_ok(format('select public.end_doctor_schedule(%L)', :'sat_id'),
  '42501', 'schedule_not_found', 'ended hours cannot be ended again');

select * from finish();
rollback;
