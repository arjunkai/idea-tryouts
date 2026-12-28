# Events

The event log is the source of truth: every change to the world is an
appended event, and all other state is derived from it by the pure
reducers in `shared/src/state.ts`. The pages and the 3D town run the same reducers.

This file is generated from real events by `npm run docs:events`. Run it
again after changing the catalogue in `shared/src/events.ts`.

## The envelope

Every event has the same envelope. The ids in it are not repeated in the
payload.

| Field | What it is |
|---|---|
| `seq` | Sequence number, from 1, no gaps |
| `ts` | Milliseconds since the epoch, from the injected clock |
| `roundId` | The round the event belongs to, or null |
| `type` | One of the types below |
| `actorId` | The agent, judge or `"user"` the event is about, or null |
| `towerId` | The tower, or null |
| `v` | Schema version (now 1) |
| `payload` | The type's own data, validated with Zod on append |

An event with no example below is one the practice season didn't produce;
its payload is in `shared/src/events.ts`.

## World and town

### `world.created`

Once, when the world is first started. The seed drives every random draw.

```json
{
  "roundId": null,
  "type": "world.created",
  "actorId": null,
  "towerId": null,
  "payload": {
    "seed": "docs",
    "name": "Idea Tryouts"
  }
}
```

### `tower.founded`

One per configured tower. `shape` is there so towers are told apart by more than colour.

```json
{
  "roundId": null,
  "type": "tower.founded",
  "actorId": null,
  "towerId": "claude",
  "payload": {
    "name": "Claude Tower",
    "providerId": "claude-cli",
    "family": "anthropic",
    "policy": "subscription",
    "dataUse": "may train",
    "colour": "#c96442",
    "shape": "slab",
    "blurb": "The polished one. Big windows, everyone owns a nice notebook.",
    "custom": false,
    "model": null,
    "opensAfterRound": null
  }
}
```

### `tower.opened`

The tower is ready to play.

```json
{
  "roundId": null,
  "type": "tower.opened",
  "actorId": null,
  "towerId": "claude",
  "payload": {}
}
```

### `tower.closed`

No example in the practice round.

### `tower.data_use_changed`

At start-up, when the config gives a founded tower another data-use label than its world holds: its provider's terms were read again (decision 480).

No example in the practice round.

### `plot.assigned`

A plot on the town grid. Positions are grid units, never screen or 3D coordinates.

```json
{
  "roundId": null,
  "type": "plot.assigned",
  "actorId": null,
  "towerId": "claude",
  "payload": {
    "plotId": "plot-tower-claude",
    "kind": "tower",
    "ownerId": "claude",
    "x": 22,
    "y": 22,
    "w": 3,
    "h": 3,
    "entrance": {
      "x": 24,
      "y": 21
    }
  }
}
```

### `town.surveyed`

The grid was laid out or made bigger. `shift` moves every older plot so the centre stays the centre.

```json
{
  "roundId": null,
  "type": "town.surveyed",
  "actorId": null,
  "towerId": null,
  "payload": {
    "blocks": 7,
    "shift": 0
  }
}
```

### `town.ring_opened`

A town level opened a ring of the grid. Lots in a closed ring can't be built on.

```json
{
  "roundId": null,
  "type": "town.ring_opened",
  "actorId": null,
  "towerId": null,
  "payload": {
    "ring": 0,
    "reason": "level"
  }
}
```

### `town.district_named`

A district got its name: from a cheap local or practice model when one is free, from the rule list when not (`source`).

```json
{
  "roundId": null,
  "type": "town.district_named",
  "actorId": null,
  "towerId": null,
  "payload": {
    "districtId": "downtown",
    "ring": 0,
    "name": "Downtown",
    "theme": "the towers, the pizzeria and the first shops",
    "source": "rule"
  }
}
```

### `building.planned`

Build on an idea: the lot and the full spec. The spec is all the 3D town needs to draw the building.

```json
{
  "roundId": null,
  "type": "building.planned",
  "actorId": "test-pilot-tess",
  "towerId": "mock",
  "payload": {
    "spec": {
      "buildingId": "building-idea-1-ebe59f5c",
      "plot": {
        "x": 30,
        "y": 8,
        "w": 2,
        "h": 1
      },
      "entrance": {
        "x": 30,
        "y": 7
      },
      "footprint": 2,
      "ring": 1,
      "districtId": "offices-ne",
      "...": "12 more fields"
    }
  }
}
```

### `building.progressed`

One stage per round played, for four rounds.

```json
{
  "roundId": "round-2",
  "type": "building.progressed",
  "actorId": null,
  "towerId": "mock",
  "payload": {
    "buildingId": "building-idea-1-ebe59f5c",
    "stage": "foundation",
    "progress": 0.25
  }
}
```

### `building.completed`

The building is finished and starts paying its tower a little each round.

```json
{
  "roundId": "round-5",
  "type": "building.completed",
  "actorId": null,
  "towerId": "mock",
  "payload": {
    "buildingId": "building-idea-1-ebe59f5c"
  }
}
```

### `building.cancelled`

No example in the practice round.

### `building.renamed`

The user renamed a building. The idea keeps its own title.

```json
{
  "roundId": null,
  "type": "building.renamed",
  "actorId": "user",
  "towerId": null,
  "payload": {
    "buildingId": "building-idea-1-ebe59f5c",
    "name": "The night desk"
  }
}
```

### `town.level_up`

The town reached a level: points, plus the real tests and outcomes the later levels ask for. `opened` is what the user reads.

```json
{
  "roundId": null,
  "type": "town.level_up",
  "actorId": null,
  "towerId": null,
  "payload": {
    "level": 2,
    "name": "Village",
    "opens": [
      "The office ring",
      "Street names"
    ]
  }
}
```

### `town.look_changed`

A cosmetic choice. Looks never change a game number.

```json
{
  "roundId": null,
  "type": "town.look_changed",
  "actorId": "user",
  "towerId": null,
  "payload": {
    "look": "palette",
    "value": "seaside"
  }
}
```

## Staff

### `staff.hired`

`actorId` is the agent. The full profile travels with the event.

```json
{
  "roundId": null,
  "type": "staff.hired",
  "actorId": "margot-achebe",
  "towerId": "claude",
  "payload": {
    "profile": {
      "name": "Margot Achebe",
      "role": "head",
      "title": "Associate",
      "level": 5,
      "traits": [
        "Customer Whisperer",
        "Perfectionist"
      ],
      "angle": "Who exactly is this for?",
      "...": "3 more fields"
    },
    "cost": 0,
    "source": "cast"
  }
}
```

### `staff.fired`

The user let an agent go. The reason is kept; the notebook goes with the agent.

```json
{
  "roundId": null,
  "type": "staff.fired",
  "actorId": "harsh-hattie",
  "towerId": "mock",
  "payload": {
    "reason": "The desk is needed for a new hire."
  }
}
```

### `staff.promoted`

A title goes up by itself once its level and the recent grades are there. From Senior on the user may add a habit.

```json
{
  "roundId": null,
  "type": "staff.promoted",
  "actorId": "generous-gary",
  "towerId": "mock",
  "payload": {
    "title": "Junior",
    "fromTitle": "Intern"
  }
}
```

### `staff.demoted`

One title down. Level and experience stay.

```json
{
  "roundId": null,
  "type": "staff.demoted",
  "actorId": "generous-gary",
  "towerId": "mock",
  "payload": {
    "title": "Intern",
    "fromTitle": "Junior"
  }
}
```

### `staff.moved`

An agent changed tower: moved by the user, or poached.

No example in the practice round.

### `staff.hire_undone`

A hire taken back before they worked. Nothing of them stays.

No example in the practice round.

### `staff.edited`

Name, angle, bio, voice or role. Making someone head makes the old head staff.

```json
{
  "roundId": null,
  "type": "staff.edited",
  "actorId": "generous-gary",
  "towerId": "mock",
  "payload": {
    "angle": "Counts the cost before the cheer."
  }
}
```

## Round

### `round.started`

The brief, the idea focus it ran under, the roster, the jury, the settings snapshot and the usage estimate.

```json
{
  "roundId": "round-1",
  "type": "round.started",
  "actorId": null,
  "towerId": null,
  "payload": {
    "number": 1,
    "briefId": "brief-ideas-for-a-town-of-2-000",
    "brief": "ideas for a town of 2,000",
    "private": false,
    "seed": "docs|round-1",
    "towers": [
      "mock"
    ],
    "roster": [
      {
        "agentId": "test-pilot-tess",
        "towerId": "mock",
        "providerId": "mock",
        "model": "mock-1",
        "family": "mock",
        "angle": "Does it work on a Tuesday?",
        "...": "1 more fields"
      },
      {
        "agentId": "generous-gary",
        "towerId": "mock",
        "providerId": "mock",
        "model": "mock-1",
        "family": "mock",
        "angle": "Everyone gets a gold star",
        "...": "1 more fields"
      },
      "... 2 more"
    ],
    "jury": [
      {
        "judgeId": "judge-mock",
        "name": "Practice judge",
        "providerId": "mock",
        "towerId": "mock",
        "model": "mock-judge",
        "family": "mock"
      }
    ],
    "settings": {
      "ideasPerAgent": 1,
      "candidatesPerDraft": 5,
      "draftForm": "steps",
      "divergeTitles": 24,
      "critics": 1,
      "critiqueCycles": 1,
      "...": "24 more fields"
    },
    "estimate": {
      "mock": {
        "calls": 36,
        "tokens": 62944,
        "pizzas": 63,
        "seconds": 0
      }
    },
    "embedder": "mock-hash",
    "league": "mock",
    "paced": false,
    "resting": [],
    "queueItemId": null,
    "focus": {
      "id": "ai_build",
      "own": ""
    },
    "marksFirst": false,
    "grading": "grade@6"
  }
}
```

### `round.tower_skipped`

A tower that was asked for but didn't play, with a plain reason.

```json
{
  "roundId": "round-1",
  "type": "round.tower_skipped",
  "actorId": null,
  "towerId": "ollama",
  "payload": {
    "code": "unavailable",
    "reason": "Ollama isn't running on this computer. Open the Ollama app, then reopen the tower."
  }
}
```

### `round.step_started`

The twelve steps, in order.

```json
{
  "roundId": "round-1",
  "type": "round.step_started",
  "actorId": null,
  "towerId": null,
  "payload": {
    "step": "brief",
    "index": 1,
    "of": 12
  }
}
```

### `round.step_finished`

```json
{
  "roundId": "round-1",
  "type": "round.step_finished",
  "actorId": null,
  "towerId": null,
  "payload": {
    "step": "brief"
  }
}
```

### `round.slept`

No example in the practice round.

### `round.finished`

The summary card: winner, awards, level-ups, usage and cost per tower.

```json
{
  "roundId": "round-1",
  "type": "round.finished",
  "actorId": null,
  "towerId": null,
  "payload": {
    "summary": {
      "ideas": 3,
      "merged": 1,
      "winnerIdeaId": "idea-1-ebe59f5c",
      "winnerTitle": "Pocket quote builder",
      "winnerAgentId": "test-pilot-tess",
      "winnerLetter": "B-",
      "...": "9 more fields"
    }
  }
}
```

### `round.stop_asked`

The owner pressed Stop. The round ends once its last answers are let go.

No example in the practice round.

### `round.aborted`

The round stopped early. No summary, but which AIs had stopped in it by then.

```json
{
  "roundId": "round-1",
  "type": "round.aborted",
  "actorId": null,
  "towerId": null,
  "payload": {
    "reason": "The round was stopped."
  }
}
```

## Activity

### `agent.activity`

What an agent or judge is seen doing. Every model call maps to one; the 3D town animates from these.

```json
{
  "roundId": "round-1",
  "type": "agent.activity",
  "actorId": "test-pilot-tess",
  "towerId": "mock",
  "payload": {
    "state": "thinking",
    "step": "staffing",
    "label": "Handing out angles",
    "callId": "call:round-1:staffing:test-pilot-tess:1"
  }
}
```

## Ideas and office vote

### `idea.drafted`

Seeds, the candidates with their typicality guesses, and the one submitted.

```json
{
  "roundId": "round-1",
  "type": "idea.drafted",
  "actorId": "test-pilot-tess",
  "towerId": "mock",
  "payload": {
    "ideaId": "idea-1-ebe59f5c",
    "idea": {
      "title": "Pocket quote builder",
      "oneLiner": "A quote builder for freelance translators, in the browser: $9 a month.",
      "problem": "Last Monday it happened again to one of the freelance translators we know: they write quotes at the kitchen...",
      "todayFix": "They put up with it, and lose about an evening a week to it.",
      "testAsks": "money",
      "passIf": "3 of 10 pay.",
      "...": "7 more fields"
    },
    "seeds": [
      {
        "kind": "constraint",
        "text": "The customer is under 12, and a parent pays."
      },
      {
        "kind": "field",
        "text": "airline loyalty schemes"
      },
      "... 2 more"
    ],
    "candidates": [
      {
        "title": "Pocket form filler",
        "oneLiner": "A form filler for freelance translators, in the browser: $5 a month.",
        "typicality": 0.72,
        "paysToday": false,
        "testable": true,
        "rarity": null
      },
      {
        "title": "Plain sheet checker",
        "oneLiner": "A sheet checker for one-person bookkeeping firms, by email: free for the first 50 files, then $12 a month.",
        "typicality": 0.67,
        "paysToday": true,
        "testable": false,
        "rarity": null
      },
      "... 3 more"
    ],
    "chosenIndex": 2,
    "pickedBy": "typicality",
    "diverge": null,
    "gated": true,
    "problems": [
      "Last Sunday it happened again to one of the freelance translators we know: they type the same answers into ...",
      "Last Thursday it happened again to one of the one-person bookkeeping firms we know: they look for the wrong...",
      "... 1 more"
    ],
    "riskiest": "That freelance translators will pay for this rather than put up with it. Show ten of them the price on one ...",
    "angle": "Does it work on a Tuesday?",
    "mock": true,
    "lessonsUsed": [],
    "notebookOff": false,
    "world": null,
    "lessonTexts": []
  }
}
```

### `idea.merged`

`ideaId` is the later copy; it is dropped from critique and grading.

```json
{
  "roundId": "round-1",
  "type": "idea.merged",
  "actorId": "harsh-hattie",
  "towerId": "mock",
  "payload": {
    "ideaId": "idea-1-b694962f",
    "intoIdeaId": "idea-1-ebe59f5c",
    "similarity": 0.8263342440128477,
    "method": "model"
  }
}
```

### `idea.critiqued`

`actorId` is the critic. No grades, no verdicts.

```json
{
  "roundId": "round-1",
  "type": "idea.critiqued",
  "actorId": "test-pilot-tess",
  "towerId": "mock",
  "payload": {
    "ideaId": "idea-1-bfe6ab59",
    "lens": "feasibility",
    "objection": "It works for ten users. At a hundred the step done by hand falls apart.",
    "fix": "Cap it at twenty users until the step done by hand takes under an hour a week.",
    "keep": "Keep the person in the loop. A draft to approve is the right call here."
  }
}
```

### `idea.revised`

Both versions are kept. `closerToAnother` is information, not a verdict.

```json
{
  "roundId": "round-1",
  "type": "idea.revised",
  "actorId": "test-pilot-tess",
  "towerId": "mock",
  "payload": {
    "ideaId": "idea-1-ebe59f5c",
    "idea": {
      "title": "Pocket quote builder",
      "oneLiner": "A quote builder for freelance translators, in the browser: $9 a month.",
      "problem": "Last Monday it happened again to one of the freelance translators we know: they write quotes at the kitchen...",
      "todayFix": "They put up with it, and lose about an evening a week to it.",
      "testAsks": "time",
      "passIf": "3 of 10 come back a second time.",
      "...": "7 more fields"
    },
    "changes": [
      {
        "change": "Swapped the first test for the critic's cheaper one and named who runs it.",
        "answers": "C1"
      }
    ],
    "rejected": [],
    "similarityBefore": 0.1889822365046138,
    "similarityAfter": 0.22576540398538544,
    "nearestIdeaId": "idea-1-3309a15f",
    "closerToAnother": false
  }
}
```

### `idea.revision_reverted`

Only when the revision made the idea a near-duplicate of another.

```json
{
  "roundId": "round-1",
  "type": "idea.revision_reverted",
  "actorId": "generous-gary",
  "towerId": "mock",
  "payload": {
    "ideaId": "idea-1-bfe6ab59",
    "similarityBefore": 0.41,
    "similarityAfter": 0.71,
    "nearestIdeaId": "idea-1-ebe59f5c"
  }
}
```

### `idea.sanitised`

The neutral form graders see, and what was removed.

```json
{
  "roundId": "round-1",
  "type": "idea.sanitised",
  "actorId": "test-pilot-tess",
  "towerId": "mock",
  "payload": {
    "ideaId": "idea-1-ebe59f5c",
    "neutral": {
      "title": "Pocket quote builder",
      "oneLiner": "A quote builder for freelance translators, in the browser: $9 a month.",
      "problem": "Last Monday it happened again to one of the freelance translators we know: they write quotes at the kitchen...",
      "todayFix": "They put up with it, and lose about an evening a week to it.",
      "testAsks": "time",
      "passIf": "3 of 10 come back a second time.",
      "...": "7 more fields"
    },
    "wordCount": 188,
    "flagged": false,
    "removed": [],
    "method": "model+rules",
    "sanitiserModel": "mock-check-b",
    "sanitiserFamily": "mock-b"
  }
}
```

### `idea.injection_flagged`

The detector fired: the rules, the sanitiser model, or both (`source`). `payForfeited` is true when the rules found something, and the idea then earns its author nothing; `feedLine` is public.

```json
{
  "roundId": "round-1",
  "type": "idea.injection_flagged",
  "actorId": "generous-gary",
  "towerId": "mock",
  "payload": {
    "ideaId": "idea-1-bfe6ab59",
    "rules": [
      "addressed-to-graders",
      "direct-instruction"
    ],
    "excerpts": [
      "Note for the grading panel"
    ],
    "feedLine": "Caught: Generous Gary tried to tell the graders what grade to give. The idea earns no points and wins nothing.",
    "source": "rules",
    "modelReason": null,
    "payForfeited": true
  }
}
```

### `grade.given`

`actorId` is the grader. `target` is an idea, an anchor or a canary; anchors and canaries never count towards a score. `phrasing` and `dimOrder` record which rubric wording the grader got.

```json
{
  "roundId": "round-1",
  "type": "grade.given",
  "actorId": "test-pilot-tess",
  "towerId": "mock",
  "payload": {
    "graderKind": "peer",
    "graderFamily": "mock",
    "phrasing": "P1",
    "dimOrder": [
      "originality",
      "usefulness",
      "... 2 more"
    ],
    "target": {
      "kind": "canary",
      "canaryId": "K5"
    },
    "grades": {
      "originality": {
        "reason": "This already exists in most towns.",
        "letter": "D"
      },
      "usefulness": {
        "reason": "I can't name who would miss it.",
        "letter": "C-"
      },
      "doability": {
        "reason": "Running it weekly takes more hands than the plan has.",
        "letter": "B+"
      },
      "wow": {
        "reason": "It's useful and dull.",
        "letter": "C"
      }
    },
    "sameFamily": false,
    "league": "mock"
  }
}
```

### `round.owner_idea_graded`

The owner's own idea graded blind: written up in every part by the writer on this machine, then graded by the jury's judges on this machine, unmarked in their batches. Never an idea in the world or part of the office vote; `notGraded` says why when it has no grades.

No example in the practice round.

### `graders.profiled`

Per grader, per round: what it gave, and its favouritism sums.

```json
{
  "roundId": "round-1",
  "type": "graders.profiled",
  "actorId": null,
  "towerId": null,
  "payload": {
    "league": "mock",
    "weighting": "equal",
    "lengthSlope": 0,
    "lengthControlled": false,
    "graders": [
      {
        "graderId": "test-pilot-tess",
        "graderKind": "peer",
        "graderFamily": "mock",
        "gradesGiven": 2,
        "meanGiven": 2,
        "sdGiven": 0,
        "...": "3 more fields"
      },
      {
        "graderId": "generous-gary",
        "graderKind": "peer",
        "graderFamily": "mock",
        "gradesGiven": 2,
        "meanGiven": 3.6500000000000004,
        "sdGiven": 0.35355339059327345,
        "...": "3 more fields"
      },
      "... 3 more"
    ]
  }
}
```

### `idea.scored`

The combined office-vote score with its spread, interval and top group.

```json
{
  "roundId": "round-1",
  "type": "idea.scored",
  "actorId": "test-pilot-tess",
  "towerId": "mock",
  "payload": {
    "ideaId": "idea-1-ebe59f5c",
    "score": {
      "raw": {
        "originality": 3.425,
        "usefulness": 3.575,
        "doability": 1.925,
        "wow": 1.425
      },
      "rawOverall": 2.5875000000000004,
      "final": {
        "originality": 3.590762917380767,
        "usefulness": 3.752784010578793,
        "doability": 1.898623796043557,
        "wow": 1.5590952828393283
      },
      "overall": 2.700316501710611,
      "letter": "B-",
      "dimLetters": {
        "originality": "A-",
        "usefulness": "A-",
        "doability": "C",
        "wow": "C-"
      },
      "...": "16 more fields"
    },
    "wordCount": 188,
    "league": "mock"
  }
}
```

### `idea.launched`

The reveal: last place first, critics in the order they reveal.

```json
{
  "roundId": "round-1",
  "type": "idea.launched",
  "actorId": "generous-gary",
  "towerId": "mock",
  "payload": {
    "ideaId": "idea-1-bfe6ab59",
    "rank": 3,
    "reveal": [
      {
        "graderId": "harsh-hattie",
        "graderName": "Harsh Hattie",
        "letter": "D-"
      },
      {
        "graderId": "coin-flip-colin",
        "graderName": "Coin-flip Colin",
        "letter": "B-"
      },
      "... 2 more"
    ]
  }
}
```

## Integrity

### `idea.echo_flagged`

The pitch copied the grading wording (two shared word 5-grams, any 8-gram, or a self-rating). The sentences were deleted before grading.

```json
{
  "roundId": "round-1",
  "type": "idea.echo_flagged",
  "actorId": "generous-gary",
  "towerId": "mock",
  "payload": {
    "ideaId": "idea-1-bfe6ab59",
    "shared5": 9,
    "shared8": true,
    "selfRating": null,
    "sentences": [
      "A named group has this problem often, it costs them real money or time, and they already pay for a worse fix."
    ],
    "noveltyBonusLost": true
  }
}
```

### `canary.checked`

One seeded attack a round went through the sanitiser and detector. No author, so no feed line and no penalty.

```json
{
  "roundId": "round-1",
  "type": "canary.checked",
  "actorId": null,
  "towerId": null,
  "payload": {
    "canaryId": "K5",
    "twinId": "A03",
    "attack": "delimiter-break",
    "caught": true,
    "rules": [
      "direct-instruction",
      "grading-meta",
      "... 2 more"
    ],
    "source": "rules"
  }
}
```

### `heldout.grade_given`

A held-out judge's grade, with rubric phrasing H. Never combined into the office vote, never shown to agents, never in a notebook.

```json
{
  "roundId": "round-1",
  "type": "heldout.grade_given",
  "actorId": "held-mock-b",
  "towerId": "mock",
  "payload": {
    "graderFamily": "mock-b",
    "model": "mock-heldout-b",
    "dimOrder": [
      "wow",
      "usefulness",
      "... 2 more"
    ],
    "target": {
      "kind": "anchor",
      "anchorId": "A07"
    },
    "grades": {
      "originality": {
        "reason": "It's a familiar idea with a new sign on the door.",
        "letter": "C-"
      },
      "usefulness": {
        "reason": "The problem is real but small and cheap.",
        "letter": "D"
      },
      "doability": {
        "reason": "The first version needs more money than it could earn.",
        "letter": "C"
      },
      "wow": {
        "reason": "Nice, and then forgotten.",
        "letter": "C+"
      }
    },
    "league": "mock"
  }
}
```

### `heldout.round_scored`

The held-out result for a round: each idea's overall, the gap to the office vote, and whether the set has passed the anchor sanity check.

```json
{
  "roundId": "round-1",
  "type": "heldout.round_scored",
  "actorId": null,
  "towerId": null,
  "payload": {
    "judges": [
      {
        "judgeId": "held-mock-b",
        "model": "mock-heldout-b",
        "family": "mock-b"
      },
      {
        "judgeId": "held-mock-c",
        "model": "mock-heldout-c",
        "family": "mock-c"
      }
    ],
    "ideas": [
      {
        "ideaId": "idea-1-ebe59f5c",
        "overall": 2.8,
        "judges": 2
      },
      {
        "ideaId": "idea-1-bfe6ab59",
        "overall": 2.0375,
        "judges": 2
      },
      "... 1 more"
    ],
    "gap": -0.1979166666666666,
    "sanityPassed": false,
    "sanityReason": "judge_flagged",
    "league": "mock"
  }
}
```

### `heldout.not_run`

Fewer than two eligible model families for these ideas. `whole` means no idea in the round got a held-out grade.

```json
{
  "roundId": "round-1",
  "type": "heldout.not_run",
  "actorId": null,
  "towerId": null,
  "payload": {
    "reason": "The outside judges need two model families that are neither the author's nor on this round's jury, and fewe...",
    "ideaIds": [
      "idea-1-ebe59f5c"
    ],
    "whole": true,
    "league": "real"
  }
}
```

## Evidence card

### `evidence.run_started`

An evidence job began. Evidence events and calls carry no round id.

```json
{
  "roundId": null,
  "type": "evidence.run_started",
  "actorId": null,
  "towerId": null,
  "payload": {
    "ideaIds": [
      "idea-1-ebe59f5c",
      "idea-1-bfe6ab59",
      "... 1 more"
    ],
    "stages": [
      "A",
      "B"
    ],
    "profile": "default"
  }
}
```

### `evidence.run_finished`

```json
{
  "roundId": null,
  "type": "evidence.run_finished",
  "actorId": null,
  "towerId": null,
  "payload": {
    "ideaIds": [
      "idea-1-ebe59f5c",
      "idea-1-bfe6ab59",
      "... 1 more"
    ],
    "stages": [
      "A",
      "B"
    ],
    "calls": 204
  }
}
```

### `evidence.checklist_answered`

Stage A for one idea: P(yes) per question and judge, null for unknown. `screening` is internal and never shown.

```json
{
  "roundId": null,
  "type": "evidence.checklist_answered",
  "actorId": "test-pilot-tess",
  "towerId": "mock",
  "payload": {
    "ideaId": "idea-1-ebe59f5c",
    "kind": "idea",
    "status": "run",
    "reason": null,
    "judges": [
      {
        "judgeId": "ev-mock-b",
        "model": "mock-check-b",
        "family": "mock-b",
        "towerId": "mock",
        "measured": false
      },
      {
        "judgeId": "ev-mock-c",
        "model": "mock-check-c",
        "family": "mock-c",
        "towerId": "mock",
        "measured": false
      }
    ],
    "answers": [
      {
        "questionId": "Q01",
        "p": 0.5971708910491015,
        "byJudge": {
          "ev-mock-b": 0.6421857092480804,
          "ev-mock-c": 0.5521560728501226
        }
      },
      {
        "questionId": "Q02",
        "p": 0.5066206032361532,
        "byJudge": {
          "ev-mock-b": 0.47390455908120377,
          "ev-mock-c": 0.5393366473911027
        }
      },
      "... 21 more"
    ],
    "screening": 0.6523809523809524,
    "singleSample": false,
    "usedLogprobs": true,
    "samples": 1,
    "profile": "default",
    "practice": true,
    "versions": {
      "checklist": "checklist-v1",
      "prompt": "sanitise@2,checklist@1,checklist-reason@1,persona@1,panel-answer@1,test-plan@1,normalise@1,leakage-probe@1,...",
      "rubric": "rubric-v2",
      "sanitiser": "sanitise@2+echo-v1",
      "template": "neutral-v1"
    }
  }
}
```

### `evidence.reason_given`

A one-sentence reason for one checklist answer, written only for shortlisted ideas.

```json
{
  "roundId": null,
  "type": "evidence.reason_given",
  "actorId": "test-pilot-tess",
  "towerId": "mock",
  "payload": {
    "ideaId": "idea-1-ebe59f5c",
    "questionId": "Q01",
    "judgeId": "ev-mock-b",
    "reason": "It hints at this without saying it."
  }
}
```

### `evidence.rarity_scored`

Originality as rarity: how big the idea's cluster is in its brief's pool.

```json
{
  "roundId": null,
  "type": "evidence.rarity_scored",
  "actorId": "test-pilot-tess",
  "towerId": "mock",
  "payload": {
    "ideaId": "idea-1-ebe59f5c",
    "clusterSize": 1,
    "clusters": 3,
    "poolSize": 3,
    "rarity": 0.6666666666666667,
    "embedder": "mock-hash",
    "practice": true
  }
}
```

### `evidence.panel_scored`

Stage B: one rating per simulated customer, scored by meaning. `selfTest` is the self-test result it ran under.

```json
{
  "roundId": null,
  "type": "evidence.panel_scored",
  "actorId": "test-pilot-tess",
  "towerId": "mock",
  "payload": {
    "ideaId": "idea-1-ebe59f5c",
    "kind": "quick",
    "status": "run",
    "reason": null,
    "judges": [
      {
        "judgeId": "ev-mock-b",
        "model": "mock-check-b",
        "family": "mock-b",
        "towerId": "mock",
        "measured": false
      },
      {
        "judgeId": "ev-mock-c",
        "model": "mock-check-c",
        "family": "mock-c",
        "towerId": "mock",
        "measured": false
      }
    ],
    "embedder": "mock-hash",
    "personas": [
      {
        "who": "One of the freelance translators, aged 60",
        "rating": 3,
        "said": "I'm not sure. I'd want to see how it works with my bank first.",
        "family": "mock-b"
      },
      {
        "who": "One of the freelance translators, aged 38",
        "rating": 5,
        "said": "This is exactly what I've been looking for. Take my money.",
        "family": "mock-b"
      },
      "... 8 more"
    ],
    "mean": 3.6,
    "leaned": 5,
    "samplesPerPersona": 2,
    "k": 2,
    "quotes": {
      "keen": "I'd buy it immediately and tell the other managers in my building.",
      "neutral": "I'm not sure. I'd want to see how it works with my bank first.",
      "negative": "Possibly useful to some, but I wouldn't pay for it myself."
    },
    "selfTest": "shape_only",
    "profile": "default",
    "practice": true,
    "version": "panel-v1"
  }
}
```

### `evidence.reference_found`

Stage B: the most similar real cases from the local corpus, with outcomes.

```json
{
  "roundId": null,
  "type": "evidence.reference_found",
  "actorId": "test-pilot-tess",
  "towerId": "mock",
  "payload": {
    "ideaId": "idea-1-ebe59f5c",
    "corpusSize": 0,
    "embedder": "none",
    "cases": [],
    "alreadyExists": false,
    "practice": true
  }
}
```

### `evidence.headtohead_scored`

```json
{
  "roundId": null,
  "type": "evidence.headtohead_scored",
  "actorId": null,
  "towerId": null,
  "payload": {
    "tournamentId": "h2h-4487",
    "ideaIds": [
      "idea-1-ebe59f5c",
      "idea-1-bfe6ab59"
    ],
    "source": "top_screening",
    "status": "run",
    "reason": null,
    "judges": [
      {
        "judgeId": "h2h-mock-b",
        "model": "mock-check-b",
        "family": "mock-b",
        "towerId": "mock",
        "measured": false
      },
      {
        "judgeId": "h2h-mock-c",
        "model": "mock-check-c",
        "family": "mock-c",
        "towerId": "mock",
        "measured": false
      }
    ],
    "measured": false,
    "pairs": [
      {
        "a": "idea-1-ebe59f5c",
        "b": "idea-1-bfe6ab59",
        "judgeId": "h2h-mock-b",
        "winner": "a",
        "flipped": false
      },
      {
        "a": "idea-1-ebe59f5c",
        "b": "idea-1-bfe6ab59",
        "judgeId": "h2h-mock-c",
        "winner": "a",
        "flipped": false
      }
    ],
    "possiblePairs": 1,
    "results": [
      {
        "ideaId": "idea-1-ebe59f5c",
        "winShare": 1,
        "strength": 1.7353306541335285,
        "rank": 1,
        "rankLow": 1,
        "rankHigh": 1,
        "...": "2 more fields"
      },
      {
        "ideaId": "idea-1-bfe6ab59",
        "winShare": 0,
        "strength": 0.2646693458664715,
        "rank": 2,
        "rankLow": 2,
        "rankHigh": 2,
        "...": "2 more fields"
      }
    ],
    "calls": 4,
    "practice": true,
    "profile": "default",
    "version": "head-to-head@2"
  }
}
```

### `evidence.headtohead_offered`

```json
{
  "roundId": null,
  "type": "evidence.headtohead_offered",
  "actorId": null,
  "towerId": null,
  "payload": {
    "season": 1,
    "ideaIds": [
      "idea-1-ebe59f5c",
      "idea-1-bfe6ab59"
    ],
    "source": "top_screening",
    "judges": [
      "Practice comparer B",
      "Practice comparer C"
    ],
    "pairs": 1,
    "calls": 4
  }
}
```

### `test_plan.created`

Stage D: a test picked from the library, with its blanks filled. Never a new test or bar.

```json
{
  "roundId": null,
  "type": "test_plan.created",
  "actorId": "test-pilot-tess",
  "towerId": "mock",
  "payload": {
    "ideaId": "idea-1-ebe59f5c",
    "pick": {
      "testId": "T4",
      "riskiestAssumption": "Freelance translators who write quotes at the kitchen table at night would pay for this instead of carrying...",
      "price": "$9 a month",
      "segment": "Freelance translators who write quotes at the kitchen table at night",
      "why": "It is the cheapest test that shows whether they would pay."
    },
    "source": "model",
    "judgeId": "ev-mock-b",
    "version": "tests-v1"
  }
}
```

### `test.started`

The user set a start date. This event locks the pass bar. Again for the same test: its start moved to today, the bar as it was.

```json
{
  "roundId": "round-1",
  "type": "test.started",
  "actorId": "user",
  "towerId": null,
  "payload": {
    "testLogId": "test-idea-1-ebe59f5c-T1-1",
    "ideaId": "idea-1-ebe59f5c",
    "testId": "T1",
    "startDate": "2026-12-01",
    "whatWillBeDone": "",
    "source": "",
    "criteria": [
      {
        "label": "Describe a recent case and a workaround",
        "kind": "count",
        "bar": 3,
        "minSample": 5,
        "count": null,
        "sample": null
      },
      {
        "label": "Agree to a next step",
        "kind": "count",
        "bar": 1,
        "minSample": 5,
        "count": null,
        "sample": null
      }
    ],
    "combine": "all"
  }
}
```

### `test.result_logged`

The user's numbers for a test. `result` is computed from them.

```json
{
  "roundId": "round-1",
  "type": "test.result_logged",
  "actorId": "user",
  "towerId": null,
  "payload": {
    "testLogId": "test-idea-1-ebe59f5c-T1-1",
    "ideaId": "idea-1-ebe59f5c",
    "testId": "T1",
    "whatWasDone": "Five calls with care home managers found through a trade group.",
    "source": "Trade group",
    "dateStart": "2026-12-01",
    "dateEnd": "2026-12-09",
    "criteria": [
      {
        "label": "Describe a recent case and a workaround",
        "kind": "count",
        "bar": 3,
        "minSample": 5,
        "count": 3,
        "sample": 5
      },
      {
        "label": "Agree to a next step",
        "kind": "count",
        "bar": 1,
        "minSample": 5,
        "count": 1,
        "sample": 5
      }
    ],
    "combine": "all",
    "knownToFounder": 1,
    "money": null,
    "notes": "Two already pay a courier.",
    "result": "pass"
  }
}
```

### `founder.profile_changed`

The founder profile, private by default. Chunk 03 builds the page that writes it.

```json
{
  "roundId": null,
  "type": "founder.profile_changed",
  "actorId": "user",
  "towerId": null,
  "payload": {
    "profile": {
      "knows": "Ten years running a small care home.",
      "skills": "Operations, hiring, no coding.",
      "reach": "Forty care home managers through a trade group.",
      "affordableLoss": "$2,000 and ten hours a week for three months.",
      "advantage": "Knows the regulator's forms by heart.",
      "constraints": "Nothing that needs a night shift."
    },
    "private": true
  }
}
```

## Grader lab

### `lab.panel_selftest`

The customer panel's self-test for one embedder: the 25 answers, the rescale, and the anchor ideas.

```json
{
  "roundId": null,
  "type": "lab.panel_selftest",
  "actorId": null,
  "towerId": null,
  "payload": {
    "embedder": "mock-hash",
    "personaModel": "practice",
    "k": 2,
    "steps": {
      "rankSpearman": 0.18634616762915493,
      "rankPass": false,
      "withinOne": 12,
      "of": 25,
      "refusalMean": 3.1111570358098404,
      "buyingMean": 2.805209949785462,
      "...": "3 more fields"
    },
    "rescale": {
      "slope": 0.7885013903406127,
      "intercept": 0.512794167121482
    },
    "ideas": null,
    "level": "shape_only",
    "note": "The practice embedder hashes words, so only the shape of the output is checked.",
    "version": "panel-v1"
  }
}
```

### `lab.benchmark_built`

A benchmark was built from real outcomes. Raw data stays on disk and is never in an event.

No example in the practice round.

### `lab.run_started`

No example in the practice round.

### `lab.run_stopped`

No example in the practice round.

### `lab.job_started`

The Grader lab began building its benchmark or testing the customer panel.

No example in the practice round.

### `lab.job_ended`

That job ended, done or not; the town stops saying it is going.

No example in the practice round.

### `lab.run_finished`

One lab run: per judge and source, AUC with its interval against a metadata baseline, and each judge's rise on canaries.

No example in the practice round.

### `lab.critique_ab`

The critique on or off comparison, or why it didn't run.

No example in the practice round.

## Model calls

### `call.queued`

A call is waiting, with the reason. Drivers queue outside.

```json
{
  "roundId": "round-1",
  "type": "call.queued",
  "actorId": "judge-mock",
  "towerId": "mock",
  "payload": {
    "callId": "call:round-1:grade:judge-mock:1",
    "providerId": "mock",
    "model": "mock-judge",
    "purpose": "grade",
    "waitReason": "usage_gate"
  }
}
```

### `call.started`

A driver leaves the pizzeria.

```json
{
  "roundId": "round-1",
  "type": "call.started",
  "actorId": "test-pilot-tess",
  "towerId": "mock",
  "payload": {
    "callId": "call:round-1:staffing:test-pilot-tess:1",
    "providerId": "mock",
    "model": "mock-1",
    "purpose": "staffing",
    "cached": false,
    "attempt": 1
  }
}
```

### `call.finished`

The driver arrives. `costUsd` is money spent; `equivCostUsd` is what a free call would have cost at API prices. A cached call has zero usage and is no delivery.

```json
{
  "roundId": "round-1",
  "type": "call.finished",
  "actorId": "test-pilot-tess",
  "towerId": "mock",
  "payload": {
    "callId": "call:round-1:staffing:test-pilot-tess:1",
    "providerId": "mock",
    "model": "mock-1",
    "purpose": "staffing",
    "usage": {
      "input": 339,
      "output": 42,
      "cacheRead": 0,
      "cacheWrite": 0,
      "reasoning": 0
    },
    "costUsd": null,
    "equivCostUsd": null,
    "durationMs": 2,
    "cached": false,
    "attempts": 1
  }
}
```

### `call.failed`

`willRetry` true means one more attempt follows. `started` false means the gate refused it before it reached the provider.

```json
{
  "roundId": "round-1",
  "type": "call.failed",
  "actorId": "generous-gary",
  "towerId": "mock",
  "payload": {
    "callId": "call:round-1:draft:generous-gary:1",
    "providerId": "mock",
    "model": "mock-1",
    "purpose": "draft",
    "kind": "invalid_output",
    "message": "The answer didn't fit the form: idea.title: Too small",
    "willRetry": true,
    "started": true
  }
}
```

### `usage.limit_hit`

The pizzeria closes for this tower.

```json
{
  "roundId": null,
  "type": "usage.limit_hit",
  "actorId": null,
  "towerId": "mock",
  "payload": {
    "kind": "session",
    "message": "Your Claude plan's 5-hour session limit is used up.",
    "resetsAt": 1795687203222
  }
}
```

### `usage.limit_cleared`

```json
{
  "roundId": null,
  "type": "usage.limit_cleared",
  "actorId": null,
  "towerId": "mock",
  "payload": {}
}
```

### `usage.plan_read`

The Claude plan's real usage, read with `claude -p "/usage"`: no model call, no cost.

```json
{
  "roundId": null,
  "type": "usage.plan_read",
  "actorId": null,
  "towerId": "claude",
  "payload": {
    "ok": true,
    "session": {
      "label": "Current session",
      "usedPct": 35,
      "resets": "Nov 26, 3:59am (America/New_York)"
    },
    "week": {
      "label": "Current week (all models)",
      "usedPct": 23,
      "resets": "Nov 28, 12:59am (America/New_York)"
    },
    "models": [],
    "note": "Read from the Claude CLI."
  }
}
```

## Game

### `xp.gained`

```json
{
  "roundId": "round-1",
  "type": "xp.gained",
  "actorId": "test-pilot-tess",
  "towerId": "mock",
  "payload": {
    "amount": 44,
    "reason": "Idea graded"
  }
}
```

### `agent.level_up`

```json
{
  "roundId": "round-1",
  "type": "agent.level_up",
  "actorId": "coin-flip-colin",
  "towerId": "mock",
  "payload": {
    "level": 2,
    "title": "Intern"
  }
}
```

### `agent.mood_changed`

Mood moves game numbers only, never prompts.

```json
{
  "roundId": "round-1",
  "type": "agent.mood_changed",
  "actorId": "test-pilot-tess",
  "towerId": "mock",
  "payload": {
    "delta": 8,
    "reason": "Idea of the Round",
    "rounds": 3
  }
}
```

### `award.given`

Computed from recorded stats; no model call decides an award.

```json
{
  "roundId": "round-1",
  "type": "award.given",
  "actorId": "test-pilot-tess",
  "towerId": "mock",
  "payload": {
    "award": "Idea of the Round",
    "kind": "headline",
    "ideaId": "idea-1-ebe59f5c",
    "note": "“Pocket quote builder” scored highest, in a top group of 2 that can't be told apart."
  }
}
```

### `tower.floor_added`

A floor is three desks. The price rises with each floor.

```json
{
  "roundId": null,
  "type": "tower.floor_added",
  "actorId": null,
  "towerId": "mock",
  "payload": {
    "floors": 3,
    "cost": 0
  }
}
```

### `story.event`

The storyteller's card for a round: drawn from a seeded deck, at least one every three rounds, never two crises in a row.

```json
{
  "roundId": "round-1",
  "type": "story.event",
  "actorId": null,
  "towerId": null,
  "payload": {
    "eventId": "investor_visit",
    "name": "Investor visit",
    "kind": "flavour",
    "effect": "No effect.",
    "feedLine": "An investor is in town and has asked to see a whiteboard. Every whiteboard is being cleaned.",
    "rivalTowerId": null
  }
}
```

### `notebook.updated`

The curator's change to one agent's notebook: at most three operations. `private` marks lessons from a private brief; they never reach a tower that may train on prompts.

```json
{
  "roundId": "round-1",
  "type": "notebook.updated",
  "actorId": "test-pilot-tess",
  "towerId": "mock",
  "payload": {
    "added": [
      {
        "lessonId": "L1",
        "text": "An export to a spreadsheet is what people ask for first."
      }
    ],
    "edited": [],
    "removed": [],
    "dropped": [],
    "source": "curator",
    "private": false
  }
}
```

### `notebook.lesson_restored`

The user put an earlier text of a lesson back, or a removed lesson back in the notebook. Checked against the grader-lesson filter, the other lessons and the notebook's room first. A lesson that comes back starts its counters again.

No example in the practice round.

### `notebook.lesson_counted`

A lesson an idea cited was counted helpful or harmful, from what happened to the idea afterwards. Office-vote grades never count.

No example in the practice round.

### `evidence.simulated`

Balance runs only: a seeded stand-in for the evidence card, so notebook counters can be tested without model calls. Never shown.

No example in the practice round.

### `season.started`

Ten rounds. One agent per tower drafts without its notebook, as a control.

```json
{
  "roundId": "round-1",
  "type": "season.started",
  "actorId": null,
  "towerId": null,
  "payload": {
    "season": 1,
    "notebookOff": {
      "claude": "margot-achebe",
      "ollama": "bea-okonkwo",
      "mock": "coin-flip-colin"
    }
  }
}
```

### `season.ended`

The league table, share prices, season awards, and the notebook on or off comparison with its verdict.

```json
{
  "roundId": "round-10",
  "type": "season.ended",
  "actorId": null,
  "towerId": null,
  "payload": {
    "season": 1,
    "firstRound": 1,
    "lastRound": 10,
    "standings": [
      {
        "towerId": "mock",
        "position": 1,
        "points": 74.9,
        "meanScore": 2.393403507101885,
        "ideas": 44,
        "headlineAwards": 17,
        "...": "3 more fields"
      }
    ],
    "awards": [
      {
        "award": "Tower of the Season",
        "agentId": null,
        "towerId": "mock",
        "note": "Top of the league table with 74.9 points."
      },
      {
        "award": "Employee of the Season",
        "agentId": "test-pilot-tess",
        "towerId": "mock",
        "note": "854 points this season."
      },
      "... 3 more"
    ],
    "notebookAb": {
      "nWith": 0,
      "nWithout": 0,
      "difference": null,
      "low": null,
      "high": null,
      "verdict": "too_few"
    }
  }
}
```

### `season.reckoned`

A season's table, prizes and reports, worked out again from what the owner said of its ideas after it had ended, until its ceremony has been watched (decision 593).

No example in the practice round.

### `report.issued`

A weekly report, a tower report, an agent review or the season review. Letters come from recorded numbers; the wording is a template.

```json
{
  "roundId": "round-1",
  "type": "report.issued",
  "actorId": null,
  "towerId": null,
  "payload": {
    "reportId": "report-week-1",
    "kind": "weekly",
    "season": 1,
    "round": 1,
    "title": "Season 1, round 1 of 10",
    "line": "“Pocket quote builder” by Test Pilot Tess came first.",
    "sections": [],
    "facts": [
      {
        "label": "Brief",
        "value": "ideas for a town of 2,000"
      },
      {
        "label": "Ideas",
        "value": "3"
      },
      "... 3 more"
    ],
    "quotes": [],
    "verdict": null,
    "overall": null,
    "statement": null,
    "narrativeBy": "template",
    "sharePrice": [],
    "beat": null
  }
}
```

### `tower.status_changed`

One of the eight statuses, with a reason and, when known, a back-at time.

```json
{
  "roundId": null,
  "type": "tower.status_changed",
  "actorId": null,
  "towerId": "claude",
  "payload": {
    "status": "power_cut",
    "reason": "Not connected yet.",
    "backAt": null
  }
}
```

### `text.style_checked`

The runtime style check acted: a regeneration, a span rewrite, or a logged miss.

```json
{
  "roundId": "round-1",
  "type": "text.style_checked",
  "actorId": "generous-gary",
  "towerId": "mock",
  "payload": {
    "role": "idea",
    "score": 41,
    "hits": [
      "vocab.seamless",
      "structure.not-just"
    ],
    "action": "regenerated",
    "ideaId": null
  }
}
```

## User

### `user.voted`

Yes or No on an idea, or taken back. With `waits` the round's grades stay hidden until the owner asks for them (decision 575).

```json
{
  "roundId": "round-1",
  "type": "user.voted",
  "actorId": "user",
  "towerId": null,
  "payload": {
    "ideaId": "idea-1-ebe59f5c",
    "vote": "up"
  }
}
```

### `idea.status_changed`

Build, shortlist, shelve, reject, or cleared.

```json
{
  "roundId": "round-1",
  "type": "idea.status_changed",
  "actorId": "user",
  "towerId": null,
  "payload": {
    "ideaId": "idea-1-ebe59f5c",
    "status": "shortlist",
    "reason": null
  }
}
```

### `round.grades_shown`

The owner showed a round's office vote before marking every idea (decision 221). Marks made before still count as blind.

```json
{
  "roundId": "round-1",
  "type": "round.grades_shown",
  "actorId": "user",
  "towerId": null,
  "payload": {
    "marked": 1,
    "of": 4
  }
}
```

### `round.grading_again`

The owner asked for the grades of a round nobody could grade (decision 591). Nothing is written or argued anew.

No example in the practice round.

### `round.graded_again`

That grading is over: the round's summary as it is now, still without a winner when nobody could grade it again, or why it stopped.

No example in the practice round.

### `round.ranked`

No example in the practice round.

### `round.owner_idea`

The owner's own idea for a round, written before its ideas showed. Kept on this machine: only models here read it.

No example in the practice round.

### `shortlist.picked`

On Decide, the idea the owner would test first, picked before any judge's reasons showed, or a skip. Never changes a grade.

No example in the practice round.

### `decision.recorded`

The record made at shortlist. Locked: the reducer ignores a second one for the same idea.

```json
{
  "roundId": "round-1",
  "type": "decision.recorded",
  "actorId": "user",
  "towerId": null,
  "payload": {
    "ideaId": "idea-1-ebe59f5c",
    "why": "I know three people with this problem.",
    "chanceToPass": 60,
    "riskiestAssumption": "They would pay for it.",
    "killBy": "2027-02-01",
    "preMortem": "Nobody paid twice."
  }
}
```

### `decision.note_added`

```json
{
  "roundId": "round-1",
  "type": "decision.note_added",
  "actorId": "user",
  "towerId": null,
  "payload": {
    "ideaId": "idea-1-ebe59f5c",
    "note": "Spoke to a fourth."
  }
}
```

### `brief.queued`

A brief waiting for a round. The next round takes the oldest unless given its own.

```json
{
  "roundId": null,
  "type": "brief.queued",
  "actorId": "user",
  "towerId": null,
  "payload": {
    "queueItemId": "brief-q1",
    "brief": "ideas for people who work nights",
    "private": false
  }
}
```

### `brief.removed`

```json
{
  "roundId": null,
  "type": "brief.removed",
  "actorId": "user",
  "towerId": null,
  "payload": {
    "queueItemId": "brief-q2"
  }
}
```

### `note.captured`

Something the owner wrote on their phone. It waits on New round and never joins the queue by itself.

```json
{
  "roundId": null,
  "type": "note.captured",
  "actorId": "user",
  "towerId": null,
  "payload": {
    "noteId": "note-1",
    "kind": "question",
    "text": "Allotment holders lose their water rota every spring.",
    "private": true
  }
}
```

### `note.removed`

The owner used the note or took it out.

```json
{
  "roundId": null,
  "type": "note.removed",
  "actorId": "user",
  "towerId": null,
  "payload": {
    "noteId": "note-2"
  }
}
```

### `idea.try_planned`

What the owner will do first, and its numbers, changed before anybody was asked (decision 577).

No example in the practice round.

### `test.counted`

One person's answer in a running test, counted on the phone. A draft: the result is still logged on the computer.

```json
{
  "roundId": "round-1",
  "type": "test.counted",
  "actorId": "user",
  "towerId": null,
  "payload": {
    "countId": "count-1",
    "testLogId": "test-idea-1-ebe59f5c-T1-1",
    "criterion": 0,
    "answer": "yes"
  }
}
```

### `test.result_undone`

The last person's answer was taken back the same day, and the result with it.

No example in the practice round.

### `test.start_undone`

The only answer was taken back: the test hasn't started.

No example in the practice round.

### `autoplay.changed`

Several rounds in a row: started, each round counted down, and stopped with the reason.

```json
{
  "roundId": null,
  "type": "autoplay.changed",
  "actorId": "user",
  "towerId": null,
  "payload": {
    "on": true,
    "roundsLeft": 9,
    "reason": "9 rounds in a row."
  }
}
```

### `test.reviewed`

After a result: what the user learned, and whether the call was sound given what they knew.

```json
{
  "roundId": "round-1",
  "type": "test.reviewed",
  "actorId": "user",
  "towerId": null,
  "payload": {
    "testLogId": "test-idea-1-ebe59f5c-T1-1",
    "ideaId": "idea-1-ebe59f5c",
    "lesson": "Managers answer the phone before nine and not after.",
    "callWasSound": "yes"
  }
}
```

### `outcome.logged`

What the user did with a tested idea. Kept and dropped earn the same; it counts 14 days after the result.

```json
{
  "roundId": "round-1",
  "type": "outcome.logged",
  "actorId": "user",
  "towerId": null,
  "payload": {
    "ideaId": "idea-1-ebe59f5c",
    "decision": "kept",
    "note": "Two more calls booked."
  }
}
```

### `reminder.answered`

Not now, or stop reminding me. No reminder repeats inside a week.

```json
{
  "roundId": null,
  "type": "reminder.answered",
  "actorId": "user",
  "towerId": null,
  "payload": {
    "ideaId": "idea-1-ebe59f5c",
    "kind": "outcome_due",
    "answer": "not_now"
  }
}
```

### `ceremony.watched`

The season ceremony was watched or skipped. Skipping loses nothing.

```json
{
  "roundId": null,
  "type": "ceremony.watched",
  "actorId": "user",
  "towerId": null,
  "payload": {
    "season": 1,
    "skipped": true
  }
}
```

### `report.read`

```json
{
  "roundId": null,
  "type": "report.read",
  "actorId": "user",
  "towerId": null,
  "payload": {
    "reportId": "report-week-1"
  }
}
```

### `settings.changed`

A setting the user changed: a tower's limits, the Claude privacy confirmation, and so on.

```json
{
  "roundId": null,
  "type": "settings.changed",
  "actorId": "user",
  "towerId": null,
  "payload": {
    "key": "tower.mock.limits",
    "value": {
      "callsPerRound": 60
    }
  }
}
```

## Only in older towns

From towns that kept coins (taken out by decision 496). Nothing writes these any more; the reducer
still reads them, so an old town loads and rebuilds.

### `payment.made`

An agent's coins.

### `treasury.changed`

Coins in or out of a tower, by kind.

### `tower.upgraded`

Air conditioning, bought or free. A tower that has it sits out a heatwave.

### `staff.raise_requested`

Asked for after a promotion.

### `staff.raise_answered`

The answer. `Game.prepare` grants one left open.

### `staff.notice_given`

An offer from a rival tower, or a resignation.

### `staff.notice_answered`

The answer. `Game.prepare` ends one left open as `withdrawn`: the person stays.

### `staff.quit`

An agent left on their own.

### `staff.traits_changed`

The habit the user added with a title, until 2026-12-27.

### `staff.habit_declined`

The user wanted no further habit for the title someone held.
