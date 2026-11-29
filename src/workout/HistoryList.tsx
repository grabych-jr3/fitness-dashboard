import { useLiveQuery } from 'dexie-react-hooks'
import { useMemo, useState } from 'react'
import { db } from '../data/db.ts'
import { Button, Glass } from '../glass'
import { estimateKcal, fmtCardio, MACHINES } from '../cardio/cardio.ts'
import CardioEditor, { type CardioEdit } from '../cardio/CardioEditor.tsx'
import { useCurrentWeight } from '../cardio/data.ts'
import type { CardioSession } from '../data/types.ts'
import { fmtDuration, fmtKg, groupByMonthBy, summarizeWorkouts, weekday, type WorkoutSummary } from './history.ts'
import WorkoutDetail from './WorkoutDetail.tsx'
import './history.css'

const PREVIEW = 10

/** Loads everything the history needs; live-updates on any change. */
function useHistoryData() {
  return useLiveQuery(async () => {
    const [cardio, workouts, sets, templates, exercises] = await Promise.all([
      db.cardio.toArray(),
      db.workouts.toArray(),
      db.sets.toArray(),
      db.templates.toArray(),
      db.exercises.toArray(),
    ])
    const finished = workouts.filter((w) => w.finishedAt !== undefined)
    const finishedIds = new Set(finished.map((w) => w.id!))
    return {
      cardio,
      workouts: finished,
      sets: sets.filter((s) => finishedIds.has(s.workoutId)),
      templateNames: new Map(templates.map((t) => [t.id!, t.name])),
      exerciseNames: new Map(exercises.map((e) => [e.id!, e.name])),
    }
  }, [])
}

type Item = { kind: 'workout'; date: string; at: number; s: WorkoutSummary } | { kind: 'cardio'; date: string; at: number; c: CardioSession }

/** Finished workouts and cardio sessions grouped by month; tap a row for the details. */
export default function HistoryList() {
  const data = useHistoryData()
  const [showAll, setShowAll] = useState(false)
  const [openId, setOpenId] = useState<number | null>(null)
  const [cardioEdit, setCardioEdit] = useState<CardioEdit | null>(null)
  const weight = useCurrentWeight()

  const summaries = useMemo(() => (data ? summarizeWorkouts(data.workouts, data.sets, data.templateNames) : []), [data])
  const items = useMemo<Item[]>(
    () =>
      [
        ...summaries.map((s) => ({ kind: 'workout' as const, date: s.workout.date, at: s.workout.startedAt, s })),
        ...(data?.cardio ?? []).map((c) => ({ kind: 'cardio' as const, date: c.date, at: c.createdAt, c })),
      ].sort((a, b) => b.date.localeCompare(a.date) || b.at - a.at),
    [summaries, data],
  )
  const groups = useMemo(() => groupByMonthBy(showAll ? items : items.slice(0, PREVIEW), (i) => i.date), [items, showAll])

  if (!data || items.length === 0) return null
  const cardioCount = data.cardio.length
  return (
    <Glass padded>
      <div className="lg-row hist-head">
        <h2 className="lg-h2">Історія</h2>
        <div className="lg-spacer" />
        <span className="lg-muted hist-total">
          {summaries.length} трен.{cardioCount ? ` · ${cardioCount} кардіо` : ''}
        </span>
      </div>

      {groups.map((g) => (
        <section key={g.key} className="hist-month" aria-label={g.label}>
          <div className="lg-label hist-month-label">{g.label}</div>
          <div className="scan-list">
            {g.items.map((item) => {
              if (item.kind === 'cardio') {
                const c = item.c
                return (
                  <button key={'c' + c.id} type="button" className="scan-row hist-row hist-row--cardio" onClick={() => setCardioEdit({ session: c })}>
                    <span className="hist-date">
                      <span className="hist-day">{Number(c.date.slice(8, 10))}</span>
                      <span className="lg-muted hist-dow">{weekday(c.date)}</span>
                    </span>
                    <span className="hist-main">
                      <span className="hist-name">
                        {MACHINES[c.machine].emoji} Кардіо · {MACHINES[c.machine].label}
                      </span>
                      <span className="lg-muted hist-meta">
                        {fmtCardio(c)} · ~{estimateKcal(c, weight)} ккал
                      </span>
                    </span>
                    <span className="hist-chevron" aria-hidden="true">
                      ›
                    </span>
                  </button>
                )
              }
              const { workout: w, name, minutes, doneSets, tonnage } = item.s
              return (
                <button key={w.id} type="button" className="scan-row hist-row" onClick={() => setOpenId(w.id!)}>
                  <span className="hist-date">
                    <span className="hist-day">{Number(w.date.slice(8, 10))}</span>
                    <span className="lg-muted hist-dow">{weekday(w.date)}</span>
                  </span>
                  <span className="hist-main">
                    <span className="hist-name">{name}</span>
                    <span className="lg-muted hist-meta">
                      {fmtDuration(minutes)} · {doneSets} підх. · {fmtKg(tonnage)}
                    </span>
                  </span>
                  <span className="hist-chevron" aria-hidden="true">
                    ›
                  </span>
                </button>
              )
            })}
          </div>
        </section>
      ))}

      {items.length > PREVIEW && (
        <Button block className="hist-more" onClick={() => setShowAll((v) => !v)}>
          {showAll ? 'Згорнути' : `Показати всі (${items.length})`}
        </Button>
      )}

      <WorkoutDetail
        workoutId={openId}
        onClose={() => setOpenId(null)}
        workouts={data.workouts}
        sets={data.sets}
        templateNames={data.templateNames}
        exerciseNames={data.exerciseNames}
      />
      <CardioEditor edit={cardioEdit} onClose={() => setCardioEdit(null)} />
    </Glass>
  )
}
