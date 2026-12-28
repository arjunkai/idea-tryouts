import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";
import { stampIcons } from "./icon-stamp";

const serverPort = Number(process.env.AGENT_CITY_PORT ?? 8787);
const clientPort = Number(process.env.AGENT_CITY_CLIENT_PORT ?? 5173);
const here = (relative: string): string => fileURLToPath(new URL(relative, import.meta.url));

const stampedIcons: Plugin = {
  name: "stamped-icons",
  transformIndexHtml: (html) =>
    stampIcons(html, (file) =>
      createHash("sha256")
        .update(readFileSync(here(`./public/${file}`)))
        .digest("hex")
        .slice(0, 12),
    ),
};

/**
 * The two faces every page is written in are asked for with the page itself. Found only once the styles were read, they
 * could arrive after the first words were drawn, and lines that wrapped again pushed what is below them down.
 */
const earlyFonts: Plugin = {
  name: "early-fonts",
  transformIndexHtml: {
    order: "post",
    handler: (_html, { bundle, filename }) =>
      filename.endsWith("phone.html")
        ? []
        : Object.keys(bundle ?? {})
            .filter((file) => /(hanken-grotesk|bricolage-grotesque)-.*\.woff2$/.test(file))
            .map((file) => ({
              tag: "link",
              attrs: { rel: "preload", as: "font", type: "font/woff2", crossorigin: "", href: `/${file}` },
              injectTo: "head" as const,
            })),
  },
};

// The dashboard talks to the API server through this proxy, so both share one origin.
export default defineConfig({
  plugins: [react(), stampedIcons, earlyFonts],
  server: {
    host: "127.0.0.1",
    port: clientPort,
    strictPort: true,
    // Same origin only: nothing else on this machine, another local dev server included, may read
    // what this server hands out.
    cors: false,
    // Only the code the dashboard is built from. Vite would otherwise serve any file under the
    // repository root, `data/` included: the world's database, private briefs and all.
    fs: {
      strict: true,
      allow: [here("./"), here("../shared"), here("../node_modules")],
    },
    proxy: {
      "/api": { target: `http://127.0.0.1:${serverPort}`, changeOrigin: false },
      "/ws": { target: `ws://127.0.0.1:${serverPort}`, ws: true },
    },
  },
  worker: { format: "es" },
  build: {
    outDir: "dist",
    sourcemap: false,
    // The phone's page is one of its own, served by its own server (server/src/phone); it shares no code
    // with the dashboard, and a test reads the build's names to hold that.
    rollupOptions: { input: { index: here("./index.html"), phone: here("./phone.html") } },
  },
});
