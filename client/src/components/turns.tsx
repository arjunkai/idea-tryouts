import { ChevronLeft, ChevronRight } from "lucide-react";
import type { KeyboardEvent } from "react";
import { S } from "../strings";
import { Ic } from "./kit";

/**
 * What a page has more of than fits in one look, without a line that folds and without "Show more" (decision 607): parts that
 * take turns in one place, and pages. People scroll sooner than they press, and miss what is hidden (GOV.UK and Nielsen
 * Norman on accordions); the owner doesn't like what expands.
 */

export interface Part<T extends string> {
  id: T;
  name: string;
  /** How many there are in it. */
  n?: number;
}

/** Parts of one page that take turns: what is open is filled, its place never moves. Left and right go through them. */
export function Tabs<T extends string>({
  id,
  label,
  parts,
  open,
  onOpen,
}: {
  id?: string;
  label: string;
  parts: ReadonlyArray<Part<T>>;
  open: T;
  onOpen: (part: T) => void;
}) {
  const step = (e: KeyboardEvent<HTMLElement>): void => {
    const by = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    const at = parts.findIndex((p) => p.id === open);
    const to = parts[(at + by + parts.length) % parts.length];
    if (by === 0 || !to) return;
    e.preventDefault();
    e.stopPropagation();
    onOpen(to.id);
    e.currentTarget.querySelectorAll<HTMLElement>("[role='tab']")[parts.indexOf(to)]?.focus();
  };
  return (
    <div className="tabs1" role="tablist" id={id} aria-label={label} onKeyDown={step}>
      {parts.map((p) => (
        <button
          key={p.id}
          type="button"
          role="tab"
          aria-selected={p.id === open}
          tabIndex={p.id === open ? 0 : -1}
          onClick={() => onOpen(p.id)}
        >
          {p.name}
          {p.n !== undefined ? <span className="num">{p.n}</span> : null}
        </button>
      ))}
    </div>
  );
}

/** How many lines a page holds: 50 to 100 lines of text at once is what lists do well with (Baymard, 2020). */
export const ON_A_PAGE = 50;

/** Which pages the foot of a list names, out of so many: the ends, the one that is open and its neighbours; 0 is a gap. */
export function pagesNamed(at: number, of: number): number[] {
  const near = new Set([1, at - 1, at, at + 1, of].filter((n) => n >= 1 && n <= of));
  return [...near]
    .sort((a, b) => a - b)
    .flatMap((n, k, all) => (k > 0 && n - (all[k - 1] ?? 0) > 1 ? [0, n] : [n]));
}

/** The pages at the foot of a long list. Nothing where one holds all of it. */
export function Pager({
  at,
  of,
  label,
  onTurn,
}: {
  at: number;
  of: number;
  label: string;
  onTurn: (to: number) => void;
}) {
  if (of <= 1) return null;
  return (
    <nav className="pages1" aria-label={label}>
      <button
        type="button"
        className="icon"
        aria-label={S.labels.pageBefore}
        disabled={at === 1}
        onClick={() => onTurn(at - 1)}
      >
        <Ic of={ChevronLeft} />
      </button>
      {pagesNamed(at, of).map((n, k) =>
        n === 0 ? (
          <span key={`gap-${k}`}>…</span>
        ) : (
          <button
            key={n}
            type="button"
            aria-current={n === at ? "page" : undefined}
            onClick={() => onTurn(n)}
          >
            {n}
          </button>
        ),
      )}
      <button
        type="button"
        className="icon"
        aria-label={S.labels.pageAfter}
        disabled={at === of}
        onClick={() => onTurn(at + 1)}
      >
        <Ic of={ChevronRight} />
      </button>
    </nav>
  );
}
