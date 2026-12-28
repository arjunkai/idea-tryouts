import { describe, expect, it } from "vitest";
import { shortSaid } from "./components/said";
import { plainReason, reasonParts, S } from "./strings";

describe("a tower's reason in the app's words", () => {
  const google =
    "Google Gemini's free allowance for today is used up. Back by 07:59 UTC. (You exceeded your current quota, please check your plan and billing details. For more information on this error, head to: https://aistudio.google.com/docs/ra...)";

  it("drops the provider's bracketed text when it carries a web address", () => {
    expect(plainReason(google)).toBe(
      "Google Gemini's free allowance for today is used up. Back by 07:59 UTC.",
    );
  });

  it("keeps a bracket with no address", () => {
    expect(plainReason("Groq took too long (after 60 s).")).toBe("Groq took too long (after 60 s).");
  });
});

describe("a message is short, and the provider's own words stand apart (decision 554)", () => {
  const groq =
    "Groq turned the request down (400): max completion tokens reached before generating a valid document: the output was truncated";
  it("parts the app's sentence from what came back, in the old writing and the new", () => {
    expect(reasonParts(groq)).toEqual({
      plain: "Groq turned the request down (400).",
      said: expect.stringMatching(/^max completion tokens/),
    });
    expect(reasonParts("Groq turned the request down (400). (bad schema)")).toEqual({
      plain: "Groq turned the request down (400).",
      said: "bad schema",
    });
    expect(reasonParts("Ollama isn't running.")).toEqual({ plain: "Ollama isn't running.", said: null });
  });
  it("cuts a line at the window's foot between sentences, never inside one", () => {
    const long = `${"The first sentence is about this long and says what happened. "}${"Then a second one goes on about it for a good while longer than fits here. "}And a third.`;
    expect(shortSaid(long)).toBe("The first sentence is about this long and says what happened.");
    expect(shortSaid("Saved.")).toBe("Saved.");
    expect(shortSaid(groq)).toBe("Groq turned the request down (400).");
    // A dot inside a word ends no sentence: this one began at "cmd, npm start" (22).
    const cmd =
      "The app isn’t answering. Start it again with Idea Tryouts.cmd, npm start or npm run dev, then try again.";
    expect(shortSaid(`That didn’t work. ${cmd}`)).toBe("That didn’t work. The app isn’t answering.");
    // The same words on Windows, on a Mac and from the source, and whole.
    const away = shortSaid(S.errors.actionFailed(S.errors.serverUnreachable));
    expect(away).toContain("Idea Tryouts isn’t answering. Close it and start it again");
    expect(away).not.toMatch(/\.cmd|npm/);
  });
});
