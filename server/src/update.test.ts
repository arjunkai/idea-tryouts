import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { OWN_NODE, zipNameFor } from "../../scripts/release-parts.mjs";
import { clearOld, inWords, swapFolders } from "../../scripts/swap.mjs";
import {
  askLatest,
  clearSwaps,
  fetchFile,
  isNewer,
  namesStayInside,
  nodeFor,
  notesOf,
  readRelease,
  standingIn,
  type UpdateParts,
  Updates,
  versionOf,
} from "./update";

const made: string[] = [];
const servers: Server[] = [];
const folder = (): string => {
  const at = mkdtempSync(path.join(os.tmpdir(), "agent-city-test-"));
  made.push(at);
  return at;
};
afterEach(() => {
  for (const s of servers.splice(0)) s.close();
  for (const at of made.splice(0)) rmSync(at, { recursive: true, force: true });
});
/** A release page of a test's own, on this computer. */
async function page(answer: (url: string) => { status?: number; body: string | Buffer }): Promise<string> {
  const server = createServer((req, res) => {
    const { status = 200, body } = answer(req.url ?? "");
    res.writeHead(status);
    res.end(body);
  });
  servers.push(server);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

const asset = (over: Record<string, unknown> = {}) => ({
  name: "idea-tryouts-windows-x64.zip",
  size: 10,
  browser_download_url:
    "https://github.com/arjunkai/idea-tryouts/releases/download/v1.1/idea-tryouts-windows-x64.zip",
  digest: `sha256:${"a".repeat(64)}`,
  ...over,
});
const release = (over: Record<string, unknown> = {}) => ({
  tag_name: "v1.1",
  body: "- One\n- Two",
  assets: [asset()],
  ...over,
});

describe("versions", () => {
  it("are compared as numbers", () => {
    expect(isNewer("1.10", "1.9")).toBe(true);
    expect(isNewer("1.9", "1.10")).toBe(false);
    expect(isNewer("2", "1.99.99")).toBe(true);
    expect(isNewer("1.1.0", "1.1")).toBe(false);
    expect(isNewer("1.1.1", "v1.1")).toBe(true);
  });

  it("with letters in them are no versions, and are never newer", () => {
    for (const odd of ["1.2-beta", "latest", "", "1..2", "v", "1.2.3.4.5", "1e9"]) {
      expect(versionOf(odd), odd).toBeNull();
      expect(isNewer(odd, "0.1"), odd).toBe(false);
    }
  });
});

describe("what a release says", () => {
  it("is read for this computer's kind, with its checksum and up to three lines", () => {
    expect(readRelease(release(), "win32", "x64")).toEqual({
      version: "1.1",
      notes: ["One", "Two"],
      file: { url: asset().browser_download_url, size: 10, sha256: "a".repeat(64) },
    });
    expect(readRelease(release(), "linux", "x64")?.file).toBeNull();
    expect(
      readRelease(release({ assets: [asset({ digest: null })] }), "win32", "x64")?.file?.sha256,
    ).toBeNull();
  });

  it("is nothing for a draft, a test release, a name with letters or nonsense", () => {
    for (const odd of [
      release({ draft: true }),
      release({ prerelease: true }),
      release({ tag_name: "1.1-rc1" }),
    ])
      expect(readRelease(odd)).toBeNull();
    for (const odd of [null, 3, "x", [], {}, { tag_name: 3 }]) expect(readRelease(odd)).toBeNull();
  });

  it("never takes a file from anywhere but this app's releases", () => {
    for (const url of [
      "https://evil.example/idea-tryouts-windows-x64.zip",
      "https://github.com/other/idea-tryouts/releases/download/v1.1/idea-tryouts-windows-x64.zip",
      "http://127.0.0.1:1/idea-tryouts-windows-x64.zip",
    ])
      expect(
        readRelease(release({ assets: [asset({ browser_download_url: url })] }), "win32", "x64")?.file,
      ).toBeNull();
  });

  it("has its marks taken off, and no heading, picture or long line", () => {
    expect(
      notesOf(
        "## New\n\nIntro line\n\n* **Save** ideas from [their grades](https://x.y)\n- `Settings` at a glance\n- c\n- d",
      ),
    ).toEqual(["Save ideas from their grades", "Settings at a glance", "c"]);
    expect(notesOf("Just words.\nAnd more.")).toEqual(["Just words.", "And more."]);
    expect(notesOf(`- ${"long ".repeat(60)}`)[0]?.length).toBeLessThanOrEqual(90);
    expect(notesOf("")).toEqual([]);
  });
});

describe("asking GitHub", () => {
  it("says who asks and nothing else, and gives the release", async () => {
    let asked: RequestInit | undefined;
    const ask = (async (_url: string, init: RequestInit) => {
      asked = init;
      return new Response(JSON.stringify(release()));
    }) as unknown as typeof fetch;
    expect((await askLatest({ version: "1.0", ask })).release?.version).toBe("1.1");
    expect(asked?.headers).toEqual({
      accept: "application/vnd.github+json",
      "user-agent": "idea-tryouts/1.0",
    });
    expect(asked?.body).toBeUndefined();
  });

  it("is quiet about every way it fails: 404, 403, 500, nonsense, no line, and no answer in time", async () => {
    const answers: Array<() => Promise<Response>> = [
      async () => new Response("not found", { status: 404 }),
      async () => new Response("limit", { status: 403 }),
      async () => new Response("", { status: 500 }),
      async () => new Response("<html>"),
      async () => new Response("{}"),
      async () => {
        throw new TypeError("fetch failed");
      },
      async () => {
        throw new DOMException("too slow", "TimeoutError");
      },
    ];
    for (const answer of answers) {
      const got = await askLatest({ version: "1.0", ask: answer as unknown as typeof fetch });
      expect(got.release).toBeNull();
      expect(got.problem).toBeTruthy();
    }
  });
});

describe("the file", () => {
  const body = Buffer.from("a whole new version");
  const sha256 = createHash("sha256").update(body).digest("hex");

  it("is kept only when it is what GitHub says it is", async () => {
    const at = folder();
    const url = await page(() => ({ body }));
    const to = path.join(at, "new.zip");
    await fetchFile({ file: { url, size: body.length, sha256 }, to });
    expect(readFileSync(to)).toEqual(body);
    for (const wrong of [
      { url, size: body.length, sha256: "b".repeat(64) },
      { url, size: body.length + 1, sha256 },
      { url, size: body.length - 1, sha256 },
      { url, size: body.length, sha256: null },
    ]) {
      const other = path.join(at, "other.zip");
      await expect(fetchFile({ file: wrong, to: other })).rejects.toThrow(/wasn't used|larger than/);
      expect(existsSync(other)).toBe(false);
      expect(existsSync(`${other}.part`)).toBe(false);
    }
  });

  it("isn't begun where the disk has no room, and leaves nothing of a download that broke off", async () => {
    const at = folder();
    const url = await page(() => ({ status: 500, body: "" }));
    const to = path.join(at, "new.zip");
    await expect(fetchFile({ file: { url, size: 1e15, sha256 }, to })).rejects.toThrow(/room/);
    await expect(fetchFile({ file: { url, size: 5, sha256 }, to })).rejects.toThrow(/couldn't be downloaded/);
    expect(existsSync(`${to}.part`)).toBe(false);
  });

  it("can't put anything outside the folder it is unpacked in", () => {
    expect(namesStayInside(["./a/b.txt", "c/", "Idea Tryouts.cmd"])).toBe(true);
    for (const bad of ["../x", "a/../../x", "/etc/x", "C:\\x", "\\\\server\\x", "a\\..\\..\\x"])
      expect(namesStayInside(["ok", bad]), bad).toBe(false);
  });
});

/** An app's folder: a version, and what is the owner's where it has it. */
function appAt(root: string, version: string, theirs = false): void {
  mkdirSync(root, { recursive: true });
  writeFileSync(path.join(root, "release.json"), JSON.stringify({ version }));
  if (!theirs) return;
  mkdirSync(path.join(root, "data"));
  writeFileSync(path.join(root, "data", "agent-city.sqlite"), "the town");
  writeFileSync(path.join(root, ".env"), "KEY=1");
}

describe("putting it in the app's place", () => {
  const places = () => {
    const at = folder();
    return { root: path.join(at, "app"), next: path.join(at, "app.next"), old: path.join(at, "app.before") };
  };
  const quick = { tries: 2, waitMs: 5 };

  it("moves the town and the keys to the new version, and keeps the old one without them", async () => {
    const p = places();
    appAt(p.root, "1.0", true);
    appAt(p.next, "1.1");
    await swapFolders({ ...p, ...quick });
    expect(standingIn(p.root)).toEqual({ version: "1.1", packed: true });
    expect(readFileSync(path.join(p.root, "data", "agent-city.sqlite"), "utf8")).toBe("the town");
    expect(readFileSync(path.join(p.root, ".env"), "utf8")).toBe("KEY=1");
    expect(standingIn(p.old).version).toBe("1.0");
    expect(existsSync(path.join(p.old, "data"))).toBe(false);
    expect(existsSync(p.next)).toBe(false);
  });

  it("puts everything back when a step can't be done", async () => {
    const p = places();
    appAt(p.root, "1.0", true);
    // A release that came with a town of its own must never take the place of the owner's.
    appAt(p.next, "1.1", true);
    await expect(swapFolders({ ...p, ...quick })).rejects.toThrow(/data of its own/);
    expect(standingIn(p.root).version).toBe("1.0");
    expect(readFileSync(path.join(p.root, "data", "agent-city.sqlite"), "utf8")).toBe("the town");
    expect(standingIn(p.next).version).toBe("1.1");
    expect(existsSync(p.old)).toBe(false);
  });

  it("changes nothing when the new version isn't there, or the old one's place is taken", async () => {
    const p = places();
    appAt(p.root, "1.0", true);
    await expect(swapFolders({ ...p, ...quick })).rejects.toThrow(/isn't where/);
    appAt(p.next, "1.1");
    appAt(p.old, "0.9");
    await expect(swapFolders({ ...p, ...quick })).rejects.toThrow(/taken/);
    expect(standingIn(p.root).version).toBe("1.0");
    // The one kept by the update before goes; a folder that holds a town, or is no old app, never does.
    clearOld(p.old);
    expect(existsSync(p.old)).toBe(false);
    appAt(p.old, "0.9", true);
    expect(() => clearOld(p.old)).toThrow(/taken/);
    expect(existsSync(path.join(p.old, "data"))).toBe(true);
  });
});

it("runs a version on the Node it brings, and takes away what a hand-over left (decision 630)", () => {
  const at = folder();
  expect(nodeFor(at)).toBe(process.execPath);
  const file = path.join(at, OWN_NODE);
  mkdirSync(path.dirname(file));
  writeFileSync(file, "");
  expect(nodeFor(at)).toBe(file);

  const temp = folder();
  for (const name of ["agent-city-swap-abc", "agent-city-other", "somebody"])
    mkdirSync(path.join(temp, name));
  clearSwaps(temp);
  expect(readdirSync(temp).sort()).toEqual(["agent-city-other", "somebody"]);
});

it("says in plain words what stood in the way of the folders", () => {
  expect(
    inWords(Object.assign(new Error("EPERM: operation not permitted, rename"), { code: "EPERM" })),
  ).toMatch(/Another program is holding the app's folder/);
  expect(inWords(Object.assign(new Error("x"), { code: "ENOSPC" }))).toMatch(/room/);
  expect(inWords(new Error("The app didn't close in time."))).toBe("The app didn't close in time.");
});

describe("the update as the page sees it", () => {
  const parts = (over: Partial<UpdateParts> = {}): UpdateParts => {
    const at = folder();
    const root = path.join(at, "app");
    appAt(root, "1.0", true);
    return {
      root,
      dataDir: path.join(root, "data"),
      busy: () => false,
      copy: async () => null,
      restore: async () => undefined,
      close: async () => undefined,
      say: () => undefined,
      waitMs: 5,
      ...over,
    };
  };
  const until = async (done: () => boolean): Promise<void> => {
    for (let i = 0; i < 400 && !done(); i++) await new Promise((r) => setTimeout(r, 10));
  };

  it("offers a newer release and no other, and is due once a day", async () => {
    let now = 1_000;
    let tag = "v1.1";
    const ask = (async () =>
      new Response(JSON.stringify(release({ tag_name: tag })))) as unknown as typeof fetch;
    const updates = new Updates(parts({ ask, now: () => now }));
    expect(updates.due()).toBe(true);
    expect(updates.view()).toMatchObject({ version: "1.0", packed: true, latest: null, askedAt: null });
    await updates.look();
    expect(updates.view().latest).toEqual({ version: "1.1", notes: ["One", "Two"] });
    expect(updates.due()).toBe(false);
    now += 24 * 3_600_000;
    expect(updates.due()).toBe(true);
    tag = "v1.0";
    await updates.look();
    expect(updates.view().latest).toBeNull();
  });

  it("leads a copy of the source to the download page, and never replaces it", async () => {
    const p = parts({
      ask: (async () => new Response(JSON.stringify(release()))) as unknown as typeof fetch,
    });
    rmSync(path.join(p.root, "release.json"));
    writeFileSync(path.join(p.root, "package.json"), JSON.stringify({ version: "0.1.0" }));
    const updates = new Updates(p);
    await updates.look();
    expect(updates.view()).toMatchObject({ version: "0.1.0", packed: false, latest: { version: "1.1" } });
    expect(updates.start()).toMatchObject({ ok: false });
  });

  it("waits for a round to end before it fetches anything, and keeps this version when the file is wrong", async () => {
    let busy = true;
    let fetched = 0;
    const url = await page((at) => {
      if (at.endsWith(".zip")) {
        fetched += 1;
        return { body: "0123456789" };
      }
      return { body: "" };
    });
    const file = zipNameFor(process.platform, process.arch);
    const answer = release({ assets: [asset({ name: file, browser_download_url: `${url}/${file}` })] });
    let closed = 0;
    const p = parts({
      url: `${url}/latest`,
      busy: () => busy,
      close: async () => {
        closed += 1;
      },
      ask: (async (at: string, init: RequestInit) =>
        at.endsWith("latest")
          ? new Response(JSON.stringify(answer))
          : fetch(at, init)) as unknown as typeof fetch,
    });
    const updates = new Updates(p);
    await updates.look();
    expect(updates.start()).toEqual({ ok: true });
    await until(() => updates.view().doing?.what === "waits");
    expect(updates.view().doing?.what).toBe("waits");
    expect(fetched).toBe(0);
    busy = false;
    await until(() => updates.view().problem !== null);
    expect(updates.view()).toMatchObject({ doing: null, version: "1.0" });
    expect(updates.view().problem).toMatch(/isn't what GitHub says/);
    expect(fetched).toBe(1);
    expect(closed).toBe(0);
    expect(existsSync(path.join(p.dataDir, "update"))).toBe(false);
    expect(readFileSync(path.join(p.dataDir, "agent-city.sqlite"), "utf8")).toBe("the town");
  });

  it("stops when it is told to: the download ends, nothing of it is left, and it can begin again (637)", async () => {
    // Half of the file comes, the rest never does.
    let asked = 0;
    let ended = 0;
    const file = zipNameFor(process.platform, process.arch);
    const url = "http://127.0.0.1:1";
    const answer = release({ assets: [asset({ name: file, browser_download_url: `${url}/${file}` })] });
    const said: string[] = [];
    let busy = false;
    const p = parts({
      url: `${url}/latest`,
      busy: () => busy,
      say: (text) => said.push(text),
      ask: (async (at: string, init: RequestInit) => {
        if (at.endsWith("latest")) return new Response(JSON.stringify(answer));
        asked += 1;
        return new Response(
          new ReadableStream({
            start(c) {
              c.enqueue(new Uint8Array(5));
              init.signal?.addEventListener("abort", () => {
                ended += 1;
                c.error(new Error("aborted"));
              });
            },
          }),
        );
      }) as unknown as typeof fetch,
    });
    const updates = new Updates(p);
    await updates.look();
    for (const time of [1, 2]) {
      expect(updates.start()).toEqual({ ok: true });
      // Said at once, and not only when the first piece is here.
      expect(updates.view().doing).toEqual({ what: "downloads", share: 0 });
      await until(() => (updates.view().doing?.share ?? 0) > 0);
      expect(await updates.stop()).toEqual({ ok: true });
      expect(updates.view()).toMatchObject({ doing: null, problem: null, latest: { version: "1.1" } });
      expect(existsSync(path.join(p.dataDir, "update"))).toBe(false);
      expect(existsSync(`${p.root}.next`)).toBe(false);
      expect([asked, ended]).toEqual([time, time]);
    }
    expect(said).toEqual(["the update was stopped", "the update was stopped"]);
    // Also while it waits for a round, and nothing is asked then.
    busy = true;
    expect(updates.start()).toEqual({ ok: true });
    expect(updates.view().doing?.what).toBe("waits");
    expect(await updates.stop()).toEqual({ ok: true });
    expect(updates.view().doing).toBeNull();
    expect(asked).toBe(2);
    // With nothing on its way there is nothing to stop.
    expect(await updates.stop()).toEqual({ ok: true });
  });

  it("says after a swap that failed why it did, and offers the version before after one that worked", () => {
    const p = parts();
    const note = (over: Record<string, unknown>) =>
      writeFileSync(
        path.join(p.dataDir, "update.json"),
        JSON.stringify({
          from: "0.9",
          to: "1.0",
          copy: "2026-12-25-0900",
          copyAt: 5,
          at: 9,
          ok: true,
          ...over,
        }),
      );
    note({ ok: false, why: "The app didn't close in time." });
    expect(new Updates(p).view()).toMatchObject({ problem: "The app didn't close in time.", back: null });
    note({});
    appAt(`${p.root}.before`, "0.9");
    expect(new Updates(p).view()).toMatchObject({ problem: null, back: { version: "0.9", copyAt: 5 } });
    // Gone back already: the newer one that waits beside it is no way back.
    rmSync(`${p.root}.before`, { recursive: true });
    appAt(`${p.root}.before`, "1.1");
    expect(new Updates(p).view().back).toBeNull();
  });

  /** An app with the version before beside it, whose own check ends with this number after a moment. */
  const withBefore = (ends: number): Updates => {
    const p = parts();
    const before = `${p.root}.before`;
    appAt(before, "0.9");
    mkdirSync(path.join(before, "server", "dist"), { recursive: true });
    writeFileSync(
      path.join(before, "server", "dist", "main.mjs"),
      `setTimeout(() => process.exit(${ends}), 150);`,
    );
    return new Updates(p);
  };

  it("goes back once when two windows ask at the same moment, and keeps the version before (650)", async () => {
    const updates = withBefore(0);
    const said = await Promise.all([updates.back(false), updates.back(false)]);
    expect(said.map((s) => s.ok)).toEqual([true, false]);
    expect(updates.view().doing?.what).toBe("restarts");
  });

  it("is free again after a version before that can't read this town", async () => {
    const updates = withBefore(1);
    expect(await updates.back(false)).toMatchObject({ ok: false });
    expect(updates.view()).toMatchObject({ doing: null, back: { version: "0.9" } });
  });
});
