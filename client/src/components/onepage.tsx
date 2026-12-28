import { ChevronLeft, ChevronRight } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { S } from "../strings";
import { Back, Ic, useStays, useStep, type Way } from "./kit";

/** The one before or after in the list, by its short name. */
export interface Near {
  id: string;
  name: string;
}

/** A part of the page, under a head of its own. */
export interface PagePart {
  id: string;
  name: string;
  /** How many there are in it. */
  n?: number | undefined;
  body: ReactNode;
}

/**
 * Which part is being read, by where their heads stand in a window so high: the last one above its upper third, and at the
 * foot of the page the last of all, whose head may never come so far up.
 */
export function partRead(tops: readonly number[], height: number, foot: boolean): number {
  if (foot) return tops.length - 1;
  return Math.max(
    0,
    tops.findLastIndex((top) => top < height / 3),
  );
}

/**
 * One idea on one page (the owner's pick of three, 2026-12-27; decision 623): its head and what to do with it, then all there
 * is about it, one part under the other; beside that, always in sight, its two grades and what the page has. The ones before
 * and after it in the list stand over it by name, and the next once more at the end. Nothing folds and nothing takes turns.
 */
export function OnePage({
  back,
  before,
  after,
  onOpen,
  head,
  side,
  parts,
  children,
}: {
  back: Way;
  before: Near | null;
  after: Near | null;
  onOpen: (id: string) => void;
  head: ReactNode;
  side: ReactNode;
  parts: readonly PagePart[];
  /** Under the last part. */
  children?: ReactNode;
}) {
  useStep(before && (() => onOpen(before.id)), after && (() => onOpen(after.id)));
  const beside = useStays<HTMLElement>(24);
  const ids = parts.map((p) => p.id).join(" ");
  const [at, setAt] = useState(0);
  useEffect(() => {
    const see = (): void => {
      const tops = ids
        .split(" ")
        .map((id) => document.getElementById(`part-${id}`)?.getBoundingClientRect().top ?? 0);
      const page = document.documentElement;
      const foot = window.scrollY > 0 && window.innerHeight + window.scrollY >= page.scrollHeight - 4;
      setAt(partRead(tops, window.innerHeight, foot));
    };
    see();
    window.addEventListener("scroll", see, { passive: true });
    return () => window.removeEventListener("scroll", see);
  }, [ids]);
  const go = (id: string): void =>
    document.getElementById(`part-${id}`)?.scrollIntoView({
      block: "start",
      behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
    });
  return (
    <main id="main" className="read idea1" tabIndex={-1}>
      <div className="step2">
        <Back to={back} />
        <span className="near1">
          {before ? (
            <button
              type="button"
              aria-label={S.body.ideaBeforeIs(before.name)}
              onClick={() => onOpen(before.id)}
            >
              <Ic of={ChevronLeft} />
              {before.name}
            </button>
          ) : null}
          {after ? (
            <button type="button" aria-label={S.body.nextIs(after.name)} onClick={() => onOpen(after.id)}>
              {after.name}
              <Ic of={ChevronRight} />
            </button>
          ) : null}
        </span>
      </div>
      <div className="two1">
        <div>{head}</div>
        <aside ref={beside}>
          {side}
          {parts.length > 1 ? (
            <nav className="toc1" aria-label={S.labels.onThisPage}>
              <span className="sm" aria-hidden="true">
                {S.labels.onThisPage}
              </span>
              {parts.map((p, k) => (
                <button
                  key={p.id}
                  type="button"
                  aria-current={k === at ? "true" : undefined}
                  onClick={() => go(p.id)}
                >
                  {p.name}
                  {p.n ? <span className="num">{p.n}</span> : null}
                </button>
              ))}
            </nav>
          ) : null}
        </aside>
        <div>
          {parts.map((p) => (
            <section key={p.id} id={`part-${p.id}`} className="part1" aria-labelledby={`part-${p.id}-head`}>
              <h2 id={`part-${p.id}-head`}>{p.name}</h2>
              {p.body}
            </section>
          ))}
          {children}
          {after ? (
            <div className="do next1">
              <button type="button" className="btn" onClick={() => onOpen(after.id)}>
                {S.body.nextIs(after.name)}
              </button>
            </div>
          ) : null}
        </div>
      </div>
    </main>
  );
}
