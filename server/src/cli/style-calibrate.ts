import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { DEFAULT_STYLE_THRESHOLDS, lintGenerated, summariseAiIsms } from "@agent-city/shared";
import { REPO_ROOT, readEnv } from "../config";

/**
 * Calibrate the style linter's pass line on real human writing.
 *
 *   npm run style:calibrate            fetch a small Show HN sample, then calibrate
 *   npm run style:calibrate -- --offline   use the sample already in data/
 *
 * The sample comes from the public hn.algolia.com search API (no key) and is
 * kept in data/ only: it is never committed or redistributed. Only the
 * derived thresholds are written to config/style-thresholds.json. The pass
 * line sits near the human 10th percentile, not at zero: people use some of
 * these words too.
 */

interface Hit {
  objectID: string;
  title?: string;
  story_text?: string | null;
  created_at_i: number;
}

const SAMPLE_TARGET = 120;

function plain(html: string): string {
  return html
    .replace(/<p>/gi, "\n")
    .replace(/<a [^>]*>([^<]*)<\/a>/gi, "$1")
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/&gt;/g, ">")
    .replace(/&lt;/g, "<")
    .replace(/&#x2F;/g, "/")
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/[ \t]+/g, " ")
    .trim();
}

async function fetchSample(file: string): Promise<Array<{ id: string; text: string }>> {
  const out: Array<{ id: string; text: string }> = [];
  // Page back in time by date windows; only about 30% of Show HN posts have text.
  let before = Math.floor(Date.now() / 1000) - 30 * 86_400;
  for (let page = 0; page < 12 && out.length < SAMPLE_TARGET; page++) {
    const url = `https://hn.algolia.com/api/v1/search_by_date?tags=show_hn&hitsPerPage=100&numericFilters=created_at_i<${before}`;
    const response = await fetch(url, { headers: { "user-agent": "style-calibration-script" } });
    if (!response.ok) throw new Error(`hn.algolia.com answered ${response.status}`);
    const data = (await response.json()) as { hits: Hit[] };
    if (data.hits.length === 0) break;
    for (const hit of data.hits) {
      before = Math.min(before, hit.created_at_i);
      if (!hit.story_text) continue;
      const text = plain(hit.story_text);
      const words = text.split(/\s+/).length;
      if (words < 40 || words > 400) continue;
      out.push({ id: hit.objectID, text });
      if (out.length >= SAMPLE_TARGET) break;
    }
  }
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, out.map((row) => JSON.stringify(row)).join("\n"), "utf8");
  return out;
}

function quantile(sorted: number[], q: number): number {
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return (sorted[lo] as number) + ((sorted[hi] as number) - (sorted[lo] as number)) * (pos - lo);
}

async function main(): Promise<void> {
  const { values } = parseArgs({ options: { offline: { type: "boolean", default: false } } });
  const file = path.join(readEnv().dataDir, "show-hn-style-sample.jsonl");
  let sample: Array<{ id: string; text: string }>;
  if (values.offline || existsSync(file)) {
    if (!existsSync(file)) throw new Error(`No sample at ${file}. Run without --offline to fetch one.`);
    sample = readFileSync(file, "utf8")
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line) as { id: string; text: string });
  } else {
    sample = await fetchSample(file);
  }
  if (sample.length < 30)
    throw new Error(`Only ${sample.length} posts with text were found; at least 30 are needed.`);

  const base = { ...DEFAULT_STYLE_THRESHOLDS, provisional: false };
  const results = sample.map((row) => lintGenerated(row.text, base));
  const scores = results.map((r) => r.score).sort((a, b) => a - b);
  const p10 = quantile(scores, 0.1);
  const p25 = quantile(scores, 0.25);
  const median = quantile(scores, 0.5);
  // Near the human 10th percentile, and never stricter than the spec's 60.
  const failBelow = Math.max(20, Math.min(60, Math.floor(p10)));
  const fineAt = Math.max(failBelow + 10, Math.min(80, Math.floor(p25)));
  const summary = summariseAiIsms(results);
  const thresholds = {
    fineAt,
    failBelow,
    minWords: base.minWords,
    provisional: false,
    calibratedOn: `${sample.length} Show HN posts with text`,
    calibratedAt: new Date().toISOString().slice(0, 10),
    humanScores: { p10: Math.round(p10), p25: Math.round(p25), median: Math.round(median) },
    humanAiIsmRate: Math.round(summary.rate * 100) / 100,
    note: "Derived from a local sample of human writing (Show HN posts fetched through hn.algolia.com). The sample itself stays in data/ and is never committed. Recalibrate with: npm run style:calibrate",
  };
  writeFileSync(
    path.join(REPO_ROOT, "config", "style-thresholds.json"),
    `${JSON.stringify(thresholds, null, 2)}\n`,
    "utf8",
  );
  process.stdout.write(
    [
      `Sample: ${sample.length} posts (kept in ${path.relative(REPO_ROOT, file)}, not committed).`,
      `Human style scores: 10th percentile ${p10.toFixed(1)}, 25th ${p25.toFixed(1)}, median ${median.toFixed(1)}.`,
      `Share of human posts with at least one weight-2 hit: ${(summary.rate * 100).toFixed(0)}%. Hits per 1,000 words: ${summary.hitsPer1000Words.toFixed(1)}.`,
      `Most common categories: ${
        Object.entries(summary.byCategory)
          .map(([k, v]) => `${k} ${v}`)
          .join(", ") || "none"
      }.`,
      `Wrote config/style-thresholds.json: fails below ${failBelow}, fine at ${fineAt}.`,
      "",
    ].join("\n"),
  );
}

main().catch((err) => {
  process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
  process.exitCode = 1;
});
