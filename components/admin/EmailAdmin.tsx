"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;

async function api(path: string, init?: { method?: string; body?: unknown }): Promise<Any> {
  const res = await fetch(`/api/v1${path}`, {
    method: init?.method ?? "GET",
    headers: init?.body !== undefined ? { "content-type": "application/json" } : undefined,
    body: init?.body !== undefined ? JSON.stringify(init.body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json?.error?.message ?? `Request failed (${res.status})`);
  return json;
}

const input =
  "w-full rounded-lg border border-white/15 bg-black/40 px-3 py-2 text-sm text-white placeholder:text-white/35 outline-none focus:border-[var(--dp-accent)]";
const label = "mb-1 block text-xs text-[var(--dp-muted)]";
const card = "rounded-xl border border-white/10 bg-white/[0.03] p-4";
const btn = "rounded-lg border border-white/15 px-3 py-2 text-sm text-white/85 hover:bg-white/10 disabled:opacity-40";
const primary = "rounded-lg bg-[var(--dp-accent)] px-4 py-2 text-sm font-semibold text-white hover:opacity-90 disabled:opacity-40";
const danger = "rounded-lg border border-red-400/30 px-3 py-2 text-sm text-red-300 hover:bg-red-500/10 disabled:opacity-40";

const TABS = [
  ["campaigns", "Campaigns"],
  ["contacts", "Contacts"],
  ["segments", "Segments"],
  ["designs", "Designs"],
  ["api", "API & MCP"],
  ["settings", "Settings"],
] as const;
type Tab = (typeof TABS)[number][0];

const STATUS_STYLE: Record<string, string> = {
  draft: "bg-white/10 text-white/70",
  pending_approval: "bg-amber-400/20 text-amber-200",
  scheduled: "bg-sky-400/20 text-sky-200",
  sending: "bg-violet-400/25 text-violet-100",
  sent: "bg-emerald-400/20 text-emerald-200",
  canceled: "bg-white/10 text-white/50",
  failed: "bg-red-400/20 text-red-200",
  subscribed: "bg-emerald-400/20 text-emerald-200",
  unsubscribed: "bg-white/10 text-white/55",
  bounced: "bg-red-400/20 text-red-200",
  complained: "bg-red-400/20 text-red-200",
};
const Badge = ({ s }: { s: string }) => (
  <span className={`inline-block whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-medium ${STATUS_STYLE[s] ?? "bg-white/10 text-white/70"}`}>
    {s.replace("_", " ")}
  </span>
);
const fmtDate = (s: string | null) => (s ? new Date(s).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "—");

function useNotice() {
  const [notice, setNotice] = useState<{ kind: "ok" | "err"; text: string } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const say = useCallback((kind: "ok" | "err", text: string) => {
    setNotice({ kind, text });
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setNotice(null), 6000);
  }, []);
  return { notice, say };
}

export function EmailAdmin() {
  const router = useRouter();
  const sp = useSearchParams();
  const tab = (TABS.some(([t]) => t === sp.get("tab")) ? sp.get("tab") : sp.get("campaign") ? "campaigns" : "campaigns") as Tab;
  const { notice, say } = useNotice();
  const [overview, setOverview] = useState<Any>(null);
  const [account, setAccount] = useState<Any>(null);

  const refreshHeader = useCallback(() => {
    api("/stats/overview?days=30").then(setOverview).catch(() => null);
    api("/account").then(setAccount).catch(() => null);
  }, []);
  useEffect(refreshHeader, [refreshHeader]);

  const go = (t: Tab) => router.replace(`/admin/email?tab=${t}`);
  const run = useCallback(
    async (fn: () => Promise<unknown>, ok?: string) => {
      try {
        await fn();
        if (ok) say("ok", ok);
        return true;
      } catch (e) {
        say("err", e instanceof Error ? e.message : "Something went wrong");
        return false;
      }
    },
    [say],
  );

  const stats: [string, string][] = overview
    ? [
        ["Subscribers", overview.contacts.subscribed.toLocaleString()],
        ["New · 30 days", `+${overview.contacts.new_in_window.toLocaleString()}`],
        ["Unsubscribed · 30 days", overview.contacts.unsubscribed_in_window.toLocaleString()],
        ["Avg. open rate", `${overview.averages.open_rate}%`],
        ["Avg. click rate", `${overview.averages.click_rate}%`],
        ["Active · 30 days", overview.engagement.active_last_30_days.toLocaleString()],
      ]
    : [];

  return (
    <main className="mx-auto max-w-6xl px-3 py-10 pb-24 sm:px-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="font-[family-name:var(--font-syne)] text-2xl font-bold text-white">Email</h1>
        <div className="flex flex-wrap gap-4 text-sm">
          <Link href="/admin/panel" className="text-[var(--dp-muted)] hover:text-white">Media &amp; copy</Link>
          <Link href="/admin/funnel" className="text-[var(--dp-muted)] hover:text-white">Funnel</Link>
          <Link href="/admin/utm" className="text-[var(--dp-muted)] hover:text-white">UTM links</Link>
        </div>
      </div>

      {account && !account.sending.ready ? (
        <div className="mt-5 rounded-xl border border-amber-400/30 bg-amber-400/10 p-3 text-sm text-amber-100">
          Sending is not configured yet: {account.sending.problem}{" "}
          <button className="underline" onClick={() => go("settings")}>Open settings</button>
        </div>
      ) : null}
      {account?.sending.provider === "dry-run" ? (
        <div className="mt-3 rounded-xl border border-sky-400/30 bg-sky-400/10 p-3 text-sm text-sky-100">
          Dry-run mode (EMAIL_DRY_RUN=1): emails are logged on the server, not delivered.
        </div>
      ) : null}

      <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {stats.map(([k, v]) => (
          <div key={k} className={card}>
            <div className="text-[11px] uppercase tracking-wider text-[var(--dp-muted)]">{k}</div>
            <div className="mt-1 font-[family-name:var(--font-syne)] text-xl font-bold text-white">{v}</div>
          </div>
        ))}
      </div>

      <div className="mt-8 flex flex-wrap gap-1 border-b border-white/10">
        {TABS.map(([id, name]) => (
          <button
            key={id}
            onClick={() => go(id)}
            className={`-mb-px border-b-2 px-4 py-2.5 text-sm ${tab === id ? "border-[var(--dp-accent)] text-white" : "border-transparent text-[var(--dp-muted)] hover:text-white"}`}
          >
            {name}
          </button>
        ))}
      </div>

      {notice ? (
        <div className={`mt-4 rounded-lg px-3 py-2 text-sm ${notice.kind === "ok" ? "bg-emerald-500/15 text-emerald-200" : "bg-red-500/15 text-red-200"}`}>
          {notice.text}
        </div>
      ) : null}

      <div className="mt-6">
        {tab === "campaigns" ? <Campaigns run={run} say={say} refreshHeader={refreshHeader} initial={sp.get("campaign")} newDesign={sp.get("design")} /> : null}
        {tab === "contacts" ? <Contacts run={run} say={say} refreshHeader={refreshHeader} /> : null}
        {tab === "segments" ? <Segments run={run} /> : null}
        {tab === "designs" ? <Designs run={run} /> : null}
        {tab === "api" ? <ApiKeys run={run} /> : null}
        {tab === "settings" ? <Settings run={run} refreshHeader={refreshHeader} /> : null}
      </div>
    </main>
  );
}

type Run = (fn: () => Promise<unknown>, ok?: string) => Promise<boolean>;

// ───────────────────────── Campaigns ─────────────────────────

function Campaigns({
  run,
  say,
  refreshHeader,
  initial,
  newDesign,
}: {
  run: Run;
  say: (k: "ok" | "err", t: string) => void;
  refreshHeader: () => void;
  initial: string | null;
  newDesign: string | null;
}) {
  const [list, setList] = useState<Any[]>([]);
  const [openId, setOpenId] = useState<string | null>(initial);
  const [detail, setDetail] = useState<Any>(null);
  const [designs, setDesigns] = useState<Any[]>([]);
  const [segments, setSegments] = useState<Any[]>([]);
  const [form, setForm] = useState<Any>({});
  const [busy, setBusy] = useState(false);
  const [testTo, setTestTo] = useState("");
  const [when, setWhen] = useState("");
  const created = useRef(false);

  const load = useCallback(() => api("/campaigns?limit=100").then((r) => setList(r.campaigns)).catch(() => null), []);
  useEffect(() => {
    load();
    api("/designs?limit=100").then((r) => setDesigns(r.designs)).catch(() => null);
    api("/segments").then((r) => setSegments(r.segments)).catch(() => null);
  }, [load]);

  const loadDetail = useCallback(async (id: string) => {
    const d = await api(`/campaigns/${id}`);
    setDetail(d);
    setForm({
      name: d.campaign.name,
      subject: d.campaign.subject,
      preheader: d.campaign.preheader,
      design_id: d.campaign.design_id ?? "",
      segment_id: d.campaign.segment_id ?? "",
      from_name: d.campaign.from_name ?? "",
      reply_to: d.campaign.reply_to ?? "",
      notes: d.campaign.notes ?? "",
    });
    return d;
  }, []);

  useEffect(() => {
    if (openId) loadDetail(openId).catch(() => setOpenId(null));
    else setDetail(null);
  }, [openId, loadDetail]);

  // Arriving from the composer with ?design=… starts a draft around that design.
  useEffect(() => {
    if (!newDesign || created.current) return;
    created.current = true;
    api("/campaigns", { method: "POST", body: { name: "New campaign", design_id: newDesign } })
      .then((r) => {
        setOpenId(r.campaign.id);
        load();
      })
      .catch(() => null);
  }, [newDesign, load]);

  // While a campaign is sending, keep the queue moving and the numbers fresh.
  const status = detail?.campaign.status;
  useEffect(() => {
    if (status !== "sending" || !openId) return;
    let stop = false;
    (async () => {
      while (!stop) {
        const r = await api("/queue/process", { method: "POST", body: {} }).catch(() => null);
        if (stop) break;
        await loadDetail(openId).catch(() => null);
        if (!r || r.remaining === 0) break;
      }
      load();
      refreshHeader();
    })();
    return () => {
      stop = true;
    };
  }, [status, openId, loadDetail, load, refreshHeader]);

  const act = async (fn: () => Promise<unknown>, ok?: string) => {
    setBusy(true);
    const good = await run(fn, ok);
    if (openId) await loadDetail(openId).catch(() => null);
    await load();
    refreshHeader();
    setBusy(false);
    return good;
  };

  const c = detail?.campaign;
  const draft = c?.status === "draft";
  const dirty =
    c &&
    (form.name !== c.name ||
      form.subject !== c.subject ||
      form.preheader !== c.preheader ||
      form.design_id !== (c.design_id ?? "") ||
      form.segment_id !== (c.segment_id ?? "") ||
      form.from_name !== (c.from_name ?? "") ||
      form.reply_to !== (c.reply_to ?? "") ||
      form.notes !== (c.notes ?? ""));
  const save = () => act(() => api(`/campaigns/${c.id}`, { method: "PATCH", body: form }), "Draft saved");

  const send = async (scheduled: boolean) => {
    if (dirty && !(await save())) return;
    const fresh = await loadDetail(c.id);
    const n = fresh.audience.sendable_now;
    if (fresh.problems.length) return say("err", fresh.problems.join(" "));
    const whenIso = scheduled && when ? new Date(when).toISOString() : undefined;
    if (!window.confirm(whenIso ? `Schedule "${form.subject}" to ${n} subscriber(s) for ${fmtDate(whenIso)}?` : `Send "${form.subject}" to ${n} subscriber(s) now? This cannot be undone.`)) return;
    await act(() => api(`/campaigns/${c.id}/send`, { method: "POST", body: { expected_recipients: n, scheduled_at: whenIso } }), whenIso ? "Scheduled" : "Sending started");
  };

  if (openId && detail) {
    const s = detail.stats;
    const f = (k: string) => ({
      value: form[k] ?? "",
      disabled: !draft,
      onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setForm({ ...form, [k]: e.target.value }),
    });
    return (
      <div>
        <button className="text-sm text-[var(--dp-muted)] hover:text-white" onClick={() => setOpenId(null)}>← All campaigns</button>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <h2 className="font-[family-name:var(--font-syne)] text-xl font-bold text-white">{c.name}</h2>
          <Badge s={c.status} />
          <span className="text-xs text-[var(--dp-muted)]">created by {c.created_by}</span>
        </div>

        {c.status === "pending_approval" ? (
          <div className="mt-4 rounded-xl border border-amber-400/30 bg-amber-400/10 p-4">
            <p className="text-sm text-amber-100">
              Submitted for approval{c.scheduled_at ? `, to send ${fmtDate(c.scheduled_at)}` : ""}. It will go to <b>{detail.audience.sendable_now}</b> subscriber(s) in “{detail.audience.name}”.
            </p>
            {c.notes ? <p className="mt-2 whitespace-pre-wrap text-sm text-amber-100/80">Notes: {c.notes}</p> : null}
            <div className="mt-3 flex gap-2">
              <button className={primary} disabled={busy} onClick={() => window.confirm(`Approve and send to ${detail.audience.sendable_now} subscriber(s)?`) && act(() => api(`/campaigns/${c.id}/approve`, { method: "POST", body: {} }), "Approved")}>
                Approve &amp; send
              </button>
              <button className={btn} disabled={busy} onClick={() => act(() => api(`/campaigns/${c.id}/cancel`, { method: "POST", body: {} }), "Returned to draft")}>
                Reject (back to draft)
              </button>
            </div>
          </div>
        ) : null}

        <div className="mt-5 grid gap-5 lg:grid-cols-[1fr_300px]">
          <div className="space-y-4">
            <div className={card}>
              <div className="grid gap-3 sm:grid-cols-2">
                <div><label className={label}>Internal name</label><input className={input} {...f("name")} /></div>
                <div><label className={label}>From name (optional)</label><input className={input} placeholder="David Perk" {...f("from_name")} /></div>
                <div className="sm:col-span-2">
                  <label className={label}>Subject — merge tags: {"{{first_name|there}}"}</label>
                  <input className={input} {...f("subject")} />
                  <div className={`mt-1 text-[11px] ${(form.subject ?? "").length > 60 ? "text-amber-300" : "text-white/35"}`}>{(form.subject ?? "").length} / 60 characters</div>
                </div>
                <div className="sm:col-span-2"><label className={label}>Preheader (preview text in the inbox)</label><input className={input} {...f("preheader")} /></div>
                <div>
                  <label className={label}>Design</label>
                  <select className={input} {...f("design_id")}>
                    <option value="">— choose —</option>
                    {designs.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
                  </select>
                </div>
                <div>
                  <label className={label}>Audience</label>
                  <select className={input} {...f("segment_id")}>
                    <option value="">All subscribers</option>
                    {segments.map((sg) => <option key={sg.id} value={sg.id}>{sg.name} ({sg.sendable})</option>)}
                  </select>
                </div>
                <div><label className={label}>Reply-to (optional)</label><input className={input} {...f("reply_to")} /></div>
                <div><label className={label}>Notes</label><input className={input} {...f("notes")} /></div>
              </div>
              {draft ? (
                <div className="mt-4 flex flex-wrap items-center gap-2">
                  <button className={btn} disabled={busy || !dirty} onClick={save}>Save draft</button>
                  <span className="text-sm text-[var(--dp-muted)]">Audience right now: <b className="text-white">{detail.audience.sendable_now}</b> subscriber(s)</span>
                </div>
              ) : null}
            </div>

            {detail.problems.length && ["draft", "pending_approval", "scheduled"].includes(c.status) ? (
              <div className="rounded-xl border border-red-400/30 bg-red-500/10 p-4 text-sm text-red-200">
                <div className="font-semibold">Before this can be sent:</div>
                <ul className="mt-1 list-disc pl-5">{detail.problems.map((p: string) => <li key={p}>{p}</li>)}</ul>
              </div>
            ) : null}

            {draft ? (
              <div className={card}>
                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <label className={label}>Send a test to (comma-separated)</label>
                    <div className="flex gap-2">
                      <input className={input} placeholder="you@example.com" value={testTo} onChange={(e) => setTestTo(e.target.value)} />
                      <button className={btn} disabled={busy || !testTo.trim()} onClick={async () => { if (dirty && !(await save())) return; await act(() => api(`/campaigns/${c.id}/test`, { method: "POST", body: { to: testTo.split(",").map((x) => x.trim()).filter(Boolean) } }), "Test sent"); }}>
                        Send test
                      </button>
                    </div>
                  </div>
                  <div>
                    <label className={label}>Schedule (your local time) — leave empty to send now</label>
                    <input type="datetime-local" className={input} value={when} onChange={(e) => setWhen(e.target.value)} />
                  </div>
                </div>
                <div className="mt-4 flex flex-wrap gap-2">
                  <button className={primary} disabled={busy} onClick={() => send(Boolean(when))}>{when ? "Schedule" : "Send now"}</button>
                  <button className={danger} disabled={busy} onClick={() => window.confirm("Delete this draft?") && act(() => api(`/campaigns/${c.id}`, { method: "DELETE" }), "Deleted").then(() => setOpenId(null))}>Delete</button>
                </div>
              </div>
            ) : null}

            {c.status === "scheduled" ? (
              <div className={card}>
                <p className="text-sm text-white">Scheduled for <b>{fmtDate(c.scheduled_at)}</b> to {c.recipients} subscriber(s).</p>
                <button className={`${btn} mt-3`} disabled={busy} onClick={() => act(() => api(`/campaigns/${c.id}/cancel`, { method: "POST", body: {} }), "Back to draft")}>Cancel schedule</button>
              </div>
            ) : null}

            {["sending", "sent", "canceled", "failed"].includes(c.status) ? (
              <div className={card}>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  {([
                    ["Sent", `${s.sent}${s.queued ? ` (+${s.queued} queued)` : ""}`],
                    ["Open rate", `${s.open_rate}%`],
                    ["Click rate", `${s.click_rate}%`],
                    ["Click-to-open", `${s.click_to_open_rate}%`],
                    ["Unique opens", s.unique_opens],
                    ["Unique clicks", s.unique_clicks],
                    ["Unsubscribes", s.unsubscribes],
                    ["Bounced / failed", `${s.bounced} / ${s.failed}`],
                  ] as [string, string | number][]).map(([k, v]) => (
                    <div key={k}>
                      <div className="text-[11px] uppercase tracking-wider text-[var(--dp-muted)]">{k}</div>
                      <div className="mt-0.5 text-lg font-semibold text-white">{v}</div>
                    </div>
                  ))}
                </div>
                {s.links.length ? (
                  <div className="mt-4 border-t border-white/10 pt-3">
                    <div className="mb-1 text-[11px] uppercase tracking-wider text-[var(--dp-muted)]">Clicks by link</div>
                    {s.links.map((l: Any) => (
                      <div key={l.url} className="flex justify-between gap-3 py-0.5 text-sm"><span className="truncate text-white/80">{l.url}</span><span className="text-white">{l.clicks}</span></div>
                    ))}
                  </div>
                ) : null}
                <div className="mt-4 flex flex-wrap gap-2">
                  {c.status === "sending" ? <button className={danger} disabled={busy} onClick={() => window.confirm("Stop sending? Emails already sent cannot be recalled.") && act(() => api(`/campaigns/${c.id}/cancel`, { method: "POST", body: {} }), "Stopped")}>Stop sending</button> : null}
                  <button className={btn} disabled={busy} onClick={() => act(async () => { const r = await api(`/campaigns/${c.id}/duplicate`, { method: "POST", body: {} }); setOpenId(r.campaign.id); }, "Duplicated as a new draft")}>Duplicate as draft</button>
                  <a className={btn} href={c.web_view_url} target="_blank" rel="noreferrer">Web version ↗</a>
                </div>
              </div>
            ) : null}
          </div>

          <div>
            <div className={card}>
              <div className="mb-2 text-[11px] uppercase tracking-wider text-[var(--dp-muted)]">Design</div>
              {detail.design?.thumbnail_url ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={detail.design.thumbnail_url} alt="" className="w-full rounded-lg border border-white/10" />
              ) : (
                <div className="rounded-lg border border-dashed border-white/15 p-6 text-center text-xs text-white/40">{detail.design ? "Not rendered yet" : "No design selected"}</div>
              )}
              {detail.design ? <Link className={`${btn} mt-3 block text-center`} href={`/admin/email/designs/${detail.design.id}`}>Open in composer</Link> : null}
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div>
      <div className="mb-4 flex items-center justify-between">
        <p className="text-sm text-[var(--dp-muted)]">{list.length} campaign(s)</p>
        <button className={primary} onClick={() => run(async () => { const r = await api("/campaigns", { method: "POST", body: { name: "New campaign" } }); setOpenId(r.campaign.id); load(); })}>New campaign</button>
      </div>
      <div className="overflow-x-auto rounded-xl border border-white/10">
        <table className="w-full text-left text-sm">
          <thead className="text-[11px] uppercase tracking-wider text-[var(--dp-muted)]">
            <tr>{["Campaign", "Status", "Audience", "Sent", "Opens", "Clicks", "When"].map((h) => <th key={h} className="px-3 py-2.5 font-medium">{h}</th>)}</tr>
          </thead>
          <tbody>
            {list.map((c) => (
              <tr key={c.id} className="cursor-pointer border-t border-white/[0.07] hover:bg-white/5" onClick={() => setOpenId(c.id)}>
                <td className="px-3 py-2.5"><div className="font-medium text-white">{c.name}</div><div className="max-w-xs truncate text-xs text-[var(--dp-muted)]">{c.subject || "No subject yet"}</div></td>
                <td className="px-3 py-2.5"><Badge s={c.status} /></td>
                <td className="px-3 py-2.5 text-white/75">{c.segment_name ?? "—"}</td>
                <td className="px-3 py-2.5 text-white/75">{c.stats ? c.stats.sent : "—"}</td>
                <td className="px-3 py-2.5 text-white/75">{c.stats ? `${c.stats.open_rate}%` : "—"}</td>
                <td className="px-3 py-2.5 text-white/75">{c.stats ? `${c.stats.click_rate}%` : "—"}</td>
                <td className="px-3 py-2.5 text-xs text-[var(--dp-muted)]">{fmtDate(c.sent_at ?? c.scheduled_at ?? c.created_at)}</td>
              </tr>
            ))}
            {!list.length ? <tr><td colSpan={7} className="px-3 py-10 text-center text-sm text-[var(--dp-muted)]">No campaigns yet. Design a newsletter, then create a campaign around it.</td></tr> : null}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ───────────────────────── Contacts ─────────────────────────

function Contacts({ run, say, refreshHeader }: { run: Run; say: (k: "ok" | "err", t: string) => void; refreshHeader: () => void }) {
  const [rows, setRows] = useState<Any[]>([]);
  const [total, setTotal] = useState(0);
  const [cursor, setCursor] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("");
  const [adding, setAdding] = useState<"" | "one" | "import">("");
  const [one, setOne] = useState({ email: "", name: "", tags: "" });
  const [csv, setCsv] = useState("");
  const [importTags, setImportTags] = useState("");

  const query = useMemo(() => {
    const p = new URLSearchParams({ limit: "50" });
    if (q.trim()) p.set("q", q.trim());
    if (status) p.set("status", status);
    return p;
  }, [q, status]);

  const load = useCallback(
    async (more?: string | null) => {
      const p = new URLSearchParams(query);
      if (more) p.set("cursor", more);
      const r = await api(`/contacts?${p}`).catch(() => null);
      if (!r) return;
      setRows((prev) => (more ? [...prev, ...r.contacts] : r.contacts));
      setTotal(r.total);
      setCursor(r.next_cursor);
    },
    [query],
  );
  useEffect(() => {
    const t = setTimeout(() => void load(), 250);
    return () => clearTimeout(t);
  }, [load]);

  const after = () => {
    load();
    refreshHeader();
  };

  const doImport = async () => {
    try {
      const contacts = csv
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter((l) => l && !/^e-?mail\b/i.test(l))
        .map((l) => {
          const [email, name, tags] = l.split(/[,;\t]/).map((x) => x.trim().replace(/^"|"$/g, ""));
          return { email, name: name || undefined, tags: tags ? tags.split(/[|\s]+/).filter(Boolean) : undefined };
        });
      let created = 0;
      let updated = 0;
      let invalid = 0;
      for (let i = 0; i < contacts.length; i += 2000) {
        const r = await api("/contacts/import", {
          method: "POST",
          body: { contacts: contacts.slice(i, i + 2000), tags: importTags.split(",").map((x) => x.trim()).filter(Boolean) },
        });
        created += r.created;
        updated += r.updated;
        invalid += r.invalid.length;
      }
      setCsv("");
      setAdding("");
      after();
      say("ok", `Imported: ${created} new, ${updated} updated, ${invalid} invalid.`);
    } catch (e) {
      say("err", e instanceof Error ? e.message : "Import failed");
    }
  };

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <input className={`${input} max-w-xs`} placeholder="Search email or name…" value={q} onChange={(e) => setQ(e.target.value)} />
        <select className={`${input} max-w-[180px]`} value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">All statuses</option>
          {["subscribed", "unsubscribed", "bounced", "complained"].map((s) => <option key={s}>{s}</option>)}
        </select>
        <span className="text-sm text-[var(--dp-muted)]">{total.toLocaleString()} contact(s)</span>
        <div className="ml-auto flex gap-2">
          <button className={btn} onClick={() => setAdding(adding === "import" ? "" : "import")}>Import</button>
          <button className={primary} onClick={() => setAdding(adding === "one" ? "" : "one")}>Add contact</button>
        </div>
      </div>

      {adding === "one" ? (
        <div className={`${card} mb-4 grid gap-3 sm:grid-cols-4`}>
          <input className={input} placeholder="email@example.com" value={one.email} onChange={(e) => setOne({ ...one, email: e.target.value })} />
          <input className={input} placeholder="Name" value={one.name} onChange={(e) => setOne({ ...one, name: e.target.value })} />
          <input className={input} placeholder="tags, comma separated" value={one.tags} onChange={(e) => setOne({ ...one, tags: e.target.value })} />
          <button className={primary} onClick={() => run(() => api("/contacts", { method: "POST", body: { email: one.email, name: one.name || undefined, tags: one.tags.split(",").map((x) => x.trim()).filter(Boolean) } }), "Contact saved").then((ok) => { if (ok) { setOne({ email: "", name: "", tags: "" }); after(); } })}>Save</button>
        </div>
      ) : null}
      {adding === "import" ? (
        <div className={`${card} mb-4`}>
          <label className={label}>One contact per line: <code>email, name, tag1|tag2</code> (name and tags optional). Only import people who agreed to receive email.</label>
          <textarea className={`${input} min-h-[140px] font-mono text-xs`} value={csv} onChange={(e) => setCsv(e.target.value)} placeholder={"ana@example.com, Ana Novak, course|webinar\nbob@example.com"} />
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <input type="file" accept=".csv,.txt" className="text-xs text-white/60" onChange={(e) => e.target.files?.[0]?.text().then(setCsv)} />
            <input className={`${input} max-w-xs`} placeholder="Tags for the whole import" value={importTags} onChange={(e) => setImportTags(e.target.value)} />
            <button className={primary} disabled={!csv.trim()} onClick={doImport}>Import</button>
          </div>
        </div>
      ) : null}

      <div className="overflow-x-auto rounded-xl border border-white/10">
        <table className="w-full text-left text-sm">
          <thead className="text-[11px] uppercase tracking-wider text-[var(--dp-muted)]">
            <tr>{["Contact", "Status", "Tags", "Source", "Sent", "Opens", "Clicks", "Joined", ""].map((h) => <th key={h} className="px-3 py-2.5 font-medium">{h}</th>)}</tr>
          </thead>
          <tbody>
            {rows.map((c) => (
              <tr key={c.id} className="border-t border-white/[0.07]">
                <td className="px-3 py-2"><div className="text-white">{c.email}</div><div className="text-xs text-[var(--dp-muted)]">{c.name ?? ""}</div></td>
                <td className="px-3 py-2"><Badge s={c.status} /></td>
                <td className="max-w-[200px] px-3 py-2 text-xs text-white/70">{c.tags.join(", ")}</td>
                <td className="px-3 py-2 text-xs text-white/70">{c.source}{c.utm.source ? ` · ${c.utm.source}` : ""}</td>
                <td className="px-3 py-2 text-white/75">{c.sent_count}</td>
                <td className="px-3 py-2 text-white/75">{c.open_count}</td>
                <td className="px-3 py-2 text-white/75">{c.click_count}</td>
                <td className="px-3 py-2 text-xs text-[var(--dp-muted)]">{new Date(c.created_at).toLocaleDateString()}</td>
                <td className="whitespace-nowrap px-3 py-2 text-right text-xs">
                  {c.status === "subscribed" ? (
                    <button className="text-white/60 hover:text-white" onClick={() => run(() => api("/contacts", { method: "POST", body: { email: c.email, status: "unsubscribed" } }), "Unsubscribed").then(after)}>Unsubscribe</button>
                  ) : c.status === "unsubscribed" ? (
                    <button className="text-white/60 hover:text-white" onClick={() => window.confirm(`Re-subscribe ${c.email}? Only do this if they asked you to.`) && run(() => api("/contacts", { method: "POST", body: { email: c.email, status: "subscribed" } }), "Re-subscribed").then(after)}>Re-subscribe</button>
                  ) : null}
                  <button className="ml-3 text-red-300/80 hover:text-red-200" onClick={() => window.confirm(`Permanently delete ${c.email} and their history?`) && run(() => api(`/contacts/${c.id}`, { method: "DELETE" }), "Deleted").then(after)}>Delete</button>
                </td>
              </tr>
            ))}
            {!rows.length ? <tr><td colSpan={9} className="px-3 py-10 text-center text-sm text-[var(--dp-muted)]">No contacts match.</td></tr> : null}
          </tbody>
        </table>
      </div>
      {cursor ? <button className={`${btn} mt-4`} onClick={() => load(cursor)}>Load more</button> : null}
    </div>
  );
}

// ───────────────────────── Segments ─────────────────────────

type RuleRow = { field: string; op: string; value: string };

function Segments({ run }: { run: Run }) {
  const [list, setList] = useState<Any[]>([]);
  const [fields, setFields] = useState<Any>(null);
  const [editing, setEditing] = useState<{ id?: string; name: string; description: string; match: "all" | "any"; rules: RuleRow[] } | null>(null);
  const [preview, setPreview] = useState<Any>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);

  const load = useCallback(() => api("/segments").then((r) => setList(r.segments)).catch(() => null), []);
  useEffect(() => {
    load();
    api("/segments/fields").then(setFields).catch(() => null);
  }, [load]);

  const fieldDefs: Any[] = useMemo(() => {
    if (!fields) return [];
    const base = fields.fields.filter((f: Any) => f.field !== "attr.<key>");
    const attrOps = fields.fields.find((f: Any) => f.field === "attr.<key>")?.ops ?? [];
    return [...base, ...fields.values.attributes.map((a: Any) => ({ field: `attr.${a.key}`, type: "attribute", ops: attrOps, description: `Custom attribute (e.g. ${a.sample_values.slice(0, 3).join(", ")})` }))];
  }, [fields]);

  const toRules = useCallback(
    (e: NonNullable<typeof editing>) => ({
      match: e.match,
      rules: e.rules.map((r) => {
        const def = fieldDefs.find((f) => f.field === r.field);
        const noValue = ["is_set", "is_not_set", "is_empty", "is_not_empty"].includes(r.op);
        let value: unknown = r.value;
        if (["in", "not_in", "has_any", "has_all"].includes(r.op)) value = r.value.split(",").map((x) => x.trim()).filter(Boolean);
        else if (def?.type === "number" || ["within_days", "not_within_days", "gt", "gte", "lt", "lte"].includes(r.op)) value = Number(r.value);
        else if (def?.type === "attribute" && r.value !== "" && !Number.isNaN(Number(r.value)) && ["eq", "neq"].includes(r.op)) value = Number(r.value);
        return noValue ? { field: r.field, op: r.op } : { field: r.field, op: r.op, value };
      }),
    }),
    [fieldDefs],
  );

  useEffect(() => {
    if (!editing) return setPreview(null);
    const t = setTimeout(() => {
      api("/segments/preview", { method: "POST", body: { rules: toRules(editing) } })
        .then((r) => {
          setPreview(r);
          setPreviewError(null);
        })
        .catch((e) => setPreviewError(e.message));
    }, 350);
    return () => clearTimeout(t);
  }, [editing, toRules]);

  const startEdit = (s?: Any) =>
    setEditing(
      s
        ? {
            id: s.id,
            name: s.name,
            description: s.description ?? "",
            match: s.rules.match === "any" ? "any" : "all",
            rules: (s.rules.rules ?? []).filter((r: Any) => r.field).map((r: Any) => ({ field: r.field, op: r.op, value: Array.isArray(r.value) ? r.value.join(", ") : String(r.value ?? "") })),
          }
        : { name: "", description: "", match: "all", rules: [{ field: "tags", op: "has", value: "" }] },
    );

  if (editing) {
    const setRule = (i: number, patch: Partial<RuleRow>) => setEditing({ ...editing, rules: editing.rules.map((r, j) => (j === i ? { ...r, ...patch } : r)) });
    return (
      <div>
        <button className="text-sm text-[var(--dp-muted)] hover:text-white" onClick={() => setEditing(null)}>← All segments</button>
        <div className={`${card} mt-3`}>
          <div className="grid gap-3 sm:grid-cols-2">
            <div><label className={label}>Name</label><input className={input} value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} placeholder="Engaged — clicked in the last 30 days" /></div>
            <div><label className={label}>Description</label><input className={input} value={editing.description} onChange={(e) => setEditing({ ...editing, description: e.target.value })} /></div>
          </div>
          <div className="mt-4 flex items-center gap-2 text-sm text-white/80">
            Contacts matching
            <select className={`${input} !w-auto`} value={editing.match} onChange={(e) => setEditing({ ...editing, match: e.target.value as "all" | "any" })}>
              <option value="all">all</option>
              <option value="any">any</option>
            </select>
            of these rules:
          </div>
          <div className="mt-3 space-y-2">
            {editing.rules.map((r, i) => {
              const def = fieldDefs.find((f) => f.field === r.field);
              const noValue = ["is_set", "is_not_set", "is_empty", "is_not_empty"].includes(r.op);
              const options: string[] =
                r.field === "tags" ? fields?.values.tags.map((t: Any) => t.tag) : r.field === "source" ? fields?.values.sources.map((s: Any) => s.source) : r.field === "status" ? ["subscribed", "unsubscribed", "bounced", "complained"] : [];
              return (
                <div key={i} className="flex flex-wrap gap-2">
                  <select className={`${input} !w-52`} value={r.field} onChange={(e) => { const d = fieldDefs.find((f) => f.field === e.target.value); setRule(i, { field: e.target.value, op: d?.ops[0] ?? "eq", value: "" }); }}>
                    {fieldDefs.map((f) => <option key={f.field} value={f.field}>{f.field}</option>)}
                  </select>
                  <select className={`${input} !w-44`} value={r.op} onChange={(e) => setRule(i, { op: e.target.value })}>
                    {(def?.ops ?? []).map((o: string) => <option key={o} value={o}>{o.replace(/_/g, " ")}</option>)}
                  </select>
                  {noValue ? null : r.field === "campaign" ? (
                    <select className={`${input} min-w-[200px] flex-1`} value={r.value} onChange={(e) => setRule(i, { value: e.target.value })}>
                      <option value="">— campaign —</option>
                      {fields?.values.campaigns.map((c: Any) => <option key={c.id} value={c.id}>{c.name}</option>)}
                    </select>
                  ) : (
                    <>
                      <input className={`${input} min-w-[200px] flex-1`} list={`opts-${i}`} value={r.value} onChange={(e) => setRule(i, { value: e.target.value })} placeholder={def?.type === "date" ? (r.op.includes("days") ? "days, e.g. 30" : "2026-01-31") : "value"} />
                      <datalist id={`opts-${i}`}>{(options ?? []).map((o) => <option key={o} value={o} />)}</datalist>
                    </>
                  )}
                  <button className={btn} onClick={() => setEditing({ ...editing, rules: editing.rules.filter((_, j) => j !== i) })}>✕</button>
                  {def ? <div className="w-full text-[11px] text-white/35">{def.description}</div> : null}
                </div>
              );
            })}
          </div>
          <button className={`${btn} mt-3`} onClick={() => setEditing({ ...editing, rules: [...editing.rules, { field: "tags", op: "has", value: "" }] })}>+ Add rule</button>

          <div className="mt-5 rounded-lg border border-white/10 bg-black/30 p-3 text-sm">
            {previewError ? (
              <span className="text-red-300">{previewError}</span>
            ) : preview ? (
              <>
                <span className="text-white"><b>{preview.sendable}</b> subscriber(s) would receive a campaign</span>
                <span className="text-[var(--dp-muted)]"> · {preview.matching} contact(s) match in total</span>
                {preview.sample.length ? <div className="mt-1 text-xs text-white/50">e.g. {preview.sample.slice(0, 5).map((c: Any) => c.email).join(", ")}</div> : null}
              </>
            ) : (
              <span className="text-[var(--dp-muted)]">Calculating…</span>
            )}
          </div>
          <div className="mt-4 flex gap-2">
            <button
              className={primary}
              disabled={!editing.name.trim() || Boolean(previewError)}
              onClick={() =>
                run(() => api(editing.id ? `/segments/${editing.id}` : "/segments", { method: editing.id ? "PATCH" : "POST", body: { name: editing.name, description: editing.description, rules: toRules(editing) } }), "Segment saved").then((ok) => {
                  if (ok) {
                    setEditing(null);
                    load();
                  }
                })
              }
            >
              Save segment
            </button>
            {editing.id ? <button className={danger} onClick={() => window.confirm("Delete this segment?") && run(() => api(`/segments/${editing.id}`, { method: "DELETE" }), "Deleted").then((ok) => { if (ok) { setEditing(null); load(); } })}>Delete</button> : null}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div>
      <div className="mb-4 flex items-center justify-between">
        <p className="text-sm text-[var(--dp-muted)]">Segments are live filters — membership is re-evaluated at send time.</p>
        <button className={primary} onClick={() => startEdit()}>New segment</button>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        {list.map((s) => (
          <button key={s.id} className={`${card} text-left hover:border-white/25`} onClick={() => startEdit(s)}>
            <div className="flex items-start justify-between gap-3">
              <div className="font-medium text-white">{s.name}</div>
              <div className="whitespace-nowrap text-sm text-white"><b>{s.sendable}</b> <span className="text-[var(--dp-muted)]">sendable</span></div>
            </div>
            {s.description ? <div className="mt-1 text-xs text-[var(--dp-muted)]">{s.description}</div> : null}
            <div className="mt-2 text-xs text-white/45">{(s.rules.rules ?? []).length} rule(s), match {s.rules.match} · by {s.created_by}</div>
          </button>
        ))}
        {!list.length ? <div className="col-span-full rounded-xl border border-dashed border-white/15 p-10 text-center text-sm text-[var(--dp-muted)]">No segments yet. Without one, campaigns go to all subscribers.</div> : null}
      </div>
    </div>
  );
}

// ───────────────────────── Designs ─────────────────────────

function Designs({ run }: { run: Run }) {
  const router = useRouter();
  const [list, setList] = useState<Any[]>([]);
  const [templates, setTemplates] = useState<Any[]>([]);
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => api("/designs?limit=100").then((r) => setList(r.designs)).catch(() => null), []);
  useEffect(() => {
    load();
    api("/templates").then((r) => setTemplates(r.templates)).catch(() => null);
  }, [load]);

  const create = (template: string, name: string) => {
    setBusy(true);
    run(async () => {
      const r = await api("/designs", { method: "POST", body: { name, template } });
      router.push(`/admin/email/designs/${r.design.id}`);
    }).then((ok) => !ok && setBusy(false));
  };

  return (
    <div>
      <div className="mb-4 flex items-center justify-between">
        <p className="text-sm text-[var(--dp-muted)]">Image newsletters, designed on a canvas and rendered for desktop and mobile.</p>
        <button className={primary} onClick={() => setPicking(!picking)}>New design</button>
      </div>
      {picking ? (
        <div className={`${card} mb-5`}>
          <div className="mb-3 text-sm font-medium text-white">Start from</div>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {templates.map((t) => (
              <button key={t.id} disabled={busy} className="rounded-lg border border-white/10 p-3 text-left hover:border-[var(--dp-accent)] hover:bg-white/5 disabled:opacity-40" onClick={() => create(t.id, t.id === "blank" ? "Untitled design" : t.name)}>
                <div className="text-sm font-semibold text-white">{t.name}</div>
                <div className="mt-1 text-xs leading-relaxed text-[var(--dp-muted)]">{t.description}</div>
              </button>
            ))}
          </div>
        </div>
      ) : null}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {list.map((d) => (
          <div key={d.id} className="overflow-hidden rounded-xl border border-white/10 bg-white/[0.03]">
            <Link href={`/admin/email/designs/${d.id}`} className="block h-56 overflow-hidden bg-black/40">
              {d.thumbnail_url ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={d.thumbnail_url} alt="" className="w-full" />
              ) : (
                <div className="flex h-full items-center justify-center text-xs text-white/35">Open to design</div>
              )}
            </Link>
            <div className="p-3">
              <div className="truncate text-sm font-medium text-white">{d.name}</div>
              <div className="text-xs text-[var(--dp-muted)]">{fmtDate(d.updated_at)} · by {d.created_by}</div>
              <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs">
                <Link className="text-[var(--dp-accent)] hover:underline" href={`/admin/email?tab=campaigns&design=${d.id}`}>Use in campaign</Link>
                <button className="text-white/60 hover:text-white" onClick={() => run(() => api(`/designs/${d.id}/duplicate`, { method: "POST", body: {} }), "Duplicated").then(load)}>Duplicate</button>
                <button className="text-red-300/80 hover:text-red-200" onClick={() => window.confirm(`Delete "${d.name}"?`) && run(() => api(`/designs/${d.id}`, { method: "DELETE" }), "Deleted").then(load)}>Delete</button>
              </div>
            </div>
          </div>
        ))}
        {!list.length ? <div className="col-span-full rounded-xl border border-dashed border-white/15 p-10 text-center text-sm text-[var(--dp-muted)]">No designs yet — start with a template.</div> : null}
      </div>
    </div>
  );
}

// ───────────────────────── API keys & MCP ─────────────────────────

function ApiKeys({ run }: { run: Run }) {
  const [keys, setKeys] = useState<Any[]>([]);
  const [name, setName] = useState("David's agent");
  const [scopes, setScopes] = useState<Record<string, boolean>>({ read: true, write: true, send: true });
  const [secret, setSecret] = useState<string | null>(null);
  const [origin, setOrigin] = useState("");
  const load = useCallback(() => api("/api-keys").then((r) => setKeys(r.keys)).catch(() => null), []);
  useEffect(() => {
    load();
    setOrigin(window.location.origin);
  }, [load]);

  const shown = secret ?? "dpk_YOUR_KEY";
  const mcpConfig = JSON.stringify({ mcpServers: { "davidperk-email": { type: "http", url: `${origin}/api/mcp`, headers: { Authorization: `Bearer ${shown}` } } } }, null, 2);

  return (
    <div className="space-y-5">
      <div className={card}>
        <div className="text-sm font-medium text-white">Create a key</div>
        <div className="mt-3 flex flex-wrap items-end gap-3">
          <div className="min-w-[220px] flex-1"><label className={label}>Who uses it</label><input className={input} value={name} onChange={(e) => setName(e.target.value)} /></div>
          {[
            ["read", "Read contacts, segments, stats"],
            ["write", "Create designs, segments, campaigns, contacts"],
            ["send", "Send tests & submit campaigns"],
          ].map(([s, hint]) => (
            <label key={s} className="flex items-center gap-2 pb-2 text-sm text-white/80" title={hint}>
              <input type="checkbox" checked={scopes[s]} disabled={s === "read"} onChange={(e) => setScopes({ ...scopes, [s]: e.target.checked })} /> {s}
            </label>
          ))}
          <button className={primary} disabled={!name.trim()} onClick={() => run(async () => { const r = await api("/api-keys", { method: "POST", body: { name, scopes: Object.keys(scopes).filter((s) => scopes[s]) } }); setSecret(r.key); load(); })}>Create key</button>
        </div>
        {secret ? (
          <div className="mt-4 rounded-lg border border-emerald-400/30 bg-emerald-400/10 p-3">
            <div className="text-xs text-emerald-200">Copy this key now — it is not shown again.</div>
            <code className="mt-1 block break-all text-sm text-white">{secret}</code>
            <button className={`${btn} mt-2`} onClick={() => navigator.clipboard.writeText(secret)}>Copy</button>
          </div>
        ) : null}
      </div>

      <div className="overflow-x-auto rounded-xl border border-white/10">
        <table className="w-full text-left text-sm">
          <thead className="text-[11px] uppercase tracking-wider text-[var(--dp-muted)]"><tr>{["Name", "Key", "Scopes", "Last used", ""].map((h) => <th key={h} className="px-3 py-2.5 font-medium">{h}</th>)}</tr></thead>
          <tbody>
            {keys.map((k) => (
              <tr key={k.id} className={`border-t border-white/[0.07] ${k.revoked_at ? "opacity-45" : ""}`}>
                <td className="px-3 py-2 text-white">{k.name}</td>
                <td className="px-3 py-2 font-mono text-xs text-white/70">{k.prefix}…</td>
                <td className="px-3 py-2 text-white/75">{k.scopes.join(", ")}</td>
                <td className="px-3 py-2 text-xs text-[var(--dp-muted)]">{k.revoked_at ? `revoked ${fmtDate(k.revoked_at)}` : fmtDate(k.last_used_at)}</td>
                <td className="px-3 py-2 text-right">{k.revoked_at ? null : <button className="text-xs text-red-300/80 hover:text-red-200" onClick={() => window.confirm(`Revoke "${k.name}"? Anything using it stops working immediately.`) && run(() => api(`/api-keys/${k.id}`, { method: "DELETE" }), "Revoked").then(load)}>Revoke</button>}</td>
              </tr>
            ))}
            {!keys.length ? <tr><td colSpan={5} className="px-3 py-8 text-center text-sm text-[var(--dp-muted)]">No keys yet.</td></tr> : null}
          </tbody>
        </table>
      </div>

      <div className={card}>
        <div className="text-sm font-medium text-white">Connect an AI agent (MCP)</div>
        <p className="mt-1 text-sm text-[var(--dp-muted)]">
          Streamable-HTTP MCP server: <code className="text-white">{origin}/api/mcp</code> — authenticate with <code className="text-white">Authorization: Bearer &lt;key&gt;</code>.
        </p>
        <pre className="mt-3 overflow-x-auto rounded-lg bg-black/50 p-3 text-xs text-white/85">{mcpConfig}</pre>
        <p className="mt-3 text-sm text-[var(--dp-muted)]">
          REST base URL: <code className="text-white">{origin}/api/v1</code> ·{" "}
          <a className="text-[var(--dp-accent)] hover:underline" href="/api/v1/openapi.json" target="_blank" rel="noreferrer">OpenAPI spec ↗</a>
          {" "}· full reference in <code className="text-white">docs/email-api.md</code> and <code className="text-white">docs/email-mcp.md</code> in the repo.
        </p>
      </div>
    </div>
  );
}

// ───────────────────────── Settings ─────────────────────────

function Settings({ run, refreshHeader }: { run: Run; refreshHeader: () => void }) {
  const [s, setS] = useState<Any>(null);
  const [provider, setProvider] = useState<Any>(null);
  useEffect(() => {
    api("/settings").then((r) => {
      setS({ ...r.settings, testRecipients: r.settings.testRecipients.join(", ") });
      setProvider(r.provider);
    }).catch(() => null);
  }, []);
  if (!s) return <p className="text-sm text-[var(--dp-muted)]">Loading…</p>;
  const f = (k: string) => ({ value: s[k] ?? "", onChange: (e: React.ChangeEvent<HTMLInputElement>) => setS({ ...s, [k]: e.target.value }) });
  return (
    <div className={`${card} max-w-2xl`}>
      <div className={`mb-4 rounded-lg px-3 py-2 text-sm ${provider?.ready ? "bg-emerald-500/15 text-emerald-200" : "bg-amber-400/15 text-amber-100"}`}>
        Provider: {provider?.mode === "resend" ? "Resend — connected" : provider?.mode === "dry-run" ? "Dry-run (emails are logged, not sent)" : `not configured — ${provider?.reason}`}
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div><label className={label}>From name</label><input className={input} {...f("fromName")} /></div>
        <div><label className={label}>From email (on a domain verified in Resend)</label><input className={input} placeholder="david@davidperk.com" {...f("fromEmail")} /></div>
        <div><label className={label}>Reply-to</label><input className={input} {...f("replyTo")} /></div>
        <div><label className={label}>Brand name (footer)</label><input className={input} {...f("brandName")} /></div>
        <div className="sm:col-span-2"><label className={label}>Postal address (required in the footer of marketing email)</label><input className={input} placeholder="Company s.r.o., Street 1, 811 01 Bratislava, Slovakia" {...f("postalAddress")} /></div>
        <div className="sm:col-span-2"><label className={label}>Addresses API keys may send tests to (comma-separated; empty = any)</label><input className={input} {...f("testRecipients")} /></div>
      </div>
      <label className="mt-4 flex items-start gap-3 text-sm text-white/85">
        <input type="checkbox" className="mt-1" checked={s.requireApprovalForApiSends} onChange={(e) => setS({ ...s, requireApprovalForApiSends: e.target.checked })} />
        <span>
          Require my approval before campaigns submitted by an API key / AI agent are sent
          <span className="block text-xs text-[var(--dp-muted)]">Recommended. The agent prepares everything; nothing reaches subscribers until you press Approve.</span>
        </span>
      </label>
      <button className={`${primary} mt-5`} onClick={() => run(() => api("/settings", { method: "PATCH", body: { ...s, testRecipients: String(s.testRecipients).split(",").map((x: string) => x.trim()).filter(Boolean) } }), "Settings saved").then(refreshHeader)}>Save settings</button>
    </div>
  );
}
