import { useEffect, useState } from 'react'

/**
 * Bumper plates in loading order, heaviest first. Competition bumpers share
 * one diameter and differ in thickness, so weight shows as width.
 */
const PLATES = [
  { color: 'var(--brand)', w: 14 }, // 25 kg red
  { color: 'var(--sky)', w: 12 }, // 20 kg blue
  { color: 'var(--amber)', w: 10 }, // 15 kg yellow
  { color: 'var(--green)', w: 8 }, // 10 kg green
  { color: 'var(--ink-4)', w: 6 }, // 5 kg white, grey so it shows on white
]

/** How many plates a readiness score loads: one per 20 points. */
export function platesFor(score: number): number {
  return Math.max(0, Math.min(PLATES.length, Math.round(score / 20)))
}

function Side({
  loaded,
  drawn,
  mirror,
}: {
  loaded: number
  drawn: boolean
  mirror: boolean
}) {
  return (
    <div
      className={`flex items-center gap-[3px] ${mirror ? 'flex-row' : 'flex-row-reverse'}`}
    >
      {/* The collar sits inside the plates */}
      <span className="h-6 w-1.5 shrink-0 rounded-[2px] bg-ink" />
      {PLATES.map((p, i) => {
        const on = i < loaded
        return (
          <span
            key={i}
            className="h-14 shrink-0 rounded-[3px]"
            style={{
              width: p.w,
              background: on ? p.color : 'transparent',
              boxShadow: on ? undefined : 'inset 0 0 0 1.5px var(--surface-3)',
              opacity: on && !drawn ? 0 : 1,
              transform:
                on && !drawn ? `translateX(${mirror ? 24 : -24}px)` : 'none',
              transition: `opacity 260ms var(--ease-out) ${i * 70}ms, transform 420ms var(--ease-out) ${i * 70}ms`,
            }}
          />
        )
      })}
    </div>
  )
}

/**
 * Readiness as a loaded barbell: one bumper plate per 20 points, loaded
 * heaviest first and mirrored on both sleeves, with the empty slots drawn
 * in outline. Plates slide on once on mount; index.css zeroes transitions
 * under prefers-reduced-motion, so they simply appear there.
 */
export function PlateLoad({ score }: { score: number }) {
  const loaded = platesFor(score)
  const [drawn, setDrawn] = useState(false)
  useEffect(() => {
    const raf = requestAnimationFrame(() => setDrawn(true))
    return () => cancelAnimationFrame(raf)
  }, [])
  return (
    <div
      role="img"
      aria-label={`${loaded} of ${PLATES.length} plates loaded`}
      className="relative flex h-14 items-center justify-between"
    >
      <span className="absolute inset-x-0 top-1/2 h-1.5 -translate-y-1/2 rounded-[2px] bg-ink-4" />
      <span className="relative pl-2">
        <Side loaded={loaded} drawn={drawn} mirror={false} />
      </span>
      {/* Knurling marks on the grip */}
      <span className="relative flex gap-[3px]" aria-hidden="true">
        {Array.from({ length: 6 }, (_, i) => (
          <span key={i} className="h-3 w-px bg-ink-3" />
        ))}
      </span>
      <span className="relative pr-2">
        <Side loaded={loaded} drawn={drawn} mirror />
      </span>
    </div>
  )
}
