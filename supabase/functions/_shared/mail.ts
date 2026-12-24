// Sends one plain-text email through Ken's Gmail (secrets GMAIL_USER and
// GMAIL_APP_PASSWORD). Never throws; false = not sent. The log never shows
// who the email was for.
import nodemailer from "npm:nodemailer@11.1.0";

export async function sendMail(to: string, subject: string, text: string): Promise<boolean> {
  const user = Deno.env.get("GMAIL_USER")?.trim();
  const pass = Deno.env.get("GMAIL_APP_PASSWORD")?.replace(/\s+/g, "");
  if (!user || !pass) {
    console.error("email skipped: GMAIL_USER or GMAIL_APP_PASSWORD secret is missing");
    return false;
  }
  try {
    const transport = nodemailer.createTransport({
      host: "smtp.gmail.com", port: 465, secure: true, auth: { user, pass },
    });
    const info = await transport.sendMail({ from: `Dina's Garments <${user}>`, to, subject, text });
    // Enough to trace a missing email (Ken, 2026-12-17), without the address.
    console.log("email", JSON.stringify({ messageId: info.messageId, rejected: (info.rejected ?? []).length }));
    return (info.rejected ?? []).length === 0;
  } catch (e) {
    console.error("email failed", (e as { code?: string })?.code ?? "unknown");
    return false;
  }
}
