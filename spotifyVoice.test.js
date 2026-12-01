import test from 'node:test'
import assert from 'node:assert/strict'
import { parseSpotifyVoiceCommand } from './spotifyVoice.js'
import { getWakeWordCommand } from './voiceAssistant.js'

test('parses a spoken song request for Spotify', () => {
  assert.deepEqual(parseSpotifyVoiceCommand('pon la canción Viva la Vida de Coldplay en Spotify'), {
    type: 'play',
    query: 'viva la vida de coldplay',
  })
  assert.deepEqual(parseSpotifyVoiceCommand('quiero escuchar una canción de Daft Punk en Spotify'), {
    type: 'play',
    query: 'daft punk',
  })
  assert.deepEqual(parseSpotifyVoiceCommand('pon Viva la Vida'), {
    type: 'play',
    query: 'viva la vida',
  })
  assert.deepEqual(parseSpotifyVoiceCommand('reproduce Blinding Lights de The Weeknd'), {
    type: 'play',
    query: 'blinding lights de the weeknd',
  })
  assert.deepEqual(parseSpotifyVoiceCommand('quiero que reproduzca la canción Lejos de tu corazón de La Texana'), {
    type: 'play',
    query: 'lejos de tu corazon de la texana',
  })
  assert.deepEqual(parseSpotifyVoiceCommand('¿puedes poner la canción La Morenita?'), {
    type: 'play',
    query: 'la morenita',
  })
  assert.deepEqual(parseSpotifyVoiceCommand('por favor, me reproduces La Incondicional'), {
    type: 'play',
    query: 'la incondicional',
  })
})

test('parses Spotify playback controls', () => {
  assert.deepEqual(parseSpotifyVoiceCommand('pausa la música'), { type: 'pause' })
  assert.deepEqual(parseSpotifyVoiceCommand('siguiente canción'), { type: 'next' })
  assert.deepEqual(parseSpotifyVoiceCommand('cambia la canción'), { type: 'next' })
  assert.deepEqual(parseSpotifyVoiceCommand('pon la siguiente canción'), { type: 'next' })
  assert.deepEqual(parseSpotifyVoiceCommand('la canción que sigue'), { type: 'next' })
  assert.deepEqual(parseSpotifyVoiceCommand('skipeé esta canción'), { type: 'next' })
  assert.deepEqual(parseSpotifyVoiceCommand('canción anterior'), { type: 'previous' })
  assert.deepEqual(parseSpotifyVoiceCommand('retrocede diez segundos'), { type: 'rewind', seconds: 10 })
  assert.deepEqual(parseSpotifyVoiceCommand('retroceda una canción'), { type: 'previous' })
})

test('requires Jarvis for song-change commands', () => {
  assert.equal(getWakeWordCommand('cambia la canción'), null)
  const nextCommand = getWakeWordCommand('Jarvis, cambia la canción')
  assert.deepEqual(parseSpotifyVoiceCommand(nextCommand.command), { type: 'next' })
  const previousCommand = getWakeWordCommand('Jarvis, pon la canción anterior')
  assert.deepEqual(parseSpotifyVoiceCommand(previousCommand.command), { type: 'previous' })
})

test('parses relative and absolute volume commands', () => {
  assert.deepEqual(parseSpotifyVoiceCommand('sube el volumen'), { type: 'volume-up' })
  assert.deepEqual(parseSpotifyVoiceCommand('baja volumen'), { type: 'volume-down' })
  assert.deepEqual(parseSpotifyVoiceCommand('volumen al 50 por ciento'), { type: 'set-volume', percent: 50 })
})

test('does not interpret unrelated voice commands as Spotify controls', () => {
  assert.equal(parseSpotifyVoiceCommand('llévame al centro'), null)
  assert.equal(parseSpotifyVoiceCommand('qué clima hace'), null)
})