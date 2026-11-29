"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { computeBands, computeLayout, type Ctx2D } from "@/lib/newsletter/layout";
import { drawDesign, type ImageLookup } from "@/lib/newsletter/render";
import type { Design, Variant } from "@/lib/newsletter/types";

type Device = { id: string; label: string; width: number; height: number; variant: Variant; kind: "desktop" | "phone" | "tablet" };

/**
 * Viewports that matter for email. Phones get the mobile artboard scaled to the
 * device width (exactly what the fluid <img> does in the client); anything wider
 * than 480px gets the 600px desktop artboard.
 */
const DEVICES: Device[] = [
  { id: "desktop", label: "Desktop · Gmail / Outlook", width: 900, height: 700, variant: "desktop", kind: "desktop" },
  { id: "ipad", label: "iPad · 768", width: 768, height: 900, variant: "desktop", kind: "tablet" },
  { id: "iphone-max", label: "iPhone Pro Max · 430", width: 430, height: 780, variant: "mobile", kind: "phone" },
  { id: "iphone", label: "iPhone 15 · 393", width: 393, height: 740, variant: "mobile", kind: "phone" },
  { id: "android", label: "Android · 360", width: 360, height: 720, variant: "mobile", kind: "phone" },
  { id: "se", label: "iPhone SE · 320", width: 320, height: 568, variant: "mobile", kind: "phone" },
];

export function PreviewModal({
  design,
  name,
  getImage,
  onClose,
}: {
  design: Design;
  name: string;
  getImage: ImageLookup;
  onClose: () => void;
}) {
  const [deviceId, setDeviceId] = useState("iphone");
  const [imagesOff, setImagesOff] = useState(false);
  const [hotspots, setHotspots] = useState(false);
  const [lightClient, setLightClient] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const device = DEVICES.find((d) => d.id === deviceId) ?? DEVICES[0];

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  // Rendered width of the email inside this device.
  const emailWidth = device.variant === "mobile" ? device.width : 600;

  const { layout, bands } = useMemo(() => {
    const ctx = document.createElement("canvas").getContext("2d") as Ctx2D;
    const l = computeLayout(ctx, design, device.variant);
    return { layout: l, bands: computeBands(l) };
  }, [design, device.variant]);

  const k = emailWidth / layout.width;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || imagesOff) return;
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    canvas.width = Math.round(emailWidth * dpr);
    canvas.height = Math.round(layout.height * k * dpr);
    const ctx = canvas.getContext("2d") as Ctx2D;
    drawDesign(ctx, design, layout, { scale: dpr * k, getImage });
  }, [design, layout, emailWidth, k, getImage, imagesOff]);

  const clientBg = lightClient ? "#f2f3f5" : "#111318";
  const chromeText = lightClient ? "#202124" : "#e8eaed";
  const chromeMuted = lightClient ? "#5f6368" : "#9aa0a6";
  const totalSlices = bands.reduce((a, b) => a + b.cells.length, 0);

  const toggle = (on: boolean) =>
    `rounded-md border px-2.5 py-1.5 text-xs ${on ? "border-[var(--dp-accent)] bg-[rgba(98,67,255,0.25)] text-white" : "border-white/10 text-white/70 hover:bg-white/5"}`;

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-black/85 backdrop-blur-sm">
      <div className="flex flex-wrap items-center gap-2 border-b border-white/10 bg-[#0b0d14] px-4 py-2.5">
        <span className="mr-2 text-sm font-semibold text-white">Preview</span>
        {DEVICES.map((d) => (
          <button key={d.id} type="button" className={toggle(d.id === deviceId)} onClick={() => setDeviceId(d.id)}>
            {d.label}
          </button>
        ))}
        <span className="mx-1 h-5 w-px bg-white/10" />
        <button type="button" className={toggle(hotspots)} onClick={() => setHotspots((v) => !v)}>
          Click areas
        </button>
        <button type="button" className={toggle(imagesOff)} onClick={() => setImagesOff((v) => !v)}>
          Images blocked
        </button>
        <button type="button" className={toggle(lightClient)} onClick={() => setLightClient((v) => !v)}>
          Light client
        </button>
        <span className="ml-auto text-[11px] text-white/45">
          {layout.variant} artboard {layout.width}×{Math.round(layout.height)} → shown at {emailWidth}px · {totalSlices} image
          {totalSlices === 1 ? "" : "s"}
        </span>
        <button type="button" className="rounded-md bg-white px-3 py-1.5 text-xs font-semibold text-black" onClick={onClose}>
          Close
        </button>
      </div>

      <div className="flex min-h-0 flex-1 items-start justify-center overflow-auto p-6">
        <div
          className="shrink-0 overflow-hidden shadow-2xl"
          style={{
            width: device.width + (device.kind === "desktop" ? 0 : 20),
            borderRadius: device.kind === "phone" ? 38 : device.kind === "tablet" ? 24 : 10,
            border: device.kind === "desktop" ? "1px solid rgba(255,255,255,0.12)" : "10px solid #1c1d22",
            background: clientBg,
          }}
        >
          {/* Mail client chrome */}
          <div style={{ padding: device.kind === "phone" ? "14px 14px 10px" : "14px 20px 12px", borderBottom: `1px solid ${lightClient ? "#dadce0" : "#26282e"}` }}>
            <div style={{ color: chromeText, fontSize: device.kind === "phone" ? 17 : 20, fontWeight: 600, lineHeight: 1.25 }}>{name || "Subject line"}</div>
            <div className="mt-2 flex items-center gap-2">
              <div className="flex h-8 w-8 items-center justify-center rounded-full bg-[var(--dp-accent)] text-xs font-bold text-white">DP</div>
              <div style={{ fontSize: 12, lineHeight: 1.35 }}>
                <div style={{ color: chromeText, fontWeight: 600 }}>David Perk</div>
                <div style={{ color: chromeMuted }}>to me</div>
              </div>
            </div>
          </div>
          <div style={{ maxHeight: device.height, overflowY: "auto", background: design.outer }}>
            <div style={{ width: emailWidth, margin: "0 auto", position: "relative" }}>
              {imagesOff ? (
                <div>
                  {bands.map((band, bi) => (
                    <div key={bi} style={{ display: "flex" }}>
                      {band.cells.map((c, ci) => (
                        <div
                          key={ci}
                          style={{
                            width: c.w * k,
                            height: c.h * k,
                            boxSizing: "border-box",
                            border: "1px solid rgba(128,128,128,0.45)",
                            color: c.link ? "#8ab4f8" : chromeText,
                            textDecoration: c.link ? "underline" : "none",
                            font: "13px/1.45 Arial, sans-serif",
                            padding: 6,
                            overflow: "hidden",
                          }}
                        >
                          {c.alt || <span style={{ opacity: 0.4 }}>(no alt text)</span>}
                        </div>
                      ))}
                    </div>
                  ))}
                </div>
              ) : (
                <canvas ref={canvasRef} style={{ display: "block", width: emailWidth, height: layout.height * k }} />
              )}
              {hotspots && !imagesOff
                ? bands.flatMap((band, bi) =>
                    band.cells.map((c, ci) => (
                      <div
                        key={`${bi}-${ci}`}
                        title={c.link ?? "not clickable"}
                        style={{
                          position: "absolute",
                          left: c.x * k,
                          top: c.y * k,
                          width: c.w * k,
                          height: c.h * k,
                          boxSizing: "border-box",
                          border: c.link ? "1.5px solid #22d3ee" : "1px dashed rgba(255,255,255,0.22)",
                          background: c.link ? "rgba(34,211,238,0.16)" : "transparent",
                          color: "#cffafe",
                          font: "600 10px/1.2 ui-monospace, monospace",
                          padding: 3,
                          overflow: "hidden",
                          whiteSpace: "nowrap",
                          textOverflow: "ellipsis",
                        }}
                      >
                        {c.link ? `↗ ${c.link.replace(/^https?:\/\//, "")}` : ""}
                      </div>
                    )),
                  )
                : null}
            </div>
            <div style={{ textAlign: "center", padding: "20px 16px 28px", font: "12px/1.6 Arial, sans-serif", color: "#8f8ca3" }}>
              You&apos;re receiving this because you subscribed to David Perk.
              <br />
              <u>Unsubscribe</u> · <u>View in browser</u>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
