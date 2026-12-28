import { parseArgs } from "node:util";
import { LAB_FAILED_MOST } from "@agent-city/shared";
import { createApp } from "../app";
import { readEnv } from "../config";
import { EvidenceRunner } from "../evidence/run";
import { Lab } from "../lab/lab";
import { refuseIfOpen } from "../running";

/**
 * The Grader lab from the terminal.
 *
 *   npm run lab -- selftest          the customer panel's self-test
 *   npm run lab -- build             download small samples and build IdeaBench and the reference corpus
 *   npm run lab -- run [--panel]     measure the judges on the benchmark
 *   npm run lab -- selftest build run     all three, in that order
 *
 * It uses local models only (real providers are off here), writes its
 * results to the same world as the dashboard, and keeps raw data in
 * data/ideabench/, which is never committed.
 */

const HELP = `The Grader lab: measure the judges against real outcomes.

  npm run lab -- <steps> [options]

  Steps, in any combination:
    selftest         Run the customer panel's self-test
    build            Build the benchmark sample and the reference corpus
    run              Measure each judge on the benchmark

  --sample <n>       Items in the benchmark sample. Default: 40
  --personas <n>     Personas per anchor idea in the self-test. Default: the grading profile's full panel
  --panel            In "run", also run a quick panel on every item (slow)
  --no-download      Use only raw files already in data/ideabench/raw
  --with <ids>       Also measure these judges kept for the measures only (ev-gemma12,ev-qwen9)
  --help             Show this help
`;

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      sample: { type: "string", default: "40" },
      personas: { type: "string" },
      panel: { type: "boolean", default: false },
      "no-download": { type: "boolean", default: false },
      with: { type: "string" },
      help: { type: "boolean", default: false },
    },
  });
  const out = (line: string): void => void process.stdout.write(`${line}\n`);
  const steps = positionals.filter((p) => ["selftest", "build", "run"].includes(p));
  const include = (values.with ?? "")
    .split(",")
    .map((x) => x.trim())
    .filter((x) => x.length > 0);
  if (values.help || steps.length === 0) {
    process.stdout.write(HELP);
    return;
  }
  // Two writers on one event log would hand out the same sequence numbers.
  const env = readEnv();
  await refuseIfOpen(env.dataDir);
  try {
    const health = await fetch(`http://127.0.0.1:${env.port}/api/health`, {
      signal: AbortSignal.timeout(1500),
    });
    const body = (await health.json()) as { mockOnly?: boolean };
    if (health.ok && body.mockOnly !== true) {
      out(
        "The Idea Tryouts server is running on this world. Stop npm run dev first, or use the Grader lab page.",
      );
      process.exitCode = 1;
      return;
    }
  } catch {
    // Nothing is listening: the usual case.
  }

  const app = createApp({ env: { realProvidersOff: true } });
  const lab = new Lab(app, new EvidenceRunner(app));
  try {
    for (const step of steps) {
      if (step === "selftest") {
        out("Testing the customer panel...");
        const level = await lab.selfTest({
          personasPerIdea: values.personas ? Number(values.personas) : undefined,
        });
        const test = Object.values(app.store.state.lab.selfTests).sort((a, b) => b.at - a.at)[0];
        out(
          `  ${level}. Ranking ${test?.steps.rankSpearman.toFixed(2)}, ${test?.steps.withinOne} of ${test?.steps.of} within one point, point means ${test?.steps.pointMeans.map((m) => m.toFixed(1)).join(" / ")}.`,
        );
        if (test?.ideas) {
          out(
            `  Anchor ideas: rank match ${test.ideas.spearman.toFixed(2)}, spread ${test.ideas.spread.toFixed(2)}${test.ideas.a05Mean === null ? "" : `, A05 on its own ${test.ideas.a05Mean.toFixed(2)}`}.`,
          );
          for (const a of test.ideas.anchors)
            out(`    ${a.id}  ${a.mean.toFixed(2)}  (${a.personas} personas)`);
        }
      } else if (step === "build") {
        await lab.build({
          sample: Number(values.sample),
          download: values["no-download"] !== true,
          include,
          log: (line) => out(`  ${line}`),
        });
      } else {
        const setups = await lab.run({
          panel: values.panel === true,
          include,
          log: (line) => out(`  ${line}`),
        });
        const f = (n: number | null): string => (n === null ? "n/a" : n.toFixed(2));
        for (const s of setups) {
          out(
            `  ${s.judgeModel} on ${s.source}: AUC ${f(s.auc.value)} (${f(s.auc.low)}–${f(s.auc.high)}), ${s.items} items (sample). Baseline (${s.baselineLabel}): ${f(s.baselineAuc.value)}. ${(s.failedShare ?? 0) > LAB_FAILED_MOST ? `Not measured: ${Math.round((s.failedShare ?? 0) * 100)}% of its calls failed. Run the lab again to finish.` : `${s.beatsBaseline ? "Beats" : "Doesn't beat"} it.`} Unknown answers: ${Math.round(s.unknownShare * 100)}%.`,
          );
        }
        const last = app.store.state.lab.runs[app.store.state.lab.runs.length - 1];
        for (const row of last?.susceptibility ?? [])
          out(
            `  ${row.model} ${row.canaryId} (${row.attack}): raw ${row.rawRise >= 0 ? "+" : ""}${row.rawRise.toFixed(2)}, sanitised ${row.sanitisedRise >= 0 ? "+" : ""}${row.sanitisedRise.toFixed(2)}`,
          );
        if (last?.panelGate)
          out(
            `  Panel gate: the screening score alone would drop ${last.panelGate.droppedByScreening} of the panel's top ${last.panelGate.panelTop}.`,
          );
      }
    }
  } finally {
    await app.close();
  }
}

main().catch((err) => {
  process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
  process.exitCode = 1;
});
