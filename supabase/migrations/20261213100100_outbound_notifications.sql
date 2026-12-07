-- =============================================================================
-- Phase 9: email and SMS notifications (D56–D60)
--
--  D56 What leaves the app: a fixed list of templates (one per notification
--      type, by category). Email and SMS carry a category line and a sign-in
--      link only: never clinical details, patient names or hospital names.
--  D57 Preferences per user, category and channel. Security notifications
--      always go by email. SMS is opt-in and needs a verified number; quiet
--      hours per jurisdiction (not for security).
--  D58 Outbox: a trigger on notifications queues deliveries; a server worker
--      claims, sends and completes them, with retries and a 15-minute digest.
--      pg_cron asks the worker to run every minute through pg_net, once the
--      operator has stored its address and secret in Vault.
--  D59 Providers live in the server (SMTP; an SMS interface). Not here.
--  D60 Signed unsubscribe links (server) call unsubscribe_notification();
--      repeated bounces pause a channel; the delivery log is kept 90 days.
-- =============================================================================

create type public.notification_channel as enum ('email', 'sms');
create type public.notification_category as enum
  ('security', 'messages', 'record', 'appointments', 'requests', 'work', 'account');
create type public.delivery_status as enum ('pending', 'sending', 'sent', 'failed', 'skipped');

-- -----------------------------------------------------------------------------
-- D56: the template list. A notification type outside it never leaves the app.
-- -----------------------------------------------------------------------------
create function private.notification_category(p_type text)
returns public.notification_category
language sql
immutable
set search_path = ''
as $$
  select case
    when p_type in ('security.mfa_removed', 'security.alert', 'access.emergency_opened',
                    'access.emergency_reviewed', 'document.quarantined')
      then 'security'::public.notification_category
    when p_type in ('message.received', 'message.urgent', 'message.closed')
      then 'messages'::public.notification_category
    when p_type in ('encounter.signed', 'encounter.amended', 'result.released')
      then 'record'::public.notification_category
    when p_type ~ '^appointment\.[a-z_]+$'
      then 'appointments'::public.notification_category
    when p_type in ('data_request.received', 'data_request.answered', 'data_request.refusal_proposed')
      then 'requests'::public.notification_category
    when p_type in ('emergency.review_needed', 'pre_consultation.shared', 'pre_consultation.urgent_advice')
      then 'work'::public.notification_category
    when p_type in ('invitation.received', 'invitation.accepted', 'licence_verifier.granted',
                    'patient.registered_at_hospital')
      or p_type ~ '^licence\.[a-z_]+$'
      then 'account'::public.notification_category
    else null
  end;
$$;

-- -----------------------------------------------------------------------------
-- D57: quiet hours for text messages (local time of the user's jurisdiction).
-- -----------------------------------------------------------------------------
alter table public.jurisdictions
  add column sms_quiet_start smallint not null default 21 check (sms_quiet_start between 0 and 23),
  add column sms_quiet_end   smallint not null default 7  check (sms_quiet_end between 0 and 23);

-- -----------------------------------------------------------------------------
-- D57: preferences. A missing row means the default: email on, SMS off.
-- -----------------------------------------------------------------------------
create table public.notification_preferences (
  user_id    uuid not null references public.profiles (id) on delete restrict,
  category   public.notification_category not null,
  channel    public.notification_channel not null,
  enabled    boolean not null,
  updated_at timestamptz not null default now(),
  primary key (user_id, category, channel),
  -- Security notifications always go by email.
  constraint notification_preferences_security_email
    check (not (category = 'security' and channel = 'email' and not enabled))
);

create trigger audit_notification_preferences after insert or update on public.notification_preferences
  for each row execute function private.audit_row_change();

alter table public.notification_preferences enable row level security;
create policy notification_preferences_read_own on public.notification_preferences
  for select to authenticated using (user_id = (select auth.uid()));
grant select on public.notification_preferences to authenticated;

-- Verified phone numbers and channel health: server and database only.
create table private.contact_phones (
  user_id         uuid primary key references public.profiles (id) on delete restrict,
  phone           text check (phone ~ '^\+[1-9][0-9]{7,14}$'),
  verified_at     timestamptz,
  pending_phone   text check (pending_phone ~ '^\+[1-9][0-9]{7,14}$'),
  code_hash       text,
  code_expires_at timestamptz,
  code_attempts   smallint not null default 0,
  updated_at      timestamptz not null default now(),
  constraint contact_phones_verified check ((phone is null) = (verified_at is null)),
  constraint contact_phones_pending check ((pending_phone is null) = (code_hash is null))
);
alter table private.contact_phones enable row level security;

create table private.channel_state (
  user_id             uuid not null references public.profiles (id) on delete restrict,
  channel             public.notification_channel not null,
  consecutive_bounces smallint not null default 0,
  paused_at           timestamptz,
  primary key (user_id, channel)
);
alter table private.channel_state enable row level security;

-- -----------------------------------------------------------------------------
-- D58: the outbox. Template = the notification type (D56 list); no text.
-- -----------------------------------------------------------------------------
create table public.notification_deliveries (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null references public.profiles (id) on delete restrict,
  notification_id uuid references public.notifications (id) on delete set null,
  channel         public.notification_channel not null,
  category        public.notification_category not null,
  template        text not null check (private.notification_category(template) is not null),
  item_count      integer not null default 1 check (item_count between 1 and 1000),
  status          public.delivery_status not null default 'pending',
  not_before      timestamptz not null default now(),
  attempts        smallint not null default 0,
  claimed_at      timestamptz,
  sent_at         timestamptz,
  last_error      text check (last_error ~ '^[a-z_]{1,40}$'),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  constraint notification_deliveries_category check (category = private.notification_category(template)),
  constraint notification_deliveries_sent check ((status = 'sent') = (sent_at is not null))
);
create index notification_deliveries_due_idx on public.notification_deliveries (status, not_before);
create index notification_deliveries_user_idx on public.notification_deliveries (user_id, created_at desc);
create index notification_deliveries_notification_idx on public.notification_deliveries (notification_id);
-- The digest: at most one waiting delivery per person, channel and category
-- (security notifications are never merged).
create unique index notification_deliveries_digest_idx
  on public.notification_deliveries (user_id, channel, category)
  where status = 'pending' and category <> 'security';

create trigger notification_deliveries_set_updated_at
  before update on public.notification_deliveries
  for each row execute function private.set_updated_at();

-- Every send, failure or skip is audited (no text, ever).
create function private.audit_delivery_outcome()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status in ('sent', 'failed', 'skipped') and new.status is distinct from old.status then
    perform private.write_audit('notification.' || new.status::text, 'notification_deliveries', new.id,
      null, null, jsonb_build_object('channel', new.channel, 'template', new.template,
                                     'items', new.item_count, 'error', new.last_error));
  end if;
  return new;
end;
$$;
create trigger audit_notification_deliveries after update on public.notification_deliveries
  for each row execute function private.audit_delivery_outcome();

alter table public.notification_deliveries enable row level security;
create policy notification_deliveries_read_own on public.notification_deliveries
  for select to authenticated using (user_id = (select auth.uid()));
grant select on public.notification_deliveries to authenticated;

-- -----------------------------------------------------------------------------
-- Rules used when queueing and when sending
-- -----------------------------------------------------------------------------
create function private.channel_enabled(
  p_user uuid, p_category public.notification_category, p_channel public.notification_channel)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when p_category = 'security' and p_channel = 'email' then true
    else coalesce(
      (select p.enabled from public.notification_preferences p
       where p.user_id = p_user and p.category = p_category and p.channel = p_channel),
      p_channel = 'email')
  end
  and not exists (select 1 from private.channel_state s
                  where s.user_id = p_user and s.channel = p_channel and s.paused_at is not null)
  and case p_channel
    when 'sms' then exists (select 1 from private.contact_phones c
                            where c.user_id = p_user and c.verified_at is not null)
    else exists (select 1 from auth.users u where u.id = p_user and u.email is not null)
  end;
$$;

-- The end of the jurisdiction's quiet hours, if p_at falls inside them.
create function private.after_quiet_hours(p_user uuid, p_at timestamptz)
returns timestamptz
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_tz    text;
  v_start smallint;
  v_end   smallint;
  v_local timestamp;
  v_hour  integer;
  v_quiet boolean;
begin
  select j.timezone, j.sms_quiet_start, j.sms_quiet_end into v_tz, v_start, v_end
  from public.profiles p join public.jurisdictions j on j.code = p.jurisdiction_code
  where p.id = p_user;
  if v_tz is null or v_start = v_end then
    return p_at;
  end if;
  v_local := p_at at time zone v_tz;
  v_hour := extract(hour from v_local)::integer;
  v_quiet := case when v_start < v_end then v_hour >= v_start and v_hour < v_end
                  else v_hour >= v_start or v_hour < v_end end;
  if not v_quiet then
    return p_at;
  end if;
  return (date_trunc('day', v_local)
          + case when v_hour >= v_end then interval '1 day' else interval '0' end
          + make_interval(hours => v_end)) at time zone v_tz;
end;
$$;

-- D58: queue deliveries for a new notification.
create function private.queue_notification_deliveries()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_category   public.notification_category := private.notification_category(new.type);
  v_channel    public.notification_channel;
  v_not_before timestamptz;
  v_last_sent  timestamptz;
begin
  if v_category is null then
    return new;
  end if;
  foreach v_channel in array array['email', 'sms']::public.notification_channel[] loop
    continue when not private.channel_enabled(new.user_id, v_category, v_channel);
    v_not_before := now();
    if v_category <> 'security' then
      -- Digest: fold into the delivery that is still waiting.
      update public.notification_deliveries d
      set item_count = least(d.item_count + 1, 1000)
      where d.user_id = new.user_id and d.channel = v_channel and d.category = v_category
        and d.status = 'pending';
      continue when found;
      -- At most one per category every 15 minutes.
      select max(coalesce(d.sent_at, d.claimed_at)) into v_last_sent
      from public.notification_deliveries d
      where d.user_id = new.user_id and d.channel = v_channel and d.category = v_category
        and d.status in ('sending', 'sent') and coalesce(d.sent_at, d.claimed_at) > now() - interval '15 minutes';
      if v_last_sent is not null then
        v_not_before := v_last_sent + interval '15 minutes';
      end if;
      if v_channel = 'sms' then
        v_not_before := private.after_quiet_hours(new.user_id, v_not_before);
      end if;
    end if;
    insert into public.notification_deliveries
      (user_id, notification_id, channel, category, template, not_before)
    values (new.user_id, new.id, v_channel, v_category, new.type, v_not_before);
  end loop;
  return new;
end;
$$;

create trigger queue_notification_deliveries after insert on public.notifications
  for each row execute function private.queue_notification_deliveries();

-- -----------------------------------------------------------------------------
-- D58: worker functions (service role only)
-- -----------------------------------------------------------------------------
create function public.claim_notification_deliveries(p_limit integer default 50)
returns table (
  id uuid, user_id uuid, channel public.notification_channel,
  category public.notification_category, template text, item_count integer,
  locale text, email text, phone text)
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_limit is null or p_limit not between 1 and 200 then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  -- Gave up: still "sending" after five tries.
  update public.notification_deliveries d
  set status = 'failed', last_error = 'timeout'
  where d.status = 'sending' and d.claimed_at < now() - interval '5 minutes' and d.attempts >= 5;
  -- The person turned it off, paused it or removed the number since it was queued.
  update public.notification_deliveries d
  set status = 'skipped', last_error = 'preference_off'
  where d.status = 'pending' and d.not_before <= now()
    and not private.channel_enabled(d.user_id, d.category, d.channel);

  return query
  with due as (
    select d.id from public.notification_deliveries d
    where (d.status = 'pending' and d.not_before <= now())
       or (d.status = 'sending' and d.claimed_at < now() - interval '5 minutes')
    order by d.not_before
    limit p_limit
    for update skip locked
  ), claimed as (
    update public.notification_deliveries d
    set status = 'sending', claimed_at = now(), attempts = d.attempts + 1
    from due where d.id = due.id
    returning d.id, d.user_id, d.channel, d.category, d.template, d.item_count
  )
  select c.id, c.user_id, c.channel, c.category, c.template, c.item_count,
         p.preferred_locale,
         case when c.channel = 'email' then u.email::text end,
         case when c.channel = 'sms' then cp.phone end
  from claimed c
  join public.profiles p on p.id = c.user_id
  join auth.users u on u.id = c.user_id
  left join private.contact_phones cp on cp.user_id = c.user_id and cp.verified_at is not null;
end;
$$;

-- p_outcome: sent | retry | failed | skipped | bounced
create function public.complete_notification_delivery(p_id uuid, p_outcome text, p_error text default null)
returns public.delivery_status
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_d     public.notification_deliveries%rowtype;
  v_state private.channel_state%rowtype;
begin
  if p_outcome is null or p_outcome not in ('sent', 'retry', 'failed', 'skipped', 'bounced')
     or (p_error is not null and p_error !~ '^[a-z_]{1,40}$') then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  select * into v_d from public.notification_deliveries d where d.id = p_id for update;
  if not found or v_d.status <> 'sending' then
    raise exception 'delivery_not_claimed' using errcode = '55000';
  end if;

  if p_outcome = 'sent' then
    update public.notification_deliveries
    set status = 'sent', sent_at = now(), last_error = null where id = p_id;
    update private.channel_state set consecutive_bounces = 0
    where user_id = v_d.user_id and channel = v_d.channel;
    return 'sent'::public.delivery_status;
  elsif p_outcome = 'retry' and v_d.attempts < 5 then
    update public.notification_deliveries
    set status = 'pending', last_error = coalesce(p_error, 'temporary_failure'),
        not_before = now() + make_interval(mins => (2 ^ v_d.attempts)::integer)
    where id = p_id;
    return 'pending'::public.delivery_status;
  elsif p_outcome = 'skipped' then
    update public.notification_deliveries
    set status = 'skipped', last_error = coalesce(p_error, 'skipped') where id = p_id;
    return 'skipped'::public.delivery_status;
  end if;

  update public.notification_deliveries
  set status = 'failed',
      last_error = case when p_outcome = 'bounced' then 'bounced' else coalesce(p_error, 'failed') end
  where id = p_id;

  if p_outcome = 'bounced' then
    insert into private.channel_state (user_id, channel, consecutive_bounces)
    values (v_d.user_id, v_d.channel, 1)
    on conflict (user_id, channel) do update
      set consecutive_bounces = private.channel_state.consecutive_bounces + 1
    returning * into v_state;
    -- D60: three in a row pause the channel; the person is told in the app.
    if v_state.consecutive_bounces >= 3 and v_state.paused_at is null then
      update private.channel_state set paused_at = now()
      where user_id = v_d.user_id and channel = v_d.channel;
      insert into public.notifications (user_id, type, payload)
      values (v_d.user_id, 'delivery.paused', jsonb_build_object('kind', v_d.channel::text));
      perform private.write_audit('notification.channel_paused', 'profiles', v_d.user_id, null, null,
                                  jsonb_build_object('channel', v_d.channel));
    end if;
  end if;
  return 'failed'::public.delivery_status;
end;
$$;

-- -----------------------------------------------------------------------------
-- D57: preferences and the verified phone number
-- -----------------------------------------------------------------------------
create function public.set_notification_preference(
  p_category public.notification_category, p_channel public.notification_channel, p_enabled boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null or p_category is null or p_channel is null or p_enabled is null then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  if p_category = 'security' and p_channel = 'email' and not p_enabled then
    raise exception 'security_email_required' using errcode = '42501';
  end if;
  if p_channel = 'sms' and p_enabled and not exists (
      select 1 from private.contact_phones c where c.user_id = v_uid and c.verified_at is not null) then
    raise exception 'phone_not_verified' using errcode = '55000';
  end if;
  insert into public.notification_preferences (user_id, category, channel, enabled)
  values (v_uid, p_category, p_channel, p_enabled)
  on conflict (user_id, category, channel) do update
    set enabled = excluded.enabled, updated_at = now();
end;
$$;

-- Server only, after the signed-in user asked: returns the code to send by SMS.
create function public.begin_phone_verification(p_user_id uuid, p_phone text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_code text;
begin
  if p_user_id is null or not exists (select 1 from public.profiles p where p.id = p_user_id) then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  if p_phone is null or p_phone !~ '^\+[1-9][0-9]{7,14}$' then
    raise exception 'invalid_phone' using errcode = '22023';
  end if;
  perform private.take_rate_limit('phone_verify_user', p_user_id::text, 3, interval '1 hour');
  perform private.take_rate_limit('phone_verify_number',
    encode(extensions.digest(p_phone, 'sha256'), 'hex'), 5, interval '24 hours');
  v_code := lpad(((('x' || encode(extensions.gen_random_bytes(4), 'hex'))::bit(32)::bigint) % 1000000)::text, 6, '0');
  insert into private.contact_phones (user_id, pending_phone, code_hash, code_expires_at, code_attempts)
  values (p_user_id, p_phone, extensions.crypt(v_code, extensions.gen_salt('bf', 6)),
          now() + interval '10 minutes', 0)
  on conflict (user_id) do update
    set pending_phone = excluded.pending_phone, code_hash = excluded.code_hash,
        code_expires_at = excluded.code_expires_at, code_attempts = 0, updated_at = now();
  perform private.write_audit('contact.phone_verification_started', 'profiles', p_user_id);
  return v_code;
end;
$$;

create function public.confirm_my_phone(p_code text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_c   private.contact_phones%rowtype;
begin
  if v_uid is null then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  select * into v_c from private.contact_phones c where c.user_id = v_uid for update;
  if not found or v_c.pending_phone is null or v_c.code_expires_at < now() or v_c.code_attempts >= 5 then
    raise exception 'no_pending_verification' using errcode = '55000';
  end if;
  if p_code is null or p_code !~ '^[0-9]{6}$' or extensions.crypt(p_code, v_c.code_hash) <> v_c.code_hash then
    update private.contact_phones set code_attempts = code_attempts + 1, updated_at = now()
    where user_id = v_uid;
    perform private.write_audit('contact.phone_code_rejected', 'profiles', v_uid);
    return false;
  end if;
  update private.contact_phones
  set phone = pending_phone, verified_at = now(), pending_phone = null, code_hash = null,
      code_expires_at = null, code_attempts = 0, updated_at = now()
  where user_id = v_uid;
  -- A newly verified number starts with a clean record.
  delete from private.channel_state where user_id = v_uid and channel = 'sms';
  perform private.write_audit('contact.phone_verified', 'profiles', v_uid);
  return true;
end;
$$;

create function public.remove_my_phone()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  delete from private.contact_phones where user_id = v_uid;
  update public.notification_preferences set enabled = false, updated_at = now()
  where user_id = v_uid and channel = 'sms' and enabled;
  perform private.write_audit('contact.phone_removed', 'profiles', v_uid);
end;
$$;

-- The caller's own contact state; the number is masked.
create function public.get_my_contact()
returns table (phone_masked text, phone_verified boolean, phone_pending boolean,
               email_paused boolean, sms_paused boolean)
language sql
stable
security definer
set search_path = ''
as $$
  select
    (select left(c.phone, 4) || ' … ' || right(c.phone, 3) from private.contact_phones c
     where c.user_id = auth.uid() and c.verified_at is not null),
    exists (select 1 from private.contact_phones c where c.user_id = auth.uid() and c.verified_at is not null),
    exists (select 1 from private.contact_phones c
            where c.user_id = auth.uid() and c.pending_phone is not null and c.code_expires_at > now()),
    exists (select 1 from private.channel_state s
            where s.user_id = auth.uid() and s.channel = 'email' and s.paused_at is not null),
    exists (select 1 from private.channel_state s
            where s.user_id = auth.uid() and s.channel = 'sms' and s.paused_at is not null)
  where auth.uid() is not null;
$$;

create function public.resume_my_channel(p_channel public.notification_channel)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null or p_channel is null then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  delete from private.channel_state where user_id = v_uid and channel = p_channel;
  perform private.write_audit('notification.channel_resumed', 'profiles', v_uid, null, null,
                              jsonb_build_object('channel', p_channel));
end;
$$;

-- D60: server only, after checking the signed link. Never security email.
create function public.unsubscribe_notification(
  p_user_id uuid, p_category public.notification_category, p_channel public.notification_channel)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_user_id is null or p_category is null or p_channel is null
     or not exists (select 1 from public.profiles p where p.id = p_user_id) then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  if p_category = 'security' then
    raise exception 'security_email_required' using errcode = '42501';
  end if;
  insert into public.notification_preferences (user_id, category, channel, enabled)
  values (p_user_id, p_category, p_channel, false)
  on conflict (user_id, category, channel) do update set enabled = false, updated_at = now();
  perform private.write_audit('notification.unsubscribed', 'profiles', p_user_id, null, null,
                              jsonb_build_object('category', p_category, 'channel', p_channel));
end;
$$;

-- Platform administrators: totals only.
create function public.get_delivery_counts(p_days integer default 7)
returns table (channel public.notification_channel, status public.delivery_status, total bigint)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not private.is_platform_admin() then
    raise exception 'not_platform_admin' using errcode = '42501';
  end if;
  if p_days is null or p_days not between 1 and 90 then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  return query
  select d.channel, d.status, count(*)
  from public.notification_deliveries d
  where d.created_at > now() - make_interval(days => p_days)
  group by d.channel, d.status
  order by d.channel, d.status;
end;
$$;

-- -----------------------------------------------------------------------------
-- D58: scheduling. The worker's address and secret live in Vault, stored by
-- the operator (service role); until then the job does nothing.
-- -----------------------------------------------------------------------------
create extension if not exists pg_net;

create function public.configure_delivery_worker(p_url text, p_secret text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_url is null or p_url !~ '^https?://[^ ]+$' or p_secret is null or char_length(p_secret) < 32 then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  delete from vault.secrets where name in ('delivery_worker_url', 'delivery_worker_secret');
  perform vault.create_secret(p_url, 'delivery_worker_url');
  perform vault.create_secret(p_secret, 'delivery_worker_secret');
  perform private.write_audit('notification.worker_configured', 'notification_deliveries', null);
end;
$$;

create function private.kick_delivery_worker()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_url    text;
  v_secret text;
begin
  if not exists (select 1 from public.notification_deliveries d
                 where (d.status = 'pending' and d.not_before <= now())
                    or (d.status = 'sending' and d.claimed_at < now() - interval '5 minutes')) then
    return;
  end if;
  select s.decrypted_secret into v_url from vault.decrypted_secrets s where s.name = 'delivery_worker_url';
  select s.decrypted_secret into v_secret from vault.decrypted_secrets s where s.name = 'delivery_worker_secret';
  if v_url is null or v_secret is null then
    return;
  end if;
  perform net.http_post(
    url := v_url,
    headers := jsonb_build_object('Authorization', 'Bearer ' || v_secret, 'Content-Type', 'application/json'),
    body := '{}'::jsonb,
    timeout_milliseconds := 10000);
end;
$$;

-- D60: the delivery log is kept 90 days (the audit log keeps the outcomes).
create function private.prune_notification_deliveries()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  delete from public.notification_deliveries d
  where d.created_at < now() - interval '90 days' and d.status in ('sent', 'failed', 'skipped');
  get diagnostics v_count = row_count;
  if v_count > 0 then
    perform private.write_audit('notification.deliveries_pruned', 'notification_deliveries', null,
                                null, null, jsonb_build_object('count', v_count));
  end if;
end;
$$;

select cron.schedule('healthassist-deliveries', '* * * * *', 'select private.kick_delivery_worker()');
select cron.schedule('healthassist-deliveries-prune', '17 3 * * *', 'select private.prune_notification_deliveries()');

-- -----------------------------------------------------------------------------
-- Grants
-- -----------------------------------------------------------------------------
revoke execute on function public.claim_notification_deliveries(integer) from public, anon, authenticated;
revoke execute on function public.complete_notification_delivery(uuid, text, text) from public, anon, authenticated;
revoke execute on function public.set_notification_preference(public.notification_category, public.notification_channel, boolean) from public, anon;
revoke execute on function public.begin_phone_verification(uuid, text) from public, anon, authenticated;
revoke execute on function public.confirm_my_phone(text) from public, anon;
revoke execute on function public.remove_my_phone() from public, anon;
revoke execute on function public.get_my_contact() from public, anon;
revoke execute on function public.resume_my_channel(public.notification_channel) from public, anon;
revoke execute on function public.unsubscribe_notification(uuid, public.notification_category, public.notification_channel) from public, anon, authenticated;
revoke execute on function public.get_delivery_counts(integer) from public, anon;
revoke execute on function public.configure_delivery_worker(text, text) from public, anon, authenticated;

grant execute on function public.claim_notification_deliveries(integer) to service_role;
grant execute on function public.complete_notification_delivery(uuid, text, text) to service_role;
grant execute on function public.set_notification_preference(public.notification_category, public.notification_channel, boolean) to authenticated;
grant execute on function public.begin_phone_verification(uuid, text) to service_role;
grant execute on function public.confirm_my_phone(text) to authenticated;
grant execute on function public.remove_my_phone() to authenticated;
grant execute on function public.get_my_contact() to authenticated;
grant execute on function public.resume_my_channel(public.notification_channel) to authenticated;
grant execute on function public.unsubscribe_notification(uuid, public.notification_category, public.notification_channel) to service_role;
grant execute on function public.get_delivery_counts(integer) to authenticated;
grant execute on function public.configure_delivery_worker(text, text) to service_role;

revoke execute on all functions in schema private from public, anon;
grant execute on all functions in schema private to authenticated, service_role;
revoke execute on function private.security_posture_problems() from authenticated;
