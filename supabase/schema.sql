-- שעון נוכחות | גן ילדי ישראל — סכמת Supabase (שלב 2, טרם הופעלה)
-- עקרונות:
--   * שעת הדיווח נקבעת רק בשרת: now(), מוצגת באזור זמן Asia/Jerusalem.
--   * הרשאות נאכפות ב-RLS: עובדת רואה רק את עצמה, מנהלת רואה הכל.
--   * עובדת לא כותבת ישירות לטבלת המשמרות — רק דרך הפונקציות clock_in / clock_out.
--   * מיקום: נשלח לשרת רק בלחיצה, מחושב מרחק, ונשמר רק "אומת / לא אומת". קואורדינטות לא נשמרות.
--   * כל שינוי ידני נרשם ב-audit_log (שם המאשרת, מועד, סיבה). אין עדכון/מחיקה ביומן.

create extension if not exists pgcrypto;

-- ---------- טבלאות ----------
create table public.profiles (
  id          uuid primary key references auth.users(id) on delete cascade,
  full_name   text not null,
  job_title   text not null default 'סייעת',
  is_admin    boolean not null default false,
  planned_start time,
  active      boolean not null default true,
  created_at  timestamptz not null default now()
);

create table public.gan_settings (
  id          int primary key default 1 check (id = 1),
  address     text not null,
  lat         double precision not null,
  lng         double precision not null,
  radius_m    int not null default 150 check (radius_m between 30 and 1000),
  grace_min   int not null default 10 check (grace_min between 0 and 60),
  updated_at  timestamptz not null default now()
);

create type public.loc_result as enum ('ok', 'fail', 'denied', 'manual');
create type public.shift_status as enum ('ok', 'pending', 'rejected');

create table public.shifts (
  id          uuid primary key default gen_random_uuid(),
  emp_id      uuid not null references public.profiles(id),
  work_date   date not null,                       -- תאריך לפי שעון ישראל
  clock_in    timestamptz not null,
  clock_out   timestamptz,
  in_loc      public.loc_result not null,
  out_loc     public.loc_result,
  status      public.shift_status not null default 'ok',
  emp_note    text check (char_length(emp_note) <= 300),
  edited      boolean not null default false,
  created_at  timestamptz not null default now(),
  check (clock_out is null or clock_out > clock_in)
);
-- לא יותר ממשמרת פתוחה אחת לעובדת (מונע כניסה כפולה גם במקרה של לחיצה כפולה מקבילה)
create unique index one_open_shift on public.shifts(emp_id) where clock_out is null and status <> 'rejected';
create index shifts_emp_date on public.shifts(emp_id, work_date);

create table public.correction_requests (
  id          uuid primary key default gen_random_uuid(),
  emp_id      uuid not null references public.profiles(id),
  work_date   date not null,
  kind        text not null check (kind in ('in','out','both')),
  req_in      time,
  req_out     time,
  reason      text not null check (char_length(reason) between 2 and 500),
  status      text not null default 'pending' check (status in ('pending','approved','rejected')),
  decided_by  uuid references public.profiles(id),
  decided_at  timestamptz,
  decision_reason text,
  created_at  timestamptz not null default now()
);

create table public.absences (
  id          uuid primary key default gen_random_uuid(),
  emp_id      uuid not null references public.profiles(id),
  from_date   date not null,
  to_date     date not null check (to_date >= from_date),
  kind        text not null check (kind in ('חופשה','מחלה','מילואים','היעדרות אחרת')),
  note        text,
  created_by  uuid not null references public.profiles(id),
  created_at  timestamptz not null default now()
);

create table public.audit_log (
  id          bigint generated always as identity primary key,
  at          timestamptz not null default now(),
  actor_id    uuid not null references public.profiles(id),
  emp_id      uuid references public.profiles(id),
  action      text not null,
  details     jsonb not null default '{}',
  reason      text not null check (char_length(reason) >= 2)
);

-- ---------- עזר ----------
create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select is_admin from profiles where id = auth.uid() and active), false)
$$;

create or replace function public.il_today() returns date
language sql stable as $$ select (now() at time zone 'Asia/Jerusalem')::date $$;

-- מרחק במטרים (haversine) — מחושב בשרת, התוצאה לא נשמרת
create or replace function public.dist_m(lat1 float8, lng1 float8, lat2 float8, lng2 float8) returns float8
language sql immutable as $$
  select 2 * 6371000 * asin(sqrt(
    power(sin(radians(lat2 - lat1) / 2), 2) +
    cos(radians(lat1)) * cos(radians(lat2)) * power(sin(radians(lng2 - lng1) / 2), 2)))
$$;

create or replace function public.check_loc(p_lat float8, p_lng float8, p_acc float8) returns public.loc_result
language plpgsql stable security definer set search_path = public as $$
declare g gan_settings;
begin
  if p_lat is null or p_lng is null then return 'denied'; end if;
  select * into g from gan_settings where id = 1;
  if dist_m(p_lat, p_lng, g.lat, g.lng) <= g.radius_m + least(coalesce(p_acc, 0), 100) then return 'ok'; end if;
  return 'fail';
end $$;

-- ---------- דיווח (העובדת קוראת רק לאלה) ----------
create or replace function public.clock_in(p_lat float8 default null, p_lng float8 default null, p_acc float8 default null, p_note text default null)
returns public.shifts language plpgsql security definer set search_path = public as $$
declare r loc_result; s shifts;
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  if exists (select 1 from shifts where emp_id = auth.uid() and clock_out is null and status <> 'rejected' and work_date = il_today()) then
    raise exception 'כבר יש משמרת פתוחה' using errcode = 'P0001';
  end if;
  r := check_loc(p_lat, p_lng, p_acc);
  insert into shifts(emp_id, work_date, clock_in, in_loc, status, emp_note)
  values (auth.uid(), il_today(), now(), r, case when r = 'ok' then 'ok' else 'pending' end::shift_status, left(p_note, 300))
  returning * into s;
  return s;
end $$;

create or replace function public.clock_out(p_lat float8 default null, p_lng float8 default null, p_acc float8 default null, p_note text default null)
returns public.shifts language plpgsql security definer set search_path = public as $$
declare r loc_result; s shifts;
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  r := check_loc(p_lat, p_lng, p_acc);
  update shifts set clock_out = now(), out_loc = r,
         status = case when r = 'ok' then status else 'pending' end,
         emp_note = coalesce(left(p_note, 300), emp_note)
   where emp_id = auth.uid() and clock_out is null and status <> 'rejected' and work_date = il_today()
  returning * into s;
  if s.id is null then raise exception 'אין משמרת פתוחה' using errcode = 'P0001'; end if;
  return s;
end $$;

-- ---------- פעולות מנהלת (חייבות סיבה, נרשמות ביומן) ----------
create or replace function public.admin_set_shift(p_id uuid, p_emp uuid, p_date date, p_in time, p_out time, p_reason text)
returns public.shifts language plpgsql security definer set search_path = public as $$
declare old shifts; s shifts; v_in timestamptz; v_out timestamptz;
begin
  if not is_admin() then raise exception 'forbidden'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'חובה לציין סיבה'; end if;
  v_in := (p_date + p_in) at time zone 'Asia/Jerusalem';
  v_out := case when p_out is null then null else (p_date + p_out) at time zone 'Asia/Jerusalem' end;
  if p_id is null then
    insert into shifts(emp_id, work_date, clock_in, clock_out, in_loc, out_loc, edited)
    values (p_emp, p_date, v_in, v_out, 'manual', case when v_out is null then null else 'manual' end::loc_result, true) returning * into s;
  else
    select * into old from shifts where id = p_id for update;
    update shifts set work_date = p_date, clock_in = v_in, clock_out = v_out, status = 'ok', edited = true,
                      out_loc = case when v_out is null then null else coalesce(out_loc, 'manual') end
     where id = p_id returning * into s;
  end if;
  insert into audit_log(actor_id, emp_id, action, details, reason)
  values (auth.uid(), s.emp_id, case when p_id is null then 'הוספת דיווח ידנית' else 'עריכת דיווח' end,
          jsonb_build_object('before', to_jsonb(old), 'after', to_jsonb(s)), p_reason);
  return s;
end $$;

create or replace function public.admin_decide_shift(p_id uuid, p_approve boolean, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
declare s shifts;
begin
  if not is_admin() then raise exception 'forbidden'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'חובה לציין סיבה'; end if;
  update shifts set status = case when p_approve then 'ok' else 'rejected' end::shift_status
   where id = p_id and status = 'pending' returning * into s;
  insert into audit_log(actor_id, emp_id, action, details, reason)
  values (auth.uid(), s.emp_id, case when p_approve then 'אישור דיווח ללא אימות מיקום' else 'דחיית דיווח ללא אימות מיקום' end,
          jsonb_build_object('shift', p_id), p_reason);
end $$;

create or replace function public.admin_decide_correction(p_id uuid, p_approve boolean, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
declare c correction_requests; s shifts;
begin
  if not is_admin() then raise exception 'forbidden'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'חובה לציין סיבה'; end if;
  update correction_requests set status = case when p_approve then 'approved' else 'rejected' end,
         decided_by = auth.uid(), decided_at = now(), decision_reason = p_reason
   where id = p_id and status = 'pending' returning * into c;
  if c.id is null then raise exception 'הבקשה לא נמצאה או כבר טופלה'; end if;
  if p_approve then
    select * into s from shifts where emp_id = c.emp_id and work_date = c.work_date order by clock_in limit 1;
    perform admin_set_shift(s.id, c.emp_id, c.work_date,
      coalesce(c.req_in, (s.clock_in at time zone 'Asia/Jerusalem')::time, c.req_out),
      coalesce(c.req_out, (s.clock_out at time zone 'Asia/Jerusalem')::time),
      'אישור בקשת תיקון: ' || p_reason);
  else
    insert into audit_log(actor_id, emp_id, action, details, reason)
    values (auth.uid(), c.emp_id, 'דחיית בקשת תיקון', to_jsonb(c), p_reason);
  end if;
end $$;

-- ---------- RLS ----------
alter table public.profiles            enable row level security;
alter table public.gan_settings        enable row level security;
alter table public.shifts              enable row level security;
alter table public.correction_requests enable row level security;
alter table public.absences            enable row level security;
alter table public.audit_log           enable row level security;

create policy p_self_or_admin on public.profiles for select using (id = auth.uid() or is_admin());
create policy p_admin_write   on public.profiles for all using (is_admin()) with check (is_admin());

create policy g_read  on public.gan_settings for select using (auth.uid() is not null);
create policy g_admin on public.gan_settings for update using (is_admin()) with check (is_admin());

-- משמרות: קריאה בלבד ישירות. כתיבה רק דרך פונקציות security definer.
create policy s_read on public.shifts for select using (emp_id = auth.uid() or is_admin());

create policy c_read   on public.correction_requests for select using (emp_id = auth.uid() or is_admin());
create policy c_insert on public.correction_requests for insert
  with check (emp_id = auth.uid() and status = 'pending' and decided_by is null and work_date <= il_today());

create policy a_read  on public.absences for select using (emp_id = auth.uid() or is_admin());
create policy a_admin on public.absences for all using (is_admin()) with check (is_admin() and created_by = auth.uid());

create policy l_read on public.audit_log for select using (is_admin());
-- הרשאות טבלה מפורשות (הפרויקט נוצר בלי הענקת גישה אוטומטית לטבלאות חדשות).
-- RLS עדיין מגביל אילו שורות כל משתמשת רואה. anon (לא מחוברת) לא מקבלת גישה בכלל.
revoke all on all tables in schema public from anon;
grant select on public.profiles, public.gan_settings, public.shifts, public.correction_requests, public.absences, public.audit_log to authenticated;
grant insert, update on public.profiles to authenticated;
grant update on public.gan_settings to authenticated;
grant insert on public.correction_requests to authenticated;
grant insert, update, delete on public.absences to authenticated;
-- אין policy לעדכון/מחיקה ביומן; בנוסף חוסמים גם ברמת ההרשאות:
revoke update, delete on public.audit_log from anon, authenticated;
revoke insert, update, delete on public.shifts from anon, authenticated;

grant execute on function public.clock_in, public.clock_out to authenticated;
grant execute on function public.admin_set_shift, public.admin_decide_shift, public.admin_decide_correction to authenticated;
revoke execute on function public.check_loc from public, anon, authenticated;

-- ---------- שמירת מידע ----------
-- מוצע (לאישור יועץ משפטי): מחיקת רשומות בנות יותר מ-7 שנים, הרצה חודשית (pg_cron).
-- delete from public.shifts where work_date < (il_today() - interval '7 years');
