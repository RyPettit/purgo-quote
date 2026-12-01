// Purgō: enquiries from the public website (purgo-clean.com /quote and /lime).
// Server to server only: the website's /api/quotes route posts here. Turn "Verify JWT" OFF; this checks the caller itself.
//
// POST multipart/form-data
//   Authorization: Bearer <website key>      created in Portal Admin → Website (only its hash is stored)
//   Idempotency-Key: <uuid>                  the form's own id; the same key always gets the same reference
//   request = the quote JSON (lib/quote-schema.ts in the website repo), photos = up to 4 JPG/PNG/WebP, 5 MB each
// -> 200 {"accepted":true,"reference":"PQ-1234"} once the enquiry is saved.
//
// Each enquiry joins the customer's account (found by email) or opens a new lead, and becomes a draft quote in
// Saved quotes with the services, property and notes filled in. Photos go to the private enquiry-photos bucket.
import { serviceClient, trySend, simpleHtml } from "../_shared/gmail.ts";

const SERVICES = ["windows", "roofs", "gutters", "patios", "driveways"] as const;
const SVC_NAME: Record<string, string> = { windows: "Window cleaning", roofs: "Roof cleaning", gutters: "Gutter clearing", patios: "Patio cleaning", driveways: "Driveway cleaning" };
const PROPERTY = ["Detached", "Semi-detached", "Terraced", "Bungalow", "Flat / maisonette"];
const STOREYS = ["1 storey", "2 storeys", "3 or more", "Not sure"];
const TIMINGS = ["As soon as possible", "In the next few weeks", "Choose a preferred date", "Just exploring"];
const TIMES = ["Any time", "Morning", "Afternoon"];
const POSTCODE = /^(GIR\s?0AA|[A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2})$/i;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_BODY = 25 * 1024 * 1024, MAX_PHOTO = 5 * 1024 * 1024;
const PER_HOUR = 40, PER_EMAIL_DAY = 6;   // rate limits

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
const fail = (error: string, status = 400) => json({ accepted: false, error }, status);
const dev = () => !/iixqkqkmdholetujuqin/.test(Deno.env.get("SUPABASE_URL") || "");
const label = (n: number) => `${dev() ? "DEV-" : ""}PQ-${n}`;
const portal = () => dev() ? "https://dev.purgo-quote.pages.dev" : "https://portal.purgo-clean.com";
const likeEsc = (s: string) => s.replace(/[\\%_]/g, (c) => "\\" + c);   // an email as an exact, case-blind match
const str = (v: unknown, max: number) => typeof v === "string" && v.length <= max ? v : null;

async function sha256(s: string) {
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)));
  return [...d].map(b => b.toString(16).padStart(2, "0")).join("");
}
function same(a: string, b: string) {          // constant-time compare of two hex strings
  if (a.length !== b.length) return false;
  let x = 0; for (let i = 0; i < a.length; i++) x |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return x === 0;
}
function imageType(b: Uint8Array, type: string) {
  if (type === "image/jpeg" && b[0] === 255 && b[1] === 216 && b[2] === 255) return "jpg";
  if (type === "image/png" && [137, 80, 78, 71, 13, 10, 26, 10].every((v, i) => b[i] === v)) return "png";
  if (type === "image/webp" && String.fromCharCode(...b.slice(0, 4)) === "RIFF" && String.fromCharCode(...b.slice(8, 12)) === "WEBP") return "webp";
  return null;
}

type Q = { services: string[]; property: string; postcode: string; address: string; size: string; details: Record<string, string>; access: string; notes: string;
  timing: string; date: string; time: string; name: string; email: string; phone: string; contact: string; consent: true; promotion?: "LIME25" };

// the same rules as the website's lib/quote-schema.ts (unknown fields are ignored)
function validate(d: any): Q | string {
  if (!d || typeof d !== "object") return "Missing enquiry";
  const services = Array.isArray(d.services) ? d.services : [];
  if (!services.length || services.length > 5 || new Set(services).size !== services.length || !services.every((s: unknown) => SERVICES.includes(s as any))) return "services";
  if (!PROPERTY.includes(d.property)) return "property";
  const postcode = str(d.postcode, 10)?.trim().toUpperCase();
  if (!postcode || !POSTCODE.test(postcode)) return "postcode";
  const address = str(d.address, 200)?.trim();
  if (!address || address.length < 2) return "address";
  if (!STOREYS.includes(d.size)) return "size";
  const details: Record<string, string> = {};
  if (d.details && typeof d.details === "object") for (const [k, v] of Object.entries(d.details)) {
    if (!SERVICES.includes(k as any) || typeof v !== "string" || v.length > 120) return "details";
    if (services.includes(k) && v.trim()) details[k] = v.trim();
  }
  const access = str(d.access ?? "", 120), notes = str(d.notes ?? "", 1500);
  if (access === null || notes === null) return "access/notes";
  if (!TIMINGS.includes(d.timing)) return "timing";
  const date = str(d.date ?? "", 10);
  if (date === null || (d.timing === "Choose a preferred date" && !/^\d{4}-\d{2}-\d{2}$/.test(date))) return "date";
  if (!TIMES.includes(d.time)) return "time";
  const name = str(d.name, 100)?.trim();
  if (!name || name.length < 2) return "name";
  const email = str(d.email, 254)?.trim();
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return "email";
  const phone = str(d.phone ?? "", 25);
  if (phone === null || (phone && !(/^[+\d\s()-]{7,25}$/.test(phone) && phone.replace(/\D/g, "").length >= 7))) return "phone";
  if (!["Email", "Phone"].includes(d.contact) || (d.contact === "Phone" && !phone.trim())) return "contact";
  if (d.consent !== true) return "consent";
  if (d.promotion !== undefined && d.promotion !== "LIME25") return "promotion";
  return { services, property: d.property, postcode, address, size: d.size, details, access: access.trim(), notes: notes.trim(), timing: d.timing, date,
    time: d.time, name, email, phone: phone.trim(), contact: d.contact, consent: true, ...(d.promotion ? { promotion: "LIME25" as const } : {}) };
}

const fmtDate = (d: string) => d ? new Date(d + "T12:00:00Z").toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric" }) : "";
function summary(q: Q, photos: number) {
  return [
    `Services: ${q.services.map(s => SVC_NAME[s]).join(", ")}`,
    `Property: ${q.property}, ${q.size}`,
    `Address: ${q.address}, ${q.postcode}`,
    ...Object.entries(q.details).map(([k, v]) => `${SVC_NAME[k]}: ${v}`),
    q.access ? `Access: ${q.access}` : "",
    q.notes ? `Notes: ${q.notes}` : "",
    `Timing: ${q.timing}${q.timing === "Choose a preferred date" ? ` (${fmtDate(q.date)})` : ""}, ${q.time.toLowerCase()}`,
    `Contact by: ${q.contact.toLowerCase()} · ${q.email}${q.phone ? ` · ${q.phone}` : ""}`,
    q.promotion ? "Offer: Lime Property customer, 25% off (LIME25)" : "",
    `Photos: ${photos}`,
  ].filter(Boolean).join("\n");
}

// the draft quote the team opens and prices: services switched on, sizes and the LIME25 discount filled in
function draftState(q: Q, enquiryId: string) {
  const st = q.size.startsWith("1") ? "1" : q.size.startsWith("3") ? "3" : "2";
  const has = (s: string) => q.services.includes(s);
  const form: Record<string, unknown> = {
    pc: q.postcode, addr: q.address, cust: q.name, email: q.email, phone: q.phone,
    jobNotes: [q.access && `Access: ${q.access}`, "Website enquiry"].filter(Boolean).join(" · ").slice(0, 200),
    "on-pw": has("patios") || has("driveways"), "on-gt": has("gutters"), "on-wn": has("windows"), "on-rf": has("roofs"),
    gtSt: st, wnSt: st, rfSt: q.size.startsWith("1") ? "1" : st,
    wnType: q.property === "Detached" ? "D" : q.property === "Terraced" || q.property.startsWith("Flat") ? "T" : "S",
  };
  if (q.promotion === "LIME25") {
    const on: Record<string, boolean> = { Pw: !!form["on-pw"], Gt: has("gutters"), Wn: has("windows"), Rf: has("roofs") };
    for (const [k, v] of Object.entries(on)) if (v) { form[`ds${k}V`] = "25"; form[`ds${k}T`] = "pct"; form[`ds${k}R`] = "Lime Property offer (LIME25)"; }
  }
  const pwRows = [has("patios") && { name: "Patio", sqm: "" }, has("driveways") && { name: "Driveway", sqm: "" }].filter(Boolean);
  return { form, ctype: "res", pwRows, rfChems: [], source: "website", enquiry_id: enquiryId };
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return fail("Not found", 404);
  const db = serviceClient();
  try {
    /* ---------- who's calling ---------- */
    const { data: link } = await db.from("website_link").select("token_hash").eq("id", 1).maybeSingle();
    if (!link?.token_hash) return fail("The website link isn't set up in the Portal yet.", 503);
    const auth = req.headers.get("authorization") || "";
    const token = auth.replace(/^bearer\s+/i, "").trim();
    if (!token || token === auth || !same(await sha256(token), link.token_hash)) return fail("Not allowed", 401);

    const key = (req.headers.get("idempotency-key") || "").trim().toLowerCase();
    if (!UUID.test(key)) return fail("Idempotency-Key must be a UUID.");

    /* ---------- seen this one before? ---------- */
    const { data: prior } = await db.from("website_enquiries").select("id,status,reference,created_at,quote_id,account_id").eq("idem_key", key).maybeSingle();
    if (prior?.status === "saved" && prior.reference) return json({ accepted: true, reference: prior.reference });
    if (prior?.status === "saving" && Date.now() - Date.parse(prior.created_at) < 60_000) return fail("This enquiry is still being saved. Try again in a moment.", 409);

    if (Number(req.headers.get("content-length") || 0) > MAX_BODY) return fail("Too large", 413);
    let form: FormData;
    try { form = await req.formData(); } catch { return fail("Send multipart/form-data with a request field."); }
    const raw = form.get("request");
    if (typeof raw !== "string" || raw.length > 16000) return fail("Missing request field.");
    let parsed: unknown; try { parsed = JSON.parse(raw); } catch { return fail("The request field isn't valid JSON."); }
    const q = validate(parsed);
    if (typeof q === "string") return fail(`Check the enquiry details (${q}).`);

    const files = form.getAll("photos");
    if (files.length > 4) return fail("Up to 4 photos.");
    const photos: { file: File; ext: string }[] = [];
    for (const f of files) {
      if (typeof f === "string" || f.size === 0 || f.size > MAX_PHOTO) return fail("Each photo must be a JPG, PNG or WebP up to 5 MB.");
      const ext = imageType(new Uint8Array(await f.slice(0, 12).arrayBuffer()), f.type);
      if (!ext) return fail("Each photo must be a JPG, PNG or WebP up to 5 MB.");
      photos.push({ file: f, ext });
    }

    /* ---------- rate limits (new enquiries only; retries above are always answered) ---------- */
    if (!prior) {
      const hourAgo = new Date(Date.now() - 3600e3).toISOString(), dayAgo = new Date(Date.now() - 864e5).toISOString();
      const { count: lastHour } = await db.from("website_enquiries").select("id", { count: "exact", head: true }).gte("created_at", hourAgo);
      if ((lastHour || 0) >= PER_HOUR) return fail("Too many enquiries just now. Please call us on 07930 877034.", 429);
      const { count: byEmail } = await db.from("website_enquiries").select("id", { count: "exact", head: true }).ilike("email", likeEsc(q.email)).gte("created_at", dayAgo);
      if ((byEmail || 0) >= PER_EMAIL_DAY) return fail("We've already had several enquiries from this email today. Please call us on 07930 877034.", 429);
    }

    /* ---------- claim the key ---------- */
    let enq = prior as any;
    if (!enq) {
      const { data, error } = await db.from("website_enquiries").insert({ idem_key: key, email: q.email.toLowerCase(), promotion: q.promotion || null, payload: q }).select("id,quote_id,account_id").single();
      if (error) {   // the same key arrived twice at once: the other request is saving it
        const { data: again } = await db.from("website_enquiries").select("status,reference").eq("idem_key", key).maybeSingle();
        if (again?.status === "saved" && again.reference) return json({ accepted: true, reference: again.reference });
        return fail("This enquiry is still being saved. Try again in a moment.", 409);
      }
      enq = data;
    } else {
      await db.from("website_enquiries").update({ status: "saving", created_at: new Date().toISOString(), error: null, payload: q, email: q.email.toLowerCase(), promotion: q.promotion || null }).eq("id", enq.id);
    }

    try {
      /* ---------- the customer: their account by email, or a new lead ---------- */
      let accountId: string | null = enq.account_id || null;
      let returning = false;
      if (!accountId) {
        const { data: found } = await db.from("accounts").select("id,phone").ilike("email", likeEsc(q.email)).order("created_at").limit(1);
        if (found && found[0]) {
          accountId = found[0].id; returning = true;
          if (!found[0].phone && q.phone) await db.from("accounts").update({ phone: q.phone }).eq("id", accountId);
        } else {
          const { data: a, error } = await db.from("accounts").insert({ name: q.name, kind: "res", status: "lead", email: q.email, phone: q.phone || null,
            billing_line: q.address, billing_postcode: q.postcode, source: q.promotion ? "Website (Lime Property)" : "Website", created_by_name: "Website" }).select("id").single();
          if (error) throw error;
          accountId = a.id;
        }
        await db.from("website_enquiries").update({ account_id: accountId }).eq("id", enq.id);
      }
      const pcKey = q.postcode.replace(/[^A-Z0-9]/gi, "").toUpperCase();
      const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 80) || "x";
      const aKey = slug(pcKey + "-" + q.address);
      const { data: known } = await db.from("addresses").select("id,account_id").eq("key", aKey).maybeSingle();
      if (known) await db.from("addresses").update({ last_quoted: new Date().toISOString(), ...(known.account_id ? {} : { account_id: accountId }) }).eq("id", known.id);   // never moves an address off another account
      else await db.from("addresses").insert({ key: aKey, line: q.address, postcode: q.postcode, customer: q.name, phone: q.phone || null, email: q.email,
        account_id: accountId, last_quoted: new Date().toISOString() });

      /* ---------- the draft quote ---------- */
      let quoteId: string | null = enq.quote_id || null, reference = "";
      if (quoteId) {
        const { data: qq } = await db.from("quotes").select("quote_no").eq("id", quoteId).maybeSingle();
        if (qq) reference = label(qq.quote_no); else quoteId = null;
      }
      if (!quoteId) {
        const { data: admin } = await db.from("profiles").select("id").eq("role", "admin").eq("active", true).order("created_at").limit(1).maybeSingle();
        if (!admin) throw new Error("No admin account to own the quote");
        const { data: row, error } = await db.from("quotes").insert({ ref: "WEB-" + key.slice(0, 8), status: "draft", customer: q.name, address: q.address, postcode: q.postcode,
          phone: q.phone || null, email: q.email, job_type: "res", sub: 0, vat: 0, total: 0, lines: [], state: draftState(q, enq.id),
          created_by: admin.id, created_by_name: "Website", account_id: accountId }).select("id,quote_no").single();
        if (error) throw error;
        quoteId = row.id; reference = label(row.quote_no);
        await db.from("quotes").update({ ref: reference }).eq("id", quoteId);
        await db.from("website_enquiries").update({ quote_id: quoteId }).eq("id", enq.id);
      }

      /* ---------- photos, kept private ---------- */
      const stored: { path: string; name: string; type: string; size: number }[] = [];
      for (let i = 0; i < photos.length; i++) {
        const { file, ext } = photos[i], path = `${enq.id}/${i + 1}.${ext}`;
        const { error } = await db.storage.from("enquiry-photos").upload(path, file, { contentType: file.type, upsert: true });
        if (error) throw new Error("Photo upload failed: " + error.message);
        stored.push({ path, name: String(file.name || `photo-${i + 1}.${ext}`).slice(0, 120), type: file.type, size: file.size });
      }

      await db.from("website_enquiries").update({ status: "saved", reference, photos: stored, saved_at: new Date().toISOString() }).eq("id", enq.id);

      /* ---------- tell the team (never fails the enquiry) ---------- */
      const text = summary(q, stored.length);
      const svcList = q.services.map(s => SVC_NAME[s]).join(", ");
      try {
        await db.from("account_comms").insert({ account_id: accountId, kind: "note", direction: "in", subject: `Website enquiry ${reference}${q.promotion ? " (LIME25)" : ""}`,
          body: text, quote_id: quoteId, created_by_name: "Website" });
        await db.from("notifications").insert({ kind: "website_enquiry", title: `New website enquiry from ${q.name}`,
          body: `${svcList} · ${q.postcode}${q.promotion ? " · LIME25" : ""}${returning ? " · existing customer" : ""}`, quote_id: quoteId, account_id: accountId });
        const { data: c } = await db.from("mail_connection").select("address").eq("id", 1).maybeSingle();
        if (c?.address) {
          const lines = [`New website enquiry ${reference} from ${q.name}${q.promotion ? " (Lime Property offer, LIME25)" : ""}.`, text,
            `Open it in the Portal: Saved quotes → ${reference}, or the bell. Photos are in the Portal only.`];
          await trySend(db, { fromName: "Purgō Portal", to: [c.address], replyTo: q.email, subject: `Website enquiry ${reference}: ${q.name}, ${q.postcode}`,
            html: simpleHtml(lines, { text: "Open the Portal", url: portal() }), text: lines.join("\n\n") });
        }
      } catch (e) { console.error("alerts", (e as Error).message); }

      return json({ accepted: true, reference });
    } catch (e) {
      console.error("website enquiry", key, (e as Error).message);
      await db.from("website_enquiries").update({ status: "failed", error: String((e as Error).message).slice(0, 500) }).eq("id", enq.id);
      return fail("The enquiry couldn't be saved. Please try again.", 500);
    }
  } catch (e) {
    console.error(e);
    return fail("Something went wrong. Please try again.", 500);
  }
});
