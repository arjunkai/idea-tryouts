/**
 * The browser writes a link's address in the corner of the window while the mouse is on it: "127.0.0.1:8787/#/settings", over the
 * town (the owner, 2026-12-27; decision 638). Nothing in a page switches that off, so a link inside the app has no address while
 * the mouse only rests on it, and has it back for every press: opening in a new tab, copying and the keyboard work as before.
 * A link that leads out of the app keeps its address in sight.
 */
const HELD = "data-to";
const PRESSES = ["pointerdown", "mousedown", "click", "auxclick", "contextmenu", "dragstart"] as const;

const linkAt = (target: EventTarget | null): HTMLAnchorElement | null =>
  (target as Partial<Element> | null)?.closest?.<HTMLAnchorElement>(`a[href^="#"], a[${HELD}]`) ?? null;

export function quietLinks(doc: Document = document): () => void {
  let on: HTMLAnchorElement | null = null;
  const give = (): void => {
    const link = on;
    on = null;
    if (!link) return;
    const to = link.getAttribute(HELD);
    link.removeAttribute(HELD);
    // Drawn again meanwhile, it has a newer one.
    if (to !== null && !link.hasAttribute("href")) link.setAttribute("href", to);
    if (link.getAttribute("role") === "link") link.removeAttribute("role");
    if (link.getAttribute("tabindex") === "0") link.removeAttribute("tabindex");
  };
  const take = (link: HTMLAnchorElement): void => {
    const to = link.getAttribute("href");
    if (to === null || link.hasAttribute("role") || link.hasAttribute("tabindex")) return;
    on = link;
    link.setAttribute(HELD, to);
    // Still a link to whoever listens, and it keeps the keyboard if it has it.
    link.setAttribute("role", "link");
    link.setAttribute("tabindex", "0");
    link.removeAttribute("href");
  };
  const over = (e: PointerEvent): void => {
    if (e.pointerType !== "mouse") return;
    const link = linkAt(e.target);
    if (link === on && !link?.hasAttribute("href")) return;
    give();
    if (link && e.buttons === 0) take(link);
  };
  const out = (e: PointerEvent): void => {
    if (e.relatedTarget === null) give();
  };
  /** The link went where it leads and the mouse still rests on it: its address stood there until the mouse moved. */
  const pressed = (e: Event): void => {
    const link = linkAt(e.target);
    if (link)
      setTimeout(() => {
        if (on === null && link.matches(":hover")) take(link);
      });
  };
  /** A key is for the link only when the link has the keyboard. */
  const key = (): void => {
    if (doc.activeElement === on) give();
  };
  doc.addEventListener("pointerover", over, true);
  doc.addEventListener("pointermove", over, true);
  doc.addEventListener("pointerout", out, true);
  for (const p of PRESSES) doc.addEventListener(p, give, true);
  doc.addEventListener("click", pressed);
  doc.addEventListener("keydown", key, true);
  return () => {
    give();
    doc.removeEventListener("pointerover", over, true);
    doc.removeEventListener("pointermove", over, true);
    doc.removeEventListener("pointerout", out, true);
    for (const p of PRESSES) doc.removeEventListener(p, give, true);
    doc.removeEventListener("click", pressed);
    doc.removeEventListener("keydown", key, true);
  };
}
