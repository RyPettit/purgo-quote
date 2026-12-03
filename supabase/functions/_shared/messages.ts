// Customer messages built from the editable templates in Admin → Reminders (public.message_templates)
// and the business details in public.business_profile. Nothing business-specific lives in code here,
// so the Portal can be run for any trade business.
import { SupabaseClient } from "jsr:@supabase/supabase-js@2";
import { escHtml } from "./gmail.ts";

export type Business = { trading_name: string; legal_name?: string | null; phone?: string | null; email?: string | null; website?: string | null; sign_off?: string | null; sms_sender?: string | null; portal_url?: string | null };
export type Template = { key: string; name: string; channel?: string; enabled: boolean; subject: string | null; body: string; send_hour: number | null };

export async function getBusiness(db: SupabaseClient): Promise<Business> {
  const { data } = await db.from("business_profile").select("*").eq("id", 1).maybeSingle();
  return data || { trading_name: "Purgō", phone: "07930 877034", email: "hello@purgo-clean.com", website: "www.purgo-clean.com", sign_off: "Kind regards,\nPurgō" };
}
export async function getTemplate(db: SupabaseClient, key: string): Promise<Template | null> {
  const { data } = await db.from("message_templates").select("key,name,channel,enabled,subject,body,send_hour").eq("key", key).maybeSingle();
  return data || null;
}
export function businessVars(b: Business): Record<string, string> {
  return { business_name: b.trading_name || "", business_phone: b.phone || "", business_email: b.email || "", business_website: b.website || "",
    sign_off: b.sign_off || `Kind regards,\n${b.trading_name || ""}` };
}
// {placeholder} → value; anything unknown is dropped so customers never see braces
export const fill = (text: string, vars: Record<string, string>) =>
  String(text || "").replace(/\{([a-z_]+)\}/g, (_, k) => vars[k] ?? "").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();

// how to address one person: "Phillipa" from "Phillipa Fox", but "Mrs Jones" stays "Mrs Jones", and "Chris & Amy Gray" → "Chris & Amy"
export function personName(s: string | null | undefined) {
  const n = String(s || "").trim().replace(/\s+/g, " ");
  if (!n) return "";
  if (/\b(ltd|limited|plc|llp|management|properties|lettings|services|group|council|school|church|trust)\b/i.test(n)) return "";
  if (/^(mr|mrs|ms|miss|mx|dr|prof|sir|lady|lord|rev)\.?\s/i.test(n)) return n;
  if (/ & | and /i.test(n)) { const w = n.split(" "); return w.length > 3 ? w.slice(0, -1).join(" ") : n; }
  return n.split(" ")[0];
}
// the greeting name. Residential: their first name. Commercial: the main contact's first name, else the whole company name
// ("Hi Willerby Nutrition", never "Hi Willerby"). "there" only when there's no name at all.
export function firstName(name: string, kind?: string | null, contact?: string | null) {
  if (kind && kind !== "res") return personName(contact) || String(name || "").trim() || "there";
  return personName(name) || personName(contact) || "there";
}
// the same, looking up the account's primary contact for a commercial customer
export async function greetName(db: SupabaseClient, a: { id?: string | null; name?: string | null; kind?: string | null } | null, fallback?: string | null) {
  if (!a) return personName(fallback) || "there";
  let contact: string | null = null;
  if (a.kind && a.kind !== "res" && a.id) {
    const { data } = await db.from("account_contacts").select("name").eq("account_id", a.id).eq("is_primary", true).order("created_at").limit(1).maybeSingle();
    contact = data?.name || null;
  }
  return firstName(a.name || fallback || "", a.kind, contact);
}

export const textToHtml = (text: string) =>
  text.split(/\n{2,}/).map(p => `<p style="margin:0 0 12px">${escHtml(p).replace(/\n/g, "<br>")}</p>`).join("");

export function ukNow(offsetDays = 0) {
  const d = new Date(Date.now() + offsetDays * 864e5);
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", weekday: "short", hour: "numeric", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit" })
    .formatToParts(d).map(x => [x.type, x.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, hour: +p.hour, weekday: p.weekday as string };
}
export const longDate = (d: string) => new Date(d + "T12:00:00Z").toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
export const fmtDate = (d: string | null) => d ? new Date(d + (d.length === 10 ? "T12:00:00Z" : "")).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" }) : "";

// where customer links go: the business's own Portal address, else this project's
export const portalUrl = (b?: Business | null) => (b && b.portal_url ? String(b.portal_url).replace(/\/+$/, "") :
  (/iixqkqkmdholetujuqin/.test(Deno.env.get("SUPABASE_URL") || "") ? "https://portal.purgo-clean.com" : "https://dev.purgo-quote.pages.dev"));
