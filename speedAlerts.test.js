import test from 'node:test'
import assert from 'node:assert/strict'

import { getSpeedAlertTransition } from './speedAlerts.js'

const activeSettings = { gpsActive: true, voiceEnabled: true, isSpeaking: false, armed: true }

test('announces once when speed reaches the threshold', () => {
  assert.deepEqual(getSpeedAlertTransition({ ...activeSettings, speed: 80 }), {
    armed: false,
    shouldAnnounce: true,
  })
})

test('does not repeat until speed drops to the rearm threshold', () => {
  const afterAlert = getSpeedAlertTransition({ ...activeSettings, speed: 80 })

  assert.deepEqual(getSpeedAlertTransition({ ...activeSettings, armed: afterAlert.armed, speed: 79 }), {
    armed: false,
    shouldAnnounce: false,
  })
  assert.deepEqual(getSpeedAlertTransition({ ...activeSettings, armed: afterAlert.armed, speed: 75 }), {
    armed: true,
    shouldAnnounce: false,
  })
})

test('does not announce without GPS, with voice disabled, or during another announcement', () => {
  for (const settings of [
    { gpsActive: false },
    { voiceEnabled: false },
    { isSpeaking: true },
  ]) {
    assert.deepEqual(getSpeedAlertTransition({ ...activeSettings, ...settings, speed: 90 }), {
      armed: true,
      shouldAnnounce: false,
    })
  }
})
