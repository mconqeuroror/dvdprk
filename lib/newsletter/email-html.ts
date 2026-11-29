/**
 * Builds the HTML + plain-text email around rendered image slices.
 * Desktop slices are shown by default; clients that honour media queries swap to the
 * mobile artboard below 480px. Everything outside the images (preheader, footer,
 * unsubscribe) is real text so it survives image blocking.
 */
import type { Rendered, RenderedVariant } from "./server-render";

export type EmailChrome = {
  subject: string;
  preheader: string;
  brandName: string;
  postalAddress: string;
  /** Maps a destination link index to the URL placed in the email (tracking redirect or raw). */
  href: (linkIndex: number) => string;
  unsubscribeUrl: string;
  viewUrl?: string;
  openPixelUrl?: string;
};

export function esc(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function isLight(color: string): boolean {
  const m = color.trim().match(/^#([0-9a-f]{6})/i);
  if (!m) return false;
  const n = parseInt(m[1], 16);
  const lum = (0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255;
  return lum > 0.6;
}

function variantTable(v: RenderedVariant, chrome: EmailChrome, altColor: string): string {
  const img = (url: string, w: number, alt: string, pct: boolean) =>
    `<img src="${esc(url)}" width="${Math.round(w)}" alt="${esc(alt)}" style="display:block;width:100%;${
      pct ? "" : `max-width:${v.width}px;`
    }height:auto;border:0;outline:none;text-decoration:none;color:${altColor};font:14px/1.5 Arial,Helvetica,sans-serif;">`;
  const wrap = (inner: string, link: number | undefined) =>
    link === undefined
      ? inner
      : `<a href="${esc(chrome.href(link))}" target="_blank" style="display:block;text-decoration:none;">${inner}</a>`;

  const rows = v.bands
    .map((band) => {
      if (band.cells.length === 1) {
        const c = band.cells[0];
        return `<tr><td style="padding:0;font-size:0;line-height:0;">${wrap(img(c.url, c.w, c.alt, false), c.link)}</td></tr>`;
      }
      const cells = band.cells
        .map(
          (c) =>
            `<td width="${((c.w / v.width) * 100).toFixed(3)}%" valign="top" style="padding:0;font-size:0;line-height:0;">${wrap(
              img(c.url, c.w, c.alt, true),
              c.link,
            )}</td>`,
        )
        .join("");
      return `<tr><td style="padding:0;font-size:0;line-height:0;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;"><tr>${cells}</tr></table></td></tr>`;
    })
    .join("");
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;">${rows}</table>`;
}

export function buildEmail(rendered: Rendered, chrome: EmailChrome): { html: string; text: string } {
  const light = isLight(rendered.outer);
  const fg = light ? "#111111" : "#f3f0fe";
  const muted = light ? "#6b6b76" : "#8f8ca3";
  const pre = chrome.preheader
    ? `<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;mso-hide:all;">${esc(
        chrome.preheader,
      )}${"&#847;&zwnj;&nbsp;".repeat(60)}</div>`
    : "";

  const footerLinks = [
    `<a href="${esc(chrome.unsubscribeUrl)}" style="color:${muted};text-decoration:underline;">Unsubscribe</a>`,
    chrome.viewUrl
      ? `<a href="${esc(chrome.viewUrl)}" style="color:${muted};text-decoration:underline;">View in browser</a>`
      : "",
  ]
    .filter(Boolean)
    .join(" &nbsp;·&nbsp; ");

  const html = `<!doctype html>
<html lang="en" xmlns="http://www.w3.org/1999/xhtml">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="x-apple-disable-message-reformatting">
<meta name="color-scheme" content="${light ? "light" : "dark"}">
<meta name="supported-color-schemes" content="${light ? "light" : "dark"}">
<title>${esc(chrome.subject)}</title>
<style>
body{margin:0;padding:0;-webkit-text-size-adjust:100%;}
img{-ms-interpolation-mode:bicubic;}
.nl-m{display:none;max-height:0;overflow:hidden;mso-hide:all;}
@media only screen and (max-width:480px){
.nl-d{display:none!important;max-height:0!important;overflow:hidden!important;}
.nl-m{display:block!important;max-height:none!important;overflow:visible!important;}
}
</style>
</head>
<body style="margin:0;padding:0;background:${rendered.outer};">
${pre}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${rendered.outer}" style="background:${rendered.outer};border-collapse:collapse;">
<tr><td align="center" style="padding:0;">
<!--[if mso]><table role="presentation" width="600" align="center" cellpadding="0" cellspacing="0" border="0"><tr><td><![endif]-->
<div class="nl-d" style="max-width:600px;margin:0 auto;">${variantTable(rendered.desktop, chrome, fg)}</div>
<!--[if !mso]><!-->
<div class="nl-m" style="display:none;max-height:0;overflow:hidden;mso-hide:all;">${variantTable(rendered.mobile, chrome, fg)}</div>
<!--<![endif]-->
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:600px;margin:0 auto;border-collapse:collapse;">
<tr><td align="center" style="padding:24px 24px 32px;font:12px/1.6 Arial,Helvetica,sans-serif;color:${muted};">
You're receiving this because you subscribed to ${esc(chrome.brandName)}.<br>
${footerLinks}${chrome.postalAddress ? `<br>${esc(chrome.postalAddress)}` : ""}
</td></tr>
</table>
<!--[if mso]></td></tr></table><![endif]-->
</td></tr>
</table>
${chrome.openPixelUrl ? `<img src="${esc(chrome.openPixelUrl)}" width="1" height="1" alt="" style="display:block;width:1px;height:1px;border:0;opacity:0;">` : ""}
</body>
</html>`;

  const lines: string[] = [];
  for (const band of rendered.desktop.bands) {
    for (const c of band.cells) {
      if (c.alt) lines.push(c.alt);
      if (c.link !== undefined) lines.push(chrome.href(c.link));
      if (c.alt || c.link !== undefined) lines.push("");
    }
  }
  const text = [
    chrome.subject,
    "",
    ...lines,
    "—",
    `You're receiving this because you subscribed to ${chrome.brandName}.`,
    `Unsubscribe: ${chrome.unsubscribeUrl}`,
    chrome.viewUrl ? `View in browser: ${chrome.viewUrl}` : "",
    chrome.postalAddress,
  ]
    .filter((l, i, a) => !(l === "" && a[i - 1] === ""))
    .join("\n")
    .trim();

  return { html, text };
}
