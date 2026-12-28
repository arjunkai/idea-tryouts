import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { api, failed } from "../api";
import { world } from "../store";
import { S } from "../strings";
import { unlessAsking } from "../unsaved";
import { Input } from "./kit";
import { Pick, Switch } from "./popover";
import { useUnsaved } from "./unsaved";

/**
 * One setting: its name with what it does under it, its control at the right, and beside the control what became of the last
 * change (decisions 518 and 640). Every setting is saved as it is changed, so there is one way of saving on the
 * page and no Save button.
 */

/** How long "Saved" stands beside a change. */
const SAVED_MS = 2400;

export type Mark = { is: "none" } | { is: "saving" } | { is: "saved" } | { is: "failed"; why: string };

/** Saves for one row, and what to say beside it. */
export function useRowSave(): {
  mark: Mark;
  save: (key: string, value: unknown) => Promise<boolean>;
  run: (work: () => Promise<{ ok: boolean; why?: string }>) => Promise<boolean>;
} {
  const [mark, setMark] = useState<Mark>({ is: "none" });
  const last = useRef(0);
  useEffect(() => {
    if (mark.is !== "saved") return;
    const timer = window.setTimeout(() => setMark({ is: "none" }), SAVED_MS);
    return () => window.clearTimeout(timer);
  }, [mark]);
  const run = async (work: () => Promise<{ ok: boolean; why?: string }>): Promise<boolean> => {
    last.current += 1;
    const mine = last.current;
    // Under a third of a second nothing is said: a word that flashes is worse than none.
    const slow = window.setTimeout(() => mine === last.current && setMark({ is: "saving" }), 300);
    const { ok, why = "" } = await work();
    window.clearTimeout(slow);
    if (mine === last.current) setMark(ok ? { is: "saved" } : { is: "failed", why });
    return ok;
  };
  const save = (key: string, value: unknown): Promise<boolean> =>
    run(async () => {
      const result = await api.setSetting(key, value);
      return failed(result) ? { ok: false, why: result.reason } : { ok: true };
    });
  return { mark, save, run };
}

const markWords = (mark: Mark): string =>
  mark.is === "saving"
    ? S.labels.saving
    : mark.is === "saved"
      ? S.labels.savedMark
      : mark.is === "failed"
        ? S.body.notSaved(mark.why)
        : "";

/** Several rows that are kept as one setting: each sends the whole with its own part changed, on top of what was sent a moment ago. */
const sent = new Map<string, { part: Record<string, unknown>; at: number }>();
export function together<T extends object>(key: string, patch: T): T {
  const last = sent.get(key);
  const part = { ...(last && Date.now() - last.at < 2000 ? last.part : {}), ...patch };
  sent.set(key, { part, at: Date.now() });
  return { ...((world.state.settings[key] as object | undefined) ?? {}), ...part } as T;
}

/** Settings that belong together, in one soft box, and over it what they are about. An empty one isn't drawn. */
export function SetGroup({ title, note, children }: { title?: string; note?: string; children: ReactNode }) {
  const id = useId();
  return (
    <section className="setgroup" aria-labelledby={title ? id : undefined}>
      {title ? <h2 id={id}>{title}</h2> : null}
      {note ? <p className="st">{note}</p> : null}
      <div className="setrows">{children}</div>
    </section>
  );
}

export function SetRow({
  id,
  name,
  note,
  mark = { is: "none" },
  bad,
  field = false,
  below,
  children,
}: {
  id?: string | undefined;
  name: ReactNode;
  /** What it does, or how it is. */
  note?: ReactNode;
  mark?: Mark;
  /** What is wrong, in the place of what became of the last change. */
  bad?: string | null | undefined;
  /** Its control is something to type in, which takes the rest of the line. */
  field?: boolean;
  /** What opens under it. */
  below?: ReactNode;
  children?: ReactNode;
}) {
  const said = bad ?? markWords(mark);
  const wrong = Boolean(bad) || mark.is === "failed";
  return (
    <div className={field ? "set f" : "set"} id={id}>
      <div className="r1">
        {field ? (
          <>
            <span>
              {name}
              {note ? <span className="sm">{note}</span> : null}
            </span>
            <div>
              {children}
              {wrong ? (
                <span className="sm bad un" role="alert">
                  {said}
                </span>
              ) : null}
            </div>
          </>
        ) : (
          <>
            <span>{name}</span>
            {note ? <span className="st">{note}</span> : null}
            <span className="end">
              <span className={wrong ? "mark bad" : "mark"} role="status">
                {said}
              </span>
              {children}
            </span>
          </>
        )}
      </div>
      {below}
    </div>
  );
}

/** On or off, kept as it is flipped. It shows what was pressed at once, and goes back if that could not be kept. */
export function SwitchSetting({
  settingKey,
  name,
  note,
  on,
  toValue = (v) => v,
}: {
  settingKey: string;
  name: string;
  note?: ReactNode;
  on: boolean;
  toValue?: (on: boolean) => unknown;
}) {
  const { mark, save } = useRowSave();
  const [ahead, setAhead] = useState<boolean | null>(null);
  if (ahead !== null && ahead === on) setAhead(null);
  return (
    <SetRow name={name} note={note} mark={mark}>
      <Switch
        on={ahead ?? on}
        label={name}
        onFlip={(to) => {
          setAhead(to);
          void save(settingKey, toValue(to)).then((ok) => {
            if (!ok) setAhead(null);
          });
        }}
      />
    </SetRow>
  );
}

/** One of a few, kept as it is picked. */
export function ChoiceSetting<T extends string | number>({
  id,
  settingKey,
  name,
  note,
  value,
  options,
  toValue = (v) => v,
}: {
  id?: string;
  settingKey: string;
  name: string;
  note?: ReactNode;
  value: T;
  options: ReadonlyArray<{ value: T; label: string }>;
  toValue?: (value: T) => unknown;
}) {
  const { mark, save } = useRowSave();
  const [ahead, setAhead] = useState<T | null>(null);
  if (ahead !== null && ahead === value) setAhead(null);
  return (
    <SetRow id={id} name={name} note={note} mark={mark}>
      <Pick
        label={name}
        value={String(ahead ?? value)}
        options={options.map((o) => ({ value: String(o.value), label: o.label }))}
        onPick={(to) => {
          const next = options.find((o) => String(o.value) === to)?.value;
          if (next === undefined) return;
          setAhead(next);
          void save(settingKey, toValue(next)).then((ok) => {
            if (!ok) setAhead(null);
          });
        }}
      />
    </SetRow>
  );
}

/**
 * Words kept as their field is left. It holds what is being typed and nothing else: built again for each saved value, it
 * lost the typing to a save in another window, and to a save the app could not take (2026-12-23).
 */
export function WordsSetting({
  name,
  note,
  saved,
  rows,
  max,
  hint,
  unsaved,
  wrong,
  onSave,
}: {
  name: string;
  note?: ReactNode;
  saved: string;
  /** 1 is a field, more an area of so many lines. */
  rows: number;
  max: number;
  hint?: string;
  /** What is lost by leaving with it unsaved: "your background". */
  unsaved: string;
  /** What is wrong with the words as they stand; they aren't kept meanwhile. */
  wrong?: (text: string) => string | null;
  onSave: (text: string) => Promise<{ ok: boolean; why?: string }>;
}) {
  const id = useId();
  const [typed, setTyped] = useState<string | null>(null);
  const { mark, run } = useRowSave();
  const bad = typed === null ? null : (wrong?.(typed) ?? null);
  const settle = async (): Promise<boolean> => {
    if (typed === null) return true;
    if (bad) return false;
    const words = typed.trim();
    if (words === saved.trim()) {
      setTyped(null);
      return true;
    }
    const ok = await run(() => onSave(words));
    if (ok) setTyped((now) => (now === typed ? null : now));
    return ok;
  };
  useUnsaved(typed !== null && typed.trim() !== saved.trim() && mark.is !== "saving", settle, unsaved, {
    discard: () => setTyped(null),
  });
  const shared = {
    id,
    maxLength: max,
    value: typed ?? saved,
    placeholder: hint,
    onBlur: () => unlessAsking(() => void settle()),
  };
  return (
    <SetRow field name={<label htmlFor={id}>{name}</label>} note={note} mark={mark} bad={bad}>
      {rows === 1 ? (
        <Input
          {...shared}
          wrong={bad !== null || mark.is === "failed"}
          onChange={(e) => setTyped(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") e.currentTarget.blur();
          }}
        />
      ) : (
        <textarea
          {...shared}
          className="area"
          rows={rows}
          aria-invalid={bad !== null || undefined}
          onChange={(e) => setTyped(e.target.value)}
        />
      )}
      {mark.is === "saved" || mark.is === "saving" ? (
        <span className="sm un in-soft" role="status">
          {markWords(mark)}
        </span>
      ) : null}
    </SetRow>
  );
}
