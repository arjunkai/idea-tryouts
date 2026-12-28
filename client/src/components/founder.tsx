import type { WorldState } from "@agent-city/shared";
import { api, type FounderProfile, failed } from "../api";
import { S } from "../strings";
import { Switch } from "./popover";
import { SetRow, useRowSave, WordsSetting } from "./settingrow";

const EMPTY: FounderProfile = {
  knows: "",
  skills: "",
  reach: "",
  affordableLoss: "",
  advantage: "",
  constraints: "",
};
const FIELDS: ReadonlyArray<{ key: keyof FounderProfile; label: string }> = [
  { key: "knows", label: S.labels.knows },
  { key: "skills", label: S.labels.skills },
  { key: "reach", label: S.labels.reach },
  { key: "affordableLoss", label: S.labels.affordableLoss },
  { key: "advantage", label: S.labels.advantage },
  { key: "constraints", label: S.labels.constraints },
];

/**
 * Six answers the check of whether an idea fits its founder reads, each kept as its field is left (research 12, decision 394).
 * Only AIs that don't learn from the owner's words read them, unless the owner says otherwise.
 */
export function FounderFold({ state }: { state: WorldState }) {
  const saved = state.founderProfile;
  const profile: FounderProfile = { ...EMPTY, ...saved?.profile };
  const isPrivate = saved?.private ?? true;
  const priv = useRowSave();
  // Each save sends its own part and nothing else: a field is left by pressing the switch, and two whole copies sent
  // together took back either the words or who may read them.
  const keep = async (
    part: Parameters<typeof api.saveProfile>[0],
  ): Promise<{ ok: boolean; why?: string }> => {
    const result = await api.saveProfile(part);
    return failed(result) ? { ok: false, why: result.reason } : { ok: true };
  };
  return (
    <section className="part2" aria-labelledby="fits-you">
      <h2 id="fits-you">{S.headings.fitsYou}</h2>
      {FIELDS.map(({ key, label }) => (
        <WordsSetting
          key={key}
          name={label}
          saved={profile[key]}
          rows={1}
          max={600}
          unsaved={S.body.unsavedProfile}
          onSave={(text) => keep({ profile: { [key]: text } })}
        />
      ))}
      <SetRow name={S.labels.privateProfile} mark={priv.mark}>
        <Switch
          on={isPrivate}
          label={S.labels.privateProfile}
          onFlip={(to) => void priv.run(() => keep({ private: to }))}
        />
      </SetRow>
    </section>
  );
}
