import { describe, expect, it } from "vitest";
import sheet from "./styles.css?raw";

/**
 * The design's own rules (the owner's pick of 2026-12-26, `design/pro` in the playtest folder), held here so that a page
 * can't wander from them: every size of type, corner, colour and time is one of the tokens at the head of styles.css. What
 * stands outside them is named below, each with its reason; a new one is asked about first.
 */
const css = sheet.replace(/\r\n/g, "\n").replace(/\/\*[\s\S]*?\*\//g, "");
const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({
  selector: (m[1] as string).replace(/\s+/g, " ").trim(),
  body: m[2] as string,
}));
/** Where the tokens are given their values: the whole app, its two looks, and the town's own light. */
const TOKENS = /^(?::root|\[data-theme="(?:dark|light)"\]|\.whole|\.whole\[data-light="night"\])$/;
const parts = rules.filter((r) => !TOKENS.test(r.selector));
const values = (r: { selector: string; body: string }, property: string): string[] =>
  [...r.body.matchAll(new RegExp(`(?:^|[;\\s])(?:${property}):\\s*([^;]+);`, "g"))].map((m) =>
    (m[1] as string).replace(/\s+/g, " ").trim(),
  );

describe("the stylesheet", () => {
  it("has a few hundred rules to check, and its tokens at the head", () => {
    expect(parts.length).toBeGreaterThan(400);
    for (const token of [
      "--fig: 400 40px / 44px",
      "--title: 450 28px / 34px",
      "--head: 500 17px / 24px",
      "--text: 400 15px / 22px",
      "--second: 400 14px / 19px",
      "--small: 400 13px / 18px",
      "--r-ctl: 8px",
      "--r-box: 12px",
      "--r-full: 999px",
      "--r-ring: 4px",
      "--ctl-h: 36px",
      "--quick: 0.12s",
      "--move: 0.18s",
      "--come: 0.24s",
      "--give: 0.4s",
      "--gold: #f1b638",
    ])
      expect(css).toContain(token);
  });

  it("writes in the six sizes and the three weights", () => {
    const stray = parts.flatMap((r) =>
      values(r, "font|font-size|font-weight|font-family")
        .filter(
          (v) => !/^(?:var\(--(?:fig|title|head|text|second|small|font)\)|inherit|400|450|500)$/.test(v),
        )
        .map((v) => `${r.selector}: ${v}`),
    );
    // The app's name as it opens, which the owner likes as it is.
    expect(stray).toEqual(['.opening-name: 700 38px / 1.2 "Bricolage Grotesque", "Segoe UI", sans-serif']);
  });

  it("rounds every corner by the four tokens", () => {
    const stray = parts.flatMap((r) =>
      values(r, "border(?:-[a-z]+)*-radius")
        .filter(
          (v) => !v.split(" ").every((x) => /^(?:0|50%|inherit|var\(--r-(?:ctl|box|full|ring)\))$/.test(x)),
        )
        .map((v) => `${r.selector}: ${v}`),
    );
    // The ends of a drawn line, and the metal clip a staff card hangs by.
    expect(stray).toEqual([".pip.no::after: 1px", ".clip: 3px 3px 7px 7px"]);
  });

  it("paints from the tokens", () => {
    const stray = parts
      .filter((r) =>
        /#[0-9a-f]{3,8}\b|\brgba?\(/i.test(r.body.replace(/(?:-webkit-)?mask-image:[^;]+;/g, "")),
      )
      .map((r) => r.selector);
    // A coat's colour before it is known, and what the staff card is made of: a strap, a clip, a photograph's back.
    expect(stray).toEqual([
      ".face",
      ".strap",
      ".clip",
      ".staff .photo",
      '[data-theme="light"] .staff .photo',
    ]);
  });

  it("fills with gold only the next step, how far something is, and what is new or going on", () => {
    const filled = parts
      .filter((r) => /background(?:-color)?:[^;]*var\(--gold\)/.test(r.body))
      .map((r) => r.selector);
    expect(filled.sort()).toEqual(
      [".btn.gold", ".bar.gold i", ".ladder b", ".menu .dot", ".st.now::before"].sort(),
    );
  });

  it("takes its times from the tokens, and lets nothing repeat for ever", () => {
    expect(css).not.toMatch(/\binfinite\b/);
    const token = /var\(--(?:quick|move|come|give)\)/;
    const stray = parts.flatMap((r) =>
      values(r, "transition|animation")
        .filter((v) => v !== "none" && !v.startsWith("none "))
        .flatMap((v) => v.split(/,\s*(?![^(]*\))/))
        .filter((v) => !token.test(v))
        .map((v) => `${r.selector}: ${v}`),
    );
    expect(stray).toEqual(NAMED);
  });

  it("turns every movement off where less of it is asked for", () => {
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\)/);
    expect(css).toMatch(/:root\[data-still\] \*/);
    expect(css.match(/animation: none !important/g)?.length).toBeGreaterThanOrEqual(2);
  });
});

/** The few times of their own, each once: a light going on, a bar filling, somebody's card swinging, the grades coming, the opening. */
const NAMED = [
  ".city .lit: opacity 0.35s",
  ".bar i: width 0.5s linear",
  ".hang: hang 0.9s var(--ease)",
  ".ghost1: visibility 0s 0.5s",
  ".coming tr.grp td, .coming th .g1: come 0.3s linear 0.16s both",
  ".coming tr[data-idea] .gr: letter 0.34s var(--ease) both",
  ".coming tr[data-idea] .icon, .coming .top p: come 0.35s linear var(--last) both",
  ".opening-leaving: opening-out 0.42s ease-in-out both",
  ".opening-tile: opening-tile 1.5s linear 0.15s both",
  ".opening-eye: opening-blink 0.96s linear 2.05s both",
  ".opening-name > span: opening-letter 0.46s cubic-bezier(0.22, 0.7, 0.3, 1) both",
];
