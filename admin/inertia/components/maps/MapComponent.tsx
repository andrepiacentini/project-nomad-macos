import Map, { FullscreenControl, NavigationControl, MapProvider } from 'react-map-gl/maplibre'
import maplibregl from 'maplibre-gl'
import 'maplibre-gl/dist/maplibre-gl.css'
import { Protocol } from 'pmtiles'
import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'

export default function MapComponent() {
  const { t } = useTranslation('maps')

  // Add the PMTiles protocol to maplibre-gl
  useEffect(() => {
    let protocol = new Protocol()
    maplibregl.addProtocol('pmtiles', protocol.tile)
    return () => {
      maplibregl.removeProtocol('pmtiles')
    }
  }, [])

  return (
    <MapProvider>
      <Map
        reuseMaps
        style={{
          width: '100%',
          height: '100vh',
        }}
        mapStyle={`http://${window.location.hostname}:${window.location.port}/api/maps/styles`}
        mapLib={maplibregl}
        // Labels for the built-in map controls (read when the map is created)
        locale={{
          'Map.Title': t('controls.map'),
          'NavigationControl.ZoomIn': t('controls.zoomIn'),
          'NavigationControl.ZoomOut': t('controls.zoomOut'),
          'NavigationControl.ResetBearing': t('controls.resetBearing'),
          'FullscreenControl.Enter': t('controls.enterFullscreen'),
          'FullscreenControl.Exit': t('controls.exitFullscreen'),
          'AttributionControl.ToggleAttribution': t('controls.toggleAttribution'),
        }}
        initialViewState={{
          longitude: -101,
          latitude: 40,
          zoom: 3.5,
        }}
      >
        <NavigationControl style={{ marginTop: '110px', marginRight: '36px' }} />
        <FullscreenControl style={{ marginTop: '30px', marginRight: '36px' }} />
      </Map>
    </MapProvider>
  )
}
