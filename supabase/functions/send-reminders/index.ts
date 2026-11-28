import { createClient } from "jsr:@supabase/supabase-js@2";
import * as webpush from "jsr:@negrel/webpush@0.5.0";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, GET, OPTIONS",
};

const DAY = 86400000;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json; charset=utf-8" },
  });
}

function cycleLabel(days: number): string {
  if (days % 30 === 0 && days >= 30) return `${days / 30}개월`;
  if (days % 7 === 0 && days >= 7) return `${days / 7}주`;
  return `${days}일`;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    return json(await runReminders(req));
  } catch (err) {
    console.error("send-reminders failed:", err);
    return json({ ok: false, error: err instanceof Error ? err.message : String(err) }, 500);
  }
});

async function runReminders(req: Request): Promise<Record<string, unknown>> {
  const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const vapidRaw = Deno.env.get("VAPID_KEYS");
  const contact = Deno.env.get("VAPID_CONTACT") ?? "mailto:homecare@example.com";
  const tzOffset = Number(Deno.env.get("TZ_OFFSET_MINUTES") ?? "540"); // KST
  const quietStart = Number(Deno.env.get("QUIET_START_HOUR") ?? "8");
  const quietEnd = Number(Deno.env.get("QUIET_END_HOUR") ?? "22");

  const params = new URL(req.url).searchParams;
  const force = params.get("force") === "1";
  const test = params.get("test") === "1";
  const dryRun = params.get("dry") === "1";

  if (!vapidRaw) throw new Error("VAPID_KEYS secret is not set");

  const supabase = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false },
  });

  const now = new Date();
  const local = new Date(now.getTime() + tzOffset * 60000);
  const hour = local.getUTCHours();
  const today = local.toISOString().slice(0, 10);
  const todayStart = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate());

  const { data: subs, error: subsError } = await supabase
    .from("push_subscriptions")
    .select("endpoint,p256dh,auth");

  if (subsError) throw subsError;

  const vapidKeys = await webpush.importVapidKeys(JSON.parse(vapidRaw));
  const appServer = await webpush.ApplicationServer.new({
    contactInformation: contact,
    vapidKeys,
  });

  const gone: string[] = [];

  async function sendToAll(payload: Record<string, unknown>): Promise<number> {
    let delivered = 0;
    for (const sub of subs ?? []) {
      try {
        const subscriber = appServer.subscribe({
          endpoint: sub.endpoint,
          keys: { p256dh: sub.p256dh, auth: sub.auth },
        });
        await subscriber.pushTextMessage(JSON.stringify(payload), {
          ttl: 3600,
          urgency: webpush.Urgency.High,
        });
        delivered++;
      } catch (err) {
        if (err instanceof webpush.PushMessageError && err.isGone()) {
          gone.push(sub.endpoint);
        } else {
          console.error("push failed:", sub.endpoint, String(err));
        }
      }
    }
    return delivered;
  }

  /* ── 테스트 발송 ─────────────────────────────────────── */
  if (test) {
    if (!subs || subs.length === 0) {
      return { ok: true, test: true, sent: 0, reason: "no-subscriptions" };
    }
    const sent = await sendToAll({
      title: "🏠 테스트 알림",
      body: "푸시 알림이 정상적으로 동작해요.",
      tag: "homecare-test",
      url: "./",
    });
    await cleanupGone(supabase, gone);
    return { ok: true, test: true, sent, subscriptions: subs.length };
  }

  /* ── 조용한 시간에는 보내지 않음 ─────────────────────── */
  if (!force && (hour < quietStart || hour >= quietEnd)) {
    return { ok: true, skipped: "quiet-hours", localHour: hour };
  }

  /* ── 주기가 돌아온 항목 계산 ─────────────────────────── */
  const { data: items, error: itemsError } = await supabase
    .from("care_items")
    .select("id,name,icon,cycle_days,last_done_at");

  if (itemsError) throw itemsError;

  const due = (items ?? []).flatMap((item) => {
    if (!item.last_done_at) return [];
    const last = new Date(item.last_done_at);
    if (Number.isNaN(last.getTime())) return [];

    const lastLocal = new Date(last.getTime() + tzOffset * 60000);
    const lastStart = Date.UTC(
      lastLocal.getUTCFullYear(),
      lastLocal.getUTCMonth(),
      lastLocal.getUTCDate(),
    );

    const cycle = Math.max(1, Number(item.cycle_days) || 1);
    const daysLeft = Math.round((lastStart + cycle * DAY - todayStart) / DAY);
    if (daysLeft > 0) return [];

    return [{ item, cycle, daysLeft }];
  });

  if (due.length === 0) {
    return { ok: true, sent: 0, due: 0, today };
  }

  /* ── 오늘 이미 보낸 항목 제외 ────────────────────────── */
  const { data: sentRows, error: logError } = await supabase
    .from("reminder_log")
    .select("item_id")
    .eq("sent_on", today);

  if (logError) throw logError;

  const alreadySent = new Set((sentRows ?? []).map((r: { item_id: string }) => r.item_id));
  const pending = due.filter((entry) => !alreadySent.has(entry.item.id));

  if (pending.length === 0) {
    return { ok: true, sent: 0, due: due.length, alreadySent: true, today };
  }

  if (!subs || subs.length === 0) {
    return { ok: true, sent: 0, due: due.length, reason: "no-subscriptions" };
  }

  if (dryRun) {
    return {
      ok: true,
      dryRun: true,
      today,
      due: due.map((entry) => entry.item.name),
      subscriptions: subs.length,
    };
  }

  /* ── 발송 ────────────────────────────────────────────── */
  let sent = 0;

  for (const { item, cycle, daysLeft } of pending) {
    const payload = {
      title: `${item.icon ?? "🔔"} ${item.name}`,
      body: daysLeft < 0
        ? `${-daysLeft}일 지났어요 · 주기 ${cycleLabel(cycle)}`
        : `오늘 마감 · 주기 ${cycleLabel(cycle)}`,
      tag: `homecare-${item.id}`,
      url: "./",
    };

    const delivered = await sendToAll(payload);

    if (delivered > 0) {
      await supabase
        .from("reminder_log")
        .upsert({ item_id: item.id, sent_on: today }, { onConflict: "item_id,sent_on" });
      sent++;
    }
  }

  await cleanupGone(supabase, gone);

  return {
    ok: true,
    sent,
    due: due.length,
    subscriptions: subs.length,
    removed: gone.length,
    today,
  };
}

async function cleanupGone(
  supabase: ReturnType<typeof createClient>,
  endpoints: string[],
): Promise<void> {
  if (endpoints.length === 0) return;
  await supabase.from("push_subscriptions").delete().in("endpoint", endpoints);
}
