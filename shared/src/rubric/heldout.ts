import type { RubricText } from "./office-vote";

/**
 * Held-out phrasing H. Never shown to agents.
 *
 * This file is deliberately not re-exported from the package index: import it
 * as "@agent-city/shared/heldout", and only from held-out judging code
 * (chunk 02). A test checks that no agent prompt template references it.
 */
export const HELDOUT_PHRASING_ID = "H";

export const HELDOUT_RUBRIC: RubricText = {
  originality: {
    question: "Picture the closest product that exists today.",
    anchors: {
      A: "There is no close one; this works in a new way.",
      B: "There is one, and this changes how it works or who it serves in a way that matters.",
      C: "There is one; this moves it or adds a small feature.",
      D: "This is nearly the same product.",
      F: "This is that product.",
    },
  },
  usefulness: {
    question: "Picture the person it's for on an ordinary week.",
    anchors: {
      A: "They hit this problem often, it costs them, and they pay for a worse fix today.",
      B: "They'd switch to something better, but they're managing.",
      C: "They'd try it if it were free.",
      D: "You can't picture them clearly, or the problem barely costs them.",
      F: "You can't find them.",
    },
  },
  doability: {
    question: "Picture the first real test with real customers.",
    anchors: {
      A: "It happens within a month for a few hundred dollars.",
      B: "Within a few months with one specialist.",
      C: "Only after big money, a partner, a licence or hard technology.",
      D: "Only after years or a breakthrough.",
      F: "Never, or not legally.",
    },
  },
  wow: {
    question: "Picture a user describing it to a friend.",
    anchors: {
      A: "They bring it up unprompted, in one good sentence.",
      B: "They mention it if asked.",
      C: "They forget to mention it.",
      D: "They don't notice they use it.",
      F: "They warn the friend off it.",
    },
  },
};
