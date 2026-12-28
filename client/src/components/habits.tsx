import { type AgentState, TRAITS, type TraitId } from "@agent-city/shared";
import {
  Activity,
  BookOpenText,
  Copy,
  Ear,
  FlipVertical2,
  Handshake,
  HelpCircle,
  type LucideIcon,
  Megaphone,
  Minus,
  MoonStar,
  Mountain,
  PiggyBank,
  Rocket,
  Ruler,
  Sunrise,
  Target,
  Wrench,
} from "lucide-react";
import { S } from "../strings";
import { quotes } from "../words";
import { Ic } from "./kit";

const SIGNS: Record<TraitId, LucideIcon> = {
  Contrarian: FlipVertical2,
  "Team Player": Handshake,
  "Lone Wolf": Mountain,
  Perfectionist: Ruler,
  "Hype Machine": Megaphone,
  Skeptic: HelpCircle,
  "Penny Pincher": PiggyBank,
  "Big Thinker": Rocket,
  "Customer Whisperer": Ear,
  Tinkerer: Wrench,
  Storyteller: BookOpenText,
  Minimalist: Minus,
  "Night Owl": MoonStar,
  "Early Bird": Sunrise,
  Copycat: Copy,
  Nervous: Activity,
};

/** What somebody is told before they write or grade, in the words they are told it in: what they look for, and their habits. */
export function Habits({ agent }: { agent: AgentState }) {
  const lines: Array<{ sign: LucideIcon; name: string; says: string }> = [
    { sign: Target, name: S.labels.looksFor, says: agent.profile.angle },
    ...agent.profile.traits.map((t) => ({ sign: SIGNS[t], name: t as string, says: TRAITS[t].promptLine })),
  ];
  return (
    <div className="habits1">
      <dt>{S.headings.habits}</dt>
      {lines.map((l) => (
        <dd key={l.name}>
          <Ic of={l.sign} />
          <span>
            <b>{l.name}</b>
            {quotes(l.says)}
          </span>
        </dd>
      ))}
    </div>
  );
}
