import { afterEach, describe, expect, it, vi } from 'vitest'
import { extractJson, GeminiError, geminiToParsed, generateJson, GEMINI_SCHEMA, recognizeWithGemini, requestBodies, toOpenApiSchema } from './gemini.ts'

const RECEIPT = {
  date: '2026-11-01',
  height_cm: 192,
  weight_kg: 77.4,
  muscle_kg: 41.4,
  fat_kg: 5.6,
  tbw_l: 52.8,
  ffm_kg: 71.8,
  bmi: 21.0,
  pbf_percent: 7.2,
  whr: 0.89,
  visceral_level: 1,
  bmr_kcal: 1921,
  fitness_score: 79,
  segmental_lean_kg: { right_arm: 4.61, left_arm: 4.77, trunk: 34.5, right_leg: 11.91, left_leg: 11.92 },
  segmental_fat_kg: { right_arm: 0.1, left_arm: 0.1, trunk: 2.1, right_leg: 1.1, left_leg: 1.1 },
}

const reply = (obj: unknown) => ({ candidates: [{ content: { parts: [{ text: '```json\n' + JSON.stringify(obj) + '\n```' }] } }] })
const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200 })
const fail = (status: number, message: string) => new Response(JSON.stringify({ error: { message } }), { status })

afterEach(() => vi.unstubAllGlobals())

describe('geminiToParsed', () => {
  it('maps a full answer to every field with no doubts', () => {
    const p = geminiToParsed(RECEIPT)
    expect(p).toMatchObject({ date: '2026-11-01', weight: 77.4, muscle: 41.4, fatKg: 5.6, tbw: 52.8, ffm: 71.8, bmi: 21, pbf: 7.2, whr: 0.89, visceral: 1, bmr: 1921, fitnessScore: 79 })
    expect(p.lean).toEqual({ ra: 4.61, la: 4.77, tr: 34.5, rl: 11.91, ll: 11.92 })
    expect(p.fat).toEqual({ ra: 0.1, la: 0.1, tr: 2.1, rl: 1.1, ll: 1.1 })
    expect(p.issues).toEqual([])
  })

  it('flags a value that breaks the cross-checks and a missing date', () => {
    const p = geminiToParsed({ ...RECEIPT, date: null, pbf_percent: 17.2 })
    const fields = p.issues.map((i) => i.field)
    expect(fields).toContain('pbf')
    expect(fields).toContain('date')
  })

  it('accepts numbers sent as strings and leaves unknown fields empty', () => {
    const p = geminiToParsed({ weight_kg: '77,4', muscle_kg: null })
    expect(p.weight).toBe(77.4)
    expect(p.muscle).toBeNull()
  })
})

describe('extractJson', () => {
  it('reads JSON inside code fences', () => {
    expect(extractJson(reply({ a: 1 }))).toEqual({ a: 1 })
  })
  it('rejects an empty answer', () => {
    expect(() => extractJson({ candidates: [] })).toThrow(GeminiError)
  })
})

describe('recognizeWithGemini', () => {
  const image = new Blob([new Uint8Array([1, 2, 3])], { type: 'image/jpeg' })

  it('sends the key in a header and the photo inline', async () => {
    const fetchMock = vi.fn(async () => ok(reply(RECEIPT)))
    vi.stubGlobal('fetch', fetchMock)
    const r = await recognizeWithGemini(image, 'KEY', 'gemini-3.8-flash')
    expect(r.parsed.weight).toBe(77.4)
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toContain('/models/gemini-3.8-flash:generateContent')
    expect(url).not.toContain('KEY')
    expect((init.headers as Record<string, string>)['x-goog-api-key']).toBe('KEY')
    const body = JSON.parse(String(init.body))
    expect(body.contents[0].parts[1].inline_data.mime_type).toBe('image/jpeg')
  })

  it('falls back to an older request format on 400', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(fail(400, 'Unknown name "responseFormat"')).mockResolvedValueOnce(ok(reply(RECEIPT)))
    vi.stubGlobal('fetch', fetchMock)
    const r = await recognizeWithGemini(image, 'KEY')
    expect(r.parsed.bmr).toBe(1921)
    expect(JSON.parse(String(fetchMock.mock.calls[1][1].body)).generationConfig.responseMimeType).toBe('application/json')
  })

  it('falls back to another free model on 404 / 429', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(fail(429, 'quota')).mockResolvedValueOnce(ok(reply(RECEIPT)))
    vi.stubGlobal('fetch', fetchMock)
    const r = await recognizeWithGemini(image, 'KEY', 'gemini-3.8-flash')
    expect(r.model).toBe('gemini-3.6-flash')
  })

  it('stops on a bad key', async () => {
    const fetchMock = vi.fn(async () => fail(400, 'API key not valid. Please pass a valid API key.'))
    vi.stubGlobal('fetch', fetchMock)
    await expect(recognizeWithGemini(image, 'BAD')).rejects.toMatchObject({ status: 400 })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('builds four request variants from one schema', () => {
    const v = requestBodies('AAA', 'image/jpeg')
    expect(v.map((x) => x.format)).toEqual(['a', 'b', 'c', 'd'])
    const cfg = v.map((x) => (x.body as { generationConfig: Record<string, unknown> }).generationConfig)
    expect(cfg[0].responseFormat).toEqual({ text: { mimeType: 'APPLICATION_JSON', schema: GEMINI_SCHEMA } })
    expect(cfg[1]).toMatchObject({ responseMimeType: 'application/json', responseJsonSchema: GEMINI_SCHEMA })
    expect(JSON.stringify(cfg[2].responseSchema)).toContain('"nullable":true')
    expect(JSON.stringify(cfg[2].responseSchema)).not.toContain('"null"')
    expect(cfg[3]).toEqual({ temperature: 0, responseMimeType: 'application/json' })
    const prompt = (v[3].body as { contents: { parts: { text: string }[] }[] }).contents[0].parts[0].text
    expect(prompt).toContain('"lean_right_arm": null')
    expect(prompt).toContain('"weight_kg": null')
  })

  it('the schema is flat and nullable is a type array', () => {
    const props = GEMINI_SCHEMA.properties as Record<string, { type: unknown }>
    expect(Object.values(props).every((p) => Array.isArray(p.type) && !JSON.stringify(p).includes('"object"'))).toBe(true)
    expect(props.lean_trunk).toBeDefined()
    expect(toOpenApiSchema({ type: ['number', 'null'] })).toEqual({ type: 'number', nullable: true })
  })
})

const FLAT = {
  date: '2026-11-01', height_cm: 192, weight_kg: 77.4, muscle_kg: 41.4, fat_kg: 5.6, tbw_l: 52.8, ffm_kg: 71.8, bmi: 21.0, pbf_percent: 7.2, whr: 0.89,
  visceral_level: 1, bmr_kcal: 1921, fitness_score: 79,
  lean_right_arm: 4.61, lean_left_arm: 4.77, lean_trunk: 34.5, lean_right_leg: 11.91, lean_left_leg: 11.92,
  fat_right_arm: 0.1, fat_left_arm: 0.1, fat_trunk: 2.1, fat_right_leg: 1.1, fat_left_leg: 1.1,
}
const NULLS = Object.fromEntries(Object.keys(FLAT).map((k) => [k, null]))
const plain = (text: string, extra: object = {}) => ok({ candidates: [{ content: { parts: [{ text }] }, ...extra }] })
const bodyOf = (fetchMock: ReturnType<typeof vi.fn>, i: number) => JSON.parse(String(fetchMock.mock.calls[i][1].body))

describe('structured-output fallbacks', () => {
  const image = new Blob([new Uint8Array([1, 2, 3])], { type: 'image/jpeg' })

  it('format a rejected with 400, format b returns flat keys', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(fail(400, 'Invalid JSON payload received. Unknown name "responseFormat"')).mockResolvedValueOnce(plain(JSON.stringify(FLAT)))
    vi.stubGlobal('fetch', fetchMock)
    const r = await recognizeWithGemini(image, 'KEY')
    expect(r.parsed).toMatchObject({ weight: 77.4, muscle: 41.4, fatKg: 5.6, pbf: 7.2 })
    expect(r.parsed.lean).toEqual({ ra: 4.61, la: 4.77, tr: 34.5, rl: 11.91, ll: 11.92 })
    expect(r.parsed.fat?.tr).toBe(2.1)
    expect(bodyOf(fetchMock, 0).generationConfig.responseFormat.text.mimeType).toBe('APPLICATION_JSON')
    expect(bodyOf(fetchMock, 1).generationConfig.responseJsonSchema).toBeDefined()
    expect(r.attempts.map((a) => `${a.format}:${a.status}`)).toEqual(['a:400', 'b:200'])
  })

  it('truncated JSON or MAX_TOKENS moves to the next format of the same model, not the next model', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(plain('{"weight_kg": 77.4, "muscle_kg": 4'))
      .mockResolvedValueOnce(plain(JSON.stringify(FLAT), { finishReason: 'MAX_TOKENS' }))
      .mockResolvedValueOnce(plain(JSON.stringify(FLAT), { finishReason: 'STOP' }))
    vi.stubGlobal('fetch', fetchMock)
    const r = await generateJson(image, 'KEY', 'gemini-3.8-flash', 'p', GEMINI_SCHEMA)
    expect(r.model).toBe('gemini-3.8-flash')
    expect(r.format).toBe('c')
    expect(String(fetchMock.mock.calls[2][0])).toContain('gemini-3.8-flash')
    expect(r.attempts.map((a) => a.status)).toEqual([0, 0, 200])
    expect(r.attempts[1].finishReason).toBe('MAX_TOKENS')
  })

  it('SAFETY / RECITATION / empty text are unusable answers, not a reason to switch model', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(plain('', { finishReason: 'SAFETY' }))
      .mockResolvedValueOnce(plain('   ', { finishReason: 'STOP' }))
      .mockResolvedValueOnce(plain('no json here'))
      .mockResolvedValueOnce(plain(JSON.stringify(FLAT)))
    vi.stubGlobal('fetch', fetchMock)
    const r = await generateJson(image, 'KEY', 'gemini-3.8-flash', 'p', GEMINI_SCHEMA)
    expect(r.format).toBe('d')
    expect(r.model).toBe('gemini-3.8-flash')
    expect(r.attempts.map((a) => a.message.slice(0, 20))).toHaveLength(4)
  })

  it('429 on the first model goes to the next model', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(fail(429, 'quota')).mockResolvedValueOnce(plain(JSON.stringify(FLAT)))
    vi.stubGlobal('fetch', fetchMock)
    const r = await recognizeWithGemini(image, 'KEY', 'gemini-3.8-flash')
    expect(r.model).toBe('gemini-3.6-flash')
    expect(String(fetchMock.mock.calls[1][0])).toContain('gemini-3.6-flash')
    expect(bodyOf(fetchMock, 1).generationConfig.responseFormat).toBeDefined()
  })

  it('ignores thought parts and reads fenced JSON', () => {
    const parts = [
      { thought: true, text: 'Let me think {not json}' },
      { text: '```json\n{"weight_kg": 77.4, "note": "a } b"}\n```' },
    ]
    const response = { candidates: [{ finishReason: 'STOP', content: { parts } }] }
    expect(extractJson(response)).toEqual({ weight_kg: 77.4, note: 'a } b' })
  })

  it('takes the first balanced object when the model adds chatter', () => {
    const text = 'Here: {"a": {"b": 1}} hope it helps {x}'
    expect(extractJson({ candidates: [{ content: { parts: [{ text }] } }] })).toEqual({ a: { b: 1 } })
  })

  it('rejects a truncated object', () => {
    expect(() => extractJson({ candidates: [{ content: { parts: [{ text: '{"a": 1, "b":' }] } }] })).toThrow(/обірваний/)
  })

  it('still reads the old nested segmental_* shape', () => {
    const p = geminiToParsed(RECEIPT)
    expect(p.lean?.tr).toBe(34.5)
    const mixed = geminiToParsed({ ...FLAT, lean_trunk: null, segmental_lean_kg: { trunk: 34.5 } })
    expect(mixed.lean?.tr).toBe(34.5)
    expect(mixed.lean?.ra).toBe(4.61)
  })

  it('an all-null answer is not a success; the whole photo is tried once, then it fails', async () => {
    const fetchMock = vi.fn(async () => plain(JSON.stringify(NULLS)))
    vi.stubGlobal('fetch', fetchMock)
    const retryImage = vi.fn(async () => new Blob(['whole'], { type: 'image/jpeg' }))
    const err = await recognizeWithGemini(image, 'KEY', undefined, undefined, { retryImage }).catch((e) => e)
    expect(err).toBeInstanceOf(GeminiError)
    expect(retryImage).toHaveBeenCalledTimes(1)
    // format a accepts the (valid but empty) answer on both photos
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(err.attempts.map((a: { tag?: string }) => a.tag)).toEqual(['обрізане фото', 'усе фото'])
  })

  it('the retry with the whole photo can rescue an empty crop', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(plain(JSON.stringify(NULLS))).mockResolvedValueOnce(plain(JSON.stringify(FLAT)))
    vi.stubGlobal('fetch', fetchMock)
    const r = await recognizeWithGemini(image, 'KEY', undefined, undefined, { retryImage: async () => image })
    expect(r.parsed.weight).toBe(77.4)
    expect(r.attempts).toHaveLength(2)
  })

  it('format d treats an all-null object as unusable and moves on to the next model', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(fail(400, 'a'))
      .mockResolvedValueOnce(fail(400, 'b'))
      .mockResolvedValueOnce(fail(400, 'c'))
      .mockResolvedValueOnce(plain(JSON.stringify(NULLS)))
      .mockResolvedValueOnce(plain(JSON.stringify(FLAT)))
    vi.stubGlobal('fetch', fetchMock)
    const r = await generateJson(image, 'KEY', 'gemini-3.8-flash', 'p', GEMINI_SCHEMA)
    expect(r.model).toBe('gemini-3.6-flash')
    expect(r.attempts.map((a) => `${a.format}:${a.status}`)).toEqual(['a:400', 'b:400', 'c:400', 'd:0', 'a:200'])
  })

  it('reports the most relevant failure with all attempts attached', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(fail(429, 'quota')).mockResolvedValueOnce(fail(404, 'no model')).mockResolvedValueOnce(fail(404, 'no model'))
    vi.stubGlobal('fetch', fetchMock)
    const err = await generateJson(image, 'KEY', 'gemini-3.8-flash', 'p', GEMINI_SCHEMA).catch((e) => e)
    expect(err.status).toBe(429)
    expect(err.attempts.map((a: { status: number }) => a.status)).toEqual([429, 404, 404])
    expect(err.attempts[0]).toMatchObject({ model: 'gemini-3.8-flash', format: 'a', message: 'quota' })
  })

  it('a bad key stops at once and keeps the attempt', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => fail(403, 'denied')))
    const err = await generateJson(image, 'KEY', undefined, 'p', {}).catch((e) => e)
    expect(err.status).toBe(403)
    expect(err.attempts).toHaveLength(1)
  })
})
