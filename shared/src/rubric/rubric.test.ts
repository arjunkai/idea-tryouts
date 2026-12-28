import { describe, expect, it } from "vitest";
import { DIMENSIONS, RUBRIC_PHRASINGS } from "../grades";
import type { IdeaFields } from "../idea";
import { ideaChecks, tarpitState } from "./checks";
import { HELDOUT_RUBRIC } from "./heldout";
import {
  OFFICE_VOTE_RUBRIC,
  OFFICE_VOTE_RUBRIC_V1,
  officeVoteRubricSentences,
  RUBRIC_VERSION,
} from "./office-vote";

const OLD: IdeaFields = {
  title: "Counter Loans",
  oneLiner: "The corner shop lends a drill for $2 a day and keeps your bus pass as a deposit.",
  whoFor: "Renters within a five-minute walk who own no tools.",
  howItWorks: "A paper ledger at the till, six tools on a shelf behind it, and a text if it's late.",
  whyNow: "The hardware store in town shut in March.",
  firstTest: "Lend one drill from one shop for a month and count the loans.",
  category: "home-property",
  claims: [],
};

const NEW: IdeaFields = {
  ...OLD,
  problem: "On Sunday a renter on Mill Lane needed a drill for one shelf and paid $45 for one.",
  todayFix: "They buy a cheap drill they rarely use, or borrow from a neighbour.",
  testAsks: "money",
  passIf: "8 of 40 renters pay for a loan in the month.",
  killIf: "Fewer than 3 of 40 pay.",
};

describe("rubric-v2 (decision 206)", () => {
  it("is a new version with every line and anchor in every phrasing", () => {
    expect(RUBRIC_VERSION).toBe("rubric-v2");
    for (const phrasing of RUBRIC_PHRASINGS) {
      for (const d of DIMENSIONS) {
        const line = OFFICE_VOTE_RUBRIC[phrasing][d];
        expect(line.question.length).toBeGreaterThan(10);
        for (const anchor of Object.values(line.anchors)) expect(anchor.length).toBeGreaterThan(5);
        // Changed from rubric-v1, which the measure keeps word for word.
        expect(line.question).not.toBe(OFFICE_VOTE_RUBRIC_V1[phrasing][d].question);
      }
    }
  });

  it("asks wow against the batch in every phrasing, and the other lines against the guide", () => {
    for (const phrasing of RUBRIC_PHRASINGS) {
      expect(OFFICE_VOTE_RUBRIC[phrasing].wow.question).toMatch(/batch/);
      for (const d of ["originality", "usefulness", "doability"] as const)
        expect(OFFICE_VOTE_RUBRIC[phrasing][d].question).not.toMatch(/batch/);
    }
  });

  it("asks both of Dean et al.'s parts of each dimension in its top anchor", () => {
    for (const phrasing of RUBRIC_PHRASINGS) {
      const r = OFFICE_VOTE_RUBRIC[phrasing];
      // Novelty: rare, and a new way of solving the problem.
      expect(r.originality.anchors.A).toMatch(/rare|hardly anyone/i);
      expect(r.originality.anchors.A).toMatch(/solv|works/i);
      // Relevance: answers the problem named, and would fix it.
      expect(r.usefulness.anchors.A).toMatch(/problem/i);
      expect(r.usefulness.anchors.A).toMatch(/fix|work/i);
      // Workability: put in place easily, and nobody (nor a rule) in the way.
      expect(r.doability.anchors.A).toMatch(/month/i);
      expect(r.doability.anchors.A).toMatch(/nobody|nothing in the way|no rule/i);
    }
  });

  it("shares no sentence with the held-out wording H", () => {
    const agentSentences = new Set(officeVoteRubricSentences());
    for (const d of DIMENSIONS) {
      expect(agentSentences.has(HELDOUT_RUBRIC[d].question)).toBe(false);
      for (const anchor of Object.values(HELDOUT_RUBRIC[d].anchors))
        expect(agentSentences.has(anchor)).toBe(false);
    }
  });

  it("still echo-checks rubric-v1's sentences", () => {
    const sentences = officeVoteRubricSentences();
    expect(sentences).toContain(OFFICE_VOTE_RUBRIC_V1.P1.originality.anchors.A);
    expect(sentences).toContain(OFFICE_VOTE_RUBRIC.P1.originality.anchors.A);
  });
});

describe("the startup checks (decision 206)", () => {
  it("has none for an idea written before the problem-first parts", () => {
    expect(ideaChecks(OLD)).toBeNull();
  });

  it("counts specificity and raises no kill flag on a complete idea", () => {
    const checks = ideaChecks(NEW);
    expect(checks?.specificity).toEqual({ stated: 5, of: 5, numbersSet: true });
    expect(checks?.kill).toEqual({ no_current_fix: "clear", opinion_test: "clear", tarpit: "not_asked" });
    expect(checks?.flagged).toBe(0);
  });

  it("counts kill flags apart, and never from an unasked or unclear tarpit", () => {
    const bad = { ...NEW, todayFix: "Nothing: they put up with it.", testAsks: "opinion" as const };
    expect(ideaChecks(bad)?.flagged).toBe(2);
    expect(ideaChecks(bad, 0.9)?.flagged).toBe(3);
    expect(ideaChecks(bad, 0.5)?.kill.tarpit).toBe("unclear");
    expect(ideaChecks(bad, 0.5)?.flagged).toBe(2);
    expect(ideaChecks(bad, 0.1)?.kill.tarpit).toBe("clear");
  });

  it("tells a tarpit not asked from one the judges could not answer", () => {
    expect(tarpitState(undefined)).toBe("not_asked");
    expect(tarpitState(null)).toBe("unclear");
    expect(tarpitState(0.7)).toBe("flagged");
    expect(tarpitState(0.3)).toBe("clear");
  });

  it("counts a missing part and a test without numbers against specificity", () => {
    const thin = { ...NEW, todayFix: undefined, killIf: "If it goes badly." };
    const checks = ideaChecks(thin);
    expect(checks?.specificity.stated).toBe(4);
    expect(checks?.specificity.numbersSet).toBe(false);
    // Nothing named for today is a kill flag as well as a missing part.
    expect(checks?.kill.no_current_fix).toBe("flagged");
  });
});
