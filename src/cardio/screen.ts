/** Reading a cardio machine's display from a photo with Gemini. */
import { DEFAULT_GEMINI_MODEL, generateJson, type GeminiAttempt } from '../ocr/gemini.ts'
import type { CardioMachine } from '../data/types.ts'

/** Standard JSON Schema (nullable = type array); gemini.ts derives the OpenAPI flavour from it. */
const num = { type: ['number', 'null'] }
export const CARDIO_SCHEMA = {
  type: 'object',
  properties: {
    // no enum here: an enum on a nullable field made structured output run on until the timeout
    machine: { type: ['string', 'null'], description: 'One of: stairs, treadmill, bike, elliptical, rower, other' },
    minutes: num,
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

const SYNONYMS: [RegExp, CardioMachine][] = [
  [/stair|step|climb/, 'stairs'],
  [/tread|run/, 'treadmill'],
  [/bike|cycl/, 'bike'],
  [/ellip|cross/, 'elliptical'],
  [/row/, 'rower'],
]
function toMachine(v: unknown): CardioMachine | undefined {
  if (typeof v !== 'string') return undefined
  const t = v.toLowerCase().trim()
  if (t === 'other') return 'other'
  return SYNONYMS.find(([re]) => re.test(t))?.[1]
}

/** Gemini's JSON → form values (strings, empty when unknown). */
export function screenToValues(raw: unknown): CardioScreen {
  const g = (raw ?? {}) as Record<string, unknown>
  const machine = toMachine(g.machine)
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

export async function recognizeCardioScreen(image: Blob, key: string, model: string = DEFAULT_GEMINI_MODEL, signal?: AbortSignal, log?: GeminiAttempt[]) {
  const { raw, model: used, attempts } = await generateJson(image, key, model, CARDIO_PROMPT, CARDIO_SCHEMA, signal, 30_000, { log })
  return { ...screenToValues(raw), model: used, attempts }
}
