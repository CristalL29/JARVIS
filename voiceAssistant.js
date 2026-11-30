export function normalizeVoiceTranscript(transcript) {
  return transcript
    .toLocaleLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[.,!?;:¿¡]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

export function getWakeWordCommand(transcript, awaitingCommand = false) {
  const normalized = normalizeVoiceTranscript(transcript)
  const wakeWordPattern = /(^|\s)jarvis(?=$|\s)/
  const hasWakeWord = wakeWordPattern.test(normalized)
  if (!hasWakeWord && !awaitingCommand) return null

  const command = hasWakeWord
    ? normalized.replace(wakeWordPattern, ' ').trim()
    : normalized

  return { hasWakeWord, command }
}

export function getVoiceDestination(command) {
  const patterns = [
    /^(?:llevame|guiame|dirigeme|navega|conduce)\s+(?:a|al|hasta|hacia)\s+(.+)$/,
    /^(?:busca|calcula|dame)\s+(?:(?:una|la)\s+)?(?:ruta|direcciones)\s+(?:a|hacia|hasta|para)\s+(.+)$/,
    /^como\s+(?:llego|llegar)\s+(?:a|hasta)\s+(.+)$/,
    /^(?:ruta|direcciones)\s+(?:a|hacia|para)\s+(.+)$/,
    /^(?:take me|navigate|directions|route|go)\s+to\s+(.+)$/,
  ]

  const match = patterns.map((pattern) => command.match(pattern)).find(Boolean)
  return match?.[1]?.trim().toLocaleLowerCase() || null
}
