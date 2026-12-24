// Hand-drawn on purpose: photographers mark contact sheets with a wax pencil, circling the keepers.
const STROKES = {
  circle: ['M57 7C30 2 7 21 6 49c-1 28 19 46 46 45 26-1 43-20 42-46C93 23 72 6 41 10'],
  cross: ['M16 13c21 22 43 47 69 73', 'M86 15C62 38 39 60 13 87'],
}

export function WaxMark({ shape, fresh }: { shape: keyof typeof STROKES; fresh?: boolean }) {
  return (
    <svg className={`wax wax-${shape}`} data-fresh={fresh} viewBox="0 0 100 100" aria-hidden="true">
      {STROKES[shape].map((d) => (
        <path key={d} d={d} pathLength={1} />
      ))}
    </svg>
  )
}
