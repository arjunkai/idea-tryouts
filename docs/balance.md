# Balance

Written by `npm run balance -- --write` on an unrecorded date. 30 practice rounds in a throwaway world, the practice tower alone, with a scripted player, run on 3 seeds, every round under the idea focus "build with AI tools". Every number the rules use is in `shared/src/game/balance.ts`.

The scripted player approves promotions as soon as they are allowed, presses Build on every third round's winner, shortlists one idea in five rounds, fills in the founder profile in round 2, and hires one person every tenth round. It logs no real test, because only a person can.

Evidence in these runs is a seeded stand-in (a screening score and a panel mean, flagged `simulated`). It is never shown in the dashboard and never enters a pool. Town points assume 8 real hours between rounds, because rounds, builds and season ends share a cap of 15 points per 7 real days.

## Pacing targets

Seed `balance-1`. The other seeds are in the table after it.

| Target | Measured | Met |
|---|---|---|
| About 60 to 100 XP per agent per round | 80 XP | yes |
| Early levels every round or two | 1.4 rounds per level over the first two levels | yes |
| Senior around round 12 | 4 of 6 agents, rounds 8 to 15 (mean 11.3) | yes |
| Lead around round 30 | 2 of 6 agents, rounds 27 to 28 (mean 27.5) | yes |
| Director rare | 0 by round 30 | yes |
| At least one event every three rounds, never two crises in a row | 18 events; longest quiet run 2 rounds; most crises in a row 1 | yes |
| At most three headline awards a round | 65 over 30 rounds | yes |

### The same targets on every seed

| Target | `balance-1` | `balance-2` | `balance-3` |
|---|---|---|---|
| About 60 to 100 XP per agent per round | yes: 80 XP | yes: 78 XP | yes: 79 XP |
| Early levels every round or two | yes: 1.4 rounds per level over the first two levels | yes: 1.2 rounds per level over the first two levels | yes: 1.2 rounds per level over the first two levels |
| Senior around round 12 | yes: 4 of 6 agents, rounds 8 to 15 (mean 11.3) | yes: 4 of 6 agents, rounds 9 to 19 (mean 12.3) | yes: 5 of 6 agents, rounds 9 to 14 (mean 11.2) |
| Lead around round 30 | yes: 2 of 6 agents, rounds 27 to 28 (mean 27.5) | yes: 3 of 6 agents, rounds 27 to 30 (mean 29.0) | yes: 1 of 6 agents, rounds 28 to 28 (mean 28.0) |
| Director rare | yes: 0 by round 30 | yes: 0 by round 30 | yes: 0 by round 30 |
| At least one event every three rounds, never two crises in a row | yes: 18 events; longest quiet run 2 rounds; most crises in a row 1 | yes: 13 events; longest quiet run 2 rounds; most crises in a row 1 | yes: 17 events; longest quiet run 2 rounds; most crises in a row 1 |
| At most three headline awards a round | yes: 65 over 30 rounds | yes: 69 over 30 rounds | yes: 67 over 30 rounds |

## Agents

| Agent | Started | Ended | XP | Titles reached (round) | Mood (low, high, end) | Notebook | Awards (headline, silly) |
|---|---|---|---|---|---|---|---|
| Test Pilot Tess | Associate, level 5 | Lead, level 13 | 2878 | Senior 8, Lead 28 | 0, 64, 64 | 16 | 17, 69 |
| Generous Gary | Junior, level 3 | Senior, level 12 | 2376 | Associate 5, Senior 15 | -7, 37, 11 | 13 | 14, 49 |
| Harsh Hattie | Junior, level 3 | Lead, level 12 | 2662 | Associate 4, Senior 10, Lead 27 | -2, 45, 32 | 13 | 14, 60 |
| Coin-flip Colin | Intern, level 1 | Senior, level 11 | 2102 | Junior 2, Associate 4, Senior 12 | 0, 34, 8 | 15 | 15, 32 |
| Clara Bianchi | Intern, level 1 | Associate, level 8 | 1215 | Associate 17 | -5, 50, -5 | 13 | 2, 12 |
| Ade Balogun | Intern, level 1 | Associate, level 7 | 741 | Junior 22, Associate 27 | -3, 39, 39 | 8 | 3, 7 |

Practice Tower ends with 6 on staff across 2 floors.

## Events, awards and seasons

18 story events in 30 rounds (4 crisis, 3 boon, 11 flavour). Longest run of quiet rounds: 2. Most crises in a row: 1.

65 headline awards, 229 silly ones and 15 season awards. 3 seasons ended, producing 30 weekly reports, 3 tower reports, 15 agent review reports, 3 season reports.

| Award | Times given |
|---|---|
| Idea of the Round | 30 |
| Pizza Hog | 30 |
| Mean Girl | 30 |
| Participation Trophy | 30 |
| Hot Take | 30 |
| Sharpest Critic | 22 |
| Never Changes Their Mind | 22 |
| Wordiest Pitch | 21 |
| Rubber Stamp | 17 |
| Grade Inflation Award | 16 |
| Blander Than Before | 13 |
| Cheapest Date | 12 |
| Copycat | 8 |
| Most Original | 7 |
| Best Comeback | 6 |
| Most Built | 4 |
| Employee of the Season | 3 |
| Most Improved | 3 |
| Fairest Grader | 3 |
| Rookie of the Season | 2 |

## Notebooks

98 lessons written, 52 dropped by the grader-lesson filter before they were stored, 5 evicted by the rules, 78 in notebooks at the end. Counters moved 36 times, all from the stand-in evidence and the scripted shortlists.

## The town

Level 3 (Small town) on 51 town points; population 199; 8 of 10 buildings finished. Past Large town, only real tests move the level, and the scripted player logs none.

## Determinism

| Seed | Events | Digest of the log |
|---|---|---|
| `balance-1` | 11344 | `afac23a5676334ed` |
| `balance-2` | 11242 | `4cde34102a7cc954` |
| `balance-3` | 11274 | `d38889a30c344e29` |

A test runs the first seed twice and checks the two digests match.
