import { formatCount } from "../format";
import type { Found } from "../found";
import { S } from "../strings";
import { Fact, Facts } from "./kit";

/**
 * What the checks found, a line each: whatever nobody looked at isn't there. The customers are made up, which their line says
 * before their words, and a past launch is named only where it is close: three that had nothing to do with the idea were
 * taken for its rivals (three testers, 2026-12-27; 622).
 */
export function CheckRows({ found }: { found: Found }) {
  const { past, no, yes } = found;
  const played = S.body.madeUpBy(found.by);
  const near = past?.close ? past.near[0] : undefined;
  return (
    <Facts>
      {found.doubts ? <Fact name={S.labels.judgesDoubts}>{found.doubts}</Fact> : null}
      {found.test ? <Fact name={S.labels.aboutTest}>{found.test}</Fact> : null}
      {no.length > 0 ? (
        <Fact name={S.labels.madeUpNo} small={yes ? undefined : played}>
          {no.map((n) => (
            <p key={n.said}>
              {n.said}
              <small>{n.who}</small>
            </p>
          ))}
        </Fact>
      ) : null}
      {yes ? (
        <Fact name={no.length > 0 ? S.labels.oneYes : S.labels.madeUpYes} small={played}>
          {yes}
        </Fact>
      ) : null}
      {found.takes ? <Fact name={S.labels.takes}>{found.takes}</Fact> : null}
      {past ? (
        <Fact name={S.labels.nearestPast}>
          <p>{past.close ? S.body.onePast(formatCount(past.n)) : S.body.nonePast(formatCount(past.n))}</p>
          {near ? (
            <p>
              <b>{near.name}</b> {near.what}
              <small>{near.from}</small>
            </p>
          ) : null}
        </Fact>
      ) : null}
    </Facts>
  );
}
