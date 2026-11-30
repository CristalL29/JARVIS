import { useCallback, useEffect, useRef, useState } from 'react'
import { divIcon } from 'leaflet'
import { MapContainer, Marker, Polyline, TileLayer, useMap } from 'react-leaflet'
import 'leaflet/dist/leaflet.css'

const DEFAULT_CENTER = [19.4326, -99.1332]
const OFF_ROUTE_DISTANCE_METERS = 55
const OFF_ROUTE_FIXES_REQUIRED = 2
const vehicleIcon = divIcon({ className: 'navigation-marker vehicle-marker', html: '<span></span>', iconSize: [30, 30], iconAnchor: [15, 15] })
const destinationIcon = divIcon({ className: 'navigation-marker destination-marker', html: '<span></span>', iconSize: [30, 30], iconAnchor: [15, 15] })

const maneuverLabels = {
  depart: 'Continúa', turn: 'Gira', 'new name': 'Continúa', 'end of road': 'Gira',
  'merge': 'Incorpórate', 'on ramp': 'Toma la incorporación', 'off ramp': 'Toma la salida',
  fork: 'Mantente', 'roundabout': 'Entra en la glorieta', 'rotary': 'Entra en la glorieta',
  'roundabout turn': 'Sal de la glorieta', 'exit roundabout': 'Sal de la glorieta',
  arrive: 'Has llegado', continue: 'Continúa', notification: 'Continúa',
}

const maneuverDirections = {
  'sharp left': 'cerrada a la izquierda', left: 'a la izquierda', 'slight left': 'ligeramente a la izquierda',
  straight: 'recto', 'slight right': 'ligeramente a la derecha', right: 'a la derecha',
  'sharp right': 'cerrada a la derecha', uturn: 'en U',
}

function formatDistance(meters, locale) {
  const value = meters >= 1000 ? meters / 1000 : meters
  const unit = meters >= 1000 ? 'kilometer' : 'meter'
  return new Intl.NumberFormat(locale, { style: 'unit', unit, unitDisplay: 'short', maximumFractionDigits: meters >= 1000 ? 1 : 0 }).format(value)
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

function formatDuration(seconds, locale) {
  const minutes = Math.max(1, Math.round(seconds / 60))
  if (minutes < 60) return new Intl.NumberFormat(locale, { style: 'unit', unit: 'minute', unitDisplay: 'short' }).format(minutes)
  const hours = Math.floor(minutes / 60)
  const formatUnit = (value, unit) => new Intl.NumberFormat(locale, { style: 'unit', unit, unitDisplay: 'short' }).format(value)
  return `${formatUnit(hours, 'hour')} ${formatUnit(minutes % 60, 'minute')}`
}

function formatManeuver(step, t) {
  if (!step) return t('Sigue la ruta indicada')
  const type = step.maneuver?.type || 'continue'
  const label = t(maneuverLabels[type] || 'Continúa')
  const modifier = step.maneuver?.modifier
  const direction = modifier ? ` ${t(maneuverDirections[modifier] || modifier.replace('-', ' '))}` : ''
  const road = step.name ? ` ${t('por {road}', { road: step.name })}` : ''
  return `${label}${direction}${road}`
}

function getRoutePosition(location, route) {
  const coordinates = route?.coordinates || []
  if (!location || !coordinates.length) return { distance: Infinity, progress: 0 }

  const metersPerDegree = 111320
  const longitudeScale = Math.cos(location.latitude * Math.PI / 180) * metersPerDegree
  let closestDistance = Infinity
  let progress = 0

  for (let index = 0; index < coordinates.length; index += 1) {
    const coordinate = coordinates[index]
    if (index === 0) {
      const distance = distanceBetween(location, { latitude: coordinate[0], longitude: coordinate[1] })
      if (distance < closestDistance) closestDistance = distance
      continue
    }

    const previous = coordinates[index - 1]
    const startX = (previous[1] - location.longitude) * longitudeScale
    const startY = (previous[0] - location.latitude) * metersPerDegree
    const endX = (coordinate[1] - location.longitude) * longitudeScale
    const endY = (coordinate[0] - location.latitude) * metersPerDegree
    const segmentX = endX - startX
    const segmentY = endY - startY
    const segmentLengthSquared = segmentX ** 2 + segmentY ** 2
    const projection = segmentLengthSquared
      ? Math.max(0, Math.min(1, -(startX * segmentX + startY * segmentY) / segmentLengthSquared))
      : 0
    const distance = Math.hypot(startX + segmentX * projection, startY + segmentY * projection)

    if (distance < closestDistance) {
      closestDistance = distance
      const segmentStart = route.coordinateDistances[index - 1] || 0
      const segmentEnd = route.coordinateDistances[index] ?? segmentStart
      progress = segmentStart + (segmentEnd - segmentStart) * projection
    }
  }

  return { distance: closestDistance, progress }
}

async function findRoute(start, destination, signal) {
  const coordinates = `${start.longitude},${start.latitude};${destination.longitude},${destination.latitude}`
  const response = await fetch(`https://router.project-osrm.org/route/v1/driving/${coordinates}?overview=full&geometries=geojson&steps=true`, { signal })
  if (!response.ok) throw new Error('No se pudo calcular la ruta. Comprueba tu conexión e inténtalo de nuevo.')
  const data = await response.json()
  const route = data.routes?.[0]
  if (!route) throw new Error('No se encontró una ruta en coche para este destino.')
  const routeCoordinates = route.geometry.coordinates.map(([longitude, latitude]) => [latitude, longitude])
  const coordinateDistances = [0]
  for (let index = 1; index < routeCoordinates.length; index += 1) {
    coordinateDistances.push(coordinateDistances[index - 1] + distanceBetween(
      { latitude: routeCoordinates[index - 1][0], longitude: routeCoordinates[index - 1][1] },
      { latitude: routeCoordinates[index][0], longitude: routeCoordinates[index][1] },
    ))
  }
  let cumulativeDistance = 0
  const steps = (route.legs?.[0]?.steps || []).map((step) => {
    const result = { ...step, cumulativeDistance }
    cumulativeDistance += Number(step.distance) || 0
    return result
  })
  return {
    coordinates: routeCoordinates,
    coordinateDistances,
    distance: route.distance,
    duration: route.duration,
    steps,
  }
}

function MapViewport({ location, route }) {
  const map = useMap()
  const latitude = location?.latitude
  const longitude = location?.longitude

  useEffect(() => {
    if (route?.coordinates?.length > 1) {
      map.fitBounds(route.coordinates, { padding: [35, 35] })
    } else if (Number.isFinite(latitude) && Number.isFinite(longitude)) {
      map.setView([latitude, longitude], 15)
    }
  }, [map, latitude, longitude, route])

  return null
}

function MapControls({ location, route, t }) {
  const map = useMap()
  return <div className="navigation-map-controls">
    <button type="button" disabled={!location} onClick={() => location && map.setView([location.latitude, location.longitude], 16)}>{t('Centrar GPS')}</button>
    <button type="button" className={route ? 'is-selected' : ''} disabled={!route} onClick={() => route && map.fitBounds(route.coordinates, { padding: [35, 35] })}>{t('Ver ruta')}</button>
  </div>
}

function NavigationView({ location, speed, locationStatus, requestLocation, onSpeechActivity, voiceEnabled, onVoiceEnabledChange, voiceDestinationRequest, t, locale }) {
  const [query, setQuery] = useState('')
  const [results, setResults] = useState([])
  const [destination, setDestination] = useState(null)
  const [route, setRoute] = useState(null)
  const [isNavigating, setIsNavigating] = useState(false)
  const [progress, setProgress] = useState(0)
  const [isSearching, setIsSearching] = useState(false)
  const [status, setStatus] = useState('')
  const routeRequestRef = useRef(null)
  const attemptedDestinationRef = useRef(null)
  const offRouteFixesRef = useRef(0)
  const isRecalculatingRef = useRef(false)
  const spokenMilestonesRef = useRef(new Set())
  const arrivalAnnouncedRef = useRef(false)
  const speechUtteranceRef = useRef(null)
  const speechFinishRef = useRef(null)
  const voiceEnabledRef = useRef(voiceEnabled)
  const voiceStartNavigationRef = useRef(false)
  const handledVoiceRequestRef = useRef(null)

  const announce = useCallback((message, onFinished) => {
    if (!('speechSynthesis' in window) || typeof SpeechSynthesisUtterance === 'undefined') {
      setStatus('Este navegador no permite indicaciones por voz.')
      onFinished?.()
      return
    }

    window.speechSynthesis.cancel()
    onSpeechActivity(false)
    const utterance = new SpeechSynthesisUtterance(message)
    utterance.lang = locale
    const finish = () => {
      if (speechUtteranceRef.current !== utterance) return
      speechUtteranceRef.current = null
      const finishCallback = speechFinishRef.current
      speechFinishRef.current = null
      onSpeechActivity(false)
      finishCallback?.()
    }
    utterance.onend = finish
    utterance.onerror = finish
    speechUtteranceRef.current = utterance
    speechFinishRef.current = onFinished
    onSpeechActivity(true)
    try {
      window.speechSynthesis.speak(utterance)
    } catch (error) {
      finish()
      setStatus(error.message || 'No se pudo reproducir la indicación de voz.')
    }
  }, [locale, onSpeechActivity])

  useEffect(() => () => {
    routeRequestRef.current?.abort()
    window.speechSynthesis?.cancel()
    speechUtteranceRef.current = null
    speechFinishRef.current = null
    onSpeechActivity(false)
  }, [onSpeechActivity])

  useEffect(() => {
    voiceEnabledRef.current = voiceEnabled
  }, [voiceEnabled])

  useEffect(() => {
    spokenMilestonesRef.current.clear()
    arrivalAnnouncedRef.current = false
  }, [route])

  useEffect(() => {
    if (!isNavigating || !route || !location) return
    setProgress((current) => Math.max(current, getRoutePosition(location, route).progress))
  }, [isNavigating, location, route])

  useEffect(() => {
    if (!destination || !location || attemptedDestinationRef.current === destination.place_id) return
    attemptedDestinationRef.current = destination.place_id
    const controller = new AbortController()
    routeRequestRef.current?.abort()
    routeRequestRef.current = controller
    setStatus('Calculando ruta…')
    findRoute(location, destination, controller.signal)
      .then((result) => {
        const shouldStartNavigation = voiceStartNavigationRef.current
        voiceStartNavigationRef.current = false
        setProgress(0)
        setRoute(result)
        setStatus('Ruta calculada')
        if (shouldStartNavigation) {
          setIsNavigating(true)
          const firstStep = result.steps.find((step) => step.maneuver?.type !== 'depart')
          if (voiceEnabledRef.current && (!firstStep || firstStep.cumulativeDistance > 700)) {
            announce(t('Ruta calculada. Comenzando indicaciones.'))
          }
        }
      })
      .catch((error) => {
        if (error.name === 'AbortError') return
        const shouldStartNavigation = voiceStartNavigationRef.current
        voiceStartNavigationRef.current = false
        setStatus(error.message)
        if (shouldStartNavigation && voiceEnabledRef.current) announce(t(error.message))
      })
  }, [announce, destination, location, t])

  useEffect(() => {
    if (!isNavigating || !route || !destination || !location || isRecalculatingRef.current) {
      offRouteFixesRef.current = 0
      return
    }

    const { distance } = getRoutePosition(location, route)
    const accuracy = Number.isFinite(location.accuracy) ? location.accuracy : 0
    const offRouteThreshold = Math.max(OFF_ROUTE_DISTANCE_METERS, accuracy * 1.5)
    offRouteFixesRef.current = distance > offRouteThreshold ? offRouteFixesRef.current + 1 : 0
    if (offRouteFixesRef.current < OFF_ROUTE_FIXES_REQUIRED) return

    const startLocation = { latitude: location.latitude, longitude: location.longitude }
    const controller = new AbortController()
    routeRequestRef.current?.abort()
    routeRequestRef.current = controller
    isRecalculatingRef.current = true
    offRouteFixesRef.current = 0
    setStatus('Desvío detectado; recalculando ruta…')

    findRoute(startLocation, destination, controller.signal)
      .then((result) => {
        if (routeRequestRef.current !== controller) return
        const rerouteProgress = getRoutePosition(startLocation, result).progress
        const nextRouteStep = result.steps.find((step) => step.maneuver?.type !== 'depart'
          && step.cumulativeDistance >= rerouteProgress - 20)
        setRoute(result)
        setProgress(rerouteProgress)
        spokenMilestonesRef.current.clear()
        arrivalAnnouncedRef.current = false
        setStatus('Ruta actualizada. Continúa por la nueva ruta.')
        if (voiceEnabledRef.current && (!nextRouteStep || nextRouteStep.cumulativeDistance - rerouteProgress > 700)) {
          announce(t('Desvío detectado. Ruta actualizada; continúa por la nueva ruta.'))
        }
      })
      .catch((error) => {
        if (error.name !== 'AbortError' && routeRequestRef.current === controller) {
          setStatus(error.message)
        }
      })
      .finally(() => {
        if (routeRequestRef.current === controller) {
          routeRequestRef.current = null
          isRecalculatingRef.current = false
        }
      })
  }, [announce, destination, isNavigating, location, route, t])

  const chooseDestination = useCallback((place, startNavigation = false) => {
    routeRequestRef.current?.abort()
    isRecalculatingRef.current = false
    offRouteFixesRef.current = 0
    attemptedDestinationRef.current = null
    voiceStartNavigationRef.current = startNavigation
    setIsNavigating(false)
    setProgress(0)
    setDestination(place)
    setRoute(null)
    setResults([])
    setQuery(place.name)
    setStatus(location ? 'Calculando ruta…' : 'Activa el GPS para calcular la ruta.')
  }, [location])

  const searchPlacesByQuery = useCallback(async (search, startNavigation = false) => {
    const trimmedSearch = search.trim()
    if (!trimmedSearch) return
    setIsSearching(true)
    setStatus('Buscando destinos…')
    setResults([])
    try {
      const params = new URLSearchParams({ q: trimmedSearch, format: 'jsonv2', limit: '5' })
      const response = await fetch(`https://nominatim.openstreetmap.org/search?${params}`)
      if (!response.ok) throw new Error('No se pudo buscar el destino. Inténtalo de nuevo.')
      const places = await response.json()
      const mappedPlaces = places.map((place) => ({
        place_id: place.place_id,
        name: place.name || place.display_name.split(',')[0],
        address: place.display_name,
        latitude: Number(place.lat),
        longitude: Number(place.lon),
      }))
      setResults(mappedPlaces)
      setStatus(mappedPlaces.length ? '' : 'No se encontraron destinos para esa búsqueda.')
      if (startNavigation && voiceEnabledRef.current) {
        if (!mappedPlaces.length) {
          announce(t('No se encontraron destinos para esa búsqueda.'))
          return
        }
        chooseDestination(mappedPlaces[0], true)
        announce(t('Buscando ruta a {destination}.', { destination: mappedPlaces[0].name }))
      }
    } catch (error) {
      setStatus(error.message || 'No se pudo conectar con el buscador de lugares.')
      if (startNavigation && voiceEnabledRef.current) {
        announce(t(error.message || 'No se pudo conectar con el buscador de lugares.'))
      }
    } finally {
      setIsSearching(false)
    }
  }, [announce, chooseDestination, t])

  const searchPlaces = (event) => {
    event.preventDefault()
    searchPlacesByQuery(query)
  }

  useEffect(() => {
    if (!voiceDestinationRequest || handledVoiceRequestRef.current === voiceDestinationRequest.id) return
    handledVoiceRequestRef.current = voiceDestinationRequest.id
    setQuery(voiceDestinationRequest.query)
    searchPlacesByQuery(voiceDestinationRequest.query, true)
  }, [searchPlacesByQuery, voiceDestinationRequest])

  const clearDestination = () => {
    routeRequestRef.current?.abort()
    isRecalculatingRef.current = false
    offRouteFixesRef.current = 0
    attemptedDestinationRef.current = null
    setIsNavigating(false)
    setProgress(0)
    setDestination(null)
    setRoute(null)
    setResults([])
    setQuery('')
    setStatus('')
  }

  const center = location ? [location.latitude, location.longitude] : DEFAULT_CENTER
  const routeCoordinates = route?.coordinates || []
  const nextStepIndex = route?.steps.findIndex((step) => step.maneuver?.type !== 'depart'
    && step.cumulativeDistance >= progress - 20) ?? -1
  const nextStep = nextStepIndex >= 0 ? route.steps[nextStepIndex] : null
  const distanceToNextStep = nextStep ? Math.max(0, nextStep.cumulativeDistance - progress) : 0
  const remainingDistance = route ? Math.max(0, route.distance - progress) : 0
  const remainingDuration = route && route.distance > 0 ? route.duration * remainingDistance / route.distance : 0

  useEffect(() => {
    if (isNavigating && voiceEnabled) return
    const finishCallback = speechFinishRef.current
    speechFinishRef.current = null
    window.speechSynthesis?.cancel()
    speechUtteranceRef.current = null
    onSpeechActivity(false)
    finishCallback?.()
  }, [isNavigating, onSpeechActivity, voiceEnabled])

  useEffect(() => {
    if (!isNavigating || !voiceEnabled || !route) return
    if (remainingDistance <= 25) {
      if (!arrivalAnnouncedRef.current) {
        arrivalAnnouncedRef.current = true
        announce(t('Has llegado a tu destino.'), () => setIsNavigating(false))
        setStatus('Has llegado a tu destino.')
      }
      return
    }
    if (!nextStep) return

    const stepKey = String(nextStepIndex)
    if (distanceToNextStep <= 160 && !spokenMilestonesRef.current.has(`${stepKey}:near`)) {
      spokenMilestonesRef.current.add(`${stepKey}:near`)
      spokenMilestonesRef.current.add(`${stepKey}:early`)
      announce(t('En {distance}, {instruction}.', { distance: formatDistance(distanceToNextStep, locale), instruction: formatManeuver(nextStep, t) }))
    } else if (distanceToNextStep <= 700 && !spokenMilestonesRef.current.has(`${stepKey}:early`)) {
      spokenMilestonesRef.current.add(`${stepKey}:early`)
      announce(t('En {distance}, {instruction}.', { distance: formatDistance(distanceToNextStep, locale), instruction: formatManeuver(nextStep, t) }))
    }
  }, [announce, distanceToNextStep, isNavigating, locale, nextStep, nextStepIndex, remainingDistance, route, t, voiceEnabled])

  return <section className="feature-view navigation-view" aria-labelledby="navigation-heading">
    <div className="feature-heading"><div><p className="eyebrow">{t('MAPA Y RUTAS')}</p><h1 id="navigation-heading">{t('Navegación')}</h1></div></div>

    <form className="navigation-search" onSubmit={searchPlaces}>
      <label className="sr-only" htmlFor="navigation-destination">{t('Buscar destino')}</label>
      <input id="navigation-destination" value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t('Buscar ciudad, dirección o lugar…')} />
      <button type="submit" disabled={isSearching || !query.trim()}>{isSearching ? t('Buscando…') : t('Buscar')}</button>
    </form>
    {status && <p className={`navigation-message ${status.includes('No se pudo') || status.includes('No se encontró') ? 'is-error' : ''}`} role="status">{t(status)}</p>}
    {results.length > 0 && <ul className="navigation-results">{results.map((place) => <li key={place.place_id}>
      <button type="button" onClick={() => chooseDestination(place)}><strong>{place.name}</strong><span>{place.address}</span></button>
    </li>)}</ul>}

    <div className="navigation-map-layout">
      <div className="map-frame navigation-map">
        <MapContainer center={center} zoom={location ? 15 : 5} zoomControl={false} className="leaflet-navigation-map">
          <TileLayer attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" />
          {location && <Marker position={[location.latitude, location.longitude]} icon={vehicleIcon} />}
          {destination && <Marker position={[destination.latitude, destination.longitude]} icon={destinationIcon} />}
          {routeCoordinates.length > 0 && <Polyline positions={routeCoordinates} pathOptions={{ color: '#327b72', weight: 5, opacity: 0.85 }} />}
          <MapViewport location={location} route={route} />
          <MapControls location={location} route={route} t={t} />
        </MapContainer>
        {!location && <div className="navigation-map-overlay"><strong>{t('Activa la ubicación para empezar')}</strong><span className="navigation-loading">{t(locationStatus)}</span><button className="location-request-button" type="button" onClick={() => requestLocation(true)}>{t('Solicitar ubicación')}</button></div>}
      </div>

      <aside className="navigation-info" aria-label={t('INFORMACIÓN DE RUTA')}>
        <div className="navigation-destination"><p className="eyebrow">{t('DESTINO')}</p><strong>{destination?.name || t('Busca un lugar para comenzar')}</strong>{destination && <span className="navigation-loading">{destination.address}</span>}</div>
        {route && <>
          <div className="navigation-route-stats"><strong>{formatDistance(isNavigating ? remainingDistance : route.distance, locale)}</strong><span>{formatDuration(isNavigating ? remainingDuration : route.duration, locale)}</span></div>
          <div className="navigation-next-turn"><p className="eyebrow">{t(isNavigating ? 'SIGUIENTE INDICACIÓN' : 'INICIO DE RUTA')}</p><strong>{formatManeuver(nextStep, t)}</strong><span className="navigation-loading">{nextStep ? t('En {distance}', { distance: formatDistance(distanceToNextStep, locale) }) : ''}</span></div>
          <div className="navigation-guidance-controls">
            <button type="button" className="navigation-start" onClick={() => {
              if (!isNavigating) {
                setProgress(getRoutePosition(location, route).progress)
                spokenMilestonesRef.current.clear()
                arrivalAnnouncedRef.current = false
                if (voiceEnabled && (!nextStep || distanceToNextStep > 700)) {
                  announce(t('Navegación iniciada. Sigue las indicaciones de la ruta.'))
                }
              } else {
                routeRequestRef.current?.abort()
                isRecalculatingRef.current = false
                offRouteFixesRef.current = 0
              }
              setIsNavigating((active) => !active)
              setStatus(isNavigating ? 'Navegación finalizada.' : 'Navegación iniciada. Sigue las indicaciones de la ruta.')
            }}>{t(isNavigating ? 'Finalizar navegación' : 'Iniciar navegación')}</button>
            <button
              type="button"
              className={`navigation-voice-toggle ${voiceEnabled ? 'is-enabled' : ''}`}
              onClick={() => {
                const enabled = !voiceEnabled
                voiceEnabledRef.current = enabled
                onVoiceEnabledChange(enabled)
              }}
              disabled={!('speechSynthesis' in window) || typeof SpeechSynthesisUtterance === 'undefined'}
              aria-pressed={voiceEnabled}
              title={!('speechSynthesis' in window) ? t('Este navegador no admite voz') : undefined}
              aria-label={t(voiceEnabled ? 'Desactivar avisos por voz' : 'Activar avisos por voz')}
            >{t(voiceEnabled ? 'Voz activada' : 'Voz desactivada')}</button>
          </div>
        </>}
        <div className="navigation-speed">{t('Velocidad actual')} <strong>{Number.isFinite(speed) ? `${Math.round(speed)} km/h` : '—'}</strong></div>
        <div className="navigation-gps-status"><span className={`status-dot ${location ? 'active' : ''}`} />{t(locationStatus)}</div>
        {destination && <button className="navigation-cancel" type="button" onClick={clearDestination}>{t('Cancelar destino')}</button>}
      </aside>
    </div>
  </section>
}

export default NavigationView
