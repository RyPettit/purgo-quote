// Purgō: copies time blocked off in people's diaries (public.diary_blocks) to their Google Calendars.
// Called by the Portal after time off is added or changed (signed-in staff). A repeating block is one
// repeating event. Deleted blocks are queued in gcal_trash and removed by the mail function's calendar sync.
// Self-contained: reads the connected mailbox's Google sign-in from mail_connection (server only).
import { createClient } from "jsr:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-supabase-api-version",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
const TZ = "Europe/London";
const API = "https://www.googleapis.com/calendar/v3";
const isDev = () => !/iixqkqkmdholetujuqin/.test(Deno.env.get("SUPABASE_URL") || "");
const portalUrl = () => isDev() ? "https://dev.purgo-quote.pages.dev" : "https://portal.purgo-clean.com";
const KIND: Record<string, string> = { holiday: "Holiday", off: "Day off", busy: "Unavailable" };

function db() {
  let svc = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  if (!svc) { try { const k = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}"); svc = (Object.values(k)[0] as string) ?? ""; } catch { /* ignore */ } }
  return createClient(Deno.env.get("SUPABASE_URL")!, svc, { auth: { persistSession: false, autoRefreshToken: false } });
}
async function gcal(token: string, path: string, init: RequestInit = {}) {
  const r = await fetch(API + path, { ...init, headers: { ...(init.headers || {}), Authorization: "Bearer " + token, "Content-Type": "application/json" } });
  const j = r.status === 204 ? {} : await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error((j.error && j.error.message) || ("Google Calendar error " + r.status)) as Error & { status?: number }; e.status = r.status; throw e; }
  return j;
}
const gone = (e: unknown) => [404, 410].includes((e as { status?: number }).status || 0);
const pad = (n: number) => String(n).padStart(2, "0");
const nextDay = (d: string) => { const [y, m, dd] = d.split("-").map(Number); const t = new Date(Date.UTC(y, m - 1, dd + 1)); return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`; };
const hhmm = (t: string | null) => (t || "").slice(0, 5);

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const s = db();
  try {
    // signed-in staff only
    const jwt = (req.headers.get("authorization") || "").replace(/^bearer\s+/i, "");
    const { data: u } = jwt ? await s.auth.getUser(jwt) : { data: null };
    if (!u?.user) return reply({ error: "Please sign in again." }, 401);
    const { data: p } = await s.from("profiles").select("role,active").eq("id", u.user.id).maybeSingle();
    if (!p || !p.active || !["admin", "staff"].includes(p.role)) return reply({ error: "Not allowed" }, 403);

    const cid = (Deno.env.get("GOOGLE_CLIENT_ID") ?? "").replace(/\s+/g, ""), csec = (Deno.env.get("GOOGLE_CLIENT_SECRET") ?? "").replace(/\s+/g, "");
    const { data: conn } = await s.from("mail_connection").select("refresh_token,scopes").eq("id", 1).maybeSingle();
    if (!cid || !csec || !conn?.refresh_token || !(conn.scopes || "").split(/\s+/).includes("https://www.googleapis.com/auth/calendar")) return reply({ sent: 0, notConnected: true });
    const t = await fetch("https://oauth2.googleapis.com/token", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ client_id: cid, client_secret: csec, refresh_token: conn.refresh_token, grant_type: "refresh_token" }) });
    const tj = await t.json();
    if (!t.ok || !tj.access_token) return reply({ error: "Google sign-in for the mailbox has expired. Reconnect it in Admin → Email." }, 400);
    const token = tj.access_token as string;

    const { data: cals } = await s.from("staff_calendars").select("id,gcal_id,is_default").eq("active", true);
    const byId = new Map((cals || []).map(c => [c.id, c.gcal_id as string | null]));
    const def = (cals || []).find(c => c.is_default)?.gcal_id || null;

    let sent = 0, failed = 0;
    // deleted blocks (and anything else waiting to come out of Google Calendar)
    const { data: trash } = await s.from("gcal_trash").select("*").order("id").limit(100);
    for (const x of trash || []) {
      try { await gcal(token, `/calendars/${encodeURIComponent(x.gcal_calendar)}/events/${encodeURIComponent(x.gcal_event_id)}`, { method: "DELETE" }); }
      catch (e) { if (!gone(e)) { failed++; continue; } }
      await s.from("gcal_trash").delete().eq("id", x.id);
    }
    const { data: bs, error } = await s.from("diary_blocks").select("*").eq("gcal_dirty", true).order("start_date").limit(100);
    if (error) throw error;
    for (const b of bs || []) {
      const target = byId.get(b.calendar_id) || def;
      try {
        if (!target) { await s.from("diary_blocks").update({ gcal_dirty: false, gcal_error: "Calendars not set up yet" }).eq("id", b.id); continue; }
        const ev: Record<string, unknown> = {
          summary: `⛔ ${b.title || KIND[b.kind] || "Unavailable"}`,
          description: [b.notes || null, "Blocked off in the Portal: no work is booked in this time.", `Open in the Portal: ${portalUrl()}/#jobs`].filter(Boolean).join("\n"),
          extendedProperties: { private: { purgoBlock: b.id } },
          transparency: "opaque", colorId: "8",
          reminders: { useDefault: false, overrides: [] },
        };
        if (b.all_day) { ev.start = { date: b.start_date }; ev.end = { date: nextDay(b.end_date) }; }
        else { ev.start = { dateTime: `${b.start_date}T${hhmm(b.start_time)}:00`, timeZone: TZ }; ev.end = { dateTime: `${b.start_date}T${hhmm(b.end_time)}:00`, timeZone: TZ }; }
        if (b.repeat_weeks) ev.recurrence = [`RRULE:FREQ=WEEKLY;INTERVAL=${b.repeat_weeks}${b.repeat_until ? `;UNTIL=${String(b.repeat_until).replace(/-/g, "")}${b.all_day ? "" : "T235959Z"}` : ""}`];
        let eid: string | null = null;
        if (b.gcal_event_id && b.gcal_calendar === target) {
          try { eid = (await gcal(token, `/calendars/${encodeURIComponent(target)}/events/${encodeURIComponent(b.gcal_event_id)}`, { method: "PUT", body: JSON.stringify(ev) })).id; }
          catch (e) { if (!gone(e)) throw e; }
        } else if (b.gcal_event_id && b.gcal_calendar) {
          try { await gcal(token, `/calendars/${encodeURIComponent(b.gcal_calendar)}/events/${encodeURIComponent(b.gcal_event_id)}`, { method: "DELETE" }); } catch (e) { if (!gone(e)) throw e; }
        }
        if (!eid) eid = (await gcal(token, `/calendars/${encodeURIComponent(target)}/events`, { method: "POST", body: JSON.stringify(ev) })).id;
        await s.from("diary_blocks").update({ gcal_event_id: eid, gcal_calendar: target, gcal_dirty: false, gcal_error: null, gcal_synced_at: new Date().toISOString() }).eq("id", b.id);
        sent++;
      } catch (e) {
        failed++;
        await s.from("diary_blocks").update({ gcal_error: String((e as Error).message).slice(0, 300) }).eq("id", b.id);
      }
    }
    return reply({ sent, failed });
  } catch (e) {
    return reply({ error: (e as Error).message || String(e) }, 500);
  }
});
