// JORDAN OLDTIMERS HOCKEY LEAGUE
// Arnie's holiday message email (link to holiday.html).
//
// A one-off sibling of send-recap-email, with the same locks: only the
// database can call it (shared secret in app_config, so verify JWT is OFF),
// "test" goes to one league admin, "all" needs approved_by and
// app_config.recap_email_all_enabled = 'true', skips opt-outs, and never
// sends to the same person twice. Sends are logged in recap_email_sends
// under the message's own date, 2026-12-25.

import { createClient } from "jsr:@supabase/supabase-js@2";

const SITE = "https://jordanohl.ca";
const PAGE = `${SITE}/holiday.html`;
const DATE = "2026-12-25";
const ENDS = Date.parse("2027-01-09T00:00:00-05:00");
const SUBJECT = "Merry Christmas from Arnie (and a little something for every team)";
const INTRO = "Arnie's got his Santa hat, he's got his eggnog, and he's got a little something for every team. A minute and a bit of chirps, and a thank you for the great times.";
const FOOT = "You're getting this because you're on a JOHL roster this season. Arnie Jordan is a made-up character, written and voiced by computer for a laugh. Don't want these? Reply to this email and we'll take you off the list.";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

function sameText(a: string, b: string) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

const HTML = `<!DOCTYPE html>
<html lang="en"><body style="margin:0;padding:0;background:#eef2f6;">
<div style="display:none;max-height:0;overflow:hidden;">A Santa hat, a mug of eggnog, and a chirp for every team. Press play.</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#eef2f6;"><tr><td align="center" style="padding:24px 12px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:10px;overflow:hidden;font-family:Arial,Helvetica,sans-serif;">
<tr><td style="background:#071a2b;padding:18px 24px;color:#ffffff;"><div style="font-size:12px;letter-spacing:2px;color:#9fb6cc;">JORDAN OLDTIMERS HOCKEY LEAGUE</div><div style="font-size:22px;font-weight:700;margin-top:4px;">Merry Christmas from Arnie</div></td></tr>
<tr><td style="border-top:4px solid #c8102e;padding:0;line-height:0;"><a href="${PAGE}"><img src="${SITE}/holiday/share.jpg" width="560" alt="Arnie Jordan in a Santa hat at Jordan Arena" style="display:block;width:100%;max-width:560px;height:auto;border:0;"></a></td></tr>
<tr><td style="padding:24px;"><p style="margin:0 0 22px;font-size:16px;line-height:1.6;color:#2b3b4d;">${INTRO}</p>
<table role="presentation" cellpadding="0" cellspacing="0" align="center"><tr><td style="background:#c8102e;border-radius:6px;"><a href="${PAGE}" style="display:inline-block;padding:14px 28px;font-size:16px;font-weight:700;color:#ffffff;text-decoration:none;">&#9654;&nbsp; Watch Arnie's message</a></td></tr></table>
<p style="margin:22px 0 0;font-size:13px;line-height:1.5;color:#6b7a8a;text-align:center;">It's up on the league website until January 8.</p></td></tr>
<tr><td style="background:#f6f8fa;padding:16px 24px;font-size:12px;line-height:1.5;color:#6b7a8a;">${FOOT}</td></tr>
</table></td></tr></table></body></html>`;

const TEXT = `Merry Christmas from Arnie\n\n${INTRO}\n\nWatch Arnie's message: ${PAGE}\n\nIt's up on the league website until January 8.\n\n${FOOT}`;

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

  const { data: rows, error: configError } = await admin.from("app_config").select("key, value");
  if (configError) return json({ error: "Couldn't read the settings" }, 500);
  const config: Record<string, string> = {};
  for (const row of rows || []) config[row.key] = row.value;
  const given = req.headers.get("x-recap-secret") || "";
  if (!config.recap_email_secret || !sameText(given, config.recap_email_secret)) return json({ error: "Not allowed" }, 401);

  try {
    const body = await req.json().catch(() => ({}));
    const mode = String(body.mode || "");
    if (mode !== "test" && mode !== "all") return json({ error: "mode must be test or all" }, 400);
    if (Date.now() >= ENDS) return json({ error: "The holiday message has come down" }, 409);
    const key = Deno.env.get("RESEND_API_KEY") || "";
    if (!key || !config.recap_email_from) return json({ error: "Email isn't set up" }, 500);
    const page = await fetch(`${PAGE}?t=${Date.now()}`);
    await page.body?.cancel();
    if (!page.ok) return json({ error: `holiday.html isn't on the site yet (${page.status})` }, 409);

    let recipients: string[] = [];
    let approvedBy = "";
    const already = new Set<string>();

    if (mode === "test") {
      const to = String(body.to || "").trim().toLowerCase();
      const { data: admins } = await admin.from("profiles").select("id").eq("is_admin", true);
      const allowed: string[] = [];
      for (const profile of admins || []) {
        const { data } = await admin.auth.admin.getUserById(profile.id);
        if (data?.user?.email) allowed.push(data.user.email.toLowerCase());
      }
      if (!allowed.includes(to)) return json({ error: "Test emails only go to a league admin's own address" }, 403);
      recipients = [to];
    } else {
      if (config.recap_email_all_enabled !== "true") return json({ error: "Sending to the whole league is switched off" }, 403);
      approvedBy = String(body.approved_by || "").trim();
      if (!approvedBy) return json({ error: "Say who in the league approved it (approved_by)" }, 403);

      const { data: earlier, error: earlierError } = await admin.from("recap_email_sends").select("detail").eq("recap_date", DATE).eq("mode", "all");
      if (earlierError) throw earlierError;
      for (const row of earlier || []) for (const e of row.detail?.sent_to || []) already.add(String(e).toLowerCase());

      const { data: optOuts, error: optError } = await admin.from("recap_email_optouts").select("email");
      if (optError) throw optError;
      const skip = new Set((optOuts || []).map((r: any) => String(r.email).trim().toLowerCase()));
      const { data: players, error: playersError } = await admin.from("players").select("email, seasons!inner(active)").eq("seasons.active", true).not("email", "is", null);
      if (playersError) throw playersError;

      const seen = new Set<string>();
      const list = [...(players || []).map((p: any) => p.email), ...String(config.recap_email_extra_recipients || "").split(",")];
      for (const raw of list) {
        const e = String(raw || "").trim().toLowerCase();
        if (!e.includes("@") || seen.has(e) || skip.has(e)) continue;
        seen.add(e);
        if (!already.has(e)) recipients.push(e);
      }
      if (!recipients.length) return json({ error: `Nobody left to send to (${already.size} already have it)` }, 409);
    }

    const subject = mode === "test" ? `[TEST] ${SUBJECT}` : SUBJECT;
    const reply = config.recap_email_reply_to;
    const message = (to: string) => ({
      from: config.recap_email_from,
      to: [to],
      ...(reply ? { reply_to: reply, headers: { "List-Unsubscribe": `<mailto:${reply}?subject=Unsubscribe%20from%20the%20Rinkside%20Report>` } } : {}),
      subject,
      html: HTML,
      text: TEXT,
    });

    const sentTo: string[] = [];
    const errors: unknown[] = [];
    for (let i = 0; i < recipients.length; i += 50) {
      if (i > 0) await new Promise((r) => setTimeout(r, 700));
      const chunk = recipients.slice(i, i + 50);
      const res = await fetch("https://api.resend.com/emails/batch", {
        method: "POST",
        headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
        body: JSON.stringify(chunk.map(message)),
      });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) { errors.push({ status: res.status, message: payload.message || "send failed", recipients: chunk.length }); break; }
      sentTo.push(...chunk);
    }

    const ok = !errors.length;
    const { error: logError } = await admin.from("recap_email_sends").insert({
      recap_date: DATE, mode, recipient_count: sentTo.length, ok,
      detail: { subject, intended: recipients.length, errors, ...(mode === "all" ? { approved_by: approvedBy, sent_to: sentTo } : {}) },
    });
    return json({ ok, mode, subject, sent: sentTo.length, remaining: recipients.length - sentTo.length, log_saved: !logError, errors }, ok ? 200 : 502);
  } catch (err) {
    return json({ error: String((err as any)?.message || err) }, 500);
  }
});

