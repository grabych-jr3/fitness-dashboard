/** One request to the Gemini API, kept so a failed scan can be explained afterwards. */
export interface GeminiAttempt {
  model: string
  /** request format: a = responseFormat, b = responseJsonSchema, c = responseSchema (OpenAPI), d = no schema */
  format: 'a' | 'b' | 'c' | 'd'
  /** HTTP status; 0 when there was no usable answer (timeout, network, unreadable JSON) */
  status: number
  message: string
  finishReason?: string
  /** which photo was sent, when more than one was tried */
  tag?: string
}

/** Short human-readable lines for the «Деталі розпізнавання» block. */
export function formatAttempts(attempts: readonly GeminiAttempt[] | undefined): string[] {
  return (attempts ?? []).map((a) => {
    const parts = [a.tag, a.model, a.format, a.status ? String(a.status) : '—', a.finishReason, a.message].filter(Boolean)
    return parts.join(' · ')
  })
}
