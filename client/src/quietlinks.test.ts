import { describe, expect, it } from "vitest";
import { quietLinks } from "./quietlinks";
import css from "./styles.css?raw";

/** A link and a page, as far as this asks anything of them. */
const link = (attributes: Record<string, string>) => {
  const has = new Map(Object.entries(attributes));
  return {
    has,
    closest() {
      return has.get("href")?.startsWith("#") || has.has("data-to") ? this : null;
    },
    getAttribute: (n: string) => has.get(n) ?? null,
    hasAttribute: (n: string) => has.has(n),
    setAttribute: (n: string, v: string) => void has.set(n, v),
    removeAttribute: (n: string) => void has.delete(n),
    /** Whether the mouse rests on it, which is all it is asked. */
    matches: () => true,
  };
};
const page = () => {
  const heard = new Map<string, ((e: unknown) => void)[]>();
  const doc = {
    activeElement: null as unknown,
    addEventListener: (n: string, f: (e: unknown) => void) => heard.set(n, [...(heard.get(n) ?? []), f]),
    removeEventListener: (n: string) => heard.delete(n),
  };
  const stop = quietLinks(doc as unknown as Document);
  const send = (name: string, target: unknown = null, more: object = {}): void => {
    for (const f of heard.get(name) ?? [])
      f({ target, pointerType: "mouse", buttons: 0, relatedTarget: {}, ...more });
  };
  return { send, stop, doc };
};

describe("no address in the corner of the window", () => {
  it("leaves the hand over a link whose address is put away", () => {
    const { send } = page();
    const a = link({ href: "#/myideas/compare" });
    send("pointerover", a);
    const held = [...a.has.keys()].find((n) => n.startsWith("data-"));
    const hands = css.match(/[^{}]+\{[^{}]*cursor: pointer;[^{}]*\}/g) ?? [];
    expect(hands.some((rule) => rule.includes(`[${held}]`))).toBe(true);
  });

  it("is what a link inside the app has while the mouse only rests on it", () => {
    const { send } = page();
    const [a, b] = [link({ href: "#/settings" }), link({ href: "#/how" })];
    send("pointerover", a);
    expect(a.has.has("href")).toBe(false);
    expect(a.has.get("role")).toBe("link");
    send("pointerover", b);
    expect(Object.fromEntries(a.has)).toEqual({ href: "#/settings" });
    expect(b.has.has("href")).toBe(false);
    send("pointerover", link({}));
    expect(Object.fromEntries(b.has)).toEqual({ href: "#/how" });
  });

  it("is over for every press, so that each goes where it went before", () => {
    for (const press of ["pointerdown", "click", "auxclick", "contextmenu", "dragstart"]) {
      const { send } = page();
      const a = link({ href: "#/settings" });
      send("pointerover", a);
      send(press, a);
      expect(Object.fromEntries(a.has), press).toEqual({ href: "#/settings" });
    }
  });

  it("begins again after the press, while the mouse still rests on the link", async () => {
    const { send } = page();
    const [a, gone] = [link({ href: "#/settings" }), { ...link({ href: "#/how" }), matches: () => false }];
    send("pointerover", a);
    send("pointerdown", a);
    send("click", a);
    expect(a.has.has("href")).toBe(true);
    await new Promise((r) => setTimeout(r, 5));
    expect(a.has.has("href")).toBe(false);
    send("click", gone);
    await new Promise((r) => setTimeout(r, 5));
    expect(gone.has.has("href")).toBe(true);
  });

  it("gives it back for a key only when the link has the keyboard", () => {
    const { send, doc } = page();
    const a = link({ href: "#/settings" });
    send("pointerover", a);
    send("keydown");
    expect(a.has.has("href")).toBe(false);
    doc.activeElement = a;
    send("keydown");
    expect(a.has.has("href")).toBe(true);
  });

  it("leaves a finger, a link out of the app and one with a part of its own alone", () => {
    const { send } = page();
    const [a, out, tab] = [
      link({ href: "#/settings" }),
      link({ href: "https://github.com" }),
      link({ href: "#/x", role: "tab" }),
    ];
    send("pointerover", a, { pointerType: "touch" });
    send("pointerover", out);
    send("pointerover", tab);
    expect([a, out, tab].every((l) => l.has.has("href"))).toBe(true);
  });

  it("gives a link that was drawn anew its new address, not the old one", () => {
    const { send } = page();
    const a = link({ href: "#/round/1" });
    send("pointerover", a);
    a.has.set("href", "#/round/2");
    send("pointerout", a, { relatedTarget: null });
    expect(Object.fromEntries(a.has)).toEqual({ href: "#/round/2" });
  });
});
