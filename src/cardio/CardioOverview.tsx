import { Link } from 'react-router-dom'
import { toIsoDate } from '../data/dates.ts'
import { useSettings } from '../data/hooks.ts'
import { Glass } from '../glass'
import { weekday } from '../progress/activity.ts'
import { cardioPlan, DEFAULT_GOAL_MINUTES, eatBack, MACHINES, sessionTarget, weekMinutes } from './cardio.ts'
import CardioRing from './CardioRing.tsx'
import { useCardio, useCurrentWeight } from './data.ts'
import './cardio.css'

/**
 * Overview: the weekly cardio ring, today's plan on a cardio day and, after cardio,
 * how much to eat on top (it's a bulk).
 */
export default function CardioOverview() {
  const sessions = useCardio()
  const settings = useSettings()
  const weight = useCurrentWeight()
  if (!sessions) return null
  const today = toIsoDate()
  const isCardioDay = !!settings.cardioDays?.includes(weekday(today))
  if (sessions.length === 0 && !isCardioDay && !settings.cardioDays?.length) return null

  const goal = settings.cardioGoalMinutes ?? DEFAULT_GOAL_MINUTES
  const minutes = weekMinutes(sessions, today)
  const todays = sessions.filter((s) => s.date === today)
  const eat = todays.reduce((a, s) => a + eatBack(s, weight), 0)
  const machine = sessions.at(-1)?.machine ?? 'stairs'
  const plan = cardioPlan(sessions, machine, sessionTarget(goal, settings.cardioDays?.length ?? 0))

  return (
    <Glass padded>
      <div className="cardio-head">
        <CardioRing minutes={minutes} goal={goal} size={76} />
        <div className="cardio-head-text">
          {todays.length > 0 ? (
            <div className="cardio-eat">
              <span className="cardio-eat-icon" aria-hidden="true">
                🍽️
              </span>
              <span>
                Кардіо сьогодні — <b>додай ~{eat} ккал</b> до звичної норми, щоб не гальмувати набір.
              </span>
            </div>
          ) : isCardioDay ? (
            <>
              <b>🏃 Сьогодні кардіо</b>
              <span className="lg-muted">
                {MACHINES[machine].emoji} {plan.minutes} хв{plan.level !== undefined ? ` · рівень ${plan.level}` : ''}
              </span>
              <Link to="/workout" className="ex-link">
                Почати →
              </Link>
            </>
          ) : (
            <>
              <b>Кардіо цього тижня</b>
              <span className="lg-muted">{minutes >= goal ? 'Ціль виконана 🎉' : `Ще ${Math.round(goal - minutes)} хв до цілі ${goal} хв`}</span>
            </>
          )}
        </div>
      </div>
    </Glass>
  )
}
