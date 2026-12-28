import { execFile } from "node:child_process";
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";

/**
 * What the local models run on (decision 282; the owner asked whether the app lists the GPU the
 * models run on): the graphics card from `nvidia-smi` when there is one, and each model Ollama has
 * loaded, with how much of it sits in GPU memory. A model that spills onto the processor runs
 * several times slower, which is otherwise invisible.
 */

export interface GpuInfo {
  name: string;
  usedMb: number;
  totalMb: number;
}

export interface LoadedModel {
  name: string;
  sizeBytes: number;
  /** Share of the model in GPU memory, 0 to 1. */
  gpuShare: number;
  context: number | null;
  parameters: string | null;
  quantization: string | null;
}

/** Below this share in GPU memory, a model is said to run slowly (as the Ollama health check says). */
export const FULL_GPU_SHARE = 0.97;

/** One line of `nvidia-smi --query-gpu=name,memory.used,memory.total --format=csv,noheader,nounits`. */
export function parseNvidiaSmi(out: string): GpuInfo | null {
  const line = out.split(/\r?\n/).find((l) => l.trim().length > 0);
  if (!line) return null;
  const parts = line.split(",").map((p) => p.trim());
  const [name, used, total] = parts;
  const usedMb = Number(used);
  const totalMb = Number(total);
  if (!name || !Number.isFinite(usedMb) || !Number.isFinite(totalMb) || totalMb <= 0) return null;
  return { name, usedMb, totalMb };
}

/** The NVIDIA card, or null when there is none or `nvidia-smi` is not installed. */
export function readGpu(): Promise<GpuInfo | null> {
  return new Promise((resolve) => {
    execFile(
      "nvidia-smi",
      ["--query-gpu=name,memory.used,memory.total", "--format=csv,noheader,nounits"],
      { timeout: 3000, windowsHide: true },
      (err, stdout) => resolve(err ? null : parseNvidiaSmi(stdout)),
    );
  });
}

/** One local model's writing speed lately, from its calls' own timings (decision 317). */
export interface ModelSpeed {
  model: string;
  calls: number;
  /** Median output tokens a second over those calls. */
  outPerSecond: number;
  /** Calls that loaded the model first (over a second): a model taking turns on the card. */
  reloads: number;
  /** Its best here: the 90th percentile over those calls. */
  bestPerSecond: number;
  /** Median over its newest calls (up to `SPEED_RECENT`). */
  recentPerSecond: number;
  /**
   * Its newest calls run under half its best with no reload among them: the card may be full and
   * spilling into system memory, which `ollama ps` doesn't show (decisions 318 and 319).
   */
  slowed: boolean;
}

/** The newest calls a model's recent speed is read over. */
export const SPEED_RECENT = 20;
/** Under this share of its best, with no reload, a model is said to have slowed. */
export const SPEED_SLOWED = 0.5;

const quantile = (sorted: readonly number[], q: number): number => {
  if (sorted.length === 0) return 0;
  const i = Math.min(sorted.length - 1, Math.floor(q * sorted.length));
  return sorted[i] as number;
};
const median = (xs: readonly number[]): number => {
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length === 0
    ? 0
    : s.length % 2
      ? (s[mid] as number)
      : ((s[mid - 1] as number) + (s[mid] as number)) / 2;
};

/**
 * The writing speed of each local model over its recent calls, from `call.finished`'s `timings`
 * (Ollama's own eval counts, decision 294), newest call first. Calls with under 20 output tokens
 * are left out: their speed is mostly start-up. Most calls first.
 */
export function recentSpeeds(
  calls: ReadonlyArray<{ model: string; output: number; outputMs: number; loadMs: number }>,
): ModelSpeed[] {
  const by = new Map<string, Array<{ speed: number; reload: boolean }>>();
  for (const c of calls) {
    if (c.output < 20 || c.outputMs <= 0) continue;
    const list = by.get(c.model) ?? [];
    list.push({ speed: c.output / (c.outputMs / 1000), reload: c.loadMs > 1000 });
    by.set(c.model, list);
  }
  return [...by]
    .map(([model, list]) => {
      const sorted = list.map((x) => x.speed).sort((a, b) => a - b);
      const newest = list.slice(0, SPEED_RECENT);
      const best = quantile(sorted, 0.9);
      const recent = median(newest.map((x) => x.speed));
      return {
        model,
        calls: list.length,
        outPerSecond: median(sorted),
        reloads: list.filter((x) => x.reload).length,
        bestPerSecond: best,
        recentPerSecond: recent,
        // Only with enough calls to have a best, and not while it is being loaded afresh.
        slowed:
          list.length >= 2 * SPEED_RECENT && !newest.some((x) => x.reload) && recent < SPEED_SLOWED * best,
      };
    })
    .sort((a, b) => b.calls - a.calls);
}

/** What the app keeps on disk, grouped for a person (decision 329). */
export interface DiskUse {
  totalBytes: number;
  parts: Array<{
    label: "world" | "backups" | "lab" | "measures" | "practice" | "logs" | "other";
    bytes: number;
  }>;
}

const DISK_GROUPS: Array<{ label: DiskUse["parts"][number]["label"]; test: (name: string) => boolean }> = [
  { label: "world", test: (n) => /^agent-city\.sqlite/.test(n) },
  { label: "backups", test: (n) => n === "backups" || /^agent-city\.before-restore-/.test(n) },
  { label: "lab", test: (n) => n === "ideabench" },
  {
    label: "measures",
    test: (n) => ["ideas-ab", "critique-ab", "kickstarter-pairs", "focus-check", "reports"].includes(n),
  },
  { label: "practice", test: (n) => /^mock/.test(n) },
  { label: "logs", test: (n) => n === "logs" },
];

/** Top-level entries of the data folder (each with its size, folders summed), grouped; biggest first. */
export function groupDiskUse(entries: ReadonlyArray<{ name: string; bytes: number }>): DiskUse {
  const sums = new Map<DiskUse["parts"][number]["label"], number>();
  let totalBytes = 0;
  for (const e of entries) {
    totalBytes += e.bytes;
    const label = DISK_GROUPS.find((g) => g.test(e.name))?.label ?? "other";
    sums.set(label, (sums.get(label) ?? 0) + e.bytes);
  }
  const parts = [...sums].map(([label, bytes]) => ({ label, bytes })).sort((a, b) => b.bytes - a.bytes);
  return { totalBytes, parts };
}

const sizeOf = (path: string): number => {
  try {
    const st = statSync(path);
    if (!st.isDirectory()) return st.size;
    let sum = 0;
    for (const name of readdirSync(path)) sum += sizeOf(join(path, name));
    return sum;
  } catch {
    return 0;
  }
};

let diskCache: { at: number; dir: string; value: DiskUse } | null = null;

/** The data folder's use, read at most once a minute: a walk of a few hundred MB is not free. */
export function readDiskUse(dataDir: string, now: number): DiskUse {
  if (diskCache && diskCache.dir === dataDir && now - diskCache.at < 60_000) return diskCache.value;
  let entries: Array<{ name: string; bytes: number }> = [];
  try {
    entries = readdirSync(dataDir).map((name) => ({ name, bytes: sizeOf(join(dataDir, name)) }));
  } catch {
    entries = [];
  }
  const value = groupDiskUse(entries);
  diskCache = { at: now, dir: dataDir, value };
  return value;
}

/** Ollama keeps this many models loaded per card unless OLLAMA_MAX_LOADED_MODELS says more. */
export const OLLAMA_DEFAULT_LOADED = 3;

/**
 * The local models the app needs at once: the writer, any writer set per title, and Ollama's
 * required models (the judges and the embedder). More than Ollama keeps loaded, and it reloads
 * between calls (the desktop, decision 318: 25 to 89 s every two rounds). Decision 335.
 */
export function modelsNeeded(
  writer: string,
  byTitle: Readonly<Record<string, string>>,
  required: readonly string[],
): string[] {
  const base = (m: string) => m.replace(/:latest$/, "");
  return [...new Set([writer, ...Object.values(byTitle), ...required].map(base))];
}
