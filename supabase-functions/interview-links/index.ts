// =========================================
// JORDAN OLDTIMERS HOCKEY LEAGUE
// Download links for the post-game interview clips
// =========================================
//
// The interview clips sit in the private "interviews" storage bucket.
// The Monday report task needs to listen to them, so the database
// (private.interview_links, supabase-migrations/016_post_game_interviews.sql)
// asks this function for one-hour download links.
//
// Like send-recap-email, it is never called from the website: the
// database proves who it is with the shared secret in the locked
// app_config table, which is why "verify JWT" is OFF for this function.
//
// Body: { "items": [ { "id": 12, "path": "<user id>/2026-12-06/....webm" }, ... ] }
// Answer: { "links": [ { "id": 12, "url": "https://..." }, ... ] }

import { createClient } from "jsr:@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function sameText(a: string, b: string) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") return json({ error: "POST only" }, 405);

  const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY);

  const { data: secretRow } = await admin
    .from("app_config")
    .select("value")
    .eq("key", "recap_email_secret")
    .maybeSingle();

  const given = req.headers.get("x-recap-secret") || "";
  if (!secretRow?.value || !sameText(given, secretRow.value)) {
    return json({ error: "Not allowed" }, 401);
  }

  let body: any = {};
  try {
    body = await req.json();
  } catch (_) {
    return json({ error: "Bad request" }, 400);
  }

  const items = Array.isArray(body.items) ? body.items.slice(0, 200) : [];
  const links: { id: number; url: string | null; error?: string }[] = [];

  for (const item of items) {
    const path = String(item?.path || "");
    if (!path || path.includes("..")) {
      links.push({ id: item?.id, url: null, error: "bad path" });
      continue;
    }
    const { data, error } = await admin.storage.from("interviews").createSignedUrl(path, 3600);
    links.push({ id: item?.id, url: data?.signedUrl ?? null, ...(error ? { error: error.message } : {}) });
  }

  return json({ links });
});
