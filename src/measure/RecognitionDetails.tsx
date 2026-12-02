/** Collapsible list of the Gemini requests behind a scan, so a failure can be screenshotted and diagnosed. */
export default function RecognitionDetails({ lines }: { lines?: string[] }) {
  if (!lines?.length) return null
  return (
    <details className="scan-details">
      <summary>Деталі розпізнавання</summary>
      <ul>
        {lines.map((l, i) => (
          <li key={i}>{l}</li>
        ))}
      </ul>
    </details>
  )
}
