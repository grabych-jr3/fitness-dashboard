/** Cardio storage helpers. */
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../data/db.ts'
import { weightSeries } from '../data/queries.ts'
import type { CardioSession } from '../data/types.ts'
import { discardScan } from '../measure/scanJobs.ts'

/** Body weight used for calorie estimates: the latest weigh-in or scan. */
export const FALLBACK_WEIGHT = 75
export async function currentWeight(): Promise<number> {
  return (await weightSeries()).at(-1)?.weight ?? FALLBACK_WEIGHT
}

export function useCardio(): CardioSession[] | undefined {
  return useLiveQuery(() => db.cardio.orderBy('date').toArray(), [])
}

export function useCurrentWeight(): number {
  return useLiveQuery(currentWeight, []) ?? FALLBACK_WEIGHT
}

/** Saves a new or edited session; a recognised photo draft is removed with its photo. */
export async function saveCardio(session: CardioSession, draftId?: number): Promise<number> {
  const id = session.id !== undefined ? (await db.cardio.put(session), session.id) : ((await db.cardio.add({ ...session, createdAt: Date.now() })) as number)
  if (draftId !== undefined) await discardScan(draftId)
  return id
}

export const deleteCardio = (id: number) => db.cardio.delete(id)

export async function startCardioTimer(): Promise<void> {
  await db.settings.update('main', { cardioStartedAt: Date.now() })
}

/** Stops the timer and returns the elapsed minutes (rounded, at least 1). */
export async function stopCardioTimer(): Promise<number> {
  const s = await db.settings.get('main')
  await db.settings.update('main', { cardioStartedAt: undefined })
  return s?.cardioStartedAt ? Math.max(1, Math.round((Date.now() - s.cardioStartedAt) / 60000)) : 0
}
