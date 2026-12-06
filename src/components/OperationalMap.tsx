import { RISK_THRESHOLDS, riskBandForScore } from '../lib/riskBands'
import { useState, useEffect, useRef, useMemo, type MutableRefObject } from 'react'
import { GeoJSON, MapContainer, Pane, TileLayer, useMap, useMapEvents } from 'react-leaflet'
import L from 'leaflet'
import type { Layer } from 'leaflet'
import {
  buildTerritoryId,
  factionColor,
  normalizeLookupName,
  riskLevelColor,
  type GeoFeature,
  type GeoFeatureCollection,
  type RegionKey,
  type RiskItem,
  type TerritoryDetail,
} from '../lib/snapshot'
import { MapSearchBox } from './MapSearchBox'
import { MomentumCloudLayer } from './MomentumCloudLayer'

type OperationalMapProps = {
  region: RegionKey
  polygons: GeoFeatureCollection
  top30: GeoFeatureCollection
  top30EliteP10: GeoFeatureCollection
  micronodes: GeoFeatureCollection
  cvliPoints: GeoFeatureCollection
  riskItems: RiskItem[]
  territoryDetails: Record<string, TerritoryDetail>
  selectedId: string | null
  focusTrigger: number
  showMicronodes: boolean
  showTop30: boolean
  showEliteP10: boolean
  showCvliPoints: boolean
  showMomentumCloud: boolean
  momentumSpeed: number
  onMomentumSpeedChange: (speed: number) => void
  onSelectTerritory: (territoryId: string | null) => void
  onFocusTerritory?: (territoryId: string) => void
}

type SelectableLayer = Layer & {
  feature?: GeoFeature
  getBounds?: () => L.LatLngBounds
  openPopup?: () => void
  setStyle?: (style: L.PathOptions) => void
  bringToFront?: () => void
}

const REGION_VIEW: Record<RegionKey, { center: [number, number]; zoom: number }> = {
  fortaleza: { center: [-3.75, -38.53], zoom: 12 },
  rmf: { center: [-3.85, -38.6], zoom: 11 },
  interior: { center: [-5.1, -39.6], zoom: 7 },
}

function getPeakHoursFromSources(
  detail?: TerritoryDetail | null,
  riskItem?: RiskItem | null,
  props?: Record<string, unknown> | null,
): string {
  const fromDetail = String(detail?.peak_hours ?? '').trim()
  if (fromDetail) {
    return fromDetail
  }
  const fromRisk = String(riskItem?.peak_hours ?? '').trim()
  if (fromRisk) {
    return fromRisk
  }
  const fromProps = String(props?.peak_hours ?? '').trim()
  if (fromProps) {
    return fromProps
  }
  const metrics = props?.metrics as Record<string, unknown> | undefined
  return String(metrics?.peak_hours ?? '').trim()
}

function toFeatureCollection(payload: GeoFeatureCollection): GeoFeatureCollection {
  if (payload?.type === 'FeatureCollection' && Array.isArray(payload.features)) {
    return payload
  }

  return {
    type: 'FeatureCollection',
    features: Array.isArray(payload?.features) ? payload.features : [],
  }
}

function extractFeatureName(feature: GeoFeature | undefined): string {
  return String(
    feature?.properties?.name ??
      feature?.properties?.Name ??
      feature?.properties?.bairro ??
      feature?.properties?.municipio ??
      '',
  )
}

function normalizePolygonName(value: string): string {
  return normalizeLookupName(value.replace(/\s*-\s*AIS.*$/i, ''))
}

function getFeatureRegion(feature: GeoFeature | undefined): string {
  return normalizeLookupName(
    String(
      feature?.properties?.region ??
        feature?.properties?.region_type ??
        feature?.properties?.regiao ??
        '',
    ),
  )
}

function FitToRegion({
  polygons,
  region,
  selectedId,
}: {
  polygons: GeoFeatureCollection
  region: RegionKey
  selectedId: string | null
}) {
  const map = useMap()

  useEffect(() => {
    if (selectedId) {
      return
    }
    if (polygons && polygons.features.length > 0) {
      const geoJsonLayer = L.geoJSON(polygons as never)
      const bounds = geoJsonLayer.getBounds()
      if (bounds.isValid()) {
        map.fitBounds(bounds, { animate: true, padding: [10, 10] })
        return
      }
    }
    const view = REGION_VIEW[region]
    map.setView(view.center, view.zoom, { animate: true })
  }, [map, region, polygons, selectedId])

  return null
}

function FocusSelectedTerritory({
  selectedId,
  region,
  focusTrigger,
  riskById,
  layerRegistryRef,
}: {
  selectedId: string | null
  region: RegionKey
  focusTrigger: number
  riskById: Map<string, RiskItem>
  layerRegistryRef: MutableRefObject<Map<string, Layer>>
}) {
  const map = useMap()
  const lastFocusTriggerRef = useRef(focusTrigger)

  useEffect(() => {
    layerRegistryRef.current.forEach((layer) => {
      const featureLayer = layer as SelectableLayer
      if (typeof featureLayer.setStyle === 'function') {
        featureLayer.setStyle(topLayerStyle(featureLayer.feature, riskById, selectedId))
      }
    })

    const selectedLayer = (selectedId ? layerRegistryRef.current.get(selectedId) : null) as SelectableLayer | null
    if (!selectedLayer) {
      return
    }

    if (typeof selectedLayer.bringToFront === 'function') {
      selectedLayer.bringToFront()
    }

    const shouldFocus = focusTrigger !== lastFocusTriggerRef.current
    lastFocusTriggerRef.current = focusTrigger
    if (!shouldFocus) {
      return
    }

    if (typeof selectedLayer.getBounds === 'function') {
      const bounds = selectedLayer.getBounds()
      if (bounds.isValid()) {
        map.fitBounds(bounds.pad(0.35), { 
          animate: true, 
          maxZoom: Math.max(REGION_VIEW[region].zoom + 1, 12),
          paddingTopLeft: [0, 80],
          paddingBottomRight: [0, 100]
        })
      }
    }
    if (typeof selectedLayer.openPopup === 'function') {
      selectedLayer.openPopup()
    }
  }, [layerRegistryRef, map, region, riskById, selectedId, focusTrigger])

  return null
}

function MapEventsHandler({ onMapClick }: { onMapClick: () => void }) {
  const map = useMap()

  useMapEvents({
    click: (e) => {
      const target = e.originalEvent.target as HTMLElement | null
      if (target?.closest('.leaflet-interactive,.leaflet-popup,.leaflet-control,.map-search-container,.cvli-pinpoint')) {
        return
      }
      map.closePopup()
      onMapClick()
    },
  })
  return null
}

function ResetViewButton({
  map,
  region,
  polygons,
  onReset,
}: {
  map: L.Map | null
  region: RegionKey
  polygons: GeoFeatureCollection
  onReset: () => void
}) {
  const handleReset = () => {
    if (!map) {
      return
    }

    map.closePopup()
    onReset()

    if (polygons.features.length > 0) {
      const bounds = L.geoJSON(polygons as never).getBounds()
      if (bounds.isValid()) {
        map.fitBounds(bounds, { animate: true, padding: [10, 10] })
        return
      }
    }

    const view = REGION_VIEW[region]
    map.setView(view.center, view.zoom, { animate: true })
  }

  return (
    <button
      type="button"
      className="map-reset-view-button"
      onClick={handleReset}
      title="Voltar para a visao inicial"
      aria-label="Voltar para a visao inicial"
    >
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path
          d="M3 12a9 9 0 1 0 3-6.708"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
        />
        <path
          d="M3 4v4h4"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </button>
  )
}

function topLayerStyle(feature: GeoFeature | undefined, riskById: Map<string, RiskItem>, selectedId: string | null) {
  const name = normalizePolygonName(extractFeatureName(feature))
  const region = String(feature?.properties?.region ?? feature?.properties?.region_type ?? 'fortaleza') as RegionKey
  const territoryId = buildTerritoryId(region, name)
  const riskItem = riskById.get(territoryId)
  const score = riskItem?.score ?? Number(feature?.properties?.risk_score ?? feature?.properties?.risk_score_cvli ?? 0)
  const isSelected = territoryId === selectedId
  const isHigh = score >= RISK_THRESHOLDS.high
  const band = riskBandForScore(score)
  const fillOpacity = band === 'crítico' ? 0.6 : band === 'alto' ? 0.45 : band === 'moderado' ? 0.28 : 0.12

  return {
    color: isSelected ? '#ffffff' : isHigh ? '#ffffff' : '#999999',
    weight: isSelected ? 4 : isHigh ? 2 : 1,
    fillColor: riskLevelColor(score),
    fillOpacity: isSelected ? 0.6 : fillOpacity,
    opacity: 1,
    dashArray: '3',
  }
}

export function OperationalMap({
  region,
  polygons,
  top30: _top30,
  top30EliteP10,
  micronodes,
  cvliPoints,
  riskItems,
  territoryDetails,
  selectedId,
  focusTrigger,
  showMicronodes,
  showTop30,
  showEliteP10,
  showCvliPoints,
  showMomentumCloud,
  momentumSpeed,
  onMomentumSpeedChange,
  onSelectTerritory,
  onFocusTerritory,
}: OperationalMapProps) {
  const [map, setMap] = useState<L.Map | null>(null)
  const riskById = useMemo(() => new Map(riskItems.map((item) => [item.id, item])), [riskItems])
  const layerRegistryRef = useRef<Map<string, Layer>>(new Map())
  const activeCvliTooltipRef = useRef<{ layer: Layer; timeoutId: any } | null>(null)

  useEffect(() => {
    const handleDocumentClick = (e: MouseEvent) => {
      if (activeCvliTooltipRef.current) {
        const target = e.target as HTMLElement
        if (target && target.closest('.cvli-pinpoint')) {
          return
        }
        clearTimeout(activeCvliTooltipRef.current.timeoutId)
        try {
          activeCvliTooltipRef.current.layer.closeTooltip()
        } catch (err) {}
        activeCvliTooltipRef.current = null
      }
    }

    document.addEventListener('click', handleDocumentClick, true)
    return () => {
      document.removeEventListener('click', handleDocumentClick, true)
    }
  }, [])
  const polygonCollection = useMemo(() => toFeatureCollection(polygons), [polygons])
  const regionPolygons: GeoFeatureCollection = useMemo(() => {
    return {
      type: 'FeatureCollection',
      features: polygonCollection.features.filter(
        (feature) =>
          normalizeLookupName(String(feature.properties?.region ?? feature.properties?.region_type ?? '')) ===
          normalizeLookupName(region),
      ),
    }
  }, [polygonCollection, region])

  const filteredCvliPoints: GeoFeatureCollection = useMemo(() => {
    const selectedRegion = normalizeLookupName(region)
    const collection = toFeatureCollection(cvliPoints)

    const filtered = collection.features.filter((feature) => {
      return getFeatureRegion(feature) === selectedRegion
    })

    console.log(
      `[CVLI FILTER] region=${region} | entrada=${collection.features.length} | exibidos=${filtered.length}`,
    )

    return {
      type: 'FeatureCollection',
      features: filtered,
    }
  }, [cvliPoints, region])

  // Debug: log region polygon count
  if (regionPolygons.features.length === 0) {
    console.warn(`[REGION LOAD] WARNING: No polygons found for region="${region}"! Total polygons in dataset: ${polygonCollection.features.length}`)
  } else {
    console.log(`[REGION LOAD] Loaded ${regionPolygons.features.length} polygons for region="${region}"`)
  }

  // Derive polygonal Elite P10 geometries by matching with base polygons
  const elitePolygons: GeoFeatureCollection = useMemo(() => {
    const eliteCollection = toFeatureCollection(top30EliteP10)
    const elitePropsMap = new Map<string, any>()
    eliteCollection.features.forEach(f => {
      const name = normalizePolygonName(String(f.properties?.bairro ?? f.properties?.name ?? ''))
      if (name) elitePropsMap.set(name, f.properties)
    })

    return {
      type: 'FeatureCollection',
      features: regionPolygons.features.filter(f => {
        const name = normalizePolygonName(extractFeatureName(f))
        return elitePropsMap.has(name)
      }).map(f => {
        const name = normalizePolygonName(extractFeatureName(f))
        return {
          ...f,
          properties: {
            ...f.properties,
            ...elitePropsMap.get(name)
          }
        }
      })
    }
  }, [regionPolygons, top30EliteP10])

  function bindTopPopup(feature: GeoFeature | undefined, layer: Layer) {
    if (!feature) {
      return
    }
    const name = extractFeatureName(feature)
    const territoryId = buildTerritoryId(region, normalizePolygonName(name))
    const riskItem = riskById.get(territoryId)
    const detail = territoryDetails[territoryId]
    const peakHours = getPeakHoursFromSources(detail, riskItem, feature.properties)

    layer.on({
      click: (e: any) => {
        if (e && e.originalEvent) {
          L.DomEvent.stopPropagation(e.originalEvent)
        }
        onSelectTerritory(territoryId)
      },
    })

    layerRegistryRef.current.set(territoryId, layer)

    layer.bindPopup(`
      <div style="min-width:240px;font-family:'Inter',system-ui,sans-serif;">
        <div style="font-size:10px;letter-spacing:.10em;text-transform:uppercase;color:#f97316;font-weight:800;">
          Top 30 · ${region.toUpperCase()}
        </div>
        <div style="font-size:17px;font-weight:700;color:var(--text-heading);margin-top:6px;">${name}</div>
        <div style="margin-top:10px;font-size:12px;color:#94a3b8;display:grid;gap:4px;">
          <div><span style="color:#64748b;">Risco</span> <strong style="color:#f97316;">${riskItem?.score?.toFixed(1) ?? '0.0'}%</strong></div>
          <div><span style="color:#64748b;">Facção</span> <strong style="color:#e2e8f0;">${detail?.faction ?? feature.properties?.faction ?? 'N/A'}</strong></div>
          <div><span style="color:#64748b;">Momentum 14d</span> <strong style="color:#e2e8f0;">${detail?.momentum_14d ?? riskItem?.momentum_14d ?? 0}</strong></div>
          <div><span style="color:#64748b;">CVLI recente</span> <strong style="color:#e2e8f0;">${detail?.recent_cvli ?? riskItem?.recent_cvli ?? 0}</strong></div>
          <div><span style="color:#64748b;">Exógenos</span> <strong style="color:#e2e8f0;">${detail?.recent_exogenous ?? riskItem?.recent_exogenous ?? 0}</strong></div>
          ${peakHours ? `<div><span style="color:#64748b;">Horário crítico</span> <strong style="color:#fdba74;">⏱ ${peakHours}</strong></div>` : ''}
        </div>
        ${detail?.summary || riskItem?.summary ? `<div style="margin-top:10px;font-size:11px;color:#64748b;line-height:1.5;border-top:1px solid rgba(255,255,255,0.08);padding-top:8px;">${detail?.summary ?? riskItem?.summary}</div>` : ''}
      </div>
    `)

    layer.bindTooltip(`
      <div style="font-family:'Inter',system-ui,sans-serif;text-align:center;">
        <div style="font-weight:700;color:#f8fafc;font-size:13px;">${name}</div>
        <div style="font-weight:600;color:#f97316;font-size:12px;margin-top:2px;">Risco: ${riskItem?.score?.toFixed(1) ?? '0.0'}%</div>
        ${peakHours ? `<div style="color:#fdba74;font-size:11px;margin-top:2px;">⏱ ${peakHours}</div>` : ''}
      </div>
    `, { sticky: true, direction: 'auto', className: 'territory-tooltip' })
  }

  function bindMicronodePopup(feature: GeoFeature | undefined, layer: Layer) {
    if (!feature) {
      return
    }
    const props = feature.properties || {}
    const area = String(props.area_oficial ?? props.micronodo ?? 'Micronodo')
    const peakHours = getPeakHoursFromSources(null, null, props)

    layer.on({
      click: (e: any) => {
        if (e && e.originalEvent) {
          L.DomEvent.stopPropagation(e.originalEvent)
        }
      },
    })

    layer.bindPopup(`
      <div style="min-width:220px;font-family:'Inter',system-ui,sans-serif;">
        <div style="font-size:10px;letter-spacing:.10em;text-transform:uppercase;color:#94a3b8;font-weight:800;">ORCRIM</div>
        <div style="font-size:16px;font-weight:700;color:var(--text-heading);margin-top:6px;">${area}</div>
        <div style="margin-top:10px;font-size:12px;color:#94a3b8;display:grid;gap:4px;">
          <div><span style="color:#64748b;">Micronodo</span> <strong style="color:#e2e8f0;">${String(props.micronodo ?? 'N/A')}</strong></div>
          <div><span style="color:#64748b;">Facção</span> <strong style="color:#e2e8f0;">${String(props.faction ?? 'N/A')}</strong></div>
          ${peakHours ? `<div><span style="color:#64748b;">Horário crítico</span> <strong style="color:#fdba74;">⏱ ${peakHours}</strong></div>` : ''}
        </div>
      </div>
    `)

    layer.bindTooltip(`
      <div style="font-family:'Inter',system-ui,sans-serif;text-align:center;">
        <div style="font-weight:700;color:#94a3b8;font-size:12px;">ORCRIM</div>
        <div style="font-weight:600;color:#f97316;font-size:13px;margin-top:2px;">${area}</div>
        <div style="color:#64748b;font-size:11px;margin-top:2px;">Facção: ${String(props.faction ?? 'N/A')}</div>
        ${peakHours ? `<div style="color:#fdba74;font-size:11px;margin-top:2px;">⏱ ${peakHours}</div>` : ''}
      </div>
    `, { sticky: true, direction: 'auto', className: 'micronode-tooltip' })
  }

  function bindElitePopup(feature: GeoFeature | undefined, layer: Layer) {
    if (!feature) {
      return
    }
    const props = feature.properties || {}
    const peakHours = getPeakHoursFromSources(null, null, props)

    layer.on({
      click: (e: any) => {
        if (e && e.originalEvent) {
          L.DomEvent.stopPropagation(e.originalEvent)
        }
      },
    })

    layer.bindPopup(`
      <div style="min-width:240px;font-family:'Inter',system-ui,sans-serif;">
        <div style="font-size:10px;letter-spacing:.10em;text-transform:uppercase;color:#f87171;font-weight:800;">⚠ ELITE P10 · ALTA PRIORIDADE</div>
        <div style="font-size:17px;font-weight:700;color:var(--text-heading);margin-top:6px;">${props.bairro ?? 'Território Elite'}</div>
        <div style="margin-top:10px;font-size:12px;color:#94a3b8;display:grid;gap:4px;">
          <div><span style="color:#64748b;">Rank</span> <strong style="color:#e2e8f0;">#${props.rank ?? 'N/A'}</strong></div>
          <div><span style="color:#64748b;">Risco</span> <strong style="color:#f87171;">${props.indice_risco ?? 'N/A'}%</strong></div>
          <div><span style="color:#64748b;">Natureza</span> <strong style="color:#e2e8f0;">${props.natureza ?? 'N/A'}</strong></div>
          <div><span style="color:#64748b;">Raio</span> <strong style="color:#e2e8f0;">${props.raio ?? 'N/A'}</strong></div>
          ${peakHours ? `<div><span style="color:#64748b;">Horário crítico</span> <strong style="color:#fdba74;">⏱ ${peakHours}</strong></div>` : ''}
        </div>
        <div style="margin-top:10px;padding:8px;background:rgba(239,68,68,0.12);border-radius:6px;font-size:11px;color:#f87171;border:1px solid rgba(239,68,68,0.25);">
          <strong>Alerta:</strong> Micronodo pertence à elite P10 de maior criticidade tática.
        </div>
      </div>
    `)

    layer.bindTooltip(`
      <div style="font-family:'Inter',system-ui,sans-serif;text-align:center;">
        <div style="font-weight:700;color:#f87171;font-size:12px;">Elite P10</div>
        <div style="font-weight:600;color:#f87171;font-size:13px;margin-top:2px;">${props.bairro ?? 'Território'}</div>
        <div style="color:#f87171;font-size:11px;margin-top:2px;">Risco: ${props.indice_risco ?? 'N/A'}%</div>
        ${peakHours ? `<div style="color:#fdba74;font-size:11px;margin-top:2px;">⏱ ${peakHours}</div>` : ''}
      </div>
    `, { sticky: true, direction: 'auto', className: 'elite-tooltip' })
  }

  function bindCvliPopup(feature: GeoFeature | undefined, layer: Layer) {
    if (!feature) {
      return
    }
    const props = feature.properties || {}
    const local = String(props.local ?? props.rua ?? '').trim()
    const bairro = String(props.bairro ?? 'Nao informado')
    const cidade = String(props.cidade ?? 'Nao informada')
    const vitimas = String(props.vitimas ?? 1)
    //Adicionar contrast nos tooltips, escurecendo as fontes em 20% para melhor leitura sobre o fundo claro
    const details = `
      <div style="min-width:220px;font-family:'Inter',system-ui,sans-serif;">
        <div style="font-size:10px;letter-spacing:.10em;text-transform:uppercase;color:#dc2626;font-weight:800;">CVLI 90 DIAS</div>
        <div style="font-size:15px;font-weight:800;color:#dc2626;margin-top:6px;">${bairro} - ${cidade}</div>
        <div style="margin-top:9px;font-size:12px;color:#cbd5e1;display:grid;gap:4px;">
          <div><span style="color:#94a3b8;">Data</span> <strong>${String(props.data ?? '')} ${String(props.hora ?? '')}</strong></div>
          ${local ? `<div><span style="color:#94a3b8;">Rua/Local</span> <strong>${local}</strong></div>` : ''}
          <div><span style="color:#94a3b8;">Vitimas</span> <strong>${vitimas}</strong></div>
          ${props.arma ? `<div><span style="color:#94a3b8;">Meio</span> <strong>${String(props.arma)}</strong></div>` : ''}
          <div><span style="color:#94a3b8;">Evento</span> <strong>${String(props.tipo_evento ?? 'CVLI')}</strong></div>
        </div>
      </div>
    `
    layer.bindTooltip(details, { direction: 'top', className: 'cvli-tooltip' })
    layer.off('mouseover')
    layer.off('mouseout')
    layer.on('click', (e) => {
      if (activeCvliTooltipRef.current) {
        clearTimeout(activeCvliTooltipRef.current.timeoutId)
        try {
          activeCvliTooltipRef.current.layer.closeTooltip()
        } catch (err) {}
      }

      layer.openTooltip()

      const timeoutId = setTimeout(() => {
        try {
          layer.closeTooltip()
        } catch (err) {}
        if (activeCvliTooltipRef.current?.layer === layer) {
          activeCvliTooltipRef.current = null
        }
      }, 10000)

      activeCvliTooltipRef.current = { layer, timeoutId }

      if (e && (e as any).originalEvent) {
        L.DomEvent.stopPropagation((e as any).originalEvent)
      }
    })
  }

  function cvliPinIcon() {
    const html = '<div style="position:relative;width:18px;height:24px;">'
        + '<div style="position:absolute;left:3px;top:0;width:12px;height:12px;background:#dc2626;border:2px solid #fff;border-radius:50% 50% 50% 0;transform:rotate(-45deg);box-shadow:0 1px 4px rgba(0,0,0,0.45);"></div>'
        + '<div style="position:absolute;left:7px;top:4px;width:4px;height:4px;background:#fff;border-radius:50%;"></div>'
        + '</div>'
    return L.divIcon({
      html: html,
      className: 'cvli-pinpoint',
      iconSize: [18, 24],
      iconAnchor: [9, 22],
      popupAnchor: [0, -22]
    })
  }
  useEffect(() => {
    layerRegistryRef.current = new Map()
  }, [region])

  return (
    <div style={{ position: 'relative', width: '100%', height: '100%' }}>
      <MapSearchBox
        map={map}
        polygons={regionPolygons}
        onSelectTerritory={onSelectTerritory}
        onFocusTerritory={onFocusTerritory}
      />
      <ResetViewButton
        map={map}
        region={region}
        polygons={regionPolygons}
        onReset={() => onSelectTerritory(null)}
      />
      {showMomentumCloud && (
        <div className="momentum-cloud-legend" role="note">
          <div className="momentum-cloud-legend-title"><span className="momentum-live-dot" />Nuvem Momentum · Snapshot</div>
          <div className="momentum-cloud-legend-scale"><span /> <span /> <span /></div>
          <div className="momentum-cloud-legend-labels"><span>Menor concentração</span><span>Maior concentração</span></div>
          <p>Direção = deslocamento do centróide CVLI (30d contra 30d anteriores). Sem 3+ pontos por janela, a nuvem não migra.</p>
          <label
            className="momentum-speed-control"
            htmlFor="momentum-speed"
            onPointerDown={(event) => event.stopPropagation()}
            onClick={(event) => event.stopPropagation()}
          >
            <span>Velocidade</span>
            <input
              id="momentum-speed"
              type="range"
              min="0.5"
              max="2.5"
              step="0.25"
              value={momentumSpeed}
              onChange={(event) => onMomentumSpeedChange(Number(event.target.value))}
              aria-label="Velocidade da nuvem momentum"
            />
            <output>{momentumSpeed.toFixed(2)}×</output>
          </label>
        </div>
      )}
      <MapContainer ref={setMap} center={REGION_VIEW[region].center} zoom={REGION_VIEW[region].zoom} className="map-shell" zoomControl={false}>
        <TileLayer
          attribution='&copy; OpenStreetMap contributors &copy; CARTO'
          url="https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png?key=cb1_27gr_1_6a076fcc009e0db2eb9af909"
        />
      <FitToRegion polygons={regionPolygons} region={region} selectedId={selectedId} />
      <FocusSelectedTerritory
        selectedId={selectedId}
        region={region}
        focusTrigger={focusTrigger}
        riskById={riskById}
        layerRegistryRef={layerRegistryRef}
      />
      <MapEventsHandler onMapClick={() => onSelectTerritory(null)} />
      {showMomentumCloud && (
        <Pane name="momentum-cloud" style={{ zIndex: 455, pointerEvents: 'none' }}>
          <MomentumCloudLayer region={region} polygons={polygons} riskItems={riskItems} cvliPoints={cvliPoints} speed={momentumSpeed} />
        </Pane>
      )}

      {showTop30 && (
        <Pane name="top30-tatico" style={{ zIndex: 425 }}>
          <GeoJSON
            key={`top30-tatico-${region}`}
            data={toFeatureCollection(_top30) as never}
            style={() => ({
              color: '#f97316',
              weight: 2.5,
              fillColor: '#fb923c',
              fillOpacity: 0.25,
            })}
            onEachFeature={(feature, layer) => {
              const props = feature.properties || {}
              const name = props.name ?? props.Name ?? props.bairro ?? 'Território Top 30'
              const peakHours = getPeakHoursFromSources(null, null, props)

              layer.on({
                click: (e: any) => {
                  if (e && e.originalEvent) {
                    L.DomEvent.stopPropagation(e.originalEvent)
                  }
                },
              })

              layer.bindPopup(`
                <div style="min-width:220px;font-family:'Inter',system-ui,sans-serif;">
                  <div style="font-size:10px;letter-spacing:.10em;text-transform:uppercase;color:#f97316;font-weight:800;">Top 30 Tático</div>
                  <div style="font-size:16px;font-weight:700;color:var(--text-heading);margin-top:6px;">${name}</div>
                  <div style="margin-top:10px;font-size:12px;color:#94a3b8;display:grid;gap:4px;">
                    <div><span style="color:#64748b;">Rank</span> <strong style="color:#e2e8f0;">#${props.rank ?? 'N/A'}</strong></div>
                    <div><span style="color:#64748b;">Risco</span> <strong style="color:#f97316;">${props.risk_score ?? props.indice_risco ?? 'N/A'}%</strong></div>
                    ${peakHours ? `<div><span style="color:#64748b;">Horário crítico</span> <strong style="color:#fdba74;">⏱ ${peakHours}</strong></div>` : ''}
                  </div>
                </div>
              `)
              layer.bindTooltip(`
                <div style="font-family:'Inter',system-ui,sans-serif;text-align:center;">
                  <div style="font-weight:700;color:#f97316;font-size:12px;">Top 30</div>
                  <div style="font-weight:600;color:#f97316;font-size:13px;margin-top:2px;">${name}</div>
                  <div style="color:#f97316;font-size:11px;margin-top:2px;">Risco: ${props.risk_score ?? props.indice_risco ?? 'N/A'}%</div>
                  ${peakHours ? `<div style="color:#fdba74;font-size:11px;margin-top:2px;">⏱ ${peakHours}</div>` : ''}
                </div>
              `, { sticky: true, direction: 'auto', className: 'top30-tooltip' })
            }}
          />
        </Pane>
      )}

      {/* Base Layer - Always show but could be toggled if needed */}
      <Pane name="visao-geral" style={{ zIndex: 410 }}>
        <GeoJSON
          key={`risk-polygons-${region}`}
          data={regionPolygons as never}
          style={(feature) => topLayerStyle(feature as unknown as GeoFeature, riskById, selectedId)}
          onEachFeature={(feature, layer) => bindTopPopup(feature as unknown as GeoFeature, layer)}
        />
      </Pane>

      {showEliteP10 && (
        <Pane name="elite-p10" style={{ zIndex: 440 }}>
          <GeoJSON
            key={`elite-p10-${region}`}
            data={elitePolygons as never}
            style={() => ({
              color: '#8b0000',
              weight: 3,
              fillColor: '#ff0000',
              fillOpacity: 0.35,
              dashArray: '5, 5',
            })}
            onEachFeature={(feature, layer) => bindElitePopup(feature as unknown as GeoFeature, layer)}
          />
        </Pane>
      )}

      {showMicronodes ? (
        <Pane name="micronodes" style={{ zIndex: 430 }}>
          <GeoJSON
            key={`micronodes-${region}`}
            data={micronodes as never}
            filter={(feature) => normalizeLookupName(String(feature?.properties?.region ?? '')) === normalizeLookupName(region)}
            style={(feature) => {
              const geoFeature = feature as unknown as GeoFeature
              const factionStr = String(geoFeature?.properties?.faction ?? 'N/A')
              const color = factionColor(factionStr)
              return {
                color: color,
                weight: 2,
                fillColor: color,
                fillOpacity: 0.4,
              }
            }}
            pointToLayer={(feature, latlng) => {
              const fColor = factionColor(String(feature.properties?.faction ?? 'N/A'))
              const svgPolygon = `<svg width="14" height="14" viewBox="0 0 14 14" xmlns="http://www.w3.org/2000/svg"><polygon points="7,0 14,7 7,14 0,7" fill="${fColor}" stroke="#e2e8f0" stroke-width="1.5"/></svg>`
              return L.marker(latlng, {
                icon: L.divIcon({
                  html: svgPolygon,
                  className: 'micronode-polygon-icon',
                  iconSize: [14, 14],
                  iconAnchor: [7, 7]
                })
              })
            }}
            onEachFeature={(feature, layer) => bindMicronodePopup(feature as unknown as GeoFeature, layer)}
          />
        </Pane>
      ) : null}

      {showCvliPoints ? (
        <Pane name="cvli-points" style={{ zIndex: 460 }}>
          <GeoJSON
            key={`cvli-points-${region}-${filteredCvliPoints.features.length}`}
            data={filteredCvliPoints as never}
            pointToLayer={(_feature, latlng) =>
              L.marker(latlng, {
                icon: cvliPinIcon(),
                riseOnHover: true,
              })
            }
            onEachFeature={(feature, layer) => bindCvliPopup(feature as unknown as GeoFeature, layer)}
          />
        </Pane>
      ) : null}
      </MapContainer>
    </div>
  )
}
