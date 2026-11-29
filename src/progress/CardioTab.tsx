import { useState } from 'react'
import BarChart from '../charts/BarChart.tsx'
import TrendChart from '../charts/TrendChart.tsx'
import { CARDIO_ACTION_LABEL, CARDIO_BADGE, cardioPlan, DEFAULT_GOAL_MINUTES, EFFORT_LABEL, effortSplit, eatBack, estimateKcal, fmtCardio, MACHINE_ORDER, MACHINES, paceOf, sessionTarget, weeklyMinutes, weekMinutes } from '../cardio/cardio.ts'
import CardioEditor, { type CardioEdit } from '../cardio/CardioEditor.tsx'
import CardioRing from '../cardio/CardioRing.tsx'
import { useCardio, useCurrentWeight } from '../cardio/data.ts'
import { addDays, toIsoDate, weekRange } from '../data/dates.ts'
import { useSettings } from '../data/hooks.ts'
import type { CardioMachine } from '../data/types.ts'
import { Glass, Segmented } from '../glass'
import { fmtDate } from '../lib/format.ts'
import '../cardio/cardio.css'
import './activity.css'
import '../workout/progression.css'

/** Progress → Кардіо: weekly ring, minutes per week, intensity, endurance and the next session. */
export default function CardioTab() {
  const sessions = useCardio()
  const settings = useSettings()
  const weight = useCurrentWeight()
  const [edit, setEdit] = useState<CardioEdit | null>(null)
  const used = MACHINE_ORDER.filter((m) => sessions?.some((s) => s.machine === m))
  const [picked, setPicked] = useState<CardioMachine | null>(null)
  if (!sessions) return null

  const today = toIsoDate()
  const goal = settings.cardioGoalMinutes ?? DEFAULT_GOAL_MINUTES
  const { from, to } = weekRange(today)
  const week = sessions.filter((s) => s.date >= from && s.date <= to)
  const minutes = weekMinutes(sessions, today)
  const kcal = week.reduce((a, s) => a + estimateKcal(s, weight), 0)
  const eat = week.reduce((a, s) => a + eatBack(s, weight), 0)

  if (sessions.length === 0) {
    return (
      <Glass padded>
        <div className="cardio-head">
          <CardioRing minutes={0} goal={goal} />
          <div className="cardio-head-text">
            <h2 className="lg-h2" style={{ margin: 0 }}>
              Кардіо
            </h2>
            <span className="lg-muted">Ще немає жодного кардіо. Додай його у вкладці «Тренування»: таймером, фото екрана тренажера або вручну.</span>
          </div>
        </div>
      </Glass>
    )
  }

  const weeks = weeklyMinutes(sessions, today, 8)
  const last4 = sessions.filter((s) => s.date >= addDays(from, -21))
  const split = effortSplit(last4)
  const splitTotal = split.easy + split.moderate + split.hard || 1
  const machine = picked && used.includes(picked) ? picked : (used.find((m) => m === sessions.at(-1)?.machine) ?? used[0])
  const ofMachine = sessions.filter((s) => s.machine === machine)
  const paces = ofMachine.map(paceOf)
  const paceUnit = paces.find((p) => p)?.unit
  const hasLevel = ofMachine.some((s) => s.level !== undefined)
  const target = sessionTarget(goal, settings.cardioDays?.length ?? 0)

  return (
    <>
      <Glass padded>
        <div className="cardio-head">
          <CardioRing minutes={minutes} goal={goal} size={104} />
          <div className="cardio-head-text">
            <h2 className="lg-h2" style={{ margin: 0 }}>
              Цей тиждень
            </h2>
            <span>{minutes >= goal ? 'Ціль виконана 🎉' : `Ще ${Math.round(goal - minutes)} хв до цілі`}</span>
            <span className="lg-muted">Ціль змінюється в Налаштуваннях.</span>
          </div>
        </div>
        <div className="cardio-stats">
          <div>
            <span className="lg-label">Сесій</span>
            <b>{week.length}</b>
          </div>
          <div>
            <span className="lg-label">Спалено</span>
            <b>~{kcal}</b>
            <span className="lg-muted">ккал</span>
          </div>
          <div>
            <span className="lg-label">Доїсти</span>
            <b>~{eat}</b>
            <span className="lg-muted">ккал</span>
          </div>
        </div>
      </Glass>

      <Glass padded>
        <h2 className="lg-h2">Хвилини за тиждень</h2>
        <BarChart
          label="Хвилини кардіо за останні 8 тижнів"
          labels={weeks.map((w) => fmtDate(w.week))}
          values={weeks.map((w) => w.minutes)}
          height={170}
          color="var(--cardio)"
          tip={(i) => ({ title: `Тиждень з ${fmtDate(weeks[i].week, 'full')}`, lines: [`${weeks[i].minutes} хв з ${goal}`] })}
        />
        <h3 className="act-sub">Інтенсивність за 4 тижні</h3>
        <div className="effort-bar" role="img" aria-label={`Легко ${split.easy} хв, помірно ${split.moderate} хв, важко ${split.hard} хв`}>
          {(['easy', 'moderate', 'hard'] as const).map((e) => (split[e] ? <i key={e} className={`effort-${e}`} style={{ width: `${(split[e] / splitTotal) * 100}%` }} /> : null))}
        </div>
        <div className="effort-legend">
          {(['easy', 'moderate', 'hard'] as const).map((e) => (
            <span key={e}>
              <i className={`effort-${e}`} />
              {EFFORT_LABEL[e]} {split[e]} хв
            </span>
          ))}
        </div>
        <p className="lg-muted chart-note">Для серця і набору найкраще, коли більшість хвилин — помірні.</p>
      </Glass>

      <Glass padded>
        <h2 className="lg-h2">Витривалість</h2>
        {used.length > 1 && (
          <div style={{ marginBottom: 10 }}>
            <Segmented label="Тренажер" value={machine} onChange={setPicked} options={used.map((m) => ({ value: m, label: `${MACHINES[m].emoji} ${MACHINES[m].label}` }))} />
          </div>
        )}
        {(() => {
          const plan = cardioPlan(sessions, machine, target)
          return (
            <p className="cardio-plan" style={{ margin: '0 0 8px' }}>
              <span className={`prog-badge prog-badge--${CARDIO_BADGE[plan.action]}`}>{CARDIO_ACTION_LABEL[plan.action]}</span>
              <b>
                🎯 {plan.minutes} хв{plan.level !== undefined ? ` · рів. ${plan.level}` : ''}
              </b>
              <span className="lg-muted">{plan.reason}</span>
            </p>
          )
        })()}
        {paceUnit || hasLevel ? (
          <TrendChart
            key={machine}
            label={`Витривалість: ${MACHINES[machine].label}`}
            dates={ofMachine.map((s) => s.date)}
            series={[
              ...(paceUnit ? [{ label: 'Темп', values: paces.map((p) => (p ? Number(p.value.toFixed(2)) : null)), unit: paceUnit, color: 'pink' as const, digits: 1 }] : []),
              ...(hasLevel ? [{ label: 'Рівень', values: ofMachine.map((s) => s.level ?? null), color: 'accent' as const, digits: 0 }] : []),
            ]}
            legend={!!paceUnit && hasLevel}
            dualAxis={!!paceUnit && hasLevel}
            height={180}
          />
        ) : (
          <p className="lg-muted">Записуй рівень і {machine === 'stairs' ? 'поверхи' : 'дистанцію'} — тут з'явиться графік витривалості.</p>
        )}
        {paceUnit && <p className="lg-muted chart-note">Темп — {paceUnit === 'пов./хв' ? 'поверхів за хвилину' : paceUnit === 'кроків/хв' ? 'кроків за хвилину' : 'середня швидкість'}: росте разом із витривалістю.</p>}
      </Glass>

      <Glass padded>
        <h2 className="lg-h2">Усі сесії</h2>
        <div>
          {[...sessions].reverse().map((s) => (
            <button key={s.id} type="button" className="prog-row prog-row-btn" onClick={() => setEdit({ session: s })}>
              <span className="prog-row-top">
                <span className="prog-row-name">
                  {MACHINES[s.machine].emoji} {fmtDate(s.date, 'full')}
                </span>
                <span className="lg-muted">{EFFORT_LABEL[s.effort]}</span>
              </span>
              <span className="prog-row-sub">
                {fmtCardio(s)} · ~{estimateKcal(s, weight)} ккал
              </span>
            </button>
          ))}
        </div>
      </Glass>
      <CardioEditor edit={edit} onClose={() => setEdit(null)} />
    </>
  )
}
