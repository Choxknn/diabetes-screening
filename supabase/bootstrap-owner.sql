-- Run this once in Supabase SQL Editor AFTER creating your first staff account
-- in Authentication > Users. Replace the placeholder with the account email you control.
-- This activates that account and grants owner permissions.
--
-- IMPORTANT: Do not run this for an email address you do not control.

update public.profiles
set role = 'owner',
    is_active = true,
    display_name = coalesce(display_name, 'ผู้ดูแลระบบ'),
    updated_at = now()
where id = (
  select id
  from auth.users
  where lower(email) = lower('REPLACE_WITH_YOUR_ADMIN_EMAIL')
  limit 1
);

-- Confirm exactly one account was provisioned:
select
  u.email,
  p.role,
  p.is_active
from public.profiles p
join auth.users u on u.id = p.id
where lower(u.email) = lower('REPLACE_WITH_YOUR_ADMIN_EMAIL');

-- Add subsequent staff from Authentication > Users, then use an owner-only
-- admin screen (to be added) or update their profile role here.
-- Supported roles: owner, admin, registrar, screener, viewer.
-- New accounts are inactive by default and cannot see patient records.
