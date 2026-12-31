import type { LucideIcon } from "lucide-react";
import { ArrowLeft, ChevronDown, Search, X } from "lucide-react";
import {
  type CSSProperties,
  createContext,
  type InputHTMLAttributes,
  type ReactNode,
  type Ref,
  type RefObject,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { landOnIdea } from "../scrollplace";
import { S } from "../strings";

/**
 * The parts every page is made of, one of each (the design the owner set on 2026-12-26: `design/pro` in the playtest
 * folder). What they look like is in `styles.css`, where every size, corner, colour and time is a token, and
 * `styles.test.ts` refuses anything else.
 */

/** An icon at the one size and weight the app has. The words beside it say what it means, so it isn't read out. */
export function Ic({ of: Of }: { of: LucideIcon }) {
  return <Of className="ic" aria-hidden="true" />;
}

let takesFocus = false;
/** The next page's name takes focus, so that a screen reader says where it is (WCAG 2.4.3). */
export function focusNextHead(): void {
  takesFocus = true;
}
/** The heading that takes focus when its page opens. */
export function useHeadFocus(): RefObject<HTMLHeadingElement | null> {
  const name = useRef<HTMLHeadingElement | null>(null);
  useLayoutEffect(() => {
    if (!takesFocus) return;
    takesFocus = false;
    // Something on the page has taken focus by itself (a field of New round): it stays there.
    const at = document.activeElement;
    if (at && at.id !== "main" && at.closest("#main")) return;
    name.current?.focus({ preventScroll: true });
  }, []);
  return name;
}

/** Whether the page on screen stands in a column of its own (`Page`) or draws its own (an idea, a person, New round). */
export function Page({
  children,
  className = "",
  style,
}: {
  children: ReactNode;
  className?: string;
  style?: CSSProperties | undefined;
}) {
  return (
    <main id="main" className={`main ${className}`} style={style} tabIndex={-1}>
      <div className="colm">{children}</div>
    </main>
  );
}

export interface Way {
  text: string;
  href: string;
  /** The idea that is closed: it leads back to its row on that page. */
  row?: string;
}

/** The way back, over the page's name. */
export function Back({ to }: { to: Way }) {
  return (
    <a className="back" href={to.href} onClick={() => (to.row ? landOnIdea(to.row) : undefined)}>
      <Ic of={ArrowLeft} />
      {to.text}
    </a>
  );
}

/** The head of every page: the way back over it, the page's name, at most one sentence, and its one next step. */
export function Top({
  title,
  date,
  line,
  back,
  next,
  right,
  hold = false,
}: {
  title: ReactNode;
  /** Beside the name, in grey: when the round was. */
  date?: ReactNode;
  line?: ReactNode;
  back?: Way | null | undefined;
  /** The page's one button. */
  next?: ReactNode;
  /** At the right of the name: the search. */
  right?: ReactNode;
  /** Keeps room for a line of text, so that a list under it stays where it is when the sentence changes. */
  hold?: boolean;
}) {
  const name = useHeadFocus();
  const head = (
    <h1 ref={name} tabIndex={-1}>
      {title}
    </h1>
  );
  return (
    <>
      {back ? <Back to={back} /> : null}
      <header className={hold ? "top hold" : "top"}>
        {date ? (
          <div className="dated">
            {head}
            <span>{date}</span>
          </div>
        ) : (
          head
        )}
        {line ? <p>{line}</p> : null}
        {next ? <div className="do">{next}</div> : null}
        {right}
      </header>
    </>
  );
}

/** A part of a page under a heading of its own, with how many there are beside it. */
export function Sec({
  head,
  count,
  id,
  side = false,
  children,
}: {
  head: ReactNode;
  count?: ReactNode;
  id?: string;
  /** Beside a list: its head is as high as the list's own. */
  side?: boolean;
  children: ReactNode;
}) {
  return (
    <section className={side ? "sec side" : "sec"} id={id}>
      <h2 id={id ? `${id}-title` : undefined}>
        {head}
        {count !== undefined && count !== null ? <span className="num">{count}</span> : null}
      </h2>
      {children}
    </section>
  );
}

/** How much of something is done, in percent. */
export function Bar({ at, gold = false, near = false }: { at: number; gold?: boolean; near?: boolean }) {
  // Something is never less than a whole dot: 5 requests of 3,000 were half a pixel, which looked like a fault.
  return (
    <span className={`bar${gold ? " gold" : ""}${near ? " near" : ""}`} aria-hidden="true">
      <i style={{ width: `${Math.min(100, Math.max(0, at))}%`, minWidth: at > 0 ? 6 : undefined }} />
    </span>
  );
}

/** The widths of a table's columns: a number of pixels, or null for the one that takes what is left. */
export function Cols({ of }: { of: ReadonlyArray<number | null> }) {
  return (
    <colgroup>
      {of.map((w, k) => (
        <col key={k} style={w === null ? undefined : { width: w }} />
      ))}
    </colgroup>
  );
}

/** A picture, a name that may open something, and a line under it. */
export function Who({
  face,
  name,
  href,
  line,
  plain = false,
  tag,
  current = false,
}: {
  face?: ReactNode;
  name: ReactNode;
  href?: string | undefined;
  line?: ReactNode;
  plain?: boolean;
  tag?: ReactNode;
  current?: boolean;
}) {
  const cls = plain ? "t plain" : "t";
  const words = (
    <>
      {name}
      {tag ? <i>{tag}</i> : null}
    </>
  );
  return (
    <div className="who">
      {face}
      <span>
        {href ? (
          <a className={cls} href={href} aria-current={current || undefined}>
            {words}
          </a>
        ) : (
          <span className={cls}>{words}</span>
        )}
        {line ? <span className="l">{line}</span> : null}
      </span>
    </div>
  );
}

/** Facts on lines: what it is at the left, what it says at the right. */
export function Facts({ children }: { children: ReactNode }) {
  return <dl className="facts">{children}</dl>;
}
export function Fact({ name, small, children }: { name: ReactNode; small?: ReactNode; children: ReactNode }) {
  return (
    <div>
      <dt>{name}</dt>
      <dd>
        {children}
        {small ? <small>{small}</small> : null}
      </dd>
    </div>
  );
}

/**
 * One line that opens: what is in it on the left, how it is set or how much there is on the right. What is inside is
 * drawn from the first time it opens, and stays, so that words typed in it are never lost by closing it.
 */
export function Fold({
  id,
  title,
  right,
  open = false,
  onOpen,
  children,
}: {
  id?: string;
  title: ReactNode;
  right?: ReactNode;
  /** Opens it when it turns true: an address that names it, or words typed in it. */
  open?: boolean;
  onOpen?: (open: boolean) => void;
  children: ReactNode;
}) {
  const [on, setOn] = useState(open);
  const [drawn, setDrawn] = useState(open);
  useEffect(() => {
    if (!open) return;
    setOn(true);
    setDrawn(true);
  }, [open]);
  const flip = (): void => {
    setOn(!on);
    setDrawn(true);
    onOpen?.(!on);
  };
  return (
    <div className="fold" id={id}>
      <button type="button" aria-expanded={on} onClick={flip} data-fold="">
        <span id={id ? `${id}-title` : undefined}>{title}</span>
        <span>{right}</span>
        <Ic of={ChevronDown} />
      </button>
      {drawn ? (
        <div className="in in-soft" hidden={!on}>
          {children}
        </div>
      ) : null}
    </div>
  );
}

/** The search at the right of a page's name. */
export function Find({
  value,
  hint,
  onChange,
  clear,
}: {
  value: string;
  hint: string;
  onChange: (to: string) => void;
  /** What the cross is called. */
  clear: string;
}) {
  const field = useRef<HTMLInputElement | null>(null);
  return (
    <div className="find">
      <Ic of={Search} />
      <input
        ref={field}
        type="search"
        value={value}
        placeholder={hint}
        aria-label={hint}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== "Escape" || value === "") return;
          e.stopPropagation();
          onChange("");
        }}
      />
      {value ? (
        <button
          type="button"
          className="icon"
          aria-label={clear}
          onClick={() => {
            onChange("");
            field.current?.focus();
          }}
        >
          <Ic of={X} />
        </button>
      ) : null}
    </div>
  );
}

let pen: CanvasRenderingContext2D | null = null;
/** How wide words are, in the type of an element. */
function measure(el: Element): (text: string) => number {
  pen ??= document.createElement("canvas").getContext("2d");
  const s = getComputedStyle(el);
  const font = `${s.fontWeight} ${s.fontSize} ${s.fontFamily}`;
  return (text) => {
    if (!pen) return 0;
    pen.font = font;
    return pen.measureText(text).width;
  };
}

/** The first of the wordings that fits; where none does, the last one, to its last whole word that fits. */
export function fitting(wordings: readonly string[], room: number, wide: (text: string) => number): string {
  const whole = wordings.find((t) => wide(t) <= room);
  if (whole !== undefined) return whole;
  const words = (wordings.at(-1) ?? "").split(" ");
  let cut = "";
  do {
    words.pop();
    cut = `${words.join(" ").replace(/[,;:.]$/, "")}…`;
  } while (words.length > 1 && wide(cut) > room);
  if (words.length > 0 && wide(cut) <= room) return cut;
  // One word alone is too long for the line: as much of it as there is room for. It was three dots by themselves.
  const letters = [...((wordings.at(-1) ?? "").split(" ")[0] ?? "")];
  while (letters.length > 1 && wide(`${letters.join("")}…`) > room) letters.pop();
  return `${letters.join("")}…`;
}

/**
 * Words that end at a whole word where the line ends; all of them come up on resting there. Given as several wordings,
 * the first that fits: "A, B, C and 4 more", or with less room "A, B and 5 more".
 */
export function Fit({
  children,
  all,
  className = "",
}: {
  children: string | readonly string[];
  /** All of it, where the wordings leave something out. */
  all?: string;
  className?: string;
}) {
  const wordings = typeof children === "string" ? [children] : children;
  const key = wordings.join("\n");
  const at = useRef<HTMLSpanElement | null>(null);
  const [shown, setShown] = useState(wordings[0] ?? "");
  // biome-ignore lint/correctness/useExhaustiveDependencies: the key holds the wordings.
  useLayoutEffect(() => {
    const el = at.current;
    if (!el) return;
    const fit = (): void => setShown(fitting(wordings, el.clientWidth - 6, measure(el)));
    fit();
    const watch = new ResizeObserver(fit);
    watch.observe(el);
    void document.fonts.ready.then(fit);
    return () => watch.disconnect();
  }, [key]);
  return (
    <span className={`fit ${className}`} ref={at} title={all ?? wordings[0]}>
      {shown}
    </span>
  );
}

/**
 * Left and Right go to the thing before and after the open one, as their names stand over it; in a field they move in the words.
 * They were Up and Down: with everything on one page those scroll it (623).
 */
export function useStep(before: (() => void) | null, after: (() => void) | null): void {
  const go = useRef({ before, after });
  go.current = { before, after };
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      const at = e.target instanceof Element ? e.target : null;
      if (
        at?.closest(
          "input, textarea, select, dialog, [role='dialog'], [role='listbox'], [role='tablist'], [aria-expanded='true']",
        )
      )
        return;
      const step = e.key === "ArrowLeft" ? go.current.before : go.current.after;
      if (!step) return;
      e.preventDefault();
      step();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
}

/**
 * What stays in sight beside a long page, `top` from the window's edge. With more in it than the window is high it stays where
 * its end can be read: held at its head, what somebody had won stood under the window's foot until the page was at its end.
 */
export function useStays<T extends HTMLElement>(top: number): RefObject<T | null> {
  const at = useRef<T | null>(null);
  useLayoutEffect(() => {
    const el = at.current;
    if (!el) return;
    const fit = (): void =>
      el.style.setProperty("--stays", `${Math.min(top, window.innerHeight - el.offsetHeight - top)}px`);
    fit();
    const watch = new ResizeObserver(fit);
    watch.observe(el);
    window.addEventListener("resize", fit);
    return () => {
      watch.disconnect();
      window.removeEventListener("resize", fit);
    };
  }, [top]);
  return at;
}

/** A number of its own in a style: `--n` and its like. */
export const vars = (of: Record<`--${string}`, string | number>): CSSProperties => of as CSSProperties;

/**
 * What goes on and matters on every page: the app can't be reached, nothing can be saved. The frame says it at the foot of
 * the window, but where a part of the page says it in a place of its own.
 */
export const Stays = createContext<{ text: string | null; own: (on: boolean) => void }>({
  text: null,
  own: () => undefined,
});
/** Whether the app has not answered for a while: what goes on is then as old as its last word. */
export const useOld = (): boolean => useContext(Stays).text === S.errors.offline;
/** For the part that says it itself: the frame's line stays away for as long as this is on the page. */
export function useStaysHere(): string | null {
  const { text, own } = useContext(Stays);
  useLayoutEffect(() => {
    own(true);
    return () => own(false);
  }, [own]);
  return text;
}

/** A field to type in. What is at its end (an eye, a unit) stands in it. */
export function Input({
  wrong = false,
  end,
  ref,
  ...input
}: InputHTMLAttributes<HTMLInputElement> & {
  wrong?: boolean | undefined;
  end?: ReactNode;
  ref?: Ref<HTMLInputElement>;
}) {
  return (
    <span className={wrong ? "field wrong" : "field"}>
      <input ref={ref} aria-invalid={wrong || undefined} {...input} />
      {end}
    </span>
  );
}

/** What a field is called, over it, and under it what is wrong with what stands in it. */
export function Named({
  name,
  bad,
  badId,
  note,
  group = false,
  children,
}: {
  name: ReactNode;
  bad?: string | null | undefined;
  badId?: string;
  note?: ReactNode;
  /** It holds several fields, each with a name of its own for somebody who hears the page. */
  group?: boolean;
  children: ReactNode;
}) {
  const inside = (
    <>
      <span className="sm nm">{name}</span>
      {children}
      {bad ? (
        <span className="sm bad un" role="alert" id={badId}>
          {bad}
        </span>
      ) : note ? (
        <span className="sm un">{note}</span>
      ) : null}
    </>
  );
  // biome-ignore lint/a11y/noLabelWithoutControl: the field it names is among its children.
  return group ? <div>{inside}</div> : <label>{inside}</label>;
}
