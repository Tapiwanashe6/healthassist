-- =============================================================================
-- Phase 2 · Migration 2: staff invitations and hospital lifecycle. D19.
--
-- Memberships are no longer inserted directly. An admin creates an invitation
-- (checked and audited here); the server only uses the secret key to send the
-- email. The membership is created when the invitee accepts while signed in
-- with the same, confirmed email address.
-- =============================================================================

create type public.invitation_status as enum ('pending', 'accepted', 'revoked');

create table public.staff_invitations (
  id            uuid primary key default gen_random_uuid(),
  hospital_id   uuid not null references public.hospitals (id) on delete restrict,
  email         text not null check (email = lower(email) and email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  full_name     text not null check (char_length(full_name) between 2 and 200),
  role          public.membership_role not null,
  department_id uuid references public.departments (id),
  status        public.invitation_status not null default 'pending',
  invited_by    uuid not null references public.profiles (id),
  created_at    timestamptz not null default now(),
  expires_at    timestamptz not null default now() + interval '7 days',
  accepted_at   timestamptz,
  accepted_by   uuid references public.profiles (id),
  revoked_at    timestamptz,
  revoked_by    uuid references public.profiles (id),
  constraint staff_invitations_accept_consistent check ((status = 'accepted') = (accepted_at is not null)),
  constraint staff_invitations_revoke_consistent check ((status = 'revoked') = (revoked_at is not null))
);

create unique index staff_invitations_one_pending_idx
  on public.staff_invitations (hospital_id, email, role) where status = 'pending';
create index staff_invitations_email_idx on public.staff_invitations (email) where status = 'pending';
create index staff_invitations_hospital_idx on public.staff_invitations (hospital_id, created_at desc);
create index staff_invitations_department_idx on public.staff_invitations (department_id);

create trigger staff_invitations_guard
  before delete on public.staff_invitations
  for each row execute function private.forbid_modification();

alter table public.staff_invitations enable row level security;
grant select on public.staff_invitations to authenticated;

create policy staff_invitations_read_admins on public.staff_invitations
  for select to authenticated
  using ((select private.is_hospital_admin(hospital_id)) or (select private.is_platform_admin()));

-- Memberships are created only by accept_staff_invitation().
drop policy memberships_insert_admins on public.hospital_memberships;
revoke insert on public.hospital_memberships from authenticated;

-- The caller's confirmed email address, from the auth record (not the JWT).
create function private.current_confirmed_email()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select lower(u.email) from auth.users u
  where u.id = (select auth.uid()) and u.email_confirmed_at is not null;
$$;

-- -----------------------------------------------------------------------------
-- create_staff_invitation
-- -----------------------------------------------------------------------------
create function public.create_staff_invitation(
  p_hospital_id   uuid,
  p_email         text,
  p_full_name     text,
  p_role          public.membership_role,
  p_department_id uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid      uuid := (select auth.uid());
  v_email    text := lower(trim(p_email));
  v_hospital public.hospitals%rowtype;
  v_existing uuid;
  v_id       uuid;
begin
  select * into v_hospital from public.hospitals where id = p_hospital_id;
  if not found then
    raise exception 'hospital_not_found' using errcode = '42501';
  end if;

  -- Hospital admins invite to their own hospital; platform admins may invite
  -- the first administrator of any hospital.
  if not (private.is_hospital_admin(p_hospital_id)
          or (private.is_platform_admin() and p_role = 'admin')) then
    raise exception 'not_allowed_to_invite' using errcode = '42501';
  end if;

  if v_hospital.status = 'suspended' or (p_role = 'doctor' and v_hospital.status <> 'active') then
    raise exception 'hospital_not_active' using errcode = '22023';
  end if;

  if p_department_id is not null and not exists (
    select 1 from public.departments d where d.id = p_department_id and d.hospital_id = p_hospital_id and d.active
  ) then
    raise exception 'invalid_department' using errcode = '22023';
  end if;

  select u.id into v_existing from auth.users u where lower(u.email) = v_email;
  if v_existing is not null and exists (
    select 1 from public.hospital_memberships m
    where m.user_id = v_existing and m.hospital_id = p_hospital_id and m.role = p_role and m.status = 'active'
  ) then
    raise exception 'already_a_member' using errcode = '22023';
  end if;

  -- Re-inviting replaces any earlier pending invitation for the same person.
  update public.staff_invitations
     set status = 'revoked', revoked_at = now(), revoked_by = v_uid
   where hospital_id = p_hospital_id and email = v_email and role = p_role and status = 'pending';

  insert into public.staff_invitations (hospital_id, email, full_name, role, department_id, invited_by)
  values (p_hospital_id, v_email, left(trim(p_full_name), 200), p_role, p_department_id, v_uid)
  returning id into v_id;

  perform private.write_audit(
    'invitation.created', 'staff_invitations', v_id, p_hospital_id, null,
    jsonb_build_object('role', p_role, 'existing_account', v_existing is not null)
  );

  if v_existing is not null then
    insert into public.notifications (user_id, type, payload)
    values (v_existing, 'invitation.received',
            jsonb_build_object('invitation_id', v_id, 'hospital_name', v_hospital.name, 'role', p_role));
  end if;

  return v_id;
end;
$$;

create function public.revoke_staff_invitation(p_invitation_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_inv public.staff_invitations%rowtype;
begin
  select * into v_inv from public.staff_invitations where id = p_invitation_id for update;
  if not found or not (private.is_hospital_admin(v_inv.hospital_id) or private.is_platform_admin()) then
    raise exception 'invitation_not_found' using errcode = '42501';
  end if;
  if v_inv.status <> 'pending' then
    raise exception 'invitation_not_pending' using errcode = '22023';
  end if;

  update public.staff_invitations
     set status = 'revoked', revoked_at = now(), revoked_by = (select auth.uid())
   where id = p_invitation_id;

  perform private.write_audit('invitation.revoked', 'staff_invitations', p_invitation_id, v_inv.hospital_id);
end;
$$;

-- -----------------------------------------------------------------------------
-- Invitations addressed to the signed-in user's confirmed email.
-- -----------------------------------------------------------------------------
create function public.get_my_invitations()
returns table (
  id              uuid,
  hospital_id     uuid,
  hospital_name   text,
  role            public.membership_role,
  department_name text,
  expires_at      timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
  select i.id, h.id, h.name, i.role, d.name, i.expires_at
  from public.staff_invitations i
  join public.hospitals h on h.id = i.hospital_id and h.status <> 'suspended'
  left join public.departments d on d.id = i.department_id
  where i.status = 'pending'
    and i.expires_at > now()
    and i.email = private.current_confirmed_email()
  order by i.created_at;
$$;

create function public.accept_staff_invitation(p_invitation_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid   uuid := (select auth.uid());
  v_email text := private.current_confirmed_email();
  v_inv   public.staff_invitations%rowtype;
begin
  select * into v_inv from public.staff_invitations where id = p_invitation_id for update;

  -- One generic error for "not yours", "expired" and "already used", so the
  -- function cannot be used to probe invitations.
  if not found or v_email is null or v_inv.email <> v_email
     or v_inv.status <> 'pending' or v_inv.expires_at <= now() then
    raise exception 'invitation_not_available' using errcode = '42501';
  end if;

  insert into public.hospital_memberships (user_id, hospital_id, department_id, role, status, invited_by)
  values (v_uid, v_inv.hospital_id, v_inv.department_id, v_inv.role, 'active', v_inv.invited_by)
  on conflict (user_id, hospital_id, role)
  do update set status = 'active', department_id = excluded.department_id;

  update public.staff_invitations
     set status = 'accepted', accepted_at = now(), accepted_by = v_uid
   where id = p_invitation_id;

  -- Take the name the hospital used if the account has none yet.
  update public.profiles set full_name = v_inv.full_name where id = v_uid and full_name = '';

  perform private.write_audit(
    'invitation.accepted', 'staff_invitations', p_invitation_id, v_inv.hospital_id, null,
    jsonb_build_object('role', v_inv.role)
  );

  insert into public.notifications (user_id, type, payload)
  values (v_inv.invited_by, 'invitation.accepted',
          jsonb_build_object('invitation_id', p_invitation_id, 'role', v_inv.role));
end;
$$;

-- -----------------------------------------------------------------------------
-- Hospital lifecycle (platform administrators only)
-- -----------------------------------------------------------------------------
create function public.set_hospital_status(p_hospital_id uuid, p_status public.hospital_status, p_reason text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_old public.hospital_status;
begin
  if not private.is_platform_admin() then
    raise exception 'not_platform_admin' using errcode = '42501';
  end if;

  select status into v_old from public.hospitals where id = p_hospital_id for update;
  if not found then
    raise exception 'hospital_not_found' using errcode = '42501';
  end if;
  if p_status = 'suspended' and char_length(coalesce(trim(p_reason), '')) < 10 then
    raise exception 'suspension_reason_required' using errcode = '22023';
  end if;

  update public.hospitals
     set status = p_status,
         verified_at = case when p_status = 'active' then coalesce(verified_at, now()) else verified_at end,
         verified_by = case when p_status = 'active' then coalesce(verified_by, (select auth.uid())) else verified_by end
   where id = p_hospital_id;

  perform private.write_audit(
    'hospital.status_changed', 'hospitals', p_hospital_id, p_hospital_id, null,
    jsonb_build_object('from', v_old, 'to', p_status, 'reason', p_reason)
  );
end;
$$;

-- -----------------------------------------------------------------------------
-- Function privileges
-- -----------------------------------------------------------------------------
revoke execute on all functions in schema private from public, anon;
grant execute on all functions in schema private to authenticated, service_role;

revoke execute on function public.create_staff_invitation(uuid, text, text, public.membership_role, uuid) from public, anon;
revoke execute on function public.revoke_staff_invitation(uuid) from public, anon;
revoke execute on function public.get_my_invitations() from public, anon;
revoke execute on function public.accept_staff_invitation(uuid) from public, anon;
revoke execute on function public.set_hospital_status(uuid, public.hospital_status, text) from public, anon;

grant execute on function public.create_staff_invitation(uuid, text, text, public.membership_role, uuid) to authenticated;
grant execute on function public.revoke_staff_invitation(uuid) to authenticated;
grant execute on function public.get_my_invitations() to authenticated;
grant execute on function public.accept_staff_invitation(uuid) to authenticated;
grant execute on function public.set_hospital_status(uuid, public.hospital_status, text) to authenticated;
