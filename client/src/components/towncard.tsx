import { BALANCE, type WorldState } from "@agent-city/shared";
import { X } from "lucide-react";
import { useState } from "react";
import { S } from "../strings";
import { pointsFor, SIZES, sizeAlso, townSize } from "../townwords";
import { Ic } from "./kit";

/**
 * How large the town is (the owner's pick of three, 2026-12-27; decision 620): at the head what it is now and the points it
 * has, then one of its eight sizes with a picture of the whole town, where what is new at that size has its colour, and the
 * same from near; under it what gives points. It opens on the size the town has: on the next one, its picture under the name of
 * this one was taken for it (two testers). A press on a number shows another.
 */
export function TownCard({
  state,
  night,
  onClose,
}: {
  state: WorldState;
  night: boolean;
  /** Over the town it can be closed; on a page of its own it is the page. */
  onClose?: () => void;
}) {
  const at = townSize(state);
  const [shown, setShown] = useState(at.size);
  const size = SIZES[shown - 1];
  const next = SIZES[at.size];
  if (!size) return null;
  const sky = night ? "night" : "day";
  const also = shown > at.size ? sizeAlso(state, shown) : "";
  return (
    <>
      <div className="hd">
        <span>
          <h2 tabIndex={-1}>{at.name}</h2>
          <span className="under2">
            {S.body.sizeNow} <span className="ink num">{S.body.pointsOf(at.points)}</span>
          </span>
        </span>
        {onClose ? (
          <button type="button" className="icon" aria-label={S.buttons.closeSheet} onClick={onClose}>
            <Ic of={X} />
          </button>
        ) : null}
      </div>
      <figure>
        <img src={`/town/size-${shown}-${sky}.webp`} alt="" />
        <img src={`/town/size-${shown}-near-${sky}.webp`} alt="" />
      </figure>
      <div className="ladder" role="tablist" aria-label={S.labels.townSizes}>
        {SIZES.map((s) => (
          <button
            key={s.size}
            type="button"
            role="tab"
            aria-selected={s.size === shown}
            aria-label={s.name}
            title={s.name}
            onClick={() => setShown(s.size)}
          >
            <i>
              <b style={{ width: `${s.size < at.size ? 100 : s.size === at.size ? at.share * 100 : 0}%` }} />
            </i>
            <span className="num">{s.size}</span>
          </button>
        ))}
      </div>
      <div className="size2">
        <b>{size.name}</b>
        <span className="num">
          {shown === at.size
            ? next
              ? S.body.sizeAfterIs(next.name, next.at)
              : S.labels.nowWord
            : shown < at.size
              ? S.body.doneWord
              : shown === at.size + 1
                ? S.body.nextAt(size.at)
                : S.body.atPoints(size.at)}
        </span>
        <p>{S.body.sizeBrings(shown)}</p>
        {also ? <p className="sm">{also}</p> : null}
      </div>
      <h3>{S.headings.givesPoints}</h3>
      <ul className="pts">
        {pointsFor(state).map(({ what, n, had }) => (
          <li key={what}>
            <span>{what}</span>
            <span className={had ? "had" : "num"}>{had ? S.body.pointsHad : n}</span>
          </li>
        ))}
      </ul>
      <p className="sm">{S.body.pointsMost(BALANCE.town.weeklyActivityCap)}</p>
    </>
  );
}
