import test from 'node:test'
import assert from 'node:assert/strict'

import { getVoiceDestination, getWakeWordCommand } from './voiceAssistant.js'

test('requires the Jarvis wake word for every command', () => {
  assert.equal(getWakeWordCommand('¿Qué clima hace?'), null)
  assert.deepEqual(getWakeWordCommand('Jarvis, ¿qué clima hace?'), {
    hasWakeWord: true,
    command: 'que clima hace',
  })
  assert.equal(getWakeWordCommand('¿Qué clima hace?', true), null)
})

test('extracts Spanish and English destinations from spoken directions', () => {
  assert.equal(getVoiceDestination('llevame al centro'), 'centro')
  assert.equal(getVoiceDestination('como llegar a Culiacan'), 'culiacan')
  assert.equal(getVoiceDestination('directions to San Francisco'), 'san francisco')
  assert.equal(getVoiceDestination('que clima hace'), null)
})
