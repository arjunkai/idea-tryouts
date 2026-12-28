import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import type { FastifyInstance } from "fastify";
import { afterEach, describe, expect, it } from "vitest";
import { REPO_ROOT } from "../config";
import { testApp } from "../testing/harness";
import { DASHBOARD_CSP, dashboardBuild, dashboardCsp, serveDashboard } from "./dashboard";
import { AUTOPLAY_STOPPED, CLOSE_AFTER_MS, SLEPT_AFTER_MS, watchStart, watchStep } from "./lifecycle";
import { buildServer, type Presence } from "./server";

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  while (cleanups.length > 0) await cleanups.pop()?.();
});

/** A built dashboard in a temporary folder, with a secret beside it that must never be served. */
function fakeBuild(): string {
  const top = mkdtempSync(path.join(os.tmpdir(), "agent-city-dist-"));
  cleanups.push(() => rmSync(top, { recursive: true, force: true }));
  writeFileSync(path.join(top, "outside.txt"), "the world's database");
  const dist = path.join(top, "dist");
  mkdirSync(path.join(dist, "assets"), { recursive: true });
  writeFileSync(path.join(dist, "index.html"), "<!doctype html><title>Idea Tryouts</title>");
  writeFileSync(path.join(dist, "assets", "index-abc123.js"), "console.log(1)");
  writeFileSync(path.join(dist, "manifest.webmanifest"), "{}");
  writeFileSync(path.join(dist, "face.webp"), "a picture");
  writeFileSync(path.join(dist, "agent-city.sqlite"), "not a dashboard file");
  return dist;
}

async function serve(
  dashboardDir?: string,
): Promise<{ server: FastifyInstance; presence: Presence; url: string; port: number }> {
  const app = testApp();
  const { server, presence } = await buildServer(app, { dashboardDir });
  cleanups.push(async () => {
    await server.close();
    await app.dispose();
  });
  await server.listen({ host: "127.0.0.1", port: 0 });
  const { port } = server.server.address() as AddressInfo;
  return { server, presence, url: `http://127.0.0.1:${port}`, port };
}

async function waitFor(check: () => boolean, ms = 5000): Promise<void> {
  const started = Date.now();
  while (!check()) {
    if (Date.now() - started > ms) throw new Error("timed out waiting");
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

describe("the built dashboard, served by the API server", () => {
  it("goes on serving the build it started with when another is made meanwhile", async () => {
    const dist = fakeBuild();
    const { server } = await serve(dist);
    rmSync(path.join(dist, "assets", "index-abc123.js"));
    writeFileSync(path.join(dist, "assets", "index-def456.js"), "console.log(2)");
    writeFileSync(path.join(dist, "index.html"), "<!doctype html><title>Newer</title>");
    expect((await server.inject({ method: "GET", url: "/" })).body).toContain("<title>Idea Tryouts</title>");
    const old = await server.inject({ method: "GET", url: "/assets/index-abc123.js" });
    expect(old.statusCode).toBe(200);
    expect(old.body).toBe("console.log(1)");
  });

  it("serves the page with its security headers, and hashed files for a year", async () => {
    const dist = fakeBuild();
    const { server } = await serve(dist);
    const page = await server.inject({ method: "GET", url: "/" });
    expect(page.statusCode).toBe(200);
    expect(page.headers["content-type"]).toBe("text/html; charset=utf-8");
    expect(page.headers["content-security-policy"]).toBe(DASHBOARD_CSP);
    expect(page.headers["x-frame-options"]).toBe("DENY");
    expect(page.headers["x-content-type-options"]).toBe("nosniff");
    expect(page.headers["cache-control"]).toBe("no-cache");
    expect(page.body).toContain("<title>Idea Tryouts</title>");
    const asset = await server.inject({ method: "GET", url: "/assets/index-abc123.js?v=1" });
    expect(asset.statusCode).toBe(200);
    expect(asset.headers["content-type"]).toBe("text/javascript; charset=utf-8");
    expect(asset.headers["cache-control"]).toContain("immutable");
    const manifest = await server.inject({ method: "GET", url: "/manifest.webmanifest" });
    expect(manifest.headers["content-type"]).toBe("application/manifest+json");
  });

  it("lets a picture be kept for a day and shown while it is asked for again, so that no face comes late", async () => {
    const { server } = await serve(fakeBuild());
    const face = await server.inject({ method: "GET", url: "/face.webp" });
    expect(face.headers["content-type"]).toBe("image/webp");
    expect(face.headers["cache-control"]).toBe("public, max-age=86400, stale-while-revalidate=2592000");
  });

  it("allows exactly the inline scripts of the build's page, by hash, and nothing else inline", () => {
    const body = "document.documentElement.dataset.theme = 'dark';";
    const html = `<head><script>${body}</script><script type="module" src="/assets/index.js"></script></head>`;
    const hash = createHash("sha256").update(body).digest("base64");
    const csp = dashboardCsp(html);
    expect(csp).toContain(`script-src 'self' 'sha256-${hash}' 'wasm-unsafe-eval'`);
    expect(csp.split("; ").find((d) => d.startsWith("script-src"))).not.toContain("unsafe-inline");
    expect(dashboardCsp("<head></head>")).toBe(DASHBOARD_CSP);
    // The real page's theme script, as the server would hash it.
    const real = readFileSync(path.join(REPO_ROOT, "client", "index.html"), "utf8");
    expect(dashboardCsp(real)).toMatch(/script-src 'self' 'sha256-[A-Za-z0-9+/=]+' 'wasm-unsafe-eval'/);
  });

  it("serves only the files the build wrote, whatever the path says", async () => {
    const dist = fakeBuild();
    const { server, url } = await serve(dist);
    // A file of a kind the dashboard never has.
    expect((await server.inject({ method: "GET", url: "/agent-city.sqlite" })).statusCode).toBe(404);
    expect((await server.inject({ method: "GET", url: "/assets/missing.js" })).statusCode).toBe(404);
    // Paths that try to leave the folder. inject() would tidy some of these, so they go over
    // a real socket exactly as written.
    for (const attempt of [
      "/../outside.txt",
      "/%2e%2e/outside.txt",
      "/assets/..%2f..%2foutside.txt",
      "/..%5coutside.txt",
      "/assets/%2e%2e/%2e%2e/outside.txt",
    ]) {
      const body = await rawGet(url, attempt);
      expect(body, attempt).not.toContain("the world's database");
    }
  });

  it("answers any other page address with the page, and keeps the API's JSON 404", async () => {
    const { server } = await serve(fakeBuild());
    const deep = await server.inject({ method: "GET", url: "/town/anything" });
    expect(deep.statusCode).toBe(200);
    expect(deep.body).toContain("<title>Idea Tryouts</title>");
    expect((await server.inject({ method: "GET", url: "/api" })).json()).toMatchObject({ ok: false });
    const api = await server.inject({ method: "GET", url: "/api/nothing-here" });
    expect(api.statusCode).toBe(404);
    expect(api.json()).toMatchObject({ ok: false });
    const post = await server.inject({ method: "POST", url: "/town/anything", payload: {} });
    expect(post.statusCode).toBe(404);
    expect(post.json()).toMatchObject({ ok: false });
  });

  it("still refuses other sites and rebinding hosts on the page", async () => {
    const { server } = await serve(fakeBuild());
    const rebinding = await server.inject({
      method: "GET",
      url: "/",
      headers: { host: "evil.example:8787" },
    });
    expect(rebinding.statusCode).toBe(403);
    const crossSite = await server.inject({
      method: "GET",
      url: "/",
      headers: { "sec-fetch-site": "cross-site" },
    });
    expect(crossSite.statusCode).toBe(403);
  });

  it("names its build and counts open windows, for npm start", async () => {
    const dist = fakeBuild();
    const { server, presence, port } = await serve(dist);
    const health = async (): Promise<{ app: string; build: string | null; windows: number }> =>
      (await server.inject({ method: "GET", url: "/api/health" })).json();
    expect(await health()).toMatchObject({ app: "agent-city", build: dashboardBuild(dist), windows: 0 });
    let build: unknown = "unset";
    const socket = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    socket.addEventListener("message", (message) => {
      const data = JSON.parse(String(message.data)) as { type: string; build?: string | null };
      if (data.type === "snapshot") build = data.build;
    });
    await waitFor(() => build !== "unset");
    expect(build).toBe(dashboardBuild(dist));
    expect(presence.windows()).toBe(1);
    expect((await health()).windows).toBe(1);
    expect(presence.busy()).toBe(false);
    socket.close();
    await waitFor(() => presence.windows() === 0);
  });

  it("leaves the page to Vite when it isn't asked to serve it", async () => {
    const { server } = await serve();
    expect((await server.inject({ method: "GET", url: "/" })).statusCode).toBe(404);
    expect((await server.inject({ method: "GET", url: "/api/health" })).json()).toMatchObject({
      build: null,
    });
  });

  it("says what to do when there is no build", async () => {
    const empty = mkdtempSync(path.join(os.tmpdir(), "agent-city-dist-"));
    cleanups.push(() => rmSync(empty, { recursive: true, force: true }));
    const { default: Fastify } = await import("fastify");
    expect(() => serveDashboard(Fastify(), empty)).toThrow(/npm run build/);
  });
});

/** A GET with the path sent exactly as written. */
async function rawGet(base: string, pathname: string): Promise<string> {
  const { request } = await import("node:http");
  const { hostname, port } = new URL(base);
  return new Promise((resolve, reject) => {
    const req = request({ host: hostname, port, path: pathname, method: "GET" }, (res) => {
      let body = "";
      res.on("data", (chunk) => {
        body += String(chunk);
      });
      res.on("end", () => resolve(body));
    });
    req.on("error", reject);
    req.end();
  });
}

describe("when the app closes by itself", () => {
  const at = (
    state: ReturnType<typeof watchStart>,
    now: number,
    more: Partial<Parameters<typeof watchStep>[1]> = {},
  ) => watchStep(state, { now, windows: 0, busy: false, autoplay: false, ...more });

  it("stays open while a window is, however long", () => {
    const state = watchStart(0);
    for (let now = 5_000; now < 10 * CLOSE_AFTER_MS; now += 5_000)
      expect(at(state, now, { windows: 1 }).close).toBe(false);
  });

  it("closes once the last window has been gone for the grace period", () => {
    const state = watchStart(0);
    let now = 0;
    for (; now <= CLOSE_AFTER_MS; now += 5_000) expect(at(state, now).close).toBe(false);
    expect(at(state, now)).toMatchObject({ close: true });
  });

  it("waits for running work, and stops autoplay instead of closing under it", () => {
    const state = watchStart(0);
    let now = 0;
    for (; now <= CLOSE_AFTER_MS; now += 5_000) at(state, now);
    expect(at(state, now, { busy: true })).toEqual({ close: false, slept: false, stopAutoplay: false });
    now += 5_000;
    expect(at(state, now, { autoplay: true, busy: true })).toEqual({
      close: false,
      slept: false,
      stopAutoplay: true,
    });
    now += 5_000;
    expect(at(state, now).close).toBe(true);
    expect(AUTOPLAY_STOPPED).toMatch(/window was closed/);
  });

  it("starts the silence again after the computer slept", () => {
    const state = watchStart(0);
    at(state, 5_000);
    // An hour asleep: the next check is the first in an hour, and must not close.
    const woke = 5_000 + 3_600_000;
    expect(at(state, woke)).toEqual({ close: false, slept: true, stopAutoplay: false });
    expect(at(state, woke + 5_000).close).toBe(false);
    expect(SLEPT_AFTER_MS).toBeLessThan(CLOSE_AFTER_MS);
  });
});

describe("the app's icons", () => {
  it("lists the 192 and 512 pixel icons Chrome and Edge need to install it, at those sizes", () => {
    const publicDir = path.join(REPO_ROOT, "client", "public");
    const manifest = JSON.parse(readFileSync(path.join(publicDir, "manifest.webmanifest"), "utf8")) as {
      name: string;
      start_url: string;
      display: string;
      icons: Array<{ src: string; sizes: string; type: string }>;
    };
    expect(manifest).toMatchObject({ name: "Idea Tryouts", start_url: "/", display: "standalone" });
    for (const size of [192, 512]) {
      const icon = manifest.icons.find((i) => i.sizes === `${size}x${size}`);
      expect(icon?.type).toBe("image/png");
      const png = readFileSync(path.join(publicDir, (icon?.src ?? "").replace(/^\//, "")));
      expect(png.readUInt32BE(16)).toBe(size);
      expect(png.readUInt32BE(20)).toBe(size);
    }
    const page = readFileSync(path.join(REPO_ROOT, "client", "index.html"), "utf8");
    expect(page).toContain('rel="manifest" href="/manifest.webmanifest"');
  });
});
