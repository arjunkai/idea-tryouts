import type { WorldState } from "@agent-city/shared";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { ghostTown } from "./ghost";
import { usePrefersReducedMotion } from "./townmap";

/**
 * The town's outline in glass while the 3D town opens (research 44, decision 186): the open
 * blocks and what stands on them, from the view the scene will open on, so the town fades in
 * over its own outline. A soft light crosses the glass three times and stops (nothing repeats
 * for ever, decision 150); with reduced motion it does not move at all.
 */
export function GhostTown({ state }: { state: WorldState }) {
  const box = useRef<SVGSVGElement>(null);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const calm = usePrefersReducedMotion();
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = (): void => {
      const r = el.getBoundingClientRect();
      setSize((was) => (was && was.w === r.width && was.h === r.height ? was : { w: r.width, h: r.height }));
    };
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  // The world in the page is changed in place: keyed on its sequence number, not the object.
  // biome-ignore lint/correctness/useExhaustiveDependencies: state.seq says when the world changed.
  const ghost = useMemo(
    () => (size ? ghostTown(state, size.w, size.h) : null),
    [state.seq, size?.w, size?.h],
  );
  const w = size?.w ?? 0;
  return (
    <svg ref={box} className="ghost" aria-hidden="true" width="100%" height="100%">
      {ghost ? (
        <>
          <defs>
            <linearGradient
              id="ghost-sheen"
              gradientUnits="userSpaceOnUse"
              x1={-w * 0.3}
              y1="0"
              x2="0"
              y2="0"
            >
              <stop offset="0" stopColor="var(--ghost-sheen)" stopOpacity="0" />
              <stop offset="0.5" stopColor="var(--ghost-sheen)" stopOpacity="0.55" />
              <stop offset="1" stopColor="var(--ghost-sheen)" stopOpacity="0" />
              {calm ? null : (
                <animateTransform
                  attributeName="gradientTransform"
                  type="translate"
                  from="0 0"
                  to={`${w * 1.3} 0`}
                  begin="0.15s"
                  dur="1.6s"
                  repeatCount="3"
                  fill="freeze"
                />
              )}
            </linearGradient>
          </defs>
          {ghost.blocks.map((points) => (
            <polygon key={points} className="ghost-block" points={points} />
          ))}
          {ghost.solids.map((solid) => (
            <g
              key={solid.id}
              className={solid.colour ? "ghost-solid ghost-tower" : "ghost-solid"}
              style={solid.colour ? { ["--tower" as string]: solid.colour } : undefined}
            >
              {solid.faces.map((face) => (
                <polygon key={face.points} className={`ghost-face ghost-${face.side}`} points={face.points} />
              ))}
              {calm
                ? null
                : solid.faces.map((face) => (
                    <polygon key={`sheen-${face.points}`} className="ghost-sheen" points={face.points} />
                  ))}
            </g>
          ))}
        </>
      ) : null}
    </svg>
  );
}
