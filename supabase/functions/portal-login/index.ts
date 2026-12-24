// D-Garments System – server function "portal-login" (Ken, 2026-12-24)
// The only way into the Super Admin portal with a password:
//   POST { email, password } -> { access_token, refresh_token }
// 5 wrong passwords lock it for 15 minutes and send Ken an email. The counting
// is in the database (portal_try, portal_result), so it can't be skipped by
// opening another browser. After this the portal still asks for the code of the
// authenticator app; without it the database shows nothing.

import { createClient } from "npm:@supabase/supabase-js@2";
import { sendMail } from "../_shared/mail.ts";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const json = (status: number, body: Record<string, unknown>) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" },
  });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json(405, { code: "METHOD_NOT_ALLOWED" });

  const body = await req.json().catch(() => ({}));
  const email = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
  const password = typeof body?.password === "string" ? body.password : "";
  if (!email || !password || email.length > 100 || password.length > 100) {
    return json(400, { code: "BAD_REQUEST" });
  }

  const url = Deno.env.get("SUPABASE_URL")!;
  const options = { auth: { persistSession: false, autoRefreshToken: false } };
  const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, options);
  const visitor = createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, options);
  const result = (r: "ok" | "wrong" | "unknown") =>
    admin.rpc("portal_result", { p_email: email, p_result: r });

  try {
    const { data: lockedUntil, error: tryError } = await admin.rpc("portal_try", { p_email: email });
    if (tryError) throw tryError;
    if (lockedUntil) return json(423, { code: "LOCKED", until: lockedUntil });

    const { data, error } = await visitor.auth.signInWithPassword({ email, password });
    if (error && error.code !== "invalid_credentials") {
      console.error("sign-in failed", error.code ?? error.status);
      await result("unknown"); // not the person's fault: not counted
      return json(503, { code: "TRY_LATER" });
    }
    if (error || !data.session) {
      const { data: r, error: resultError } = await result("wrong");
      if (resultError) throw resultError;
      if (r?.locked_until && r.notify) await tellKen(email, req, r.locked_until);
      return r?.locked_until
        ? json(423, { code: "LOCKED", until: r.locked_until })
        : json(401, { code: "WRONG_LOGIN", left: r?.left });
    }

    const { data: person } = await admin.from("profiles").select("role, is_active")
      .eq("id", data.user.id).maybeSingle();
    await result("ok");
    if (person?.role !== "super_admin" || !person.is_active) {
      await visitor.auth.signOut({ scope: "local" });
      return json(403, { code: "NOT_SUPER_ADMIN" });
    }
    return json(200, {
      access_token: data.session.access_token, refresh_token: data.session.refresh_token,
    });
  } catch (e) {
    console.error("portal-login", (e as { message?: string })?.message ?? "error");
    return json(500, { code: "SERVER_ERROR" });
  }
});

function tellKen(to: string, req: Request, until: string) {
  const time = (d: Date) =>
    d.toLocaleString("en-PH", { timeZone: "Asia/Manila", dateStyle: "medium", timeStyle: "short" });
  const ip = (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || "unknown";
  return sendMail(
    to,
    "5 wrong passwords in the Super Admin portal",
    `Someone typed a wrong password 5 times for your Super Admin account.

When: ${time(new Date())}
Internet address: ${ip}

Signing in is locked until ${time(new Date(until))}.

Was it you? Wait, then try again, or use "Forgot password?" in the portal.
Was it not you? They did not get in. Change your password to be safe.

Dina's Garments
`,
  );
}
