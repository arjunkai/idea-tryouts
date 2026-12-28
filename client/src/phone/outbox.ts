/**
 * What the owner did on the phone and the computer has not heard yet. It is kept on the phone first and sent
 * after, in order, one at a time: the computer is asleep more often than not when an idea comes (research 101).
 * Each thing has an id of its own, so one sent twice, because the answer was lost, is taken once.
 */
export type Item = { id: string; do: "note"; kind: "question" | "idea"; text: string } | Vote | Count;
export type Thumb = "up" | "down" | "none";
/** `was`: what this phone knows the computer may have. Any other thumb there is newer, and stays. */
export type Vote = { id: string; do: "vote"; ideaId: string; vote: Thumb; was?: Thumb[] };
/** `was`: the answer that is taken back, for the phone's own sum. The computer knows it by its `countId`. */
export type Count = {
  id: string;
  do: "count";
  testLogId: string;
  countId: string;
  criterion: number;
  answer: "yes" | "no" | "undone";
  was?: "yes" | "no";
};

export interface Kept {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

const KEY = "agent-city.phone.outbox";

export type Sent = "sent" | "away" | "unpaired" | { refused: string };

/** Told of what has left the phone: the computer has it, or never will. */
export interface Told {
  taken(item: Item): void;
  refused(item: Vote | Count, reason: string): void;
}

/** What the computer said to one thing sent, or null when nothing answered. */
export type Send = (
  url: string,
  body: object,
) => Promise<{ status: number; reason: string; gone: boolean } | null>;

const address = (item: Item): [string, object] => {
  switch (item.do) {
    case "note":
      return ["/p/notes", { noteId: item.id, kind: item.kind, text: item.text }];
    case "vote":
      return [`/p/ideas/${encodeURIComponent(item.ideaId)}/vote`, { vote: item.vote, was: item.was }];
    case "count":
      return [
        `/p/tests/${encodeURIComponent(item.testLogId)}/count`,
        { countId: item.countId, criterion: item.criterion, answer: item.answer },
      ];
  }
};

export class Outbox {
  private going: Promise<Sent> | null = null;
  constructor(
    private readonly kept: Kept,
    private readonly send: Send,
    private readonly told: Told = { taken: () => undefined, refused: () => undefined },
  ) {}

  items(): Item[] {
    try {
      const read: unknown = JSON.parse(this.kept.getItem(KEY) ?? "[]");
      return Array.isArray(read) ? (read as Item[]) : [];
    } catch {
      return [];
    }
  }

  /** Keep it on the phone. False when the phone refuses (its storage is full or shut). */
  add(item: Item): boolean {
    const items = this.items();
    if (item.do !== "vote") return this.write([...items, item]);
    // A thumb changed before the first was sent is one thumb. The first may have arrived, with its answer lost.
    const same = (i: Item): i is Vote => i.do === "vote" && i.ideaId === item.ideaId;
    const before = items.filter(same).flatMap((i) => [...(i.was ?? []), i.vote]);
    const was = [...new Set([...before, ...(item.was ?? [])])];
    return this.write([...items.filter((i) => !same(i)), { ...item, was }]);
  }

  /** A note put back in the list, where it stood. */
  putBack(item: Item, at: number): boolean {
    return this.write(this.items().toSpliced(at, 0, item));
  }

  drop(id: string): void {
    this.write(this.items().filter((i) => i.id !== id));
  }

  private write(items: Item[]): boolean {
    try {
      this.kept.setItem(KEY, JSON.stringify(items));
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Send what waits, oldest first, and stop at the first thing the computer doesn't take. A thumb or an answer
   * it will never take (the test has its result) is let go, and
   * `told` hears why. A note is never let go: words are not lost.
   */
  flush(): Promise<Sent> {
    this.going ??= this.run().finally(() => {
      this.going = null;
    });
    return this.going;
  }

  private async run(): Promise<Sent> {
    let refused = "";
    const passed = new Set<string>();
    for (;;) {
      const item = this.items().find((i) => !passed.has(i.id));
      if (!item) return refused === "" ? "sent" : { refused };
      const answer = await this.send(...address(item));
      if (answer === null) return "away";
      if (answer.status === 401) return "unpaired";
      if (answer.status === 200) {
        this.drop(item.id);
        this.told.taken(item);
      } else if (answer.status === 429 || answer.status >= 500 || answer.status === 403) return "away";
      else {
        if (item.do !== "note" && answer.gone) {
          this.drop(item.id);
          this.told.refused(item, answer.reason);
          continue;
        }
        if (item.do === "note") refused = answer.reason;
        passed.add(item.id);
      }
    }
  }
}
