/** Elements made by hand: the page is four small screens, and a framework would be five times their size. */
type Child = Node | string | null | false | undefined;
type Props = Record<string, string | number | boolean | null | undefined | ((event: Event) => void)>;

/** An element. Text is always text: nothing an agent wrote is ever read as HTML. */
export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Props = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [name, value] of Object.entries(props)) {
    if (value === null || value === undefined || value === false) continue;
    if (typeof value === "function") el.addEventListener(name.slice(2), value);
    else el.setAttribute(name, value === true ? "" : String(value));
  }
  for (const child of children)
    if (child !== null && child !== undefined && child !== false) el.append(child);
  return el;
}

const NS = "http://www.w3.org/2000/svg";

/** A line drawing, 24 by 24, for the eye only: words stand beside every one. */
export function icon(...paths: string[]): SVGSVGElement {
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("class", "icon");
  svg.setAttribute("aria-hidden", "true");
  for (const d of paths) {
    const path = document.createElementNS(NS, "path");
    path.setAttribute("d", d);
    svg.append(path);
  }
  return svg;
}

/** Words put in their place on a screen already drawn; with none the place is hidden. Nothing pressed is replaced. */
export function put(at: Element, name: string, text: string): void {
  for (const el of at.querySelectorAll<HTMLElement>(`[data-put="${CSS.escape(name)}"]`)) {
    if (el.textContent !== text) el.textContent = text;
    el.hidden = text === "";
  }
}

const drawn = new WeakMap<Element, string>();

/**
 * Draw a screen again only when what it says has changed, and put the focus back where it was: an answer
 * every fifteen seconds must not take a button from under a thumb or a screen reader.
 */
export function draw(at: Element, says: unknown, make: () => Child[]): void {
  const key = JSON.stringify(says);
  if (drawn.get(at) === key) return;
  drawn.set(at, key);
  const held = at.contains(document.activeElement)
    ? document.activeElement?.getAttribute("data-key")
    : undefined;
  at.replaceChildren(
    ...make().filter((c): c is Node | string => c !== null && c !== undefined && c !== false),
  );
  if (held) at.querySelector<HTMLElement>(`[data-key="${CSS.escape(held)}"]`)?.focus();
}
