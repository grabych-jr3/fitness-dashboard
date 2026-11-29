import './cardio.css'

/** Apple-Activity-style ring: minutes this week against the goal. */
export default function CardioRing({ minutes, goal, size = 96 }: { minutes: number; goal: number; size?: number }) {
  const stroke = size * 0.13
  const r = (size - stroke) / 2
  const c = 2 * Math.PI * r
  const k = goal > 0 ? minutes / goal : 0
  const first = Math.min(k, 1)
  const over = Math.min(Math.max(k - 1, 0), 1)
  return (
    <div className="cardio-ring" style={{ width: size, height: size }} role="img" aria-label={`Кардіо: ${Math.round(minutes)} з ${goal} хвилин за тиждень`}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
        <circle cx={size / 2} cy={size / 2} r={r} className="cardio-ring-track" strokeWidth={stroke} />
        {first > 0 && (
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          className="cardio-ring-fill"
          strokeWidth={stroke}
          strokeDasharray={`${c * first} ${c}`}
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
        />
        )}
        {over > 0 && (
          <circle cx={size / 2} cy={size / 2} r={r} className="cardio-ring-over" strokeWidth={stroke} strokeDasharray={`${c * over} ${c}`} transform={`rotate(-90 ${size / 2} ${size / 2})`} />
        )}
      </svg>
      <div className="cardio-ring-text">
        <b style={{ fontSize: size * 0.24 }}>{Math.round(minutes)}</b>
        <span style={{ fontSize: Math.max(10, size * 0.12) }}>з {goal} хв</span>
      </div>
    </div>
  )
}
