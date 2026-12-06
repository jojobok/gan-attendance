-- שלב 2ב: פונקציות נוספות לאפליקציה המחוברת. להריץ אחרי schema.sql.
-- אפשר להריץ שוב בבטחה (create or replace / if not exists).

alter table public.profiles add column if not exists login_phone text unique;

-- הגדרה ראשונית: המשתמשת הראשונה שנכנסת כשעדיין אין מנהלת – הופכת למנהלת.
-- עובד רק כל עוד אין אף מנהלת במערכת. משתמשות נוצרות רק ידנית (הרשמה עצמית כבויה).
create or replace function public.claim_first_admin(p_name text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  perform pg_advisory_xact_lock(4242);
  if exists (select 1 from profiles where is_admin) then raise exception 'כבר יש מנהלת במערכת'; end if;
  insert into profiles(id, full_name, job_title, is_admin, login_phone)
  values (auth.uid(), coalesce(nullif(trim(p_name), ''), 'מנהלת'), 'מנהלת', true,
          split_part((select email from auth.users where id = auth.uid()), '@', 1))
  on conflict (id) do update set is_admin = true, full_name = excluded.full_name;
  insert into gan_settings(id, address, lat, lng) values (1, 'יש להגדיר כתובת', 31.778, 35.235)
  on conflict (id) do nothing;
  insert into audit_log(actor_id, emp_id, action, reason) values (auth.uid(), auth.uid(), 'הגדרה ראשונית: מנהלת המערכת', 'הקמת המערכת');
end $$;
grant execute on function public.claim_first_admin to authenticated;

create or replace function public.whoami()
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('has_profile', exists(select 1 from profiles where id = auth.uid() and active),
                            'any_admin', exists(select 1 from profiles where is_admin))
$$;
grant execute on function public.whoami to authenticated;

-- הסבר מהעובדת על דיווח שהמיקום שלו לא אומת (רק לדיווח שלה, רק ממתין)
create or replace function public.set_my_note(p_id uuid, p_note text)
returns void language sql security definer set search_path = public as $$
  update shifts set emp_note = left(p_note, 300) where id = p_id and emp_id = auth.uid() and status = 'pending'
$$;
grant execute on function public.set_my_note to authenticated;

create or replace function public.admin_delete_shift(p_id uuid, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
declare s shifts;
begin
  if not is_admin() then raise exception 'forbidden'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'חובה לציין סיבה'; end if;
  delete from shifts where id = p_id returning * into s;
  insert into audit_log(actor_id, emp_id, action, details, reason)
  values (auth.uid(), s.emp_id, 'מחיקת דיווח', jsonb_build_object('before', to_jsonb(s)), p_reason);
end $$;

create or replace function public.admin_save_settings(p_address text, p_lat float8, p_lng float8, p_radius int, p_grace int)
returns void language plpgsql security definer set search_path = public as $$
declare old gan_settings;
begin
  if not is_admin() then raise exception 'forbidden'; end if;
  select * into old from gan_settings where id = 1;
  insert into gan_settings(id, address, lat, lng, radius_m, grace_min, updated_at)
  values (1, p_address, p_lat, p_lng, p_radius, p_grace, now())
  on conflict (id) do update set address = excluded.address, lat = excluded.lat, lng = excluded.lng,
     radius_m = excluded.radius_m, grace_min = excluded.grace_min, updated_at = now();
  insert into audit_log(actor_id, action, details, reason)
  values (auth.uid(), 'עדכון הגדרות הגן', jsonb_build_object('before', to_jsonb(old)), 'עדכון מנהלת');
end $$;

create or replace function public.admin_set_start(p_emp uuid, p_start time)
returns void language plpgsql security definer set search_path = public as $$
declare o time;
begin
  if not is_admin() then raise exception 'forbidden'; end if;
  select planned_start into o from profiles where id = p_emp;
  update profiles set planned_start = p_start where id = p_emp;
  insert into audit_log(actor_id, emp_id, action, details, reason)
  values (auth.uid(), p_emp, 'שינוי שעת התחלה', jsonb_build_object('before', o, 'after', p_start), 'עדכון מנהלת');
end $$;

grant execute on function public.admin_delete_shift, public.admin_save_settings, public.admin_set_start to authenticated;

-- תיעוד אוטומטי של חופשות והיעדרויות
create or replace function public.absences_audit() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    insert into audit_log(actor_id, emp_id, action, details, reason)
    values (auth.uid(), new.emp_id, 'הוספת ' || new.kind, to_jsonb(new), coalesce(nullif(trim(new.note), ''), 'עדכון היעדרות'));
    return new;
  else
    insert into audit_log(actor_id, emp_id, action, details, reason)
    values (auth.uid(), old.emp_id, 'הסרת ' || old.kind, to_jsonb(old), 'הסרה על ידי מנהלת');
    return old;
  end if;
end $$;
drop trigger if exists absences_audit on public.absences;
create trigger absences_audit after insert or delete on public.absences for each row execute function public.absences_audit();

-- עובדות לא מעדכנות פרופילים בעצמן (רק דרך פונקציות מנהלת / Edge Function)
revoke insert, update on public.profiles from authenticated;

-- הגנה נוספת: TRUNCATE עוקף RLS, לכן חוסמים אותו לגמרי ללקוחות
revoke truncate, trigger, references on all tables in schema public from anon, authenticated;

-- שירות ניהול העובדות (Edge Function) פועל כ-service_role וצריך הרשאות מפורשות
grant all on all tables in schema public to service_role; grant usage, select on all sequences in schema public to service_role; grant execute on all functions in schema public to service_role;
