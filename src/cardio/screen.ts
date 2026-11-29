/** Reading a cardio machine's display from a photo with Gemini. */
import { DEFAULT_GEMINI_MODEL, generateJson } from '../ocr/gemini.ts'
import type { CardioMachine } from '../data/types.ts'

const num = { type: 'number', nullable: true }
export const CARDIO_SCHEMA = {
  type: 'object',
  properties: {
    machine: { type: 'string', nullable: true, enum: ['stairs', 'treadmill', 'bike', 'elliptical', 'rower', 'other'] },
    minutes: { ...num, description: 'Total workout time in minutes (e.g. 30:15 -> 30.25)' },
    level: num,
    floors: num,
    steps: num,
    distance_km: num,
    speed_kmh: num,
    incline_percent: num,
    calories: num,
    avg_heart_rate: num,
  },
  required: ['machine', 'minutes', 'level', 'floors', 'steps', 'distance_km', 'speed_kmh', 'incline_percent', 'calories', 'avg_heart_rate'],
}

export const CARDIO_PROMPT = `This photo shows the display of a gym cardio machine after (or during) a workout.
Read the values shown and return JSON with the given schema.

Rules:
- machine: stairs (stair climber / StairMaster / step mill), treadmill, bike (upright or recumbent), elliptical, rower, or other.
- minutes: total elapsed workout time. Convert mm:ss or hh:mm:ss to decimal minutes (32:30 -> 32.5). Not "time remaining" unless that's all there is.
- level: resistance / level / intensity number if shown.
- floors: climbed floors; steps: total steps (stair climbers).
- distance_km: convert miles to km (x1.609) if the display is in miles.
- speed_kmh: current or average speed; convert mph to km/h. incline_percent: incline.
- calories: total calories (kcal) shown. avg_heart_rate: average (or current) heart rate in bpm if shown.
- Use null for anything not visible or not legible. Never guess.`

export interface CardioScreen {
  machine?: CardioMachine
  values: Record<string, string>
}

const n = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v.replace(',', '.'))) ? Number(v.replace(',', '.')) : undefined)
const r = (v: number | undefined, digits = 1) => (v === undefined ? '' : String(Number(v.toFixed(digits))))

/** Gemini's JSON → form values (strings, empty when unknown). */
export function screenToValues(raw: unknown): CardioScreen {
  const g = (raw ?? {}) as Record<string, unknown>
  const machines: CardioMachine[] = ['stairs', 'treadmill', 'bike', 'elliptical', 'rower', 'other']
  const machine = machines.includes(g.machine as CardioMachine) ? (g.machine as CardioMachine) : undefined
  return {
    machine,
    values: {
      minutes: r(n(g.minutes)),
      level: r(n(g.level), 0),
      floors: r(n(g.floors), 0),
      steps: r(n(g.steps), 0),
      distanceKm: r(n(g.distance_km), 2),
      speed: r(n(g.speed_kmh)),
      incline: r(n(g.incline_percent)),
      kcalMachine: r(n(g.calories), 0),
      avgHr: r(n(g.avg_heart_rate), 0),
    },
  }
}

export async function recognizeCardioScreen(image: Blob, key: string, model: string = DEFAULT_GEMINI_MODEL, signal?: AbortSignal) {
  const { raw, model: used } = await generateJson(image, key, model, CARDIO_PROMPT, CARDIO_SCHEMA, signal)
  return { ...screenToValues(raw), model: used }
}
