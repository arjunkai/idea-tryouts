import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import {
  copyFileSync,
  createWriteStream,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statfsSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { setTimeout as sleep } from "node:timers/promises";
import { z } from "zod";
// Never from swap.mjs: packed into one file with the server, it takes itself for the program that was started.
import { MAC_APP, MAC_INSIDE, OWN_NODE, zipNameFor } from "../../scripts/release-parts.mjs";
import type { WorldCopy } from "./backup";

/**
 * New versions (decision 584): GitHub is asked once a day which release is the newest, with nothing about the owner or the
 * town, and a failure is silence. Nothing is fetched until the owner presses. Then the town is copied, the release is
 * downloaded and held to the checksum GitHub lists, unpacked beside the app, started once to see that it runs and can read
 * this town, and only then put in the app's place (scripts/swap.mjs), with the old one kept for going back.
 */
const REPOSITORY = "arjunkai/idea-tryouts";
export const LATEST_URL = `https://api.github.com/repos/${REPOSITORY}/releases/latest`;
export const DOWNLOAD_PAGE = `https://github.com/${REPOSITORY}/releases/latest`;
export const ASK_EVERY_MS = 24 * 3_600_000;
const ASK_LIMIT_MS = 5_000;
const LARGEST = 600_000_000;

// ── Versions ───────────────────────────────────────────────────────────

/** "v1.10.2" as numbers; null for anything else, so a test release ("1.2-beta") is never offered. */
export function versionOf(text: string): number[] | null {
  const m = /^v?(\d{1,6}(?:\.\d{1,6}){0,3})$/.exec(text.trim());
  return m ? (m[1] as string).split(".").map(Number) : null;
}

/** Whether `a` is newer than `b`, as numbers: 1.10 comes after 1.9. */
export function isNewer(a: string, b: string): boolean {
  const [x, y] = [versionOf(a), versionOf(b)];
  if (!x || !y) return false;
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] ?? 0) - (y[i] ?? 0);
    if (d !== 0) return d > 0;
  }
  return false;
}

const Named = z.object({ version: z.string() });
const versionIn = (file: string): string | null => {
  try {
    return Named.parse(JSON.parse(readFileSync(file, "utf8"))).version;
  } catch {
    return null;
  }
};

/** Which version stands in a folder, and whether it is a release that can be replaced or a copy of the source. */
export function standingIn(root: string): { version: string; packed: boolean } {
  const released = versionIn(path.join(root, "release.json"));
  if (released !== null && !existsSync(path.join(root, ".git"))) return { version: released, packed: true };
  return { version: versionIn(path.join(root, "package.json")) ?? "0", packed: false };
}

// ── What GitHub says ───────────────────────────────────────────────────

export interface Release {
  version: string;
  /** Up to three lines of what is new, as plain words. */
  notes: string[];
  /** The file for this computer, or null when the release has none. */
  file: { url: string; size: number; sha256: string | null } | null;
}

const GitHubRelease = z.object({
  tag_name: z.string(),
  draft: z.boolean().optional(),
  prerelease: z.boolean().optional(),
  body: z.string().nullish(),
  assets: z
    .array(
      z.object({
        name: z.string(),
        size: z.number().int().positive(),
        browser_download_url: z.string(),
        digest: z.string().nullish(),
      }),
    )
    .default([]),
});

/** A release's own words, without their marks: its list, or its first lines where it has none. */
export function notesOf(body: string): string[] {
  const lines = body
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l !== "" && !/^(#|---|<|!\[|\*\*Full Changelog)/.test(l));
  const listed = lines.filter((l) => /^[-*+]\s+/.test(l));
  return (listed.length > 0 ? listed : lines)
    .slice(0, 3)
    .map((l) =>
      l
        .replace(/^[-*+]\s+/, "")
        .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
        .replace(/[*_`]/g, "")
        .trim(),
    )
    .map((l) => (l.length > 90 ? `${l.slice(0, 89).trimEnd()}…` : l));
}

/** Files come from this app's own releases, or from this computer where a test says so. */
const fileAllowed = (url: string, askedAt: string): boolean =>
  url.startsWith(`https://github.com/${REPOSITORY}/releases/download/`) || (isLocal(askedAt) && isLocal(url));
const isLocal = (url: string): boolean => /^http:\/\/127\.0\.0\.1:\d+\//.test(url);

export function readRelease(
  answer: unknown,
  platform: string = process.platform,
  arch: string = process.arch,
  askedAt = LATEST_URL,
): Release | null {
  const parsed = GitHubRelease.safeParse(answer);
  if (!parsed.success || parsed.data.draft || parsed.data.prerelease) return null;
  const { tag_name, body, assets } = parsed.data;
  if (!versionOf(tag_name)) return null;
  const file = assets.find((a) => a.name === zipNameFor(platform, arch));
  const sum = /^sha256:([0-9a-f]{64})$/i.exec(file?.digest ?? "");
  return {
    version: tag_name.trim().replace(/^v/, ""),
    notes: notesOf(body ?? ""),
    file:
      file && file.size <= LARGEST && fileAllowed(file.browser_download_url, askedAt)
        ? { url: file.browser_download_url, size: file.size, sha256: sum?.[1]?.toLowerCase() ?? null }
        : null,
  };
}

/** Asks which release is the newest. Null for every way it can fail: the repository is private, no line, a limit, nonsense. */
export async function askLatest(input: {
  version: string;
  url?: string;
  ask?: typeof fetch;
}): Promise<{ release: Release | null; problem: string | null }> {
  const { version, url = LATEST_URL, ask = fetch } = input;
  try {
    const res = await ask(url, {
      headers: { accept: "application/vnd.github+json", "user-agent": `idea-tryouts/${version}` },
      signal: AbortSignal.timeout(ASK_LIMIT_MS),
    });
    if (!res.ok) return { release: null, problem: `it answered ${res.status}` };
    const release = readRelease(await res.json(), process.platform, process.arch, url);
    return release ? { release, problem: null } : { release: null, problem: "its answer couldn't be read" };
  } catch (err) {
    const why = err instanceof Error ? err.name : String(err);
    return { release: null, problem: why === "TimeoutError" ? "it took too long" : "it couldn't be reached" };
  }
}

// ── Fetching it and trying it ──────────────────────────────────────────

/** What went wrong, in words for the owner; the old version stands as it was. */
export class NotUpdated extends Error {}

/** Downloads the file and holds it to its checksum as it arrives. Nothing is left behind when it doesn't match. */
export async function fetchFile(input: {
  file: NonNullable<Release["file"]>;
  to: string;
  ask?: typeof fetch;
  onPart?: (share: number) => void;
  signal?: AbortSignal;
}): Promise<void> {
  const { file, to, ask = fetch, onPart, signal } = input;
  if (file.sha256 === null)
    throw new NotUpdated("GitHub lists no checksum for the new version, so it wasn't used.");
  const part = `${to}.part`;
  try {
    // Room for the file, and for what is in it.
    const { bavail, bsize } = statfsSync(path.dirname(to));
    if (bavail * bsize < file.size * 5) throw new NotUpdated("There isn't enough room on the disk for it.");
    const res = await ask(file.url, {
      headers: { "user-agent": "idea-tryouts" },
      ...(signal ? { signal } : {}),
    });
    if (!res.ok || !res.body) throw new NotUpdated("The new version couldn't be downloaded.");
    const sum = createHash("sha256");
    let got = 0;
    const count = new Transform({
      transform(chunk: Buffer, _enc, next) {
        got += chunk.length;
        if (got > file.size) return next(new NotUpdated("The download is larger than GitHub says it is."));
        sum.update(chunk);
        onPart?.(got / file.size);
        next(null, chunk);
      },
    });
    await pipeline(
      Readable.fromWeb(res.body as Parameters<typeof Readable.fromWeb>[0]),
      count,
      createWriteStream(part),
      ...(signal ? [{ signal }] : []),
    );
    if (got !== file.size || sum.digest("hex") !== file.sha256)
      throw new NotUpdated("The download isn't what GitHub says it is, so it wasn't used.");
    renameSync(part, to);
  } catch (err) {
    rmSync(part, { force: true });
    if (err instanceof NotUpdated) throw err;
    const full = (err as { code?: unknown } | null)?.code === "ENOSPC";
    throw new NotUpdated(
      full ? "There isn't enough room on the disk for it." : "The new version couldn't be downloaded.",
    );
  }
}

/** Runs a program with no window and gives back what it said. */
function run(
  program: string,
  args: string[],
  options: { cwd?: string; env?: NodeJS.ProcessEnv; forMs: number; signal?: AbortSignal | undefined },
): Promise<{ code: number; out: string }> {
  return new Promise((resolve) => {
    let out = "";
    const child = spawn(program, args, { cwd: options.cwd, env: options.env, windowsHide: true });
    const timer = setTimeout(() => child.kill(), options.forMs);
    const end = (): void => void child.kill();
    options.signal?.addEventListener("abort", end, { once: true });
    const add = (b: Buffer): void => {
      if (out.length < 4_000_000) out += b.toString("utf8");
    };
    child.stdout.on("data", add);
    child.stderr.on("data", add);
    child.on("error", (err) => {
      clearTimeout(timer);
      options.signal?.removeEventListener("abort", end);
      resolve({ code: 1, out: err.message });
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      options.signal?.removeEventListener("abort", end);
      resolve({ code: code ?? 1, out });
    });
  });
}

/** Windows and macOS come with a tar that reads zips; its own, never one that happens to be found first. */
const TAR =
  process.platform === "win32"
    ? path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe")
    : "tar";

/** Whether every name in a zip stays inside the folder it is unpacked in. */
export const namesStayInside = (names: readonly string[]): boolean =>
  names.every(
    (n) => !/^([\\/]|[a-z]:)/i.test(n) && !n.split(/[\\/]/).includes("..") && !/[\0<>|?*"]/.test(n),
  );

/** A Mac's release is an app: the program in it is what is replaced, and the window around it stays (635). */
export function takeOutOfApp(into: string): void {
  const inside = path.join(into, MAC_INSIDE);
  if (!existsSync(inside)) return;
  for (const name of readdirSync(inside)) renameSync(path.join(inside, name), path.join(into, name));
  rmSync(path.join(into, MAC_APP), { recursive: true, force: true });
}

/** Unpacks a release into a folder of its own, which must come out as one. */
export async function unpack(zip: string, into: string, signal?: AbortSignal): Promise<void> {
  const listed = await run(TAR, ["-tf", zip], { forMs: 60_000, signal });
  const names = listed.out.split(/\r?\n/).filter((n) => n !== "");
  if (listed.code !== 0 || names.length === 0 || !namesStayInside(names))
    throw new NotUpdated("The new version couldn't be unpacked.");
  mkdirSync(into, { recursive: true });
  const done = await run(TAR, ["-xf", zip, "-C", into], { forMs: 300_000, signal });
  takeOutOfApp(into);
  // Its checksum was the one GitHub lists. macOS marks what an app from the web writes, as if each file had come from there (635).
  if (process.platform === "darwin")
    await run("/usr/bin/xattr", ["-dr", "com.apple.quarantine", into], { forMs: 60_000 });
  if (done.code !== 0 || !standingIn(into).packed) {
    rmSync(into, { recursive: true, force: true });
    throw new NotUpdated("The new version couldn't be unpacked. Is there room on the disk?");
  }
}

/** The Node a version brings along, or this one for a version that uses the computer's (decision 630). */
export const nodeFor = (root: string): string => {
  const own = path.join(root, OWN_NODE);
  return existsSync(own) ? own : process.execPath;
};

/** Starts a version once, beside this one, to see that it runs here and can read this town. It changes nothing. */
export async function tries(
  root: string,
  dataDir: string,
  signal?: AbortSignal,
): Promise<{ ok: boolean; said: string }> {
  const { code, out } = await run(
    // On the Node it brings: that is what it will run on.
    nodeFor(root),
    [path.join(root, "server", "dist", "main.mjs"), "--check"],
    { cwd: root, env: { ...process.env, AGENT_CITY_DATA_DIR: dataDir }, forMs: 60_000, signal },
  );
  return { ok: code === 0, said: out.trim() };
}

/** What the hand-over to a new version works from, in the computer's temporary folder. */
const SWAP_FOLDER = "agent-city-swap-";
/** Takes away what earlier updates left there: the script can't remove the Node it runs on. */
export function clearSwaps(temp = os.tmpdir()): void {
  for (const name of readdirSync(temp).filter((n) => n.startsWith(SWAP_FOLDER))) {
    try {
      rmSync(path.join(temp, name), { recursive: true, force: true });
    } catch {
      // Still in use: the next start takes it.
    }
  }
}

// ── The whole of it ────────────────────────────────────────────────────

const Kept = z.object({
  ok: z.boolean(),
  why: z.string().optional(),
  from: z.string(),
  to: z.string(),
  /** The copy made just before. */
  copy: z.string().nullable(),
  copyAt: z.number().nullable(),
  back: z.boolean().default(false),
  at: z.number(),
});

export interface UpdateView {
  version: string;
  /** A release that can replace itself; a copy of the source leads to the download page. */
  packed: boolean;
  latest: { version: string; notes: string[] } | null;
  /** When GitHub last answered, and whether the last time asked failed. */
  askedAt: number | null;
  failed: boolean;
  /** What it is doing: waiting for a round to end, or getting the new version. */
  doing: null | { what: "waits" | "copies" | "downloads" | "checks" | "restarts"; share: number | null };
  /** Why the last try came to nothing; the version that was there still is. */
  problem: string | null;
  /** The version before this one, still here, and when the town was copied before it went. */
  back: { version: string; copyAt: number | null } | null;
  page: string;
}

export interface UpdateParts {
  root: string;
  dataDir: string;
  /** A round, a check or a run of rounds: the update lets it finish. */
  busy: () => boolean;
  /** Copies the town now, whenever the last copy was. Null for a town with nothing in it. */
  copy: () => Promise<WorldCopy | null>;
  /** Puts a copy back as the town, once it is closed. */
  restore: (stamp: string) => Promise<void>;
  /** Closes the app, does `then`, and ends. */
  close: (then: () => void | Promise<void>) => Promise<void>;
  say: (text: string) => void;
  args?: string[];
  url?: string;
  ask?: typeof fetch;
  now?: () => number;
  waitMs?: number;
}

export class Updates {
  private release: Release | null = null;
  private askedAt: number | null = null;
  private failed = false;
  private doing: UpdateView["doing"] = null;
  private problem: string | null = null;
  /** The update that is on its way: what stops it, and its end. */
  private way: { stop: AbortController; over: Promise<void> } | null = null;
  private readonly standing: { version: string; packed: boolean };
  constructor(private readonly parts: UpdateParts) {
    this.standing = standingIn(parts.root);
    const last = this.kept();
    if (last && !last.ok) this.problem = last.why ?? "The update didn't work.";
  }

  private get note(): string {
    return path.join(this.parts.dataDir, "update.json");
  }
  private kept(): z.infer<typeof Kept> | null {
    try {
      return Kept.parse(JSON.parse(readFileSync(this.note, "utf8")));
    } catch {
      return null;
    }
  }
  private get oldFolder(): string {
    return `${this.parts.root}.before`;
  }

  view(): UpdateView {
    const { version, packed } = this.standing;
    const old = packed && existsSync(this.oldFolder) ? standingIn(this.oldFolder) : null;
    const last = this.kept();
    return {
      version,
      packed,
      latest:
        this.release && isNewer(this.release.version, version)
          ? { version: this.release.version, notes: this.release.notes }
          : null,
      askedAt: this.askedAt,
      failed: this.failed,
      doing: this.doing,
      problem: this.problem,
      back:
        old?.packed && isNewer(version, old.version)
          ? { version: old.version, copyAt: last?.ok && last.from === old.version ? last.copyAt : null }
          : null,
      page: DOWNLOAD_PAGE,
    };
  }

  /** Whether a day has gone by. */
  due(): boolean {
    return this.askedAt === null || (this.parts.now ?? Date.now)() - this.askedAt >= ASK_EVERY_MS;
  }

  async look(): Promise<void> {
    const { release, problem } = await askLatest({
      version: this.standing.version,
      ...(this.parts.url ? { url: this.parts.url } : {}),
      ...(this.parts.ask ? { ask: this.parts.ask } : {}),
    });
    this.failed = problem !== null;
    this.askedAt = (this.parts.now ?? Date.now)();
    if (release) this.release = release;
    // The log alone: that nobody could be asked is no news to the owner.
    if (problem) this.parts.say(`asked GitHub for a new version: ${problem}`);
  }

  /** Begins the update; what becomes of it is in `view`. */
  start(): { ok: true } | { ok: false; reason: string } {
    if (this.doing) return { ok: true };
    const release = this.release;
    if (!this.standing.packed)
      return {
        ok: false,
        reason: "This copy runs from its source. Check the download page for the new version.",
      };
    if (!release || !isNewer(release.version, this.standing.version))
      return { ok: false, reason: "There is no newer version. Check again tomorrow." };
    this.problem = null;
    // Said at once: the page asks what it is doing only while it does something.
    this.doing = this.parts.busy() ? { what: "waits", share: null } : { what: "downloads", share: 0 };
    const stop = new AbortController();
    const over = this.install(release, stop.signal).catch((err) => {
      if (!stop.signal.aborted) return this.gaveUp(err);
      this.doing = null;
      this.parts.say("the update was stopped");
    });
    this.way = { stop, over };
    return { ok: true };
  }

  /** Stops an update that has touched nothing of this version yet, and is done once nothing of it is left (637). */
  async stop(): Promise<{ ok: true } | { ok: false; reason: string }> {
    if (!this.doing) return { ok: true };
    if (!this.way || this.doing.what === "copies" || this.doing.what === "restarts")
      return { ok: false, reason: "The new version is taking over already. Go back in Settings, Updates." };
    this.way.stop.abort();
    await this.way.over;
    return { ok: true };
  }

  private gaveUp(err: unknown): void {
    this.doing = null;
    this.problem =
      err instanceof NotUpdated ? err.message : "The update didn't work. This version still does.";
    this.parts.say(`not updated: ${err instanceof Error ? err.message : String(err)}`);
  }

  private async quiet(signal: AbortSignal): Promise<void> {
    while (this.parts.busy()) {
      this.doing = { what: "waits", share: null };
      await sleep(this.parts.waitMs ?? 2000, undefined, { signal });
    }
    signal.throwIfAborted();
  }

  private async install(release: Release, signal: AbortSignal): Promise<void> {
    const { root, dataDir } = this.parts;
    if (!release.file) throw new NotUpdated("The new version has no file for this computer yet.");
    await this.quiet(signal);
    this.doing = { what: "downloads", share: 0 };
    const folder = path.join(dataDir, "update");
    const zip = path.join(folder, "new.zip");
    const next = `${root}.next`;
    try {
      mkdirSync(folder, { recursive: true });
      await fetchFile({
        file: release.file,
        to: zip,
        ...(this.parts.ask ? { ask: this.parts.ask } : {}),
        onPart: (share) => {
          this.doing = { what: "downloads", share };
        },
        signal,
      });
      this.doing = { what: "checks", share: null };
      // Left by a try that was cut short: it is no version anybody runs.
      if (existsSync(next)) rmSync(next, { recursive: true, force: true });
      await unpack(zip, next, signal);
      rmSync(folder, { recursive: true, force: true });
      if (standingIn(next).version !== release.version)
        throw new NotUpdated("The download holds another version than GitHub says.");
      const tried = await tries(next, dataDir, signal);
      signal.throwIfAborted();
      if (!tried.ok) {
        this.parts.say(`the new version's check: ${tried.said.slice(0, 500)}`);
        throw new NotUpdated("The new version doesn't start on this computer, so this one was kept.");
      }
      // A round may have begun meanwhile.
      await this.quiet(signal);
      // From here on it can't be stopped.
      this.doing = { what: "copies", share: null };
      const copy = await this.parts.copy();
      this.doing = { what: "restarts", share: null };
      await this.parts.close(() =>
        this.swap(next, {
          from: this.standing.version,
          to: release.version,
          copy: copy?.stamp ?? null,
          copyAt: copy?.at ?? null,
        }),
      );
    } catch (err) {
      // A program that was just ended holds its files a moment longer on Windows.
      rmSync(next, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
      throw err;
    } finally {
      rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    }
  }

  /** Hands over to the script that moves the folders, from outside them. The app ends right after. */
  private swap(next: string, note: Record<string, unknown>): void {
    const { root, dataDir } = this.parts;
    const at = mkdtempSync(path.join(os.tmpdir(), SWAP_FOLDER));
    // Windows moves no folder a program runs from: the app's own Node is copied out of it first (630).
    let node = process.execPath;
    if (!path.relative(root, node).startsWith("..") && !path.isAbsolute(path.relative(root, node))) {
      node = path.join(at, path.basename(process.execPath));
      copyFileSync(process.execPath, node);
    }
    const script = path.join(at, "swap.mjs");
    copyFileSync(path.join(root, "scripts", "swap.mjs"), script);
    const plan = path.join(at, "plan.json");
    writeFileSync(
      plan,
      JSON.stringify({
        root,
        next,
        old: this.oldFolder,
        pid: process.pid,
        node,
        ownNode: OWN_NODE,
        args: this.parts.args ?? [],
        result: path.join(dataDir, "update.json"),
        env: {},
        note,
      }),
    );
    spawn(node, [script, plan], {
      cwd: at,
      detached: true,
      windowsHide: true,
      stdio: "ignore",
    }).unref();
  }

  /**
   * Back to the version before. An old version may not know what a newer one wrote: it is asked first, and where it can't
   * read this town the copy made before the update is offered, with its time. The town as it is now is kept beside it.
   */
  async back(
    withCopy: boolean,
  ): Promise<{ ok: true } | { ok: false; reason: string; copyAt?: number | null }> {
    const { back } = this.view();
    if (this.doing)
      return { ok: false, reason: "Idea Tryouts is updating or restarting. Wait a moment, then try again." };
    if (!back) return { ok: false, reason: "There is no version to go back to. Check again later." };
    if (this.parts.busy())
      return { ok: false, reason: "A round is running. Wait for it to finish, then try again." };
    const stamp = this.kept()?.copy ?? null;
    if (withCopy && stamp === null)
      return { ok: false, reason: "There is no copy from before. Check the backups folder." };
    // Taken from here on: asked by two windows at once, the second threw away the version the first had just put aside (650).
    this.doing = { what: "restarts", share: null };
    if (!withCopy && !(await tries(this.oldFolder, this.parts.dataDir)).ok) {
      this.doing = null;
      return {
        ok: false,
        reason: `Version ${back.version} can't read this town. Go back with the copy made before the update, or try again later.`,
        copyAt: back.copyAt,
      };
    }
    // The folders change places: the newer one waits where the old one was put.
    const aside = `${this.parts.root}.next`;
    try {
      rmSync(aside, { recursive: true, force: true });
      renameSync(this.oldFolder, aside);
    } catch (err) {
      this.gaveUp(err);
      return {
        ok: false,
        reason: "The version before couldn't be put back. Close other programs, then try again.",
      };
    }
    void this.parts
      .close(async () => {
        if (withCopy && stamp !== null) await this.parts.restore(stamp);
        this.swap(aside, {
          from: this.standing.version,
          to: back.version,
          copy: null,
          copyAt: null,
          back: true,
        });
      })
      .catch((err) => {
        renameSync(aside, this.oldFolder);
        this.gaveUp(err);
      });
    return { ok: true };
  }
}
