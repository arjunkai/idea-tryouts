import { createHash, randomBytes, randomInt, randomUUID, timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import { z } from "zod";
import { writeWhole } from "../wholefile";

/**
 * Who may reach the town from a phone (research 101): whether it is switched on, the one address it answers
 * to, the code that pairs a phone and the phones paired. Kept in `data/phones.json`, beside the town and not
 * in its events: a town copied or put back from an older day must not bring a removed phone back with it.
 *
 * A phone's token is made here, sent to it once and kept only as a hash. A code is never written down.
 */

/** RFC 8628, 6.1: twenty letters that spell no words and can't be read as digits; eight of them, 34 bits. */
const LETTERS = "BCDFGHJKLMNPQRSTVWXZ";
const CODE_LENGTH = 8;
export const CODE_LASTS_MS = 5 * 60_000;
export const CODE_TRIES = 5;
/** A phone nobody has used for this long has to pair again. */
export const PHONE_LAPSES_MS = 30 * 24 * 3_600_000;
export const PHONES_MOST = 5;
/** "Last used" is written at most this often. */
const SEEN_EVERY_MS = 3_600_000;

/** A computer's own Tailscale address: its name, the network's name, `ts.net`. Nothing else is taken. */
const ADDRESS = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.ts\.net$/;

/** The address out of what `tailscale serve` prints, or null: "https://studio.tail1234.ts.net/" and the like. */
export function addressFrom(typed: string): string | null {
  const host = typed
    .trim()
    .toLowerCase()
    .replace(/^https:\/\//, "")
    .replace(/(?::443)?\/*$/, "")
    .replace(/\.$/, "");
  return ADDRESS.test(host) ? host : null;
}

const Phone = z.object({
  id: z.string(),
  name: z.string().max(40),
  /** SHA-256 of its token. The token has 256 random bits, so a slow hash would add nothing. */
  hash: z.string().regex(/^[0-9a-f]{64}$/),
  pairedAt: z.number(),
  lastSeen: z.number(),
});
type Phone = z.infer<typeof Phone>;

const Kept = z.object({
  on: z.boolean(),
  keepRunning: z.boolean(),
  address: z.string().regex(ADDRESS).nullable(),
  /** The Tailscale account the first phone was paired from; every phone after it has to be on it too. */
  login: z.string().max(320).nullable(),
  phones: z.array(Phone).max(PHONES_MOST),
});
type Kept = z.infer<typeof Kept>;

const OFF: Kept = { on: false, keepRunning: false, address: null, login: null, phones: [] };

const sha = (text: string): Buffer => createHash("sha256").update(text).digest();

export interface PhoneAccessView {
  on: boolean;
  keepRunning: boolean;
  address: string | null;
  login: string | null;
  /** When the code on screen stops working; null when there is none. */
  codeUntil: number | null;
  phones: Array<{ id: string; name: string; pairedAt: number; lastSeen: number }>;
}

export class PhoneAccess {
  private kept: Kept;
  private code: { hash: Buffer; until: number; tries: number } | null = null;

  constructor(
    private readonly file: string,
    private readonly now: () => number = Date.now,
  ) {
    this.kept = this.read();
  }

  /** Anything missing or not understood reads as switched off, with no phones. */
  private read(): Kept {
    try {
      return Kept.parse(JSON.parse(readFileSync(this.file, "utf8")));
    } catch {
      return structuredClone(OFF);
    }
  }

  /** On disk first: what could not be saved has not happened. */
  private save(next: Kept): void {
    writeWhole(this.file, `${JSON.stringify(next, null, 2)}\n`, { mode: 0o600 });
    this.kept = next;
  }

  get on(): boolean {
    return this.kept.on;
  }
  get address(): string | null {
    return this.kept.address;
  }
  /** Whether the app stays when its last window closes: only while a phone can use it. */
  get holdsOpen(): boolean {
    return this.kept.on && this.kept.keepRunning && this.live().length > 0;
  }

  private live(): Phone[] {
    const now = this.now();
    return this.kept.phones.filter((p) => now - p.lastSeen < PHONE_LAPSES_MS);
  }

  view(): PhoneAccessView {
    const { on, keepRunning, address, login } = this.kept;
    return {
      on,
      keepRunning,
      address,
      login,
      codeUntil: this.codeNow()?.until ?? null,
      phones: this.live().map(({ id, name, pairedAt, lastSeen }) => ({ id, name, pairedAt, lastSeen })),
    };
  }

  set(change: { on?: boolean; keepRunning?: boolean; address?: string | null }): void {
    // A code made for one address, or before a switch-off, is not one for the next.
    if (change.on !== undefined || change.address !== undefined) this.code = null;
    this.save({ ...this.kept, ...change });
  }

  private codeNow(): { hash: Buffer; until: number; tries: number } | null {
    if (this.code && (this.now() >= this.code.until || this.code.tries >= CODE_TRIES)) this.code = null;
    return this.code;
  }

  /** A new code; the one before it stops working. */
  newCode(): { code: string; until: number } {
    const letters = Array.from({ length: CODE_LENGTH }, () => LETTERS[randomInt(LETTERS.length)]).join("");
    this.code = { hash: sha(letters), until: this.now() + CODE_LASTS_MS, tries: 0 };
    return { code: `${letters.slice(0, 4)}-${letters.slice(4)}`, until: this.code.until };
  }

  get full(): boolean {
    return this.live().length >= PHONES_MOST;
  }

  /** Pair a phone. Null for any code that isn't the one on screen now, whatever is wrong with it. */
  pair(typed: string, kind: string, login: string): { token: string; name: string } | null {
    const code = this.codeNow();
    if (!code || !this.kept.on || this.full) return null;
    code.tries += 1;
    const letters = typed.toUpperCase().replace(/[^A-Z]/g, "");
    if (!timingSafeEqual(sha(letters), code.hash)) return null;
    this.code = null;
    const phones = this.live();
    // A second iPhone is "iPhone 2".
    let name = kind;
    for (let n = 2; phones.some((p) => p.name === name); n++) name = `${kind} ${n}`;
    const token = randomBytes(32).toString("base64url");
    const at = this.now();
    this.save({
      ...this.kept,
      login,
      phones: [
        ...phones,
        { id: randomUUID(), name, hash: sha(token).toString("hex"), pairedAt: at, lastSeen: at },
      ],
    });
    return { token, name };
  }

  /** Whether an account may use the phone page: the owner's own, once one phone has been paired. */
  loginFits(login: string): boolean {
    return this.live().length === 0 || this.kept.login === login;
  }

  /** The phone a token belongs to, or null for one unknown, removed or unused for a month. */
  phoneOf(token: string | undefined): { id: string; name: string } | null {
    if (!this.kept.on || token === undefined || !/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
    const hash = sha(token);
    const phone = this.live().find((p) => timingSafeEqual(Buffer.from(p.hash, "hex"), hash));
    if (!phone) return null;
    const now = this.now();
    if (now - phone.lastSeen > SEEN_EVERY_MS) {
      try {
        this.save({
          ...this.kept,
          phones: this.kept.phones.map((p) => (p.id === phone.id ? { ...p, lastSeen: now } : p)),
        });
      } catch {
        // The date waits for the next request; the phone is still the owner's.
      }
    }
    return { id: phone.id, name: phone.name };
  }

  /** Take a phone off. True when it was there. */
  remove(id: string): boolean {
    const phones = this.kept.phones.filter((p) => p.id !== id);
    if (phones.length === this.kept.phones.length) return false;
    this.save({ ...this.kept, phones, login: phones.length === 0 ? null : this.kept.login });
    return true;
  }
}

/** What kind of phone, from its browser's own words: the list's names are the server's, never the phone's. */
export function phoneKind(userAgent: string | undefined): string {
  const ua = userAgent ?? "";
  if (/iPhone/.test(ua)) return "iPhone";
  if (/iPad/.test(ua)) return "iPad";
  if (/Android/.test(ua)) return /Mobile/.test(ua) ? "Android phone" : "Android tablet";
  return "Browser";
}
