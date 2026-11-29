/** Cardio: machines, calorie estimates, weekly totals and the next-session target. Pure. */
import { addDays, weekRange } from '../data/dates.ts'
import type { CardioEffort, CardioMachine, CardioSession, IsoDate } from '../data/types.ts'

export type CardioField = 'level' | 'floors' | 'steps' | 'distanceKm' | 'speed' | 'incline'

export interface MachineInfo {
  label: string
  emoji: string
  /** machine-specific fields shown in the form */
  fields: CardioField[]
  /** metabolic equivalents for easy / moderate / hard (Compendium of Physical Activities, rounded) */
  met: Record<CardioEffort, number>
}

export const MACHINES: Record<CardioMachine, MachineInfo> = {
  stairs: { label: 'Сходи', emoji: '🪜', fields: ['level', 'floors', 'steps'], met: { easy: 6, moderate: 9, hard: 11 } },
  treadmill: { label: 'Доріжка', emoji: '🏃', fields: ['speed', 'incline', 'distanceKm'], met: { easy: 3.5, moderate: 6, hard: 9.8 } },
  bike: { label: 'Велотренажер', emoji: '🚴', fields: ['level', 'distanceKm'], met: { easy: 4, moderate: 6.8, hard: 10 } },
  elliptical: { label: 'Еліпс', emoji: '⭕', fields: ['level', 'distanceKm'], met: { easy: 5, moderate: 7, hard: 9 } },
  rower: { label: 'Гребля', emoji: '🚣', fields: ['level', 'distanceKm'], met: { easy: 4.8, moderate: 7, hard: 10 } },
  other: { label: 'Інше', emoji: '❤️', fields: [], met: { easy: 4, moderate: 6, hard: 8 } },
}

export const MACHINE_ORDER: CardioMachine[] = ['stairs', 'treadmill', 'bike', 'elliptical', 'rower', 'other']

export const FIELD_LABEL: Record<CardioField, { label: string; unit: string; decimal: boolean }> = {
  level: { label: 'Рівень', unit: '', decimal: false },
  floors: { label: 'Поверхи', unit: '', decimal: false },
  steps: { label: 'Кроки', unit: '', decimal: false },
  distanceKm: { label: 'Дистанція', unit: 'км', decimal: true },
  speed: { label: 'Швидкість', unit: 'км/год', decimal: true },
  incline: { label: 'Нахил', unit: '%', decimal: true },
}

export const EFFORT_LABEL: Record<CardioEffort, string> = { easy: 'Легко', moderate: 'Помірно', hard: 'Важко' }
export const EFFORT_HINT: Record<CardioEffort, string> = {
  easy: 'можна вільно говорити',
  moderate: 'говориш короткими фразами',
  hard: 'важко сказати кілька слів',
}

export const DEFAULT_GOAL_MINUTES = 60

/** Calories burned, estimated from body weight, duration and intensity (gross, like machines show). */
export function estimateKcal(s: Pick<CardioSession, 'machine' | 'effort' | 'minutes'>, weightKg: number): number {
  return Math.round(MACHINES[s.machine].met[s.effort] * weightKg * (s.minutes / 60))
}

/**
 * Extra food to eat on a bulk: the smaller of machine and own estimate (machines tend
 * to overstate), minus what the body would burn at rest anyway (1 MET). Rounded to 10.
 */
export function eatBack(s: CardioSession, weightKg: number): number {
  const met = MACHINES[s.machine].met[s.effort]
  const est = estimateKcal(s, weightKg)
  const base = s.kcalMachine && s.kcalMachine > 0 ? Math.min(s.kcalMachine, est) : est
  return Math.round((base * (met - 1)) / met / 10) * 10
}

export function weekMinutes(sessions: readonly CardioSession[], today: IsoDate): number {
  const { from, to } = weekRange(today)
  return sessions.filter((s) => s.date >= from && s.date <= to).reduce((a, s) => a + s.minutes, 0)
}

/** Minutes per week (Monday first) for the last `weeks` weeks, oldest first. */
export function weeklyMinutes(sessions: readonly CardioSession[], today: IsoDate, weeks: number): { week: IsoDate; minutes: number }[] {
  const lastMonday = weekRange(today).from
  return Array.from({ length: weeks }, (_, i) => {
    const week = addDays(lastMonday, -7 * (weeks - 1 - i))
    const end = addDays(week, 6)
    const inWeek = sessions.filter((s) => s.date >= week && s.date <= end)
    return { week, minutes: inWeek.reduce((a, s) => a + s.minutes, 0) }
  })
}

export function effortSplit(sessions: readonly CardioSession[]): Record<CardioEffort, number> {
  const out: Record<CardioEffort, number> = { easy: 0, moderate: 0, hard: 0 }
  for (const s of sessions) out[s.effort] += s.minutes
  return out
}

/** Pace that shows endurance growing: floors (or steps) per minute on stairs, km/h elsewhere. */
export function paceOf(s: CardioSession): { value: number; unit: string } | null {
  if (s.minutes <= 0) return null
  if (s.machine === 'stairs') {
    if (s.floors) return { value: s.floors / s.minutes, unit: 'пов./хв' }
    if (s.steps) return { value: s.steps / s.minutes, unit: 'кроків/хв' }
    return null
  }
  if (s.distanceKm) return { value: (s.distanceKm / s.minutes) * 60, unit: 'км/год' }
  return null
}

/** Planned minutes per session: the weekly goal split over cardio days (2 if none chosen). */
export function sessionTarget(goalMinutes: number, cardioDays: number): number {
  return Math.max(10, Math.round(goalMinutes / Math.max(1, cardioDays || 2) / 5) * 5)
}

export type CardioAction = 'first' | 'up-time' | 'up-level' | 'hold'

export interface CardioPlan {
  action: CardioAction
  minutes: number
  level?: number
  last?: CardioSession
  reason: string
}

export const CARDIO_ACTION_LABEL: Record<CardioAction, string> = { first: 'перший раз', 'up-time': '↑ час', 'up-level': '↑ рівень', hold: 'тримати' }
/** progression.css badge class for each action */
export const CARDIO_BADGE: Record<CardioAction, string> = { first: 'first', 'up-time': 'up-reps', 'up-level': 'up-weight', hold: 'hold' }

/**
 * Same idea as double progression: first reach the planned duration, then go a level
 * higher at that duration. A hard session is repeated before anything goes up.
 */
export function cardioPlan(history: readonly CardioSession[], machine: CardioMachine, target: number): CardioPlan {
  const last = [...history].filter((s) => s.machine === machine).sort((a, b) => a.date.localeCompare(b.date) || a.createdAt - b.createdAt).at(-1)
  if (!last) return { action: 'first', minutes: target, reason: `Перший раз: ${target} хв у помірному темпі — коли можеш говорити короткими фразами.` }
  if (last.minutes < target) {
    const minutes = Math.min(target, last.minutes + 5)
    return { action: 'up-time', minutes, level: last.level, last, reason: `Той самий рівень, +${minutes - last.minutes} хв — до цілі ${target} хв.` }
  }
  if (last.effort === 'hard') return { action: 'hold', minutes: last.minutes, level: last.level, last, reason: 'Минулого разу було важко — повтори так само, поки не стане помірно.' }
  if (last.level !== undefined) return { action: 'up-level', minutes: target, level: last.level + 1, last, reason: `Ціль за часом є — рівень ${last.level + 1}, ті самі ${target} хв.` }
  return {
    action: 'hold',
    minutes: target,
    last,
    reason: machine === 'treadmill' ? 'Ціль за часом є — додай трохи швидкості або нахилу.' : 'Ціль за часом є — додай трохи інтенсивності.',
  }
}

/** Form values (strings) → session fields; returns an error text for a bad value. */
export function parseCardioForm(v: Record<string, string>): { ok: true; value: Omit<CardioSession, 'id' | 'createdAt' | 'machine' | 'effort' | 'date'> } | { ok: false; error: string } {
  const num = (k: string) => {
    const t = (v[k] ?? '').trim().replace(',', '.')
    return t === '' ? undefined : Number(t)
  }
  const minutes = num('minutes')
  if (minutes === undefined || !Number.isFinite(minutes) || minutes <= 0 || minutes > 600) return { ok: false, error: 'Вкажи тривалість у хвилинах (1–600).' }
  const out: Record<string, number | undefined> = { minutes }
  const limits: Record<string, number> = { level: 100, floors: 2000, steps: 100000, distanceKm: 200, speed: 40, incline: 40, kcalMachine: 5000, avgHr: 230 }
  for (const [k, max] of Object.entries(limits)) {
    const x = num(k)
    if (x === undefined) continue
    if (!Number.isFinite(x) || x < 0 || x > max) return { ok: false, error: `Перевір поле «${k in FIELD_LABEL ? FIELD_LABEL[k as CardioField].label : k === 'kcalMachine' ? 'Ккал' : 'Пульс'}».` }
    out[k] = x
  }
  return { ok: true, value: out as Omit<CardioSession, 'id' | 'createdAt' | 'machine' | 'effort' | 'date'> }
}

export function fmtCardio(s: CardioSession): string {
  const parts = [`${Math.round(s.minutes)} хв`]
  if (s.level !== undefined) parts.push(`рів. ${s.level}`)
  if (s.floors !== undefined) parts.push(`${s.floors} пов.`)
  else if (s.steps !== undefined) parts.push(`${s.steps} кроків`)
  if (s.distanceKm !== undefined) parts.push(`${s.distanceKm} км`)
  return parts.join(' · ')
}
