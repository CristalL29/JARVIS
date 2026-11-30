import test from 'node:test'
import assert from 'node:assert/strict'

import {
  chooseReadingVoice,
  getVoiceDestination,
  getWakeWordCommand,
  prepareSpeechText,
} from './voiceAssistant.js'

test('requires the Jarvis wake word unless a follow-up command is pending', () => {
  assert.equal(getWakeWordCommand('¿Qué clima hace?'), null)
  assert.deepEqual(getWakeWordCommand('Jarvis, ¿qué clima hace?'), {
    hasWakeWord: true,
    command: 'que clima hace',
  })
  assert.deepEqual(getWakeWordCommand('¿Qué clima hace?', true), {
    hasWakeWord: false,
    command: 'que clima hace',
  })
})

test('extracts Spanish and English destinations from spoken directions', () => {
  assert.equal(getVoiceDestination('llevame al centro'), 'centro')
  assert.equal(getVoiceDestination('como llegar a Culiacan'), 'culiacan')
  assert.equal(getVoiceDestination('directions to San Francisco'), 'san francisco')
  assert.equal(getVoiceDestination('que clima hace'), null)
})

test('prepares technical phrases for natural speech', () => {
  assert.equal(
    prepareSpeechText('GPS activo. 40 km/h y 22°C.'),
    'G P S activo. 40 kilómetros por hora y 22 grados Celsius.',
  )
})

test('prefers a natural premium voice for the selected language', () => {
  const voices = [
    { name: 'Español básico', lang: 'es-MX', localService: true },
    { name: 'Microsoft Natural Español', lang: 'es-MX', localService: true },
  ]
  assert.equal(chooseReadingVoice({ getVoices: () => voices }, 'es-MX')?.name, 'Microsoft Natural Español')
})
