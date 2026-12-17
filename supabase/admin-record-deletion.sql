
-- Admin-only transactional deletion routines for ScreenCare records.
-- Storage attachments are preserved: records with attachments must be handled first.
create or replace function public.admin_delete_patient_record(p_patient_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_registration_count integer := 0;
  v_screening_count integer := 0;
begin
  if auth.uid() is null or not public.has_app_role(array['owner','admin']::text[]) then
    raise exception 'ไม่มีสิทธิ์ลบข้อมูลผู้รับบริการ';
  end if;
  if not exists (select 1 from public.patients where id = p_patient_id) then
    raise exception 'ไม่พบข้อมูลผู้รับบริการ';
  end if;
  if exists (
    select 1 from public.attachments a
    left join public.registrations r on r.id = a.registration_id
    where a.patient_id = p_patient_id or r.patient_id = p_patient_id
  ) then
    raise exception 'ไม่สามารถลบได้ เนื่องจากมีไฟล์แนบที่ต้องจัดการก่อน';
  end if;
  select count(*) into v_registration_count from public.registrations where patient_id = p_patient_id;
  select count(*) into v_screening_count
  from public.screenings s join public.registrations r on r.id = s.registration_id
  where r.patient_id = p_patient_id;
  delete from public.screenings s using public.registrations r
  where s.registration_id = r.id and r.patient_id = p_patient_id;
  delete from public.registrations where patient_id = p_patient_id;
  delete from public.patients where id = p_patient_id;
  return jsonb_build_object('deleted_patient', true,'deleted_registrations', v_registration_count,'deleted_screenings', v_screening_count);
end;
$$;

create or replace function public.admin_delete_outreach_event(p_event_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_registration_count integer := 0;
  v_screening_count integer := 0;
begin
  if auth.uid() is null or not public.has_app_role(array['owner','admin']::text[]) then
    raise exception 'ไม่มีสิทธิ์ลบรอบออกหน่วย';
  end if;
  if not exists (select 1 from public.outreach_events where id = p_event_id) then
    raise exception 'ไม่พบรอบออกหน่วย';
  end if;
  if exists (
    select 1 from public.attachments a
    left join public.registrations r on r.id = a.registration_id
    where a.event_id = p_event_id or r.event_id = p_event_id
  ) then
    raise exception 'ไม่สามารถลบได้ เนื่องจากรอบนี้มีไฟล์แนบที่ต้องจัดการก่อน';
  end if;
  select count(*) into v_registration_count from public.registrations where event_id = p_event_id;
  select count(*) into v_screening_count
  from public.screenings s join public.registrations r on r.id = s.registration_id
  where r.event_id = p_event_id;
  delete from public.screenings s using public.registrations r
  where s.registration_id = r.id and r.event_id = p_event_id;
  delete from public.registrations where event_id = p_event_id;
  delete from public.outreach_events where id = p_event_id;
  return jsonb_build_object('deleted_event', true,'deleted_registrations', v_registration_count,'deleted_screenings', v_screening_count);
end;
$$;

revoke all on function public.admin_delete_patient_record(uuid) from public, anon;
revoke all on function public.admin_delete_outreach_event(uuid) from public, anon;
grant execute on function public.admin_delete_patient_record(uuid) to authenticated;
grant execute on function public.admin_delete_outreach_event(uuid) to authenticated;
