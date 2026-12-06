// Edge Function "staff": ניהול עובדות על ידי המנהלת בלבד.
// יצירת עובדת עם קוד אישי, איפוס קוד, השבתה. המפתח הסודי זמין רק כאן, בשרת.
import { createClient } from "npm:@supabase/supabase-js@2";

const DOMAIN = "gan.local"; // שם המשתמש הפנימי: <טלפון>@gan.local (לא נשלח אליו מייל)
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (b: unknown, s = 200) =>
  new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });
const code6 = () => String(crypto.getRandomValues(new Uint32Array(1))[0] % 1000000).padStart(6, "0");
const phoneOk = (p: string) => /^05\d{8}$/.test(p);

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const url = Deno.env.get("SUPABASE_URL")!;
    const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const admin = createClient(url, service, { auth: { persistSession: false } });

    const token = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
    const { data: u, error: ue } = await admin.auth.getUser(token);
    if (ue || !u?.user) return json({ error: "לא מחוברת" }, 401);
    const { data: me } = await admin.from("profiles").select("id,full_name,is_admin,active").eq("id", u.user.id).single();
    if (!me?.is_admin || !me.active) return json({ error: "אין הרשאה" }, 403);

    const body = await req.json();
    const audit = (emp_id: string | null, action: string, reason: string, details: unknown = {}) =>
      admin.from("audit_log").insert({ actor_id: me.id, emp_id, action, reason, details });

    if (body.action === "create") {
      const name = String(body.name || "").trim(), phone = String(body.phone || "").replace(/\D/g, "");
      const role = String(body.role || "סייעת").trim(), start = body.start || null;
      if (name.length < 2) return json({ error: "חסר שם" }, 400);
      if (!phoneOk(phone)) return json({ error: "מספר טלפון לא תקין (05XXXXXXXX)" }, 400);
      const code = code6();
      const { data: cu, error: ce } = await admin.auth.admin.createUser({
        email: `${phone}@${DOMAIN}`, password: code, email_confirm: true, user_metadata: { full_name: name },
      });
      if (ce) return json({ error: ce.message.includes("already") ? "מספר הטלפון כבר רשום" : ce.message }, 400);
      const { error: pe } = await admin.from("profiles").insert({
        id: cu.user.id, full_name: name, job_title: role, planned_start: start, login_phone: phone,
      });
      if (pe) { await admin.auth.admin.deleteUser(cu.user.id); return json({ error: pe.message }, 400); }
      await audit(cu.user.id, "הוספת עובדת", "עדכון מנהלת", { name, role });
      return json({ ok: true, code });
    }

    if (body.action === "reset") {
      const code = code6();
      const { error } = await admin.auth.admin.updateUserById(body.emp, { password: code });
      if (error) return json({ error: error.message }, 400);
      await audit(body.emp, "איפוס קוד כניסה", "עדכון מנהלת");
      return json({ ok: true, code });
    }

    if (body.action === "deactivate" || body.action === "activate") {
      if (body.emp === me.id) return json({ error: "לא ניתן להשבית את עצמך" }, 400);
      const on = body.action === "activate";
      await admin.from("profiles").update({ active: on }).eq("id", body.emp);
      await admin.auth.admin.updateUserById(body.emp, { ban_duration: on ? "none" : "876000h" });
      await audit(body.emp, on ? "הפעלת עובדת מחדש" : "השבתת עובדת", "עדכון מנהלת");
      return json({ ok: true });
    }
    return json({ error: "פעולה לא מוכרת" }, 400);
  } catch (e) {
    return json({ error: String(e?.message || e) }, 500);
  }
});
