/**
 * The keyboard's place, kept (the playtest of 2026-12-22: after Show estimate, Start round, Hire, Save
 * ranking and every Save, the focus was on nothing, and the next Tab started at the top of the page).
 * Two things take it: a button switched off while its work runs, and a control that goes once it is
 * used. The first gets the focus back when it is on again; for the second, the focus goes to the heading
 * of the part it was in. Nothing happens while anything else has the focus.
 */
const HEADING = "h1, h2, h3";

export function keepFocus(doc: Document = document): () => void {
  let last: HTMLElement | null = null;
  /** What the last control stood in, nearest first: it can't be asked once it has gone. */
  let around: HTMLElement[] = [];
  const onFocus = (e: FocusEvent): void => {
    if (!(e.target instanceof HTMLElement) || e.target === doc.body) return;
    last = e.target;
    around = [];
    for (let p = last.parentElement; p && p !== doc.body; p = p.parentElement) around.push(p);
  };
  // A press on nothing in particular lets go on purpose.
  const onPointer = (e: PointerEvent): void => {
    if (
      e.target instanceof Element &&
      !e.target.closest("button, a, input, select, textarea, summary, [tabindex]")
    )
      last = null;
  };
  const look = (): void => {
    if (!last || (doc.activeElement && doc.activeElement !== doc.body)) return;
    if (doc.querySelector("dialog[open]")) return;
    if (last.isConnected) {
      if (last.matches(":disabled")) return;
      last.focus({ preventScroll: true });
      return;
    }
    const home = around.find((p) => p.isConnected && p.querySelector(HEADING));
    const heading = home?.querySelector<HTMLElement>(HEADING);
    last = null;
    if (!heading) return;
    if (!heading.hasAttribute("tabindex")) heading.setAttribute("tabindex", "-1");
    heading.focus({ preventScroll: true });
  };
  let due = 0;
  const watch = new MutationObserver(() => {
    if (!last || (doc.activeElement && doc.activeElement !== doc.body)) return;
    // After React has finished, and after a panel that opens has taken the focus itself.
    window.clearTimeout(due);
    due = window.setTimeout(look, 60);
  });
  doc.addEventListener("focusin", onFocus);
  doc.addEventListener("pointerdown", onPointer);
  watch.observe(doc.body, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ["disabled"],
  });
  return () => {
    window.clearTimeout(due);
    watch.disconnect();
    doc.removeEventListener("focusin", onFocus);
    doc.removeEventListener("pointerdown", onPointer);
  };
}
