import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import type { FastifyInstance } from "fastify";

/**
 * The built dashboard (`client/dist`), served by the API server itself, so `npm start` is one
 * process on one port and no development server runs.
 *
 * Only the files the build wrote can be served: the folder is listed once at startup and a
 * request is looked up in that list, so no path from a request ever reaches the file system.
 * A rebuild needs a restart, which `npm start` does anyway.
 */

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".webp": "image/webp",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".webmanifest": "application/manifest+json",
  ".json": "application/json",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".glb": "model/gltf-binary",
  ".gltf": "model/gltf+json",
  ".wasm": "application/wasm",
  ".bin": "application/octet-stream",
  ".txt": "text/plain; charset=utf-8",
};

/**
 * What the page may load and talk to: its own origin only. `wasm-unsafe-eval` and blob workers
 * are there for the 3D town's decoders; inline styles for React's style attributes. Nothing
 * may frame the page (clickjacking) and no plugin or base tag may change where it loads from.
 */
export const DASHBOARD_CSP = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

/**
 * The policy for one build: `DASHBOARD_CSP` with the hash of each inline script in its
 * index.html allowed, and nothing else inline. The page's only one sets day or night before the
 * first paint; blocked, a night-mode window flashed the day's look on every load.
 */
export function dashboardCsp(indexHtml: string): string {
  const hashes = [...indexHtml.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].map(
    (m) =>
      `'sha256-${createHash("sha256")
        .update(m[1] ?? "")
        .digest("base64")}'`,
  );
  if (hashes.length === 0) return DASHBOARD_CSP;
  return DASHBOARD_CSP.replace("script-src 'self'", `script-src 'self' ${hashes.join(" ")}`);
}

interface Served {
  file: string;
  /** Read once, at the start: a build made while the app runs is served from the next start, whole. */
  body: Buffer;
  type: string;
  /** Vite's hashed files never change under their name. */
  immutable: boolean;
}

/** Every file under `dir`, keyed by the URL path it is served at. */
export function listDashboard(dir: string): Map<string, Served> {
  const out = new Map<string, Served>();
  const walk = (at: string): void => {
    for (const name of readdirSync(at)) {
      const file = path.join(at, name);
      if (statSync(file).isDirectory()) {
        walk(file);
        continue;
      }
      const type = TYPES[path.extname(name).toLowerCase()];
      if (!type) continue;
      const url = `/${path.relative(dir, file).split(path.sep).join("/")}`;
      out.set(url, { file, body: readFileSync(file), type, immutable: url.startsWith("/assets/") });
    }
  };
  walk(dir);
  return out;
}

/**
 * Which build is served: a hash of its index.html, which names every hashed file. An open window
 * that sees another build after a restart reloads, so it never runs old code against a new server.
 */
export function dashboardBuild(dir: string): string {
  return createHash("sha256")
    .update(readFileSync(path.join(dir, "index.html")))
    .digest("hex")
    .slice(0, 12);
}

/**
 * How long a browser may keep a file. The page itself is asked for each time. Faces and buildings keep their names from one
 * build to the next, so for a day, and after that they are shown while they are asked for again: with "no-cache" and nothing
 * to compare, each was fetched whole whenever the browser had let it go, and they popped in one after the other on a computer
 * short of memory (2026-12-26).
 */
const keepFor = (file: Served): string =>
  file.immutable
    ? "public, max-age=31536000, immutable"
    : /^(image|font)\//.test(file.type)
      ? "public, max-age=86400, stale-while-revalidate=2592000"
      : "no-cache";

/** Serve the build in `dir`. Returns the build's id (`dashboardBuild`). */
export function serveDashboard(server: FastifyInstance, dir: string): string {
  if (!existsSync(path.join(dir, "index.html")))
    throw new Error(`There is no built dashboard in ${dir}. Run npm run build, then start again.`);
  const files = listDashboard(dir);
  const index = files.get("/index.html") as Served;
  const csp = dashboardCsp(index.body.toString("utf8"));
  server.setNotFoundHandler((request, reply) => {
    const url = (request.url.split("?")[0] ?? "/").split("#")[0] ?? "/";
    // The API and the socket keep their own JSON 404.
    if (request.method !== "GET" && request.method !== "HEAD")
      return reply.code(404).send({ ok: false, reason: "There is nothing at that address." });
    if (url === "/api" || url.startsWith("/api/") || url === "/ws" || url.startsWith("/ws/"))
      return reply.code(404).send({ ok: false, reason: "There is nothing at that address." });
    // Routes live after the #, so any other path is the page itself.
    const hit = files.get(url) ?? (path.extname(url) === "" ? index : undefined);
    if (!hit) return reply.code(404).type("text/plain; charset=utf-8").send("Not found.");
    reply
      .header("content-type", hit.type)
      .header("cache-control", keepFor(hit))
      .header("x-content-type-options", "nosniff")
      .header("referrer-policy", "no-referrer");
    if (hit.type.startsWith("text/html"))
      reply.header("content-security-policy", csp).header("x-frame-options", "DENY");
    return reply.send(hit.body);
  });
  return dashboardBuild(dir);
}
