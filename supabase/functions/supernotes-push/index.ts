// Super Notes: gửi thông báo đẩy (Web Push) khi được giao việc, thẻ bị chuyển/sửa,
// được chia sẻ bảng hoặc ghi chú, và nhắc hạn lúc 8 giờ sáng.
// Được gọi từ trigger trong Postgres (pg_net) với header x-sn-hook; không gọi trực tiếp từ app.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.45.4";
import webpush from "npm:web-push@3.6.7";

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false },
});
let cfg: Record<string, string> | null = null;

type Msg = { to: string[]; title: string; body: string; url: string; tag: string };

function vnDate(offsetDays = 0) {
  const d = new Date(Date.now() + 7 * 3600_000 + offsetDays * 86400_000);
  return d.toISOString().slice(0, 10);
}
async function members() {
  const { data } = await db.from("supernotes_members").select("email,display_name");
  return (data ?? []) as { email: string; display_name: string | null }[];
}
const nameOf = (ms: { email: string; display_name: string | null }[], e: string) =>
  ms.find((m) => m.email === e)?.display_name || e;

async function build(p: Record<string, unknown>): Promise<Msg[]> {
  const ms = await members();
  const actor = String(p.actor ?? "");
  const who = actor ? nameOf(ms, actor) : "Ai đó";
  if (p.type === "assigned" || p.type === "moved" || p.type === "edited") {
    const { data: c } = await db.from("supernotes_cards").select("*").eq("id", p.card_id).single();
    if (!c || c.deleted || !c.assignee_email) return [];
    const { data: b } = await db.from("supernotes_boards").select("title,columns").eq("id", c.board_id).single();
    const col = (b?.columns ?? []).find((x: { id: string }) => x.id === c.column_id)?.name ?? "";
    const where = b?.title ? ` · ${b.title}` : "";
    const body =
      p.type === "assigned" ? `${who} giao cho bạn: ${c.title}${where}`
      : p.type === "moved" ? `${who} chuyển “${c.title}” sang ${col}${where}`
      : `${who} cập nhật “${c.title}”${where}`;
    const title = p.type === "assigned" ? "Việc mới được giao" : p.type === "moved" ? "Thẻ được chuyển cột" : "Thẻ được cập nhật";
    return [{ to: [c.assignee_email], title, body, url: "./?view=kanban", tag: "card-" + c.id }];
  }
  if (p.type === "board_shared") {
    const { data: b } = await db.from("supernotes_boards").select("title,owner_name").eq("id", p.board_id).single();
    if (!b) return [];
    const to = p.to === "all" ? ms.map((m) => m.email) : (p.to as string[]);
    return [{ to, title: "Bảng công việc được chia sẻ", body: `${b.owner_name || who} chia sẻ bảng “${b.title}” với bạn`, url: "./?view=kanban", tag: "board-" + p.board_id }];
  }
  if (p.type === "note_shared") {
    const { data: n } = await db.from("supernotes_notes").select("title,owner_name").eq("owner", p.owner).eq("id", p.note_id).single();
    if (!n) return [];
    return [{ to: ms.map((m) => m.email), title: "Ghi chú được chia sẻ", body: `${n.owner_name || who} chia sẻ: ${n.title || "Ghi chú không tiêu đề"}`, url: "./?view=shared", tag: "note-" + p.note_id }];
  }
  if (p.type === "due") {
    const today = vnDate(0), tomorrow = vnDate(1);
    const { data: cards } = await db.from("supernotes_cards").select("title,assignee_email,due_date,column_id,board_id")
      .eq("deleted", false).not("assignee_email", "is", null).in("due_date", [today, tomorrow]);
    const { data: boards } = await db.from("supernotes_boards").select("id,columns,deleted");
    const done = new Map((boards ?? []).map((b) => [b.id, b.deleted ? "*" : (b.columns?.at(-1)?.id ?? "")]));
    const per = new Map<string, { today: string[]; tomorrow: string[] }>();
    for (const c of cards ?? []) {
      const last = done.get(c.board_id);
      if (last === undefined || last === "*" || c.column_id === last) continue; // bảng đã xoá hoặc thẻ đã xong
      const e = per.get(c.assignee_email) ?? { today: [], tomorrow: [] };
      (c.due_date === today ? e.today : e.tomorrow).push(c.title);
      per.set(c.assignee_email, e);
    }
    return [...per].map(([email, e]) => ({
      to: [email], title: e.today.length ? `Hôm nay đến hạn: ${e.today.length} việc` : `Ngày mai đến hạn: ${e.tomorrow.length} việc`,
      body: [...e.today.map((t) => "• " + t), ...e.tomorrow.map((t) => "• (mai) " + t)].join("\n"),
      url: "./?view=kanban", tag: "due-" + today,
    }));
  }
  return [];
}

Deno.serve(async (req) => {
  if (!cfg) {
    const { data, error } = await db.rpc("supernotes_push_config");
    if (error) return new Response(JSON.stringify({ error: error.message }), { status: 500 });
    cfg = data as Record<string, string>;
    webpush.setVapidDetails("https://supernotes-liart.vercel.app", cfg.supernotes_vapid_public, cfg.supernotes_vapid_private);
  }
  if (req.headers.get("x-sn-hook") !== cfg.supernotes_hook_secret) return new Response("forbidden", { status: 403 });
  const p = await req.json().catch(() => ({}));
  const actor = String(p.actor ?? "");
  const msgs = await build(p);
  let sent = 0, removed = 0, failed = 0;
  for (const m of msgs) {
    const to = [...new Set(m.to)].filter((e) => e && e !== actor); // không báo cho chính người thao tác
    if (!to.length) continue;
    const { data: subs } = await db.from("supernotes_push_subs").select("*").in("email", to);
    for (const s of subs ?? []) {
      try {
        await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
          JSON.stringify({ title: m.title, body: m.body, url: m.url, tag: m.tag }), { TTL: 86400 });
        sent++;
      } catch (e) {
        const code = (e as { statusCode?: number }).statusCode;
        if (code === 404 || code === 410) { await db.from("supernotes_push_subs").delete().eq("endpoint", s.endpoint); removed++; }
        else { failed++; console.error("push failed", code, (e as Error).message); }
      }
    }
  }
  return new Response(JSON.stringify({ type: p.type, messages: msgs.length, sent, removed, failed }), { headers: { "Content-Type": "application/json" } });
});
