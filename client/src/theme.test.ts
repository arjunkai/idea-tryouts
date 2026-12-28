import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import page from "../index.html?raw";
import sheet from "./styles.css?raw";
import {
  resolveTheme,
  THEME_CHOICES,
  THEME_COLOUR,
  THEME_KEY,
  type Theme,
  themeChoice,
  themeStore,
} from "./theme";

/**
 * The two looks (decision 168). Three things are held here: what a saved choice means, that the
 * few lines in the page's head agree with `theme.ts` (they run before any module, so they cannot
 * import it), and that every pair of text and surface in both looks meets WCAG AA.
 */

describe("the choice of look", () => {
  it("reads a saved choice, and follows the computer for anything else", () => {
    expect(themeChoice("light")).toBe("light");
    expect(themeChoice("dark")).toBe("dark");
    for (const saved of [null, undefined, "", "system", "sepia"]) expect(themeChoice(saved)).toBe("system");
  });

  it("draws the chosen look, or the computer's own", () => {
    expect(resolveTheme("light", true)).toBe("light");
    expect(resolveTheme("dark", false)).toBe("dark");
    expect(resolveTheme("system", true)).toBe("dark");
    expect(resolveTheme("system", false)).toBe("light");
  });

  it("keeps a choice for the page where the browser will not store one", () => {
    // Storage that refuses everything, as a private window or a setting can make it.
    const refuse = (): never => {
      throw new Error("storage is closed to this page");
    };
    const before = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: { getItem: refuse, setItem: refuse, removeItem: refuse },
    });
    try {
      let heard = 0;
      const stop = themeStore.subscribe(() => {
        heard += 1;
      });
      // The switch goes round every choice, and each one is the one in force after its press.
      for (const choice of THEME_CHOICES) {
        themeStore.set(choice);
        expect(themeStore.choice()).toBe(choice);
      }
      expect(heard).toBe(THEME_CHOICES.length);
      themeStore.set("dark");
      expect(themeStore.theme()).toBe("dark");
      themeStore.set("light");
      expect(themeStore.theme()).toBe("light");
      stop();
    } finally {
      if (before) Object.defineProperty(globalThis, "localStorage", before);
      else Reflect.deleteProperty(globalThis, "localStorage");
    }
  });
});

/** Runs the script in the page's head against a made-up browser, and says what it set. */
function headScript(saved: string | null, systemDark: boolean, storageFails = false) {
  const source = /<script>([\s\S]*?)<\/script>/.exec(page)?.[1] ?? "";
  const meta = { content: /<meta name="theme-color" content="([^"]+)"/.exec(page)?.[1] ?? "" };
  const dataset: Record<string, string> = {};
  const fakeDocument = {
    documentElement: { dataset },
    querySelector: () => ({
      setAttribute: (_name: string, value: string) => {
        meta.content = value;
      },
    }),
  };
  const storage = {
    getItem: (key: string) => {
      if (storageFails) throw new Error("no storage");
      return key === THEME_KEY ? saved : null;
    },
  };
  // The repository's own page, run in a context that holds nothing but these three stand-ins.
  runInNewContext(source, {
    localStorage: storage,
    matchMedia: () => ({ matches: systemDark }),
    document: fakeDocument,
  });
  return { theme: dataset.theme, colour: meta.content };
}

describe("the look before the first paint", () => {
  it("is set by a script in the page's head", () => {
    expect(page).toMatch(/<script>[\s\S]*dataset\.theme[\s\S]*<\/script>[\s\S]*<script type="module"/);
    expect(page).toContain(`localStorage.getItem("${THEME_KEY}")`);
  });

  it("agrees with theme.ts for every saved choice and either setting of the computer", () => {
    for (const saved of [null, "light", "dark", "system", "sepia"])
      for (const systemDark of [false, true]) {
        const want = resolveTheme(themeChoice(saved), systemDark);
        expect(headScript(saved, systemDark)).toEqual({ theme: want, colour: THEME_COLOUR[want] });
      }
  });

  it("falls back to day when the browser will not say what was saved", () => {
    expect(headScript("dark", true, true).theme).toBe("light");
  });
});

// ── Contrast ──────────────────────────────────────────────────────────────

const css = sheet.replace(/\r\n/g, "\n").replace(/\/\*[\s\S]*?\*\//g, "");

/** What one block of the stylesheet names, by token. */
function tokens(selector: string): Record<string, string> {
  const at = css.indexOf(`\n${selector} {`);
  const body = css.slice(at, css.indexOf("}", at));
  return Object.fromEntries([...body.matchAll(/--([a-z0-9-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2]]));
}
const both = tokens(":root");
const LOOKS = {
  light: { ...both, ...tokens('[data-theme="light"]') },
  dark: { ...both, ...tokens('[data-theme="dark"]') },
} as Record<Theme, Record<string, string>>;

type Rgb = [number, number, number];
function rgb(colour: string, under: Rgb = [255, 255, 255]): Rgb {
  const hex = /^#([0-9a-f]{6})$/i.exec(colour)?.[1];
  if (hex) return [0, 2, 4].map((i) => Number.parseInt(hex.slice(i, i + 2), 16)) as Rgb;
  const m = /^rgba\(([^)]+)\)$/.exec(colour)?.[1]?.split(",").map(Number);
  if (m?.length !== 4) throw new Error(`no colour: ${colour}`);
  const [r, g, b, a] = m as [number, number, number, number];
  return [r, g, b].map((c, i) => c * a + (under[i] as number) * (1 - a)) as Rgb;
}
function luminance(c: Rgb): number {
  const [r, g, b] = c.map((x) => {
    const v = x / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  }) as Rgb;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a: Rgb, b: Rgb): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

/** Words on what they are written on: 4.5 to 1 (WCAG 1.4.3). */
const WORDS: Array<[string, string[]]> = [
  ["ink", ["page", "menu", "box", "soft", "ctl", "ctl2", "pick", "over", "thumb"]],
  ["body", ["page", "menu", "box", "over"]],
  ["quiet", ["page", "menu", "box", "soft", "over", "ctl", "pick"]],
  ["bad", ["page", "box", "soft", "over", "badfill"]],
  // The five grades stand in lists, beside an open idea and in a box.
  ["a", ["page", "box", "pick"]],
  ["b", ["page", "box", "pick"]],
  ["c", ["page", "box", "pick"]],
  ["d", ["page", "box", "pick"]],
  ["f", ["page", "box", "pick"]],
  ["goldink", ["gold", "gold2"]],
];
/** What alone shows where the keyboard is, or that something is on: 3 to 1 on what lies round it (WCAG 1.4.11). */
const MARKS: Array<[string, string[]]> = [
  ["ink", ["page", "menu", "box", "soft", "over", "ctl"]],
  ["quiet", ["page", "menu", "box", "soft", "over"]],
];

describe("contrast in both looks", () => {
  it("knows each look's page by the colour the browser's own bar takes", () => {
    expect(LOOKS.light.page).toBe(THEME_COLOUR.light);
    expect(LOOKS.dark.page).toBe(THEME_COLOUR.dark);
  });

  for (const look of ["light", "dark"] as const) {
    const c = LOOKS[look];
    const short = (pairs: Array<[string, string[]]>, least: number): string[] =>
      pairs.flatMap(([word, grounds]) =>
        grounds
          .map((on) => {
            const ground = rgb(c[on] ?? "", rgb(c.page ?? ""));
            return { word, on, ratio: contrast(rgb(c[word] ?? "", ground), ground) };
          })
          .filter((p) => !(p.ratio >= least))
          .map((p) => `${p.word} on ${p.on}: ${p.ratio.toFixed(2)}`),
      );

    it(`${look}: words read at 4.5 to 1 on everything they are written on`, () => {
      expect(short(WORDS, 4.5)).toEqual([]);
    });
    it(`${look}: a ring, a mark and an icon read at 3 to 1`, () => {
      expect(short(MARKS, 3)).toEqual([]);
    });
  }
});
