// D-Garments System – server function "admin-accounts" (Sprint 1)
// Only the Super Admin may call it (checked on every call).
// Actions:
//   approve_request  { request_id, full_name? } -> creates an Employee account from a Sign-up
//                      request (full_name = the name approved in the Review window)
//   create_account   { full_name, email, mobile_no?, address?, role, worker_type?, job_role_id?,
//                      payment_pref?, gcash_no? }   -> creates an Employee or Admin account
//   delete_account   { profile_id }      -> deletes an account WITHOUT history
//   reset_password   { profile_id }      -> new temporary password for an Employee/Admin
// New accounts and reset_password get a TEMPORARY password (Ken, 2026-12-17):
// it is emailed through Ken's Gmail (secrets GMAIL_USER and GMAIL_APP_PASSWORD;
// skipped if not set), returned once so the portal can show it with a Copy
// button, and the account is marked must_change_password – the app then makes
// the person set their own password first. The old password stops working.
// The Supabase secret (service role) key exists only here, on the server.

import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2";
import nodemailer from "npm:nodemailer@6";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const json = (status: number, body: Record<string, unknown>) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

class Fail extends Error {
  constructor(public status: number, public code: string, message: string) { super(message); }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json(405, { code: "METHOD_NOT_ALLOWED", message: "Use POST." });

  const url = Deno.env.get("SUPABASE_URL")!;
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const authHeader = req.headers.get("Authorization") ?? "";

  // The caller's own client: every database rule (RLS) applies, and the audit
  // log records Ken as the person who did it.
  const asCaller = createClient(url, anonKey, {
    global: { headers: { Authorization: authHeader } },
    auth: { persistSession: false },
  });
  // Server-only client for sign-in accounts (auth users).
  const admin = createClient(url, serviceKey, { auth: { persistSession: false } });

  try {
    await requireSuperAdmin(asCaller);
    const body = await req.json().catch(() => ({}));
    switch (body.action) {
      case "approve_request":
        return json(200, await approveRequest(
          asCaller, admin, String(body.request_id ?? ""),
          typeof body.full_name === "string" ? body.full_name : undefined,
        ));
      case "create_account":
        return json(200, await createAccount(asCaller, admin, body));
      case "delete_account":
        return json(200, await deleteAccount(asCaller, admin, String(body.profile_id ?? "")));
      case "reset_password":
        return json(200, await resetPassword(asCaller, admin, String(body.profile_id ?? "")));
      default:
        throw new Fail(400, "UNKNOWN_ACTION", "Unknown action.");
    }
  } catch (e) {
    if (e instanceof Fail) {
      // Server-side failures are written to the function log (Supabase
      // dashboard -> Edge Functions -> Logs) so the cause can be found.
      if (e.status >= 500) console.error(e.code, e.message);
      return json(e.status, { code: e.code, message: e.message });
    }
    console.error(e);
    return json(500, { code: "SERVER_ERROR", message: "Something went wrong. Please try again." });
  }
});

async function requireSuperAdmin(asCaller: SupabaseClient) {
  const { data, error } = await asCaller.rpc("my_account_state");
  const row = Array.isArray(data) ? data[0] : data;
  if (error || row?.state !== "active" || row?.role !== "super_admin") {
    throw new Fail(403, "NOT_ALLOWED", "Only the Super Admin can manage accounts.");
  }
}

// A temporary password that follows Ken's rule (12+ characters, a capital and
// a special character): 14 characters, no look-alikes (0/O, 1/l/I), easy to
// type on a phone.
function temporaryPassword(): string {
  const upper = "ABCDEFGHJKLMNPQRSTUVWXYZ";
  const lower = "abcdefghijkmnpqrstuvwxyz";
  const digits = "23456789";
  const special = "!@#$%*?";
  const all = upper + lower + digits + special;
  const pick = (set: string) => {
    const n = new Uint32Array(1);
    crypto.getRandomValues(n);
    return set[n[0] % set.length];
  };
  const chars = [pick(upper), pick(lower), pick(digits), pick(special)];
  while (chars.length < 14) chars.push(pick(all));
  // Shuffle so the required kinds are not always in front.
  for (let i = chars.length - 1; i > 0; i--) {
    const n = new Uint32Array(1);
    crypto.getRandomValues(n);
    const j = n[0] % (i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join("");
}

type NewAccount = {
  full_name: string; email: string; mobile_no?: string | null; address?: string | null;
  role: "employee" | "admin"; worker_type?: "inside" | "outside" | null; job_role_id?: string | null;
  payment_pref?: "cash" | "gcash"; gcash_no?: string | null;
};

function clean(a: Partial<NewAccount>): NewAccount {
  const full_name = String(a.full_name ?? "").trim().replace(/\s+/g, " ");
  const email = String(a.email ?? "").trim().toLowerCase();
  const role = a.role === "admin" ? "admin" : "employee";
  if (full_name.length < 2) throw new Fail(400, "NAME_REQUIRED", "Enter the person's full name.");
  if (!/^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(email)) {
    throw new Fail(400, "EMAIL_INVALID", "Enter a valid Gmail address.");
  }
  if (role === "employee" && (!a.worker_type || !a.job_role_id)) {
    throw new Fail(400, "WORK_FIELDS_REQUIRED", "Employees need a worker type and a job role.");
  }
  const payment_pref = a.payment_pref === "gcash" ? "gcash" : "cash";
  const gcash_no = (a.gcash_no ?? "").toString().trim() || null;
  if (payment_pref === "gcash" && !gcash_no) {
    throw new Fail(400, "GCASH_NUMBER_REQUIRED", "Enter the GCash number or choose Cash.");
  }
  return {
    full_name, email, role, payment_pref, gcash_no,
    mobile_no: (a.mobile_no ?? "").toString().trim() || null,
    address: (a.address ?? "").toString().trim() || null,
    worker_type: role === "employee" ? a.worker_type! : null,
    job_role_id: role === "employee" ? a.job_role_id! : null,
  };
}

// Creates (or reuses) the sign-in account with a temporary password, and the
// profile. Returns the profile id and the temporary password.
async function registerPerson(asCaller: SupabaseClient, admin: SupabaseClient, p: NewAccount) {
  const password = temporaryPassword();
  const { data: existing } = await asCaller.from("profiles").select("id").eq("email", p.email).maybeSingle();
  if (existing) throw new Fail(409, "ALREADY_REGISTERED", "This Gmail already has an account.");

  // The email is marked confirmed, so the person's first "Sign in with Google"
  // with the same Gmail links to this account automatically.
  let userId: string | null = null;
  let created = false;
  const res = await admin.auth.admin.createUser({
    email: p.email, password, email_confirm: true, user_metadata: { full_name: p.full_name },
  });
  if (res.data?.user) {
    userId = res.data.user.id;
    created = true;
  } else {
    // Someone may have tried Google sign-in before being registered: reuse that account.
    const { data: found, error: findError } = await admin.rpc("admin_find_auth_user", { p_email: p.email });
    if (findError) console.error("admin_find_auth_user failed", findError);
    if (!found) throw new Fail(500, "AUTH_CREATE_FAILED", res.error?.message ?? "Could not create the sign-in account.");
    userId = found as string;
    const { error: pwError } = await admin.auth.admin.updateUserById(userId, { password });
    if (pwError) throw new Fail(500, "PASSWORD_SET_FAILED", pwError.message);
  }

  const { error } = await asCaller.from("profiles").insert({
    id: userId, username: p.full_name, full_name: p.full_name, email: p.email, role: p.role,
    worker_type: p.worker_type, job_role_id: p.job_role_id, mobile_no: p.mobile_no,
    address: p.address, payment_pref: p.payment_pref, gcash_no: p.gcash_no,
    must_change_password: true,
  });
  if (error) {
    if (created) await admin.auth.admin.deleteUser(userId);
    if (error.code === "23505") {
      // Say WHICH one clashes (Ken's test S1-11: the request used his own name).
      if (`${error.message} ${error.details ?? ""}`.includes("username")) {
        throw new Fail(409, "NAME_TAKEN", `Another account already has the name "${p.full_name}".`);
      }
      throw new Fail(409, "DUPLICATE", "That Gmail is already used by another account.");
    }
    throw new Fail(400, "PROFILE_INVALID", error.message);
  }
  return { profileId: userId as string, password };
}

// fullName: the name the Super Admin approved with – names must be unique
// (Ken, 2026-12-17), so he may change it in the Review window
// (e.g. add a middle initial). Defaults to the name in the request.
async function approveRequest(
  asCaller: SupabaseClient, admin: SupabaseClient, requestId: string, fullName?: string,
) {
  const { data: r, error } = await asCaller.from("registration_requests")
    .select("id, status, full_name, email, mobile_no, address, worker_type, job_role_id")
    .eq("id", requestId).maybeSingle();
  if (error || !r) throw new Fail(404, "REQUEST_NOT_FOUND", "This sign-up request no longer exists.");
  if (r.status !== "pending") throw new Fail(409, "REQUEST_NOT_PENDING", "Only pending requests can be approved.");

  const person = clean({
    ...r, full_name: fullName?.trim() ? fullName : r.full_name, role: "employee", payment_pref: "cash",
  });
  const { profileId, password } = await registerPerson(asCaller, admin, person);
  const { error: upd } = await asCaller.from("registration_requests")
    .update({ status: "approved", profile_id: profileId, full_name: person.full_name }).eq("id", requestId);
  if (upd) console.error("request status update failed", upd);
  const emailSent = await sendPasswordEmail(person.email, person.full_name, password, "new");
  return { ok: true, profile_id: profileId, email_sent: emailSent, password };
}

async function createAccount(asCaller: SupabaseClient, admin: SupabaseClient, body: Partial<NewAccount>) {
  const person = clean(body);
  const { profileId, password } = await registerPerson(asCaller, admin, person);
  const emailSent = await sendPasswordEmail(person.email, person.full_name, password, "new");
  return { ok: true, profile_id: profileId, email_sent: emailSent, password };
}

// "Generate password" in the portal: a new temporary password for an Employee
// or Admin (e.g. they forgot theirs). The old password stops working at once.
async function resetPassword(asCaller: SupabaseClient, admin: SupabaseClient, profileId: string) {
  const { data: me } = await asCaller.auth.getUser();
  if (me?.user?.id === profileId) {
    throw new Fail(400, "CANNOT_RESET_SELF", "Change your own password with Forgot password on the sign-in page.");
  }
  const { data: p } = await asCaller.from("profiles")
    .select("id, role, full_name, email").eq("id", profileId).maybeSingle();
  if (!p) throw new Fail(404, "ACCOUNT_NOT_FOUND", "This account no longer exists.");
  if (p.role === "super_admin") {
    throw new Fail(400, "CANNOT_RESET_SUPER_ADMIN", "The Super Admin password cannot be changed here.");
  }
  const password = temporaryPassword();
  const { error } = await admin.auth.admin.updateUserById(profileId, { password });
  if (error) throw new Fail(500, "PASSWORD_SET_FAILED", error.message);
  const { error: mark } = await admin.from("profiles")
    .update({ must_change_password: true }).eq("id", profileId);
  if (mark) console.error("must_change_password mark failed", mark);
  const emailSent = await sendPasswordEmail(p.email, p.full_name, password, "reset");
  return { ok: true, email_sent: emailSent, password };
}

async function deleteAccount(asCaller: SupabaseClient, admin: SupabaseClient, profileId: string) {
  const { data: me } = await asCaller.auth.getUser();
  if (me?.user?.id === profileId) throw new Fail(400, "CANNOT_DELETE_SELF", "You cannot delete your own account.");
  const { data: p } = await asCaller.from("profiles").select("id, role").eq("id", profileId).maybeSingle();
  if (!p) throw new Fail(404, "ACCOUNT_NOT_FOUND", "This account no longer exists.");
  if (p.role === "super_admin") throw new Fail(400, "CANNOT_DELETE_SUPER_ADMIN", "The Super Admin account cannot be deleted.");

  const { data: hasHistory, error } = await asCaller.rpc("account_has_history", { p_profile_id: profileId });
  if (error) throw new Fail(500, "CHECK_FAILED", error.message);
  if (hasHistory) {
    throw new Fail(409, "HAS_HISTORY",
      "This account has output or payment history, so it cannot be deleted. Deactivate it instead.");
  }
  await admin.from("registration_requests").update({ profile_id: null }).eq("profile_id", profileId);
  const { error: delP } = await admin.from("profiles").delete().eq("id", profileId);
  if (delP) {
    throw new Fail(409, "HAS_HISTORY",
      "This account is still linked to other records, so it cannot be deleted. Deactivate it instead.");
  }
  await admin.auth.admin.deleteUser(profileId);
  return { ok: true };
}

async function sendPasswordEmail(
  to: string, name: string, password: string, kind: "new" | "reset",
): Promise<boolean> {
  const user = Deno.env.get("GMAIL_USER")?.trim();
  const pass = Deno.env.get("GMAIL_APP_PASSWORD")?.replace(/\s+/g, "");
  if (!user || !pass) {
    console.error("email skipped: GMAIL_USER or GMAIL_APP_PASSWORD secret is missing");
    return false;
  }
  const isNew = kind === "new";
  try {
    const transport = nodemailer.createTransport({
      host: "smtp.gmail.com", port: 465, secure: true, auth: { user, pass },
    });
    const info = await transport.sendMail({
      from: `Dina's Garments <${user}>`,
      to,
      subject: isNew
        ? "Your Dina's Garments account is ready / Handa na ang iyong account"
        : "Your new Dina's Garments password / Ang bago mong password",
      text:
`Hi ${name},

${isNew ? "Your Dina's Garments account is ready." : "The Super Admin made a new password for your Dina's Garments account. Your old password no longer works."}

Sign in to the Dina's Garments app with:
  Email: ${to}
  Temporary password: ${password}

The app will ask you to make your own password right after you sign in. After that, this temporary password stops working.
You can also tap "Sign in with Google" and choose this Gmail.
Do not share this email with anyone.

---

Kumusta ${name},

${isNew ? "Handa na ang iyong account sa Dina's Garments." : "Gumawa ang Super Admin ng bagong password para sa iyong account sa Dina's Garments. Hindi na gumagana ang dati mong password."}

Mag-sign in sa Dina's Garments app gamit ang:
  Email: ${to}
  Pansamantalang password: ${password}

Hihilingin ng app na gumawa ka ng sarili mong password pagka-sign in mo. Pagkatapos noon, hindi na gagana ang pansamantalang password na ito.
Puwede ka ring pumindot ng "Mag-sign in gamit ang Google" at piliin ang Gmail na ito.
Huwag ibahagi ang email na ito kaninuman.
`,
    });
    // Logged every time so a missing email can be traced (Ken, 2026-12-17).
    // Never log the password itself.
    console.log("email sent", JSON.stringify({
      kind, to, accepted: info.accepted, rejected: info.rejected,
      response: info.response, messageId: info.messageId,
    }));
    if ((info.rejected ?? []).length > 0) return false;
    return true;
  } catch (e) {
    console.error("email failed", String(e), (e as { code?: string })?.code ?? "");
    return false;
  }
}
