import { createReadStream, existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline";
import { parseArgs } from "node:util";
import { createGunzip } from "node:zlib";
import {
  checkRubricEcho,
  DIMENSIONS,
  type Dimension,
  IdeaFields,
  rngFromString,
  sanitiseIdea,
  stripEcho,
} from "@agent-city/shared";
import { createApp } from "../app";
import { type AbJudge, pairedInterval } from "../check/ideas-ab";
import { blurbIdea, type KickstarterProject, matchPairs, parseProject } from "../check/kickstarter-pairs";
import { runRubricAb, type StoredPair } from "../check/rubric-ab";
import { loadDotEnv, readEnv } from "../config";
import {
  EVIDENCE_PROMPT_VERSIONS,
  headToHeadPrompt,
  leakagePrompt,
  normalisePrompt,
} from "../evidence/prompts";
import { CloudProvider } from "../providers/cloud";
import { HeadToHeadOutput, LeakageOutput } from "../tasks";

/**
 * The Kickstarter matched-pair check of the head-to-head (research 66, section 2; decision 313).
 *
 *   npm run eval:kickstarter -- --run ks-1 --since 2025-07 --no-held-out    the local judge
 *   npm run eval:kickstarter -- --run ks-1 --since 2025-07 --rewrite        also on the lab's rewrite
 *
 * Pairs come from the lab's raw webrobots file (data/ideabench/raw/kickstarter.json.gz). Each judge
 * first says whether it knows either project; a pair it knows is left out for that judge. Then it
 * picks between the two in both orders, on the blurb with the name taken out (and, with --rewrite,
 * on the lab's neutral rewrite by the local writer: a large gap between the two means the judge
 * rewards the copywriting, not the idea). The same run name carries on from the cache.
 */

const HELP = `The Kickstarter matched-pair check: does a judge pick the project that got funded?

  npm run eval:kickstarter -- [options]

  --run <name>      A name for the run. The same name carries on. Default: first
  --since <YYYY-MM> Projects launched from this month on: after the judges' training. Default: 2026-06
  --pairs <n>       At most n pairs. Default: all
  --rewrite         Also judge the lab's neutral rewrite of each blurb (the local writer, one call each)
  --grade           Grade both projects of each pair with the office vote's rubric (rubric-v2, one
                    line a call, as a round's jury does), on the rewrite: does the funded one grade higher?
  --grade-judges <ids>  Who grades. Default: h2h-gemma
  --no-local        Leave out the local judge
  --no-held-out     Leave out the cloud back-room judges
  --judges <ids>    Only these judges, comma-separated, such as held-cloudflare
  --help            Show this help
`;

const pct = (x: number): string => `${Math.round(x * 100)}%`;

async function readProjects(file: string): Promise<KickstarterProject[]> {
  const out = new Map<string, KickstarterProject>();
  const lines = createInterface({ input: createReadStream(file).pipe(createGunzip()), crlfDelay: Infinity });
  for await (const line of lines) {
    const p = parseProject(line);
    if (p) out.set(p.id, p);
  }
  return [...out.values()];
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      run: { type: "string", default: "first" },
      since: { type: "string", default: "2026-06" },
      pairs: { type: "string" },
      rewrite: { type: "boolean", default: false },
      grade: { type: "boolean", default: false },
      "grade-judges": { type: "string", default: "h2h-gemma" },
      "no-local": { type: "boolean", default: false },
      "no-held-out": { type: "boolean", default: false },
      judges: { type: "string" },
      help: { type: "boolean", default: false },
    },
  });
  const out = (line = ""): void => {
    process.stdout.write(`${line}\n`);
  };
  if (values.help) {
    process.stdout.write(HELP);
    return;
  }
  const m = /^(\d{4})-(\d{2})$/.exec(values.since as string);
  if (!m) {
    out("--since takes a month such as 2025-07.");
    process.exitCode = 1;
    return;
  }
  const since = Date.UTC(Number(m[1]), Number(m[2]) - 1, 1);
  loadDotEnv();
  const dataDir = readEnv().dataDir;
  const raw = path.join(dataDir, "ideabench", "raw", "kickstarter.json.gz");
  if (!existsSync(raw)) {
    out(`No Kickstarter file at ${raw}. Run npm run lab -- build first: it downloads it.`);
    process.exitCode = 1;
    return;
  }
  const reports = path.join(dataDir, "reports");
  const dir = path.join(dataDir, "kickstarter-pairs");
  mkdirSync(reports, { recursive: true });
  mkdirSync(dir, { recursive: true });
  const runId = values.run as string;

  const all = matchPairs(await readProjects(raw), since);
  const limit = values.pairs === undefined ? all.length : Number(values.pairs);
  const pairs = all.slice(0, limit);
  out(`${all.length} matched pairs launched since ${values.since}; judging ${pairs.length}.`);

  const app = createApp({
    newTown: {},
    dbFile: path.join(dir, `${runId}.sqlite`),
    env: { worldSeed: `kickstarter-${runId}` },
    cloudKeys: values["no-held-out"] ? {} : process.env,
  });
  try {
    await app.game.settle();
    const judges: AbJudge[] = [];
    if (!values["no-held-out"])
      for (const j of app.config.heldoutJudges.filter((x) => x.league === "real")) {
        const provider = app.providers.get(j.providerId);
        if (provider instanceof CloudProvider && provider.configured) judges.push({ ...j, kind: "held-out" });
      }
    if (!values["no-local"]) {
      // The 2B Gemma by default; a bigger local judge (the desktop's 12B or 9B, eval-only) when named.
      const named = values.judges ? (values.judges as string).split(",").map((x) => x.trim()) : [];
      for (const j of app.config.headToHeadJudges.filter(
        (x) => x.providerId === "ollama" && x.league === "real",
      ))
        if (j.id === "h2h-gemma" || named.includes(j.id)) judges.push({ ...j, kind: "local" });
    }
    if (values.judges) {
      const only = (values.judges as string).split(",").map((x) => x.trim());
      for (let i = judges.length - 1; i >= 0; i--)
        if (!only.includes((judges[i] as AbJudge).id)) judges.splice(i, 1);
    }
    out(`Judges: ${judges.map((j) => j.id).join(", ") || "none"}.`);
    const writer = app.config.towers.find((t) => t.id === "ollama");

    // The lab's neutral rewrite, once per project, by the local writer.
    const rewrites = new Map<string, IdeaFields>();
    if ((values.rewrite || values.grade) && writer) {
      let done = 0;
      for (const p of pairs.flatMap((x) => [x.funded, x.unfunded])) {
        const rawIdea = { title: p.name, text: p.blurb, category: p.category.split("/")[0] ?? "" };
        const prompt = normalisePrompt(rawIdea);
        const result = await app.calls.callModel({
          towerId: writer.id,
          actorId: null,
          providerId: writer.providerId,
          model: writer.model ?? "qwen3.5:4b",
          purpose: "normalise",
          step: null,
          roundId: null,
          template: EVIDENCE_PROMPT_VERSIONS.normalise,
          system: prompt.system,
          prompt: prompt.prompt,
          schema: IdeaFields,
          input: { kind: "normalise", raw: rawIdea },
          cacheKey: ["kickstarter", p.id],
          temperature: 0,
        });
        if (result.ok)
          rewrites.set(p.id, sanitiseIdea(stripEcho(result.data, checkRubricEcho(result.data))).neutral);
        if (++done % 50 === 0) out(`  ${done} rewritten.`);
      }
    }

    const results: Array<{
      judgeId: string;
      family: string;
      form: "blurb" | "rewrite";
      known: number;
      unasked: number;
      failed: number;
      fundedShare: ReturnType<typeof pairedInterval>;
      consistent: number | null;
      perPair: Array<{ funded: string; unfunded: string; share: number | null }>;
    }> = [];
    for (const judge of judges) {
      const call = <T>(spec: {
        purpose: "leakage_probe" | "head_to_head";
        template: string;
        system: string;
        prompt: string;
        schema: import("zod").ZodType<T>;
        input: unknown;
        key: string[];
      }) =>
        app.calls.callModel({
          towerId: judge.towerId,
          actorId: null,
          providerId: judge.providerId,
          model: judge.model,
          purpose: spec.purpose,
          step: null,
          roundId: null,
          template: spec.template,
          system: spec.system,
          prompt: spec.prompt,
          schema: spec.schema,
          input: spec.input as never,
          cacheKey: ["kickstarter", judge.id, ...spec.key],
          temperature: 0,
        });
      // 1. Does the judge know either project? Those pairs are left out for it.
      // "yes", "no", or null when the probe got no answer: then the pair is left out unasked, since
      // a refused probe (a day's cap) must not let a project the judge knows through (decision 320).
      const knows = async (p: KickstarterProject): Promise<boolean | null> => {
        // No title, as the lab asks it: given the name, a judge just says it back (seen on the first run).
        const prompt = leakagePrompt("", p.blurb);
        const r = await call({
          purpose: "leakage_probe",
          template: EVIDENCE_PROMPT_VERSIONS.leakage_probe,
          system: prompt.system,
          prompt: prompt.prompt,
          schema: LeakageOutput,
          input: { kind: "leakage_probe", judgeId: judge.id, title: "", text: p.blurb },
          key: ["leak-untitled", p.id],
        });
        if (!r.ok) return null;
        const words = (s: string): string[] => s.toLowerCase().match(/[a-z0-9]{4,}/g) ?? [];
        const title = new Set(words(p.name));
        const named = words(r.data.name).filter((w) => title.has(w)).length;
        return r.data.knows || (title.size > 0 && named >= Math.max(1, Math.ceil(title.size / 2)));
      };
      const cutoff = app.config.models[judge.model]?.trainingCutoff;
      const trainedBefore = cutoff !== undefined && Date.parse(cutoff) < since;
      if (trainedBefore)
        out(`  ${judge.id}: trained to ${cutoff}, before every launch here, so not asked what it knows.`);
      let known = 0;
      let unasked = 0;
      const kept: typeof pairs = [];
      for (const pair of pairs) {
        // A model whose stated training ends before the first launch can't know these projects:
        // no probe (Llama 4 Scout, August 2024). Without a stated cutoff, it is asked.
        if (trainedBefore) kept.push(pair);
        else {
          const a = await knows(pair.funded);
          const b = a === true ? true : await knows(pair.unfunded);
          if (a === true || b === true) known++;
          else if (a === null || b === null) unasked++;
          else kept.push(pair);
        }
      }
      // 2. Both orders, on each form.
      const forms: Array<"blurb" | "rewrite"> = values.rewrite ? ["blurb", "rewrite"] : ["blurb"];
      for (const form of forms) {
        const ideaOf = (p: KickstarterProject): IdeaFields | undefined =>
          form === "blurb" ? blurbIdea(p) : rewrites.get(p.id);
        const perPair: Array<{ funded: string; unfunded: string; share: number | null }> = [];
        let failed = 0;
        let consistent = 0;
        let answered = 0;
        for (const pair of kept) {
          const f = ideaOf(pair.funded);
          const u = ideaOf(pair.unfunded);
          if (!f || !u) {
            failed++;
            continue;
          }
          const pick = async (a: IdeaFields, b: IdeaFields, tag: string) => {
            const prompt = headToHeadPrompt(a, b);
            const r = await call({
              purpose: "head_to_head",
              template: EVIDENCE_PROMPT_VERSIONS.head_to_head,
              system: prompt.system,
              prompt: prompt.prompt,
              schema: HeadToHeadOutput,
              input: { kind: "head_to_head", judgeId: judge.id, a, b },
              key: [form, pair.funded.id, pair.unfunded.id, tag],
            });
            return r.ok ? r.data.choice : null;
          };
          const first = await pick(f, u, "funded-first");
          const second = await pick(u, f, "funded-second");
          if (first === null || second === null) {
            failed++;
            perPair.push({ funded: pair.funded.id, unfunded: pair.unfunded.id, share: null });
            continue;
          }
          const wins = (first === "A" ? 1 : 0) + (second === "B" ? 1 : 0);
          answered++;
          if (wins !== 1) consistent++;
          perPair.push({ funded: pair.funded.id, unfunded: pair.unfunded.id, share: wins / 2 });
          if (perPair.length % 25 === 0) out(`  ${judge.id}, ${form}: ${perPair.length} pairs.`);
        }
        const shares = perPair.map((x) => x.share).filter((x): x is number => x !== null);
        results.push({
          judgeId: judge.id,
          family: judge.family,
          form,
          known,
          unasked,
          failed,
          fundedShare: pairedInterval(shares, rngFromString(`${runId}|${judge.id}|${form}`)),
          consistent: answered > 0 ? consistent / answered : null,
          perPair,
        });
      }
    }

    // The office vote's rubric on the same pairs (decision 349): outcome validity for the grades.
    const gradeRows: string[] = [];
    if (values.grade) {
      const want = (values["grade-judges"] as string).split(",").map((x) => x.trim());
      const pool = [...app.config.headToHeadJudges, ...app.config.heldoutJudges];
      const graders: AbJudge[] = [];
      for (const id of want) {
        const j = pool.find((x) => x.id === id);
        if (!j) continue;
        const provider = app.providers.get(j.providerId);
        if (provider instanceof CloudProvider && !provider.configured) continue;
        graders.push({ ...j, kind: provider instanceof CloudProvider ? "held-out" : "local" });
      }
      // Each pair: the unfunded project as "before", the funded as "after", both as the lab rewrote them.
      const stored: StoredPair[] = [];
      pairs.forEach((pair, index) => {
        const before = rewrites.get(pair.unfunded.id);
        const after = rewrites.get(pair.funded.id);
        if (before && after)
          stored.push({
            source: runId,
            index,
            before,
            after,
            wholeWins: null,
            heldout: null,
            reference: null,
          });
      });
      out(
        `Grading ${stored.length} pairs with the rubric; graders: ${graders.map((g) => g.id).join(", ") || "none"}.`,
      );
      const grades = await runRubricAb(app, {
        runId: `kickstarter-grade-${runId}`,
        pairs: stored,
        judges: graders,
        ways: ["v2-line"],
        writerFamily: app.config.models[writer?.model ?? ""]?.family ?? "qwen",
        log: out,
      });
      const mean4 = (v: Record<Dimension, number>) =>
        DIMENSIONS.reduce((t, d) => t + v[d], 0) / DIMENSIONS.length;
      for (const g of graders) {
        const mine = grades.filter((x) => x.judgeId === g.id);
        const shares = mine.map((x) => {
          const d = mean4(x.after) - mean4(x.before);
          return Math.abs(d) < 1e-9 ? 0.5 : d > 0 ? 1 : 0;
        });
        const share = pairedInterval(shares, rngFromString(`${runId}|grade|${g.id}`));
        const diff = pairedInterval(
          mine.map((x) => mean4(x.after) - mean4(x.before)),
          rngFromString(`${runId}|gradediff|${g.id}`),
        );
        const byLine = DIMENSIONS.map((d) => {
          const i = pairedInterval(
            mine.map((x) => x.after[d] - x.before[d]),
            rngFromString(`${runId}|grade|${g.id}|${d}`),
          );
          return i
            ? `${d} ${i.mean >= 0 ? "+" : ""}${i.mean.toFixed(2)} (${i.low.toFixed(2)} to ${i.high.toFixed(2)})`
            : `${d} too few`;
        });
        gradeRows.push(
          `| ${g.id} (${g.family}) | ${mine.length} | ${share ? `${pct(share.mean)} (${pct(share.low)} to ${pct(share.high)})` : "too few"} | ${diff ? `${diff.mean >= 0 ? "+" : ""}${diff.mean.toFixed(2)} (${diff.low.toFixed(2)} to ${diff.high.toFixed(2)})` : "too few"} | ${byLine.join("; ")} |`,
        );
      }
    }

    const md = [
      `# Kickstarter matched pairs (run ${runId})`,
      "",
      `${all.length} matched pairs launched since ${values.since} (Technology, Design, Games, Food; same subcategory and country; goals within 25%; launched within 30 days; staff picks matched; creators seen once). ${pairs.length} judged. Intervals are 90%, by bootstrap over pairs.`,
      "",
      "| Judge | Form | Pairs judged | Known, left out | Probe unanswered, left out | Failed | Picked the funded one | Same pick both orders |",
      "|---|---|---|---|---|---|---|---|",
      ...results.map(
        (r) =>
          `| ${r.judgeId} (${r.family}) | ${r.form} | ${r.fundedShare?.n ?? 0} | ${r.known} | ${r.unasked} | ${r.failed} | ${r.fundedShare ? `${pct(r.fundedShare.mean)} (${pct(r.fundedShare.low)} to ${pct(r.fundedShare.high)})` : "too few"} | ${r.consistent === null ? "n/a" : pct(r.consistent)} |`,
      ),
      "",
      "Reading it: matching cancels goal, category, country, timing and the front-page pick, so 50% is chance; under 60% on 150 pairs is no evidence of skill (research 66). The blurb form shows only the blurb with the name taken out; the rewrite is the lab's neutral form. A judge much better on the blurb than on the rewrite is rewarding the writing.",
      "",
      ...(gradeRows.length > 0
        ? [
            "## The office vote's rubric on the same pairs",
            "",
            "Both projects of each pair graded with rubric-v2, one line a call with the calibration examples, as a round's jury grades (`v2-line`), on the lab's rewrite. The funded one graded higher: 50% is chance.",
            "",
            "| Grader | Pairs | Funded graded higher | Grade, funded minus unfunded | By line |",
            "|---|---|---|---|---|",
            ...gradeRows,
            "",
          ]
        : []),
    ].join("\n");
    writeFileSync(
      path.join(reports, `kickstarter-${runId}.json`),
      `${JSON.stringify({ since: values.since, pairs: all.length, results }, null, 2)}\n`,
    );
    writeFileSync(path.join(reports, `kickstarter-${runId}.md`), md);
    out("");
    out(md);
    out(`Report: ${path.join(reports, `kickstarter-${runId}.md`)}`);
  } finally {
    await app.close();
  }
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`);
  process.exitCode = 1;
});
