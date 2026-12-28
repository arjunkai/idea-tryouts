import {
  briefTest,
  buildBrief,
  gradesHidden,
  type IdeaState,
  ideaFindings,
  takesSource,
  type WorldState,
} from "@agent-city/shared";

/**
 * The whole idea as text, for a coding AI (decision 301). A round that waits for the owner's ratings keeps the objections
 * out of it too, and a pitch that carried text for the graders goes without what was said about it.
 */
export const ideaBrief = (state: WorldState, idea: IdeaState): string =>
  buildBrief(
    takesSource(idea),
    gradesHidden(state, idea.roundId) || idea.flagged ? undefined : ideaFindings(idea),
    // The test the owner set or ran, with its numbers and what came of it (decision 592).
    briefTest(state, idea),
  );
