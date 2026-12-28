import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { fakeCloud, jsonResponse } from "../testing/fake-cloud";
import { testApp } from "../testing/harness";
import { buildServer } from "./server";

/** What gets in, and what gets out. Only a server of its own is asked. */
const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  while (cleanups.length > 0) await cleanups.pop()?.();
});

const PORT = 8987;
const OWN = { host: `127.0.0.1:${PORT}` };
const DASHBOARD = { ...OWN, origin: `http://127.0.0.1:${PORT}`, "x-agent-city": "1" };
type Method = "GET" | "POST" | "PUT" | "DELETE";
/** Every address in the server's own source, so a new one is attacked without being added here. */
const ROUTES = [
  ...readFileSync(new URL("./server.ts", import.meta.url), "utf8").matchAll(
    /server\.(get|post|put|delete)\(\s*"([^"]+)"/g,
  ),
].map((m) => ({ method: (m[1] ?? "").toUpperCase() as Method, url: m[2] ?? "" }));

async function served() {
  const dir = mkdtempSync(path.join(os.tmpdir(), "agent-city-door-"));
  mkdirSync(path.join(dir, "dist", "assets"), { recursive: true });
  writeFileSync(path.join(dir, "dist", "index.html"), "<!doctype html><title>the page</title>");
  writeFileSync(path.join(dir, "dist", "assets", "a.js"), "asset");
  writeFileSync(path.join(dir, "secret.txt"), "outside");
  const app = testApp({ env: { port: PORT, clientPort: 5173 } });
  const { server } = await buildServer(app, { mockOnly: true, dashboardDir: path.join(dir, "dist") });
  cleanups.push(async () => {
    await server.close();
    await app.dispose();
    rmSync(dir, { recursive: true, force: true });
  });
  return { app, server };
}

describe("who may ask", () => {
  it("answers no other website, name or proxy at any address", async () => {
    expect(ROUTES.length).toBeGreaterThan(60);
    const { app, server } = await served();
    const before = app.store.lastSeq;
    const senders: Record<string, Record<string, string>> = {
      "another site": { ...OWN, origin: "https://evil.example" },
      "a sandboxed page": { ...OWN, origin: "null" },
      "another program's page": { ...OWN, origin: "http://127.0.0.1:3000" },
      // The development page's port is every Vite project's.
      "another project's page": { ...OWN, origin: "http://127.0.0.1:5173" },
      "a name like ours": { ...OWN, origin: `http://127.0.0.1:${PORT}.evil.example` },
      "a rebound name": { host: `evil.example:${PORT}` },
      "a form with no preflight": { ...OWN, origin: "https://evil.example", "content-type": "text/plain" },
      "a link": { ...OWN, "sec-fetch-site": "cross-site" },
      "a proxy": { ...OWN, "x-forwarded-for": "10.0.0.1" },
    };
    for (const { method, url } of ROUTES)
      for (const [who, headers] of Object.entries(senders)) {
        const r = await server.inject({
          method,
          url: url.replace(/:\w+/g, "mock"),
          headers,
          ...(method === "GET" ? {} : { payload: "{}" }),
        });
        expect(r.statusCode, `${who}: ${method} ${url}`).toBe(403);
      }
    expect(app.store.lastSeq).toBe(before);
  });

  it("opens the socket to the dashboard alone, and serves no file but the page's own", async () => {
    const { server } = await served();
    await server.listen({ host: "127.0.0.1", port: 0 });
    const { port } = server.server.address() as AddressInfo;
    /** As a program would send it: no browser tidies the address first. */
    const raw = (text: string, until: RegExp): Promise<string> =>
      new Promise((resolve) => {
        const socket = net.connect(port, "127.0.0.1", () => socket.write(text));
        let got = "";
        socket.on("data", (chunk) => {
          got += chunk;
          if (until.test(got)) socket.destroy();
        });
        socket.on("close", () => resolve(got));
      });
    const upgrade = (host: string, origin: string | null): Promise<string> =>
      raw(
        `GET /ws HTTP/1.1\r\nHost: ${host}\r\n${origin === null ? "" : `Origin: ${origin}\r\n`}Connection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n`,
        /snapshot|\r\n\r\n\{/,
      );
    for (const [host, origin] of [
      [OWN.host, "https://evil.example"],
      [OWN.host, "null"],
      [OWN.host, "http://127.0.0.1:5173"],
      ["evil.example", null],
    ] as const) {
      const got = await upgrade(host, origin);
      expect(got, `${host} ${origin}`).toMatch(/^HTTP\/1\.1 403/);
      expect(got).not.toContain("snapshot");
    }
    expect(await upgrade(OWN.host, DASHBOARD.origin)).toMatch(/^HTTP\/1\.1 101/);
    for (const at of [
      "/../secret.txt",
      "/..%2fsecret.txt",
      "/%2e%2e/secret.txt",
      "/assets/../../secret.txt",
      "/assets/..\\..\\secret.txt",
      "//secret.txt",
      "/C:/Windows/win.ini",
      "/assets/a.js::$DATA",
    ]) {
      const got = await raw(`GET ${at} HTTP/1.1\r\nHost: ${OWN.host}\r\nConnection: close\r\n\r\n`, /$^/);
      expect(got, at).toMatch(/^HTTP\/1\.1 404/);
      expect(got, at).not.toContain("outside");
    }
  });
});

describe("what can be sent", () => {
  it("no body or id is a fault, and each refusal says something a person can read", async () => {
    const { app, server } = await served();
    const json = "application/json";
    const proto = JSON.stringify({
      towerId: "__proto__",
      towers: ["__proto__"],
      roundId: "constructor",
      ideaIds: ["__proto__", "constructor"],
      order: ["__proto__", "valueOf"],
      model: "constructor",
      look: "palette",
      value: "__proto__",
      key: "tower.constructor.modelByTitle",
    });
    const bodies: Array<[string, string]> = [
      [json, ""],
      [json, "null"],
      [json, "[]"],
      [json, '"x"'],
      [json, '{"a":'],
      [json, '{"__proto__":{"polluted":1}}'],
      [json, '{"constructor":{"prototype":{"polluted":1}}}'],
      [json, `${"[".repeat(20_000)}${"]".repeat(20_000)}`],
      [json, proto],
      [json, JSON.stringify({ brief: "x".repeat(1_100_000) })],
      ["text/plain", "hello"],
      ["application/xml", "<a/>"],
    ];
    const ids = ["__proto__", "constructor", "toString", "..%2f..%2f.env", "%00", "%2e%2e"];
    for (const { method, url } of ROUTES) {
      if (url === "/ws") continue;
      const asked: Array<{ url: string; headers: Record<string, string>; payload?: string }> = [];
      if (method !== "GET")
        for (const [type, payload] of bodies)
          asked.push({
            url: url.replace(/:\w+/g, "mock"),
            headers: { ...DASHBOARD, "content-type": type },
            payload,
          });
      else
        for (const id of ids)
          asked.push({ url: `${url.replace(/:\w+/g, "mock")}?roundId=${id}`, headers: DASHBOARD });
      if (url.includes(":"))
        for (const id of ids) asked.push({ url: url.replace(/:\w+/g, id), headers: DASHBOARD });
      for (const one of asked) {
        const r = await server.inject({ method, ...one });
        const what = `${method} ${JSON.stringify(one).slice(0, 160)}`;
        expect(r.statusCode, what).toBeLessThan(500);
        if (r.statusCode >= 400) expect(typeof r.json().reason, what).toBe("string");
        expect(({} as { polluted?: unknown }).polluted, what).toBeUndefined();
      }
    }
    expect(JSON.stringify(app.store.all())).not.toMatch(/"(__proto__|constructor)":/);
  }, 60_000);
});

describe("a key", () => {
  /** Made up, in the shapes each service gives its keys. */
  const body = "FakeKey0".repeat(5);
  const KEYS: Record<string, string> = {
    GEMINI_API_KEY: `AIza${body.slice(0, 35)}`,
    GROQ_API_KEY: `gsk_${body}`,
    OPENROUTER_API_KEY: `sk-or-v1-${body}`,
    NVIDIA_API_KEY: `nvapi-${body}`,
  };
  /** Eight characters every key above has: half a key is a leak too. */
  const PART = /fakekey0/i;
  const back: Record<string, (key: string) => Response> = {
    "in a refusal": (key) => jsonResponse(401, { error: { message: `Incorrect API key provided: ${key}.` } }),
    // The app keeps 160 characters of what a service says, and this key lies across that cut.
    "across the cut": (key) =>
      jsonResponse(400, { error: { message: `${"x".repeat(130)} key ${key} is not valid` } }),
    "in plain text": (key) => new Response(`Forbidden: ${key}`, { status: 403 }),
    "in a dropped line": (key) => {
      throw new TypeError(`fetch failed for https://example.test/?key=${key}`);
    },
  };
  for (const [how, answer] of Object.entries(back))
    it(`handed back ${how} is in no answer, event, transcript or line of the log`, async () => {
      const cloud = fakeCloud({
        intercept: ({ headers }) =>
          answer(headers["x-goog-api-key"] ?? (headers.authorization ?? "").replace("Bearer ", "")),
      });
      const said: string[] = [];
      const app = testApp({
        realProviders: true,
        cloudKeys: { ...KEYS },
        cloudFetch: cloud.fetch,
        env: { port: PORT },
      });
      const { server } = await buildServer(app, { say: (line) => said.push(line) });
      cleanups.push(async () => {
        await server.close();
        await app.dispose();
      });
      const seen: string[] = [];
      const ask = async (method: Method, url: string, payload?: object): Promise<string> => {
        const r = await server.inject({ method, url, headers: DASHBOARD, ...(payload ? { payload } : {}) });
        seen.push(`${method} ${url}: ${r.body}`);
        return r.body;
      };
      for (const tower of app.config.towers.filter((t) => app.config.cloud[t.providerId])) {
        await ask("POST", `/api/towers/${tower.id}/try`, { model: tower.model });
        await ask("GET", `/api/towers/${tower.id}/listed`);
        await ask("POST", `/api/towers/${tower.id}/test`, {});
        await ask("PUT", `/api/cloud/${tower.providerId}/key`, {
          key: KEYS[app.config.cloud[tower.providerId]?.keyEnv[0] ?? ""],
        });
      }
      expect(cloud.requests.length).toBeGreaterThan(8);
      // In a header each time, never in the address or the words.
      for (const { url, body } of cloud.requests) expect(`${url} ${JSON.stringify(body)}`).not.toMatch(PART);
      for (const url of ["/api/state", "/api/config", "/api/setup"]) await ask("GET", url);
      const { calls } = JSON.parse(await ask("GET", "/api/calls")) as { calls: Array<{ callId: string }> };
      for (const { callId } of calls) await ask("GET", `/api/calls/${encodeURIComponent(callId)}/transcript`);
      for (const table of ["events", "call_transcripts", "response_cache", "proj_towers"])
        seen.push(`${table}: ${JSON.stringify(app.open.sqlite.prepare(`SELECT * FROM ${table}`).all())}`);
      for (const text of [...seen, ...said]) expect(text).not.toMatch(PART);
    });
});
