"use client";

import { useEffect, useRef, useState } from "react";
import { weightsFor } from "@/lib/newsletter/fonts";
import type { AlignKind, Check } from "@/lib/newsletter/editor-ops";
import type { Laid, Layout } from "@/lib/newsletter/layout";
import {
  BACKGROUND_PRESETS,
  BRAND,
  FONT_FAMILIES,
  type Background,
  type Design,
  type El,
  type Variant,
} from "@/lib/newsletter/types";

const field =
  "w-full rounded-md border border-white/10 bg-black/40 px-2 py-1.5 text-xs text-white outline-none focus:border-[var(--dp-accent)]";
const labelCls = "mb-1 block text-[10px] font-medium uppercase tracking-wider text-white/45";

export function Section({ title, children, action }: { title: string; children: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className="border-b border-white/[0.07] px-3 py-3">
      <div className="mb-2 flex items-center justify-between">
        <h3 className="text-[11px] font-semibold uppercase tracking-wider text-white/70">{title}</h3>
        {action}
      </div>
      {children}
    </div>
  );
}

/** Number input that commits on blur/Enter and supports arrow-key nudging. */
export function Num({
  label,
  value,
  onChange,
  min,
  max,
  step = 1,
  disabled,
}: {
  label: string;
  value: number;
  onChange: (n: number) => void;
  min?: number;
  max?: number;
  step?: number;
  disabled?: boolean;
}) {
  const shown = Math.round(value * 100) / 100;
  const [draft, setDraft] = useState(String(shown));
  const focused = useRef(false);
  useEffect(() => {
    if (!focused.current) setDraft(String(shown));
  }, [shown]);
  const commit = (raw: string) => {
    let n = Number(raw);
    if (!Number.isFinite(n)) return setDraft(String(shown));
    if (min !== undefined) n = Math.max(min, n);
    if (max !== undefined) n = Math.min(max, n);
    if (n !== shown) onChange(n);
    setDraft(String(n));
  };
  return (
    <label className="block min-w-0">
      <span className={labelCls}>{label}</span>
      <input
        className={`${field} disabled:opacity-40`}
        inputMode="decimal"
        disabled={disabled}
        value={draft}
        onFocus={() => (focused.current = true)}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={(e) => {
          focused.current = false;
          commit(e.target.value);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") (e.target as HTMLInputElement).blur();
          if (e.key === "ArrowUp" || e.key === "ArrowDown") {
            e.preventDefault();
            const d = (e.key === "ArrowUp" ? 1 : -1) * step * (e.shiftKey ? 10 : 1);
            commit(String(Math.round((Number(draft) + d) * 100) / 100));
          }
        }}
      />
    </label>
  );
}

function toHex(color: string): string {
  const c = color.trim();
  if (/^#[0-9a-f]{6}$/i.test(c)) return c;
  if (/^#[0-9a-f]{3}$/i.test(c)) return "#" + c.slice(1).split("").map((x) => x + x).join("");
  const m = c.match(/^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)/);
  if (m) return "#" + [m[1], m[2], m[3]].map((n) => Math.round(Number(n)).toString(16).padStart(2, "0")).join("");
  return "#000000";
}

const SWATCHES = ["#ffffff", BRAND.text, "#a9a6b8", BRAND.accent, "#b3a4ff", "#14113a", BRAND.card, BRAND.bg, "#22c55e", "#ef4444", "#f5b301"];

export function Color({
  label,
  value,
  onChange,
  allowNone,
}: {
  label: string;
  value: string | undefined;
  onChange: (v: string | undefined) => void;
  allowNone?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(value ?? "");
  useEffect(() => setDraft(value ?? ""), [value]);
  return (
    <div className="min-w-0">
      <span className={labelCls}>{label}</span>
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          className="h-7 w-7 shrink-0 rounded-md border border-white/20"
          style={{
            background: value
              ? value
              : "repeating-conic-gradient(#555 0% 25%, #222 0% 50%) 50% / 8px 8px",
          }}
          aria-label={`${label} colour`}
        />
        <input
          className={field}
          value={draft}
          placeholder={allowNone ? "none" : "#000000"}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={() => {
            const v = draft.trim();
            if (!v && allowNone) return onChange(undefined);
            if (/^(#[0-9a-fA-F]{3,8}|rgba?\([^)]+\)|transparent)$/.test(v)) onChange(v);
            else setDraft(value ?? "");
          }}
          onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
        />
      </div>
      {open ? (
        <div className="mt-2 rounded-md border border-white/10 bg-black/60 p-2">
          <div className="flex flex-wrap gap-1.5">
            {SWATCHES.map((s) => (
              <button
                key={s}
                type="button"
                className="h-5 w-5 rounded border border-white/20"
                style={{ background: s }}
                onClick={() => onChange(s)}
                aria-label={s}
              />
            ))}
            {allowNone ? (
              <button type="button" className="h-5 rounded border border-white/20 px-1.5 text-[10px] text-white/70" onClick={() => onChange(undefined)}>
                none
              </button>
            ) : null}
          </div>
          <input
            type="color"
            className="mt-2 h-7 w-full cursor-pointer rounded border-0 bg-transparent p-0"
            value={toHex(value ?? "#000000")}
            onChange={(e) => onChange(e.target.value)}
          />
        </div>
      ) : null}
    </div>
  );
}

function Text({ label, value, onChange, placeholder, area }: { label: string; value: string; onChange: (v: string) => void; placeholder?: string; area?: boolean }) {
  return (
    <label className="block">
      <span className={labelCls}>{label}</span>
      {area ? (
        <textarea className={`${field} min-h-[72px] resize-y`} value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />
      ) : (
        <input className={field} value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />
      )}
    </label>
  );
}

function Select({ label, value, options, onChange }: { label: string; value: string; options: { value: string; label: string }[]; onChange: (v: string) => void }) {
  return (
    <label className="block min-w-0">
      <span className={labelCls}>{label}</span>
      <select className={field} value={value} onChange={(e) => onChange(e.target.value)}>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
}

const iconBtn =
  "flex h-7 flex-1 items-center justify-center rounded-md border border-white/10 text-[11px] text-white/75 hover:bg-white/10 disabled:opacity-30";

// ───────────────────────── Layers ─────────────────────────

const TYPE_ICON: Record<El["type"], string> = { text: "T", rect: "▭", ellipse: "◯", image: "▣", button: "⬭", line: "―" };

export function LayersPanel({
  design,
  selection,
  onSelect,
  onPatch,
  onReorder,
}: {
  design: Design;
  selection: string[];
  onSelect: (id: string, additive: boolean) => void;
  onPatch: (id: string, patch: Partial<El>) => void;
  onReorder: (id: string, toIndex: number) => void;
}) {
  const [renaming, setRenaming] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState<number | null>(null);
  // Topmost layer first, like every design tool.
  const rows = design.elements.map((el, index) => ({ el, index })).reverse();
  return (
    <div className="min-h-0 flex-1 overflow-y-auto py-1">
      {rows.length === 0 ? <p className="px-3 py-4 text-xs text-white/40">No layers yet — pick a tool and draw on the artboard.</p> : null}
      {rows.map(({ el, index }) => {
        const selected = selection.includes(el.id);
        return (
          <div
            key={el.id}
            draggable={renaming !== el.id}
            onDragStart={(e) => e.dataTransfer.setData("text/plain", el.id)}
            onDragOver={(e) => {
              e.preventDefault();
              setDragOver(index);
            }}
            onDragLeave={() => setDragOver((d) => (d === index ? null : d))}
            onDrop={(e) => {
              e.preventDefault();
              setDragOver(null);
              const id = e.dataTransfer.getData("text/plain");
              if (id && id !== el.id) onReorder(id, index);
            }}
            onClick={(e) => onSelect(el.id, e.shiftKey || e.metaKey || e.ctrlKey)}
            onDoubleClick={() => setRenaming(el.id)}
            className={`group flex cursor-default items-center gap-2 border-t px-3 py-1.5 text-xs ${
              dragOver === index ? "border-[var(--dp-accent)]" : "border-transparent"
            } ${selected ? "bg-[rgba(98,67,255,0.28)] text-white" : "text-white/75 hover:bg-white/5"} ${el.hidden ? "opacity-45" : ""}`}
          >
            <span className="w-4 shrink-0 text-center text-[11px] text-white/50">{TYPE_ICON[el.type]}</span>
            {renaming === el.id ? (
              <input
                autoFocus
                defaultValue={el.name}
                className="min-w-0 flex-1 rounded bg-black/60 px-1 text-xs text-white outline-none ring-1 ring-[var(--dp-accent)]"
                onClick={(e) => e.stopPropagation()}
                onBlur={(e) => {
                  onPatch(el.id, { name: e.target.value.trim() || el.name });
                  setRenaming(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === "Escape") (e.target as HTMLInputElement).blur();
                  e.stopPropagation();
                }}
              />
            ) : (
              <span className="min-w-0 flex-1 truncate">{el.name}</span>
            )}
            {el.link ? <span className="text-[10px] text-[#b3a4ff]" title={el.link}>↗</span> : null}
            {el.m ? <span className="text-[10px] text-amber-300/80" title="Has mobile overrides">m</span> : null}
            <button
              type="button"
              title={el.locked ? "Unlock" : "Lock"}
              className={`text-[11px] ${el.locked ? "text-white" : "text-white/25 opacity-0 group-hover:opacity-100"}`}
              onClick={(e) => {
                e.stopPropagation();
                onPatch(el.id, { locked: !el.locked });
              }}
            >
              {el.locked ? "🔒" : "🔓"}
            </button>
            <button
              type="button"
              title={el.hidden ? "Show" : "Hide"}
              className={`text-[11px] ${el.hidden ? "text-white" : "text-white/25 opacity-0 group-hover:opacity-100"}`}
              onClick={(e) => {
                e.stopPropagation();
                onPatch(el.id, { hidden: !el.hidden });
              }}
            >
              {el.hidden ? "◌" : "●"}
            </button>
          </div>
        );
      })}
    </div>
  );
}

export function ChecksPanel({ checks, variant, onFocus }: { checks: Check[]; variant: Variant; onFocus: (c: Check) => void }) {
  return (
    <div className="max-h-[34%] shrink-0 overflow-y-auto border-t border-white/[0.07]">
      <div className="flex items-center justify-between px-3 pb-1 pt-2.5">
        <h3 className="text-[11px] font-semibold uppercase tracking-wider text-white/70">Checks</h3>
        <span className={`text-[10px] ${checks.length ? "text-amber-300" : "text-emerald-400"}`}>
          {checks.length ? `${checks.length} to review` : "All clear"}
        </span>
      </div>
      {checks.map((c, i) => (
        <button
          key={i}
          type="button"
          onClick={() => onFocus(c)}
          className="flex w-full items-start gap-2 px-3 py-1.5 text-left text-[11px] leading-snug text-white/70 hover:bg-white/5"
        >
          <span className={c.level === "error" ? "text-red-400" : "text-amber-300"}>{c.level === "error" ? "●" : "▲"}</span>
          <span className="min-w-0 flex-1">
            {c.message}
            {c.variant !== variant ? <span className="ml-1 text-white/35">({c.variant})</span> : null}
          </span>
        </button>
      ))}
    </div>
  );
}

// ───────────────────────── Properties ─────────────────────────

const PRESET_LABEL: Record<string, string> = {
  aurora: "Aurora",
  spotlight: "Spotlight",
  grid: "Grid",
  candles: "Candles",
  mesh: "Mesh",
  paper: "Paper (light)",
};

export function ArtboardPanel({
  design,
  layout,
  variant,
  onChange,
  onFitHeight,
  onPickBackgroundImage,
}: {
  design: Design;
  layout: Layout;
  variant: Variant;
  onChange: (patch: Partial<Design>, key?: string) => void;
  onFitHeight: () => void;
  onPickBackgroundImage: () => void;
}) {
  const bg = design.background;
  const setBg = (b: Background, key?: string) => onChange({ background: b }, key);
  const base = bg.kind === "solid" ? bg.color : bg.kind === "linear" ? bg.to : bg.base;
  const accent = bg.kind === "preset" ? bg.accent : BRAND.accent;
  return (
    <>
      <Section title="Artboard">
        <div className="grid grid-cols-2 gap-2">
          <Num label="Desktop height" value={design.height} min={100} max={6000} onChange={(n) => onChange({ height: Math.round(n) })} />
          <Num
            label="Mobile height"
            value={design.mobileHeight ?? layout.height}
            min={100}
            max={6000}
            disabled={variant !== "mobile"}
            onChange={(n) => onChange({ mobileHeight: Math.round(n) })}
          />
        </div>
        <div className="mt-2 flex gap-1.5">
          <button type="button" className={iconBtn} onClick={onFitHeight}>
            Fit height to content
          </button>
          {design.mobileHeight ? (
            <button type="button" className={iconBtn} onClick={() => onChange({ mobileHeight: null })}>
              Mobile: auto
            </button>
          ) : null}
        </div>
        <p className="mt-2 text-[10px] leading-snug text-white/40">
          Width is fixed at 600px (desktop) and 375px (mobile) — the sizes mail clients actually render.
        </p>
      </Section>
      <Section title="Background">
        <div className="grid grid-cols-3 gap-1.5">
          {BACKGROUND_PRESETS.map((p) => (
            <button
              key={p}
              type="button"
              onClick={() =>
                setBg(
                  p === "paper"
                    ? { kind: "preset", preset: p, base: "#f7f6fb", accent }
                    : { kind: "preset", preset: p, base: bg.kind === "preset" && bg.preset !== "paper" ? bg.base : BRAND.bg, accent },
                )
              }
              className={`rounded-md border px-1 py-2 text-[10px] ${
                bg.kind === "preset" && bg.preset === p ? "border-[var(--dp-accent)] bg-[rgba(98,67,255,0.25)] text-white" : "border-white/10 text-white/70 hover:bg-white/5"
              }`}
            >
              {PRESET_LABEL[p]}
            </button>
          ))}
        </div>
        <div className="mt-2 flex gap-1.5">
          <button type="button" className={iconBtn} onClick={() => setBg({ kind: "solid", color: base })}>
            Solid
          </button>
          <button type="button" className={iconBtn} onClick={() => setBg({ kind: "linear", angle: 180, from: BRAND.surface, to: base })}>
            Gradient
          </button>
          <button type="button" className={iconBtn} onClick={onPickBackgroundImage}>
            Image…
          </button>
        </div>
        <div className="mt-3 grid grid-cols-2 gap-2">
          {bg.kind === "preset" ? (
            <>
              <Color label="Base" value={bg.base} onChange={(v) => v && setBg({ ...bg, base: v }, "bg-base")} />
              <Color label="Accent" value={bg.accent} onChange={(v) => v && setBg({ ...bg, accent: v }, "bg-accent")} />
            </>
          ) : bg.kind === "solid" ? (
            <Color label="Colour" value={bg.color} onChange={(v) => v && setBg({ ...bg, color: v }, "bg-color")} />
          ) : bg.kind === "linear" ? (
            <>
              <Color label="From" value={bg.from} onChange={(v) => v && setBg({ ...bg, from: v }, "bg-from")} />
              <Color label="To" value={bg.to} onChange={(v) => v && setBg({ ...bg, to: v }, "bg-to")} />
              <Num label="Angle" value={bg.angle} min={0} max={360} step={15} onChange={(n) => setBg({ ...bg, angle: n }, "bg-angle")} />
            </>
          ) : (
            <Color label="Fallback colour" value={bg.base} onChange={(v) => v && setBg({ ...bg, base: v }, "bg-base")} />
          )}
          <Color label="Around email" value={design.outer} onChange={(v) => v && onChange({ outer: v }, "outer")} />
        </div>
      </Section>
      <Section title="Export">
        <Select
          label="Image format"
          value={design.format ?? "jpeg"}
          options={[
            { value: "jpeg", label: "JPEG — small files (recommended)" },
            { value: "png", label: "PNG — lossless, larger" },
          ]}
          onChange={(v) => onChange({ format: v as "jpeg" | "png" })}
        />
      </Section>
    </>
  );
}

export function PropertiesPanel({
  items,
  variant,
  onPatch,
  onGeom,
  onAlign,
  onResetMobile,
  onPickImage,
  onOrder,
}: {
  items: Laid[];
  layout: Layout;
  variant: Variant;
  /** Patch style/content props on all selected elements. `key` coalesces undo steps. */
  onPatch: (patch: Record<string, unknown>, key?: string) => void;
  onGeom: (g: Partial<{ x: number; y: number; w: number; h: number }>) => void;
  onAlign: (kind: AlignKind) => void;
  onResetMobile: () => void;
  onPickImage: () => void;
  onOrder: (dir: "front" | "back" | "up" | "down") => void;
}) {
  const first = items[0];
  const el = first.el;
  const single = items.length === 1;
  const all = <T extends El["type"]>(t: T) => items.every((i) => i.el.type === t);
  const hasFont = items.every((i) => i.el.type === "text" || i.el.type === "button");
  const hasShape = items.every((i) => i.el.type === "rect" || i.el.type === "ellipse" || i.el.type === "button");
  const mobile = variant === "mobile";
  const anyOverride = items.some((i) => i.el.m);

  return (
    <>
      <Section title={single ? el.name : `${items.length} layers`}>
        <div className="flex gap-1">
          {(
            [
              ["left", "⇤", "Align left"],
              ["hcenter", "↔", "Align horizontal centre"],
              ["right", "⇥", "Align right"],
              ["top", "⤒", "Align top"],
              ["vcenter", "↕", "Align vertical centre"],
              ["bottom", "⤓", "Align bottom"],
            ] as [AlignKind, string, string][]
          ).map(([k, icon, title]) => (
            <button key={k} type="button" title={title + (single ? " (to artboard)" : "")} className={iconBtn} onClick={() => onAlign(k)}>
              {icon}
            </button>
          ))}
        </div>
        <div className="mt-1 flex gap-1">
          <button type="button" className={iconBtn} disabled={items.length < 3} onClick={() => onAlign("hdist")} title="Distribute horizontally">
            ⋯ H
          </button>
          <button type="button" className={iconBtn} disabled={items.length < 3} onClick={() => onAlign("vdist")} title="Distribute vertically">
            ⋮ V
          </button>
          <button type="button" className={iconBtn} onClick={() => onOrder("front")} title="Bring to front  ]">
            Front
          </button>
          <button type="button" className={iconBtn} onClick={() => onOrder("back")} title="Send to back  [">
            Back
          </button>
        </div>
      </Section>

      {single ? (
        <Section
          title={mobile ? "Position · mobile" : "Position"}
          action={
            mobile && anyOverride ? (
              <button type="button" className="text-[10px] text-amber-300 hover:underline" onClick={onResetMobile}>
                Reset to auto
              </button>
            ) : null
          }
        >
          <div className="grid grid-cols-4 gap-1.5">
            <Num label="X" value={first.x} onChange={(n) => onGeom({ x: n })} />
            <Num label="Y" value={first.y} onChange={(n) => onGeom({ y: n })} />
            <Num label="W" value={first.w} min={1} onChange={(n) => onGeom({ w: n })} />
            <Num
              label="H"
              value={first.h}
              min={1}
              disabled={el.type === "text" && el.autoHeight !== false}
              onChange={(n) => onGeom({ h: n })}
            />
          </div>
          {mobile ? (
            <p className="mt-2 text-[10px] leading-snug text-white/40">
              {first.overridden
                ? "This layer has manual mobile geometry. Reset to follow the automatic layout again."
                : "Following the automatic mobile layout. Move or resize it here to override."}
            </p>
          ) : null}
          <div className="mt-2 grid grid-cols-2 gap-1.5">
            <Num label="Opacity %" value={Math.round((el.opacity ?? 1) * 100)} min={0} max={100} step={5} onChange={(n) => onPatch({ opacity: n / 100 }, "opacity")} />
            {mobile ? (
              <label className="flex items-end gap-2 pb-1.5 text-xs text-white/75">
                <input
                  type="checkbox"
                  checked={Boolean(el.m?.hidden ?? el.hidden)}
                  onChange={(e) => onPatch({ m: { ...(el.m ?? {}), hidden: e.target.checked } })}
                />
                Hide on mobile
              </label>
            ) : null}
          </div>
        </Section>
      ) : null}

      {single && all("text") && el.type === "text" ? (
        <Section title="Content">
          <Text label="Text" area value={el.text} onChange={(v) => onPatch({ text: v }, "text")} />
        </Section>
      ) : null}
      {single && el.type === "button" ? (
        <Section title="Content">
          <Text label="Label" value={el.label} onChange={(v) => onPatch({ label: v }, "label")} />
        </Section>
      ) : null}

      {hasFont && (el.type === "text" || el.type === "button") ? (
        <Section title="Typography">
          <div className="grid grid-cols-2 gap-1.5">
            <Select
              label="Font"
              value={el.font}
              options={FONT_FAMILIES.map((f) => ({ value: f, label: f }))}
              onChange={(v) => {
                const ws = weightsFor(v);
                const w = ws.reduce((a, b) => (Math.abs(b - el.weight) < Math.abs(a - el.weight) ? b : a), ws[0]);
                onPatch({ font: v, weight: w });
              }}
            />
            <Select
              label="Weight"
              value={String(el.weight)}
              options={weightsFor(el.font).map((w) => ({ value: String(w), label: String(w) }))}
              onChange={(v) => onPatch({ weight: Number(v) })}
            />
            {mobile && single ? (
              <Num label="Size · mobile" value={first.size} min={4} max={300} onChange={(n) => onPatch({ m: { ...(el.m ?? {}), size: n } }, "msize")} />
            ) : (
              <Num label="Size" value={el.size} min={4} max={300} onChange={(n) => onPatch({ size: n }, "size")} />
            )}
            <Color label="Colour" value={el.color} onChange={(v) => v && onPatch({ color: v }, "color")} />
            {el.type === "text" ? (
              <>
                <Num label="Line height" value={el.lineHeight} min={0.7} max={4} step={0.05} onChange={(n) => onPatch({ lineHeight: n }, "lh")} />
                <Num label="Letter spacing" value={el.letterSpacing} min={-10} max={60} step={0.5} onChange={(n) => onPatch({ letterSpacing: n }, "ls")} />
              </>
            ) : (
              <Num label="Letter spacing" value={el.letterSpacing ?? 0} min={-10} max={60} step={0.5} onChange={(n) => onPatch({ letterSpacing: n }, "ls")} />
            )}
          </div>
          <div className="mt-2 flex gap-1">
            {el.type === "text"
              ? (["left", "center", "right"] as const).map((a) => (
                  <button
                    key={a}
                    type="button"
                    className={`${iconBtn} ${el.align === a ? "!border-[var(--dp-accent)] bg-[rgba(98,67,255,0.25)]" : ""}`}
                    onClick={() => onPatch({ align: a })}
                  >
                    {a === "left" ? "Left" : a === "center" ? "Centre" : "Right"}
                  </button>
                ))
              : null}
            <button
              type="button"
              className={`${iconBtn} ${el.upper ? "!border-[var(--dp-accent)] bg-[rgba(98,67,255,0.25)]" : ""}`}
              onClick={() => onPatch({ upper: !el.upper })}
            >
              AA
            </button>
          </div>
        </Section>
      ) : null}

      {single && el.type === "image" ? (
        <Section title="Image">
          <button type="button" className={`${iconBtn} mb-2 w-full !flex-none`} onClick={onPickImage}>
            {el.src ? "Replace image…" : "Choose image…"}
          </button>
          <Text label="Image URL" value={el.src} placeholder="https://…" onChange={(v) => onPatch({ src: v }, "src")} />
          <div className="mt-2 grid grid-cols-2 gap-1.5">
            <Select
              label="Fit"
              value={el.fit}
              options={[
                { value: "cover", label: "Fill (crop)" },
                { value: "contain", label: "Fit (no crop)" },
              ]}
              onChange={(v) => onPatch({ fit: v })}
            />
            <Num label="Corner radius" value={el.radius} min={0} max={1000} onChange={(n) => onPatch({ radius: n }, "radius")} />
          </div>
        </Section>
      ) : null}

      {hasShape && (el.type === "rect" || el.type === "ellipse" || el.type === "button") ? (
        <Section title="Fill & stroke">
          <div className="grid grid-cols-2 gap-1.5">
            <Color label="Fill" value={el.fill} onChange={(v) => onPatch({ fill: v ?? "transparent" }, "fill")} allowNone />
            <Color label="Gradient to" value={el.fill2} onChange={(v) => onPatch({ fill2: v, angle: el.angle ?? 90 }, "fill2")} allowNone />
            {el.fill2 ? <Num label="Angle" value={el.angle ?? 90} min={0} max={360} step={15} onChange={(n) => onPatch({ angle: n }, "angle")} /> : null}
            {el.type !== "ellipse" ? <Num label="Corner radius" value={el.radius} min={0} max={1000} onChange={(n) => onPatch({ radius: n }, "radius")} /> : null}
            <Color label="Stroke" value={el.stroke} onChange={(v) => onPatch({ stroke: v, strokeWidth: el.strokeWidth ?? 1 }, "stroke")} allowNone />
            {el.stroke ? <Num label="Stroke width" value={el.strokeWidth ?? 1} min={0} max={40} step={0.5} onChange={(n) => onPatch({ strokeWidth: n }, "sw")} /> : null}
            <Color label="Glow / shadow" value={el.shadow} onChange={(v) => onPatch({ shadow: v, shadowBlur: el.shadowBlur ?? 24 }, "shadow")} allowNone />
            {el.shadow ? <Num label="Blur" value={el.shadowBlur ?? 24} min={0} max={200} step={2} onChange={(n) => onPatch({ shadowBlur: n }, "blur")} /> : null}
          </div>
        </Section>
      ) : null}

      {single && el.type === "line" ? (
        <Section title="Line">
          <div className="grid grid-cols-2 gap-1.5">
            <Color label="Colour" value={el.color} onChange={(v) => v && onPatch({ color: v }, "color")} />
            <Num label="Thickness" value={el.h} min={1} max={40} onChange={(n) => onGeom({ h: n })} />
          </div>
        </Section>
      ) : null}

      {single ? (
        <Section title="Link & accessibility">
          <Text label="Link (opens on click)" value={el.link ?? ""} placeholder="https://www.davidperk.com/…" onChange={(v) => onPatch({ link: v || undefined }, "link")} />
          <div className="mt-2">
            <Text
              label={el.type === "image" ? "Alt text" : "Alt text (optional)"}
              value={el.alt ?? ""}
              placeholder={el.type === "image" ? "Describe the image" : "Defaults to the text"}
              onChange={(v) => onPatch({ alt: v || undefined }, "alt")}
            />
          </div>
          <p className="mt-2 text-[10px] leading-snug text-white/40">
            Linked layers become their own clickable slice of the email. Alt text shows when images are blocked.
          </p>
        </Section>
      ) : null}
    </>
  );
}
