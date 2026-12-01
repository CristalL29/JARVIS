function normalize(command) {
  return String(command || '')
    .toLocaleLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[¿?¡!,.;:]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

export function parseSpotifyVoiceCommand(transcript) {
  const command = normalize(transcript)
  if (!command) return null

  if (/\b(pausa|pausar|pause|deten|detener|stop)\b/.test(command)) return { type: 'pause' }
  if (/\b(reanuda|reanudar|continua|continuar|resume)\b/.test(command)) return { type: 'resume' }
  if (/\b(siguiente|saltar|salta|saltate|skip|skipa|skipe|skipee|skipea|skipear|next)\b/.test(command)
    || /\b(cambia|cambiar|pasar|pasa|avanza|adelanta)\b.*\b(cancion|pista|tema)\b/.test(command)
    || /\b(otra|siguiente)\s+(cancion|pista|tema)\b/.test(command)
    || /\b(cancion|pista|tema)\s+que\s+sigue\b/.test(command)
    || /\bpon\s+(?:la\s+)?siguiente\b/.test(command)) return { type: 'next' }
  if (/\b(retrocede|retroceder|retroceda|rebobina|rebobinar)\b.*\b(segundo|segundos|minuto|minutos)\b/.test(command)) {
    const timeMatch = command.match(/(\d+)\s*(segundo|segundos|minuto|minutos)/)
    const amount = timeMatch ? Number(timeMatch[1]) : 10
    const seconds = timeMatch?.[2].startsWith('minuto') ? amount * 60 : amount
    return { type: 'rewind', seconds: Math.min(seconds, 600) }
  }
  if (/\b(anterior|previa|previo|previous)\b/.test(command)
    || /\b(retrocede|retroceder|retroceda)\b/.test(command)) return { type: 'previous' }

  const setVolume = command.match(/\b(?:volumen|volume)\s+(?:a|al|en|to)\s+(\d{1,3})\s*(?:%|por ciento|percent)?\b/)
  if (setVolume) return { type: 'set-volume', percent: Math.min(Number(setVolume[1]), 100) }
  if (/\b(subir|sube|aumentar|aumenta|mas|más)\b.*\bvolumen\b|\bvolumen\b.*\b(subir|sube|aumentar|aumenta|mas|más)\b/.test(command)) {
    return { type: 'volume-up' }
  }
  if (/\b(bajar|baja|disminuir|disminuye|reduce|reducir|menos)\b.*\bvolumen\b|\bvolumen\b.*\b(bajar|baja|disminuir|disminuye|reduce|reducir|menos)\b/.test(command)) {
    return { type: 'volume-down' }
  }

  const playRequest = command.match(
    /^(?:por favor\s+)?(?:(?:quiero|quisiera)\s+(?:que\s+)?|(?:me\s+)?(?:puedes|podrias|puede)\s+)?(?:me\s+)?(?:quiero escuchar|escucha|escuchas|escuchar|ponme|pon|pones|pongas|ponga|reproduce|reproduces|reproduzca|reproduzcas|reproduceme|reproducir|toca|poner|play|busca)\s+(.+)$/,
  )
  if (!playRequest) return null

  const query = playRequest[1]
    .replace(/\b(?:en|de)\s+spotify\b/g, '')
    .replace(/\b(?:(?:la|el|una|un)\s+)?(?:cancion|musica|album|artista|song|track|music)\b/g, '')
    .trim()
    .replace(/^(?:(?:de|a)\s+)+/, '')
    .replace(/\s+\b(?:en|por)\s+spotify\b.*$/, '')
    .replace(/\s+/g, ' ')
    .trim()

  return query ? { type: 'play', query } : null
}