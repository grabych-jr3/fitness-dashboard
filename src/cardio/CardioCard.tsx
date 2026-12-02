import { useLiveQuery } from 'dexie-react-hooks'
import { useEffect, useRef, useState } from 'react'
import { db } from '../data/db.ts'
import { toIsoDate } from '../data/dates.ts'
import { useSettings } from '../data/hooks.ts'
import type { CardioMachine, ScanDraft } from '../data/types.ts'
import { Button, Glass } from '../glass'
import { discardScan, retryScan, startCardioScan, useScanProgress } from '../measure/scanJobs.ts'
import { CARDIO_ACTION_LABEL, CARDIO_BADGE, cardioPlan, DEFAULT_GOAL_MINUTES, MACHINES, sessionTarget, weekMinutes } from './cardio.ts'
import CardioEditor, { type CardioEdit } from './CardioEditor.tsx'
import CardioRing from './CardioRing.tsx'
import { startCardioTimer, stopCardioTimer, useCardio } from './data.ts'
import '../workout/progression.css'
import './cardio.css'

const clock = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000))
  const h = Math.floor(s / 3600)
  const mm = String(Math.floor((s % 3600) / 60)).padStart(h ? 2 : 1, '0')
  return `${h ? h + ':' : ''}${mm}:${String(s % 60).padStart(2, '0')}`
}

function Timer({ startedAt, onStop }: { startedAt: number; onStop: () => void }) {
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [])
  return (
    <div className="cardio-timer">
      <span className="lg-label">Кардіо триває</span>
      <span className="cardio-timer-clock" role="timer">
        {clock(now - startedAt)}
      </span>
      <Button variant="primary" block onClick={onStop}>
        ■ Завершити
      </Button>
    </div>
  )
}

function Draft({ draft, onReview }: { draft: ScanDraft; onReview: () => void }) {
  const progress = useScanProgress().get(draft.id!)
  if (draft.status === 'processing')
    return (
      <div className="cardio-draft" role="status">
        <span className="scan-toast-spinner" aria-hidden="true" />
        <span>Gemini читає екран тренажера…{progress ? ` ${Math.round(progress.p * 100)}%` : ''}</span>
      </div>
    )
  if (draft.status === 'done')
    return (
      <div className="cardio-draft">
        <span>📷 Екран розпізнано ✓</span>
        <button type="button" className="ex-link" onClick={onReview}>
          Перевірити →
        </button>
      </div>
    )
  return (
    <div className="cardio-draft">
      <span>{draft.error ?? 'Не вдалося розпізнати.'}</span>
      <button type="button" className="ex-link" onClick={() => retryScan(draft.id!)}>
        Ще раз
      </button>
      <button type="button" className="ex-link" onClick={onReview}>
        Вручну
      </button>
      <button type="button" className="ex-link" onClick={() => discardScan(draft.id!)}>
        ✕
      </button>
    </div>
  )
}

/** Workout tab: this week's cardio, today's plan, timer, photo of the machine screen, manual entry. */
export default function CardioCard() {
  const settings = useSettings()
  const sessions = useCardio()
  const drafts = useLiveQuery(() => db.drafts.filter((d) => d.kind === 'cardio').toArray(), [])
  const [edit, setEdit] = useState<CardioEdit | null>(null)
  const photo = useRef<HTMLInputElement>(null)
  const card = useRef<HTMLDivElement>(null)
  const running = !!settings.cardioStartedAt
  // a running timer is what matters on this screen: bring it into view
  useEffect(() => {
    if (running) card.current?.scrollIntoView({ block: 'center', behavior: 'smooth' })
  }, [running, sessions === undefined])
  if (!sessions) return null

  const goal = settings.cardioGoalMinutes ?? DEFAULT_GOAL_MINUTES
  const minutes = weekMinutes(sessions, toIsoDate())
  const machine: CardioMachine = sessions.at(-1)?.machine ?? 'stairs'
  const plan = cardioPlan(sessions, machine, sessionTarget(goal, settings.cardioDays?.length ?? 0))

  const stop = async () => {
    const m = await stopCardioTimer()
    setEdit({ machine, values: { minutes: String(m), level: plan.level !== undefined ? String(plan.level) : '' } })
  }
  const review = (d: ScanDraft) => {
    if (d.status === 'done' && d.result) setEdit({ draftId: d.id, machine: d.result.machine ?? machine, values: d.result.values, source: d.result.source, note: d.result.note, diagnostics: d.result.diagnostics })
    else setEdit({ draftId: d.id, machine })
  }

  return (
    <Glass padded ref={card}>
      <div className="cardio-head">
        <CardioRing minutes={minutes} goal={goal} size={84} />
        <div className="cardio-head-text">
          <h2 className="lg-h2" style={{ margin: 0 }}>
            Кардіо
          </h2>
          <span className="lg-muted">{minutes >= goal ? 'Ціль тижня виконана 🎉' : `Цього тижня ще ${Math.round(goal - minutes)} хв`}</span>
          <span className="cardio-plan">
            <span className={`prog-badge prog-badge--${CARDIO_BADGE[plan.action]}`}>{CARDIO_ACTION_LABEL[plan.action]}</span>
            <b>
              {MACHINES[machine].emoji} {plan.minutes} хв{plan.level !== undefined ? ` · рів. ${plan.level}` : ''}
            </b>
          </span>
        </div>
      </div>

      {settings.cardioStartedAt ? (
        <Timer startedAt={settings.cardioStartedAt} onStop={stop} />
      ) : (
        <div className="cardio-actions">
          <Button variant="primary" onClick={() => startCardioTimer()}>
            ▶ Почати
          </Button>
          <Button onClick={() => photo.current?.click()}>📷 Фото</Button>
          <Button onClick={() => setEdit({ machine, values: { minutes: String(plan.minutes), level: plan.level !== undefined ? String(plan.level) : '' } })}>Вручну</Button>
        </div>
      )}
      <p className="lg-muted chart-note" style={{ marginTop: 10, marginBottom: 0 }}>
        {plan.reason} Фото — сфотографуй екран тренажера в кінці, Gemini перепише цифри.
      </p>

      {drafts?.map((d) => <Draft key={d.id} draft={d} onReview={() => review(d)} />)}

      <input
        ref={photo}
        type="file"
        accept="image/*"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0]
          e.target.value = ''
          if (f) void startCardioScan(f)
        }}
      />
      <CardioEditor edit={edit} onClose={() => setEdit(null)} />
    </Glass>
  )
}
