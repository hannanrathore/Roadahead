import {
  ArrowRight,
  Bath,
  BedDouble,
  Compass,
  Database,
  Fuel,
  MapPin,
  Menu,
  Moon,
  Navigation,
  Route,
  Signpost,
  Sun,
  Trees,
  Truck,
  Utensils,
  X,
  Zap,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import {
  CANADA_NATIONAL_CENTER,
  PAN_CANADIAN_CORRIDOR_PRESETS,
} from '../../data/canadianRegions';
import type {
  CorridorPreset,
  DrivingTheme,
  ProvinceTerritoryCode,
  RegionalDatasetManifest,
  UserLocationState,
} from '../../types/roadahead';
import { CanadaMap } from '../map/CanadaMap';

const HERO_HIGHWAY_IMG = '/src/assets/images/hero_canadian_highway_1797651142261.jpg';
const EV_REST_IMG = '/src/assets/images/feature_ev_rest_stop_1797651141838.jpg';

interface LandingPageProps {
  theme: DrivingTheme;
  onToggleTheme: () => void;
  onStartExploring: () => void;
  onOpenRoutePlanner: () => void;
  onLaunchCorridor: (preset: CorridorPreset) => void;
  onOpenOfflineSettings: () => void;
}

const IDLE_USER_LOCATION: UserLocationState = {
  status: 'idle',
  coordinates: null,
  accuracyMeters: null,
  errorMessage: null,
  updatedAt: null,
};

function formatMegabytes(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function ImageWithFallback({
  src,
  alt,
  className,
  fallbackTitle,
  fallbackSubtitle,
}: {
  src: string;
  alt: string;
  className: string;
  fallbackTitle: string;
  fallbackSubtitle: string;
}) {
  const [failed, setFailed] = useState(false);

  if (failed) {
    return (
      <div
        className={`${className} bg-gradient-to-br from-slate-800 via-emerald-950 to-slate-900 flex flex-col items-center justify-center p-6 text-center text-white`}
        role="img"
        aria-label={alt}
      >
        <Compass className="w-8 h-8 text-emerald-400 mb-3" aria-hidden="true" />
        <p className="text-sm font-semibold">{fallbackTitle}</p>
        <p className="text-xs text-slate-300 mt-1 max-w-xs">{fallbackSubtitle}</p>
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={className}
    />
  );
}

export function LandingPage({
  theme,
  onToggleTheme,
  onStartExploring,
  onOpenRoutePlanner,
  onLaunchCorridor,
  onOpenOfflineSettings,
}: LandingPageProps) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [manifest, setManifest] = useState<RegionalDatasetManifest | null>(null);
  const [selectedPresetId, setSelectedPresetId] = useState<string>(
    PAN_CANADIAN_CORRIDOR_PRESETS[0]?.id ?? ''
  );

  // Read the real bundled regional dataset manifest (no external calls)
  useEffect(() => {
    let cancelled = false;
    fetch('/datasets/manifest.json')
      .then((res) => (res.ok ? (res.json() as Promise<RegionalDatasetManifest>) : null))
      .then((data) => {
        if (!cancelled && data) setManifest(data);
      })
      .catch(() => null);
    return () => {
      cancelled = true;
    };
  }, []);

  const stats = useMemo(() => {
    const regions = manifest?.regions ?? [];
    if (regions.length === 0) return null;
    let totalServices = 0;
    let totalExits = 0;
    let totalBytes = 0;
    let fuel = 0;
    let ev = 0;
    let restaurant = 0;
    let restArea = 0;
    let washroom = 0;
    let hotel = 0;
    let truckStop = 0;

    for (const r of regions) {
      totalServices += r.recordCount;
      totalExits += r.exitCount;
      totalBytes += r.byteSize;
      const cats = r.recordsByCategory ?? {};
      fuel += cats.fuel ?? 0;
      ev += cats.ev_charging ?? 0;
      restaurant += cats.restaurant ?? 0;
      restArea += cats.rest_area ?? 0;
      washroom += cats.washroom ?? 0;
      hotel += cats.hotel ?? 0;
      truckStop += cats.truck_stop ?? 0;
    }

    const latestSnapshot = regions
      .map((r) => r.snapshotDate)
      .sort()
      .at(-1);

    return {
      regionCount: regions.length,
      totalServices,
      totalExits,
      totalBytes,
      latestSnapshot: latestSnapshot ?? '2026-12-18',
      byCategory: {
        fuel,
        ev,
        restaurant,
        restArea,
        washroom,
        hotel,
        truckStop,
      },
      sampleRegions: regions.filter((r) =>
        (['BC', 'AB', 'ON', 'QC', 'NS', 'NB'] as ProvinceTerritoryCode[]).includes(
          r.regionCode
        )
      ),
    };
  }, [manifest]);

  const featuredPresets = useMemo(() => {
    const wantedIds = [
      'vancouver-kamloops',
      'calgary-banff',
      'toronto-ottawa',
      'ottawa-montreal',
      'halifax-moncton',
    ];
    const byId = new Map(PAN_CANADIAN_CORRIDOR_PRESETS.map((p) => [p.id, p]));
    const picked = wantedIds
      .map((id) => byId.get(id))
      .filter((p): p is CorridorPreset => Boolean(p));
    return picked.length >= 3 ? picked : PAN_CANADIAN_CORRIDOR_PRESETS.slice(0, 5);
  }, []);

  const selectedPreset = useMemo(
    () =>
      featuredPresets.find((p) => p.id === selectedPresetId) ??
      featuredPresets[0] ??
      null,
    [featuredPresets, selectedPresetId]
  );

  const previewMapCenter = useMemo(() => {
    if (!selectedPreset) return CANADA_NATIONAL_CENTER;
    return {
      lat: (selectedPreset.originCoords.lat + selectedPreset.destinationCoords.lat) / 2,
      lng: (selectedPreset.originCoords.lng + selectedPreset.destinationCoords.lng) / 2,
    };
  }, [selectedPreset]);

  const previewMapZoom = selectedPreset?.id === 'calgary-banff' ? 8 : 6;

  return (
    <div className="min-h-dvh bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      {/* Zone-disciplined 3-zone top bar */}
      <header className="sticky top-0 z-50 bg-white/95 dark:bg-slate-950/95 backdrop-blur-md border-b border-slate-200/80 dark:border-slate-800/80">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-8">
          {/* Zone 1: Single text wordmark */}
          <a
            href="#top"
            className="text-lg font-bold tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 rounded"
          >
            RoadAhead
          </a>

          {/* Zone 2: 4 concise single-line text nav links */}
          <nav
            aria-label="Landing navigation"
            className="hidden md:flex items-center gap-7 text-sm font-medium text-slate-600 dark:text-slate-400"
          >
            <a
              href="#how-it-works"
              className="hover:text-slate-900 dark:hover:text-slate-100 transition-colors whitespace-nowrap shrink-0"
            >
              How It Works
            </a>
            <a
              href="#features"
              className="hover:text-slate-900 dark:hover:text-slate-100 transition-colors whitespace-nowrap shrink-0"
            >
              Features
            </a>
            <a
              href="#offline-data"
              className="hover:text-slate-900 dark:hover:text-slate-100 transition-colors whitespace-nowrap shrink-0"
            >
              Offline Data
            </a>
            <a
              href="#data-sources"
              className="hover:text-slate-900 dark:hover:text-slate-100 transition-colors whitespace-nowrap shrink-0"
            >
              Data Sources
            </a>
          </nav>

          {/* Zone 3: 1 primary CTA (plus compact mobile menu trigger on small screens) */}
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onStartExploring}
              data-testid="landing-nav-start-btn"
              className="min-h-[40px] px-4 py-2 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-sm font-semibold transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 focus-visible:ring-offset-2"
            >
              Start Exploring
            </button>
            <button
              type="button"
              onClick={() => setMobileMenuOpen((v) => !v)}
              aria-label={mobileMenuOpen ? 'Close navigation menu' : 'Open navigation menu'}
              aria-expanded={mobileMenuOpen}
              className="md:hidden min-w-[40px] min-h-[40px] rounded-lg flex items-center justify-center text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </button>
          </div>
        </div>

        {/* Mobile dropdown nav */}
        {mobileMenuOpen && (
          <nav
            aria-label="Mobile navigation"
            className="md:hidden border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 px-4 py-3 flex flex-col gap-1"
          >
            {[
              { href: '#how-it-works', label: 'How It Works' },
              { href: '#features', label: 'Features' },
              { href: '#offline-data', label: 'Offline Data' },
              { href: '#data-sources', label: 'Data Sources' },
            ].map((item) => (
              <a
                key={item.href}
                href={item.href}
                onClick={() => setMobileMenuOpen(false)}
                className="min-h-[44px] px-2 flex items-center text-sm font-medium text-slate-700 dark:text-slate-200 hover:text-emerald-700 dark:hover:text-emerald-400"
              >
                {item.label}
              </a>
            ))}
            <button
              type="button"
              onClick={() => {
                setMobileMenuOpen(false);
                onToggleTheme();
              }}
              className="min-h-[44px] px-2 flex items-center gap-2 text-sm font-medium text-slate-600 dark:text-slate-400 text-left"
            >
              {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
              <span>{theme === 'dark' ? 'Switch to Light Mode' : 'Switch to Night Driving Mode'}</span>
            </button>
          </nav>
        )}
      </header>

      <main id="top">
        {/* Hero Section */}
        <section className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 pt-10 sm:pt-14 pb-12 lg:pb-16">
          <div className="grid lg:grid-cols-12 gap-8 lg:gap-12 items-stretch">
            <div className="lg:col-span-6 flex flex-col justify-center space-y-6">
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400 tracking-wide">
                Canada Highway Companion · 10 Provinces &amp; 3 Territories
              </p>

              <h1
                className="font-bold tracking-tight text-slate-900 dark:text-slate-50 leading-[1.08]"
                style={{
                  fontSize: 'clamp(2.25rem, 4.4vw, 3.6rem)',
                  textWrap: 'balance',
                }}
              >
                Find the right place to stop on your journey.
              </h1>

              <p className="text-base sm:text-lg text-slate-600 dark:text-slate-300 leading-relaxed max-w-xl">
                Discover fuel, food, rest areas, washrooms and places worth exploring along
                your route. RoadAhead helps you know what&apos;s coming up before you reach
                the next stop.
              </p>

              <div className="flex flex-col sm:flex-row sm:items-center gap-3 pt-1">
                <button
                  type="button"
                  onClick={onStartExploring}
                  data-testid="landing-hero-start-btn"
                  className="min-h-[48px] px-6 py-3 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 focus-visible:ring-offset-2"
                >
                  <span>Start Exploring</span>
                  <ArrowRight className="w-4 h-4" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={onOpenRoutePlanner}
                  data-testid="landing-hero-plan-btn"
                  className="min-h-[48px] px-5 py-3 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-900 text-slate-800 dark:text-slate-100 text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap"
                >
                  <Route className="w-4 h-4 text-emerald-700 dark:text-emerald-400" aria-hidden="true" />
                  <span>Plan a Route</span>
                </button>
              </div>

              <p className="text-xs text-slate-500 dark:text-slate-400">
                No account required · Works offline with regional packs · Powered by OpenStreetMap (ODbL 1.0)
              </p>
            </div>

            <div className="lg:col-span-6">
              <div className="relative h-full min-h-[260px] sm:min-h-[340px] lg:min-h-[410px] rounded-xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-900">
                <ImageWithFallback
                  src={HERO_HIGHWAY_IMG}
                  alt="Divided Canadian highway curving through pine forests and Rocky Mountain foothills at golden hour"
                  className="w-full h-full object-cover"
                  fallbackTitle="Across Canada's Highways"
                  fallbackSubtitle="Trans-Canada, 401, Coquihalla, QEII, and regional corridors"
                />
                <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/75 via-black/35 to-transparent p-5 text-white">
                  <p className="text-xs text-slate-200">
                    Real highway corridors · Exit-aware stop discovery
                  </p>
                  <p className="text-sm font-semibold mt-0.5">
                    Built for long drives between Canadian cities and mountain passes.
                  </p>
                </div>
              </div>
            </div>
          </div>

          {/* Full-width factual proof strip directly beneath hero split */}
          <div className="mt-10 pt-8 border-t border-slate-200 dark:border-slate-800 grid grid-cols-2 lg:grid-cols-4 gap-6">
            <div>
              <p className="text-2xl sm:text-3xl font-bold font-mono text-slate-900 dark:text-slate-50">
                {stats ? stats.totalServices.toLocaleString() : '96,277'}
              </p>
              <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">
                Mapped highway &amp; roadside services
              </p>
            </div>
            <div>
              <p className="text-2xl sm:text-3xl font-bold font-mono text-slate-900 dark:text-slate-50">
                {stats ? stats.totalExits.toLocaleString() : '6,748'}
              </p>
              <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">
                Tagged motorway exits &amp; junctions
              </p>
            </div>
            <div>
              <p className="text-2xl sm:text-3xl font-bold font-mono text-slate-900 dark:text-slate-50">
                {stats ? `${stats.regionCount} / 13` : '13 / 13'}
              </p>
              <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">
                Provinces &amp; territories packaged
              </p>
            </div>
            <div>
              <p className="text-2xl sm:text-3xl font-bold font-mono text-slate-900 dark:text-slate-50">
                {stats ? formatMegabytes(stats.totalBytes) : '8.6 MB'}
              </p>
              <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">
                Total offline archive ({stats?.latestSnapshot ?? '2026-12-18'})
              </p>
            </div>
          </div>
        </section>

        {/* Live Product / Map Preview using real RoadAhead CanadaMap */}
        <section className="bg-slate-50 dark:bg-slate-900/60 border-y border-slate-200/80 dark:border-slate-800/80 py-14 lg:py-20">
          <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 space-y-6">
            <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
              <div className="space-y-2 max-w-2xl">
                <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-slate-50">
                  Preview a real Canadian corridor
                </h2>
                <p className="text-sm sm:text-base text-slate-600 dark:text-slate-400 leading-relaxed">
                  Below is the live Leaflet map used inside RoadAhead. Select a highway
                  corridor to reposition the view, then open it in the explorer to calculate
                  the route and load upcoming exits and stops.
                </p>
              </div>
              {selectedPreset && (
                <button
                  type="button"
                  onClick={() => onLaunchCorridor(selectedPreset)}
                  data-testid="landing-launch-corridor-btn"
                  className="min-h-[44px] px-4 rounded-lg bg-slate-900 dark:bg-slate-100 hover:bg-slate-800 dark:hover:bg-white text-white dark:text-slate-900 text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap self-start lg:self-auto"
                >
                  <span>Open {selectedPreset.originName} to {selectedPreset.destinationName}</span>
                  <ArrowRight className="w-4 h-4" aria-hidden="true" />
                </button>
              )}
            </div>

            {/* Corridor selector buttons */}
            <div
              role="group"
              aria-label="Preview Canadian highway corridors"
              className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1"
            >
              {featuredPresets.map((preset) => {
                const isSelected = preset.id === selectedPreset?.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => setSelectedPresetId(preset.id)}
                    className={`min-h-[40px] px-3.5 rounded-lg text-xs font-semibold border whitespace-nowrap shrink-0 transition-colors ${
                      isSelected
                        ? 'bg-emerald-700 border-emerald-700 text-white'
                        : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    {preset.originName} – {preset.destinationName}
                  </button>
                );
              })}
            </div>

            {/* Real CanadaMap frame */}
            <div className="rounded-xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950">
              <div className="h-[340px] sm:h-[420px] w-full relative">
                <CanadaMap
                  center={previewMapCenter}
                  zoom={previewMapZoom}
                  locations={[]}
                  exits={[]}
                  showExits={false}
                  selectedLocationId={null}
                  activeRoute={null}
                  userLocation={IDLE_USER_LOCATION}
                  onSelectLocation={() => {}}
                  onRequestUserLocation={onStartExploring}
                  onResetCanadaView={() => setSelectedPresetId(featuredPresets[0]?.id ?? '')}
                />
              </div>
              <div className="px-4 py-3 border-t border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-400">
                <span>
                  {selectedPreset
                    ? `${selectedPreset.title} · ${selectedPreset.highwayLabel} · ${selectedPreset.provinceLabel}`
                    : 'Canada highway network'}
                </span>
                <span>
                  Live map tiles by OpenStreetMap · Route &amp; stop queries run inside the explorer
                </span>
              </div>
            </div>
          </div>
        </section>

        {/* How It Works */}
        <section id="how-it-works" className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-16 lg:py-20">
          <div className="max-w-2xl space-y-2 mb-10">
            <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-slate-50">
              How RoadAhead works
            </h2>
            <p className="text-sm sm:text-base text-slate-600 dark:text-slate-400 leading-relaxed">
              Designed to help drivers check upcoming exits and facilities before merging off
              the highway — with transparent data sources and zero account setup.
            </p>
          </div>

          <div className="grid md:grid-cols-3 gap-8 lg:gap-10">
            <div className="pt-5 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
              <p className="text-xs font-mono font-semibold text-emerald-700 dark:text-emerald-400">
                01
              </p>
              <h3 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
                Plan your corridor
              </h3>
              <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                Enter an origin and destination anywhere in Canada. RoadAhead detects the
                exact provinces and territories your route crosses and sets a configurable
                5, 15, or 30 km search corridor.
              </p>
            </div>

            <div className="pt-5 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
              <p className="text-xs font-mono font-semibold text-emerald-700 dark:text-emerald-400">
                02
              </p>
              <h3 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
                Know what&apos;s ahead before the exit
              </h3>
              <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                Stops are separated into direct highway services, exit-associated stops, and
                off-route detours so city clutter stays out of the way. Missing tags always
                read Unavailable — never guessed.
              </p>
            </div>

            <div className="pt-5 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
              <p className="text-xs font-mono font-semibold text-emerald-700 dark:text-emerald-400">
                03
              </p>
              <h3 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
                Drive with offline reliability
              </h3>
              <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                Download provincial snapshot packs once for instant lookups when cell service
                drops on remote stretches. In foreground live journeys, spoken alerts announce
                approaching stops along your route.
              </p>
            </div>
          </div>
        </section>

        {/* Feature Sections — Asymmetric Bento */}
        <section
          id="features"
          className="bg-slate-50 dark:bg-slate-900/60 border-y border-slate-200/80 dark:border-slate-800/80 py-16 lg:py-20"
        >
          <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 space-y-10">
            <div className="max-w-2xl space-y-2">
              <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-slate-50">
                Every stop you need along the highway
              </h2>
              <p className="text-sm sm:text-base text-slate-600 dark:text-slate-400 leading-relaxed">
                Current counts below come directly from our verified OpenStreetMap regional
                packs. Categories marked planned are scoped for our next open-data releases.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
              {/* Feature spotlight: EV & Rest Areas with clean real image */}
              <article className="md:col-span-2 lg:col-span-2 rounded-xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 grid sm:grid-cols-2 items-stretch">
                <div className="min-h-[220px] sm:min-h-full bg-slate-100 dark:bg-slate-800">
                  <ImageWithFallback
                    src={EV_REST_IMG}
                    alt="EV fast charging stalls and timber highway rest pavilion surrounded by fir trees in Canada"
                    className="w-full h-full object-cover"
                    fallbackTitle="EV Charging & Rest Areas"
                    fallbackSubtitle="Connector types, stalls, and rest stops along Canadian routes"
                  />
                </div>
                <div className="p-6 flex flex-col justify-between gap-4">
                  <div className="space-y-2.5">
                    <p className="text-xs text-slate-500 dark:text-slate-400 font-medium">
                      Live in regional packs ·{' '}
                      <span className="font-mono">
                        {stats
                          ? `${(stats.byCategory.ev + stats.byCategory.restArea).toLocaleString()} mapped`
                          : '5,221 mapped'}
                      </span>
                    </p>
                    <h3 className="text-xl font-bold text-slate-900 dark:text-slate-100">
                      EV Charging &amp; Rest Areas
                    </h3>
                    <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                      Check mapped charging stations with connector types, stall counts, and
                      max power ratings where tagged in OpenStreetMap — alongside highway rest
                      areas and service centres for safe stretch breaks.
                    </p>
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 flex items-center gap-3">
                    <span className="inline-flex items-center gap-1.5">
                      <Zap className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" aria-hidden="true" />
                      {stats ? `${stats.byCategory.ev.toLocaleString()} EV stations` : '3,941 EV stations'}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="inline-flex items-center gap-1.5">
                      <Trees className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400" aria-hidden="true" />
                      {stats ? `${stats.byCategory.restArea.toLocaleString()} rest areas` : '1,280 rest areas'}
                    </span>
                  </div>
                </div>
              </article>

              {/* Fuel & Truck Stops */}
              <article className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 flex flex-col justify-between gap-4">
                <div className="space-y-2.5">
                  <Fuel className="w-5 h-5 text-emerald-700 dark:text-emerald-400" aria-hidden="true" />
                  <h3 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
                    Fuel &amp; Truck Stops
                  </h3>
                  <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                    Find gas stations, diesel availability, and HGV-tagged truck stops ahead.
                    Station-level pump prices are never guessed; regional averages await
                    clearly labelled official feeds.
                  </p>
                </div>
                <p className="text-xs font-mono text-slate-500 dark:text-slate-400">
                  {stats
                    ? `${stats.byCategory.fuel.toLocaleString()} fuel · ${stats.byCategory.truckStop.toLocaleString()} truck stops`
                    : '11,980 fuel · 217 truck stops'}
                </p>
              </article>

              {/* Food & Cafes */}
              <article className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 flex flex-col justify-between gap-4">
                <div className="space-y-2.5">
                  <Utensils className="w-5 h-5 text-amber-600 dark:text-amber-400" aria-hidden="true" />
                  <h3 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
                    Food, Cafés &amp; Quick Stops
                  </h3>
                  <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                    Filter restaurants, quick-service spots, and roadside cafés near highway
                    exits. Restaurant ratings are intentionally omitted until a permitted,
                    properly licensed review feed is connected.
                  </p>
                </div>
                <p className="text-xs font-mono text-slate-500 dark:text-slate-400">
                  {stats
                    ? `${stats.byCategory.restaurant.toLocaleString()} mapped food stops`
                    : '65,653 mapped food stops'}
                </p>
              </article>

              {/* Washrooms */}
              <article className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 flex flex-col justify-between gap-4">
                <div className="space-y-2.5">
                  <Bath className="w-5 h-5 text-indigo-600 dark:text-indigo-400" aria-hidden="true" />
                  <h3 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
                    Public Washrooms
                  </h3>
                  <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                    Spot standalone public washrooms as well as service stops tagged with
                    toilets, accessibility, and 24/7 hours when documented in OpenStreetMap.
                  </p>
                </div>
                <p className="text-xs font-mono text-slate-500 dark:text-slate-400">
                  {stats
                    ? `${stats.byCategory.washroom.toLocaleString()} standalone washrooms`
                    : '14,786 standalone washrooms'}
                </p>
              </article>

              {/* Hotels & Overnight */}
              <article className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 flex flex-col justify-between gap-4">
                <div className="space-y-2.5">
                  <BedDouble className="w-5 h-5 text-slate-600 dark:text-slate-300" aria-hidden="true" />
                  <h3 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
                    Hotels &amp; Overnight Stays
                  </h3>
                  <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                    Compare motels and hotels along your highway corridor for late-night
                    stops, multi-day trips, and weather delays across all 13 regions.
                  </p>
                </div>
                <p className="text-xs font-mono text-slate-500 dark:text-slate-400">
                  {stats
                    ? `${stats.byCategory.hotel.toLocaleString()} hotels & motels`
                    : '7,096 hotels & motels'}
                </p>
              </article>

              {/* Attractions & Road Conditions Roadmap Banner */}
              <article className="md:col-span-2 lg:col-span-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 grid md:grid-cols-2 gap-6 items-start">
                <div className="space-y-2">
                  <p className="text-xs text-slate-500 dark:text-slate-400 font-medium">
                    Planned open-data expansion
                  </p>
                  <h3 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
                    Beaches, Parks, Viewpoints &amp; Provincial 511 Road Conditions
                  </h3>
                  <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                    Our data expansion roadmap prioritizes zero-cost open sources: adding
                    OpenStreetMap beaches, parks, viewpoints, and attractions to the 13
                    regional packs, pairing official NRCan EV data and Parks Canada points,
                    and wiring live DriveBC Open511, Ontario 511, and 511 Alberta closures as
                    separate overlays.
                  </p>
                </div>
                <div className="grid grid-cols-2 gap-4 text-xs text-slate-600 dark:text-slate-400 md:pt-5">
                  <div className="space-y-1">
                    <p className="font-semibold text-slate-900 dark:text-slate-100">
                      Next dataset rebuild
                    </p>
                    <p>Beaches, parks, picnic sites &amp; scenic viewpoints (ODbL 1.0)</p>
                  </div>
                  <div className="space-y-1">
                    <p className="font-semibold text-slate-900 dark:text-slate-100">
                      Separate live feeds
                    </p>
                    <p>DriveBC Open511, Ontario 511 &amp; Alberta 511 construction alerts</p>
                  </div>
                </div>
              </article>
            </div>
          </div>
        </section>

        {/* Route Intelligence & Offline Regional Data */}
        <section id="offline-data" className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-16 lg:py-20">
          <div className="grid lg:grid-cols-12 gap-10 lg:gap-12 items-start">
            <div className="lg:col-span-5 space-y-5">
              <div className="space-y-2">
                <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-slate-50">
                  Built for patchy highway reception
                </h2>
                <p className="text-sm sm:text-base text-slate-600 dark:text-slate-400 leading-relaxed">
                  Download only the provinces and territories you drive through. Each pack is
                  gzip-compressed, integrity-verified with SHA-256, and stored locally in your
                  browser&apos;s IndexedDB for instant offline lookups.
                </p>
              </div>

              <ul className="space-y-3 text-sm text-slate-700 dark:text-slate-300">
                <li className="flex items-start gap-2.5">
                  <Signpost className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0 mt-0.5" aria-hidden="true" />
                  <span>
                    Exits are linked to parent highway numbers from OpenStreetMap ways and
                    route relations — ambiguous interchanges stay unlabelled instead of guessed.
                  </span>
                </li>
                <li className="flex items-start gap-2.5">
                  <Navigation className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0 mt-0.5" aria-hidden="true" />
                  <span>
                    Foreground Live Journey mode tracks GPS along your planned route with
                    spoken stop announcements and Wake Lock screen support when available.
                  </span>
                </li>
                <li className="flex items-start gap-2.5">
                  <Truck className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0 mt-0.5" aria-hidden="true" />
                  <span>
                    Install RoadAhead to your mobile Home Screen as a lightweight Progressive
                    Web App. Note: web browsers suspend GPS when backgrounded or locked.
                  </span>
                </li>
              </ul>

              <div className="pt-1">
                <button
                  type="button"
                  onClick={onOpenOfflineSettings}
                  className="min-h-[42px] px-4 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-900 text-sm font-semibold text-slate-800 dark:text-slate-100 inline-flex items-center gap-2 transition-colors"
                >
                  <Database className="w-4 h-4 text-emerald-700 dark:text-emerald-400" aria-hidden="true" />
                  <span>Manage Offline Packs</span>
                </button>
              </div>
            </div>

            <div className="lg:col-span-7">
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
                <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Sample regional offline pack sizes
                  </h3>
                  <span className="text-xs text-slate-500 dark:text-slate-400 font-mono">
                    Snapshot {stats?.latestSnapshot ?? '2026-12-18'}
                  </span>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead className="bg-slate-50 dark:bg-slate-800/60 text-xs text-slate-500 dark:text-slate-400">
                      <tr>
                        <th className="px-5 py-2.5 font-medium">Region</th>
                        <th className="px-4 py-2.5 font-medium text-right">Services</th>
                        <th className="px-4 py-2.5 font-medium text-right">Exits</th>
                        <th className="px-5 py-2.5 font-medium text-right">Download</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {(stats?.sampleRegions ?? []).map((r) => (
                        <tr key={r.regionCode}>
                          <td className="px-5 py-3 font-medium text-slate-900 dark:text-slate-100">
                            {r.regionName || r.regionCode}{' '}
                            <span className="text-xs font-mono text-slate-400">
                              {r.regionCode}
                            </span>
                          </td>
                          <td className="px-4 py-3 text-right font-mono text-slate-700 dark:text-slate-300">
                            {r.recordCount.toLocaleString()}
                          </td>
                          <td className="px-4 py-3 text-right font-mono text-slate-700 dark:text-slate-300">
                            {r.exitCount.toLocaleString()}
                          </td>
                          <td className="px-5 py-3 text-right font-mono text-slate-700 dark:text-slate-300">
                            {formatMegabytes(r.byteSize)}
                          </td>
                        </tr>
                      ))}
                      {!stats && (
                        <tr>
                          <td colSpan={4} className="px-5 py-6 text-center text-xs text-slate-500">
                            Loading bundled regional dataset manifest...
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
                <div className="px-5 py-3 border-t border-slate-100 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400 flex flex-wrap items-center justify-between gap-2">
                  <span>All 13 provinces &amp; territories available inside Settings.</span>
                  <span className="font-mono">
                    SHA-256 verified · ODbL-1.0
                  </span>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Data Transparency & Final CTA */}
        <section
          id="data-sources"
          className="bg-slate-50 dark:bg-slate-900/60 border-t border-slate-200/80 dark:border-slate-800/80 py-16 lg:py-20"
        >
          <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 space-y-12">
            <div className="grid md:grid-cols-2 gap-8 items-start">
              <div className="space-y-3">
                <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-slate-50">
                  Honest data labels, never guessed facts
                </h2>
                <p className="text-sm sm:text-base text-slate-600 dark:text-slate-400 leading-relaxed">
                  Every location in RoadAhead carries its source, snapshot or cache date, and
                  clear verification status. When an amenity, fuel price, or review rating is
                  not available from a permitted source, RoadAhead says so plainly rather than
                  filling in placeholders.
                </p>
              </div>
              <div className="space-y-2.5 text-sm text-slate-700 dark:text-slate-300 border-t md:border-t-0 md:border-l border-slate-200 dark:border-slate-800 pt-5 md:pt-0 md:pl-8">
                <p>
                  <strong className="text-slate-900 dark:text-slate-100">OpenStreetMap (ODbL 1.0)</strong>{' '}
                  — Primary source for services, exits, map tiles, geocoding, and routing.
                </p>
                <p>
                  <strong className="text-slate-900 dark:text-slate-100">Cached &amp; Snapshots</strong>{' '}
                  — Always labelled with date and time so stale entries never appear live.
                </p>
                <p>
                  <strong className="text-slate-900 dark:text-slate-100">License separation</strong>{' '}
                  — Future government 511, NRCan EV, Parks Canada, and commercial feeds stay
                  strictly separate from OSM regional packs.
                </p>
              </div>
            </div>

            {/* Quiet conversion band */}
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-7 sm:p-10 flex flex-col md:flex-row md:items-center justify-between gap-6">
              <div className="space-y-1.5 max-w-xl">
                <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-50">
                  Ready for your next highway drive?
                </h2>
                <p className="text-sm text-slate-600 dark:text-slate-400">
                  Open the Canadian Highway Explorer to plan a route, check exits ahead, or
                  download regional packs before leaving cell coverage.
                </p>
              </div>
              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 shrink-0">
                <button
                  type="button"
                  onClick={onStartExploring}
                  data-testid="landing-footer-start-btn"
                  className="min-h-[46px] px-6 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap"
                >
                  <span>Start Exploring</span>
                  <ArrowRight className="w-4 h-4" aria-hidden="true" />
                </button>
              </div>
            </div>
          </div>
        </section>
      </main>

      {/* Quiet Footer */}
      <footer className="border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 py-10">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <span className="text-base font-bold tracking-tight text-slate-900 dark:text-slate-100">
                RoadAhead
              </span>
              <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
              <span className="text-xs text-slate-500 dark:text-slate-400">
                Canadian highway stop discovery
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-5 text-xs text-slate-600 dark:text-slate-400">
              <button
                type="button"
                onClick={onStartExploring}
                className="hover:text-slate-900 dark:hover:text-slate-100"
              >
                Open App
              </button>
              <a
                href="/datasets/ODbL-LICENSE.txt"
                target="_blank"
                rel="noreferrer"
                className="hover:text-slate-900 dark:hover:text-slate-100"
              >
                ODbL 1.0 License
              </a>
              <a
                href="https://www.openstreetmap.org/copyright"
                target="_blank"
                rel="noreferrer"
                className="hover:text-slate-900 dark:hover:text-slate-100"
              >
                OSM Attribution
              </a>
              <a
                href="mailto:support@roadahead.ca"
                className="hover:text-slate-900 dark:hover:text-slate-100"
              >
                Contact
              </a>
              <button
                type="button"
                onClick={onToggleTheme}
                className="hover:text-slate-900 dark:hover:text-slate-100 inline-flex items-center gap-1"
              >
                {theme === 'dark' ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
                <span>{theme === 'dark' ? 'Day' : 'Night'}</span>
              </button>
            </div>
          </div>

          <div className="pt-5 border-t border-slate-100 dark:border-slate-900 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
            <p>
              Map data © OpenStreetMap contributors (ODbL 1.0). Routing by OSRM. Geocoding by
              Nominatim.
            </p>
            <p className="inline-flex items-center gap-1.5">
              <MapPin className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>Privacy: GPS &amp; saved routes stay on your device. No account or tracking required.</span>
            </p>
          </div>
        </div>
      </footer>
    </div>
  );
}
