import type { Dimension, Letter } from "../grades";
import type { IdeaFields } from "../idea";

/**
 * Fixed calibration examples for the jury (decision 207; research 47, section 6.4): three ideas
 * already graded, shown in every jury prompt before the batch so each judge starts from the same
 * scale. With fixed examples GPT-4's verdicts held across a swap of order 77.5% of the time against
 * 65% without (Zheng et al. 2023); a rubric with reference answers let a 13B judge match GPT-4
 * (Kim et al. 2023, Prometheus).
 *
 * They are not the anchors: anchors are hidden in the batch to measure judges, and an anchor shown
 * with its letters would measure nothing. Nobody who writes ideas sees these (peers get none), so
 * no writer can copy them. Weak, middling and strong, written problem first like a real idea, each
 * letter from rubric-v2's anchors. Changing them changes the
 * jury's prompt: bump `PROMPT_VERSIONS.grade`.
 */

export const CALIBRATION_VERSION = "calibration-v1";

export interface CalibrationExample {
  id: string;
  idea: IdeaFields;
  grades: Record<Dimension, { letter: Letter; reason: string }>;
}

export const CALIBRATION_EXAMPLES: readonly CalibrationExample[] = [
  {
    id: "K1",
    idea: {
      title: "Plant care reminders",
      oneLiner: "An app that reminds you to water your houseplants.",
      problem: "Last month someone's fern died while they were busy.",
      whoFor: "People with houseplants.",
      todayFix: "Nothing.",
      howItWorks: "You add your plants and the app sends a reminder when each needs water.",
      whyNow: "More people have houseplants than before.",
      firstTest: "Ask 50 people on social media whether they would use it.",
      testAsks: "opinion",
      passIf: "Most say yes.",
      killIf: "Few say yes.",
      category: "home-property",
      claims: [],
    },
    grades: {
      originality: { letter: "D", reason: "Several free apps already send watering reminders." },
      usefulness: {
        letter: "C-",
        reason: "A dead fern costs a few dollars, and nobody pays to prevent it today.",
      },
      doability: { letter: "A-", reason: "A reminder app is a week of work and breaks no rule." },
      wow: { letter: "D", reason: "Nobody would bring up a watering reminder." },
    },
  },
  {
    id: "K2",
    idea: {
      title: "Shared van for market traders",
      oneLiner: "Five stallholders share one rented van and a driver for Saturday market runs.",
      problem: "On Saturday a baker paid $90 for a van to move four trays because her car broke down.",
      whoFor:
        "Stallholders at the Saturday market without their own van; the market office has all their numbers.",
      todayFix: "Each hires a van alone or squeezes stock into a car, about $70 to $90 a week.",
      howItWorks: "A driver collects from five stalls on one route at 6am and returns at 3pm; each pays $25.",
      whyNow: "The market moved to the edge of town in March, so most traders now drive further.",
      firstTest: "Run the route for four Saturdays with the traders who sign up and pay in advance.",
      testAsks: "money",
      passIf: "At least 4 of 12 traders asked pay for all four weeks.",
      killIf: "Fewer than 2 of 12 pay.",
      category: "transport-travel",
      claims: [],
    },
    grades: {
      originality: {
        letter: "C+",
        reason: "Shared delivery runs exist; a route built round one market's traders is a small twist.",
      },
      usefulness: {
        letter: "B+",
        reason: "It fixes the problem as told, and they already pay more for a worse fix.",
      },
      doability: {
        letter: "A",
        reason: "A rented van and four Saturdays cost a few hundred dollars and need no licence.",
      },
      wow: { letter: "C", reason: "Traders would like it but rarely mention a van run." },
    },
  },
  {
    id: "K3",
    idea: {
      title: "Night-shift lockers at the bus depot",
      oneLiner:
        "Heated parcel lockers at the night bus depot, so shift workers get parcels they keep missing.",
      problem:
        "Last week a night nurse missed the same parcel three times; the depot shut before her shift ended.",
      whoFor:
        "Night workers who ride the depot's buses; the union rep at the hospital can reach forty this week.",
      todayFix: "They pay $6 for a redelivery or take an unpaid hour off to collect it, often twice a month.",
      howItWorks:
        "The couriers' own locker network adds a bank in the depot, open all night; a code arrives by text.",
      whyNow:
        "The depot started running all night in October, and the couriers opened their lockers to outside sites last year.",
      firstTest: "Put one rented locker bank in the depot for a month and charge $2 a parcel.",
      testAsks: "money",
      passIf: "60 of 200 depot riders asked pay for at least one parcel in the month.",
      killIf: "Fewer than 20 of 200 pay.",
      category: "transport-travel",
      claims: [],
    },
    grades: {
      originality: {
        letter: "B",
        reason:
          "Lockers are common; putting them where night workers already pass all night is a real change in who it serves.",
      },
      usefulness: {
        letter: "A-",
        reason: "It answers the missed parcel directly, and they pay for redelivery today.",
      },
      doability: {
        letter: "B+",
        reason: "A month's locker rent is cheap, but the depot and the courier both have to agree.",
      },
      wow: {
        letter: "B",
        reason: "Night staff would mention it when someone complains about a missed parcel.",
      },
    },
  },
];
