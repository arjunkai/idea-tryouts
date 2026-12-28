import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import net, { type AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { type AppEvent, phoneView, reduceEvents, type WorldState } from "@agent-city/shared";
import type { FastifyInstance } from "fastify";
import { afterEach, describe, expect, it } from "vitest";
import { watchStart, watchStep } from "../api/lifecycle";
import { buildServer } from "../api/server";
import { fixedClock, realSleep } from "../clock";
import { type TestApp, testApp } from "../testing/harness";
import { addressFrom, CODE_LASTS_MS, CODE_TRIES, PHONE_LAPSES_MS, PHONES_MOST, PhoneAccess } from "./access";
import { cleanNote, PHONE_COOKIE } from "./server";

/** The phone's server (research 101). Each line it holds has its test here. */

const HOST = "studio.tail1234.ts.net";
const ME = "owner@example.com";
/** What Tailscale Serve adds to a request from the owner's phone, and what the page's own browser says. */
const SERVE = {
  host: HOST,
  "x-forwarded-proto": "https",
  "x-forwarded-host": HOST,
  "x-forwarded-for": "100.64.0.2",
  "tailscale-user-login": ME,
  "tailscale-user-name": "Owner",
  "user-agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) Mobile/15E148 Safari/604.1",
};
const PAGE = { ...SERVE, origin: `https://${HOST}`, "sec-fetch-site": "same-origin" };

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  while (cleanups.length > 0) await cleanups.pop()?.();
});

/** A build with the dashboard and the phone page side by side, as Vite writes it. */
function fakeBuild(): string {
  const dist = mkdtempSync(path.join(os.tmpdir(), "agent-city-phone-"));
  cleanups.push(() => rmSync(dist, { recursive: true, force: true }));
  mkdirSync(path.join(dist, "assets"));
  mkdirSync(path.join(dist, "phone"));
  const files: Record<string, string> = {
    "index.html": '<!doctype html><script type="module" src="/assets/index-aaa.js"></script>',
    "assets/index-aaa.js": "the dashboard",
    "assets/Town3D-bbb.js": "the town",
    "phone.html":
      '<!doctype html><link rel="stylesheet" href="/assets/phone-ccc.css"><script type="module" src="/assets/phone-ddd.js"></script>',
    "assets/phone-ccc.css": "@font-face{src:url(/assets/sofia-eee.woff2)}",
    "assets/phone-ddd.js": "the phone",
    "assets/sofia-eee.woff2": "font",
    "phone/sw.js": "// worker",
    "phone/manifest.webmanifest": "{}",
    "icon-192.png": "png",
  };
  for (const [name, body] of Object.entries(files)) writeFileSync(path.join(dist, name), body);
  return dist;
}

async function town(options: Parameters<typeof testApp>[0] = {}, dashboardDir?: string) {
  const clock = fixedClock();
  const app: TestApp = testApp({ clock, ...options });
  const said: string[] = [];
  const built = await buildServer(app, { say: (line) => said.push(line), dashboardDir });
  const { access } = built.phone;
  const phone: FastifyInstance = built.phone.build();
  cleanups.push(async () => {
    await phone.close();
    await built.server.close();
    await app.dispose();
  });
  const main = async (method: "GET" | "POST" | "PUT", url: string, payload?: object) => {
    const r = await built.server.inject({ method, url, ...(payload ? { payload } : {}) });
    return { status: r.statusCode, body: r.json() as Record<string, unknown> };
  };
  return { app, clock, said, main, phone, access, built };
}
type Town = Awaited<ReturnType<typeof town>>;

async function switchedOn(t: Town): Promise<void> {
  expect((await t.main("PUT", "/api/phone", { on: true, address: `https://${HOST}/` })).status).toBe(200);
}

const cookieOf = (set: unknown): string => String(set).split(";")[0] as string;

async function pair(t: Town, headers: Record<string, string> = PAGE): Promise<Record<string, string>> {
  const code = (await t.main("POST", "/api/phone/code")).body.code as string;
  const r = await t.phone.inject({ method: "POST", url: "/p/pair", headers, payload: { code } });
  expect(r.statusCode).toBe(200);
  return { ...headers, cookie: cookieOf(r.headers["set-cookie"]) };
}

const view = (t: Town, headers: Record<string, string>, url = "/p/view") =>
  t.phone.inject({ method: "GET", url, headers });
const send = (t: Town, headers: Record<string, string>, url: string, payload: object) =>
  t.phone.inject({ method: "POST", url, headers, payload });

async function playRound(t: Town, body: object = {}): Promise<string> {
  const started = await t.main("POST", "/api/round/start", {
    brief: "Tools for bakers",
    towers: ["mock"],
    ...body,
  });
  expect(started.status).toBe(200);
  await expect
    .poll(() => t.app.store.state.rounds[started.body.roundId as string]?.status, { timeout: 15_000 })
    .toBe("finished");
  return started.body.roundId as string;
}

describe("phone access is off until it is switched on", () => {
  it("starts off, holds no door open, and refuses even the right address", async () => {
    const t = await town();
    const now = (await t.main("GET", "/api/phone")).body;
    expect(now).toMatchObject({ on: false, keepRunning: false, address: null, listening: false, phones: [] });
    expect((await view(t, SERVE)).statusCode).toBe(403);
    expect((await t.main("POST", "/api/phone/code")).status).toBe(409);
  });

  it("reads a damaged file as switched off", () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "agent-city-phones-"));
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
    const file = path.join(dir, "phones.json");
    for (const text of ["", "{", '{"on":true}', '{"on":true,"address":"evil.example","phones":[]}']) {
      writeFileSync(file, text);
      expect(new PhoneAccess(file).on, text).toBe(false);
    }
  });

  it("listens on 127.0.0.1 only while on, and shuts at once", async () => {
    const t = await town();
    await t.built.server.listen({ host: "127.0.0.1", port: 0 });
    // A free port for the door: the one a listener just gave back.
    const probe = t.built.phone.build();
    await probe.listen({ host: "127.0.0.1", port: 0 });
    const free = (probe.server.address() as AddressInfo).port;
    await probe.close();
    const u = await town({ env: { phonePort: free } as never });
    await u.built.server.listen({ host: "127.0.0.1", port: 0 });
    const asks = async (): Promise<number | null> =>
      fetch(`http://127.0.0.1:${free}/`).then(
        (r) => r.status,
        () => null,
      );
    expect(await asks()).toBe(null);
    await switchedOn(u);
    expect((await u.main("GET", "/api/phone")).body).toMatchObject({ listening: true, port: free });
    // Coming from this computer is not permission: the Host is 127.0.0.1, so it is refused.
    expect(await asks()).toBe(403);
    // A second town on the same port says so rather than failing.
    const v = await town({ env: { phonePort: free } as never });
    await v.built.server.listen({ host: "127.0.0.1", port: 0 });
    await switchedOn(v);
    const busy = (await v.main("GET", "/api/phone")).body;
    expect(busy.listening).toBe(false);
    expect(String(busy.problem)).toContain(String(free));
    await u.main("PUT", "/api/phone", { on: false });
    expect(await asks()).toBe(null);
  });

  it("takes a Tailscale address and nothing else", async () => {
    for (const good of [
      HOST,
      `https://${HOST}`,
      `https://${HOST}/`,
      ` ${HOST.toUpperCase()}. `,
      `${HOST}:443`,
    ])
      expect(addressFrom(good), good).toBe(HOST);
    for (const bad of [
      "",
      "127.0.0.1",
      "localhost",
      "ts.net",
      "studio.ts.net",
      "evil.example",
      `${HOST}.evil.example`,
      `${HOST}@evil.example`,
      `${HOST}/path`,
      `${HOST}:8443`,
      `http://${HOST}`,
      "a.b.c.ts.net",
      "studio.tail1234.ts.net\nx",
    ])
      expect(addressFrom(bad), bad).toBe(null);
    const t = await town();
    expect((await t.main("PUT", "/api/phone", { on: true, address: "evil.example" })).status).toBe(400);
    expect((await t.main("PUT", "/api/phone", { on: true, login: "x" })).status).toBe(400);
    expect(t.access.on).toBe(false);
  });
});

describe("what every request is checked for", () => {
  it("fails on each check alone", async () => {
    const t = await town();
    await switchedOn(t);
    const mine = await pair(t);
    expect((await view(t, mine)).statusCode).toBe(200);
    const without = (name: string): Record<string, string> =>
      Object.fromEntries(Object.entries(mine).filter(([k]) => k !== name));
    const wrong: Record<string, [Record<string, string>, number]> = {
      "this computer's own Host": [{ ...mine, host: "127.0.0.1:8788" }, 403],
      "a rebinding Host": [{ ...mine, host: "evil.example" }, 403],
      "a Host with a port": [{ ...mine, host: `${HOST}:8443` }, 403],
      "a longer Host": [{ ...mine, host: `${HOST}.evil.example` }, 403],
      "the public internet (Funnel)": [{ ...mine, "tailscale-funnel-request": "?1" }, 403],
      "plain http": [{ ...mine, "x-forwarded-proto": "http" }, 403],
      "no word of https": [without("x-forwarded-proto"), 403],
      "no Tailscale account": [without("tailscale-user-login"), 403],
      "an empty account": [{ ...mine, "tailscale-user-login": "" }, 403],
      "somebody else's account": [{ ...mine, "tailscale-user-login": "guest@example.com" }, 403],
      "another site's Origin": [{ ...mine, origin: "https://evil.example" }, 403],
      "another computer of the same network": [{ ...mine, origin: "https://nas.tail1234.ts.net" }, 403],
      "an http Origin": [{ ...mine, origin: `http://${HOST}` }, 403],
      "a null Origin": [{ ...mine, origin: "null" }, 403],
      "a cross-site page": [{ ...mine, "sec-fetch-site": "cross-site" }, 403],
      "a same-site page": [{ ...mine, "sec-fetch-site": "same-site" }, 403],
      "no token": [without("cookie"), 401],
      "a made-up token": [{ ...mine, cookie: `${PHONE_COOKIE}=${"A".repeat(43)}` }, 401],
      "two tokens": [{ ...mine, cookie: `${mine.cookie}; ${PHONE_COOKIE}=${"A".repeat(43)}` }, 401],
      "a token under another name": [
        { ...mine, cookie: (mine.cookie as string).replace("__Host-", "") },
        401,
      ],
    };
    for (const [name, [headers, status]] of Object.entries(wrong)) {
      expect((await view(t, headers)).statusCode, `${name}, reading`).toBe(status);
      const wrote = await send(t, headers, "/p/notes", { noteId: "note-0001", kind: "idea", text: "x" });
      expect(wrote.statusCode, `${name}, writing`).toBe(status);
    }
    // Reading may come without an Origin, as a browser's own GET does; writing may not.
    expect((await view(t, without("origin"))).statusCode).toBe(200);
    const blind = await send(t, without("origin"), "/p/notes", {
      noteId: "note-0001",
      kind: "idea",
      text: "x",
    });
    expect(blind.statusCode).toBe(403);
    expect(t.app.store.state.phoneNotes ?? []).toEqual([]);
  });

  it("refuses two Hosts, two accounts and two Origins, over a real connection", async () => {
    const t = await town();
    await switchedOn(t);
    await t.phone.listen({ host: "127.0.0.1", port: 0 });
    const { port } = t.phone.server.address() as AddressInfo;
    const says = (...lines: string[]): Promise<string> =>
      new Promise((done, fail) => {
        const socket = net.connect(port, "127.0.0.1");
        let heard = "";
        socket.on("data", (part) => {
          heard += String(part);
        });
        socket.on("close", () => done(heard.split(" ")[1] ?? ""));
        socket.on("error", fail);
        socket.write(`${lines.join("\r\n")}\r\nConnection: close\r\n\r\n`);
      });
    const good = ["X-Forwarded-Proto: https", `Tailscale-User-Login: ${ME}`];
    const read = "GET /p/view HTTP/1.1";
    expect(await says(read, `Host: ${HOST}`, ...good)).toBe("401");
    expect(await says(read, `Host: ${HOST}`, "Host: evil.example", ...good)).toBe("403");
    expect(await says(read, "Host: evil.example", `Host: ${HOST}`, ...good)).toBe("403");
    await pair(t);
    expect(await says(read, `Host: ${HOST}`, ...good, "Tailscale-User-Login: guest@example.com")).toBe("403");
    const origins = [`Origin: https://${HOST}`, "Origin: https://evil.example"];
    expect(await says("POST /p/notes HTTP/1.1", `Host: ${HOST}`, ...good, ...origins)).toBe("403");
  });

  it("asks for the token by the route, however the address is written", async () => {
    const t = await town();
    await switchedOn(t);
    for (const url of [
      "/p/view",
      "/%70/view",
      "/p/%76iew",
      "//p/view",
      "/p//view",
      "/p/view/",
      "/P/view",
      "/./p/view",
      "/p/view;x",
    ])
      expect([401, 404], url).toContain((await view(t, SERVE, url)).statusCode);
  });

  it("lets a link from elsewhere open the page and nothing more", async () => {
    const t = await town({}, fakeBuild());
    await switchedOn(t);
    const link = { ...SERVE, "sec-fetch-site": "cross-site", "sec-fetch-mode": "navigate" };
    const page = await view(t, link, "/");
    expect(page.statusCode).toBe(200);
    expect(page.headers["content-security-policy"]).toContain("frame-ancestors 'none'");
    expect((await view(t, link)).statusCode).toBe(403);
    expect((await view(t, { ...link, "sec-fetch-mode": "no-cors" }, "/")).statusCode).toBe(403);
  });
});

describe("pairing", () => {
  it("takes the code once, however it is typed, and gives a cookie no script can read", async () => {
    const t = await town();
    await switchedOn(t);
    const code = (await t.main("POST", "/api/phone/code")).body.code as string;
    expect(code).toMatch(/^[BCDFGHJKLMNPQRSTVWXZ]{4}-[BCDFGHJKLMNPQRSTVWXZ]{4}$/);
    const typed = ` ${code.toLowerCase().replace("-", " ")} `;
    const first = await send(t, PAGE, "/p/pair", { code: typed });
    expect(first.statusCode).toBe(200);
    const set = String(first.headers["set-cookie"]);
    expect(set).toMatch(
      /^__Host-agent-city-phone=[\w-]{43}; Path=\/; Max-Age=2592000; Secure; HttpOnly; SameSite=Strict$/,
    );
    expect((await send(t, PAGE, "/p/pair", { code })).statusCode).toBe(400);
    expect(t.access.view().phones).toHaveLength(1);
  });

  it("gives up after five wrong tries, even for the right code", async () => {
    const t = await town();
    await switchedOn(t);
    const code = (await t.main("POST", "/api/phone/code")).body.code as string;
    for (let i = 0; i < CODE_TRIES; i++)
      expect((await send(t, PAGE, "/p/pair", { code: "BBBB-BBBB" })).statusCode).toBe(400);
    expect((await send(t, PAGE, "/p/pair", { code })).statusCode).toBe(400);
    expect((await t.main("GET", "/api/phone")).body.codeUntil).toBe(null);
  });

  it("lets a code go after five minutes, on a new one, and on a switch-off", async () => {
    const t = await town();
    await switchedOn(t);
    const make = async (): Promise<string> => (await t.main("POST", "/api/phone/code")).body.code as string;
    const late = await make();
    t.clock.advance(CODE_LASTS_MS);
    expect((await send(t, PAGE, "/p/pair", { code: late })).statusCode).toBe(400);
    const old = await make();
    await make();
    expect((await send(t, PAGE, "/p/pair", { code: old })).statusCode).toBe(400);
    const before = await make();
    await t.main("PUT", "/api/phone", { on: false });
    await t.main("PUT", "/api/phone", { on: true });
    expect((await send(t, PAGE, "/p/pair", { code: before })).statusCode).toBe(400);
    for (const odd of [
      {},
      { code: "" },
      { code: null },
      { code: ["B"] },
      { code: "B".repeat(5000) },
      { code: "ＢＣＤＦ" },
    ])
      expect((await send(t, PAGE, "/p/pair", odd)).statusCode, JSON.stringify(odd).slice(0, 40)).toBe(400);
  });

  it("keeps a token only as a hash, and never says a code or a token in the log", async () => {
    const t = await town();
    await switchedOn(t);
    const code = (await t.main("POST", "/api/phone/code")).body.code as string;
    const r = await send(t, PAGE, "/p/pair", { code });
    const token = cookieOf(r.headers["set-cookie"]).split("=")[1] as string;
    const kept = readFileSync(path.join(t.app.dataDir, "phones.json"), "utf8");
    for (const secret of [token, code, code.replace("-", "")]) {
      expect(kept).not.toContain(secret);
      expect(t.said.join("\n")).not.toContain(secret);
      expect(JSON.stringify((await t.main("GET", "/api/phone")).body)).not.toContain(secret);
      expect(JSON.stringify(t.app.store.state)).not.toContain(secret);
    }
    expect(kept).toMatch(/"hash": "[0-9a-f]{64}"/);
    expect(JSON.stringify((await t.main("GET", "/api/phone")).body)).not.toMatch(/[0-9a-f]{64}/);
  });

  it("holds two phones apart, and a removed one is out at once", async () => {
    const t = await town();
    await switchedOn(t);
    const first = await pair(t);
    const second = await pair(t);
    const [a, b] = t.access.view().phones;
    expect([a?.name, b?.name]).toEqual(["iPhone", "iPhone 2"]);
    expect((await t.main("POST", `/api/phone/${a?.id}/remove`)).status).toBe(200);
    expect((await view(t, first)).statusCode).toBe(401);
    expect((await view(t, second)).statusCode).toBe(200);
    expect((await t.main("POST", `/api/phone/${a?.id}/remove`)).status).toBe(404);
    // Still out after the app starts again.
    const again = new PhoneAccess(path.join(t.app.dataDir, "phones.json"), () => t.app.clock.now());
    expect(again.phoneOf(first.cookie?.split("=")[1])).toBe(null);
    expect(again.phoneOf(second.cookie?.split("=")[1])?.name).toBe("iPhone 2");
  });

  it("lets a phone go after a month unused, takes five at most, and none from another account", async () => {
    const t = await town();
    await switchedOn(t);
    const mine = await pair(t);
    const code = (await t.main("POST", "/api/phone/code")).body.code as string;
    const guest = { ...PAGE, "tailscale-user-login": "guest@example.com" };
    expect((await send(t, guest, "/p/pair", { code })).statusCode).toBe(403);
    for (let i = 1; i < PHONES_MOST; i++) await pair(t);
    expect((await t.main("POST", "/api/phone/code")).status).toBe(409);
    t.clock.advance(PHONE_LAPSES_MS - 60_000);
    expect((await view(t, mine)).statusCode).toBe(200);
    t.clock.advance(120_000);
    expect(t.access.view().phones).toHaveLength(1);
    expect((await view(t, mine)).statusCode).toBe(200);
    t.clock.advance(PHONE_LAPSES_MS);
    expect((await view(t, mine)).statusCode).toBe(401);
  });

  it("shuts every phone out while access is off, and knows them when it is on again", async () => {
    const t = await town();
    await switchedOn(t);
    const mine = await pair(t);
    await t.main("PUT", "/api/phone", { on: false });
    expect((await view(t, mine)).statusCode).toBe(403);
    // Held twice: by the check on the way in, and by the list of phones itself.
    expect(t.access.phoneOf(mine.cookie?.split("=")[1])).toBe(null);
    await t.main("PUT", "/api/phone", { on: true });
    expect((await view(t, mine)).statusCode).toBe(200);
  });
});

describe("what a phone can reach", () => {
  it("has none of the dashboard's routes: every one is a 404", async () => {
    const t = await town({}, fakeBuild());
    await switchedOn(t);
    const mine = await pair(t);
    const source = readFileSync(fileURLToPath(new URL("../api/server.ts", import.meta.url)), "utf8");
    const routes = [...source.matchAll(/server\.(get|post|put|delete)\(\s*"([^"]+)"/g)].map(
      ([, method, url]) => ({ method: String(method).toUpperCase(), url: String(url) }),
    );
    expect(routes.length).toBeGreaterThan(55);
    for (const { method, url } of routes) {
      const r = await t.phone.inject({
        method: method as "GET",
        url: url.replace(/:\w+/g, "x1"),
        headers: mine,
        ...(method === "GET" ? {} : { payload: {} }),
      });
      expect(r.statusCode, `${method} ${url}`).toBe(404);
    }
    for (const url of [
      "/index.html",
      "/assets/index-aaa.js",
      "/assets/Town3D-bbb.js",
      "/phone.html",
      "/phones.json",
      "/../phones.json",
      "/.env",
      "/assets/../index.html",
    ])
      expect((await view(t, mine, url)).statusCode, url).toBe(404);
  });

  it("serves its own page, and a worker that knows the page's files and no others", async () => {
    const t = await town({}, fakeBuild());
    await switchedOn(t);
    for (const url of [
      "/",
      "/assets/phone-ddd.js",
      "/assets/phone-ccc.css",
      "/assets/sofia-eee.woff2",
      "/icon-192.png",
    ])
      expect((await view(t, SERVE, url)).statusCode, url).toBe(200);
    const worker = (await view(t, SERVE, "/sw.js")).body;
    expect(worker).toMatch(/^const BUILD = "[0-9a-f]{12}";\nconst SHELL = \[/);
    expect(worker).not.toMatch(/index-aaa|"\/p\//);
  });

  it("has these routes of its own and no more", async () => {
    const source = readFileSync(fileURLToPath(new URL("./server.ts", import.meta.url)), "utf8");
    const own = [...source.matchAll(/server\.(get|post|put|delete|patch|all|route)\(\s*("[^"]+"|\w+)/g)].map(
      ([, method, url]) => `${method} ${String(url).replaceAll('"', "")}`,
    );
    expect(own).toEqual([
      "get url",
      "get /",
      "post /p/pair",
      "get /p/view",
      "post /p/notes",
      "post /p/ideas/:id/vote",
      "post /p/tests/:id/count",
      "post /p/round/stop",
    ]);
  });
});

const log = (name: string): AppEvent[] =>
  readFileSync(fileURLToPath(new URL(`../../../fixtures/events/${name}.jsonl`, import.meta.url)), "utf8")
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line) => JSON.parse(line) as AppEvent);

/** Every field of a value, as paths: "ideas[].title". */
function fields(value: unknown, at = ""): string[] {
  if (Array.isArray(value)) return value.flatMap((v) => fields(v, `${at}[]`));
  if (value !== null && typeof value === "object")
    return Object.entries(value).flatMap(([k, v]) => fields(v, at === "" ? k : `${at}.${k}`));
  return [at];
}

/** The whole list. A field that joins it is a decision, made here. */
const SEEN = [
  "ideas[].firstTest",
  "ideas[].howItWorks",
  "ideas[].id",
  "ideas[].oneLiner",
  "ideas[].practice",
  "ideas[].private",
  "ideas[].problem",
  "ideas[].round",
  "ideas[].title",
  "ideas[].waits",
  "ideas[].whoFor",
  "last",
  "last.ideas",
  "last.number",
  "notes",
  "round",
  "round.id",
  "round.minutesLeft",
  "round.number",
  "round.percent",
  "round.practice",
  "round.step",
  "running",
  "tests[].barLockedAt",
  "tests[].combine",
  "tests[].conditions[].bar",
  "tests[].conditions[].below",
  "tests[].conditions[].label",
  "tests[].conditions[].no",
  "tests[].conditions[].of",
  "tests[].conditions[].yes",
  "tests[].idea",
  "tests[].name",
  "tests[].startDate",
  "tests[].starts",
  "tests[].testLogId",
  "tests[].words.buildIf",
  "tests[].words.dropIf",
  "tests[].words.what",
  "unread",
];

describe("what a phone can see", () => {
  it("is the listed fields and no others, at every stage of the recorded worlds", () => {
    const seen = new Set<string>();
    for (const name of ["first-round", "cloud-towers", "season-one"]) {
      const events = log(name);
      const starts = events.filter((e) => e.type === "test.started").map((e) => e.seq);
      const steps = [0.1, 0.3, 0.5, 0.7, 0.9, 1].map(
        (share) => events[Math.floor((events.length - 1) * share)]?.seq,
      );
      for (const seq of [...steps, ...starts]) {
        const state = reduceEvents(events.filter((e) => e.seq <= (seq ?? 0)));
        for (const path of fields(phoneView(state, state.lastTs))) seen.add(path);
      }
    }
    expect([...seen].filter((path) => !SEEN.includes(path))).toEqual([]);
    // The worlds reach the parts that matter, so the check above is not an empty one.
    for (const path of ["round.step", "ideas[].title", "tests[].name"]) expect([...seen]).toContain(path);
  });

  it("holds no setting, key, profile, call, letter or name of who wrote what", async () => {
    const t = await town();
    await switchedOn(t);
    const mine = await pair(t);
    const roundId = await playRound(t);
    const { store } = t.app;
    store.append({
      type: "settings.changed",
      actorId: "user",
      payload: { key: "round.seed", value: "SECRET-SETTING" },
    });
    await t.main("POST", "/api/briefs", { brief: "SECRET-BRIEF", private: true });
    await t.main("POST", "/api/profile", { profile: { skills: "SECRET-PROFILE" }, private: true });
    const body = (await view(t, mine)).body;
    expect(JSON.parse(body).view.ideas.length).toBeGreaterThan(0);
    for (const secret of ["SECRET", "apiKey", "letter", "score", "rank", "agentId", "towerId", "model", ME])
      expect(body, secret).not.toContain(secret);
    for (const agentId of store.state.rounds[roundId]?.roster.map((r) => r.agentId) ?? [])
      expect(body).not.toContain(store.state.agents[agentId]?.profile.name ?? agentId);
  });

  it("keeps a round's grades back until every idea is rated, and never sorts by them", async () => {
    const t = await town();
    await switchedOn(t);
    const mine = await pair(t);
    await t.main("POST", "/api/settings", { key: "marks.first", value: true });
    const roundId = await playRound(t);
    const round = t.app.store.state.rounds[roundId] as WorldState["rounds"][string];
    expect(round.gradesHidden).toBe(true);
    const ideas = JSON.parse((await view(t, mine)).body).view.ideas as Array<{ id: string; waits: boolean }>;
    expect(ideas.length).toBeGreaterThan(1);
    expect(ideas.every((i) => i.waits)).toBe(true);
    expect(ideas.map((i) => i.id)).toEqual(round.ideaIds.filter((id) => ideas.some((i) => i.id === id)));
    for (const idea of ideas)
      expect((await send(t, mine, `/p/ideas/${idea.id}/vote`, { vote: "up" })).statusCode).toBe(200);
    // Rated from the phone, unseen: they count as blind marks, like the ones made on the computer.
    expect(t.app.store.state.rounds[roundId]?.gradesHidden).toBe(false);
    expect(ideas.every((i) => t.app.store.state.ideas[i.id]?.blindMark === 1)).toBe(true);
    expect(JSON.parse((await view(t, mine)).body).view.ideas).toEqual([]);
  });

  it("sends only what is new to a phone that has the rest", async () => {
    const t = await town();
    await switchedOn(t);
    const mine = await pair(t);
    const { seq } = JSON.parse((await view(t, mine)).body);
    expect(JSON.parse((await view(t, mine, `/p/view?seq=${seq}`)).body)).toMatchObject({
      same: true,
      round: null,
    });
    for (const odd of ["x", "-1", "1e99", "", "NaN"])
      expect((await view(t, mine, `/p/view?seq=${odd}`)).statusCode, odd).toBe(200);
  });
});

describe("what a phone can do", () => {
  it("keeps a note once, apart from the queue, private, and out of the log and the feed", async () => {
    const t = await town();
    await switchedOn(t);
    const mine = await pair(t);
    const text = "Bakers guess tomorrow's flour";
    const body = { noteId: "note-0001-abcd", kind: "question", text };
    for (let i = 0; i < 3; i++) expect((await send(t, mine, "/p/notes", body)).statusCode).toBe(200);
    const { state } = t.app.store;
    expect(state.phoneNotes).toMatchObject([{ text, private: true, kind: "question" }]);
    expect(state.briefQueue).toEqual([]);
    expect(t.said.join("\n")).not.toContain("flour");
    expect(JSON.stringify(state.feed)).not.toContain("flour");
    // A round with nothing typed takes the queue's first brief. The note is not in it.
    const roundId = await playRound(t, { brief: undefined });
    expect(state.rounds[roundId]?.brief).not.toContain("flour");
    expect(JSON.stringify(state.rounds[roundId])).not.toContain("flour");
    expect(state.phoneNotes).toHaveLength(1);
    // Used and gone on the computer, then sent again by a phone that never heard: it stays gone.
    expect((await t.main("POST", "/api/notes/note-0001-abcd/remove")).status).toBe(200);
    expect((await send(t, mine, "/p/notes", body)).statusCode).toBe(200);
    expect(state.phoneNotes).toEqual([]);
    expect((await t.main("POST", "/api/notes/note-0001-abcd/remove")).status).toBe(404);
  });

  it("never puts a thumb over a newer one made on the computer, and says so", async () => {
    const t = await town();
    await switchedOn(t);
    const mine = await pair(t);
    const roundId = await playRound(t);
    const [ideaId = "", other = ""] = t.app.store.state.rounds[roundId]?.ideaIds ?? [];
    const vote = (id: string, body: object) => send(t, mine, `/p/ideas/${id}/vote`, body);
    const now = (id: string) => t.app.store.state.ideas[id]?.vote;
    // Marked up on a phone with no signal, then down on the computer; the phone's arrives last.
    await t.main("POST", `/api/ideas/${ideaId}/vote`, { vote: "down" });
    const late = await vote(ideaId, { vote: "up", was: ["none"] });
    expect(late.statusCode).toBe(409);
    expect(JSON.parse(late.body)).toMatchObject({
      gone: true,
      reason: expect.stringMatching(/computer since/),
    });
    expect(now(ideaId)).toBe("down");
    // The same thumb on both is no quarrel, and one sent twice is taken once.
    for (let i = 0; i < 2; i++)
      expect((await vote(other, { vote: "up", was: ["none"] })).statusCode).toBe(200);
    // Its own thumb it may take back, also when it never heard that the first arrived.
    expect((await vote(other, { vote: "none", was: ["none", "up"] })).statusCode).toBe(200);
    expect(now(other)).toBe("none");
    expect((await vote(other, { vote: "up", was: ["sideways"] })).statusCode).toBe(400);
  });

  it("says how many there are to read in all, however many it sends", async () => {
    const t = await town();
    await switchedOn(t);
    const mine = await pair(t);
    let made = 0;
    for (let i = 0; i < 4; i++) made += t.app.store.state.rounds[await playRound(t)]?.ideaIds.length ?? 0;
    const seen = async () =>
      JSON.parse((await view(t, mine)).body).view as { ideas: Array<{ id: string }>; unread: number };
    const { state } = t.app.store;
    const merged = Object.values(state.ideas).filter((i) => i.mergedInto !== null).length;
    const before = await seen();
    expect(before.unread).toBe(made - merged);
    expect(before.unread).toBeGreaterThan(before.ideas.length);
    // Every mark takes one off, also the one that brings an older round in.
    for (const [n, idea] of before.ideas.entries()) {
      await send(t, mine, `/p/ideas/${idea.id}/vote`, { vote: "up", was: ["none"] });
      expect((await seen()).unread).toBe(before.unread - n - 1);
    }
  });

  it("starts no round and calls no model, whatever it is sent", async () => {
    const t = await town();
    await switchedOn(t);
    const mine = await pair(t);
    const roundId = await playRound(t);
    const ideaId = t.app.store.state.rounds[roundId]?.ideaIds[0] as string;
    const before = t.app.store.lastSeq;
    await send(t, mine, "/p/notes", { noteId: "note-0002", kind: "idea", text: "An idea" });
    await send(t, mine, `/p/ideas/${ideaId}/vote`, { vote: "up" });
    await send(t, mine, `/p/ideas/${ideaId}/vote`, { vote: "none" });
    await send(t, mine, "/p/round/stop", { roundId });
    await new Promise((done) => setTimeout(done, 200));
    const since = t.app.store.since(before).map((e) => e.type);
    expect(new Set(since)).toEqual(new Set(["note.captured", "user.voted"]));
  });

  it("counts a test's answers one by one, once each, and takes one back", async () => {
    const t = await town();
    await switchedOn(t);
    const mine = await pair(t);
    const roundId = await playRound(t);
    const ideaId = t.app.store.state.rounds[roundId]?.ideaIds[0] as string;
    const started = await t.main("POST", `/api/ideas/${ideaId}/tests/start`, {
      testId: "T1",
      startDate: "2026-11-26",
    });
    const url = `/p/tests/${started.body.testLogId}/count`;
    const count = (countId: string, answer: string, criterion = 0) =>
      send(t, mine, url, { countId, answer, criterion });
    for (const n of [1, 2, 3, 3, 3]) expect((await count(`count-000${n}`, "yes")).statusCode).toBe(200);
    for (const n of [4, 5]) await count(`count-000${n}`, "no");
    await count("count-0005", "undone");
    // The first press arriving late does not bring back what was taken back.
    await count("count-0005", "no");
    await count("count-0006", "yes", 1);
    const test = JSON.parse((await view(t, mine)).body).view.tests[0];
    expect(test.conditions).toMatchObject([
      { yes: 3, no: 1, bar: 3, of: 5 },
      { yes: 1, no: 0 },
    ]);
    // A draft: the test has no result until one is saved on the computer.
    expect(t.app.store.state.tests[String(started.body.testLogId)]?.result).toBe(null);
    for (const odd of [
      { countId: "count-0009", answer: "yes", criterion: 2 },
      { countId: "count-0009", answer: "maybe", criterion: 0 },
      { countId: "../x", answer: "yes", criterion: 0 },
      { countId: "count-0009", answer: "yes", criterion: -1 },
      {},
    ])
      expect((await send(t, mine, url, odd)).statusCode, JSON.stringify(odd)).toBe(400);
    await t.main("POST", `/api/ideas/${ideaId}/tests/result`, {
      testLogId: started.body.testLogId,
      counts: [
        { count: 3, sample: 5 },
        { count: 1, sample: 5 },
      ],
    });
    expect((await count("count-0010", "yes")).statusCode).toBe(409);
    expect(JSON.parse((await view(t, mine)).body).view.tests).toEqual([]);
  });

  it("counts nothing for a test that has not started, and knows the day its bar was set", async () => {
    const t = await town();
    await switchedOn(t);
    const mine = await pair(t);
    const roundId = await playRound(t);
    const ideaId = t.app.store.state.rounds[roundId]?.ideaIds[0] as string;
    const { testLogId } = (
      await t.main("POST", `/api/ideas/${ideaId}/tests/start`, { testId: "T1", startDate: "2026-11-30" })
    ).body;
    const count = () =>
      send(t, mine, `/p/tests/${testLogId}/count`, { countId: "count-0001", answer: "yes", criterion: 0 });
    const early = await count();
    expect(early.statusCode).toBe(409);
    expect(JSON.parse(early.body)).toMatchObject({ gone: true, reason: expect.stringMatching(/Nov 30/) });
    const seen = JSON.parse((await view(t, mine)).body).view.tests[0];
    expect(seen).toMatchObject({
      startDate: "2026-11-30",
      barLockedAt: t.app.store.state.tests[String(testLogId)]?.barLockedAt,
    });
    expect(seen.conditions[0]).toMatchObject({ yes: 0, no: 0 });
    await t.main("POST", `/api/ideas/${ideaId}/tests/start-today`, { testLogId });
    expect((await count()).statusCode).toBe(200);
  });

  it("stops the round it was looking at and never another", async () => {
    // Real waits, so the practice round is still going when it is stopped.
    const t = await town({ sleep: realSleep });
    await switchedOn(t);
    const mine = await pair(t);
    expect((await send(t, mine, "/p/round/stop", { roundId: "round-1" })).statusCode).toBe(409);
    const started = await t.main("POST", "/api/round/start", {
      brief: "Bakers",
      towers: ["mock"],
      paced: true,
    });
    expect((await send(t, mine, "/p/round/stop", { roundId: "round-0" })).statusCode).toBe(409);
    const stop = await send(t, mine, "/p/round/stop", { roundId: started.body.roundId as string });
    expect(stop.statusCode).toBe(200);
    await expect
      .poll(() => t.app.store.state.rounds[started.body.roundId as string]?.status, { timeout: 15_000 })
      .toBe("aborted");
  });

  it("refuses what is too big, too odd or too fast", async () => {
    const t = await town();
    await switchedOn(t);
    const mine = await pair(t);
    const at = t.app.store.lastSeq;
    const bodies: unknown[] = [
      { noteId: "note-0003", kind: "question", text: "x".repeat(401) },
      { noteId: "note-0003", kind: "idea", text: "x".repeat(601) },
      { noteId: "note-0003", kind: "idea", text: "  \n \u0000 " },
      { noteId: "note-0003", kind: "brief", text: "x" },
      { noteId: "__proto__", kind: "idea", text: "x" },
      { noteId: "constructor", kind: "idea", text: "x", extra: 1, __proto__: null },
      { kind: "idea", text: "x" },
      [],
      null,
      "text",
      7,
    ];
    for (const body of bodies) {
      const r = await t.phone.inject({
        method: "POST",
        url: "/p/notes",
        headers: { ...mine, "content-type": "application/json" },
        payload: JSON.stringify(body),
      });
      if ((body as { noteId?: string } | null)?.noteId === "constructor") continue;
      expect(r.statusCode, JSON.stringify(body)?.slice(0, 50)).toBe(400);
    }
    const raw = async (type: string, payload: string) =>
      (
        await t.phone.inject({
          method: "POST",
          url: "/p/notes",
          headers: { ...mine, "content-type": type },
          payload,
        })
      ).statusCode;
    expect(await raw("application/json", "{")).toBe(400);
    expect(await raw("text/plain", '{"noteId":"note-0003","kind":"idea","text":"x"}')).toBe(415);
    expect(await raw("application/x-www-form-urlencoded", "text=x")).toBe(415);
    expect(await raw("application/json", JSON.stringify({ text: "x".repeat(40_000) }))).toBe(413);
    for (const id of ["__proto__", "constructor", "nothing", "%2e%2e%2f"])
      expect((await send(t, mine, `/p/ideas/${id}/vote`, { vote: "up" })).statusCode, id).toBe(400);
    expect((t.app.store.state.phoneNotes ?? []).filter((n) => n.noteId !== "constructor")).toEqual([]);
    expect(t.app.store.lastSeq - at).toBeLessThanOrEqual(1);
    const codes = await Promise.all(
      Array.from({ length: 300 }, () => view(t, mine).then((r) => r.statusCode)),
    );
    expect(codes).toContain(429);
  });

  it("cleans a note of what a person can't type, and keeps every script", () => {
    expect(cleanNote("a\u0000b\u202ec\r\nd\u0007")).toBe("a b c\nd");
    expect(cleanNote("half \ud83d")).toBe("half");
    expect(cleanNote("Bäckerei 面包 🥖 مخبز")).toBe("Bäckerei 面包 🥖 مخبز");
  });
});

describe("staying open for the phone", () => {
  it("holds only when asked, switched on and paired, and a phone is never a window", async () => {
    const t = await town();
    const { presence } = t.built;
    await switchedOn(t);
    await t.main("PUT", "/api/phone", { keepRunning: true });
    expect(presence.phone()).toBe(false);
    const mine = await pair(t);
    expect(presence.phone()).toBe(true);
    await view(t, mine);
    expect(presence.windows()).toBe(0);
    const quiet = (phone: boolean, autoplay = false) => {
      const watch = watchStart(0);
      watch.lastTick = 199_000;
      return watchStep(watch, { now: 200_000, windows: 0, busy: false, autoplay, phone });
    };
    expect(quiet(false).close).toBe(true);
    expect(quiet(true)).toEqual({ close: false, slept: false, stopAutoplay: false });
    // Closing the window still stops a run of rounds.
    expect(quiet(true, true)).toMatchObject({ close: false, stopAutoplay: true });
    await t.main("PUT", "/api/phone", { on: false });
    expect(presence.phone()).toBe(false);
  });
});
