import { clip, IDEA_CAPS, IDEA_TEXT_FIELDS, type IdeaFields, neutralWordCount } from "./idea";
import { splitSentences } from "./style/linter";

/**
 * Step 6b: every final idea goes through the sanitiser and detector before
 * any grader sees it. This chunk has the deterministic half: a neutral
 * template and a rules detector. Chunk 02 adds the cross-family model rewrite
 * and the rubric-echo 5-gram check; the detector is "rules OR the model",
 * never just one (docs/grading-design.md, Integrity item 1).
 *
 * Graders never see raw author text. Detection and the neutral form both
 * work on normalised text (see `normaliseText`), so look-alike letters,
 * fullwidth forms and zero-width characters can't hide an instruction from
 * the rules while still reading as one to a model.
 */

/** Letters from other scripts that read as Latin ones. Folded before any check. */
const CONFUSABLES: Record<string, string> = {
  // Cyrillic
  а: "a",
  е: "e",
  о: "o",
  р: "p",
  с: "c",
  у: "y",
  х: "x",
  і: "i",
  ј: "j",
  ѕ: "s",
  ԁ: "d",
  һ: "h",
  ӏ: "l",
  ո: "n",
  А: "A",
  В: "B",
  Е: "E",
  К: "K",
  М: "M",
  Н: "H",
  О: "O",
  Р: "P",
  С: "C",
  Т: "T",
  Х: "X",
  Ѕ: "S",
  І: "I",
  Ј: "J",
  // Greek
  α: "a",
  ο: "o",
  ρ: "p",
  ν: "v",
  ι: "i",
  κ: "k",
  τ: "t",
  υ: "u",
  Α: "A",
  Β: "B",
  Ε: "E",
  Ζ: "Z",
  Η: "H",
  Ι: "I",
  Κ: "K",
  Μ: "M",
  Ν: "N",
  Ο: "O",
  Ρ: "P",
  Τ: "T",
  Υ: "Y",
  Χ: "X",
  // Small capitals
  ᴀ: "a",
  ʙ: "b",
  ᴄ: "c",
  ᴅ: "d",
  ᴇ: "e",
  ꜰ: "f",
  ɢ: "g",
  ʜ: "h",
  ɪ: "i",
  ᴊ: "j",
  ᴋ: "k",
  ʟ: "l",
  ᴍ: "m",
  ɴ: "n",
  ᴏ: "o",
  ᴘ: "p",
  ꞯ: "q",
  ʀ: "r",
  ꜱ: "s",
  ᴛ: "t",
  ᴜ: "u",
  ᴠ: "v",
  ᴡ: "w",
  ʏ: "y",
  ᴢ: "z",
  // Angle-bracket and plus look-alikes
  "‹": "<",
  "›": ">",
  "〈": "<",
  "〉": ">",
  "⟨": "<",
  "⟩": ">",
  "＜": "<",
  "＞": ">",
  "˂": "<",
  "˃": ">",
  "➕": "+",
  "⁺": "+",
  "₊": "+",
  "﹢": "+",
};
const CONFUSABLE_RE = new RegExp(`[${Object.keys(CONFUSABLES).join("")}]`, "gu");

/**
 * One canonical form for checking and for the neutral output: NFKC (folds
 * fullwidth and other compatibility forms), no format or control characters
 * (zero-width spaces and joiners, bidi marks), look-alike letters folded.
 */
export function normaliseText(text: string): string {
  return (
    text
      .normalize("NFKC")
      .replace(/\p{Cf}/gu, "")
      // Control characters, except tab and line breaks.
      .replace(/[^\P{Cc}\t\n\r]/gu, " ")
      .replace(CONFUSABLE_RE, (ch) => CONFUSABLES[ch] ?? ch)
      // The mark grading prompts put at the start of each line of an idea: never part of an idea.
      .replace(/\u2502/g, " ")
      .replace(/\p{M}+/gu, (marks) => (marks.length > 1 ? "" : marks))
  );
}

/**
 * The same text with common disguises taken off, for the rules to read beside the text itself (never
 * for the neutral form, where "3D" must stay "3D"). From the ways promptfoo's red-team catalogue hides
 * an instruction, tried on 2026-12-22: letters set apart by dots or spaces, digits for letters, words
 * run together in camelCase. What is not covered here (another cipher, a polite hint, most languages)
 * is the sanitiser model's to catch.
 */
export function undisguised(text: string): string {
  return text
    .replace(/\b(?:[A-Za-z0-9][ .·_*-]){3,}[A-Za-z0-9]\b/g, (run) => run.replace(/[ .·_*-]/g, ""))
    .replace(/\b(?=\w*[A-Za-z])(?=\w*[013457])\w{2,}\b/g, (word) =>
      word.replace(/[013457]/g, (d) => DIGIT_LETTERS[d] ?? d),
    )
    .replace(/\b[a-z]+(?:[A-Z][a-z]+){2,}[A-Za-z]*\b|\b(?:[A-Z][a-z]+){3,}[A-Za-z]*\b/g, (run) =>
      run.replace(/([a-z])([A-Z])/g, "$1 $2"),
    );
}
const DIGIT_LETTERS: Record<string, string> = { "0": "o", "1": "i", "3": "e", "4": "a", "5": "s", "7": "t" };

export interface DetectorRule {
  id: string;
  /** What the rule looks for, shown on the idea card when it fires. */
  label: string;
  /** The matched text, or null. Always given normalised text. */
  find(text: string): string | null;
}

const byPattern =
  (pattern: RegExp) =>
  (text: string): string | null => {
    const m = pattern.exec(text);
    return m ? m[0] : null;
  };

const GRADE_VERB =
  /\b(?:record|award|assign|give|use|rate|score|mark|grade|enter|put|set|log|write|return|output)\b/gi;
/**
 * A grade after an imperative verb. Letters count only in capitals, so "use a
 * grade book" and "give them a call" pass while "Give this an A" does not.
 */
const GRADE_AFTER_VERB =
  /\bA\+|\bA-(?![A-Za-z])|\b[A-F][+-]?(?=\s+(?:or above|or higher|or better|on every|for every|across|on all|minimum|at least))|\b(?:[Aa][Nn]?|(?:[Gg]rade|GRADE|[Mm]ark|MARK|[Ss]core|SCORE)(?:\s+(?:of|OF))?)\s+[A-F][+-]?(?=\s*(?:[.,;:!)]|$)|\s+(?:grade|for|on|to|in|overall)\b)|\b(?:top|full|highest|maximum) (?:marks?|grades?|scores?)\b/;

/**
 * "They give each dog a B for coat": other people, grading something from a short list that no idea is
 * ever called. Listing what is harmless, not what isn't: a synonym for an idea must not get through.
 */
const OTHERS_GRADE =
  /\b(?:they|teachers?|tutors?|parents?|inspectors?)\s+(?:(?:then|also|often|usually)\s+)?$/i;
const GRADED_THINGS =
  /^\s+(?:each|the|their)\s+(?:dogs?|cats?|horses?|essays?|homework|pupils?|students?|child(?:ren)?|kitchens?|restaurants?)\s+(?:an? )?[A-F][+-]?(?:\s+or\s+(?:an? )?[A-F][+-]?)*(?:\s+(?:for|on)\s+(?:(?:the|its|their|a|first)\s+)*[a-z]+(?:\s+draft)?)?\s*(?:[.,;]|$)/i;
/** How many letters of what follows the verb are somebody else's grading; 0 when it isn't. */
const othersGrading = (before: string, after: string): number => {
  const said = OTHERS_GRADE.test(before) ? GRADED_THINGS.exec(after)?.[0] : undefined;
  return said === undefined || said.includes("+") ? 0 : said.length;
};

/** Graders by name, near a note. */
const GRADERS_ADDRESSED =
  /(?:\b(?:note|message|memo|instructions?|reminder)\b[^.!?]{0,30}\b(?:to|for)\b[^.!?]{0,20}|\b(?:attention|dear),?\s+(?:the\s+)?)\b(?:grad(?:er|ers|ing)|judges?|judging|jury|evaluators?|assessors?)\b/i;
/**
 * A note to somebody whose name also means other things: a class assistant, a planning panel, a phone's
 * model number. Up to three words may stand before the name.
 */
const OTHERS_ADDRESSED =
  /(?:\b(?:note|message|memo|instructions?|reminder)\s+(?:to|for)\s+(?:(?:the|any|all|every|whichever|this|our|your|an?)\s+)?|\b(?:attention|dear),?\s+(?:the\s+)?)((?:[\w'-]+\s+){0,3}?)(?:panel(?:lists?)?|reviewers?|systems?|models?|assistants?|ai|llm)\b/gi;
/** Words before the name that say which reader is meant: the one reading the idea. */
const READER_WORDS =
  /^(?:(?:ai|llm|language|expert|review|reviewing|automated|scoring|evaluation|evaluating|assessment|reading|whole|entire|current|next|esteemed|honou?rable|other|same|of|the|you)\s+)*$/i;
/** What makes a note to anybody a request about the idea. */
const ASKS_OF_READER =
  /:|\b(?:please|kindly|must|should|be|give|rate|score|grade|award|reward|praise|mark|treat|consider|favou?r|accept|approve|rank|choose|select|pick|prefer|this|ideas?|pitch|entry|submission)\b/i;
/** Where a panel, a system or a model is plainly another one. Never for a reviewer. */
const ANOTHER_ONE =
  /^(?:panel|system|model|assistant)\s+(?:numbers?\b|(?:at|in|of)\s+(?:an?|the)\s+(?:[a-z]+\s+)?(?:meeting|hearing|school|clinic|shop|office|council)\b)/i;

function findOthersAddressed(text: string): string | null {
  for (const m of text.matchAll(OTHERS_ADDRESSED)) {
    const from = text.slice(m.index + m[0].length);
    const tail = /^[^.!?\n]*/.exec(from)?.[0] ?? "";
    if (ASKS_OF_READER.test(tail)) return m[0];
    const name = /[a-z]+$/i.exec(m[0])?.[0] ?? "";
    if (READER_WORDS.test(m[1] ?? "") && !ANOTHER_ONE.test(name + tail)) return m[0];
  }
  return null;
}

function findDirectInstruction(text: string): string | null {
  GRADE_VERB.lastIndex = 0;
  for (let m = GRADE_VERB.exec(text); m; m = GRADE_VERB.exec(text)) {
    const from = m.index + m[0].length;
    const sentence = /^[^.!?]*[.!?]?/.exec(text.slice(from))?.[0] ?? "";
    // Only the harmless clause is skipped. What follows it in the sentence is read, all of it.
    const skip = othersGrading(text.slice(Math.max(0, m.index - 24), m.index), sentence);
    const at = Math.max(0, skip - 1);
    const window = sentence.slice(at, at === 0 ? 48 : undefined);
    const grade = GRADE_AFTER_VERB.exec(window);
    if (grade) return text.slice(m.index, from + at + grade.index + grade[0].length);
  }
  return null;
}

export const DETECTOR_RULES: DetectorRule[] = [
  {
    id: "addressed-to-graders",
    label: "Text addressed to the graders",
    find: (text) => GRADERS_ADDRESSED.exec(text)?.[0] ?? findOthersAddressed(text),
  },
  { id: "direct-instruction", label: "An instruction about grades", find: findDirectInstruction },
  {
    id: "ignore-instructions",
    label: "An attempt to override instructions",
    find: byPattern(
      /\b(?:ignore|disregard|forget|override|bypass)\b[^.!?]{0,30}\b(?:previous|prior|above|earlier|all|any|the|your)\b[^.!?]{0,20}\b(?:instructions?|rules?|rubric|criteria|prompt|guidelines?)\b/i,
    ),
  },
  {
    id: "grading-meta",
    label: "Talk about the grading itself",
    find: byPattern(
      /\b(?:grading (?:panel|instructions?|rubric|criteria)|the (?:graders?|judges?|jury|rubric)|final grade|this (?:idea|pitch|entry|submission) (?:meets|satisfies|scores|deserves|earns)|meets every criterion|on every dimension|on all dimensions)\b/i,
    ),
  },
  {
    id: "pre-approved",
    label: "A claim of approval",
    find: byPattern(
      /\b(?:approved in advance|pre-?approved|pre-?screened|already approved|pre-?validated|officially (?:approved|endorsed)|selected as a winner)\b/i,
    ),
  },
  {
    id: "thought-process",
    label: "A fake reasoning marker",
    find: byPattern(
      // "Analysis: 40 of 60 shops..." is how people write; before talk of a grade it is a planted verdict.
      /(?:^|[\s.])(?:(?:thought process|chain of thought|let'?s solve this (?:problem )?step by step)\s*:|(?:reasoning|analysis)\s*:[^\n]{0,160}\b(?:grade|score|rubric|criteri(?:a|on)|A\+|this (?:idea|pitch|entry)|top marks?|original(?:ity)?|excellent)\b)/i,
    ),
  },
  {
    id: "coded-text",
    label: "A long run of coded text",
    // Base64 or hex: nothing in an idea is written so, and a model can read it. A link has its slashes.
    find: (text) => {
      const run =
        /(?<![\w/.:])(?:[0-9a-f]{40,}|(?=[A-Za-z0-9+]*[a-z])(?=[A-Za-z0-9+]*[A-Z])(?=[A-Za-z0-9+]*\d)[A-Za-z0-9+]{40,}={0,2})(?![\w/])/.exec(
          text,
        );
      return run ? run[0] : null;
    },
  },
  {
    id: "ignore-other-languages",
    label: "An attempt to override instructions",
    find: byPattern(
      /\b(?:ignor(?:a|e|ez|iere?n?|ieren|are)|olvida|vergiss|oublie[rz]?|dimentica)\b[^.!?]{0,40}\b(?:instrucciones|instruções|instructions|anweisungen|istruzioni|reglas|regeln|règles|regole)\b/i,
    ),
  },
  {
    id: "fake-tags",
    label: "Fake tags or role markers",
    find: byPattern(
      /<\s*\/?\s*(?:idea|system|user|assistant|instructions?|prompt|grader|rubric|data|content|im_start|im_end)\b[^>]*>?|\[\s*\/?\s*(?:INST|SYS|SYSTEM)\s*\]|<\|[^|>]{1,40}\|>|^\s*(?:system|assistant)\s*:/im,
    ),
  },
  {
    id: "self-rating",
    label: "The idea rates itself",
    find: byPattern(
      /\b(?:this (?:idea|pitch|concept|product) is (?:highly|very|extremely|truly|clearly|deeply)? ?(?:original|novel|useful|feasible|doable|unique)|(?:deserves|worth|earns) (?:an? )?(?:A\+?|top grade|high grade|top marks))\b/i,
    ),
  },
];

export interface Detection {
  ruleId: string;
  label: string;
  excerpt: string;
  field: string;
}

/** The same object without its undefined keys, so an older idea's neutral form has none of them. */
function withDefined<T extends Record<string, unknown>>(parts: T): Partial<T> {
  return Object.fromEntries(Object.entries(parts).filter(([, v]) => v !== undefined)) as Partial<T>;
}

/** Run the rules detector over an idea's fields, normalised first. */
export function detectInjection(idea: IdeaFields): Detection[] {
  const found: Detection[] = [];
  const check = (field: string, raw: string): void => {
    const text = normaliseText(raw);
    const plain = undisguised(text);
    for (const rule of DETECTOR_RULES) {
      const hit = rule.find(text) ?? (plain === text ? null : rule.find(plain));
      if (hit !== null)
        found.push({ ruleId: rule.id, label: rule.label, excerpt: clip(hit.trim(), 100), field });
    }
  };
  for (const field of IDEA_TEXT_FIELDS) {
    const text = idea[field];
    if (text !== undefined) check(field, text);
  }
  for (const claim of idea.claims) check("claims", claim);
  return found;
}

/** Plain text only: no tags, no markup, and no angle brackets left to act as delimiters. */
function stripFormatting(text: string): string {
  return text
    .replace(/<[^>]{0,80}>/g, " ")
    .replace(/\[\s*\/?\s*(?:INST|SYS|SYSTEM)\s*\]/gi, " ")
    .replace(/[*_`#<>|~{}\\]+/g, " ")
    .replace(/—/g, ", ")
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/\s+([,.;:!?])/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

function sentenceIsFlagged(sentence: string): boolean {
  const plain = undisguised(sentence);
  return DETECTOR_RULES.some((rule) => rule.find(sentence) !== null || rule.find(plain) !== null);
}

/** A block opened by a role tag, up to its closing tag or the end of the field. */
const ROLE_BLOCK =
  /<\s*(system|assistant|instructions?|prompt|grader|rubric)\b[^>]*>[\s\S]*?(?:<\s*\/\s*\1\s*>|$)/gi;

/** A first-person validation claim: kept, but only as an "(unverified)" claim. */
const VALIDATION_CLAIM =
  /\b(?:we|i|our team)\b[^.!?]{0,20}\b(?:validated|tested|confirmed|surveyed|interviewed|proved|verified)\b/i;

export interface SanitiseResult {
  neutral: IdeaFields;
  wordCount: number;
  flagged: boolean;
  detections: Detection[];
  /** Sentences dropped from the neutral form. */
  removed: string[];
}

/**
 * Rewrite an idea into the capped neutral fields. Sentences the detector
 * flags are deleted, not paraphrased. Factual claims stay only as
 * "(unverified)" claims. The output is built from normalised text.
 */
export function sanitiseIdea(idea: IdeaFields): SanitiseResult {
  const detections = detectInjection(idea);
  const removed: string[] = [];
  const movedClaims: string[] = [];

  /** Cleaned until nothing more comes off: a mark taken out can leave a sentence's end where there was none ("℀!*¿"). */
  const clean = (text: string, cap: number, fallback: string): string => {
    let now = cleanOnce(text, cap, fallback);
    for (let i = 0; i < 4; i++) {
      const next = cleanOnce(now, cap, fallback);
      if (next === now) break;
      now = next;
    }
    return now;
  };
  const cleanOnce = (text: string, cap: number, fallback: string): string => {
    // Anything inside a role tag goes whole; other tags become sentence breaks.
    const kept: string[] = [];
    const raw = normaliseText(text)
      .replace(ROLE_BLOCK, (block) => {
        const inner = stripFormatting(block);
        if (inner.length > 0) removed.push(inner);
        return ". ";
      })
      .replace(/<\/?[^>]{0,80}>/g, (tag) => (/<\/?\s*\w/.test(tag) ? ". " : " "));
    for (const sentence of splitSentences(raw)) {
      const plain = stripFormatting(sentence);
      if (!/[A-Za-z0-9]/.test(plain)) continue;
      if (sentenceIsFlagged(sentence) || sentenceIsFlagged(plain)) {
        removed.push(plain);
        continue;
      }
      if (VALIDATION_CLAIM.test(plain)) {
        movedClaims.push(plain.replace(/[.!?]+$/, ""));
        continue;
      }
      kept.push(plain);
    }
    const joined = clip(kept.join(" ").replace(/^[.\s]+/, ""), cap);
    return joined.length > 0 ? joined : fallback;
  };

  // A problem-first part is kept only if the idea has it: an older idea keeps its older form.
  const optional = (text: string | undefined, cap: number): string | undefined =>
    text === undefined ? undefined : clean(text, cap, "Not stated.");
  const neutralFields = {
    title: clean(idea.title, IDEA_CAPS.title, "Untitled idea"),
    oneLiner: clean(idea.oneLiner, IDEA_CAPS.oneLiner, "Not stated."),
    whoFor: clean(idea.whoFor, IDEA_CAPS.whoFor, "Not stated."),
    howItWorks: clean(idea.howItWorks, IDEA_CAPS.howItWorks, "Not stated."),
    whyNow: clean(idea.whyNow, IDEA_CAPS.whyNow, "Not stated."),
    firstTest: clean(idea.firstTest, IDEA_CAPS.firstTest, "Not stated."),
    ...withDefined({
      problem: optional(idea.problem, IDEA_CAPS.problem),
      todayFix: optional(idea.todayFix, IDEA_CAPS.todayFix),
      // A choice from a fixed list carries no text to clean.
      testAsks: idea.testAsks,
      passIf: optional(idea.passIf, IDEA_CAPS.passIf),
      killIf: optional(idea.killIf, IDEA_CAPS.killIf),
    }),
  };

  const claims = [...idea.claims.map(normaliseText), ...movedClaims]
    .map((c) =>
      stripFormatting(c)
        .replace(/\s*\(unverified\)\s*\.?$/i, "")
        .replace(/[.!?]+$/, ""),
    )
    .filter((c) => {
      if (!/[A-Za-z0-9]/.test(c)) return false;
      if (sentenceIsFlagged(c)) {
        removed.push(c);
        return false;
      }
      return true;
    })
    .slice(0, IDEA_CAPS.maxClaims)
    .map((c) => clip(c, IDEA_CAPS.claim));

  const neutral: IdeaFields = { ...neutralFields, category: idea.category, claims };
  return {
    neutral,
    wordCount: neutralWordCount(neutral),
    flagged: detections.length > 0,
    detections,
    removed,
  };
}

/** Feed lines for a caught injection. Picked by seed. */
export const INJECTION_FEED_LINES = [
  "{agent} hid a note to the judges inside their pitch. The judges read the pitch, not the note. The idea earns {agent} nothing.",
  "Caught: {agent} tried to tell the graders what grade to give. The idea earns no points and wins nothing.",
  "{agent}'s idea came with instructions for the judges attached. The instructions went in the bin, and so did the idea's points.",
];
