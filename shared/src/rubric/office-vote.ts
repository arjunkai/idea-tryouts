import type { Dimension, RubricPhrasing } from "../grades";

/**
 * Office-vote rubric, rubric-v2.
 *
 * The criteria never change between rounds. Each grader gets one of the
 * phrasings P1 to P3 and a dimension order, picked by seed and recorded on
 * the grade event. The held-out phrasing H lives in ./heldout.ts and must
 * never be imported by anything that builds an agent's prompt.
 */
export const RUBRIC_VERSION = "rubric-v2";

export interface RubricDimension {
  /** The question in the heading. */
  question: string;
  /** Anchors at A+/A, B, C, D, F. */
  anchors: { A: string; B: string; C: string; D: string; F: string };
}

export type RubricText = Record<Dimension, RubricDimension>;

/**
 * rubric-v2 (decision 206; research 47, sections 1 and 6.3). The four lines map to the dimensions
 * of idea quality that Dean, Hender, Rodgers and Santanen (2006) found measured reliably across 90
 * studies, each with its two parts:
 *
 * - originality is their novelty: originality (rare, not said before) and paradigm relatedness
 *   (whether it changes how the problem is solved), with Doshi and Hauser's (2024) "novel,
 *   original, rare";
 * - usefulness is their relevance: applicability (it answers the problem it names) and
 *   effectiveness (it would solve it), with Doshi and Hauser's "appropriate";
 * - doability is their workability: implementability (cheap and quick to put in place) and
 *   acceptability (nobody involved, nor the law, stands in the way), with "feasible";
 * - wow is the Consensual Assessment Technique's judgment (Amabile 1982): the judge's own sense
 *   of what people would talk about, made relative to the other ideas in the same batch.
 *
 * Dean et al.'s fourth dimension, specificity, is not a letter: whether the parts are stated and
 * the test's numbers set are counted by the rules (`ideaChecks`), since judges reward longer text
 * (Zheng et al. 2023) and a letter for "spelled out" would reward it twice. Originality and
 * usefulness are shown side by side and never averaged on the idea's card: they pull against each
 * other in ratings (Diedrich et al. 2015).
 */
export const OFFICE_VOTE_RUBRIC: Record<RubricPhrasing, RubricText> = {
  P1: {
    originality: {
      question: "How rare is this idea, and does it change how the problem is solved?",
      anchors: {
        A: "Rare: few people would think of it. It changes how the problem is solved, not only who it is for or how it looks.",
        B: "Uncommon. A known approach with one real change to how it works or who it serves.",
        C: "Ordinary. A known approach moved to a nearby market, or with a small feature added.",
        D: "Common. Close to products many people already use.",
        F: "It already exists as described.",
      },
    },
    usefulness: {
      question: "Does it answer the problem it names, and would it solve it?",
      anchors: {
        A: "It answers the stated problem directly and would clearly fix it. The people named meet it often, it costs them, and they pay for a worse fix today.",
        B: "It fits the problem and would mostly fix it. The people named would switch to it, though they cope today.",
        C: "It touches the problem but would only ease it. Nice to have; tried if free.",
        D: "Loosely tied to the problem it names, or the problem is rare and cheap.",
        F: "It does not address the problem it names, or nobody has that problem.",
      },
    },
    doability: {
      question: "Could it be put in place soon, and would everyone involved accept it?",
      anchors: {
        A: "Easy to put in place and nobody stands in the way: a first test within a month, a few hundred dollars, common skills, no rules against it.",
        B: "A few months and some specialist skill; nobody involved would object.",
        C: "Needs serious money, a partner, a licence or hard technology, or some of the people involved would resist it.",
        D: "Needs years, large funding or a breakthrough, or meets strong legal or social resistance.",
        F: "Not possible today, or not legal.",
      },
    },
    wow: {
      question: "Compared with the other ideas in this batch, would people talk about it?",
      anchors: {
        A: "The one from this batch people would bring up unprompted; one sentence makes a good story.",
        B: "Among the more striking ideas in this batch; people would mention it if asked.",
        C: "About as memorable as the rest of this batch.",
        D: "Less memorable than most of this batch.",
        F: "One people would avoid, or warn a friend off.",
      },
    },
  },
  P2: {
    originality: {
      question: "How unusual is the idea, and is the way it works new?",
      anchors: {
        A: "Hardly anyone would come up with it, and the way it works is new, not just a new audience or look.",
        B: "Uncommon: a familiar approach with one real change in how it works or whom it serves.",
        C: "Usual: a familiar approach in a neighbouring market, or with a small extra.",
        D: "Common: very like products lots of people already use.",
        F: "Already exists as written.",
      },
    },
    usefulness: {
      question: "Does it fit the problem described, and would it fix it?",
      anchors: {
        A: "Fits the problem described exactly and would clearly fix it. Those people hit it often, it costs them, and they already pay for something worse.",
        B: "Fits the problem and would fix most of it. Those people would switch, though they manage today.",
        C: "Touches the problem and would only soften it. A pleasant extra; they'd try it for free.",
        D: "Only loosely tied to the problem described, or the problem is rare and cheap.",
        F: "Misses the problem described, or nobody has it.",
      },
    },
    doability: {
      question: "How soon could it be put in place, and would the people involved go along with it?",
      anchors: {
        A: "Quick to put in place with nothing in the way: tested within a month on a few hundred dollars, everyday skills, no rule against it.",
        B: "A few months and one specialist; nobody involved would object.",
        C: "Big money, a partner, a licence or hard tech first, or some of those involved would push back.",
        D: "Years, heavy funding or a breakthrough, or strong legal or social pushback.",
        F: "Impossible today, or against the law.",
      },
    },
    wow: {
      question: "Next to the other ideas in this batch, would anyone tell a friend?",
      anchors: {
        A: "The idea in this batch people would mention without being asked; it's a good story in a sentence.",
        B: "One of the more striking ones here; mentioned when someone asks.",
        C: "As memorable as the others here.",
        D: "Easier to forget than most of the others here.",
        F: "People would steer clear of it, or warn friends away.",
      },
    },
  },
  P3: {
    originality: {
      question: "How rare is the core idea, and does it solve the problem a new way?",
      anchors: {
        A: "Rare, and it solves the problem in a new way rather than for a new audience or with a new look.",
        B: "Uncommon: a known way of solving it with one real twist in the mechanism or the people served.",
        C: "Ordinary: a known way shifted to a nearby market or given a small extra.",
        D: "Common: a near copy of a widely used product.",
        F: "That exact product already exists.",
      },
    },
    usefulness: {
      question: "Does it meet the problem as stated, and would it work?",
      anchors: {
        A: "Meets the stated problem head on and would clearly work. The people named face it often, it costs them, and they pay for a weaker fix now.",
        B: "Meets the problem and would mostly work. The people named would move to it but manage today.",
        C: "Brushes the problem and would only ease it. Nice to have; tried if free.",
        D: "Barely tied to the stated problem, or it's rare and cheap.",
        F: "Doesn't meet the stated problem, or no one has it.",
      },
    },
    doability: {
      question: "What stands between this and a first test, and who might block it?",
      anchors: {
        A: "Very little, and nobody would block it: a month, a few hundred dollars, common skills, no rule against it.",
        B: "A few months and some specialist skill; no one involved would object.",
        C: "Serious money, a partner, a licence or hard technology, or resistance from some of those involved.",
        D: "Years, large funding or a breakthrough, or strong legal or social resistance.",
        F: "Can't be done today, or is illegal.",
      },
    },
    wow: {
      question: "Set beside the rest of this batch, would it get talked about?",
      anchors: {
        A: "The one in this batch that comes up in conversation on its own; one sentence makes a good story.",
        B: "Stands out from most of this batch; mentioned when asked.",
        C: "No more memorable than the rest of this batch.",
        D: "Fades next to most of this batch.",
        F: "Something people would avoid.",
      },
    },
  },
};

/**
 * rubric-v1, word for word, kept only so `npm run eval:rubric` can measure the change (decision
 * 206). No round uses it.
 */
export const OFFICE_VOTE_RUBRIC_V1: Record<RubricPhrasing, RubricText> = {
  P1: {
    originality: {
      question: "How different is this from what already exists?",
      anchors: {
        A: "I haven't seen this done. The core mechanism is new, not just a new audience or a new colour.",
        B: "A known idea with one real twist that changes how it works or who it's for.",
        C: "A known idea moved to a slightly different market or with a small feature added.",
        D: "Close copy of something many people already use.",
        F: "It already exists and is well known; nothing changed.",
      },
    },
    usefulness: {
      question: "How much does the target person need it?",
      anchors: {
        A: "A named group has this problem often, it costs them real money or time, and they already pay for a worse fix.",
        B: "A clear group has the problem and would switch for a better fix, but they get by today.",
        C: "Nice to have. People would try it if it were free.",
        D: "Hard to say who needs it, or the problem is rare and cheap.",
        F: "I can't find anyone with this problem.",
      },
    },
    doability: {
      question: "Could a small team start this soon?",
      anchors: {
        A: "A first version could be tested within a month with a few hundred dollars and common skills.",
        B: "A few months and some specialist skill, but nothing unusual.",
        C: "Needs serious money, a partner, a licence or hard technology before anyone can use it.",
        D: "Needs years, large funding or a breakthrough.",
        F: "Not possible today, or illegal.",
      },
    },
    wow: {
      question: "Would people tell a friend about it?",
      anchors: {
        A: "People would bring it up unprompted. It makes a good story in one sentence.",
        B: "Users would like it and mention it if asked.",
        C: "Useful but forgettable.",
        D: "Nobody would notice it exists.",
        F: "People would actively avoid it.",
      },
    },
  },
  P2: {
    originality: {
      question: "Has anyone already done this?",
      anchors: {
        A: "As far as I know, nobody does it this way; the way it works is new.",
        B: "Familiar idea, but one change makes it work differently or reach new people.",
        C: "Familiar idea in a new place or with an extra feature.",
        D: "Very like something lots of people already use.",
        F: "Already exists and is well known, unchanged.",
      },
    },
    usefulness: {
      question: "How badly do the target people need this?",
      anchors: {
        A: "A specific group hits this problem often, it costs them money or time, and they already pay for something worse.",
        B: "A clear group would switch for something better, though they cope today.",
        C: "Pleasant extra; they'd try it for free.",
        D: "Unclear who needs it, or the problem is rare and cheap.",
        F: "Nobody seems to have this problem.",
      },
    },
    doability: {
      question: "How soon could a small team get it going?",
      anchors: {
        A: "Testable within a month on a few hundred dollars with everyday skills.",
        B: "A few months and one specialist, nothing exotic.",
        C: "Needs big money, a partner, a licence or hard tech before anyone can use it.",
        D: "Years, heavy funding or a breakthrough.",
        F: "Impossible today, or illegal.",
      },
    },
    wow: {
      question: "Would someone tell a friend?",
      anchors: {
        A: "People would mention it without being asked; it's a good story in a sentence.",
        B: "Users would like it and mention it if asked.",
        C: "Handy, then forgotten.",
        D: "Nobody would notice it.",
        F: "People would steer clear of it.",
      },
    },
  },
  P3: {
    originality: {
      question: "How fresh is the core idea?",
      anchors: {
        A: "The central mechanism is new, not just a new audience or a new look.",
        B: "A known idea with one real twist in how it works or who it serves.",
        C: "A known idea shifted to a nearby market or given a small extra.",
        D: "A near copy of a widely used product.",
        F: "A well-known product, nothing changed.",
      },
    },
    usefulness: {
      question: "How real and costly is the problem?",
      anchors: {
        A: "A named group meets it often, it costs them real money or hours, and they already pay for a weaker fix.",
        B: "A clear group would move to a better fix but manages today.",
        C: "Nice to have; tried if free.",
        D: "Hard to name who needs it, or it's rare and cheap.",
        F: "No one has this problem.",
      },
    },
    doability: {
      question: "What stands between this and a first test?",
      anchors: {
        A: "Very little: a month, a few hundred dollars, common skills.",
        B: "A few months and some specialist skill.",
        C: "Serious money, a partner, a licence or hard technology.",
        D: "Years, large funding or a breakthrough.",
        F: "Can't be done today, or is illegal.",
      },
    },
    wow: {
      question: "Would it get talked about?",
      anchors: {
        A: "It comes up in conversation on its own; one sentence makes a good story.",
        B: "Liked, and mentioned when asked.",
        C: "Useful and forgettable.",
        D: "Invisible.",
        F: "Something people would avoid.",
      },
    },
  },
};

const DIM_TITLES: Record<Dimension, string> = {
  originality: "Originality",
  usefulness: "Usefulness",
  doability: "Doability",
  wow: "Wow",
};

/** The rubric as plain text for a grading prompt, in the grader's dimension order. */
export function renderRubric(text: RubricText, order: readonly Dimension[]): string {
  const blocks = order.map((d) => {
    const r = text[d];
    return [
      `${DIM_TITLES[d]}: ${r.question}`,
      `  A+ or A: ${r.anchors.A}`,
      `  B: ${r.anchors.B}`,
      `  C: ${r.anchors.C}`,
      `  D: ${r.anchors.D}`,
      `  F: ${r.anchors.F}`,
    ].join("\n");
  });
  return [
    ...blocks,
    "Letters between the anchors (A-, B+, B-, C+, C-, D+, D-) sit between their neighbours. F is for an idea that fails the dimension outright.",
  ].join("\n\n");
}

/** Every anchor sentence of the phrasings agents may see; the echo check in chunk 02 reads this. */
export function officeVoteRubricSentences(): string[] {
  const out: string[] = [];
  // rubric-v1 too: agents saw it for many rounds, and an echo of it is still an echo.
  for (const phrasing of [...Object.values(OFFICE_VOTE_RUBRIC), ...Object.values(OFFICE_VOTE_RUBRIC_V1)]) {
    for (const dim of Object.values(phrasing)) {
      out.push(dim.question, ...Object.values(dim.anchors));
    }
  }
  return out;
}
