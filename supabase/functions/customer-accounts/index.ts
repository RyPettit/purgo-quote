// Purgō: customer logins for the portfolio customer portal.
// Admins create, re-issue and remove customer accounts from inside the app.
// A customer account is never staff: its role is set server-side (app_metadata) and the
// database rules give it nothing but the customer_portfolio() view of its own portfolios.
//
// Turn "Verify JWT" OFF for this function. It checks the caller itself: the request must carry
// a signed-in, switched-on Purgō Admin.
//
// Actions (POST JSON):
//   {action:"create", portfolioId, email, name}  -> {emailed, existing, userId, link|null}   welcome email with a set-password link
//   {action:"reset",  userId, portfolioId}       -> {emailed, link|null}                     emails a set-a-new-password link
//   {action:"remove", portfolioId, userId}       -> {ok}
//   {action:"list",   portfolioId}               -> {customers:[{userId,email,name,active,lastSignIn}]}
//
// A signed-in customer can add and remove colleagues on a portfolio they belong to:
//   {action:"invite",          portfolioId, email, name} -> {ok, emailed, link|null, existing}
//   {action:"removeColleague", portfolioId, userId}      -> {ok}
// New logins get the welcome email (Admin → Reminders: portal_welcome) with a one-time link to choose their own
// password; nobody else ever sees it. Purgō gets a bell alert either way. At most 10 logins per portfolio.
//
// No login needed (the link in the email):
//   {action:"checkSetup", token}            -> {email, name, purpose}
//   {action:"setPassword", token, password} -> {email}
import { createClient } from "jsr:@supabase/supabase-js@2";
import { trySend, simpleHtml } from "../_shared/gmail.ts";
import { getBusiness, getTemplate, businessVars, fill, firstName } from "../_shared/messages.ts";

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

async function setupLink(db: any, userId: string, pid: string | null, purpose: "welcome" | "reset") {
  const token = hex(crypto.getRandomValues(new Uint8Array(32)));
  await db.from("customer_setup_tokens").insert({ token_hash: await sha(token), user_id: userId, portfolio_id: pid, purpose,
    expires_at: new Date(Date.now() + LINK_DAYS * 864e5).toISOString() });
  return `${portalUrl()}/?setup=${token}`;
}

// the welcome email (or a new-password email), from the editable templates in Admin → Reminders
async function sendPortalEmail(db: any, o: { key: "portal_welcome" | "portal_password"; userId: string; email: string; name: string; pid: string; invitedBy: string; newLogin: boolean }) {
  const { data: pf } = await db.from("portfolios").select("name,client,account_id").eq("id", o.pid).maybeSingle();
  const company = pf?.client || pf?.name || "your";
  const link = o.newLogin || o.key === "portal_password" ? await setupLink(db, o.userId, o.pid, o.key === "portal_welcome" ? "welcome" : "reset") : null;
  const biz = await getBusiness(db), t = await getTemplate(db, o.key);
  const vars: Record<string, string> = { ...businessVars(biz), first_name: firstName(o.name || "", "res"),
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
    if (sent && pf?.account_id) await db.from("account_comms").insert({ account_id: pf.account_id, kind: "email", direction: "out", subject, body: body.slice(0, 6000),
      from_addr: sent.from, to_addr: o.email, message_id: sent.id, thread_id: sent.threadId, created_by_name: o.invitedBy, meta: { via: "gmail", portal: o.key } });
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

// what a customer may do: add or remove colleagues on a portfolio they belong to
async function customerAction(db: any, uid: string, myName: string, action: string, body: any) {
  const pid = String(body.portfolioId || "");
  if (!UUID.test(pid)) return reply({ error: "Unknown portfolio." }, 400);
  const { data: mine } = await db.from("portfolio_customers").select("user_id").eq("portfolio_id", pid).eq("user_id", uid).maybeSingle();
  if (!mine) return reply({ error: "This portfolio is not available to your account." }, 403);
  const { data: pf } = await db.from("portfolios").select("name,client").eq("id", pid).maybeSingle();
  const alert = async (title: string) => { await db.from("notifications").insert({ kind: "portfolio_team", title, body: pf?.name || "", portfolio_id: pid }); };

  if (action === "invite") {
    const email = String(body.email || "").trim().toLowerCase();
    const name = String(body.name || "").trim().slice(0, 80);
    if (!name) return reply({ error: "Add your colleague's name." }, 400);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return reply({ error: "Enter a valid email address." }, 400);
    const { data: links } = await db.from("portfolio_customers").select("user_id, profiles(active)").eq("portfolio_id", pid);
    if ((links || []).filter((l: any) => l.profiles?.active).length >= MAX_LOGINS) return reply({ error: `This account already has ${MAX_LOGINS} logins. Ask Purgō to add more, or remove someone first.` }, 400);
    let { data: prof } = await db.from("profiles").select("id,role,active").eq("email", email).maybeSingle();
    let isNew = false;
    if (prof) {
      if (prof.role !== "customer") return reply({ error: "That email can't be used for a customer login. Please use a different one." }, 400);
      if ((links || []).some((l: any) => l.user_id === prof!.id) && prof.active) return reply({ error: "They can already sign in to this account." }, 400);
      if (!prof.active) await db.from("profiles").update({ active: true }).eq("id", prof.id);
    } else {
      const { data: created, error } = await db.auth.admin.createUser({ email, password: unguessable(), email_confirm: true, user_metadata: { name }, app_metadata: { purgo_role: "customer" } });
      if (error || !created?.user) return reply({ error: error?.message || "Could not create the login." }, 400);
      prof = { id: created.user.id, role: "customer", active: true }; isNew = true;
      await db.from("profiles").update({ role: "customer", name }).eq("id", prof.id);
    }
    const { error: le } = await db.from("portfolio_customers").upsert({ portfolio_id: pid, user_id: prof.id, added_by_name: `${myName} (customer)` }, { onConflict: "portfolio_id,user_id" });
    if (le) return reply({ error: le.message }, 400);
    const r = await sendPortalEmail(db, { key: "portal_welcome", userId: prof.id, email, name, pid, invitedBy: myName, newLogin: isNew });
    await alert(`${myName} added ${name} (${email}) to the customer portal`);
    return reply({ ok: true, emailed: r.emailed, existing: !isNew, link: r.link });
  }

  if (action === "removeColleague") {
    const target = String(body.userId || "");
    if (!UUID.test(target)) return reply({ error: "Unknown login." }, 400);
    if (target === uid) return reply({ error: "You can't remove yourself. Ask a colleague or Purgō." }, 400);
    const { data: p } = await db.from("profiles").select("id,name,email,role").eq("id", target).maybeSingle();
    if (!p || p.role !== "customer") return reply({ error: "Unknown login." }, 400);
    const { data: theirs } = await db.from("portfolio_customers").select("user_id").eq("portfolio_id", pid).eq("user_id", target).maybeSingle();
    if (!theirs) return reply({ error: "They don't have access to this account." }, 400);
    await db.from("portfolio_customers").delete().eq("portfolio_id", pid).eq("user_id", target);
    const { count } = await db.from("portfolio_customers").select("*", { count: "exact", head: true }).eq("user_id", target);
    if (!count) await db.from("profiles").update({ active: false }).eq("id", target);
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

    if (action === "list") {
      const pid = String(body.portfolioId || "");
      if (!UUID.test(pid)) return reply({ error: "Unknown portfolio." }, 400);
      const { data: links, error } = await db.from("portfolio_customers").select("user_id, created_at, added_by_name, profiles(email,name,active)").eq("portfolio_id", pid).order("created_at");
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
      const pid = String(body.portfolioId || "");
      const email = String(body.email || "").trim().toLowerCase();
      const name = String(body.name || "").trim().slice(0, 80);
      if (!UUID.test(pid)) return reply({ error: "Unknown portfolio." }, 400);
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return reply({ error: "Enter a valid email address." }, 400);
      const { data: pf } = await db.from("portfolios").select("id").eq("id", pid).maybeSingle();
      if (!pf) return reply({ error: "Unknown portfolio." }, 400);

      let { data: prof } = await db.from("profiles").select("id,role,active").eq("email", email).maybeSingle();
      let isNew = false;
      if (prof) {
        if (prof.role !== "customer") return reply({ error: "That email belongs to a Purgō staff account. Use a different email for the customer login." }, 400);
        if (!prof.active) await db.from("profiles").update({ active: true }).eq("id", prof.id);
      } else {
        const { data: created, error } = await db.auth.admin.createUser({
          email, password: unguessable(), email_confirm: true,
          user_metadata: { name: name || email.split("@")[0] },
          app_metadata: { purgo_role: "customer" },
        });
        if (error || !created?.user) return reply({ error: error?.message || "Could not create the login." }, 400);
        prof = { id: created.user.id, role: "customer", active: true }; isNew = true;
        // the sign-up trigger already made it a customer; make sure, and set the name
        await db.from("profiles").update({ role: "customer", ...(name ? { name } : {}) }).eq("id", prof.id);
      }
      const { error: le } = await db.from("portfolio_customers").upsert({ portfolio_id: pid, user_id: prof.id, added_by_name: me.name }, { onConflict: "portfolio_id,user_id" });
      if (le) return reply({ error: le.message }, 400);
      const r = await sendPortalEmail(db, { key: "portal_welcome", userId: prof.id, email, name, pid, invitedBy: me.name || (await getBusiness(db)).trading_name || "Purgō", newLogin: isNew });
      return reply({ ok: true, userId: prof.id, existing: !isNew, emailed: r.emailed, link: r.link });
    }

    if (action === "reset") {
      const p = await customerProfile(String(body.userId || ""));
      if (!p) return reply({ error: "That is not a customer login." }, 400);
      const pid = String(body.portfolioId || "");
      if (!UUID.test(pid)) return reply({ error: "Unknown portfolio." }, 400);
      if (!p.active) await db.from("profiles").update({ active: true }).eq("id", p.id);
      const r = await sendPortalEmail(db, { key: "portal_password", userId: p.id, email: p.email, name: p.name || "", pid, invitedBy: me.name || "", newLogin: false });
      return reply({ ok: true, emailed: r.emailed, link: r.link });
    }

    if (action === "remove") {
      const pid = String(body.portfolioId || "");
      const p = await customerProfile(String(body.userId || ""));
      if (!p || !UUID.test(pid)) return reply({ error: "That is not a customer login." }, 400);
      await db.from("portfolio_customers").delete().eq("portfolio_id", pid).eq("user_id", p.id);
      const { count } = await db.from("portfolio_customers").select("*", { count: "exact", head: true }).eq("user_id", p.id);
      if (!count) await db.from("profiles").update({ active: false }).eq("id", p.id); // no portfolios left: switch the login off
      return reply({ ok: true, switchedOff: !count });
    }

    return reply({ error: "Unknown action." }, 400);
  } catch (e) {
    return reply({ error: String((e as Error)?.message || e) }, 500);
  }
});
