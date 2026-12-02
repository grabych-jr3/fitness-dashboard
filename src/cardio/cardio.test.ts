import { describe, expect, it } from 'vitest'
import type { CardioSession } from '../data/types.ts'
import { cardioPlan, eatBack, effortSplit, estimateKcal, paceOf, parseCardioForm, sessionTarget, weeklyMinutes, weekMinutes } from './cardio.ts'

let t = 0
const C = (date: string, minutes: number, extra: Partial<CardioSession> = {}): CardioSession => ({ date, machine: 'stairs', minutes, effort: 'moderate', createdAt: ++t, ...extra })

describe('cardio', () => {
  it('estimates calories from weight, time and intensity', () => {
    expect(estimateKcal({ machine: 'stairs', effort: 'moderate', minutes: 30 }, 78)).toBe(351)
  })
  it('eat-back uses the smaller number and subtracts rest', () => {
    // estimate 351, machine 500 -> 351 * 8/9 = 312 -> 310
    expect(eatBack(C('2026-11-30', 30, { kcalMachine: 500 }), 78)).toBe(310)
    // machine lower: 250 * 8/9 = 222 -> 220
    expect(eatBack(C('2026-11-30', 30, { kcalMachine: 250 }), 78)).toBe(220)
  })
  it('weekly minutes', () => {
    const s = [C('2026-11-23', 30), C('2026-11-26', 25), C('2026-11-30', 20)]
    expect(weekMinutes(s, '2026-11-29')).toBe(55)
    expect(weeklyMinutes(s, '2026-12-01', 2)).toEqual([
      { week: '2026-11-23', minutes: 55 },
      { week: '2026-11-30', minutes: 20 },
    ])
  })
  it('effort split and pace', () => {
    expect(effortSplit([C('1', 30), C('2', 10, { effort: 'hard' })])).toEqual({ easy: 0, moderate: 30, hard: 10 })
    expect(paceOf(C('1', 20, { floors: 60 }))).toEqual({ value: 3, unit: 'пов./хв' })
    expect(paceOf(C('1', 30, { machine: 'treadmill', distanceKm: 3 }))?.value).toBe(6)
    expect(paceOf(C('1', 30))).toBeNull()
  })
  it('session target splits the weekly goal', () => {
    expect(sessionTarget(60, 2)).toBe(30)
    expect(sessionTarget(60, 0)).toBe(30)
    expect(sessionTarget(60, 3)).toBe(20)
  })
  it('plan: time first, then level; hard repeats', () => {
    expect(cardioPlan([], 'stairs', 30).action).toBe('first')
    expect(cardioPlan([C('1', 20, { level: 8 })], 'stairs', 30)).toMatchObject({ action: 'up-time', minutes: 25, level: 8 })
    expect(cardioPlan([C('1', 30, { level: 8 })], 'stairs', 30)).toMatchObject({ action: 'up-level', minutes: 30, level: 9 })
    expect(cardioPlan([C('1', 30, { level: 8, effort: 'hard' })], 'stairs', 30)).toMatchObject({ action: 'hold', level: 8 })
    expect(cardioPlan([C('1', 30, { machine: 'bike', level: 3 }), C('2', 30, { level: 8 })], 'bike', 30).level).toBe(4)
  })
  it('parses the form', () => {
    expect(parseCardioForm({ minutes: '30', level: '8', floors: '', kcalMachine: '320' })).toEqual({ ok: true, value: { minutes: 30, level: 8, kcalMachine: 320 } })
    expect(parseCardioForm({ minutes: '' }).ok).toBe(false)
    expect(parseCardioForm({ minutes: '30', avgHr: '400' }).ok).toBe(false)
    expect(parseCardioForm({ minutes: '25,5', distanceKm: '3,2' })).toMatchObject({ ok: true, value: { minutes: 25.5, distanceKm: 3.2 } })
  })
})

describe('screenToValues', async () => {
  const { screenToValues } = await import('./screen.ts')
  it('maps Gemini fields to the form', () => {
    expect(screenToValues({ machine: 'stairs', minutes: 30.25, level: 8, floors: 92, steps: null, calories: '412', avg_heart_rate: 151.4 })).toEqual({
      machine: 'stairs',
      values: { minutes: '30.3', level: '8', floors: '92', steps: '', distanceKm: '', speed: '', incline: '', kcalMachine: '412', avgHr: '151' },
    })
    expect(screenToValues({ machine: 'spaceship' }).machine).toBeUndefined()
  })
})

describe('Gemini for machine screens', () => {
  it('maps loose machine names', async () => {
    const { screenToValues } = await import('./screen.ts')
    expect(screenToValues({ machine: 'StairMaster stair climber' }).machine).toBe('stairs')
    expect(screenToValues({ machine: 'Treadmill' }).machine).toBe('treadmill')
    expect(screenToValues({ machine: null }).machine).toBeUndefined()
  })

  it('a hanging request moves on to the next model instead of eating the whole timeout', async () => {
    const { generateJson } = await import('../ocr/gemini.ts')
    const calls: string[] = []
    const orig = globalThis.fetch
    globalThis.fetch = ((url: string, init: RequestInit) => {
      calls.push(url)
      if (url.includes('gemini-3.8-flash'))
        return new Promise((_, reject) => init.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError'))))
      return Promise.resolve(new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: '{"minutes": 30}' }] } }] }), { status: 200 }))
    }) as typeof fetch
    try {
      const r = await generateJson(new Blob(['x'], { type: 'image/jpeg' }), 'k', 'gemini-3.8-flash', 'p', {}, undefined, 50)
      expect(r).toMatchObject({ raw: { minutes: 30 }, model: 'gemini-3.6-flash' })
      expect(r.attempts.map((a) => `${a.model}/${a.format}/${a.status}`)).toEqual(['gemini-3.8-flash/a/0', 'gemini-3.6-flash/a/200'])
      expect(calls).toHaveLength(2)
    } finally {
      globalThis.fetch = orig
    }
  })
})
