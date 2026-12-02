// Purgō: customer logins for the portfolio customer portal.
// Admins create, re-issue and remove customer accounts from inside the app.
// A customer account is never staff: its role is set server-side (app_metadata) and the
// database rules give it nothing but the customer_portfolio() view of its own portfolios.
//
// Turn "Verify JWT" OFF for this function. It checks the caller itself: the request must carry
// a signed-in, switched-on Purgō Admin.
//
// Actions (POST JSON):
//   {action:"create", portfolioId, email, name}  -> {password|null, existing, userId}
//   {action:"reset",  userId}                    -> {password}
//   {action:"remove", portfolioId, userId}       -> {ok}
//   {action:"list",   portfolioId}               -> {customers:[{userId,email,name,active,lastSignIn}]}
//
// A signed-in customer can add and remove colleagues on a portfolio they belong to:
//   {action:"invite",          portfolioId, email, name} -> {ok, emailed, password|null, existing}
//   {action:"removeColleague", portfolioId, userId}      -> {ok}
// The new colleague is emailed their login from the connected mailbox (the inviter never sees the password
// unless email isn't connected). Purgō gets a bell alert either way. At most 10 logins per portfolio.
import { createClient } from "jsr:@supabase/supabase-js@2";
import { trySend, simpleHtml } from "../_shared/gmail.ts";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-supabase-api-version",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// e.g. "Kt7m-Qw4r-Hp9x": easy to read out, upper + lower + digits
function makePassword(): string {
  const lo = "abcdefghjkmnpqrstuvwxyz", up = "ABCDEFGHJKLMNPQRSTUVWXYZ", dg = "23456789";
  const pick = (s: string) => s[crypto.getRandomValues(new Uint32Array(1))[0] % s.length];
  const group = () => pick(up) + pick(lo) + pick(dg) + pick(lo);
  return `${group()}-${group()}-${group()}`;
}

const MAX_LOGINS = 10;
const portalUrl = () => /iixqkqkmdholetujuqin/.test(Deno.env.get("SUPABASE_URL") || "") ? "https://portal.purgo-clean.com" : "https://dev.purgo-quote.pages.dev";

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
    let password: string | null = null;
    if (prof) {
      if (prof.role !== "customer") return reply({ error: "That email can't be used for a customer login. Please use a different one." }, 400);
      if ((links || []).some((l: any) => l.user_id === prof!.id) && prof.active) return reply({ error: "They can already sign in to this account." }, 400);
      if (!prof.active) await db.from("profiles").update({ active: true }).eq("id", prof.id);
    } else {
      password = makePassword();
      const { data: created, error } = await db.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { name }, app_metadata: { purgo_role: "customer" } });
      if (error || !created?.user) return reply({ error: error?.message || "Could not create the login." }, 400);
      prof = { id: created.user.id, role: "customer", active: true };
      await db.from("profiles").update({ role: "customer", name }).eq("id", prof.id);
    }
    const { error: le } = await db.from("portfolio_customers").upsert({ portfolio_id: pid, user_id: prof.id, added_by_name: `${myName} (customer)` }, { onConflict: "portfolio_id,user_id" });
    if (le) return reply({ error: le.message }, 400);
    // email the colleague their login
    const site = portalUrl(), firm = pf?.client || pf?.name || "your account";
    const lines = [`Hi ${name},`, `${myName} has given you access to the Purgō customer portal for ${firm}. You can see progress, photos, reports and quotes for your properties.`,
      password ? `Website: ${site}\nEmail: ${email}\nTemporary password: ${password}` : `Website: ${site}\nSign in with your existing Purgō login (${email}).`,
      password ? "Please change your password after signing in (Account → Change my password)." : "", "Any questions, call us on 07930 877034."].filter(Boolean);
    let emailed = false;
    try { emailed = !!(await trySend(db, { fromName: "Purgō", to: [email], subject: `Your Purgō customer portal login – ${firm}`, html: simpleHtml(lines, { text: "Open the portal", url: site }), text: lines.join("\n\n") })); } catch { emailed = false; }
    await alert(`${myName} added ${name} (${email}) to the customer portal`);
    return reply({ ok: true, emailed, existing: !password, password: emailed ? null : password });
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

    const token = (req.headers.get("authorization") || "").replace(/^bearer\s+/i, "");
    if (!token) return reply({ error: "Please sign in again." }, 401);
    const { data: who } = await db.auth.getUser(token);
    if (!who?.user) return reply({ error: "Please sign in again." }, 401);
    const { data: me } = await db.from("profiles").select("name,role,active").eq("id", who.user.id).maybeSingle();
    const body = await req.json().catch(() => ({}));
    const action = String(body.action || "");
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
      let password: string | null = null;
      if (prof) {
        if (prof.role !== "customer") return reply({ error: "That email belongs to a Purgō staff account. Use a different email for the customer login." }, 400);
        if (!prof.active) await db.from("profiles").update({ active: true }).eq("id", prof.id);
      } else {
        password = makePassword();
        const { data: created, error } = await db.auth.admin.createUser({
          email, password, email_confirm: true,
          user_metadata: { name: name || email.split("@")[0] },
          app_metadata: { purgo_role: "customer" },
        });
        if (error || !created?.user) return reply({ error: error?.message || "Could not create the login." }, 400);
        prof = { id: created.user.id, role: "customer", active: true };
        // the sign-up trigger already made it a customer; make sure, and set the name
        await db.from("profiles").update({ role: "customer", ...(name ? { name } : {}) }).eq("id", prof.id);
      }
      const { error: le } = await db.from("portfolio_customers").upsert({ portfolio_id: pid, user_id: prof.id, added_by_name: me.name }, { onConflict: "portfolio_id,user_id" });
      if (le) return reply({ error: le.message }, 400);
      return reply({ ok: true, userId: prof.id, password, existing: !password });
    }

    if (action === "reset") {
      const p = await customerProfile(String(body.userId || ""));
      if (!p) return reply({ error: "That is not a customer login." }, 400);
      const password = makePassword();
      const { error } = await db.auth.admin.updateUserById(p.id, { password });
      if (error) return reply({ error: error.message }, 400);
      if (!p.active) await db.from("profiles").update({ active: true }).eq("id", p.id);
      return reply({ ok: true, password });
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
