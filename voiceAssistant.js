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

export function prepareSpeechText(text) {
  return String(text || '')
    .replace(/km\/h/gi, 'kilómetros por hora')
    .replace(/km/g, 'kilómetros')
    .replace(/GPS/g, 'G P S')
    .replace(/(\d)\s*°C/g, '$1 grados Celsius')
    .replace(/(\d)\s*°/g, '$1 grados')
    .replace(/\s{2,}/g, ' ')
    .replace(/([.!?])\s*/g, '$1 ')
    .trim()
}

export function chooseReadingVoice(speechSynthesis, language) {
  if (!speechSynthesis?.getVoices) return null

  const languagePrefix = String(language || 'es').toLowerCase()
  const voices = speechSynthesis.getVoices()
    .filter((voice) => voice.lang?.toLowerCase().startsWith(languagePrefix))

  if (!voices.length) return null

  const qualityScore = (voice) => {
    const name = `${voice.name || ''} ${voice.voiceURI || ''}`.toLowerCase()
    let score = voice.localService ? 2 : 0
    if (/(natural|premium|neural|enhanced|google|microsoft)/.test(name)) score += 8
    if (/(español|espanol|mexico|mexican|spanish)/.test(name)) score += 3
    return score
  }

  return voices.sort((left, right) => qualityScore(right) - qualityScore(left))[0]
}
