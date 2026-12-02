import { useState } from 'react'
import { toIsoDate } from '../data/dates.ts'
import type { CardioEffort, CardioMachine, CardioSession } from '../data/types.ts'
import { Button, Sheet } from '../glass'
import { eatBack, EFFORT_HINT, EFFORT_LABEL, estimateKcal, FIELD_LABEL, MACHINE_ORDER, MACHINES, parseCardioForm } from './cardio.ts'
import RecognitionDetails from '../measure/RecognitionDetails.tsx'
import { deleteCardio, saveCardio, useCurrentWeight } from './data.ts'
import './cardio.css'

export interface CardioEdit {
  /** existing session (edit) or defaults for a new one */
  session?: CardioSession
  machine?: CardioMachine
  values?: Record<string, string>
  /** a recognised photo: removed after saving */
  draftId?: number
  source?: string
  note?: string
  diagnostics?: string[]
}

const KEYS = ['minutes', 'level', 'floors', 'steps', 'distanceKm', 'speed', 'incline', 'kcalMachine', 'avgHr'] as const

function initialValues(e: CardioEdit): Record<string, string> {
  const out: Record<string, string> = {}
  for (const k of KEYS) {
    const v = e.session?.[k]
    out[k] = e.values?.[k] ?? (v === undefined ? '' : String(v))
  }
  return out
}

function Form({ edit, onClose }: { edit: CardioEdit; onClose: () => void }) {
  const weight = useCurrentWeight()
  const [machine, setMachine] = useState<CardioMachine>(edit.session?.machine ?? edit.machine ?? 'stairs')
  const [effort, setEffort] = useState<CardioEffort>(edit.session?.effort ?? 'moderate')
  const [date, setDate] = useState(edit.session?.date ?? edit.values?.date ?? toIsoDate())
  const [values, setValues] = useState(() => initialValues(edit))
  const [error, setError] = useState<string | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const set = (k: string) => (e: React.ChangeEvent<HTMLInputElement>) => setValues({ ...values, [k]: e.target.value })

  const parsed = parseCardioForm(values)
  const preview = parsed.ok ? ({ ...parsed.value, machine, effort, date, createdAt: 0 } as CardioSession) : null

  const save = async () => {
    if (!parsed.ok) return setError(parsed.error)
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return setError('Вкажи дату.')
    // only the fields of the chosen machine are kept
    const fields = new Set<string>([...MACHINES[machine].fields, 'minutes', 'kcalMachine', 'avgHr'])
    const value = Object.fromEntries(Object.entries(parsed.value).filter(([k]) => fields.has(k)))
    await saveCardio({ ...(edit.session ?? { createdAt: Date.now() }), ...value, machine, effort, date } as CardioSession, edit.draftId)
    onClose()
  }

  if (confirmDelete && edit.session?.id !== undefined) {
    return (
      <div className="lg-stack">
        <p className="lg-muted" style={{ textAlign: 'center', margin: 0 }}>
          Кардіо {date} ({values.minutes} хв) буде видалено.
        </p>
        <Button
          variant="primary"
          block
          className="wd-danger"
          onClick={async () => {
            await deleteCardio(edit.session!.id!)
            onClose()
          }}
        >
          Видалити
        </Button>
        <Button block onClick={() => setConfirmDelete(false)}>
          Ні, залишити
        </Button>
      </div>
    )
  }

  return (
    <div className="lg-stack">
      {(edit.source || edit.note) && (
        <p className="lg-muted cardio-source">
          {edit.source && <>Розпізнано: {edit.source}. Перевір цифри. </>}
          {edit.note}
        </p>
      )}
      <RecognitionDetails lines={edit.diagnostics} />
      <div className="machine-grid" role="group" aria-label="Тренажер">
        {MACHINE_ORDER.map((m) => (
          <button key={m} type="button" className="machine-chip" aria-pressed={machine === m} onClick={() => setMachine(m)}>
            <span aria-hidden="true">{MACHINES[m].emoji}</span>
            <span>{MACHINES[m].label}</span>
          </button>
        ))}
      </div>

      <div className="cardio-fields">
        <label className="lg-field">
          Тривалість, хв
          <input className="lg-input" inputMode="decimal" value={values.minutes} onChange={set('minutes')} placeholder="30" />
        </label>
        {MACHINES[machine].fields.map((f) => (
          <label key={f} className="lg-field">
            {FIELD_LABEL[f].label}
            {FIELD_LABEL[f].unit ? `, ${FIELD_LABEL[f].unit}` : ''}
            <input className="lg-input" inputMode={FIELD_LABEL[f].decimal ? 'decimal' : 'numeric'} value={values[f]} onChange={set(f)} />
          </label>
        ))}
        <label className="lg-field">
          Ккал з тренажера
          <input className="lg-input" inputMode="numeric" value={values.kcalMachine} onChange={set('kcalMachine')} placeholder="необов'язково" />
        </label>
        <label className="lg-field">
          Пульс, уд/хв
          <input className="lg-input" inputMode="numeric" value={values.avgHr} onChange={set('avgHr')} placeholder="якщо є" />
        </label>
      </div>

      <div className="lg-field">
        Як було?
        <div className="effort-row" role="group" aria-label="Інтенсивність">
          {(['easy', 'moderate', 'hard'] as const).map((e) => (
            <button key={e} type="button" className="effort-chip" aria-pressed={effort === e} onClick={() => setEffort(e)}>
              {EFFORT_LABEL[e]}
              <small>{EFFORT_HINT[e]}</small>
            </button>
          ))}
        </div>
      </div>

      <label className="lg-field">
        Дата
        <input className="lg-input" type="date" value={date} max={toIsoDate()} onChange={(e) => setDate(e.target.value)} />
      </label>

      {preview && (
        <div className="cardio-estimate">
          Спалено ≈ <b>{estimateKcal(preview, weight)} ккал</b>
          {preview.kcalMachine ? ` (тренажер: ${preview.kcalMachine})` : ''}. На наборі доїж <b>~{eatBack(preview, weight)} ккал</b> понад звичну норму.
        </div>
      )}

      {error && <p className="form-error">{error}</p>}
      <Button variant="primary" block onClick={save}>
        Зберегти
      </Button>
      {edit.session?.id !== undefined && (
        <button type="button" className="wo-discard" onClick={() => setConfirmDelete(true)}>
          Видалити кардіо
        </button>
      )}
    </div>
  )
}

/** Sheet to add, review (after a photo) or edit a cardio session. */
export default function CardioEditor({ edit, onClose }: { edit: CardioEdit | null; onClose: () => void }) {
  return (
    <Sheet open={edit !== null} onClose={onClose} title={edit?.session?.id !== undefined ? 'Кардіо' : edit?.draftId !== undefined ? 'Перевір кардіо' : 'Нове кардіо'}>
      {edit && <Form key={edit.session?.id ?? edit.draftId ?? 'new'} edit={edit} onClose={onClose} />}
    </Sheet>
  )
}
