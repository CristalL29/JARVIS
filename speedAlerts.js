export const SPEED_ALERT_THRESHOLD = 80
export const SPEED_ALERT_REARM_THRESHOLD = 75

export function getSpeedAlertTransition({ speed, gpsActive, voiceEnabled, isSpeaking, armed }) {
  if (!gpsActive || !Number.isFinite(speed)) return { armed, shouldAnnounce: false }
  if (speed <= SPEED_ALERT_REARM_THRESHOLD) return { armed: true, shouldAnnounce: false }
  if (speed < SPEED_ALERT_THRESHOLD || !voiceEnabled || isSpeaking || !armed) {
    return { armed, shouldAnnounce: false }
  }
  return { armed: false, shouldAnnounce: true }
}
