import L from 'leaflet';
import { Compass, LocateFixed, Minus, Plus } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { CANADA_NATIONAL_CENTER, CANADA_NATIONAL_ZOOM } from '../../data/canadianRegions';
import type {
  BoundingBox,
  GeoPoint,
  HighwayExitNode,
  HighwayServiceLocation,
  RouteData,
  UserLocationState,
} from '../../types/roadahead';
import { CATEGORY_META } from '../common/CategoryIcon';

export interface MapViewportSnapshot {
  center: GeoPoint;
  bounds: BoundingBox;
  zoom: number;
}

interface CanadaMapProps {
  center: GeoPoint;
  zoom: number;
  locations: HighwayServiceLocation[];
  exits: HighwayExitNode[];
  showExits: boolean;
  selectedLocationId: string | null;
  activeRoute: RouteData | null;
  userLocation: UserLocationState;
  onSelectLocation: (loc: HighwayServiceLocation) => void;
  onRequestUserLocation: () => void;
  onResetCanadaView: () => void;
  onSearchArea?: (viewport: MapViewportSnapshot) => void;
  onViewportChange?: (viewport: MapViewportSnapshot) => void;
}

function createServiceDivIcon(
  loc: HighwayServiceLocation,
  isSelected: boolean
): L.DivIcon {
  const meta = CATEGORY_META[loc.category];
  const isSample = loc.verificationStatus === 'sample_preview';
  const size = isSelected ? 36 : 28;
  const border = isSelected
    ? '2.5px solid #ffffff'
    : isSample
    ? '2px dashed #f59e0b'
    : '2px solid #ffffff';
  const shadow = isSelected
    ? '0 4px 12px rgba(15, 23, 42, 0.35)'
    : '0 2px 6px rgba(15, 23, 42, 0.25)';

  const glyph = meta.markerGlyph;

  return L.divIcon({
    className: 'roadahead-marker-icon',
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
    html: `<div style="width:${size}px;height:${size}px;border-radius:9999px;background:${meta.markerHex};border:${border};box-shadow:${shadow};display:flex;align-items:center;justify-content:center;color:#ffffff;font-weight:700;font-size:${isSelected ? '11px' : '9px'};font-family:'Plus Jakarta Sans',sans-serif;letter-spacing:-0.02em;transform:${isSelected ? 'scale(1.08)' : 'scale(1)'};">${glyph}</div>`,
  });
}

function createTooltipTextNode(text: string): HTMLSpanElement {
  const span = document.createElement('span');
  span.textContent = text;
  return span;
}

function createExitDivIcon(exit: HighwayExitNode): L.DivIcon {
  const label = exit.exitRef ? `Ex ${exit.exitRef}` : 'Exit';
  const el = document.createElement('div');
  el.style.cssText =
    "padding:2px 6px;border-radius:6px;background:#065f46;color:#ffffff;border:1.5px solid #ffffff;box-shadow:0 2px 5px rgba(0,0,0,0.25);font-size:10px;font-weight:700;font-family:'JetBrains Mono',monospace;white-space:nowrap;text-align:center;";
  el.textContent = label;
  return L.divIcon({
    className: 'roadahead-marker-icon',
    iconSize: [44, 20],
    iconAnchor: [22, 10],
    html: el,
  });
}

function createEndpointIcon(kind: 'origin' | 'destination'): L.DivIcon {
  const bg = kind === 'origin' ? '#0f172a' : '#059669';
  const label = kind === 'origin' ? 'A' : 'B';
  return L.divIcon({
    className: 'roadahead-marker-icon',
    iconSize: [30, 30],
    iconAnchor: [15, 15],
    html: `<div style="width:30px;height:30px;border-radius:9999px;background:${bg};color:#fff;border:2.5px solid #fff;box-shadow:0 3px 10px rgba(0,0,0,0.3);display:flex;align-items:center;justify-content:center;font-weight:700;font-size:12px;">${label}</div>`,
  });
}

export function CanadaMap({
  center,
  zoom,
  locations,
  exits,
  showExits,
  selectedLocationId,
  activeRoute,
  userLocation,
  onSelectLocation,
  onRequestUserLocation,
  onResetCanadaView,
  onSearchArea,
  onViewportChange,
}: CanadaMapProps) {
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapInstanceRef = useRef<L.Map | null>(null);
  const serviceLayerRef = useRef<L.LayerGroup | null>(null);
  const exitLayerRef = useRef<L.LayerGroup | null>(null);
  const routeLayerRef = useRef<L.LayerGroup | null>(null);
  const userLayerRef = useRef<L.LayerGroup | null>(null);
  const onViewportChangeRef = useRef(onViewportChange);
  onViewportChangeRef.current = onViewportChange;
  const lastFocusedLocationIdRef = useRef<string | null>(null);

  const readViewport = (map: L.Map): MapViewportSnapshot => {
    const c = map.getCenter();
    const b = map.getBounds();
    return {
      center: { lat: c.lat, lng: c.lng },
      bounds: {
        south: b.getSouth(),
        west: b.getWest(),
        north: b.getNorth(),
        east: b.getEast(),
      },
      zoom: map.getZoom(),
    };
  };

  // Initialize Leaflet map once
  useEffect(() => {
    if (!mapContainerRef.current || mapInstanceRef.current) return;

    const map = L.map(mapContainerRef.current, {
      center: [center.lat, center.lng],
      zoom,
      zoomControl: false,
      attributionControl: true,
      minZoom: 3,
      maxZoom: 18,
    });

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
      maxZoom: 19,
    }).addTo(map);

    routeLayerRef.current = L.layerGroup().addTo(map);
    exitLayerRef.current = L.layerGroup().addTo(map);
    serviceLayerRef.current = L.layerGroup().addTo(map);
    userLayerRef.current = L.layerGroup().addTo(map);

    mapInstanceRef.current = map;

    const handleMoveEnd = () => {
      onViewportChangeRef.current?.(readViewport(map));
    };
    map.on('moveend', handleMoveEnd);
    map.on('zoomend', handleMoveEnd);
    onViewportChangeRef.current?.(readViewport(map));

    const resizeObserver = new ResizeObserver(() => {
      if (!mapInstanceRef.current) return;
      map.invalidateSize({ animate: false });
      onViewportChangeRef.current?.(readViewport(map));
    });
    resizeObserver.observe(mapContainerRef.current);

    return () => {
      map.off('moveend', handleMoveEnd);
      map.off('zoomend', handleMoveEnd);
      resizeObserver.disconnect();
      map.stop();
      map.remove();
      mapInstanceRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Sync programmatic center & zoom changes when no route override
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map || activeRoute) return;
    map.stop();
    map.setView([center.lat, center.lng], zoom, { animate: false });
  }, [center.lat, center.lng, zoom, activeRoute]);

  // Render active route polyline & endpoints
  useEffect(() => {
    const map = mapInstanceRef.current;
    const layer = routeLayerRef.current;
    if (!map || !layer) return;

    layer.clearLayers();
    if (!activeRoute || activeRoute.geometry.length < 2) return;

    const latLngs = activeRoute.geometry.map((pt) => [pt.lat, pt.lng] as [number, number]);

    // Outer casing for highway contrast
    L.polyline(latLngs, {
      color: '#064e3b',
      weight: 8,
      opacity: 0.35,
      lineJoin: 'round',
      lineCap: 'round',
    }).addTo(layer);

    const routeLine = L.polyline(latLngs, {
      color: '#059669',
      weight: 4.5,
      opacity: 0.95,
      lineJoin: 'round',
      lineCap: 'round',
    }).addTo(layer);

    L.marker([activeRoute.origin.coordinates.lat, activeRoute.origin.coordinates.lng], {
      icon: createEndpointIcon('origin'),
    })
      .bindTooltip(createTooltipTextNode(`Origin: ${activeRoute.origin.shortName}`), {
        direction: 'top',
      })
      .addTo(layer);

    L.marker([activeRoute.destination.coordinates.lat, activeRoute.destination.coordinates.lng], {
      icon: createEndpointIcon('destination'),
    })
      .bindTooltip(createTooltipTextNode(`Destination: ${activeRoute.destination.shortName}`), {
        direction: 'top',
      })
      .addTo(layer);

    map.fitBounds(routeLine.getBounds(), { padding: [48, 48], animate: true });
  }, [activeRoute]);

  // Render user GPS position + accuracy ring when inside Canada
  useEffect(() => {
    const layer = userLayerRef.current;
    if (!layer) return;
    layer.clearLayers();

    if (
      userLocation.status === 'granted' &&
      userLocation.coordinates &&
      !userLocation.isOutsideCanada
    ) {
      const { lat, lng } = userLocation.coordinates;
      if (userLocation.accuracyMeters) {
        L.circle([lat, lng], {
          radius: Math.min(userLocation.accuracyMeters, 2500),
          color: '#0284c7',
          fillColor: '#0ea5e9',
          fillOpacity: 0.14,
          weight: 1,
        }).addTo(layer);
      }

      const userIcon = L.divIcon({
        className: 'roadahead-marker-icon',
        iconSize: [20, 20],
        iconAnchor: [10, 10],
        html: `<div style="width:20px;height:20px;border-radius:9999px;background:#0284c7;border:3px solid #ffffff;box-shadow:0 2px 8px rgba(2,132,199,0.5);"></div>`,
      });

      L.marker([lat, lng], { icon: userIcon })
        .bindTooltip('Your current location', { direction: 'top' })
        .addTo(layer);
    }
  }, [userLocation]);

  // Render highway exits
  useEffect(() => {
    const layer = exitLayerRef.current;
    if (!layer) return;
    layer.clearLayers();

    if (!showExits) return;

    exits.slice(0, 45).forEach((exit) => {
      const marker = L.marker([exit.coordinates.lat, exit.coordinates.lng], {
        icon: createExitDivIcon(exit),
      });
      const label = [
        exit.exitRef ? `Exit ${exit.exitRef}` : 'Highway Junction',
        exit.name || null,
      ]
        .filter(Boolean)
        .join(' · ');
      marker.bindTooltip(createTooltipTextNode(label), { direction: 'top' });
      marker.addTo(layer);
    });
  }, [exits, showExits]);

  // Render service POIs (capped for crisp Leaflet DOM performance on large provincial packs)
  useEffect(() => {
    const layer = serviceLayerRef.current;
    const map = mapInstanceRef.current;
    if (!layer) return;
    layer.clearLayers();

    const MAX_SERVICE_MARKERS = 250;
    const visibleMarkers =
      locations.length <= MAX_SERVICE_MARKERS
        ? locations
        : (() => {
            const top = locations.slice(0, MAX_SERVICE_MARKERS);
            if (selectedLocationId && !top.some((l) => l.id === selectedLocationId)) {
              const selected = locations.find((l) => l.id === selectedLocationId);
              if (selected) return [selected, ...top.slice(0, MAX_SERVICE_MARKERS - 1)];
            }
            return top;
          })();

    visibleMarkers.forEach((loc) => {
      const isSelected = loc.id === selectedLocationId;
      const marker = L.marker([loc.coordinates.lat, loc.coordinates.lng], {
        icon: createServiceDivIcon(loc, isSelected),
        zIndexOffset: isSelected ? 500 : 0,
      });

      marker.on('click', () => {
        onSelectLocation(loc);
        map?.panTo([loc.coordinates.lat, loc.coordinates.lng], { animate: true });
      });

      marker.bindTooltip(createTooltipTextNode(loc.name), { direction: 'top', offset: [0, -10] });
      marker.addTo(layer);

      if (isSelected && map && lastFocusedLocationIdRef.current !== selectedLocationId) {
        const currentZoom = map.getZoom();
        map.setView([loc.coordinates.lat, loc.coordinates.lng], Math.max(currentZoom, 11), {
          animate: false,
        });
        lastFocusedLocationIdRef.current = selectedLocationId;
      }
    });

    if (!selectedLocationId) {
      lastFocusedLocationIdRef.current = null;
    }
  }, [locations, selectedLocationId, onSelectLocation]);

  const handleZoomIn = () => mapInstanceRef.current?.zoomIn();
  const handleZoomOut = () => mapInstanceRef.current?.zoomOut();

  const handleSearchCurrentView = () => {
    const map = mapInstanceRef.current;
    if (!map || !onSearchArea) return;
    onSearchArea(readViewport(map));
  };

  return (
    <div className="relative w-full h-full overflow-hidden bg-slate-200 dark:bg-slate-900">
      <div
        ref={mapContainerRef}
        className="w-full h-full"
        aria-label="Interactive OpenStreetMap map of Canada"
      />

      {/* Bottom-left Canada Overview control */}
      <div className="absolute left-3 bottom-[164px] lg:bottom-5 z-[400]">
        <button
          type="button"
          onClick={() => {
            mapInstanceRef.current?.setView(
              [CANADA_NATIONAL_CENTER.lat, CANADA_NATIONAL_CENTER.lng],
              CANADA_NATIONAL_ZOOM,
              { animate: true }
            );
            onResetCanadaView();
          }}
          title="Reset map to Canada Overview"
          aria-label="Canada Overview"
          className="min-h-[44px] px-3.5 rounded-xl bg-white/95 dark:bg-slate-900/95 backdrop-blur-md text-slate-800 dark:text-slate-100 border border-slate-200 dark:border-slate-700 shadow-md flex items-center gap-2 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors active:scale-95 whitespace-nowrap"
        >
          <Compass className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0" />
          <span>Canada Overview</span>
        </button>
      </div>

      {/* Right-hand thumb-friendly map controls */}
      <div className="absolute right-3 top-1/2 -translate-y-1/2 z-[400] flex flex-col gap-2">
        <button
          type="button"
          onClick={onRequestUserLocation}
          title="Use my current location"
          aria-label="Use my current location"
          className={`w-11 h-11 rounded-xl flex items-center justify-center shadow-md border transition-colors active:scale-95 ${
            userLocation.status === 'granted' && !userLocation.isOutsideCanada
              ? 'bg-sky-600 text-white border-sky-500'
              : 'bg-white/95 dark:bg-slate-900/95 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800'
          }`}
        >
          <LocateFixed className="w-5 h-5" />
        </button>

        <div className="flex flex-col rounded-xl bg-white/95 dark:bg-slate-900/95 border border-slate-200 dark:border-slate-700 shadow-md overflow-hidden">
          <button
            type="button"
            onClick={handleZoomIn}
            title="Zoom in"
            aria-label="Zoom in"
            className="w-11 h-11 flex items-center justify-center text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 border-b border-slate-200 dark:border-slate-700 transition-colors"
          >
            <Plus className="w-5 h-5" />
          </button>
          <button
            type="button"
            onClick={handleZoomOut}
            title="Zoom out"
            aria-label="Zoom out"
            className="w-11 h-11 flex items-center justify-center text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
          >
            <Minus className="w-5 h-5" />
          </button>
        </div>

        {onSearchArea && !activeRoute && (
          <button
            type="button"
            onClick={handleSearchCurrentView}
            title="Scan highway services in visible map center"
            className="px-2.5 min-h-[44px] rounded-xl bg-white/95 dark:bg-slate-900/95 text-slate-800 dark:text-slate-100 border border-slate-200 dark:border-slate-700 shadow-md text-[11px] font-semibold tracking-tight hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
          >
            Scan Area
          </button>
        )}
      </div>
    </div>
  );
}
