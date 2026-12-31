import { Eye, EyeOff } from "lucide-react";
import { type ReactNode, useState } from "react";
import { api, type CloudProviderView, failed } from "../api";
import { refreshConfig } from "../refresh";
import { S } from "../strings";
import { Ic, Input } from "./kit";
import { useUnsaved } from "./unsaved";

/** What an AI does with the owner's words, before it is connected. */
export const learnsOf = (dataUse: string): string =>
  dataUse === "local" ? S.body.runsHere : dataUse === "no training" ? S.body.learnsNot : S.body.learnsMaybe;

/** A key being typed: what stands in the field, whether it can be seen, and how it went. Nothing of it is ever shown by the app. */
export function useKey(provider: CloudProviderView, onSaved: (checked: boolean) => void) {
  const [value, setValue] = useState("");
  const [shown, setShown] = useState(false);
  const [busy, setBusy] = useState(false);
  const [bad, setBad] = useState<string | null>(null);
  const save = async (): Promise<boolean> => {
    if (busy || value.trim() === "") return false;
    setBusy(true);
    setBad(null);
    const result = await api.setCloudKey(provider.id, value.trim());
    setBusy(false);
    if (failed(result)) {
      setBad(result.reason);
      return false;
    }
    setValue("");
    setShown(false);
    refreshConfig();
    onSaved(result.checked !== false);
    return true;
  };
  // Typed and not saved, it was lost on leaving without a question.
  useUnsaved(value.trim() !== "" && !busy, save, S.body.unsavedKey(provider.name), {
    discard: () => setValue(""),
  });
  return {
    value,
    busy,
    bad,
    save,
    clear: (): void => {
      setValue("");
      setBad(null);
    },
    /** The field, with the eye at its end. */
    field: (label: string, id?: string): ReactNode => (
      <Input
        id={id}
        // Not a password field: the browser would put an eye of its own beside ours and offer to save the key.
        type="text"
        className={shown ? undefined : "keydots"}
        autoCapitalize="off"
        autoCorrect="off"
        autoComplete="off"
        spellCheck={false}
        aria-label={label}
        placeholder={label}
        value={value}
        // What was typed while a key is asked about was wiped with it.
        readOnly={busy}
        wrong={bad !== null}
        onChange={(e) => {
          setValue(e.target.value);
          setBad(null);
        }}
        end={
          <button
            type="button"
            className="icon"
            aria-pressed={shown}
            aria-label={shown ? S.buttons.hideKey : S.buttons.showKey}
            onClick={() => setShown(!shown)}
          >
            <Ic of={shown ? EyeOff : Eye} />
          </button>
        }
      />
    ),
  };
}

/** The key an AI needs to be connected: the field, Connect beside it, and under it where a key comes from. */
export function KeyForm({
  provider,
  onSaved = () => undefined,
  connect = S.buttons.connect,
}: {
  provider: CloudProviderView;
  onSaved?: () => void;
  connect?: string;
}) {
  const key = useKey(provider, onSaved);
  return (
    <form
      className="in-soft key1"
      onSubmit={(e) => {
        e.preventDefault();
        void key.save();
      }}
    >
      <div className="do">
        {key.field(S.body.keyOf(provider.name), `key-${provider.id}`)}
        <button
          type="submit"
          className={key.value.trim() !== "" && !key.busy ? "btn gold" : "btn"}
          disabled={key.busy || key.value.trim() === ""}
        >
          {key.busy ? S.labels.checking : connect}
        </button>
      </div>
      {key.bad ? (
        <p className="bad" role="alert">
          {key.bad}
        </p>
      ) : (
        <p className="st">
          {learnsOf(provider.dataUse)}.{" "}
          <a className="link" href={provider.keyPage} target="_blank" rel="noreferrer">
            {S.labels.whereKey}
          </a>
        </p>
      )}
    </form>
  );
}
