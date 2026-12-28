import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { keepAnswer, lastAnswer } from "../answers";
import { api, failed, type PhoneSettings as PhoneState } from "../api";
import { confirmAction } from "../components/confirm";
import { useAction } from "../components/game";
import { Switch } from "../components/popover";
import { SetRow, useRowSave, WordsSetting } from "../components/settingrow";
import { formatDay } from "../format";
import { S } from "../strings";

/**
 * Linked devices (research 101): off until it is switched on here, the steps the owner does by hand, a code that pairs a
 * phone, and the phones paired. These settings are this computer's and not the town's, so they come from their own address
 * (`/api/phone`) and not from the world in the page.
 */

/** Asked again this often while a code stands on screen, so the page says so when the phone is in. */
const WATCH_MS = 2000;

/** The address as a picture a phone's camera opens. It holds the address alone, never the code. */
function Qr({ text }: { text: string }) {
  const [path, setPath] = useState<{ size: number; d: string } | null>(null);
  useEffect(() => {
    let here = true;
    void import("uqr").then(({ encode }) => {
      const { data, size } = encode(text, { ecc: "M", border: 4 });
      const d = data
        .flatMap((row, y) => row.flatMap((dark, x) => (dark ? [`M${x} ${y}h1v1h-1z`] : [])))
        .join("");
      if (here) setPath({ size, d });
    });
    return () => {
      here = false;
    };
  }, [text]);
  return (
    <svg
      className="qr"
      role="img"
      aria-label={S.labels.phoneQr(text)}
      viewBox={`0 0 ${path?.size ?? 1} ${path?.size ?? 1}`}
      shapeRendering="crispEdges"
    >
      <path d={path?.d ?? ""} />
    </svg>
  );
}

/** A code that lets one phone in, and what the phone's camera opens to type it. */
function Pairing({ phone, onChange }: { phone: PhoneState; onChange: () => void }) {
  const [code, setCode] = useState<{ code: string; until: number; had: number } | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const action = useAction();
  const paired = code !== null && phone.phones.length > code.had;
  const over = code !== null && !paired && (now >= code.until || phone.codeUntil === null);
  useEffect(() => {
    if (code === null || paired || over) return;
    const timer = window.setInterval(() => {
      setNow(Date.now());
      onChange();
    }, WATCH_MS);
    return () => window.clearInterval(timer);
  }, [code, paired, over, onChange]);
  const make = async (): Promise<void> => {
    if (action.busy) return;
    const made = await action.run(api.phoneCode());
    if (made === null) return;
    setNow(Date.now());
    setCode({ code: made.code, until: made.until, had: phone.phones.length });
    onChange();
  };
  const live = code !== null && !paired && !over;
  const note = paired
    ? S.body.phonePaired
    : live
      ? S.body.phoneCodeLasts
      : over
        ? S.body.phoneCodeOver
        : phone.full
          ? S.body.phonesFull(phone.phones.length)
          : S.body.phoneScan;
  return (
    <SetRow name={S.buttons.pairPhone} note={note} bad={action.error}>
      {live ? (
        <>
          <span className="h1 num code1">{`${code.code.slice(0, 3)} ${code.code.slice(3)}`}</span>
          <Qr text={`https://${phone.address}/`} />
        </>
      ) : phone.full ? null : (
        <button type="button" className="btn" disabled={action.busy} onClick={() => void make()}>
          {S.buttons.showCode}
        </button>
      )}
    </SetRow>
  );
}

export function PhoneSettings(): ReactNode {
  const [phone, setPhone] = useState<PhoneState | null>(() => lastAnswer("phone"));
  const [lost, setLost] = useState<string | null>(null);
  const on = useRowSave();
  const keep = useRowSave();
  const removing = useAction();
  const asked = useRef(0);
  const load = useCallback((): void => {
    asked.current += 1;
    const mine = asked.current;
    void api.phone().then((result) => {
      if (mine !== asked.current) return;
      setLost(failed(result) ? result.reason : null);
      if (!failed(result)) setPhone(keepAnswer("phone", result));
    });
  }, []);
  const take = (next: PhoneState): void => {
    asked.current += 1;
    setPhone(keepAnswer("phone", next));
  };
  useEffect(load, [load]);
  const change = async (to: Parameters<typeof api.setPhone>[0]): Promise<{ ok: boolean; why?: string }> => {
    const result = await api.setPhone(to);
    if (failed(result)) return { ok: false, why: result.reason };
    take(result);
    return { ok: true };
  };
  const steps = [
    S.body.phoneStep1,
    S.body.phoneStep2,
    S.body.phoneStep3(`tailscale serve --bg ${phone?.port ?? ""}`),
    S.body.phoneStep4,
    S.body.phoneStep5,
  ];
  return (
    <>
      <SetRow name={S.labels.phoneOn} note={S.body.phoneHint} mark={on.mark} bad={lost}>
        <Switch
          on={phone?.on === true}
          label={S.labels.phoneOn}
          disabled={phone === null}
          onFlip={(to) => void on.run(() => change({ on: to }))}
        />
      </SetRow>
      {phone?.on ? (
        <>
          {phone.address === null ? (
            <SetRow name={S.headings.phoneSteps} field>
              <ol className="steps1">
                {steps.map((s) => (
                  <li key={s}>{s}</li>
                ))}
              </ol>
            </SetRow>
          ) : null}
          <WordsSetting
            name={S.labels.phoneAddress}
            note={S.body.phoneAddressHint}
            saved={phone.address ?? ""}
            rows={1}
            max={300}
            hint="studio.tail1234.ts.net"
            unsaved={S.body.unsavedAddress}
            onSave={(address) => change({ address })}
          />
          {phone.problem ? (
            <p className="after bad" role="alert">
              {phone.problem}
            </p>
          ) : null}
          {phone.login ? (
            <SetRow name={S.labels.phoneAccount} note={S.body.phoneAccountHint}>
              <span className="st">{phone.login}</span>
            </SetRow>
          ) : null}
          {phone.address !== null ? <Pairing phone={phone} onChange={load} /> : null}
          {phone.phones.map((p) => (
            <SetRow
              key={p.id}
              name={p.name}
              note={S.body.phoneUsed(formatDay(p.pairedAt), formatDay(p.lastSeen))}
            >
              <button
                type="button"
                className="btn"
                aria-label={S.buttons.removeNamedPhone(p.name)}
                onClick={() =>
                  void confirmAction({
                    title: S.headings.removePhoneAsk(p.name),
                    body: S.body.removePhoneAsk,
                    confirm: S.buttons.removePhone,
                    cancel: S.buttons.keepPhone,
                  }).then(async (sure) => {
                    const left = sure ? await removing.run(api.removePhone(p.id)) : null;
                    if (left) take(left);
                  })
                }
              >
                {S.buttons.removePhone}
              </button>
            </SetRow>
          ))}
          {removing.error ? (
            <p className="after bad" role="alert">
              {removing.error}
            </p>
          ) : null}
          {/* It does nothing until a phone is in: before that it was a question about something else. */}
          {phone.phones.length > 0 ? (
            <SetRow name={S.labels.phoneKeep} note={S.body.phoneKeepHint} mark={keep.mark}>
              <Switch
                on={phone.keepRunning}
                label={S.labels.phoneKeep}
                onFlip={(to) => void keep.run(() => change({ keepRunning: to }))}
              />
            </SetRow>
          ) : null}
        </>
      ) : null}
    </>
  );
}
