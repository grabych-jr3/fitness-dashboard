import { useState, type PointerEvent } from 'react'
import { domainOf, fmtTick, linear } from './scale.ts'
import { useWidth } from './useWidth.ts'
import './charts.css'

function integerDomain(max: number): { min: number; max: number; ticks: number[] } {
  const top = Math.max(1, Math.ceil(max))
  const step = Math.max(1, Math.ceil(top / 4))
  const ticks: number[] = []
  for (let t = 0; t <= top; t += step) ticks.push(t)
  if (ticks.at(-1)! < top) ticks.push(ticks.at(-1)! + step)
  return { min: 0, max: ticks.at(-1)!, ticks }
}

/** Simple SVG bar chart (weekly volume). */
export default function BarChart({
  labels,
  values,
  label,
  tip,
  height = 200,
  minLabelGap = 52,
  color = 'var(--accent)',
  second,
  legend,
  integer = false,
}: {
  labels: string[]
  values: number[]
  label: string
  tip: (i: number) => { title: string; lines: string[] }
  height?: number
  /** minimum px between x labels before some are skipped */
  minLabelGap?: number
  color?: string
  /** a second series drawn as a bar next to the first one */
  second?: { values: number[]; color: string }
  /** legend labels for [first, second] */
  legend?: [string, string]
  /** counts: only whole-number ticks */
  integer?: boolean
}) {
  const [ref, width] = useWidth<HTMLDivElement>()
  const [hover, setHover] = useState<number | null>(null)
  const d0 = domainOf([...values, ...(second?.values ?? [])], { includeZero: true })
  const d = integer ? integerDomain(d0.max) : d0
  const W = Math.max(width, 200)
  const padL = 34
  const padR = 8
  const padT = 10
  const padB = 24
  const band = (W - padL - padR) / Math.max(1, values.length)
  const bw = second ? Math.min(16, band * 0.34) : Math.min(28, band * 0.62)
  const y = linear(d.min, d.max, height - padB, padT)
  const every = Math.ceil(values.length / Math.max(1, Math.floor((W - padL) / minLabelGap)))

  const onMove = (e: PointerEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect()
    const px = ((e.clientX - r.left) / r.width) * W
    const i = Math.floor((px - padL) / band)
    setHover(i >= 0 && i < values.length ? i : null)
  }
  const t = hover !== null ? tip(hover) : null

  return (
    <div className="svg-chart" ref={ref} style={{ height: height + (legend ? 24 : 0) }}>
      {legend && (
        <div className="svg-legend">
          <span>
            <i style={{ background: color }} />
            {legend[0]}
          </span>
          {second && (
            <span>
              <i style={{ background: second.color }} />
              {legend[1]}
            </span>
          )}
        </div>
      )}
      {width > 0 && (
        <svg width={W} height={height} viewBox={`0 0 ${W} ${height}`} role="img" aria-label={label} onPointerMove={onMove} onPointerDown={onMove} onPointerLeave={() => setHover(null)}>
          {d.ticks.map((tk) => (
            <g key={tk}>
              <line x1={padL} x2={W - padR} y1={y(tk)} y2={y(tk)} className="svg-grid" />
              <text x={padL - 6} y={y(tk)} className="svg-tick" textAnchor="end" dominantBaseline="middle">
                {fmtTick(tk)}
              </text>
            </g>
          ))}
          {values.map((v, i) => {
            const cx = padL + band * i + band / 2
            return (
              <g key={i}>
                {[v, ...(second ? [second.values[i] ?? 0] : [])].map((val, k, all) => {
                  if (!(val > 0)) return null
                  const top2 = y(val)
                  // two bars side by side under the label; a lone bar stays centred on it
                  const pair = all.filter((x) => x > 0).length > 1
                  const x = pair ? cx - bw - 1 + k * (bw + 2) : cx - bw / 2
                  return (
                    <rect
                      key={k}
                      x={x}
                      y={top2}
                      width={bw}
                      height={Math.max(0, y(0) - top2)}
                      rx={second ? 4 : 6}
                      className={'svg-bar' + (hover !== null && hover !== i ? ' is-dim' : '')}
                      style={{ fill: k === 0 ? color : second!.color, animationDelay: `${i * 0.03}s` }}
                    />
                  )
                })}
                {i % every === 0 && (
                  <text x={cx} y={height - 6} className="svg-tick" textAnchor="middle">
                    {labels[i]}
                  </text>
                )}
              </g>
            )
          })}
        </svg>
      )}
      {t && hover !== null && (
        <div className="svg-tip" style={{ left: Math.min(Math.max(padL + band * hover + band / 2 - 70, 0), W - 140), top: legend ? 24 : 0 }}>
          <b>{t.title}</b>
          {t.lines.map((l) => (
            <span key={l}>{l}</span>
          ))}
        </div>
      )}
    </div>
  )
}
