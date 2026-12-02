/*
 * InBody receipt recognition with Google Gemini (free tier).
 *
 * The phone sends a cropped JPEG of the receipt straight to the Gemini API with the
 * user's own key (stored only on the device). Gemini answers with JSON; we turn it
 * into a canonical receipt text and run it through the same parser as Tesseract, so
 * the same range and cross-checks highlight anything doubtful.
 */
import type { GeminiAttempt } from './diagnostics.ts'
import { parseInbodyText } from './parse'
import type { ParsedScan } from './types'

export type { GeminiAttempt } from './diagnostics.ts'

export const GEMINI_MODELS = ['gemini-3.8-flash', 'gemini-3.6-flash', 'gemini-3.5-flash-lite'] as const
export const DEFAULT_GEMINI_MODEL = GEMINI_MODELS[0]
const API = 'https://generativelanguage.googleapis.com/v1beta'

/** Shape Gemini is asked to return (snake_case, as printed on the receipt). Flat: nested objects made structured output unreliable. */
export interface GeminiScan {
  date: string | null
  height_cm: number | null
  weight_kg: number | null
  muscle_kg: number | null
  fat_kg: number | null
  tbw_l: number | null
  ffm_kg: number | null
  bmi: number | null
  pbf_percent: number | null
  whr: number | null
  visceral_level: number | null
  bmr_kcal: number | null
  fitness_score: number | null
  lean_right_arm: number | null
  lean_left_arm: number | null
  lean_trunk: number | null
  lean_right_leg: number | null
  lean_left_leg: number | null
  fat_right_arm: number | null
  fat_left_arm: number | null
  fat_trunk: number | null
  fat_right_leg: number | null
  fat_left_leg: number | null
}

const SEGMENTS = ['right_arm', 'left_arm', 'trunk', 'right_leg', 'left_leg'] as const

/** Standard JSON Schema: a nullable value is a type array. The OpenAPI flavour is derived from it. */
const num = { type: ['number', 'null'] }
const segProps = (prefix: string) => Object.fromEntries(SEGMENTS.map((s) => [`${prefix}_${s}`, num]))
const GEMINI_PROPERTIES = {
  date: { type: ['string', 'null'], description: 'Scan date as YYYY-MM-DD' },
  height_cm: num,
  weight_kg: num,
  muscle_kg: num,
  fat_kg: num,
  tbw_l: num,
  ffm_kg: num,
  bmi: num,
  pbf_percent: num,
  whr: num,
  visceral_level: num,
  bmr_kcal: num,
  fitness_score: num,
  ...segProps('lean'),
  ...segProps('fat'),
}
export const GEMINI_SCHEMA = {
  type: 'object',
  properties: GEMINI_PROPERTIES,
  required: Object.keys(GEMINI_PROPERTIES),
}

/** OpenAPI-style copy of a JSON Schema: `type: [X, 'null']` becomes `type: X, nullable: true`. */
export function toOpenApiSchema(schema: unknown): unknown {
  if (Array.isArray(schema)) return schema.map(toOpenApiSchema)
  if (!schema || typeof schema !== 'object') return schema
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(schema)) out[k] = k === 'properties' && v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([pk, pv]) => [pk, toOpenApiSchema(pv)])) : toOpenApiSchema(v)
  if (Array.isArray(out.type)) {
    const types = (out.type as string[]).filter((t) => t !== 'null')
    if (types.length !== out.type.length) out.nullable = true
    out.type = types.length === 1 ? types[0] : types[0] ?? 'string'
  }
  return out
}

/** A JSON object with every key of the schema set to null, shown to the model when there is no schema to enforce. */
export function jsonTemplate(schema: unknown): string {
  const props = (schema as { properties?: Record<string, unknown> })?.properties ?? {}
  return JSON.stringify(Object.fromEntries(Object.keys(props).map((k) => [k, null])), null, 2)
}

export const GEMINI_PROMPT = `This photo shows a printed InBody 170 body-composition receipt (thermal paper, English labels).
Read the values exactly as printed and return them as JSON with the given schema.

Rules:
- Use the measured value, never the reference range printed in parentheses (e.g. "(68.9~93.3)").
- date: the header shows MM/DD/YY (e.g. "11/01/26" = 2026-11-01). Return YYYY-MM-DD.
- height_cm: from the header line "Height".
- Body Composition Analysis: weight_kg = Weight, muscle_kg = Muscle, fat_kg = Fat, tbw_l = TBW, ffm_kg = FFM.
- Obesity Analysis: bmi = BMI, pbf_percent = PBF, whr = WHR, visceral_level = Visceral Fat level, bmr_kcal = BMR.
- lean_right_arm, lean_left_arm, lean_trunk, lean_right_leg, lean_left_leg: the "Segmental Lean" table, column "Lean Mass(kg)".
- fat_right_arm, fat_left_arm, fat_trunk, fat_right_leg, fat_left_leg: the "Segmental Fat" table has two numbers per row: PBF(%) then Fat Mass(kg). Return the SECOND number (Fat Mass in kg).
- Return a flat JSON object (no nested objects) with exactly the keys of the schema.
- Ignore "Muscle - Fat Control" and "Impedance".
- Keep the decimals exactly as printed (77.4, 4.61, 0.89). Do not round or guess.
- If a value is not legible, return null for it.`

export class GeminiError extends Error {
  readonly status: number
  readonly finishReason?: string
  /** every request made before this error was thrown */
  attempts?: GeminiAttempt[]
  constructor(status: number, message: string, finishReason?: string) {
    super(message)
    this.name = 'GeminiError'
    this.status = status
    this.finishReason = finishReason
  }
}

/** Human message (Ukrainian) for an API failure. */
export function describeGeminiError(e: unknown): string {
  if (e instanceof GeminiError) {
    if (e.status === 400 && /api key/i.test(e.message)) return 'Ключ Gemini недійсний — перевір його в Налаштуваннях.'
    if (e.status === 401 || e.status === 403) return 'Ключ Gemini не має доступу — перевір його в Налаштуваннях.'
    if (e.status === 429) return 'Ліміт безкоштовних запитів Gemini вичерпано, спробуй пізніше.'
    if (e.status === 404) return 'Модель Gemini недоступна — обери іншу в Налаштуваннях.'
    if (e.status >= 500) return 'Сервер Gemini зараз не відповідає.'
    if (e.status === 0) return `Gemini не дав придатної відповіді (${e.message}).`
    return `Gemini: ${e.message}`
  }
  if (e instanceof TypeError) return 'Немає з’єднання з Gemini.'
  return e instanceof Error ? e.message : String(e)
}

export type RequestFormat = GeminiAttempt['format']

/**
 * Request bodies to try, current API shape first (the structured-output keys changed over time):
 * a) generationConfig.responseFormat.text, b) responseMimeType + responseJsonSchema,
 * c) responseMimeType + responseSchema (OpenAPI flavour), d) no schema, the keys are spelled out in the prompt.
 */
export function requestBodies(
  imageBase64: string,
  mimeType: string,
  prompt: string = GEMINI_PROMPT,
  jsonSchema: object = GEMINI_SCHEMA,
): { format: RequestFormat; body: object }[] {
  const contents = (text: string) => [{ role: 'user', parts: [{ text }, { inline_data: { mime_type: mimeType, data: imageBase64 } }] }]
  const json = 'application/json'
  const templated = `${prompt}\n\nReturn ONLY one flat JSON object with exactly these keys (use null for anything not legible):\n${jsonTemplate(jsonSchema)}`
  return [
    { format: 'a', body: { contents: contents(prompt), generationConfig: { temperature: 0, responseFormat: { text: { mimeType: 'APPLICATION_JSON', schema: jsonSchema } } } } },
    { format: 'b', body: { contents: contents(prompt), generationConfig: { temperature: 0, responseMimeType: json, responseJsonSchema: jsonSchema } } },
    { format: 'c', body: { contents: contents(prompt), generationConfig: { temperature: 0, responseMimeType: json, responseSchema: toOpenApiSchema(jsonSchema) } } },
    { format: 'd', body: { contents: contents(templated), generationConfig: { temperature: 0, responseMimeType: json } } },
  ]
}

/** First balanced top-level `{…}` in the text (string- and escape-aware), or null when it is cut off. */
function firstJsonObject(text: string): string | null {
  const start = text.indexOf('{')
  if (start < 0) return null
  let depth = 0
  let inStr = false
  let esc = false
  for (let i = start; i < text.length; i++) {
    const c = text[i]
    if (inStr) {
      if (esc) esc = false
      else if (c === '\\') esc = true
      else if (c === '"') inStr = false
    } else if (c === '"') inStr = true
    else if (c === '{') depth++
    else if (c === '}' && --depth === 0) return text.slice(start, i + 1)
  }
  return null
}

type Candidate = { finishReason?: string; content?: { parts?: { text?: string; thought?: boolean }[] } }

/** JSON from a generateContent response plus why the model stopped. Throws GeminiError(0) for an unusable answer. */
export function readAnswer(response: unknown): { json: unknown; finishReason?: string } {
  const r = response as { candidates?: Candidate[]; promptFeedback?: { blockReason?: string } }
  const cand = r?.candidates?.[0]
  const finishReason = cand?.finishReason
  if (!cand) throw new GeminiError(0, r?.promptFeedback?.blockReason ? `запит заблоковано (${r.promptFeedback.blockReason})` : 'порожня відповідь', r?.promptFeedback?.blockReason)
  if (finishReason && finishReason !== 'STOP') throw new GeminiError(0, `відповідь не завершена (${finishReason})`, finishReason)
  const text = (cand.content?.parts ?? [])
    .filter((p) => !p.thought)
    .map((p) => p.text ?? '')
    .join('')
    .replace(/```(?:json)?/gi, '')
    .trim()
  if (!text) throw new GeminiError(0, 'порожня відповідь', finishReason)
  const obj = firstJsonObject(text)
  if (obj === null) throw new GeminiError(0, text.includes('{') ? 'JSON обірваний' : 'відповідь не містить JSON', finishReason)
  try {
    return { json: JSON.parse(obj), finishReason }
  } catch {
    throw new GeminiError(0, 'JSON не розібрано', finishReason)
  }
}

/** Pulls the JSON object out of a generateContent response (tolerates ``` fences, skips thought parts). */
export function extractJson(response: unknown): unknown {
  return readAnswer(response).json
}

/** True when an answer has no value at all (every leaf is null / empty). */
export function isEmptyAnswer(v: unknown): boolean {
  if (v === null || v === undefined || v === '') return true
  if (Array.isArray(v)) return v.every(isEmptyAnswer)
  if (typeof v === 'object') return Object.values(v).every(isEmptyAnswer)
  return false
}

const n = (v: unknown): number | null => {
  if (typeof v === 'number' && Number.isFinite(v)) return v
  if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v.replace(',', '.')))) return Number(v.replace(',', '.'))
  return null
}

/**
 * Writes Gemini's values back as a clean receipt and parses that, so the same
 * plausibility and cross-checks as for Tesseract mark anything suspicious.
 */
export function geminiToParsed(raw: unknown): ParsedScan {
  // Flat keys (lean_right_arm …) are what we ask for; the old nested segmental_* shape is still accepted.
  const g = (raw ?? {}) as Record<string, unknown>
  const nested = (v: unknown) => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {})
  const nestedLean = nested(g.segmental_lean_kg)
  const nestedFat = nested(g.segmental_fat_kg)
  const lean = (key: string) => (n(g[`lean_${key}`]) !== null ? g[`lean_${key}`] : nestedLean[key])
  const fat = (key: string) => (n(g[`fat_${key}`]) !== null ? g[`fat_${key}`] : nestedFat[key])
  const lines: string[] = []
  const date = typeof g.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(g.date) ? g.date : null
  const header = date ? `${date.slice(5, 7)}/${date.slice(8, 10)}/${date.slice(2, 4)} 00:00` : ''
  lines.push(`InBody170 ${header}`.trim())
  const h = n(g.height_cm)
  if (h !== null) lines.push(`Height : ${h} cm`)
  const add = (label: string, v: unknown, unit = '') => {
    const x = n(v)
    if (x !== null) lines.push(`${label} ${x}${unit ? ' ' + unit : ''}`)
  }
  lines.push('Body Composition Analysis')
  add('Weight', g.weight_kg, 'kg')
  add('Muscle', g.muscle_kg, 'kg')
  add('Fat', g.fat_kg, 'kg')
  add('TBW', g.tbw_l, 'l')
  add('FFM', g.ffm_kg, 'kg')
  lines.push('Obesity Analysis')
  add('BMI', g.bmi, 'kg/m2')
  add('PBF', g.pbf_percent, '%')
  add('WHR', g.whr)
  add('Visceral Fat', g.visceral_level, 'level')
  add('BMR', g.bmr_kcal, 'kcal')
  const rows: [string, string][] = [
    ['Right Arm', 'right_arm'],
    ['Left Arm', 'left_arm'],
    ['Trunk', 'trunk'],
    ['Right Leg', 'right_leg'],
    ['Left Leg', 'left_leg'],
  ]
  lines.push('Segmental Lean')
  for (const [label, key] of rows) add(label, lean(key), 'Over')
  lines.push('Segmental Fat')
  for (const [label, key] of rows) {
    const x = n(fat(key))
    // The parser expects "PBF% FatMass" in this table; the percentage isn't needed, so write a placeholder.
    if (x !== null) lines.push(`${label} 0.0 ${x} Under`)
  }
  add('Fitness Score', g.fitness_score, 'Points')
  const parsed = parseInbodyText(lines.join('\n'))
  if (!date) parsed.issues = [...parsed.issues.filter((i) => i.field !== 'date'), { field: 'date', message: 'Gemini не прочитав дату, вкажи її.' }]
  return parsed
}

export async function blobToBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer())
  let bin = ''
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(bin)
}

async function call(model: string, key: string, body: object, signal?: AbortSignal): Promise<unknown> {
  const res = await fetch(`${API}/models/${encodeURIComponent(model)}:generateContent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
    body: JSON.stringify(body),
    signal,
  })
  if (!res.ok) {
    let msg = res.statusText
    try {
      msg = ((await res.json()) as { error?: { message?: string } }).error?.message ?? msg
    } catch {
      /* not JSON */
    }
    throw new GeminiError(res.status, msg)
  }
  try {
    return await res.json()
  } catch {
    throw new GeminiError(0, 'відповідь не є JSON')
  }
}

const clip = (s: string) => (s.length > 200 ? s.slice(0, 197) + '…' : s)

/** Which failure to report when everything failed: quota and server problems say more than "unreadable". */
function relevance(a: GeminiAttempt): number {
  if (a.status === 429) return 5
  if (a.status >= 500) return 4
  if (a.status === 0) return 3
  if (a.status === 400) return 2
  if (a.status === 404) return 1
  return 0
}

export function mostRelevantAttempt(attempts: readonly GeminiAttempt[]): GeminiAttempt | undefined {
  let best: GeminiAttempt | undefined
  for (const a of attempts) if (a.status !== 200 && (!best || relevance(a) >= relevance(best))) best = a
  return best
}

/**
 * Sends an image with a prompt and gets JSON back. Tries the current structured-output
 * request format, then older ones (400 or an unusable answer = try the next format);
 * on a missing/limited model (404/429/5xx) or a hanging one falls back to the next free model.
 * Every request is recorded in `attempts` (also attached to a thrown error).
 */
export async function generateJson(
  image: Blob,
  key: string,
  model: string = DEFAULT_GEMINI_MODEL,
  prompt: string,
  schema: object,
  signal?: AbortSignal,
  /** abort a single request after this long and try the next format/model */
  perCallMs?: number,
  opts: { log?: GeminiAttempt[]; tag?: string } = {},
): Promise<{ raw: unknown; model: string; format: RequestFormat; attempts: GeminiAttempt[] }> {
  const data = await blobToBase64(image)
  const bodies = requestBodies(data, image.type || 'image/jpeg', prompt, schema)
  const models = [model, ...GEMINI_MODELS.filter((m) => m !== model)]
  const attempts = opts.log ?? []
  const record = (a: GeminiAttempt) => attempts.push(opts.tag ? { ...a, tag: opts.tag } : a)
  const fail = (e: unknown): never => {
    if (e instanceof Error) (e as GeminiError).attempts = attempts
    throw e
  }
  for (const m of models) {
    for (const { format, body } of bodies) {
      const attempt = new AbortController()
      const onAbort = () => attempt.abort()
      signal?.addEventListener('abort', onAbort)
      let timedOut = false
      const timer = perCallMs ? setTimeout(() => ((timedOut = true), attempt.abort()), perCallMs) : undefined
      try {
        const { json, finishReason } = readAnswer(await call(m, key, body, attempt.signal))
        // Without a schema, an all-null object just means the model ignored our keys or saw nothing.
        if (format === 'd' && isEmptyAnswer(json)) throw new GeminiError(0, 'усі значення порожні', finishReason)
        record({ model: m, format, status: 200, message: 'OK', ...(finishReason ? { finishReason } : {}) })
        return { raw: json, model: m, format, attempts }
      } catch (e) {
        if (timedOut && !signal?.aborted) {
          record({ model: m, format, status: 0, message: `не відповів за ${Math.round(perCallMs! / 1000)} с` })
          break // this model hangs: try the next one
        }
        const status = e instanceof GeminiError ? e.status : 0
        const message = clip(e instanceof Error ? (e instanceof GeminiError ? e.message : `${e.name}: ${e.message}`) : String(e))
        const finishReason = e instanceof GeminiError ? e.finishReason : undefined
        record({ model: m, format, status, message, ...(finishReason ? { finishReason } : {}) })
        const badKey = e instanceof GeminiError && (e.status === 401 || e.status === 403 || (e.status === 400 && /api key/i.test(e.message)))
        if (badKey || e instanceof TypeError || (e instanceof DOMException && e.name === 'AbortError')) fail(e) // other models won't help
        if (e instanceof GeminiError && e.status === 400) continue // format/schema not understood: try the next one
        if (!(e instanceof GeminiError) || e.status === 0) continue // unusable answer (cut off, not JSON, blocked): try the next format
        break // 404 / 429 / 5xx and the rest: next model
      } finally {
        clearTimeout(timer)
        signal?.removeEventListener('abort', onAbort)
      }
    }
  }
  const worst = mostRelevantAttempt(attempts)
  return fail(new GeminiError(worst?.status ?? 0, worst?.message ?? 'жодна модель не відповіла', worst?.finishReason))
}

/** Whether a parsed receipt has at least one of the numbers that make it worth saving. */
export function hasCoreValues(p: ParsedScan): boolean {
  return [p.weight, p.muscle, p.fatKg, p.pbf].some((v) => v !== null && v !== undefined)
}

/**
 * Recognises an InBody receipt image with Gemini. If the answer has no core values
 * (weight, muscle, fat), tries once more with `retryImage()` (the whole photo: the
 * paper crop may have cut the receipt) before giving up.
 */
export async function recognizeWithGemini(
  image: Blob,
  key: string,
  model: string = DEFAULT_GEMINI_MODEL,
  signal?: AbortSignal,
  opts: { retryImage?: () => Promise<Blob>; log?: GeminiAttempt[] } = {},
): Promise<{ parsed: ParsedScan; raw: unknown; model: string; attempts: GeminiAttempt[] }> {
  const log = opts.log ?? []
  const first = await generateJson(image, key, model, GEMINI_PROMPT, GEMINI_SCHEMA, signal, undefined, { log, tag: opts.retryImage ? 'обрізане фото' : undefined })
  let parsed = geminiToParsed(first.raw)
  if (hasCoreValues(parsed)) return { parsed, raw: first.raw, model: first.model, attempts: log }
  log[log.length - 1].message = 'OK, але цифр чека немає'
  if (opts.retryImage) {
    const whole = await opts.retryImage()
    const second = await generateJson(whole, key, first.model, GEMINI_PROMPT, GEMINI_SCHEMA, signal, undefined, { log, tag: 'усе фото' })
    parsed = geminiToParsed(second.raw)
    if (hasCoreValues(parsed)) return { parsed, raw: second.raw, model: second.model, attempts: log }
    log[log.length - 1].message = 'OK, але цифр чека немає'
  }
  const err = new GeminiError(0, 'цифр чека не знайдено')
  err.attempts = log
  throw err
}

/** Cheap key check for the Settings screen. */
export async function checkGeminiKey(key: string): Promise<{ ok: true } | { ok: false; message: string }> {
  try {
    const res = await fetch(`${API}/models?pageSize=1`, { headers: { 'x-goog-api-key': key } })
    if (res.ok) return { ok: true }
    let msg = res.statusText
    try {
      msg = ((await res.json()) as { error?: { message?: string } }).error?.message ?? msg
    } catch {
      /* ignore */
    }
    return { ok: false, message: describeGeminiError(new GeminiError(res.status, msg)) }
  } catch (e) {
    return { ok: false, message: describeGeminiError(e) }
  }
}
