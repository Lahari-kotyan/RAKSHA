import {
  APILoadingStatus,
  APIProvider,
  AdvancedMarker,
  CollisionBehavior,
  InfoWindow,
  Map as GoogleMap,
  Pin,
  useAdvancedMarkerRef,
  useApiLoadingStatus,
  useMap,
} from '@vis.gl/react-google-maps';
import { MapPin, ShieldCheck } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../api';
import type { IncidentRecord, PriorityLevel } from '../types';
import { PriorityBadge } from './SeverityTag';

interface VerifiedMapViewProps {
  onOpenIncident: (id: string) => void;
}

const DEFAULT_CENTER = { lat: 23.8, lng: 86.5 };
const DEFAULT_ZOOM = 5;
const Z_INDEX_SELECTED = 1000;
const Z_INDEX_HOVER = 999;

function priorityColor(priority: PriorityLevel): string {
  switch (priority) {
    case 'Critical':
      return '#B91C1C';
    case 'High':
      return '#B45309';
    case 'Medium':
      return '#1D4ED8';
    case 'Low':
      return '#475569';
  }
}

interface PlottedIncident extends IncidentRecord {
  latitude: number;
  longitude: number;
  baseZIndex: number;
}

interface IncidentMarkerProps {
  incident: PlottedIncident;
  zIndex: number;
  isSelected: boolean;
  onSelect: (incident: PlottedIncident, marker: google.maps.marker.AdvancedMarkerElement | null) => void;
  onHoverChange: (id: string | null) => void;
  onRegisterMarker: (id: string, marker: google.maps.marker.AdvancedMarkerElement | null) => void;
}

function IncidentMarker({
  incident,
  zIndex,
  isSelected,
  onSelect,
  onHoverChange,
  onRegisterMarker,
}: IncidentMarkerProps) {
  const [markerRef, marker] = useAdvancedMarkerRef();

  useEffect(() => {
    onRegisterMarker(incident.id, marker);
    return () => {
      onRegisterMarker(incident.id, null);
    };
  }, [incident.id, marker, onRegisterMarker]);

  const color = priorityColor(incident.priority);

  return (
    <AdvancedMarker
      ref={markerRef}
      position={{ lat: incident.latitude, lng: incident.longitude }}
      zIndex={zIndex}
      collisionBehavior={CollisionBehavior.OPTIONAL_AND_HIDES_LOWER_PRIORITY}
      title={`${incident.id} · ${incident.priority} · ${incident.location_text ?? 'Verified Coordinates'}`}
      onClick={() => onSelect(incident, marker)}
      onMouseEnter={() => onHoverChange(incident.id)}
      onMouseLeave={() => onHoverChange(null)}
    >
      <Pin
        background={color}
        borderColor={isSelected ? '#1A1F1E' : '#FFFFFF'}
        glyphColor="#FFFFFF"
        scale={incident.priority === 'Critical' || isSelected ? 1.15 : 1.0}
      />
    </AdvancedMarker>
  );
}

interface ViewportControllerProps {
  boundsKey: string;
  incidents: PlottedIncident[];
  focusTarget: { id: string; lat: number; lng: number; seq: number } | null;
}

function ViewportController({ boundsKey, incidents, focusTarget }: ViewportControllerProps) {
  const map = useMap();
  const lastFittedKeyRef = useRef<string>('');
  const lastFocusSeqRef = useRef<number>(0);

  useEffect(() => {
    if (!map || !boundsKey || lastFittedKeyRef.current === boundsKey) return;
    lastFittedKeyRef.current = boundsKey;

    if (incidents.length === 1) {
      map.setCenter({ lat: incidents[0].latitude, lng: incidents[0].longitude });
      map.setZoom(11);
      return;
    }

    if (incidents.length > 1 && typeof google !== 'undefined' && google.maps?.LatLngBounds) {
      const bounds = new google.maps.LatLngBounds();
      for (const inc of incidents) {
        bounds.extend({ lat: inc.latitude, lng: inc.longitude });
      }
      map.fitBounds(bounds, 48);
    }
  }, [map, boundsKey, incidents]);

  useEffect(() => {
    if (!map || !focusTarget || focusTarget.seq === lastFocusSeqRef.current) return;
    lastFocusSeqRef.current = focusTarget.seq;
    map.panTo({ lat: focusTarget.lat, lng: focusTarget.lng });
    const currentZoom = map.getZoom();
    if (typeof currentZoom !== 'number' || currentZoom < 12) {
      map.setZoom(12);
    }
  }, [map, focusTarget]);

  return null;
}

function MapLoadingNotice() {
  const status = useApiLoadingStatus();

  if (status === APILoadingStatus.AUTH_FAILURE || status === APILoadingStatus.FAILED) {
    return (
      <div className="border-b border-[#FECACA] bg-[#FEF2F2] px-4 py-2 text-xs text-[#991B1B]">
        Unable to initialize Google Maps JavaScript API. Check API key configuration or quota status.
      </div>
    );
  }

  return null;
}

export function VerifiedMapView({ onOpenIncident }: VerifiedMapViewProps) {
  const [verifiedIncidents, setVerifiedIncidents] = useState<IncidentRecord[]>([]);
  const [excludedCount, setExcludedCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [selectedIncidentId, setSelectedIncidentId] = useState<string | null>(null);
  const [selectedMarker, setSelectedMarker] =
    useState<google.maps.marker.AdvancedMarkerElement | null>(null);
  const [hoveredIncidentId, setHoveredIncidentId] = useState<string | null>(null);
  const [focusTarget, setFocusTarget] = useState<{
    id: string;
    lat: number;
    lng: number;
    seq: number;
  } | null>(null);

  const markerRefs = useRef<Record<string, google.maps.marker.AdvancedMarkerElement | null>>({});
  const focusSeqRef = useRef(0);

  const mapsApiKey = (import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined)?.trim() ?? '';

  useEffect(() => {
    let cancelled = false;
    api
      .getVerifiedMapIncidents()
      .then((res) => {
        if (!cancelled) {
          setVerifiedIncidents(res.incidents);
          setExcludedCount(res.excluded_count);
          setLoading(false);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Failed to load verified map data');
          setLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Strict client-side guard: never plot pending, rejected, or missing-coordinate reports.
  const plottedIncidents = useMemo<PlottedIncident[]>(() => {
    return verifiedIncidents
      .filter(
        (inc): inc is IncidentRecord & { latitude: number; longitude: number } =>
          inc.verification_status === 'confirmed' &&
          typeof inc.latitude === 'number' &&
          Number.isFinite(inc.latitude) &&
          typeof inc.longitude === 'number' &&
          Number.isFinite(inc.longitude),
      )
      .sort((a, b) => b.latitude - a.latitude)
      .map((inc, index) => ({
        ...inc,
        baseZIndex: index,
      }));
  }, [verifiedIncidents]);

  const boundsKey = useMemo(
    () =>
      plottedIncidents
        .map((inc) => `${inc.id}:${inc.latitude.toFixed(5)},${inc.longitude.toFixed(5)}`)
        .join('|'),
    [plottedIncidents],
  );

  const selectedIncident = useMemo(
    () => plottedIncidents.find((inc) => inc.id === selectedIncidentId) ?? null,
    [plottedIncidents, selectedIncidentId],
  );

  const registerMarker = useCallback(
    (id: string, marker: google.maps.marker.AdvancedMarkerElement | null) => {
      if (marker) {
        markerRefs.current[id] = marker;
      } else {
        delete markerRefs.current[id];
      }
    },
    [],
  );

  const handleMarkerSelect = useCallback(
    (incident: PlottedIncident, marker: google.maps.marker.AdvancedMarkerElement | null) => {
      setSelectedIncidentId(incident.id);
      setSelectedMarker(marker ?? markerRefs.current[incident.id] ?? null);
    },
    [],
  );

  const handleCloseInfoWindow = useCallback(() => {
    setSelectedIncidentId(null);
    setSelectedMarker(null);
  }, []);

  function focusIncident(inc: PlottedIncident) {
    focusSeqRef.current += 1;
    setFocusTarget({
      id: inc.id,
      lat: inc.latitude,
      lng: inc.longitude,
      seq: focusSeqRef.current,
    });
    setSelectedIncidentId(inc.id);
    setSelectedMarker(markerRefs.current[inc.id] ?? null);
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#B8DCD8] bg-[#ECF5F4] px-4 py-3 text-xs text-[#1D5E5B]">
        <div className="flex items-center gap-2">
          <ShieldCheck className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>
            <strong>Verified-Only Incident Map:</strong> Plotting{' '}
            <span className="font-mono font-semibold tabular-nums">{plottedIncidents.length}</span>{' '}
            operator-confirmed geocoded incident(s).{' '}
            <span className="font-mono font-semibold tabular-nums">{excludedCount}</span>{' '}
            pending, rejected, or unlocated report(s) are strictly excluded.
          </span>
        </div>
        <div className="flex items-center gap-3 text-[11px] font-medium text-[#1A1F1E]">
          <span>Critical: Red</span>
          <span aria-hidden="true">·</span>
          <span>High: Amber</span>
          <span aria-hidden="true">·</span>
          <span>Medium: Blue</span>
          <span aria-hidden="true">·</span>
          <span>Low: Slate</span>
        </div>
      </div>

      {error && (
        <div className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-xs text-[#991B1B]">
          {error}
        </div>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="overflow-hidden rounded-lg border border-[#E2E6E2] bg-white lg:col-span-8">
          {!mapsApiKey ? (
            <div className="flex h-[520px] w-full flex-col items-center justify-center bg-[#FAFBF9] p-6 text-center">
              <p className="text-sm font-semibold text-[#1A1F1E]">
                Google Maps API key not detected
              </p>
              <p className="mt-1.5 max-w-md text-xs text-[#5A6360]">
                Configure <code className="font-mono">VITE_GOOGLE_MAPS_API_KEY</code> in your
                environment secrets and restart the server to render verified incident pins.
              </p>
            </div>
          ) : (
            <APIProvider
              apiKey={mapsApiKey}
              libraries={['marker']}
              language="en"
              region="IN"
            >
              <MapLoadingNotice />
              <div
                className="h-[520px] w-full"
                aria-label="Verified Disaster Incidents Map"
              >
                <GoogleMap
                  defaultCenter={DEFAULT_CENTER}
                  defaultZoom={DEFAULT_ZOOM}
                  mapId="DEMO_MAP_ID"
                  internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
                  gestureHandling="greedy"
                  mapTypeControl={false}
                  streetViewControl={false}
                  style={{ width: '100%', height: '100%' }}
                >
                  <ViewportController
                    boundsKey={boundsKey}
                    incidents={plottedIncidents}
                    focusTarget={focusTarget}
                  />

                  {plottedIncidents.map((inc) => {
                    const isSelected = selectedIncidentId === inc.id;
                    let zIndex = inc.baseZIndex;
                    if (hoveredIncidentId === inc.id) {
                      zIndex = Z_INDEX_HOVER;
                    }
                    if (isSelected) {
                      zIndex = Z_INDEX_SELECTED;
                    }

                    return (
                      <IncidentMarker
                        key={inc.id}
                        incident={inc}
                        zIndex={zIndex}
                        isSelected={isSelected}
                        onSelect={handleMarkerSelect}
                        onHoverChange={setHoveredIncidentId}
                        onRegisterMarker={registerMarker}
                      />
                    );
                  })}

                  {selectedIncident && (
                    <InfoWindow
                      anchor={selectedMarker ?? undefined}
                      position={
                        selectedMarker
                          ? undefined
                          : { lat: selectedIncident.latitude, lng: selectedIncident.longitude }
                      }
                      maxWidth={280}
                      onCloseClick={handleCloseInfoWindow}
                    >
                      <div className="space-y-1.5 pr-1 text-xs leading-relaxed text-[#1A1F1E]">
                        <div className="font-semibold">
                          {selectedIncident.id} · {selectedIncident.priority} (
                          {selectedIncident.incident_type.replace(/_/g, ' ')})
                        </div>
                        <div className="font-medium text-[#267C78]">
                          {selectedIncident.location_text ?? 'Verified Coordinates'}
                          {selectedIncident.district ? ` (${selectedIncident.district})` : ''}
                        </div>
                        <p className="text-[#36403E]">
                          {selectedIncident.redacted_message.length > 140
                            ? `${selectedIncident.redacted_message.slice(0, 140)}...`
                            : selectedIncident.redacted_message}
                        </p>
                        <div className="text-[11px] text-[#5A6360]">
                          Affected:{' '}
                          {selectedIncident.people_affected !== null
                            ? selectedIncident.people_affected
                            : 'Unknown'}{' '}
                          · Verified by {selectedIncident.verified_by ?? 'Operator'}
                        </div>
                        <div className="pt-1">
                          <button
                            type="button"
                            onClick={() => onOpenIncident(selectedIncident.id)}
                            className="font-semibold text-[#267C78] hover:underline"
                          >
                            Open in Queue
                          </button>
                        </div>
                      </div>
                    </InfoWindow>
                  )}
                </GoogleMap>
              </div>
            </APIProvider>
          )}
        </div>

        <aside className="rounded-lg border border-[#E2E6E2] bg-white lg:col-span-4">
          <div className="border-b border-[#E5E9E5] px-4 py-3">
            <h2 className="text-sm font-semibold text-[#1A1F1E]">
              Confirmed Plotted Incidents ({plottedIncidents.length})
            </h2>
            <p className="text-xs text-[#6B7470]">
              Click an item to pan map, or inspect full record in queue.
            </p>
          </div>

          {loading ? (
            <div className="p-4 text-xs text-[#6B7470]">Loading verified coordinates...</div>
          ) : plottedIncidents.length === 0 ? (
            <div className="p-6 text-center text-xs text-[#6B7470]">
              No operator-confirmed geocoded incidents yet. Confirm a report with verified coordinates
              in the Operations Queue to plot it here.
            </div>
          ) : (
            <ul className="max-h-[456px] divide-y divide-[#ECEFEC] overflow-y-auto">
              {plottedIncidents.map((inc) => {
                const isSelected = selectedIncidentId === inc.id;
                return (
                  <li
                    key={inc.id}
                    className={`p-4 transition-colors ${
                      isSelected ? 'bg-[#F1F7F6]' : 'hover:bg-[#FAFBF9]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => focusIncident(inc)}
                        className="inline-flex items-center gap-1.5 text-left text-xs font-semibold text-[#1A1F1E] hover:text-[#267C78]"
                      >
                        <MapPin className="h-3.5 w-3.5 shrink-0 text-[#267C78]" aria-hidden="true" />
                        <span>{inc.location_text}</span>
                      </button>
                      <PriorityBadge priority={inc.priority} />
                    </div>
                    <div className="mt-1 font-mono text-[11px] text-[#6B7470] tabular-nums">
                      {inc.id} · {inc.latitude.toFixed(4)}, {inc.longitude.toFixed(4)}
                    </div>
                    <p className="mt-1.5 line-clamp-2 text-xs text-[#5A6360]">
                      {inc.redacted_message}
                    </p>
                    <div className="mt-2 flex items-center justify-between text-[11px] text-[#5A6360]">
                      <span>Verified by {inc.verified_by ?? 'Operator'}</span>
                      <button
                        type="button"
                        onClick={() => onOpenIncident(inc.id)}
                        className="font-medium text-[#267C78] hover:underline"
                      >
                        Open in Queue
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </aside>
      </div>
    </div>
  );
}
