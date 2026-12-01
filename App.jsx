import { useCallback, useEffect, useRef, useState } from 'react'
import './App.css'
import { languageOptions, translate } from './i18n.js'
import NavigationView from './components/NavigationView.jsx'
import ChecklistView from './components/ChecklistView.jsx'
import StorageView from './StorageView.jsx'
import SpotifyPlayer from './SpotifyPlayer.jsx'
import YoutubePlayer from './YoutubePlayer.jsx'
import { getChecklistAlerts, loadChecklistTasks, saveChecklistTasks, sendChecklistNotification } from './checklistService.js'
import { getSpeedAlertTransition, SPEED_ALERT_THRESHOLD } from './speedAlerts.js'
import { parseSpotifyVoiceCommand } from './spotifyVoice.js'
import { getVoiceDestination, getWakeWordCommand } from './voiceAssistant.js'

const assistantName = 'JARVIS'
let pendingInstallPrompt = null

if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault()
    pendingInstallPrompt = event
  })
}

const weatherDescriptions = {
  clear: 'Despejado', clouds: 'Nublado', rain: 'Lluvia', drizzle: 'Llovizna',
  thunderstorm: 'Tormenta', snow: 'Nieve', mist: 'Bruma', smoke: 'Humo',
  haze: 'Calima', dust: 'Polvo', fog: 'Niebla', sand: 'Arena', ash: 'Ceniza',
  squall: 'Ráfagas', tornado: 'Tornado',
}

function getWeatherCondition(code) {
  if (code === 0) return { main: 'Clear', description: 'Despejado', icon: 'clear' }
  if (code === 1) return { main: 'Clear', description: 'Mayormente despejado', icon: 'clear' }
  if (code === 2) return { main: 'Clouds', description: 'Parcialmente nublado', icon: 'clouds' }
  if (code === 3) return { main: 'Clouds', description: 'Nublado', icon: 'clouds' }
  if (code === 45 || code === 48) return { main: 'Fog', description: 'Niebla', icon: 'fog' }
  if ([51, 53, 55, 56, 57].includes(code)) return { main: 'Drizzle', description: 'Llovizna', icon: 'rain' }
  if ([61, 63, 65, 66, 67, 80, 81, 82].includes(code)) return { main: 'Rain', description: 'Lluvia', icon: 'rain' }
  if ([71, 73, 75, 77, 85, 86].includes(code)) return { main: 'Snow', description: 'Nieve', icon: 'snow' }
  if ([95, 96, 99].includes(code)) return { main: 'Thunderstorm', description: 'Tormenta', icon: 'storm' }
  return { main: 'Clouds', description: 'Condición variable', icon: 'clouds' }
}

function formatDuration(seconds, locale) {
  if (!Number.isFinite(seconds) || seconds < 0) return '--'
  const hours = Math.floor(seconds / 3600)
  const minutes = Math.floor((seconds % 3600) / 60)
  const formatUnit = (value, unit) => new Intl.NumberFormat(locale, { style: 'unit', unit, unitDisplay: 'short' }).format(value)
  return `${formatUnit(hours, 'hour')} ${formatUnit(minutes, 'minute')}`
}

function getGreeting(date, t) {
  const hour = date.getHours()
  if (hour < 5 || hour >= 19) return t('Buenas noches')
  return hour < 12 ? t('Buenos días') : t('Buenas tardes')
}

function readBatteryHistory() {
  try {
    const history = JSON.parse(localStorage.getItem('battery-consumption-history') || '[]')
    if (!Array.isArray(history)) return []
    return history.filter((sample, index) => index === 0
      || sample.level !== history[index - 1].level
      || sample.charging !== history[index - 1].charging).slice(0, 40)
  } catch {
    return []
  }
}

function getConsumptionRate(history) {
  const samples = []
  for (const sample of history) {
    if (sample.charging) break
    samples.push(sample)
  }
  if (samples.length < 2) return null
  const [latest, previous] = samples
  const elapsedHours = (Date.parse(latest.timestamp) - Date.parse(previous.timestamp)) / 3600000
  const consumed = previous.level - latest.level
  if (elapsedHours <= 0 || consumed <= 0) return null
  return consumed / elapsedHours
}

function playTabSound() {
  const AudioContextClass = window.AudioContext || window.webkitAudioContext
  if (!AudioContextClass) return

  const context = new AudioContextClass()
  const oscillator = context.createOscillator()
  const volume = context.createGain()
  const now = context.currentTime

  oscillator.type = 'sine'
  oscillator.frequency.setValueAtTime(660, now)
  oscillator.frequency.exponentialRampToValueAtTime(440, now + 0.07)
  volume.gain.setValueAtTime(0.035, now)
  volume.gain.exponentialRampToValueAtTime(0.001, now + 0.09)
  oscillator.connect(volume)
  volume.connect(context.destination)
  oscillator.start(now)
  oscillator.stop(now + 0.09)
  oscillator.onended = () => context.close()
}

function distanceBetween(first, second) {
  const radians = (degrees) => degrees * Math.PI / 180
  const latitudeDelta = radians(second.latitude - first.latitude)
  const longitudeDelta = radians(second.longitude - first.longitude)
  const latitude1 = radians(first.latitude)
  const latitude2 = radians(second.latitude)
  const value = Math.sin(latitudeDelta / 2) ** 2
    + Math.cos(latitude1) * Math.cos(latitude2) * Math.sin(longitudeDelta / 2) ** 2
  return 6371000 * 2 * Math.atan2(Math.sqrt(value), Math.sqrt(1 - value))
}

function watchDeviceLocation(setSpeed, setLocationStatus, gpsState, setGpsActive, setNavigationLocation, setWeatherLocation) {
  return navigator.geolocation.watchPosition(
    (position) => {
      const { latitude, longitude, accuracy, speed } = position.coords
      if (!Number.isFinite(accuracy) || accuracy > 35) {
        gpsState.filteredSpeed = 0
        setSpeed(0)
        setGpsActive(false)
        setNavigationLocation(null)
        setLocationStatus('Señal GPS imprecisa; esperando una lectura mejor')
        return
      }

      const currentFix = { latitude, longitude, accuracy, timestamp: position.timestamp }
      let speedKmh = Number.isFinite(speed) && speed >= 0 ? speed * 3.6 : null
      if (speedKmh === null && gpsState.previousFix) {
        const elapsed = (currentFix.timestamp - gpsState.previousFix.timestamp) / 1000
        if (elapsed > 0.5 && elapsed <= 10) {
          const distance = distanceBetween(gpsState.previousFix, currentFix)
          const noiseThreshold = Math.max(1.5, (accuracy + gpsState.previousFix.accuracy) * 0.65)
          speedKmh = distance > noiseThreshold ? (distance / elapsed) * 3.6 : 0
        }
      }

      gpsState.previousFix = currentFix
      gpsState.lastFixAt = Date.now()
      setNavigationLocation({ latitude, longitude, accuracy })
      if (!gpsState.lastWeatherLocationAt || Date.now() - gpsState.lastWeatherLocationAt >= 600000) {
        gpsState.lastWeatherLocationAt = Date.now()
        setWeatherLocation({ latitude, longitude })
      }
      setGpsActive(true)
      setLocationStatus('Señal GPS activa')
      if (!Number.isFinite(speedKmh) || speedKmh > 240) speedKmh = 0
      gpsState.filteredSpeed = speedKmh < 1.2
        ? 0
        : gpsState.filteredSpeed === 0 ? speedKmh : gpsState.filteredSpeed * 0.72 + speedKmh * 0.28
      setSpeed(gpsState.filteredSpeed)
    },
    (error) => {
      const messages = {
        1: 'Permiso bloqueado en el navegador',
        2: 'No se pudo determinar la ubicación',
        3: 'Tiempo de espera de ubicación agotado',
      }
      setLocationStatus(messages[error.code] || 'No se pudo acceder a la ubicación')
      gpsState.filteredSpeed = 0
      setSpeed(0)
      setGpsActive(false)
      setNavigationLocation(null)
      setWeatherLocation(null)
    },
    { enableHighAccuracy: true, maximumAge: 1000, timeout: 15000 },
  )
}

function WeatherIcon({ code, description, className = '' }) {
  const symbols = { clear: '☀', clouds: '☁', fog: '≋', rain: '☂', snow: '❄', storm: 'ϟ' }
  return <span className={`weather-icon-placeholder ${className}`} role="img" aria-label={description}>{symbols[code] || '☼'}</span>
}

function App() {
  const [interfaceLanguage, setInterfaceLanguage] = useState(() => {
    const savedLanguage = localStorage.getItem('jarvis-interface-language')
    return languageOptions.some(({ code }) => code === savedLanguage) ? savedLanguage : 'es'
  })
  const t = useCallback((key, values) => translate(interfaceLanguage, key, values), [interfaceLanguage])
  const locale = languageOptions.find(({ code }) => code === interfaceLanguage)?.locale || 'es-MX'
  const [theme, setTheme] = useState(() => localStorage.getItem('dashboard-theme') || 'dark')
  const [activeTab, setActiveTab] = useState(() => {
    const parameters = new URLSearchParams(window.location.search)
    return parameters.has('code') || parameters.has('error') ? 'multimedia' : 'dashboard'
  })
  const [voiceDestinationRequest, setVoiceDestinationRequest] = useState(null)
  const [currentTime, setCurrentTime] = useState(() => new Date())
  const [isReading, setIsReading] = useState(false)
  const [voiceGuidanceEnabled, setVoiceGuidanceEnabled] = useState(() => localStorage.getItem('jarvis-voice-guidance-enabled') !== 'false')
  const [isVoiceAssistantActive, setIsVoiceAssistantActive] = useState(false)
  const [voiceStatus, setVoiceStatus] = useState('')
  const voiceRecognitionRef = useRef(null)
  const voiceCommandHandlerRef = useRef(null)
  const voiceRecognitionStarterRef = useRef(null)
  const speakWithReadingVoiceRef = useRef(null)
  const spotifyVoiceControlsRef = useRef(null)
  const pendingVoiceReplyRef = useRef('')
  const voiceAssistantActiveRef = useRef(false)
  const voiceRestartTimerRef = useRef(null)
  const voiceRestartDelayRef = useRef(500)
  const voiceRequestSequenceRef = useRef(0)
  const registerSpotifyVoiceControls = useCallback((controls) => {
    spotifyVoiceControlsRef.current = controls
  }, [])
  const [maintenanceTasks, setMaintenanceTasks] = useState(loadChecklistTasks)
  const checklistAlerts = getChecklistAlerts(maintenanceTasks)
  const [checklistNotificationSent, setChecklistNotificationSent] = useState(false)
  const [tracks, setTracks] = useState([])
  const [activeTrackIndex, setActiveTrackIndex] = useState(-1)
  const [mediaSource, setMediaSource] = useState('local')
  const [localMediaError, setLocalMediaError] = useState('')
  const [isMediaPlaying, setIsMediaPlaying] = useState(false)
  const [isNavigationSpeaking, setIsNavigationSpeaking] = useState(false)
  const isSpeechSpeakingRef = useRef(false)
  const [volume, setVolume] = useState(0.8)
  const audioRef = useRef(null)
  const trackUrlsRef = useRef([])
  const [installPrompt, setInstallPrompt] = useState(() => pendingInstallPrompt)
  const [location] = useState(null)
  const [navigationLocation, setNavigationLocation] = useState(null)
  const [gpsActive, setGpsActive] = useState(false)
  const [locationStatus, setLocationStatus] = useState(() => !window.isSecureContext
    ? 'La ubicación requiere una página HTTPS'
    : navigator.geolocation ? 'Solicitando permiso de ubicación' : 'Este navegador no ofrece geolocalización')
  const [speed, setSpeed] = useState(null)
  const locationWatchId = useRef(null)
  const speedAlertArmedRef = useRef(true)
  const gpsStateRef = useRef({ previousFix: null, filteredSpeed: 0, lastFixAt: 0, lastWeatherLocationAt: 0 })
  const [battery, setBattery] = useState(() => navigator.getBattery ? null : { unsupported: true })
  const [batteryHistory, setBatteryHistory] = useState(readBatteryHistory)
  const batterySampleRef = useRef(batteryHistory[0]
    ? { level: batteryHistory[0].level, charging: batteryHistory[0].charging }
    : null)
  const [weatherLocation, setWeatherLocation] = useState(null)
  const [weather, setWeather] = useState(null)
  const [weatherStatus, setWeatherStatus] = useState('')

  useEffect(() => {
    localStorage.setItem('jarvis-interface-language', interfaceLanguage)
    document.documentElement.lang = interfaceLanguage
    document.documentElement.dir = interfaceLanguage === 'ar' ? 'rtl' : 'ltr'
    document.title = t('JARVIS · Panel personal')
  }, [interfaceLanguage, t])

  useEffect(() => {
    localStorage.setItem('jarvis-voice-guidance-enabled', String(voiceGuidanceEnabled))
  }, [voiceGuidanceEnabled])

  useEffect(() => {
    document.documentElement.dataset.theme = theme
    localStorage.setItem('dashboard-theme', theme)
  }, [theme])

  useEffect(() => {
    saveChecklistTasks(maintenanceTasks)
  }, [maintenanceTasks])

  useEffect(() => {
    const updateCurrentTime = () => setCurrentTime(new Date())
    const timer = window.setInterval(updateCurrentTime, 1000)
    window.addEventListener('focus', updateCurrentTime)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('focus', updateCurrentTime)
    }
  }, [])

  useEffect(() => {
    if (!checklistAlerts.length || checklistNotificationSent) return
    if (sendChecklistNotification(checklistAlerts)) setChecklistNotificationSent(true)
  }, [checklistAlerts, checklistNotificationSent])

  useEffect(() => () => {
    voiceAssistantActiveRef.current = false
    window.clearTimeout(voiceRestartTimerRef.current)
    window.speechSynthesis?.cancel()
    voiceRecognitionRef.current?.stop()
  }, [])

  const requestLocation = (fromUser = false) => {
    if (!window.isSecureContext) {
      if (fromUser) setLocationStatus('La ubicación requiere abrir la versión HTTPS')
      return
    }
    if (!navigator.geolocation) {
      if (fromUser) setLocationStatus('Este navegador no ofrece geolocalización')
      return
    }

    if (locationWatchId.current !== null) navigator.geolocation.clearWatch(locationWatchId.current)
    if (fromUser) setLocationStatus('Esperando permiso de ubicación')
    gpsStateRef.current = { previousFix: null, filteredSpeed: 0, lastFixAt: 0, lastWeatherLocationAt: 0 }
    locationWatchId.current = watchDeviceLocation(setSpeed, setLocationStatus, gpsStateRef.current, setGpsActive, setNavigationLocation, setWeatherLocation)
  }

  useEffect(() => {
    if (window.isSecureContext && navigator.geolocation) {
      gpsStateRef.current = { previousFix: null, filteredSpeed: 0, lastFixAt: 0, lastWeatherLocationAt: 0 }
      locationWatchId.current = watchDeviceLocation(setSpeed, setLocationStatus, gpsStateRef.current, setGpsActive, setNavigationLocation, setWeatherLocation)
    }
    return () => {
      if (locationWatchId.current !== null) navigator.geolocation?.clearWatch(locationWatchId.current)
    }
  }, [])

  useEffect(() => {
    const timer = window.setInterval(() => {
      const gpsState = gpsStateRef.current
      if (gpsState.lastFixAt && Date.now() - gpsState.lastFixAt > 4000) {
        gpsState.filteredSpeed = 0
        setSpeed(0)
        setGpsActive(false)
        setNavigationLocation(null)
        setLocationStatus('Esperando una señal GPS precisa')
      }
    }, 1000)
    return () => window.clearInterval(timer)
  }, [])

  useEffect(() => {
    const captureInstallPrompt = (event) => {
      event.preventDefault()
      pendingInstallPrompt = event
      setInstallPrompt(event)
    }
    const clearInstallPrompt = () => {
      pendingInstallPrompt = null
      setInstallPrompt(null)
    }
    window.addEventListener('beforeinstallprompt', captureInstallPrompt)
    window.addEventListener('appinstalled', clearInstallPrompt)
    return () => {
      window.removeEventListener('beforeinstallprompt', captureInstallPrompt)
      window.removeEventListener('appinstalled', clearInstallPrompt)
    }
  }, [])

  useEffect(() => {
    if ('serviceWorker' in navigator && window.isSecureContext && import.meta.env.PROD) {
      const serviceWorkerUrl = `${import.meta.env.BASE_URL}service-worker.js`
      const serviceWorker = navigator.serviceWorker
      let registration
      let isReloading = false
      const checkForUpdates = () => {
        if (registration && document.visibilityState === 'visible') {
          registration.update().catch((error) => {
            console.error('No se pudo comprobar si hay actualizaciones.', error)
          })
        }
      }
      const reloadWhenUpdated = () => {
        if (isReloading) return
        isReloading = true
        window.location.reload()
      }

      serviceWorker.addEventListener('controllerchange', reloadWhenUpdated)
      document.addEventListener('visibilitychange', checkForUpdates)
      serviceWorker.register(serviceWorkerUrl)
        .then((currentRegistration) => {
          registration = currentRegistration
          checkForUpdates()
        })
        .catch((error) => {
          console.error('No se pudo registrar el service worker.', error)
        })

      return () => {
        serviceWorker.removeEventListener('controllerchange', reloadWhenUpdated)
        document.removeEventListener('visibilitychange', checkForUpdates)
      }
    }
  }, [])

  useEffect(() => () => {
    trackUrlsRef.current.forEach((url) => URL.revokeObjectURL(url))
  }, [])

  useEffect(() => {
    let batteryManager
    let active = true
    const updateBattery = () => {
      if (!active || !batteryManager) return
      const sample = {
        id: Date.now(),
        timestamp: new Date().toISOString(),
        level: Math.round(batteryManager.level * 100),
        charging: batteryManager.charging,
      }
      const previousSample = batterySampleRef.current
      setBattery({
        level: batteryManager.level,
        charging: batteryManager.charging,
        chargingTime: batteryManager.chargingTime,
        dischargingTime: batteryManager.dischargingTime,
      })
      if (!previousSample || previousSample.level !== sample.level || previousSample.charging !== sample.charging) {
        const event = !previousSample
          ? 'Inicio del registro'
          : previousSample.charging !== sample.charging
            ? sample.charging ? 'Carga iniciada' : 'Carga detenida'
            : sample.level < previousSample.level ? 'Consumo' : 'Nivel recuperado'
        batterySampleRef.current = sample
        setBatteryHistory((history) => [{ ...sample, event }, ...history].slice(0, 40))
      }
    }

    if (!navigator.getBattery) {
      return undefined
    }

    navigator.getBattery().then((manager) => {
      if (!active) return
      batteryManager = manager
      updateBattery()
      manager.addEventListener('levelchange', updateBattery)
      manager.addEventListener('chargingchange', updateBattery)
      manager.addEventListener('chargingtimechange', updateBattery)
      manager.addEventListener('dischargingtimechange', updateBattery)
    }).catch(() => setBattery({ unsupported: true }))

    return () => {
      active = false
      if (batteryManager) {
        batteryManager.removeEventListener('levelchange', updateBattery)
        batteryManager.removeEventListener('chargingchange', updateBattery)
        batteryManager.removeEventListener('chargingtimechange', updateBattery)
        batteryManager.removeEventListener('dischargingtimechange', updateBattery)
      }
    }
  }, [])

  useEffect(() => {
    try {
      localStorage.setItem('battery-consumption-history', JSON.stringify(batteryHistory))
    } catch {}
  }, [batteryHistory])

  useEffect(() => {
    if (!weatherLocation) {
      return undefined
    }

    const controller = new AbortController()
    const params = new URLSearchParams({
      latitude: String(weatherLocation.latitude),
      longitude: String(weatherLocation.longitude),
      current: 'temperature_2m,relative_humidity_2m,apparent_temperature,weather_code,wind_speed_10m',
      daily: 'weather_code,temperature_2m_max,temperature_2m_min,relative_humidity_2m_mean,wind_speed_10m_max',
      forecast_days: '3',
      timezone: 'auto',
      temperature_unit: 'celsius',
      wind_speed_unit: 'kmh',
    })
    fetch(`https://api.open-meteo.com/v1/forecast?${params}`, { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) {
          if (response.status === 429) throw new Error('Open-Meteo alcanzó el límite temporal de consultas. Inténtalo más tarde.')
          throw new Error(`Open-Meteo no pudo cargar el pronóstico (HTTP ${response.status}).`)
        }
        return response.json()
      }).then((data) => {
        if (!data.current || !data.daily?.time?.length) throw new Error('Open-Meteo respondió sin datos de pronóstico.')
        const current = {
          name: 'Tu ubicación',
          sys: { country: '' },
          weather: [getWeatherCondition(data.current.weather_code)],
          main: {
            temp: data.current.temperature_2m,
            feels_like: data.current.apparent_temperature,
            humidity: data.current.relative_humidity_2m,
          },
          wind: { speed: data.current.wind_speed_10m / 3.6 },
        }
        const days = data.daily.time.map((localDate, index) => ({
          localDate,
          weather: [getWeatherCondition(data.daily.weather_code[index])],
          main: {
            temp_max: data.daily.temperature_2m_max[index],
            temp_min: data.daily.temperature_2m_min[index],
            humidity: data.daily.relative_humidity_2m_mean[index],
          },
          wind: { speed: data.daily.wind_speed_10m_max[index] / 3.6 },
        }))
        setWeather({ current, days })
      setWeatherStatus('')
      }).catch((error) => {
      if (error.name !== 'AbortError') {
        setWeather(null)
        setWeatherStatus(error.message || 'No se pudo conectar con Open-Meteo.')
      }
    })

    return () => controller.abort()
  }, [weatherLocation])

  const displayedSpeed = speed ?? 0
  const speedValue = Math.round(displayedSpeed)
  const gaugeProgress = Math.min(displayedSpeed / 180, 1)
  const currentCondition = weather?.current.weather[0]
  const batteryPercent = battery && !battery.unsupported ? Math.round(battery.level * 100) : null
  const consumptionRate = getConsumptionRate(batteryHistory)
  const currentTrack = tracks[activeTrackIndex] || null
  const currentTrackName = currentTrack?.name
  const currentTrackUrl = currentTrack?.url
  const currentTrackArtist = currentTrack?.artist || 'Artista desconocido'
  const currentTrackDuration = currentTrack?.duration
  const handleSpeechActivity = useCallback((speaking) => {
    isSpeechSpeakingRef.current = speaking
    setIsNavigationSpeaking(speaking)
    if (!voiceAssistantActiveRef.current) return
    if (speaking) {
      window.clearTimeout(voiceRestartTimerRef.current)
      voiceRecognitionRef.current?.stop()
    } else if (!voiceRecognitionRef.current) {
      scheduleVoiceRecognitionRestart()
    }
  }, [])
  const updateVoiceGuidance = useCallback((enabled) => {
    setVoiceGuidanceEnabled(enabled)
    if (!enabled) {
      voiceAssistantActiveRef.current = false
      pendingVoiceReplyRef.current = ''
      window.clearTimeout(voiceRestartTimerRef.current)
      voiceRecognitionRef.current?.stop()
      voiceRecognitionRef.current = null
      setIsVoiceAssistantActive(false)
      window.speechSynthesis?.cancel()
      setIsReading(false)
      isSpeechSpeakingRef.current = false
      setIsNavigationSpeaking(false)
    }
  }, [])
  const changeTrack = (offset, autoplay) => {
    if (!tracks.length) return
    const nextIndex = (activeTrackIndex + offset + tracks.length) % tracks.length
    setActiveTrackIndex(nextIndex)
    setIsMediaPlaying(autoplay ?? (audioRef.current ? !audioRef.current.paused : isMediaPlaying))
  }
  const addAudioFiles = (event) => {
    const selectedFiles = [...event.target.files]
    event.target.value = ''
    const supportedExtensions = /\.(mp3|wav|ogg|oga|opus|m4a|aac|flac|webm)$/i
    const files = selectedFiles.filter((file) => file.type.startsWith('audio/') || supportedExtensions.test(file.name))
    if (files.length !== selectedFiles.length) setLocalMediaError('Algunos archivos no son formatos de audio compatibles y se omitieron.')
    else setLocalMediaError('')
    if (!files.length) return
    const addedTracks = files.map((file) => {
      const url = URL.createObjectURL(file)
      trackUrlsRef.current.push(url)
      const metadataProbe = new Audio()
      metadataProbe.preload = 'metadata'
      metadataProbe.onloadedmetadata = () => {
        const { duration } = metadataProbe
        if (Number.isFinite(duration)) {
          setTracks((current) => current.map((track) => track.url === url ? { ...track, duration } : track))
        }
        metadataProbe.removeAttribute('src')
        metadataProbe.load()
      }
      metadataProbe.onerror = () => {
        metadataProbe.removeAttribute('src')
        metadataProbe.load()
      }
      metadataProbe.src = url
      const fileName = file.name.replace(/\.[^.]+$/, '')
      const [artist, ...titleParts] = fileName.split(/\s[-–—]\s/)
      return {
        name: titleParts.length ? titleParts.join(' - ') : fileName,
        artist: titleParts.length ? artist : 'Artista desconocido',
        duration: null,
        url,
      }
    })
    if (tracks.length === 0) setActiveTrackIndex(0)
    setTracks((current) => [...current, ...addedTracks])
  }
  const updateTrackDuration = (event) => {
    const { duration } = event.currentTarget
    if (!Number.isFinite(duration)) return
    const trackUrl = event.currentTarget.currentSrc
    setTracks((current) => current.map((track) => track.url === trackUrl ? { ...track, duration } : track))
  }
  const toggleMediaPlayback = () => {
    if (!audioRef.current || !currentTrack) return
    if (audioRef.current.paused) audioRef.current.play().catch(() => setIsMediaPlaying(false))
    else audioRef.current.pause()
  }
  const requestAppInstall = async () => {
    if (!installPrompt) {
      setVoiceStatus(window.isSecureContext
        ? 'Abre el menú del navegador y elige “Instalar aplicación” o “Añadir a pantalla de inicio”.'
        : 'Publica esta app en un dominio HTTPS para poder instalarla.')
      return
    }
    try {
      await installPrompt.prompt()
      await installPrompt.userChoice
    } finally {
      pendingInstallPrompt = null
      setInstallPrompt(null)
    }
  }
  const clearBatteryHistory = () => {
    setBatteryHistory([])
    batterySampleRef.current = battery && !battery.unsupported
      ? { level: Math.round(battery.level * 100), charging: battery.charging }
      : null
  }

  useEffect(() => {
    if (audioRef.current) audioRef.current.volume = volume * (isNavigationSpeaking ? 0.2 : 1)
  }, [isNavigationSpeaking, volume])

  useEffect(() => {
    const player = audioRef.current
    if (!player) return
    if (isMediaPlaying && currentTrackUrl) player.play().catch(() => setIsMediaPlaying(false))
    else player.pause()
  }, [isMediaPlaying, currentTrackUrl])

  useEffect(() => {
    if (!('mediaSession' in navigator)) return undefined
    if (currentTrackName && 'MediaMetadata' in window) {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: currentTrackName,
        artist: 'Biblioteca local',
        album: 'Conecta tu música',
      })
    }
    const clickControl = (id) => document.getElementById(id)?.click()
    const handlers = {
      play: () => {
        if (document.getElementById('media-toggle')?.getAttribute('aria-label') === t('Reproducir')) clickControl('media-toggle')
      },
      pause: () => {
        if (document.getElementById('media-toggle')?.getAttribute('aria-label') === t('Pausar')) clickControl('media-toggle')
      },
      previoustrack: () => clickControl('media-previous'),
      nexttrack: () => clickControl('media-next'),
    }
    Object.entries(handlers).forEach(([action, handler]) => {
      try { navigator.mediaSession.setActionHandler(action, handler) } catch { /* Acción no admitida por el navegador. */ }
    })
    return () => Object.keys(handlers).forEach((action) => {
      try { navigator.mediaSession.setActionHandler(action, null) } catch { /* Acción no admitida por el navegador. */ }
    })
  }, [currentTrackName, t])
  const tabs = [
    { id: 'dashboard', label: t('Dashboard'), icon: '⌂' },
    { id: 'navigation', label: t('Navegación'), icon: '⌖' },
    { id: 'maintenance', label: t('Mantenimiento'), icon: '▦' },
    { id: 'storage', label: t('Almacenamiento'), icon: '▤' },
    { id: 'multimedia', label: t('Multimedia'), icon: '♫' },
    { id: 'youtube', label: 'YouTube', icon: '▶' },
  ]
  const selectTab = (tabId) => {
    if (activeTab === tabId) return
    setActiveTab(tabId)
    playTabSound()
  }
  const setReadingVoice = useCallback((utterance) => {
    utterance.lang = locale
    const matchingVoice = window.speechSynthesis.getVoices().find((voice) => voice.lang.toLowerCase().startsWith(interfaceLanguage))
    if (matchingVoice) utterance.voice = matchingVoice
  }, [interfaceLanguage, locale])
  const speakWithReadingVoice = useCallback((text, onFinished) => {
    if (!voiceGuidanceEnabled || !window.speechSynthesis || typeof window.SpeechSynthesisUtterance === 'undefined') {
      onFinished?.()
      return
    }
    window.speechSynthesis.cancel()
    const utterance = new SpeechSynthesisUtterance(text)
    setReadingVoice(utterance)
    let finished = false
    const finish = () => {
      if (finished) return
      finished = true
      isSpeechSpeakingRef.current = false
      setIsNavigationSpeaking(false)
      if (onFinished) onFinished()
      else if (voiceAssistantActiveRef.current && !voiceRecognitionRef.current) scheduleVoiceRecognitionRestart()
    }
    utterance.onend = finish
    utterance.onerror = finish
    if (voiceAssistantActiveRef.current) {
      window.clearTimeout(voiceRestartTimerRef.current)
      voiceRecognitionRef.current?.stop()
    }
    isSpeechSpeakingRef.current = true
    setIsNavigationSpeaking(true)
    try {
      window.speechSynthesis.speak(utterance)
    } catch (error) {
      finish()
      setVoiceStatus(error.message || 'No se pudo reproducir la indicación de voz.')
    }
  }, [setReadingVoice, voiceGuidanceEnabled])
  useEffect(() => {
    const transition = getSpeedAlertTransition({
      speed,
      gpsActive,
      voiceEnabled: voiceGuidanceEnabled,
      isSpeaking: isNavigationSpeaking || isReading,
      armed: speedAlertArmedRef.current,
    })
    speedAlertArmedRef.current = transition.armed
    if (transition.shouldAnnounce) {
      speakWithReadingVoice(t('Atención: has superado {speed} kilómetros por hora. Reduce la velocidad.', {
        speed: Math.round(speed),
      }))
    }
  }, [gpsActive, isNavigationSpeaking, isReading, speakWithReadingVoice, speed, t, voiceGuidanceEnabled])
  const getActiveScreenSummary = () => {
    if (activeTab === 'dashboard') {
      const vehicleStatus = gpsActive
        ? `GPS activo, velocidad ${speedValue} kilómetros por hora`
        : 'GPS sin señal, velocidad 0 kilómetros por hora'
      const batteryStatus = battery?.unsupported
        ? 'batería no disponible'
        : batteryPercent == null
          ? 'estado de batería pendiente'
          : batteryPercent <= 20
            ? `atención, batería baja al ${batteryPercent} por ciento`
            : `batería al ${batteryPercent} por ciento${battery.charging ? ', cargando' : ''}`
      const weatherStatusText = weather
        ? `Clima en ${weather.current.name}: ${weatherDescriptions[currentCondition?.main?.toLowerCase()] || currentCondition?.description}, ${Math.round(weather.current.main.temp)} grados.`
        : 'No hay datos del clima disponibles.'
      return `${vehicleStatus}; ${batteryStatus}. ${weatherStatusText}`
    }

    if (activeTab === 'navigation') {
      return gpsActive
        ? `Ubicación GPS activa. Velocidad actual: ${speedValue} kilómetros por hora.`
        : 'No hay una ruta activa y la ubicación GPS no está disponible.'
    }

    if (activeTab === 'maintenance') {
      const pendingTasks = maintenanceTasks.filter((task) => !task.isArchived && !task.isCompleted)
      const completedCount = maintenanceTasks.filter((task) => !task.isArchived && task.isCompleted).length
      const overview = `${pendingTasks.length} tareas pendientes y ${completedCount} completadas en la lista de cotejo.`
      return pendingTasks.length
        ? `${overview} Próxima tarea: ${pendingTasks[0].title.slice(0, 90)}.`
        : overview
    }

    if (activeTab === 'storage') return 'Biblioteca local de archivos guardados en este dispositivo, disponible sin conexión.'

    if (activeTab === 'youtube') {
      return 'Reproductor de YouTube disponible cuando el vehículo está detenido.'
    }

    if (!currentTrack) return 'No hay ningún audio cargado.'
    return isMediaPlaying ? `Reproduciendo ${currentTrack.name}.` : `${currentTrack.name} está pausado.`
  }
  const answerVoiceQuestion = (question) => {
    if (['hola', 'buenos dias', 'buenas tardes', 'buenas noches', 'hello', 'hi'].some((greeting) => question === greeting)) {
      return t('Hola, soy JARVIS. Di mi nombre antes de tu pregunta.')
    }

    if (['quien eres', 'como te llamas', 'tu nombre', 'who are you', 'your name'].some((phrase) => question.includes(phrase))) {
      return t('Soy JARVIS, tu asistente para consultar el panel, el clima, el GPS, la batería, el mantenimiento y las rutas.')
    }

    if (['que puedes hacer', 'ayuda', 'help', 'what can you do'].some((phrase) => question.includes(phrase))) {
      return t('Puedo consultar el clima, la fecha, la velocidad GPS, la batería, el mantenimiento, leer esta pantalla y buscar rutas. Para hablarme, di Jarvis y luego tu pregunta.')
    }

    if (['que hora es', 'hora actual', 'what time is it', 'current time'].some((phrase) => question.includes(phrase))) {
      const currentTimeText = new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit' })
        .format(new Date())
        .replace(/\.$/, '')
      return t('Son las {time}.', { time: currentTimeText })
    }

    const asksForDate = /(^|\s)(que dia|que fecha|fecha de hoy|what day|what date|today is|weekday)(\s|$)/.test(question)
    if (asksForDate) {
      const today = new Intl.DateTimeFormat(locale, { weekday: 'long', day: 'numeric', month: 'long' }).format(new Date())
      return t('Hoy es {date}.', { date: today })
    }

    const asksForForecast = ['pronostico', 'forecast', 'prevision', 'tomorrow', 'manana', 'proximos dias'].some((term) => question.includes(term))
    if (['humedad', 'humidity', 'humidite', 'feuchtigkeit', 'umidita', 'umidade', '湿度', '습도', 'आर्द्रता', 'влажность', 'الرطوبة'].some((term) => question.includes(term))) {
      if (asksForForecast && weather?.days?.length) {
        const forecastDay = weather.days[0]
        const dayName = new Intl.DateTimeFormat(locale, { weekday: 'long' }).format(new Date(`${forecastDay.localDate}T12:00:00`))
        return t('El {day} la humedad prevista es del {humidity} por ciento, con máxima de {high} y mínima de {low} grados Celsius.', { day: dayName, humidity: forecastDay.main.humidity, high: Math.round(forecastDay.main.temp_max), low: Math.round(forecastDay.main.temp_min) })
      }
      return weather
        ? `La humedad actual en ${weather.current.name} es del ${weather.current.main.humidity} por ciento.`
        : 'No tengo datos de humedad disponibles ahora mismo.'
    }

    if (['temperatura', 'temperature', 'temp', 'clima', 'tiempo', 'weather', 'wetter', 'meteo', 'lluvia', 'rain', 'viento', 'wind'].some((term) => question.includes(term))) {
      return weather
        ? `En ${weather.current.name} hay ${Math.round(weather.current.main.temp)} grados y está ${weatherDescriptions[currentCondition?.main?.toLowerCase()] || currentCondition?.description}.`
        : 'No tengo datos del clima disponibles ahora mismo.'
    }

    if (['velocidad', 'speed', 'kmh', 'kilometros por hora'].some((term) => question.includes(term))) {
      return displayedSpeed == null ? 'La velocidad no está disponible.' : `La velocidad actual es de ${speedValue} kilómetros por hora.`
    }

    if (['bateria', 'battery', 'akku', 'batterie'].some((term) => question.includes(term))) {
      return batteryPercent == null
        ? 'El nivel de batería no está disponible.'
        : `La batería está al ${batteryPercent} por ciento${battery.charging ? ' y está cargando' : ''}.`
    }

    if (['tareas', 'mantenimiento', 'pendientes', 'maintenance', 'tasks'].some((term) => question.includes(term))) {
      const pendingTasks = maintenanceTasks.filter((task) => !task.isArchived && !task.isCompleted)
      const completedTasks = maintenanceTasks.filter((task) => !task.isArchived && task.isCompleted)
      return t('Hay {pending} tareas pendientes y {completed} completadas.', {
        pending: pendingTasks.length,
        completed: completedTasks.length,
      })
    }

    if (asksForForecast) {
      if (!weather?.days?.length) return 'No hay pronóstico disponible ahora mismo.'
      const nextDay = weather.days[0]
      const dayName = new Intl.DateTimeFormat(locale, { weekday: 'long' }).format(new Date(`${nextDay.localDate}T12:00:00`))
      return t('El {day}: {condition}, máxima de {high} grados Celsius, mínima de {low} grados y humedad del {humidity} por ciento.', { day: dayName, condition: t(weatherDescriptions[nextDay.weather[0].main.toLowerCase()] || nextDay.weather[0].description), high: Math.round(nextDay.main.temp_max), low: Math.round(nextDay.main.temp_min), humidity: nextDay.main.humidity })
    }

    return null
  }
  const togglePageReading = () => {
    if (!voiceGuidanceEnabled) {
      setVoiceStatus('Voz desactivada')
      return
    }
    if (!window.speechSynthesis || typeof window.SpeechSynthesisUtterance === 'undefined') {
      setVoiceStatus('La lectura en voz alta no está disponible en este navegador.')
      return
    }
    if (isReading) {
      window.speechSynthesis.cancel()
      setIsReading(false)
      setIsNavigationSpeaking(false)
      setVoiceStatus('Lectura detenida.')
      return
    }

    const pageSummary = getActiveScreenSummary()
    if (!pageSummary) return
    window.speechSynthesis.cancel()
    const utterance = new SpeechSynthesisUtterance(pageSummary)
    setReadingVoice(utterance)
    utterance.onend = () => setIsReading(false)
    utterance.onerror = () => setIsReading(false)
    setIsReading(true)
    setVoiceStatus('Leyendo la página.')
    window.speechSynthesis.speak(utterance)
  }
  const processVoiceTranscript = (transcript, recognition) => {
    const wakeCommand = getWakeWordCommand(transcript)
    if (!wakeCommand) return false
    const { command } = wakeCommand
    const finishWithReply = (reply) => {
      setVoiceStatus(reply)
      pendingVoiceReplyRef.current = reply
      recognition.stop()
    }

    if (!command) {
      finishWithReply(t('Sí, te escucho. ¿Qué necesitas?'))
      return true
    }

    const spotifyCommand = parseSpotifyVoiceCommand(command)
    if (spotifyCommand) {
      const controls = spotifyVoiceControlsRef.current
      setActiveTab('multimedia')
      setMediaSource('spotify')
      if (!controls) {
        finishWithReply(t('Conecta tu cuenta de Spotify en Multimedia para poder controlar la música.'))
        return true
      }

      isSpeechSpeakingRef.current = true
      recognition.stop()
      const finishSpotifyCommand = (reply) => {
        setVoiceStatus(reply)
        if (!voiceAssistantActiveRef.current) {
          isSpeechSpeakingRef.current = false
          return
        }
        const speak = speakWithReadingVoiceRef.current
        if (speak) speak(reply, () => scheduleVoiceRecognitionRestart())
        else {
          isSpeechSpeakingRef.current = false
          scheduleVoiceRecognitionRestart()
        }
      }
      controls.execute(spotifyCommand)
        .then(finishSpotifyCommand)
        .catch((error) => finishSpotifyCommand(error.message || t('No se pudo ejecutar el comando de Spotify.')))
      return true
    }

    const requestedDestination = getVoiceDestination(command)
    if (requestedDestination) {
      if (!navigationLocation) {
        finishWithReply(t('Necesito una ubicación GPS activa para calcular esa ruta.'))
        return true
      }
      const requestId = ++voiceRequestSequenceRef.current
      setVoiceDestinationRequest({ id: requestId, query: requestedDestination })
      selectTab('navigation')
      finishWithReply(t('Entendido.'))
      return true
    }

    const readScreenPhrases = [
      'que pone', 'que dice', 'leer', 'lee', 'pantalla', 'resumeme', 'resumen', 'notificacion', 'mensaje',
      'what is on', 'whats on', 'what does', 'read', 'screen', 'summarize', 'notification', 'message',
      'qu affiche', 'lis', 'ecran', 'bildschirm', 'lies', 'was steht', 'vorlesen',
      'leggi', 'schermo', 'cosa dice', 'leia', 'tela', 'o que diz', '画面', '读一下', '読み上げ',
      '화면', '읽어', 'स्क्रीन', 'पढ़कर', 'экран', 'прочитай', 'الشاشة', 'اقرأ',
    ]
    if (readScreenPhrases.some((phrase) => command.includes(phrase))) {
      const notificationPhrases = ['notificacion', 'mensaje', 'notification', 'message', 'nachricht', 'messaggio', 'mensagem', '通知', 'メッセージ', '알림', 'संदेश', 'уведомление', 'رسالة']
      finishWithReply(notificationPhrases.some((phrase) => command.includes(phrase))
        ? t('No hay mensajes ni notificaciones disponibles en esta pantalla.')
        : getActiveScreenSummary())
      return true
    }

    const answer = answerVoiceQuestion(command)
    if (answer) {
      finishWithReply(answer)
      return true
    }

    const commandAliases = {
      dashboard: ['dashboard', 'home', 'inicio', 'principal', 'accueil', 'startseite', 'inizio', 'painel', '主页', 'ホーム', 'главная', 'لوحة التحكم', '대시보드', 'डैशबोर्ड'],
      navigation: ['navigation', 'navegacion', 'navegar', 'navegacao', 'navigazione', 'navigieren', 'naviguer', '导航', 'ナビ', 'навигация', 'الملاحة', '내비게이션', 'नेविगेशन'],
      maintenance: ['maintenance', 'mantenimiento', 'entretien', 'wartung', 'manutenzione', 'manutencao', '保养', 'メンテナンス', 'обслуживание', 'الصيانة', '정비', 'रखरखाव'],
      storage: ['storage', 'almacenamiento', 'fichiers', 'dateien', 'archivos', '文件', '파일', 'файлы'],
      multimedia: ['multimedia', 'media', 'music', 'musica', 'musique', 'musik', 'multimidia', 'medien', '音乐', '音楽', 'медиа', 'الوسائط', '음악', 'संगीत'],
      youtube: ['youtube', 'video', 'videos'],
    }
    const destinationTab = Object.entries(commandAliases).find(([, aliases]) => aliases.some((alias) => command.includes(alias)))?.[0]
    if (destinationTab) {
      selectTab(destinationTab)
      const section = tabs.find((tab) => tab.id === destinationTab)?.label
      finishWithReply(t('Abriendo {section}.', { section }))
      return true
    }

    const asksForDirections = ['ruta', 'direcciones', 'navegar', 'navigate', 'directions'].some((term) => command.includes(term))
    finishWithReply(asksForDirections
      ? t('¿A qué lugar quieres ir? Di, por ejemplo, “Jarvis, llévame a Culiacán”.')
      : t('No tengo acceso a información general. Puedo consultar el clima, fecha, velocidad GPS, batería, mantenimiento y rutas.'))
    return true
  }

  function scheduleVoiceRecognitionRestart(delay = voiceRestartDelayRef.current) {
    if (!voiceAssistantActiveRef.current) return
    window.clearTimeout(voiceRestartTimerRef.current)
    voiceRestartTimerRef.current = window.setTimeout(() => {
      voiceRestartTimerRef.current = null
      if (!voiceAssistantActiveRef.current || voiceRecognitionRef.current || isSpeechSpeakingRef.current) return
      voiceRecognitionStarterRef.current?.()
    }, delay)
  }

  function startVoiceRecognition() {
    if (!voiceAssistantActiveRef.current || voiceRecognitionRef.current || isSpeechSpeakingRef.current) return
    const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition
    if (!Recognition) {
      voiceAssistantActiveRef.current = false
      setIsVoiceAssistantActive(false)
      setVoiceStatus(t('El reconocimiento de voz no está disponible en este navegador.'))
      return
    }

    const recognition = new Recognition()
    recognition.lang = locale
    recognition.continuous = true
    recognition.interimResults = false
    recognition.maxAlternatives = 1
    recognition.onstart = () => {
      voiceRestartDelayRef.current = 500
      setVoiceStatus(t('Escuchando. Di Jarvis para pedir algo.'))
    }
    recognition.onresult = (event) => {
      for (let index = event.resultIndex; index < event.results.length; index += 1) {
        const result = event.results[index]
        if (result.isFinal && voiceCommandHandlerRef.current?.(result[0].transcript, recognition)) return
      }
    }
    recognition.onerror = (event) => {
      if (event.error === 'network') {
        voiceRestartDelayRef.current = 3000
        setVoiceStatus(t('El servicio de reconocimiento de voz no responde. Reintentando…'))
        return
      }
      if (event.error === 'no-speech') return

      if (['not-allowed', 'service-not-allowed', 'audio-capture', 'language-not-supported'].includes(event.error)) {
        voiceAssistantActiveRef.current = false
        setIsVoiceAssistantActive(false)
      }
      setVoiceStatus(event.error === 'not-allowed' || event.error === 'service-not-allowed'
        ? t('El micrófono está bloqueado. Activa su permiso en la configuración del sitio y vuelve a intentarlo.')
        : event.error === 'audio-capture'
          ? t('No se encontró un micrófono disponible.')
          : event.error === 'language-not-supported'
            ? t('Este navegador no admite el idioma {language}.', { language: locale })
            : t('No se pudo completar el reconocimiento de voz.'))
    }
    recognition.onend = () => {
      if (voiceRecognitionRef.current !== recognition) return
      voiceRecognitionRef.current = null
      if (!voiceAssistantActiveRef.current) {
        setIsVoiceAssistantActive(false)
        return
      }

      const reply = pendingVoiceReplyRef.current
      pendingVoiceReplyRef.current = ''
      if (reply) {
        const speak = speakWithReadingVoiceRef.current
        if (speak) speak(reply, () => scheduleVoiceRecognitionRestart())
        else scheduleVoiceRecognitionRestart()
      } else if (!isSpeechSpeakingRef.current) {
        scheduleVoiceRecognitionRestart()
      }
    }

    voiceRecognitionRef.current = recognition
    try {
      recognition.start()
    } catch (error) {
      voiceRecognitionRef.current = null
      if (error.name === 'NotAllowedError' || error.name === 'SecurityError') {
        voiceAssistantActiveRef.current = false
        setIsVoiceAssistantActive(false)
        setVoiceStatus(t('El micrófono está bloqueado. Activa su permiso en la configuración del sitio y vuelve a intentarlo.'))
      } else {
        setVoiceStatus(t('No se pudo iniciar el reconocimiento de voz. Reintentando…'))
        scheduleVoiceRecognitionRestart(1000)
      }
    }
  }

  useEffect(() => {
    voiceCommandHandlerRef.current = processVoiceTranscript
    voiceRecognitionStarterRef.current = startVoiceRecognition
    speakWithReadingVoiceRef.current = speakWithReadingVoice
  })

  useEffect(() => () => {
    voiceAssistantActiveRef.current = false
    window.clearTimeout(voiceRestartTimerRef.current)
    voiceRecognitionRef.current?.stop()
    voiceRecognitionRef.current = null
    window.speechSynthesis?.cancel()
  }, [])

  useEffect(() => {
    if (voiceAssistantActiveRef.current) voiceRecognitionRef.current?.stop()
  }, [locale])

  const startVoiceAssistant = async () => {
    const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition
    if (!Recognition) {
      setVoiceStatus(t('El reconocimiento de voz no está disponible en este navegador.'))
      return
    }

    voiceAssistantActiveRef.current = true
    pendingVoiceReplyRef.current = ''
    setIsVoiceAssistantActive(true)
    setVoiceGuidanceEnabled(true)
    setVoiceStatus(t('Solicitando acceso al micrófono…'))
    window.speechSynthesis?.cancel()
    isSpeechSpeakingRef.current = false
    setIsNavigationSpeaking(false)
    setIsReading(false)

    try {
      const getUserMedia = navigator.mediaDevices?.getUserMedia
      if (getUserMedia) {
        const stream = await getUserMedia.call(navigator.mediaDevices, { audio: true })
        stream.getTracks().forEach((track) => track.stop())
      }
      if (voiceAssistantActiveRef.current) startVoiceRecognition()
    } catch (error) {
      if (!voiceAssistantActiveRef.current) return
      voiceAssistantActiveRef.current = false
      setIsVoiceAssistantActive(false)
      setVoiceStatus(error.name === 'NotAllowedError' || error.name === 'PermissionDeniedError'
        ? t('El micrófono está bloqueado. Activa su permiso en la configuración del sitio y vuelve a intentarlo.')
        : t('No se pudo acceder al micrófono. Comprueba los permisos del sitio y vuelve a intentarlo.'))
    }
  }

  const stopVoiceAssistant = () => {
    voiceAssistantActiveRef.current = false
    pendingVoiceReplyRef.current = ''
    window.clearTimeout(voiceRestartTimerRef.current)
    voiceRecognitionRef.current?.stop()
    voiceRecognitionRef.current = null
    window.speechSynthesis?.cancel()
    isSpeechSpeakingRef.current = false
    setIsVoiceAssistantActive(false)
    setIsReading(false)
    setIsNavigationSpeaking(false)
    setVoiceStatus(t('Asistencia de voz detenida.'))
  }

  const toggleVoiceHelp = () => {
    if (voiceAssistantActiveRef.current) stopVoiceAssistant()
    else startVoiceAssistant()
  }
  const weatherMessage = !weatherLocation
    ? 'Activa el GPS y permite la ubicación para cargar el pronóstico.'
    : weatherStatus || 'Consultando Open-Meteo…'

  return (
    <div className="app-shell">
    <main className="dashboard">
      <header className="topbar">
        <a className="brand" href="#inicio" aria-label={`Inicio de ${assistantName}`}>
          <span className="brand-mark" aria-hidden="true"><span /></span>
          <span>{assistantName}<span className="brand-period">.</span></span>
        </a>
        <div className="topbar-actions">
          <span className="updated-label">{t('PANEL PERSONAL')}</span>
          <span className="sr-only" aria-live="polite" aria-atomic="true">{t(voiceStatus)}</span>
          <button className={`icon-button voice-button ${isReading ? 'is-active' : ''}`} type="button" onClick={togglePageReading} disabled={!voiceGuidanceEnabled} aria-label={t(isReading ? 'Detener lectura de la página' : 'Leer la página en voz alta')} aria-pressed={isReading} title={t(isReading ? 'Detener lectura' : voiceGuidanceEnabled ? 'Leer página en voz alta' : 'Activa los avisos por voz para leer la página')}>
            <span aria-hidden="true">{isReading ? '■' : '◖))'}</span>
          </button>
          <button className={`icon-button voice-button ${isVoiceAssistantActive ? 'is-active' : ''}`} type="button" onClick={toggleVoiceHelp} aria-label={t(isVoiceAssistantActive ? 'Detener comandos de voz' : 'Iniciar comandos de voz')} aria-pressed={isVoiceAssistantActive} title={t(isVoiceAssistantActive ? 'Escucha continua. Di Jarvis para hablar.' : 'Activa el micrófono para hablar con Jarvis.')}>
            <span aria-hidden="true">{isVoiceAssistantActive ? '■' : '🎙'}</span>
          </button>
          <label className="sr-only" htmlFor="interface-language">{t('Idioma de la interfaz')}</label>
          <select
            id="interface-language"
            className="interface-language-select"
            value={interfaceLanguage}
            onChange={(event) => setInterfaceLanguage(event.target.value)}
            aria-label={t('Idioma de la interfaz')}
            title={t('Idioma de la interfaz')}
          >
            {languageOptions.map((option) => <option key={option.code} value={option.code}>{option.name}</option>)}
          </select>
          <button
            className="icon-button theme-toggle"
            type="button"
            onClick={() => setTheme(theme === 'light' ? 'dark' : 'light')}
            aria-label={t(theme === 'light' ? 'Cambiar a tema oscuro' : 'Cambiar a tema claro')}
            title={t(theme === 'light' ? 'Cambiar a tema oscuro' : 'Cambiar a tema claro')}
          >
            {theme === 'light' ? '☾' : '☼'}
          </button>
          <span className="updated-label">{t('Clima · Open-Meteo')}</span>
          <button className="settings-button install-button" type="button" onClick={requestAppInstall} title={t(installPrompt ? 'Instalar aplicación' : 'Publica la app en HTTPS para instalarla')}>
            <span aria-hidden="true">↓</span> {t('Instalar')}
          </button>
        </div>
      </header>
      {voiceStatus && <div className="voice-feedback" aria-hidden="true">{t(voiceStatus)}</div>}

      <div className="tab-content" key={activeTab}>{activeTab === 'dashboard' ? <>
      <section className="welcome-row" id="inicio">
        <div>
          <p className="eyebrow">{t('Tu día, de un vistazo')}</p>
          <h1>{getGreeting(currentTime, t)}<span className="heading-period">.</span></h1>
        </div>
        <div className="date-stamp">
          <span className="date-dot" />
          <span>{new Intl.DateTimeFormat(locale, { weekday: 'long', day: 'numeric', month: 'long' }).format(currentTime)}</span>
          <span className="date-stamp-separator" aria-hidden="true">·</span>
          <time className="current-time" dateTime={currentTime.toISOString()}>{new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit', second: '2-digit' }).format(currentTime)}</time>
        </div>
      </section>

      {checklistAlerts.length > 0 && <section className="checklist-alert" role="alert">
        <div className="checklist-alert-icon" aria-hidden="true">!</div>
        <div><strong>{t(checklistAlerts.length === 1 ? 'Mantenimiento: {count} tarea requiere atención' : 'Mantenimiento: {count} tareas requieren atención', { count: checklistAlerts.length })}</strong><span>{checklistAlerts[0].title}{checklistAlerts[0].endDate ? ` · ${t('Límite').toLowerCase()} ${new Intl.DateTimeFormat(locale, { dateStyle: 'short', timeStyle: 'short' }).format(new Date(checklistAlerts[0].endDate))}` : ''}</span></div>
        <button type="button" onClick={() => setActiveTab('maintenance')}>{t('Revisar lista')}</button>
      </section>}

      <div className="dashboard-grid">
        <section className="weather-panel panel" aria-labelledby="weather-heading">
          <div className="panel-heading">
            <div>
              <p className="eyebrow">{t('EL TIEMPO AHORA')}</p>
              <h2 id="weather-heading">{t('Pronóstico local')}</h2>
            </div>
            <span className={`live-tag ${weather ? 'is-live' : ''}`}><span />{t(weather ? 'EN VIVO' : 'SIN DATOS')}</span>
          </div>

          {weather ? (
            <div className="current-weather">
              <div className="current-main">
                <WeatherIcon code={currentCondition?.icon} description={t(currentCondition?.description || '')} className="current-weather-icon" />
                <div>
                  <div className="temperature">{Math.round(weather.current.main.temp)}<span>°</span></div>
                  <div className="condition">{t(weatherDescriptions[currentCondition?.main?.toLowerCase()] || currentCondition?.description)}</div>
                </div>
              </div>
              <div className="weather-place">
                <span className="pin-icon" aria-hidden="true">⌖</span>
                <div><strong>{weather.current.name}{weather.current.sys.country ? `, ${weather.current.sys.country}` : ''}</strong><span>{t('S según tu ubicación GPS')}</span></div>
              </div>
              <div className="weather-metrics">
                <div className="weather-metric"><span className="metric-icon humidity-icon" aria-hidden="true">◌</span><span>{t('Humedad')}</span><strong>{weather.current.main.humidity}<small>%</small></strong></div>
                <div className="weather-metric"><span className="metric-icon wind-icon" aria-hidden="true">↗</span><span>{t('Viento')}</span><strong>{Math.round(weather.current.wind.speed * 3.6)}<small> km/h</small></strong></div>
                <div className="weather-metric"><span className="metric-icon feels-icon" aria-hidden="true">≈</span><span>{t('Sensación')}</span><strong>{Math.round(weather.current.main.feels_like)}<small>°</small></strong></div>
              </div>
            </div>
          ) : (
            <div className="weather-empty">
              <div className="weather-empty-symbol" aria-hidden="true">☀</div>
              <div><strong>{t('El cielo está por descubrirse')}</strong><p>{t(weatherMessage)}</p></div>
            </div>
          )}
        </section>

        <section className="forecast-panel panel" aria-labelledby="forecast-heading">
          <div className="panel-heading forecast-heading">
            <div><p className="eyebrow">{t('LOS PRÓXIMOS DÍAS')}</p><h2 id="forecast-heading">{t('Pronóstico 3 días')}</h2></div>
            <span className="forecast-range">{t('3 DÍAS')}</span>
          </div>
          {weather?.days?.length ? (
            <div className="forecast-list">
              {weather.days.map((day, index) => {
                const condition = day.weather[0]
                const date = new Date(`${day.localDate}T12:00:00`)
                const weekday = new Intl.DateTimeFormat(locale, { weekday: 'long' }).format(date)
                return <article className="forecast-day" key={day.localDate}>
                  <div className="forecast-day-name"><strong>{index === 0 ? `${t('Hoy')} · ${weekday}` : weekday}</strong><span>{new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short' }).format(date)}</span></div>
                  <WeatherIcon code={condition.icon} description={t(condition.description)} className="forecast-icon" />
                  <span className="forecast-condition">{t(weatherDescriptions[condition.main.toLowerCase()] || condition.description)}</span>
                  <div className="forecast-temperature"><strong>{Math.round(day.main.temp_max)}°</strong><span>{Math.round(day.main.temp_min)}°</span></div>
                  <div className="forecast-humidity" title={t('Humedad')}><span aria-hidden="true">◌</span> {day.main.humidity}%</div>
                </article>
              })}
            </div>
          ) : (
            <div className="forecast-placeholder">
              <span className="placeholder-sun" aria-hidden="true">☼</span>
              <span>{t('El pronóstico aparecerá aquí cuando se conecte el clima.')}</span>
            </div>
          )}
        </section>

        <section className="gps-panel panel" aria-labelledby="gps-heading">
          <div className="panel-heading compact-heading">
            <div><p className="eyebrow">{t('MOVIMIENTO')}</p><h2 id="gps-heading">{t('Velocidad GPS')}</h2></div>
            <span className={`signal-indicator ${gpsActive ? 'active' : ''}`} title={t(locationStatus)}><span /></span>
          </div>
          <div className="speedometer" aria-label={t('Velocidad: {speed} kilómetros por hora', { speed: speedValue })}>
            <svg className="gauge-svg" viewBox="0 0 300 168" role="presentation" aria-hidden="true">
              <path className="gauge-track" d="M 35 145 A 115 115 0 0 1 265 145" />
              <path className="gauge-progress" d="M 35 145 A 115 115 0 0 1 265 145" style={{ strokeDasharray: 361.3, strokeDashoffset: 361.3 * (1 - gaugeProgress) }} />
              <text className="gauge-min" x="29" y="162">0</text><text className="gauge-max" x="258" y="162">180</text>
            </svg>
            <div className="speed-readout"><strong>{speedValue}</strong><span>km/h</span></div>
          </div>
          <div className="speed-voice-controls">
            <button
              className={`speed-voice-toggle ${voiceGuidanceEnabled ? 'is-enabled' : ''}`}
              type="button"
              onClick={() => updateVoiceGuidance(!voiceGuidanceEnabled)}
              disabled={!('speechSynthesis' in window) || typeof SpeechSynthesisUtterance === 'undefined'}
              aria-pressed={voiceGuidanceEnabled}
              aria-label={t(voiceGuidanceEnabled ? 'Desactivar avisos por voz' : 'Activar avisos por voz')}
            >{t(voiceGuidanceEnabled ? 'Voz activada' : 'Voz desactivada')}</button>
            <span>{t('Aviso de velocidad a {speed} km/h', { speed: SPEED_ALERT_THRESHOLD })}</span>
          </div>
          <div className="gps-data">
            <div className="gps-status"><span className={`status-dot ${gpsActive ? 'active' : ''}`} />{t(locationStatus)}</div>
            {!gpsActive && <div className="gps-permission-help">
              <p>{!window.isSecureContext
                ? t('Abre el enlace HTTPS en el teléfono. Las direcciones HTTP de la red local no pueden solicitar ubicación.')
                : locationStatus.includes('bloqueado')
                  ? t('Permite la ubicación para este sitio en los ajustes del navegador y vuelve a intentarlo.')
                  : t('Pulsa para solicitar permiso de ubicación al navegador.')}</p>
              <button className="location-request-button" type="button" onClick={() => requestLocation(true)}>{t('Solicitar ubicación')}</button>
            </div>}
            <div className="coordinates">
              <div><span>{t('Latitud')}</span><strong>{location ? location.latitude.toFixed(5) : '—'}</strong></div>
              <div><span>{t('Longitud')}</span><strong>{location ? location.longitude.toFixed(5) : '—'}</strong></div>
            </div>
          </div>
        </section>

        <section className="battery-panel panel" aria-labelledby="battery-heading">
          <div className="panel-heading compact-heading">
            <div><p className="eyebrow">{t('DISPOSITIVO')}</p><h2 id="battery-heading">{t('Batería')}</h2></div>
            <span className={`charging-badge ${battery?.charging ? 'charging' : ''}`} aria-label={t(battery?.charging ? 'Cargando' : 'Sin cargar')}>{battery?.charging ? '↯' : '▰'}</span>
          </div>
          {battery?.unsupported ? (
            <div className="battery-unavailable">{t('La información de batería no está disponible en este navegador.')}</div>
          ) : (
            <>
              <div className="battery-level-row"><strong>{batteryPercent == null ? '—' : `${batteryPercent}%`}</strong><span>{t(battery?.charging ? 'Conectado · Cargando' : battery ? 'En uso' : 'Consultando dispositivo')}</span></div>
              <div className="battery-track"><span style={{ width: `${batteryPercent ?? 0}%` }} /></div>
              <div className="battery-footer"><span>{t(battery ? (battery.charging ? 'Carga completa en' : 'Tiempo restante') : 'Estado de batería')}</span><strong>{battery ? formatDuration(battery.charging ? battery.chargingTime : battery.dischargingTime, locale) : '—'}</strong></div>
            </>
          )}
        </section>

        <section className="consumption-panel panel" aria-labelledby="consumption-heading">
          <div className="panel-heading compact-heading">
            <div><p className="eyebrow">{t('HISTORIAL LOCAL')}</p><h2 id="consumption-heading">{t('Consumo')}</h2></div>
            <button className="text-button clear-history-button" type="button" onClick={clearBatteryHistory} disabled={!batteryHistory.length}>{t('Borrar')}</button>
          </div>
          <div className="consumption-summary">
            <strong>{consumptionRate == null ? '—' : `${consumptionRate.toFixed(1)}%/h`}</strong>
            <span>{t('Consumo medio estimado')}</span>
          </div>
          <p className="consumption-note">{t('El historial se guarda solo en este dispositivo.')}</p>
          <details className="consumption-details">
            <summary>{t('Ver historial')}</summary>
            <div className="consumption-details-content">
          {battery?.unsupported ? (
            <p className="consumption-empty">{t('Este navegador no ofrece datos de batería.')}</p>
          ) : batteryHistory.length ? (
            <ol className="consumption-history">
              {batteryHistory.slice(0, 6).map((sample) => <li key={sample.id}>
                <span className="consumption-event">{sample.event}</span>
                <span className="consumption-reading">{sample.level}% · {t(sample.charging ? 'Cargando' : 'En uso')}</span>
                <time dateTime={sample.timestamp}>{new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit' }).format(new Date(sample.timestamp))}</time>
              </li>)}
            </ol>
          ) : (
            <p className="consumption-empty">{t('El registro aparecerá cuando cambie el nivel de batería.')}</p>
          )}
            </div>
          </details>
        </section>
      </div>

      <footer className="dashboard-footer"><span><span className="footer-mark" />{assistantName.toUpperCase()} · {t('DATOS PARA TU DÍA')}</span><span>{t('Clima de Open-Meteo')} <span className="footer-separator">/</span> {t('GPS del dispositivo')}</span>      </footer>
      </> : activeTab === 'navigation' ? <NavigationView location={navigationLocation} speed={speed} locationStatus={locationStatus} requestLocation={requestLocation} onSpeechActivity={handleSpeechActivity} voiceEnabled={voiceGuidanceEnabled} onVoiceEnabledChange={updateVoiceGuidance} voiceDestinationRequest={voiceDestinationRequest} t={t} locale={locale} /> : activeTab === 'maintenance' ? <ChecklistView tasks={maintenanceTasks} setTasks={setMaintenanceTasks} t={t} locale={locale} /> : activeTab === 'storage' ? <StorageView t={t} locale={locale} /> : activeTab === 'youtube' ? <YoutubePlayer vehicleState={{ speedKmh: speed ?? 0, isMoving: (speed ?? 0) > 5, parkBrakeEngaged: true }} hidden={false} t={t} /> : <section className="feature-view multimedia-view" aria-labelledby="multimedia-heading">
        <div className="feature-heading"><div><p className="eyebrow">{t('A BORDO')}</p><h1 id="multimedia-heading">{t('Multimedia')}</h1></div></div>
        <div className="media-source-tabs" role="tablist" aria-label={t('Fuente de música')}>
          <button id="local-audio-tab" type="button" role="tab" aria-selected={mediaSource === 'local'} aria-controls="local-audio-panel" onClick={() => setMediaSource('local')}>{t('Archivos locales')}</button>
          <button id="spotify-tab" type="button" role="tab" aria-selected={mediaSource === 'spotify'} aria-controls="spotify-panel" onClick={() => setMediaSource('spotify')}>Spotify</button>
        </div>
        <div id="local-audio-panel" className="media-source-panel" role="tabpanel" aria-labelledby="local-audio-tab" hidden={mediaSource !== 'local'}>
          <div className="media-player"><div className="media-art" aria-hidden="true"><span>♫</span><strong>{t(currentTrack ? 'LOCAL' : 'MÚSICA')}</strong></div><div className="media-content"><p className="eyebrow">{t('MÚSICA A BORDO')}</p><h2>{t('Archivos locales')}</h2><p>{t('Selecciona archivos de audio de este dispositivo. No se envían a ningún servicio externo.')}</p><label className="field-label" htmlFor="local-audio-files">{t('Archivos de música')}</label><input id="local-audio-files" className="api-input media-file-input" type="file" accept="audio/*,.mp3,.wav,.ogg,.oga,.opus,.m4a,.aac,.flac,.webm" multiple onChange={addAudioFiles} /><p className="track-name" title={currentTrack?.name || ''}>{currentTrack?.name || t('No hay pistas seleccionadas')}</p>{currentTrack && <p className="track-details">{currentTrackArtist} <span>·</span> {formatAudioDuration(currentTrackDuration)}</p>}{localMediaError && <p className="storage-error" role="alert">{t(localMediaError)}</p>}<div className="media-controls"><button id="media-previous" type="button" className="media-control-button" onClick={() => changeTrack(-1)} disabled={!tracks.length} aria-label={t('Pista anterior')} title={t('Pista anterior')}>|‹</button><button id="media-toggle" type="button" className="media-control-button media-play-button" onClick={toggleMediaPlayback} disabled={!currentTrack} aria-label={t(isMediaPlaying ? 'Pausar' : 'Reproducir')} title={t(isMediaPlaying ? 'Pausar' : 'Reproducir')}>{isMediaPlaying ? 'Ⅱ' : '▶'}</button><button id="media-next" type="button" className="media-control-button" onClick={() => changeTrack(1)} disabled={!tracks.length} aria-label={t('Siguiente pista')} title={t('Siguiente pista')}>›|</button><label className="volume-control"><span>{t('Volumen')}</span><input type="range" min="0" max="1" step="0.01" value={volume} onChange={(event) => setVolume(Number(event.target.value))} aria-label={t('Volumen')} /></label></div>{tracks.length > 0 && <ol className="media-track-list" aria-label={t('Lista de pistas')}>{tracks.map((track, index) => <li key={track.url}><button type="button" onClick={() => { setActiveTrackIndex(index); setIsMediaPlaying(false) }} aria-current={activeTrackIndex === index ? 'true' : undefined}><span>{track.name}<small>{track.artist} · {formatAudioDuration(track.duration)}</small></span></button></li>)}</ol>}</div></div>
        </div>
        <div id="spotify-panel" role="tabpanel" aria-labelledby="spotify-tab" hidden={mediaSource !== 'spotify'}>
          <SpotifyPlayer hidden={mediaSource !== 'spotify'} ducked={isNavigationSpeaking} t={t} locale={locale} onVoiceControlsReady={registerSpotifyVoiceControls} />
        </div>
      </section>}</div>
      <audio ref={audioRef} hidden className="audio-controls" src={currentTrack?.url} preload="metadata" onLoadedMetadata={updateTrackDuration} onError={() => setLocalMediaError('El navegador no puede leer o reproducir este archivo de audio.')} onPlay={() => { setIsMediaPlaying(true); if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'playing' }} onPause={() => { setIsMediaPlaying(false); if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'paused' }} onEnded={() => changeTrack(1, true)}>{t('Tu navegador no admite la reproducción de audio.')}</audio>

    </main>
    <nav className="side-navigation" aria-label={t('Secciones principales')}>{tabs.map((tab) => <button className={`nav-tab ${activeTab === tab.id ? 'active' : ''}`} type="button" key={tab.id} onClick={() => selectTab(tab.id)} aria-current={activeTab === tab.id ? 'page' : undefined} title={tab.label}><span className="nav-icon" aria-hidden="true">{tab.icon}</span><span className="nav-label">{tab.label}</span></button>)}</nav>
    </div>
  )
}

export default App
