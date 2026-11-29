/** Font files shipped in /public/fonts/nl — loaded by the browser editor and registered on the server. */
export const FONT_FILES: { family: string; weight: number; file: string }[] = [
  { family: "Syne", weight: 400, file: "syne-400" },
  { family: "Syne", weight: 600, file: "syne-600" },
  { family: "Syne", weight: 700, file: "syne-700" },
  { family: "Syne", weight: 800, file: "syne-800" },
  { family: "DM Sans", weight: 400, file: "dm-sans-400" },
  { family: "DM Sans", weight: 500, file: "dm-sans-500" },
  { family: "DM Sans", weight: 700, file: "dm-sans-700" },
  { family: "Inter", weight: 400, file: "inter-400" },
  { family: "Inter", weight: 600, file: "inter-600" },
  { family: "Inter", weight: 800, file: "inter-800" },
  { family: "Playfair Display", weight: 400, file: "playfair-display-400" },
  { family: "Playfair Display", weight: 700, file: "playfair-display-700" },
  { family: "Bebas Neue", weight: 400, file: "bebas-neue-400" },
  { family: "JetBrains Mono", weight: 400, file: "jetbrains-mono-400" },
  { family: "JetBrains Mono", weight: 700, file: "jetbrains-mono-700" },
];

export function weightsFor(family: string): number[] {
  return FONT_FILES.filter((f) => f.family === family).map((f) => f.weight);
}

const LATIN_RANGE =
  "U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD";
const LATIN_EXT_RANGE =
  "U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF";

/** Loads every composer font into the document so canvas text matches the server render. */
export async function loadEditorFonts(): Promise<void> {
  if (typeof document === "undefined") return;
  const jobs: Promise<unknown>[] = [];
  for (const f of FONT_FILES) {
    for (const [suffix, range] of [
      ["", LATIN_RANGE],
      ["-ext", LATIN_EXT_RANGE],
    ] as const) {
      const face = new FontFace(f.family, `url(/fonts/nl/${f.file}${suffix}.woff2)`, {
        weight: String(f.weight),
        style: "normal",
        unicodeRange: range,
      });
      document.fonts.add(face);
      // Only the base subset is awaited; latin-ext loads on demand.
      if (!suffix) jobs.push(face.load().catch(() => null));
    }
  }
  await Promise.all(jobs);
}
