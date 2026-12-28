# Writing style: nothing on screen should sound like AI

Applies to every word a user can see: dashboard labels, buttons, empty
states, errors, award names, event feed lines, round summaries, exports,
and everything the agents generate (ideas, critiques, grade reasons,
narrator lines, notebook lessons).

## 1. Interface copy (written by whoever builds the app)

Voice: a dry, competent office manager who likes their staff. Clear first;
jokes live in names and flavour text, never in controls or errors.

1. **Buttons say the action and the thing.** "Get started" → "Start round".
   "Submit" → "Save brief".
2. **Errors say what happened and what to do. No jokes, no "Oops".**
   "Oops! Something went wrong." → "Ollama isn't responding at
   localhost:11434. Start it, then retry."
3. **Empty states say what will fill them.** "Nothing to see here yet!" →
   "No ideas yet. They appear after the first round."
4. **Sentence case everywhere.** "Agent Leaderboard Overview" →
   "Leaderboard".
5. **No hype verbs.** "Unleash your agents" → "Run 10 rounds".
6. **At most one exclamation mark per screen, and only to celebrate.**
   "Round complete! Great job!" → "Round 4 done. The Ollama tower took
   the lead."
7. **Numbers instead of adjectives.** "Robust performance insights" →
   "Average grade B+ · 41 critiques".
8. **Humour goes in content and names.** Award names, event names, the
   narrator, agent bios. "Most Innovative Agent" → "Most Likely to Pivot".
9. **No emoji bullets, no decorative em dashes, no title case.**
   "🚀 Ideas — Fresh From Agents" → "Ideas".
10. **Use the user's words.** "Configure model orchestration" → "Models".
    Call things what the game calls them: tower, agent, round, brief, idea,
    grade, pizza.

Also: no "we're excited", no "welcome to the future of", no "seamless",
no "journey". Short labels; one idea per sentence; active voice.

## 2. Generated text (written by the agents while the game runs)

What to ask the models for (in every in-game prompt):

- **A concrete persona with a voice**, from the agent's bio and traits, plus
  two or three short human-written examples of the register for that role
  (idea, critique, grade reason, narrator). Rotate the examples so outputs
  don't copy one of them.
- **Specifics**: a number, a named user, a price, a place, a real first
  step. Concrete detail pushes out filler.
- **Hard length limits** per field (the schemas enforce them).
- **Positive instructions**: "plain words, short sentences, say the one
  thing that matters". For Claude- and Gemini-class models, a short ban
  line is fine ("No em dashes. Don't start with praise."). **Do not put
  banned-word lists in prompts for small local models**: naming a word can
  make it more likely. The linter handles them.
- JSON output for everything, so there's no room for preambles like
  "Certainly!".

Voices by role:

- **Ideas**: like a founder's two-line pitch to a friend. Concrete, a bit
  scrappy, no marketing words.
- **Critiques**: like a blunt colleague's code-review comment. The problem,
  the fix, what's good. No "Great idea, but".
- **Grade reasons**: one plain sentence with a reason a person would give.
  "Nobody pays $9 a month to split a pizza bill." Not "This idea
  demonstrates limited market viability."
- **Narrator**: a terse sports commentator. One line, present tense.
  "Groq's intern lands an A on originality. The Claude tower goes quiet."
- **Notebook lessons**: a note to self, about customers and markets, never
  about graders. "Nobody pays monthly for something they use twice a year."

## 3. The linter

A deterministic checker in `shared/` (no model calls), used in three
places: a test over all UI strings, a check on every generated text at
runtime, and the eval report.

Rules live in one file (for example `shared/src/style/slop-rules.ts`),
each with an id, a case-insensitive word-bounded pattern, a weight, a scope
(`ui`, `gen` or `both`) and a category. Start from the lists below, and
optionally seed more from slop-score / slop-forensics.

**Vocabulary** (weight 2; 3 in UI): delve, tapestry, testament, intricate,
intricacies, interplay, meticulous, pivotal, crucial, vibrant, enduring,
garner, bolster, boasts (meaning "has"), underscore(s), showcase,
showcasing, highlighting, emphasizing, fostering, enhance, align with,
resonate, landscape (abstract), realm, multifaceted, nuanced, comprehensive,
notably, valuable insights, robust, seamless(ly), leverage, elevate,
unlock, unleash, empower, supercharge, game-changer, revolutionary,
world-class, cutting-edge, streamline, harness, embark, journey (metaphor),
symphony, kaleidoscope. Weak signals (weight 1): quietly, dependable,
practical, matters, prioritize. Weight 0.5: "Additionally", curly quotes.

**Phrases** (weight 3): Certainly, Absolutely, Great question, Of course,
I hope this helps, Would you like, Let's dive in, It's worth noting, In
today's fast-paced, In conclusion, At the end of the day, serves as, stands
as, plays a crucial/pivotal/key role, setting the stage for, marks a shift,
evolving landscape, indelible mark, reflects broader, experts argue,
studies show, some critics argue, Oops, Something went wrong (without a
cause), Welcome to the future of, We're excited to, to the next level,
Supercharge your, Unleash your, endless possibilities, your journey,
Nothing to see here, a testament to, a tapestry of.

**Structures** (weight 3; generated text of 40+ words unless noted):

- "not just / not only / not merely … but / it's", "it's not X, it's Y",
  "no X, no Y, just Z" (also in grade reasons).
- Trailing participle clauses: `, (highlighting|underscoring|emphasizing|ensuring|reflecting|showcasing|fostering)`.
- Setup-and-reveal openers: "Here's the thing:", "The kicker:", "The best
  part:", "The result?".
- Lists of three: flag only from two per text.

**Formatting**: em dashes (any in UI; more than one per 150 words in
generated text), emoji at the start of a line, title case headings, bold
label plus colon bullets, more than one exclamation mark per screen, any
exclamation mark in an error.

**Scoring** (generated text): per rule,
`penalty = weight × (1 + 2.5 × (count − 1))`; density = total penalty per
1,000 words; `score = 100 × exp(−0.04 × density)`. 80+ is fine, 60–79 is
flagged in the eval, below 60 fails. For five or more sentences, also flag
a sentence-length coefficient of variation under 0.3 (too even). For UI
strings, any rule with weight 3 or more fails the test outright. Lint a
label together with its context (a whole empty state, a whole error).

**Runtime loop**: if a generated text fails, regenerate once with a
positive hint ("use a number and a named person; plain words"). If it
still fails, rewrite only the flagged span with a cheap model, or accept it
and log the miss. Never loop more than that.

**Eval metric**: "AI-ism rate" = share of outputs with at least one hit of
weight 2 or more, plus hits per 1,000 words, by category, model and role.
Calibrate against a small sample of human writing (for example a few dozen
real product pitches and comments, stored as fixtures) and set the
pass line near the human 10th percentile, not at zero. Humans use some of
these words too.
