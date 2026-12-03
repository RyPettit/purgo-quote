// Purgō: customer logins for the customer portal. A login belongs to a customer account and sees everything on it
// (sites, visits, quotes, invoices and any portfolios). Managed on the account page (Customer portal tab).
// A customer login is never staff: its role is set server-side (app_metadata) and the database rules give it
// nothing but the customer_account() / customer_portfolio() views of its own account.
//
// Turn "Verify JWT" OFF for this function. It checks the caller itself.
//
// Admin (POST JSON; accountId, or a portfolioId whose account is used):
//   {action:"create", accountId, email, name}  -> {emailed, existing, userId, link|null}   welcome email with a set-password link
//   {action:"reset",  accountId, userId}       -> {emailed, link|null}                     emails a set-a-new-password link
//   {action:"remove", accountId, userId}       -> {ok, switchedOff}
//   {action:"list",   accountId}               -> {customers:[{userId,email,name,active,lastSignIn,added,addedBy}]}
// A signed-in customer, on their own account:
//   {action:"invite",          accountId, email, name} -> {ok, emailed, link|null, existing}
//   {action:"removeColleague", accountId, userId}      -> {ok}
// New logins get the welcome email (Admin → Reminders: portal_welcome) with a one-time link to choose their own
// password; nobody else ever sees it. Purgō gets a bell alert when a customer adds or removes someone. At most 10 logins.
//
// No login needed (the link in the email):
//   {action:"checkSetup", token}            -> {email, name, purpose}
//   {action:"setPassword", token, password} -> {email}
import { createClient } from "jsr:@supabase/supabase-js@2";
import { trySend, simpleHtml } from "../_shared/gmail.ts";
import { getBusiness, getTemplate, businessVars, fill, personName } from "../_shared/messages.ts";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-supabase-api-version",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const MAX_LOGINS = 10;
const portalUrl = () => /iixqkqkmdholetujuqin/.test(Deno.env.get("SUPABASE_URL") || "") ? "https://portal.purgo-clean.com" : "https://dev.purgo-quote.pages.dev";

const LINK_DAYS = 7;
const hex = (b: Uint8Array) => [...b].map(x => x.toString(16).padStart(2, "0")).join("");
const sha = async (t: string) => hex(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(t))));
// a login nobody knows the password of, until the customer sets their own from the link
const unguessable = () => hex(crypto.getRandomValues(new Uint8Array(24))) + "Aa1";

async function setupLink(db: any, userId: string, purpose: "welcome" | "reset") {
  const token = hex(crypto.getRandomValues(new Uint8Array(32)));
  await db.from("customer_setup_tokens").insert({ token_hash: await sha(token), user_id: userId, purpose,
    expires_at: new Date(Date.now() + LINK_DAYS * 864e5).toISOString() });
  return `${portalUrl()}/?setup=${token}`;
}

// the welcome email (or a new-password email), from the editable templates in Admin → Reminders
// invitedBy: who the email says invited them (the business itself when Purgō adds them, or their colleague); by: who pressed the button, for the log
async function sendPortalEmail(db: any, o: { key: "portal_welcome" | "portal_password"; userId: string; email: string; name: string; acc: string; invitedBy: string; by?: string; newLogin: boolean }) {
  const { data: ac } = await db.from("accounts").select("id,name").eq("id", o.acc).maybeSingle();
  const company = ac?.name || "your";
  // greet the person it goes to: their own name, or the account contact with that email, else the company name
  let greet = String(o.name || "").trim().toLowerCase() === String(ac?.name || "").trim().toLowerCase() ? "" : personName(o.name);
  if (!greet && ac) {
    const { data: cs } = await db.from("account_contacts").select("name,email").eq("account_id", ac.id);
    greet = personName((cs || []).find((c: any) => String(c.email || "").trim().toLowerCase() === o.email.toLowerCase())?.name);
  }
  greet = greet || ac?.name || "there";
  const link = o.newLogin || o.key === "portal_password" ? await setupLink(db, o.userId, o.key === "portal_welcome" ? "welcome" : "reset") : null;
  const biz = await getBusiness(db), t = await getTemplate(db, o.key);
  const vars: Record<string, string> = { ...businessVars(biz), first_name: greet,
    customer_name: o.name || "", company, email: o.email, invited_by: o.invitedBy, link: link || portalUrl(), portal: portalUrl(),
    login_text: link ? `To get started, choose your own password using the button below. Your login email is ${o.email}. The link works for ${LINK_DAYS} days; after that, use "Forgotten your password?" on the sign-in page.`
                     : `You already have a ${biz.trading_name || "Purgō"} login, so just sign in at ${portalUrl()} with ${o.email} and your usual password.` };
  const subject = fill(t?.subject || (o.key === "portal_welcome" ? "You've been invited to the {company} portal – {business_name}" : "Set a new password for the {company} portal"), vars);
  const body = fill(t?.body || (o.key === "portal_welcome" ? "Hi {first_name},\n\n{invited_by} has invited you to the {company} customer portal.\n\n{login_text}\n\n{sign_off}" : "Hi {first_name},\n\nUse the button below to set a new password for the {company} portal. It works for 7 days.\n\n{sign_off}"), vars);
  const button = link ? { text: o.key === "portal_welcome" ? "Set my password" : "Set a new password", url: link } : { text: "Open the portal", url: portalUrl() };
  let emailed = false;
  try {
    const sent = await trySend(db, { fromName: biz.trading_name || "Purgō", to: [o.email], subject, html: simpleHtml(body.split(/\n{2,}/), button), text: `${body}\n\n${button.text}: ${button.url}` });
    emailed = !!sent;
    if (sent && ac) await db.from("account_comms").insert({ account_id: ac.id, kind: "email", direction: "out", subject, body: body.slice(0, 6000),
      from_addr: sent.from, to_addr: o.email, message_id: sent.id, thread_id: sent.threadId, created_by_name: o.by || o.invitedBy, meta: { via: "gmail", portal: o.key } });
  } catch (e) { console.error("portal email", (e as Error).message); }
  // if email isn't working, the link comes back so whoever pressed the button can pass it on privately
  return { emailed, link: emailed ? null : link };
}

// the set-password page (no login): check a link, then save the password the customer chose
async function setupAction(db: any, action: string, body: any) {
  const token = String(body.token || "");
  if (!/^[0-9a-f]{64}$/.test(token)) return reply({ error: "This link isn't complete. Please use the button in the email." }, 400);
  const { data: t } = await db.from("customer_setup_tokens").select("*").eq("token_hash", await sha(token)).maybeSingle();
  if (!t) return reply({ error: "This link isn't valid. Please use the button in the most recent email from us." }, 400);
  if (t.used_at) return reply({ error: "This link has already been used. Sign in with the password you chose, or use \"Forgotten your password?\"." , used: true }, 400);
  if (new Date(t.expires_at).getTime() < Date.now()) return reply({ error: "This link has expired. Use \"Forgotten your password?\" below, or ask us to send a new one.", expired: true }, 400);
  const { data: p } = await db.from("profiles").select("email,name,role,active").eq("id", t.user_id).maybeSingle();
  if (!p || p.role !== "customer" || !p.active) return reply({ error: "This login has been switched off. Please call us." }, 400);
  if (action === "checkSetup") return reply({ email: p.email, name: p.name, purpose: t.purpose });
  const pw = String(body.password || "");
  if (pw.length < 8) return reply({ error: "Use at least 8 characters." }, 400);
  if (pw.length > 72) return reply({ error: "That password is too long." }, 400);
  const { error } = await db.auth.admin.updateUserById(t.user_id, { password: pw });
  if (error) return reply({ error: error.message }, 400);
  // this link, and any older ones for the same login, can't be used again
  await db.from("customer_setup_tokens").update({ used_at: new Date().toISOString() }).eq("user_id", t.user_id).is("used_at", null);
  return reply({ email: p.email });
}

// which account a request is about: accountId, or the account of a portfolioId (older screens)
async function accountOf(db: any, body: any): Promise<string | null> {
  const acc = String(body.accountId || "");
  if (UUID.test(acc)) { const { data } = await db.from("accounts").select("id").eq("id", acc).maybeSingle(); return data ? data.id : null; }
  const pid = String(body.portfolioId || "");
  if (UUID.test(pid)) { const { data } = await db.from("portfolios").select("account_id").eq("id", pid).maybeSingle(); return data?.account_id || null; }
  return null;
}
// switch a login off when it no longer has any account (or older portfolio) access
async function switchOffIfUnused(db: any, userId: string) {
  const [{ count: a }, { count: p }] = await Promise.all([
    db.from("account_customers").select("*", { count: "exact", head: true }).eq("user_id", userId),
    db.from("portfolio_customers").select("*", { count: "exact", head: true }).eq("user_id", userId)]);
  if (!a && !p) { await db.from("profiles").update({ active: false }).eq("id", userId); return true; }
  return false;
}
async function removeFromAccount(db: any, acc: string, userId: string) {
  await db.from("account_customers").delete().eq("account_id", acc).eq("user_id", userId);
  const { data: pfs } = await db.from("portfolios").select("id").eq("account_id", acc);
  const ids = (pfs || []).map((x: any) => x.id);
  if (ids.length) await db.from("portfolio_customers").delete().eq("user_id", userId).in("portfolio_id", ids);
  return await switchOffIfUnused(db, userId);
}
// a new login, or an existing customer login switched back on; staff emails can't be customers
async function findOrMakeLogin(db: any, email: string, name: string) {
  const { data: prof } = await db.from("profiles").select("id,role,active").eq("email", email).maybeSingle();
  if (prof) {
    if (prof.role !== "customer") return { error: "That email belongs to a Purgō staff login. Please use a different email for the customer login." };
    if (!prof.active) await db.from("profiles").update({ active: true }).eq("id", prof.id);
    return { id: prof.id as string, isNew: false };
  }
  const { data: created, error } = await db.auth.admin.createUser({ email, password: unguessable(), email_confirm: true,
    user_metadata: { name: name || email.split("@")[0] }, app_metadata: { purgo_role: "customer" } });
  if (error || !created?.user) return { error: error?.message || "Could not create the login." };
  // the sign-up trigger already made it a customer; make sure, and set the name
  await db.from("profiles").update({ role: "customer", ...(name ? { name } : {}) }).eq("id", created.user.id);
  return { id: created.user.id as string, isNew: true };
}
const activeCount = async (db: any, acc: string) => {
  const { data } = await db.from("account_customers").select("user_id, profiles(active)").eq("account_id", acc);
  return { rows: data || [], n: (data || []).filter((l: any) => l.profiles?.active).length };
};

// what a customer may do: add or remove colleagues on their own account
async function customerAction(db: any, uid: string, myName: string, action: string, body: any) {
  const acc = await accountOf(db, body);
  if (!acc) return reply({ error: "Unknown account." }, 400);
  const { data: mine } = await db.from("account_customers").select("user_id").eq("account_id", acc).eq("user_id", uid).maybeSingle();
  if (!mine) return reply({ error: "This account is not available to your login." }, 403);
  const { data: ac } = await db.from("accounts").select("name").eq("id", acc).maybeSingle();
  const alert = async (title: string) => { await db.from("notifications").insert({ kind: "portal_team", title, body: ac?.name || "", account_id: acc }); };

  if (action === "invite") {
    const email = String(body.email || "").trim().toLowerCase();
    const name = String(body.name || "").trim().slice(0, 80);
    if (!name) return reply({ error: "Add your colleague's name." }, 400);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return reply({ error: "Enter a valid email address." }, 400);
    const { rows, n } = await activeCount(db, acc);
    if (n >= MAX_LOGINS) return reply({ error: `This account already has ${MAX_LOGINS} logins. Ask Purgō to add more, or remove someone first.` }, 400);
    const L: any = await findOrMakeLogin(db, email, name);
    if (L.error) return reply({ error: L.error.replace("a Purgō staff login", "a login that can't be used here") }, 400);
    if (!L.isNew && rows.some((l: any) => l.user_id === L.id && l.profiles?.active)) return reply({ error: "They can already sign in to this account." }, 400);
    const { error: le } = await db.from("account_customers").upsert({ account_id: acc, user_id: L.id, added_by_name: `${myName} (customer)` }, { onConflict: "account_id,user_id" });
    if (le) return reply({ error: le.message }, 400);
    const r = await sendPortalEmail(db, { key: "portal_welcome", userId: L.id, email, name, acc, invitedBy: myName, newLogin: L.isNew });
    await alert(`${myName} added ${name} (${email}) to the customer portal`);
    return reply({ ok: true, emailed: r.emailed, existing: !L.isNew, link: r.link });
  }

  if (action === "removeColleague") {
    const target = String(body.userId || "");
    if (!UUID.test(target)) return reply({ error: "Unknown login." }, 400);
    if (target === uid) return reply({ error: "You can't remove yourself. Ask a colleague or Purgō." }, 400);
    const { data: p } = await db.from("profiles").select("id,name,email,role").eq("id", target).maybeSingle();
    if (!p || p.role !== "customer") return reply({ error: "Unknown login." }, 400);
    const { data: theirs } = await db.from("account_customers").select("user_id").eq("account_id", acc).eq("user_id", target).maybeSingle();
    if (!theirs) return reply({ error: "They don't have access to this account." }, 400);
    await removeFromAccount(db, acc, target);
    await alert(`${myName} removed ${p.name || p.email} from the customer portal`);
    return reply({ ok: true });
  }
  return reply({ error: "Not allowed." }, 403);
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const url = Deno.env.get("SUPABASE_URL")!;
    const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const db = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } });

    const body = await req.json().catch(() => ({}));
    const action = String(body.action || "");
    if (action === "checkSetup" || action === "setPassword") return await setupAction(db, action, body);

    const token = (req.headers.get("authorization") || "").replace(/^bearer\s+/i, "");
    if (!token) return reply({ error: "Please sign in again." }, 401);
    const { data: who } = await db.auth.getUser(token);
    if (!who?.user) return reply({ error: "Please sign in again." }, 401);
    const { data: me } = await db.from("profiles").select("name,role,active").eq("id", who.user.id).maybeSingle();
    if (me && me.active && me.role === "customer") return await customerAction(db, who.user.id, me.name || "A customer", action, body);
    if (!me || !me.active || me.role !== "admin") return reply({ error: "Only an admin can manage customer logins." }, 403);

    const customerProfile = async (id: string) => {
      if (!UUID.test(id)) return null;
      const { data } = await db.from("profiles").select("id,email,name,role,active").eq("id", id).maybeSingle();
      return data && data.role === "customer" ? data : null;
    };

    const acc = await accountOf(db, body);
    if (!acc) return reply({ error: "Unknown account." }, 400);

    if (action === "list") {
      const { data: links, error } = await db.from("account_customers").select("user_id, created_at, added_by_name, profiles(email,name,active)").eq("account_id", acc).order("created_at");
      if (error) return reply({ error: error.message }, 400);
      const customers = [];
      for (const l of links || []) {
        const { data: u } = await db.auth.admin.getUserById(l.user_id);
        const p = (l as any).profiles || {};
        customers.push({ userId: l.user_id, email: p.email, name: p.name, active: p.active, added: l.created_at, addedBy: l.added_by_name, lastSignIn: u?.user?.last_sign_in_at || null });
      }
      return reply({ customers });
    }

    if (action === "create") {
      const email = String(body.email || "").trim().toLowerCase();
      const name = String(body.name || "").trim().slice(0, 80);
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return reply({ error: "Enter a valid email address." }, 400);
      const L: any = await findOrMakeLogin(db, email, name);
      if (L.error) return reply({ error: L.error }, 400);
      const { error: le } = await db.from("account_customers").upsert({ account_id: acc, user_id: L.id, added_by_name: me.name }, { onConflict: "account_id,user_id" });
      if (le) return reply({ error: le.message }, 400);
      const r = await sendPortalEmail(db, { key: "portal_welcome", userId: L.id, email, name, acc, invitedBy: (await getBusiness(db)).trading_name || "Purgō", by: me.name, newLogin: L.isNew });
      return reply({ ok: true, userId: L.id, existing: !L.isNew, emailed: r.emailed, link: r.link });
    }

    if (action === "reset") {
      const p = await customerProfile(String(body.userId || ""));
      if (!p) return reply({ error: "That is not a customer login." }, 400);
      const { data: on } = await db.from("account_customers").select("user_id").eq("account_id", acc).eq("user_id", p.id).maybeSingle();
      if (!on) return reply({ error: "That login isn't on this account." }, 400);
      if (!p.active) await db.from("profiles").update({ active: true }).eq("id", p.id);
      const r = await sendPortalEmail(db, { key: "portal_password", userId: p.id, email: p.email, name: p.name || "", acc, invitedBy: (await getBusiness(db)).trading_name || "Purgō", by: me.name, newLogin: false });
      return reply({ ok: true, emailed: r.emailed, link: r.link });
    }

    if (action === "remove") {
      const p = await customerProfile(String(body.userId || ""));
      if (!p) return reply({ error: "That is not a customer login." }, 400);
      const off = await removeFromAccount(db, acc, p.id);
      return reply({ ok: true, switchedOff: off });
    }

    return reply({ error: "Unknown action." }, 400);
  } catch (e) {
    return reply({ error: String((e as Error)?.message || e) }, 500);
  }
});
