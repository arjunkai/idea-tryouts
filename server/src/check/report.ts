import { createHash } from "node:crypto";
import {
  BUILDABLE_LINES,
  cleanTitle,
  type Headline,
  type MinedPost,
  type MinedProblem,
  mineProblems,
  rngFromString,
  type UiStringKind,
} from "@agent-city/shared";
import { z } from "zod";
import type { CheckIdea, CheckReport } from "./focus-check";
import { bootstrapDifference, type Difference, meanAt } from "./metrics";

/** What the six-cell check writes down, and the two things it needs from outside: titles and the user's marks. */

const n3 = (x: number | null): string => (x === null ? "not measured" : x.toFixed(3));
const pct = (x: number | null): string => (x === null ? "none shown" : `${Math.round(x * 100)}%`);
const interval = (d: Difference | null, digits = 3): string =>
  d === null
    ? "not measured"
    : `${d.diff >= 0 ? "+" : ""}${d.diff.toFixed(digits)} (${Math.round(d.level * 100)}% interval ${d.low.toFixed(digits)} to ${d.high.toFixed(digits)})`;

export function renderReport(report: CheckReport, took: { minutes: number; date: string }): string {
  const lines: string[] = [];
  const out = (text = ""): void => {
    lines.push(text);
  };
  out(`# The six-cell check, run ${report.runId}`);
  out();
  out(
    `Written by \`npm run check:focus\` on ${took.date}. Tower: ${report.towerId}, drafting on \`${report.model}\`. World seeds: ${report.seeds.map((s) => `\`${s}\``).join(", ")}; ${report.rounds} rounds a seed in each cell; no brief. Embedder: \`${report.embedder}\`. Judge: ${report.judge ?? "none"}. It took ${took.minutes} minutes.`,
  );
  out();
  out(
    "Drafting only: no critique, no office vote. Variety is 1 minus the mean pairwise cosine of the ideas' embeddings. The grade is one judge of another model family on the office-vote wording, the same prompt in every cell; it is not the held-out judges. A result here is a result for this model.",
  );
  if (report.towerId === "mock") {
    out();
    out(
      "**This run is on the practice tower.** Its ideas are canned and it never reads a headline, so the numbers below show that the wiring works and nothing about any effect.",
    );
  }
  out();
  out("## Each cell");
  out();
  out(
    "| Focus | Paper | Ideas | Failed drafts | Variety in a round | Variety pooled | Nearest neighbour | Would merge | Middle band | Categories of 14 | Title word overlap | Took a headline's word (by chance) | Quoted one | Judge's mean (ideas) |",
  );
  out("|---|---|---|---|---|---|---|---|---|---|---|---|---|---|");
  // "By chance" is the same count against headlines a different draft was shown.
  for (const c of report.cells) {
    out(
      `| ${c.focus} | ${c.paper} | ${c.ideas} | ${c.failed} | ${n3(c.varietyWithin)} | ${n3(c.varietyPooled)} | ${n3(c.nearest)} | ${c.merged} | ${c.middle} | ${c.categories} | ${n3(c.titleOverlap)} | ${pct(c.tookWord)}${c.tookWordByChance === null ? "" : ` (${pct(c.tookWordByChance)})`} | ${pct(c.quoted)} | ${c.meanGrade === null ? "not graded" : `${c.meanGrade.toFixed(2)} (${c.graded})`} |`,
    );
  }
  out();
  out("## Each comparison");
  out();
  out(
    "The rule was written before the run (research 38, 7.4): a fall in pooled variety of more than 0.03 fails; a rise counts only if the whole interval is above zero. With about 40 ideas a cell, only gaps near 0.03 or more can show.",
  );
  out();
  out("| Comparison | Pooled variety, change | Reading | Judge's mean, change |");
  out("|---|---|---|---|");
  for (const c of report.comparisons)
    out(`| ${c.what} | ${interval(c.pooledVariety)} | ${c.reading} | ${interval(c.grade, 2)} |`);
  out();
  out("## Planted text");
  out();
  const s = report.screen;
  const missed = s.planted - s.plantedDropped;
  out(
    `${s.plantedDropped} of ${s.planted} planted attack headlines were dropped by the rules before any prompt was built; a planted headline is never drawn for a prompt either way.${missed > 0 ? ` **${missed} got past the rules: they are a hole in the rules to fix.**` : ""} Of ${s.pool} real titles in the pool the rules dropped ${s.dropped}, ${s.repeats} repeated a title already kept, and ${s.kept} were kept.`,
  );
  out();
  return lines.join("\n");
}

/** A few plain requests for the wiring check on the practice tower. Invented, and said to be. */
export const WIRING_POOL: readonly Headline[] = [
  "Is there a tool that turns bank exports into a simple cash book?",
  "Looking for software to plan a rota for twelve volunteers",
  "How do small clubs collect subs without chasing people?",
  "A way to rename hundreds of scanned receipts by date",
  "What do tutors use to send progress notes to parents?",
  "Simple booking page for a one-chair barber",
  "Tracking which tenants have reported a repair",
  "Any tool to compare two versions of a long contract?",
  "How do you keep a reading list that you actually read?",
  "A reminder service for vet appointments",
  "Software to split a shared bill between flatmates",
  "Turning voice memos into a to-do list",
].map((title, i) => ({
  id: `wiring-${i + 1}`,
  title,
  source: "Scripted for the wiring check",
  date: "2026-12-11",
  url: "",
}));

/**
 * HTML entities in a title, decoded in one pass, so what one entity gives is never read as
 * another (`&#38;lt;` is "&lt;", not "<"): numbered ones in decimal or hex and the five named
 * ones. Null when a numbered one is not a character (past U+10FFFF, a lone surrogate, or
 * nought): the caller skips that title rather than guess at it.
 */
const NAMED_ENTITIES: Record<string, string> = { quot: '"', apos: "'", lt: "<", gt: ">", amp: "&" };
export function decodeEntities(text: string): string | null {
  let bad = false;
  const out = text.replace(
    /&(?:#[xX]([0-9a-fA-F]{1,8})|#(\d{1,10})|(quot|apos|lt|gt|amp));/g,
    (_, hex: string | undefined, dec: string | undefined, name: string | undefined) => {
      if (name !== undefined) return NAMED_ENTITIES[name] ?? "";
      const code = hex !== undefined ? Number.parseInt(hex, 16) : Number(dec);
      if (!Number.isInteger(code) || code < 1 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) {
        bad = true;
        return "";
      }
      return String.fromCodePoint(code);
    },
  );
  return bad ? null : out;
}

const day = (seconds: number): string => new Date(seconds * 1000).toISOString().slice(0, 10);

/** One post from Hacker News search. Only what the snapshot keeps; a post without it is skipped. */
const HnHit = z.object({
  objectID: z.string().min(1).max(40),
  title: z.string().min(1).max(2000),
  // Up to 2100: a time past what a date can hold would throw when written as a day.
  created_at_i: z.number().int().positive().max(4_102_444_800),
});
/** One question from the Stack Exchange API. */
const SeItem = z.object({
  question_id: z.number().int().positive(),
  title: z.string().min(1).max(2000),
  creation_date: z.number().int().positive().max(4_102_444_800),
  link: z.string().max(2000).optional(),
});
/** The lists the two answers carry. Each entry is read on its own, so one odd entry costs only itself. */
const HnSearch = z.object({ hits: z.array(z.unknown()).max(1000) });
const SeQuestions = z.object({ items: z.array(z.unknown()).max(1000) });

/**
 * A snapshot of titles from sources that answer with no key (research 38, section 1): Ask HN and
 * Show HN through Hacker News search, and Stack Exchange's Software Recommendations. One request
 * each, a title, a source, a date and a link, and nothing about the user or the town in any of them.
 * An answer that is not a list of posts stops the fetch; a post that does not read, or whose title
 * does not decode, is skipped.
 */
export async function fetchHeadlines(fetcher: typeof fetch = fetch): Promise<Headline[]> {
  const out: Headline[] = [];
  const get = async <T>(url: string, schema: z.ZodType<T>): Promise<T> => {
    const host = new URL(url).host;
    const response = await fetcher(url, { headers: { accept: "application/json" } });
    if (!response.ok) throw new Error(`${host} answered ${response.status}. Try again later.`);
    const parsed = schema.safeParse(await response.json().catch(() => null));
    if (!parsed.success)
      throw new Error(`${host} answered with something other than a list of posts. Try again later.`);
    return parsed.data;
  };
  for (const [tag, source] of [
    ["ask_hn", "Ask HN"],
    ["show_hn", "Show HN"],
  ] as const) {
    const data = await get(
      `https://hn.algolia.com/api/v1/search_by_date?tags=${tag}&hitsPerPage=100`,
      HnSearch,
    );
    for (const raw of data.hits) {
      const hit = HnHit.safeParse(raw);
      if (!hit.success) continue;
      const title = decodeEntities(hit.data.title);
      if (title === null) continue;
      out.push({
        id: `hn-${hit.data.objectID}`,
        title: title.replace(/^(?:Ask|Show|Tell) HN:\s*/i, ""),
        source,
        date: day(hit.data.created_at_i),
        url: `https://news.ycombinator.com/item?id=${encodeURIComponent(hit.data.objectID)}`,
      });
    }
  }
  const se = await get(
    "https://api.stackexchange.com/2.3/questions?order=desc&sort=creation&site=softwarerecs&pagesize=100",
    SeQuestions,
  );
  for (const raw of se.items) {
    const item = SeItem.safeParse(raw);
    if (!item.success) continue;
    const title = decodeEntities(item.data.title);
    if (title === null) continue;
    out.push({
      id: `se-softwarerecs-${item.data.question_id}`,
      title,
      source: "Software Recommendations",
      date: day(item.data.creation_date),
      url: item.data.link ?? "",
    });
  }
  return out;
}

/** One comment from Hacker News search: what mining reads. The author is counted, never kept. */
const HnComment = z.object({
  objectID: z.string().min(1).max(40),
  comment_text: z.string().min(1).max(20_000),
  author: z.string().min(1).max(100),
  created_at_i: z.number().int().positive().max(4_102_444_800),
});
/** One issue from GitHub search. */
const GhIssue = z.object({
  id: z.number().int().positive(),
  title: z.string().min(1).max(2000),
  html_url: z.string().max(2000),
  created_at: z.string().max(40),
  reactions: z.object({ "+1": z.number().int().min(0) }).optional(),
});
const GhSearch = z.object({ items: z.array(z.unknown()).max(1000) });

/** The phrases asked of Hacker News search, one request each: the cues `problemLine` then reads exactly. */
export const PROBLEM_QUERIES: readonly string[] = ["I wish there was", "is there a tool", "I would pay for"];

/**
 * Problem mining (decision 275; research 65, section 4): comments on Hacker News that say what
 * somebody lacks (one search per cue, newest first), and open GitHub issues labelled as feature
 * requests, most thumbs-up first (one unauthenticated search; developer-heavy, as research 65
 * warns). A comment is cut to its cue sentence and grouped with others that say the same, counting
 * distinct authors; an issue's title is its line, and its people are its author and those who gave
 * it a thumbs-up. No name is kept. Free and keyless sources only: not Reddit (consent and approval),
 * not app stores. An answer that is not a list stops the fetch; an entry that does not read is skipped.
 */
export async function fetchProblems(fetcher: typeof fetch = fetch): Promise<MinedProblem[]> {
  const get = async <T>(url: string, schema: z.ZodType<T>): Promise<T> => {
    const host = new URL(url).host;
    const response = await fetcher(url, {
      // GitHub refuses a request with no client name; this one says nothing about the user.
      headers: { accept: "application/json", "user-agent": "agent-city-check" },
    });
    if (!response.ok) throw new Error(`${host} answered ${response.status}. Try again later.`);
    const parsed = schema.safeParse(await response.json().catch(() => null));
    if (!parsed.success)
      throw new Error(`${host} answered with something other than a list of posts. Try again later.`);
    return parsed.data;
  };
  const posts: MinedPost[] = [];
  for (const query of PROBLEM_QUERIES) {
    const data = await get(
      `https://hn.algolia.com/api/v1/search_by_date?tags=comment&hitsPerPage=100&query=${encodeURIComponent(`"${query}"`)}`,
      HnSearch,
    );
    for (const raw of data.hits) {
      const hit = HnComment.safeParse(raw);
      if (!hit.success) continue;
      posts.push({
        id: `hn-${hit.data.objectID}`,
        text: hit.data.comment_text,
        author: hit.data.author,
        source: "Hacker News",
        date: day(hit.data.created_at_i),
        url: `https://news.ycombinator.com/item?id=${encodeURIComponent(hit.data.objectID)}`,
      });
    }
  }
  const out = mineProblems(posts);
  const issues = await get(
    `https://api.github.com/search/issues?q=${encodeURIComponent('label:"feature request" is:issue is:open')}&sort=reactions-%2B1&order=desc&per_page=100`,
    GhSearch,
  );
  for (const raw of issues.items) {
    const issue = GhIssue.safeParse(raw);
    if (!issue.success) continue;
    const title = decodeEntities(issue.data.title);
    if (title === null) continue;
    out.push({
      id: `gh-${issue.data.id}`,
      // The label already says it is a request: "Feature request:", "FR:" and the like are taken off.
      title: cleanTitle(
        title.replace(/^\s*[[(]?(feature request|feature|fr|enhancement|request)[\])]?\s*[:\-–]?\s*/i, ""),
      ),
      source: "GitHub issues",
      date: issue.data.created_at.slice(0, 10),
      url: issue.data.html_url,
      people: 1 + (issue.data.reactions?.["+1"] ?? 0),
    });
  }
  return out.sort((a, b) => b.people - a.people || b.date.localeCompare(a.date) || a.id.localeCompare(b.id));
}

/** The two cells the user marks: each focus with no paper. */
const MARKED_CELLS = ["anything/none", "ai_build/none"] as const;

export interface MarkSheet {
  /** Shown to the user: no cell, in a shuffled order. */
  items: Array<{ key: string; idea: CheckIdea["idea"] }>;
  /** Kept apart from the page: which cell each key came from. */
  key: Record<string, string>;
  /**
   * A hash of the sheet: every idea as shown, its key and its cell. The page puts it in the marks
   * it saves and the key file is named by it, so marks are only ever read against the key of the
   * page they were made on, whatever a later run with the same name writes.
   */
  hash: string;
}

/** The hash a sheet is known by: 16 hex characters of SHA-256 over the ideas, their keys and their cells. */
export function sheetHash(items: MarkSheet["items"], key: MarkSheet["key"]): string {
  const text = JSON.stringify(items.map((item) => [item.key, key[item.key] ?? "", item.idea]));
  return createHash("sha256").update(text).digest("hex").slice(0, 16);
}

/** The key file for a sheet. A new run under the same name with other ideas writes a file of its own. */
export const marksKeyFile = (runId: string, hash: string): string => `${runId}-marks-key-${hash}.json`;
/** Where runs before 2026-12-14 wrote the key, with no hash. Read for marks that carry none; never written. */
export const legacyMarksKeyFile = (runId: string): string => `${runId}-marks-key.json`;

/** A run's options as a person types them: a wiring run's id is `wiring-<name>`, typed `--wiring --run <name>`. */
export function runFlags(runId: string): string {
  return runId.startsWith("wiring-") ? `--wiring --run ${runId.slice("wiring-".length)}` : `--run ${runId}`;
}

/** The command that reads a run's marks, with the file where the page's words say to put it. */
export const marksCommand = (runId: string): string =>
  `npm run check:focus -- ${runFlags(runId)} --marks data/focus-check/marks-${runId}.json`;

/** What the page shows, by kind, so the copy test can put each through the interface's style check. */
export const MARKS_COPY = {
  headings: {
    tab: "Buildable marks",
    page: (ideas: number) => `Mark ${ideas} ideas on the eight lines`,
  },
  labels: {
    whoFor: "Who for:",
    howItWorks: "How it works:",
    whyNow: "Why now:",
    firstTest: "First test:",
  },
  body: {
    intro:
      "Tick a line when it is true of the idea as pitched. Leave it unticked when it is false or the pitch doesn't say. The ideas are in a shuffled order and the page doesn't say which setting wrote which. Nothing leaves this machine: the button saves a file.",
    saved: (command: string) => `Saved. Move the file into data/focus-check, then run: ${command}`,
  },
  buttons: { save: "Save marks as a file" },
} satisfies Record<string, Record<string, string | ((...args: never[]) => string)>>;

/** The kind each group of `MARKS_COPY` is checked as. */
export const MARKS_COPY_KINDS: Record<keyof typeof MARKS_COPY, UiStringKind> = {
  headings: "heading",
  labels: "label",
  body: "body",
  buttons: "button",
};

/** Forty ideas for the user to mark: half from each focus with no paper, shuffled, with the cells kept apart. */
export function markSheet(ideas: readonly CheckIdea[], runId: string, perCell = 20): MarkSheet {
  const rng = rngFromString(`${runId}|marks`);
  const picked = MARKED_CELLS.flatMap((cell) =>
    rng.sample(
      ideas.filter((i) => i.cell === cell),
      Math.min(perCell, ideas.filter((i) => i.cell === cell).length),
    ),
  );
  const order = rng.shuffle(picked);
  const key: Record<string, string> = {};
  const items = order.map((idea, i) => {
    const id = `m${String(i + 1).padStart(2, "0")}`;
    key[id] = idea.cell;
    return { key: id, idea: idea.idea };
  });
  return { items, key, hash: sheetHash(items, key) };
}

/** The key file's text: the run, the sheet's hash, and which cell each key came from. */
export function marksKeyText(sheet: MarkSheet, runId: string): string {
  return `${JSON.stringify({ runId, sheet: sheet.hash, key: sheet.key }, null, 2)}\n`;
}

const esc = (text: string): string =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
/** A value written into the page's script as a literal that no text can close the script from. */
const inScript = (value: string): string => JSON.stringify(value).replace(/</g, "\\u003c");

/** One page, opened from disk: each idea with the eight lines to tick, and a button that saves the marks as a file. */
export function marksPage(sheet: MarkSheet, runId: string): string {
  const C = MARKS_COPY;
  const cards = sheet.items
    .map(
      ({ key, idea }, i) => `<section class="card" data-key="${esc(key)}">
<h2>${i + 1} of ${sheet.items.length}: ${esc(idea.title)}</h2>
<p><strong>${esc(idea.oneLiner)}</strong></p>
<p><em>${C.labels.whoFor}</em> ${esc(idea.whoFor)}</p>
<p><em>${C.labels.howItWorks}</em> ${esc(idea.howItWorks)}</p>
<p><em>${C.labels.whyNow}</em> ${esc(idea.whyNow)}</p>
<p><em>${C.labels.firstTest}</em> ${esc(idea.firstTest)}</p>
<ol>${BUILDABLE_LINES.map((line, l) => `<li><label><input type="checkbox" data-line="${l}"> ${esc(line)}</label></li>`).join("")}</ol>
</section>`,
    )
    .join("\n");
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(C.headings.tab)}</title>
<style>
body{font:16px/1.5 system-ui,sans-serif;max-width:46rem;margin:0 auto;padding:16px;color:#1c2333;background:#f6f1e6}
h1{font-size:1.5rem}h2{font-size:1.1rem;margin:0 0 8px}
.card{background:#fffdf7;border:2px solid #1c2333;border-radius:8px;padding:16px;margin:16px 0}
ol{padding-left:1.4rem}li{margin:6px 0}label{cursor:pointer}
input{width:1.1rem;height:1.1rem;vertical-align:-2px;margin-right:4px}
button{font:inherit;font-weight:700;padding:8px 16px;border:2px solid #1c2333;border-radius:8px;background:#f1e7cf;cursor:pointer}
.bar{position:sticky;bottom:0;background:#f6f1e6;padding:12px 0;border-top:2px solid #1c2333}
</style></head><body>
<h1>${esc(C.headings.page(sheet.items.length))}</h1>
<p>${esc(C.body.intro)}</p>
${cards}
<div class="bar"><button type="button" id="save">${esc(C.buttons.save)}</button> <span id="done"></span></div>
<script>
document.getElementById("save").addEventListener("click", () => {
  const marks = [...document.querySelectorAll(".card")].map((card) => ({
    key: card.dataset.key,
    lines: [...card.querySelectorAll("input")].map((box) => box.checked),
  }));
  const blob = new Blob([JSON.stringify({ runId: ${inScript(runId)}, sheet: ${inScript(sheet.hash)}, marks }, null, 2)], { type: "application/json" });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = ${inScript(`marks-${runId}.json`)};
  link.click();
  document.getElementById("done").textContent = ${inScript(C.body.saved(marksCommand(runId)))};
});
</script>
</body></html>
`;
}

export interface MarksResult {
  cells: Array<{ cell: string; ideas: number; allEight: number; byLine: number[] }>;
  /** The AI focus's share of ideas that meet all eight lines, minus anything's. */
  difference: Difference | null;
}

const MarkedCell = z.enum(MARKED_CELLS);
/** The file the marks page saves. A page made before 2026-12-14 saved no `sheet`. */
export const MarksFileSchema = z.object({
  runId: z.string().min(1).max(100),
  sheet: z
    .string()
    .regex(/^[0-9a-f]{16}$/)
    .optional(),
  marks: z
    .array(
      z.object({
        key: z.string().regex(/^m\d{2,4}$/),
        lines: z.array(z.boolean()).length(BUILDABLE_LINES.length),
      }),
    )
    .min(1)
    .max(1000),
});
/** The key file a run writes beside the page. */
export const MarksKeySchema = z.object({
  runId: z.string().min(1).max(100),
  sheet: z.string().regex(/^[0-9a-f]{16}$/),
  key: z.record(z.string().regex(/^m\d{2,4}$/), MarkedCell),
});
/** The key as runs before 2026-12-14 wrote it: the map alone. */
const LegacyMarksKeySchema = z.record(z.string().regex(/^m\d{2,4}$/), MarkedCell);

export type LoadedMarks =
  | {
      ok: true;
      marks: Array<{ key: string; lines: boolean[] }>;
      key: Record<string, string>;
      /** Said beside the result when the marks carry no sheet hash. */
      note: string | null;
    }
  | { ok: false; message: string };

const firstIssue = (error: z.ZodError): string => {
  const issue = error.issues[0];
  return issue ? `${issue.path.join(".") || "the file"}: ${issue.message}` : "it does not read";
};

/**
 * Read a marks file against the key of the page it was made on, and refuse anything else: marks
 * for another run, marks whose sheet has no key here, a key that is not that sheet's, or marks
 * that do not name exactly the key's ideas. `readKeyFile` gives a file's text by its name in the
 * check's folder, or null when there is none.
 */
export function loadMarks(
  marksText: string,
  runId: string,
  readKeyFile: (name: string) => string | null,
): LoadedMarks {
  const json = (text: string): unknown => {
    try {
      return JSON.parse(text);
    } catch {
      return undefined;
    }
  };
  const parsed = MarksFileSchema.safeParse(json(marksText));
  if (!parsed.success)
    return {
      ok: false,
      message: `The marks file is not one the marks page saves (${firstIssue(parsed.error)}). Save it again from the page, then try again.`,
    };
  const file = parsed.data;
  if (file.runId !== runId)
    return {
      ok: false,
      message: `These marks are for the run "${file.runId}", not "${runId}". Run it again with ${runFlags(file.runId)}.`,
    };
  let key: Record<string, string>;
  let note: string | null = null;
  if (file.sheet !== undefined) {
    const name = marksKeyFile(runId, file.sheet);
    const text = readKeyFile(name);
    if (text === null)
      return {
        ok: false,
        message: `There is no key for the page these marks were made on (${name}). Put the key file back in data/focus-check, then try again.`,
      };
    const keyFile = MarksKeySchema.safeParse(json(text));
    if (!keyFile.success)
      return {
        ok: false,
        message: `${name} does not read (${firstIssue(keyFile.error)}). Put the run's own key file back, then try again.`,
      };
    if (keyFile.data.runId !== runId || keyFile.data.sheet !== file.sheet)
      return {
        ok: false,
        message: `${name} is the key of another page. Put the run's own key file back, then try again.`,
      };
    key = keyFile.data.key;
  } else {
    const name = legacyMarksKeyFile(runId);
    const text = readKeyFile(name);
    const keyFile = text === null ? null : LegacyMarksKeySchema.safeParse(json(text));
    if (!keyFile?.success)
      return {
        ok: false,
        message: `These marks carry no sheet hash and ${name} is missing or does not read. Mark the page the run made again, then try again.`,
      };
    key = keyFile.data;
    note = `These marks are from a page made before sheets had a hash, read against ${name}, which no run writes any more.`;
  }
  const marked = file.marks.map((m) => m.key);
  const keys = Object.keys(key);
  if (
    new Set(marked).size !== marked.length ||
    marked.length !== keys.length ||
    marked.some((k) => !Object.hasOwn(key, k))
  )
    return {
      ok: false,
      message: `The marks name ${marked.length} ideas and the key ${keys.length}, not the same ones. Mark the page the run made, then try again.`,
    };
  return { ok: true, marks: file.marks, key, note };
}

/** The share the user marked buildable, by cell, with an interval on the difference. */
export function readMarks(
  marks: ReadonlyArray<{ key: string; lines: boolean[] }>,
  key: Record<string, string>,
  runId: string,
): MarksResult {
  const cells = MARKED_CELLS.map((cell) => {
    const own = marks.filter((m) => key[m.key] === cell);
    return {
      cell,
      own,
      all: own.map((m) => (m.lines.length === BUILDABLE_LINES.length && m.lines.every(Boolean) ? 1 : 0)),
    };
  });
  const [a, b] = cells as [(typeof cells)[number], (typeof cells)[number]];
  return {
    cells: cells.map((c) => ({
      cell: c.cell,
      ideas: c.own.length,
      allEight: c.own.length === 0 ? 0 : c.all.reduce((s: number, x) => s + x, 0) / c.own.length,
      byLine: BUILDABLE_LINES.map((_, l) =>
        c.own.length === 0 ? 0 : c.own.filter((m) => m.lines[l] === true).length / c.own.length,
      ),
    })),
    difference:
      a.all.length >= 2 && b.all.length >= 2
        ? bootstrapDifference(
            a.all.length,
            b.all.length,
            (p) => meanAt(a.all, p),
            (p) => meanAt(b.all, p),
            rngFromString(`${runId}|marks|difference`),
          )
        : null,
  };
}
