/**
 * Starter designs. Each template is a vertical stack that measures its own text, so
 * the same builder serves the composer's "New from template" and the API/MCP
 * (`template` + `content`) path where an agent only supplies copy and image URLs.
 */
import { applyTextStyle, wrapText, type Ctx2D } from "./layout";
import {
  BRAND,
  DESKTOP_WIDTH,
  newId,
  type Background,
  type Design,
  type El,
  type TextEl,
} from "./types";

export type TemplateContent = {
  eyebrow?: string;
  headline?: string;
  subheadline?: string;
  /** Paragraphs separated by a blank line. */
  body?: string;
  image_url?: string;
  image_alt?: string;
  /** Up to 3 stat cards, e.g. { value: "+4.2%", label: "EURUSD week" }. */
  stats?: { value: string; label: string }[];
  /** Up to 6 short bullet points. */
  bullets?: string[];
  cta_label?: string;
  cta_url?: string;
  secondary_label?: string;
  secondary_url?: string;
  quote?: string;
  quote_author?: string;
  /** Small closing line inside the image (the legal footer is added to the email itself). */
  footer_note?: string;
  /** Override the brand accent colour. */
  accent?: string;
  /** Show the DP logo at the top (default true). */
  logo?: boolean;
};

type Theme = {
  background: Background;
  text: string;
  muted: string;
  accent: string;
  accentSoft: string;
  card: string;
  cardStroke: string;
  hairline: string;
  buttonText: string;
};

type Section =
  | "logo"
  | "eyebrow"
  | "headline"
  | "subheadline"
  | "image"
  | "stats"
  | "body"
  | "bullets"
  | "quote"
  | "cta"
  | "footer";

export type TemplateInfo = {
  id: string;
  name: string;
  description: string;
  sections: Section[];
  theme: (accent: string) => Theme;
  sample: TemplateContent;
};

const dark = (preset: "aurora" | "spotlight" | "grid" | "candles" | "mesh") =>
  (accent: string): Theme => ({
    background: { kind: "preset", preset, base: BRAND.bg, accent },
    text: "#ffffff",
    muted: "rgba(243,240,254,0.72)",
    accent,
    accentSoft: "#b3a4ff",
    card: "rgba(255,255,255,0.055)",
    cardStroke: "rgba(255,255,255,0.11)",
    hairline: "rgba(255,255,255,0.12)",
    buttonText: "#ffffff",
  });

const light = (accent: string): Theme => ({
  background: { kind: "preset", preset: "paper", base: "#f7f6fb", accent },
  text: "#0b0a14",
  muted: "rgba(11,10,20,0.68)",
  accent,
  accentSoft: accent,
  card: "#ffffff",
  cardStroke: "rgba(11,10,20,0.09)",
  hairline: "rgba(11,10,20,0.12)",
  buttonText: "#ffffff",
});

export const TEMPLATES: TemplateInfo[] = [
  {
    id: "market-recap",
    name: "Market recap",
    description:
      "Weekly recap: headline, three stat cards, commentary, key levels as bullets and one CTA. Candlestick header.",
    sections: ["logo", "eyebrow", "headline", "subheadline", "stats", "body", "bullets", "cta", "footer"],
    theme: dark("candles"),
    sample: {
      eyebrow: "Weekly market recap",
      headline: "Dollar strength returns as yields climb",
      subheadline: "What moved, what I traded, and the levels I'm watching next week.",
      stats: [
        { value: "+4.2%", label: "Account week" },
        { value: "7 / 9", label: "Winning trades" },
        { value: "1 : 2.8", label: "Avg. risk-reward" },
      ],
      body: "The week opened with a clean liquidity sweep under Monday's low before price delivered straight into the daily imbalance.\n\nI stayed patient through the mid-week chop and only took setups aligned with the higher-timeframe draw.",
      bullets: ["EURUSD — 1.0820 is the line in the sand", "GBPUSD — looking for a retrace into 1.2710", "XAUUSD — bullish above 2,645"],
      cta_label: "Watch the full breakdown",
      cta_url: "https://www.davidperk.com/basic-course",
      footer_note: "Trade safe — David",
    },
  },
  {
    id: "announcement",
    name: "Announcement",
    description:
      "One big message under a spotlight: headline, supporting line, optional hero image, short body and CTA.",
    sections: ["logo", "eyebrow", "headline", "subheadline", "image", "body", "cta", "footer"],
    theme: dark("spotlight"),
    sample: {
      eyebrow: "New",
      headline: "Mentorship doors open Monday",
      subheadline: "Twelve seats. Live sessions, trade reviews and a direct line to me.",
      body: "If you've finished the basic course and want structure, accountability and feedback on your own executions, this is the next step.",
      cta_label: "Book a call",
      cta_url: "https://www.davidperk.com/book",
    },
  },
  {
    id: "course-promo",
    name: "Course promo",
    description:
      "Image-led promo: hero image, headline, benefit bullets, testimonial quote, primary and secondary CTA.",
    sections: ["logo", "image", "eyebrow", "headline", "subheadline", "bullets", "quote", "cta", "footer"],
    theme: dark("aurora"),
    sample: {
      eyebrow: "Free basic course",
      headline: "Learn the model I trade every day",
      subheadline: "Six modules. No fluff. Start today and finish this weekend.",
      bullets: ["Market structure that actually holds", "Where liquidity sits — and why price goes there", "A repeatable entry checklist", "Risk rules that keep you in the game"],
      quote: "First month following the checklist I stopped overtrading. That alone paid for everything.",
      quote_author: "Marek, student",
      cta_label: "Start the course",
      cta_url: "https://www.davidperk.com/basic-course",
      secondary_label: "or book a call →",
      secondary_url: "https://www.davidperk.com/book",
    },
  },
  {
    id: "grid-note",
    name: "Trader's note",
    description:
      "Letter-style note on a subtle grid: headline, longer body copy, quote and CTA. Best for personal updates.",
    sections: ["logo", "eyebrow", "headline", "body", "quote", "cta", "footer"],
    theme: dark("grid"),
    sample: {
      eyebrow: "A note from David",
      headline: "The trade I didn't take",
      body: "Thursday gave me a textbook setup — and I passed on it.\n\nNot because the model was wrong, but because I'd already hit my weekly target and my rules say the week is done.\n\nDiscipline is rarely exciting. It's also the only edge that compounds.",
      quote: "Protect the week first. Profit is what's left over.",
      cta_label: "Read the full journal",
      cta_url: "https://www.davidperk.com",
      footer_note: "See you on the charts — David",
    },
  },
  {
    id: "minimal-light",
    name: "Minimal light",
    description: "Clean light layout for text-forward updates: headline, body, bullets and CTA.",
    sections: ["logo", "eyebrow", "headline", "subheadline", "body", "bullets", "cta", "footer"],
    theme: light,
    sample: {
      eyebrow: "Update",
      headline: "Three changes to the community this month",
      subheadline: "Short version below — details in Discord.",
      bullets: ["Daily bias posts move to 07:30 CET", "New Friday trade-review call", "Journal template v2 is live"],
      cta_label: "Open Discord",
      cta_url: "https://www.davidperk.com",
    },
  },
  {
    id: "blank",
    name: "Blank (brand background)",
    description: "Just the brand background and logo — design from scratch.",
    sections: ["logo"],
    theme: dark("mesh"),
    sample: {},
  },
];

export function getTemplate(id: string): TemplateInfo | undefined {
  return TEMPLATES.find((t) => t.id === id);
}

const PAD = 40;
const INNER = DESKTOP_WIDTH - PAD * 2;

function textHeight(ctx: Ctx2D, t: Omit<TextEl, "id" | "name" | "x" | "y" | "h" | "type">) {
  applyTextStyle(ctx, t.weight, t.size, t.font, t.letterSpacing);
  const content = t.upper ? t.text.toUpperCase() : t.text;
  const lines = wrapText(ctx, content, t.w);
  if ("letterSpacing" in ctx) (ctx as unknown as { letterSpacing: string }).letterSpacing = "0px";
  return Math.ceil(lines.length * t.size * t.lineHeight);
}

/** Builds a design from a template and content. `ctx` is only used to measure text. */
export function buildTemplate(
  ctx: Ctx2D,
  templateId: string,
  content: TemplateContent = {},
  /** `placeholders` keeps an empty image frame when no image_url is given (composer use). */
  opts: { placeholders?: boolean } = {},
): Design {
  const info = getTemplate(templateId) ?? TEMPLATES[0];
  const c: TemplateContent = content;
  const accent = /^#[0-9a-fA-F]{6}$/.test(c.accent ?? "") ? (c.accent as string) : BRAND.accent;
  const th = info.theme(accent);
  const els: El[] = [];
  let y = 44;

  const addText = (
    name: string,
    text: string,
    style: Partial<TextEl> & { size: number },
    x = PAD,
    w = INNER,
  ) => {
    const base = {
      text,
      font: "DM Sans",
      weight: 400,
      color: th.text,
      align: "center" as const,
      lineHeight: 1.45,
      letterSpacing: 0,
      w,
      ...style,
    };
    const h = textHeight(ctx, base);
    const el: TextEl = { id: newId(), name, type: "text", x, y, h, autoHeight: true, ...base };
    els.push(el);
    return h;
  };

  for (const section of info.sections) {
    switch (section) {
      case "logo": {
        if (c.logo === false) break;
        els.push({
          id: newId(),
          name: "Logo",
          type: "image",
          x: (DESKTOP_WIDTH - 76) / 2,
          y,
          w: 76,
          h: 42,
          src: "/logo-nav.svg",
          fit: "contain",
          radius: 0,
          alt: "David Perk",
          link: "https://www.davidperk.com",
        });
        y += 42 + 34;
        break;
      }
      case "eyebrow": {
        if (!c.eyebrow) break;
        y += addText("Eyebrow", c.eyebrow, {
          size: 12,
          weight: 700,
          color: th.accentSoft,
          letterSpacing: 3,
          upper: true,
          lineHeight: 1.4,
        });
        y += 14;
        break;
      }
      case "headline": {
        if (!c.headline) break;
        const size = c.headline.length > 60 ? 34 : c.headline.length > 34 ? 40 : 46;
        y += addText("Headline", c.headline, {
          size,
          weight: 800,
          font: "Syne",
          lineHeight: 1.12,
          letterSpacing: -0.5,
        });
        y += 18;
        break;
      }
      case "subheadline": {
        if (!c.subheadline) break;
        y += addText("Subheadline", c.subheadline, { size: 18, color: th.muted, lineHeight: 1.5 }, PAD + 20, INNER - 40);
        y += 30;
        break;
      }
      case "image": {
        if (!c.image_url && !opts.placeholders) break;
        const h = 300;
        els.push({
          id: newId(),
          name: "Hero image",
          type: "image",
          x: PAD,
          y,
          w: INNER,
          h,
          src: c.image_url ?? "",
          fit: "cover",
          radius: 18,
          alt: c.image_alt,
          link: c.cta_url,
        });
        y += h + 34;
        break;
      }
      case "stats": {
        const stats = (c.stats ?? []).slice(0, 3);
        if (!stats.length) break;
        const gap = 12;
        const w = (INNER - gap * (stats.length - 1)) / stats.length;
        const h = 104;
        stats.forEach((s, i) => {
          const x = PAD + i * (w + gap);
          els.push({
            id: newId(),
            name: `Stat card ${i + 1}`,
            type: "rect",
            x,
            y,
            w,
            h,
            radius: 16,
            fill: th.card,
            stroke: th.cardStroke,
            strokeWidth: 1,
          });
          els.push({
            id: newId(),
            name: `Stat value ${i + 1}`,
            type: "text",
            x: x + 8,
            y: y + 22,
            w: w - 16,
            h: 34,
            text: s.value,
            font: "Syne",
            weight: 800,
            size: stats.length === 3 ? 26 : 32,
            color: th.text,
            align: "center",
            lineHeight: 1.2,
            letterSpacing: 0,
            autoHeight: true,
          });
          els.push({
            id: newId(),
            name: `Stat label ${i + 1}`,
            type: "text",
            x: x + 8,
            y: y + 64,
            w: w - 16,
            h: 18,
            text: s.label,
            font: "DM Sans",
            weight: 500,
            size: 12,
            color: th.muted,
            align: "center",
            lineHeight: 1.4,
            letterSpacing: 1,
            upper: true,
            autoHeight: true,
          });
        });
        y += h + 34;
        break;
      }
      case "body": {
        if (!c.body) break;
        y += addText("Body", c.body.replace(/\n{3,}/g, "\n\n"), {
          size: 16,
          color: th.muted,
          align: "left",
          lineHeight: 1.62,
        });
        y += 30;
        break;
      }
      case "bullets": {
        const bullets = (c.bullets ?? []).filter(Boolean).slice(0, 6);
        if (!bullets.length) break;
        const top = y;
        const cardIndex = els.length;
        y += 22;
        bullets.forEach((b, i) => {
          els.push({
            id: newId(),
            name: `Bullet dot ${i + 1}`,
            type: "ellipse",
            x: PAD + 24,
            y: y + 8,
            w: 8,
            h: 8,
            fill: th.accent,
            shadow: th.accent,
            shadowBlur: 10,
          });
          y += addText(
            `Bullet ${i + 1}`,
            b,
            { size: 15.5, weight: 500, align: "left", lineHeight: 1.5 },
            PAD + 46,
            INNER - 70,
          );
          y += 12;
        });
        y += 10;
        els.splice(cardIndex, 0, {
          id: newId(),
          name: "Bullets card",
          type: "rect",
          x: PAD,
          y: top,
          w: INNER,
          h: y - top,
          radius: 18,
          fill: th.card,
          stroke: th.cardStroke,
          strokeWidth: 1,
        });
        y += 34;
        break;
      }
      case "quote": {
        if (!c.quote) break;
        els.push({
          id: newId(),
          name: "Quote bar",
          type: "rect",
          x: PAD,
          y,
          w: 3,
          h: 10,
          radius: 2,
          fill: th.accent,
        });
        const barIndex = els.length - 1;
        const top = y;
        y += addText(
          "Quote",
          `“${c.quote}”`,
          { size: 19, font: "Playfair Display", weight: 400, align: "left", lineHeight: 1.5 },
          PAD + 22,
          INNER - 22,
        );
        if (c.quote_author) {
          y += 10;
          y += addText(
            "Quote author",
            c.quote_author,
            { size: 13, weight: 700, color: th.accentSoft, align: "left", letterSpacing: 1, upper: true },
            PAD + 22,
            INNER - 22,
          );
        }
        els[barIndex].h = y - top;
        y += 36;
        break;
      }
      case "cta": {
        if (!c.cta_label) break;
        applyTextStyle(ctx, 700, 16, "DM Sans", 0);
        const w = Math.min(INNER, Math.max(220, Math.ceil(ctx.measureText(c.cta_label).width) + 76));
        y += 4;
        els.push({
          id: newId(),
          name: "CTA button",
          type: "button",
          x: (DESKTOP_WIDTH - w) / 2,
          y,
          w,
          h: 54,
          label: c.cta_label,
          font: "DM Sans",
          weight: 700,
          size: 16,
          color: th.buttonText,
          fill: th.accent,
          radius: 999,
          shadow: th.accent,
          shadowBlur: 28,
          link: c.cta_url,
        });
        y += 54;
        if (c.secondary_label) {
          y += 18;
          const before = els.length;
          y += addText("Secondary link", c.secondary_label, { size: 14, weight: 500, color: th.muted }, 150, 300);
          if (c.secondary_url) els[before].link = c.secondary_url;
        }
        y += 44;
        break;
      }
      case "footer": {
        els.push({
          id: newId(),
          name: "Divider",
          type: "line",
          x: PAD,
          y,
          w: INNER,
          h: 1,
          color: th.hairline,
        });
        y += 24;
        y += addText("Footer note", c.footer_note ?? "David Perk · davidperk.com", {
          size: 13,
          color: th.muted,
          lineHeight: 1.4,
        });
        y += 4;
        break;
      }
    }
  }

  const bg = th.background;
  return {
    v: 1,
    height: Math.max(320, Math.ceil(y + 40)),
    mobileHeight: null,
    outer: bg.kind === "preset" ? bg.base : BRAND.bg,
    background: bg,
    elements: els,
    guides: { x: [], y: [] },
    format: "jpeg",
  };
}
