import {
  ArrowRight,
  Bath,
  BedDouble,
  Check,
  Compass,
  Database,
  Fuel,
  MapPin,
  Menu,
  Moon,
  Route,
  Sun,
  Trees,
  Truck,
  Utensils,
  Wifi,
  WifiOff,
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
  RegionalDatasetManifest,
  RouteData,
  UserLocationState,
} from '../../types/roadahead';
import { resolveLandingManifestStats } from '../../services/datasets/nationalTotals';
import { haversineDistanceKm } from '../../services/geoUtils';
import { CanadaMap } from '../map/CanadaMap';

const HERO_HIGHWAY_IMG = '/src/assets/images/hero_canadian_highway_1797651142261.jpg';
const SCENIC_VIEWPOINT_IMG = '/src/assets/images/stop_scenic_viewpoint_1798686785150.jpg';
const ROADSIDE_CAFE_IMG = '/src/assets/images/stop_roadside_cafe_1798686800651.jpg';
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

const NAV_LINKS = [
  { href: '#discover', label: 'Discover' },
  { href: '#corridor', label: 'Corridors' },
  { href: '#offline-data', label: 'Offline' },
  { href: '#data-sources', label: 'Data' },
] as const;

const FEATURED_CORRIDOR_IDS = [
  'bc-vancouver-kamloops',
  'ab-calgary-banff',
  'qc-montreal-quebec',
  'ns-nb-halifax-moncton',
  'on-sudbury-ssm',
] as const;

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
        className={`${className} bg-gradient-to-br from-[#0B1224] via-[#132040] to-[#1E3A8A] flex flex-col items-center justify-center p-8 text-center text-white`}
        role="img"
        aria-label={alt}
      >
        <Compass className="w-8 h-8 text-[#60A5FA] mb-3" aria-hidden="true" />
        <p className="text-sm font-semibold">{fallbackTitle}</p>
        <p className="text-xs text-[#CBD5E1] mt-1 max-w-xs">{fallbackSubtitle}</p>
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
  const featuredPresets = useMemo(() => {
    const byId = new Map(PAN_CANADIAN_CORRIDOR_PRESETS.map((p) => [p.id, p]));
    return FEATURED_CORRIDOR_IDS.map((id) => byId.get(id)).filter(
      (p): p is CorridorPreset => Boolean(p)
    );
  }, []);

  const [selectedPresetId, setSelectedPresetId] = useState<string>(
    () =>
      PAN_CANADIAN_CORRIDOR_PRESETS.find((p) => p.id === FEATURED_CORRIDOR_IDS[0])?.id ?? ''
  );

  // Read the bundled regional dataset manifest (no external network requests)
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

  const stats = useMemo(() => resolveLandingManifestStats(manifest), [manifest]);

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

  const previewMapZoom = selectedPreset?.id === 'ab-calgary-banff' ? 8 : 6;

  // Endpoint-only preview overlay from real PAN_CANADIAN_CORRIDOR_PRESETS coordinates
  const previewRoute = useMemo<RouteData | null>(() => {
    if (!selectedPreset) return null;
    return {
      id: `landing-preview-${selectedPreset.id}`,
      origin: {
        id: `preview-origin-${selectedPreset.id}`,
        displayName: selectedPreset.originName,
        shortName: selectedPreset.originName,
        provinceCode: selectedPreset.originProvince,
        coordinates: selectedPreset.originCoords,
        source: 'regional_hub',
      },
      destination: {
        id: `preview-dest-${selectedPreset.id}`,
        displayName: selectedPreset.destinationName,
        shortName: selectedPreset.destinationName,
        provinceCode: selectedPreset.destinationProvince,
        coordinates: selectedPreset.destinationCoords,
        source: 'regional_hub',
      },
      distanceKm: haversineDistanceKm(
        selectedPreset.originCoords,
        selectedPreset.destinationCoords
      ),
      durationMinutes: 0,
      geometry: [selectedPreset.originCoords, selectedPreset.destinationCoords],
      highwayCorridors: [selectedPreset.highwayLabel],
      steps: [],
      sourceLabel: 'Corridor endpoints preview',
      fetchedAt: '',
    };
  }, [selectedPreset]);

  return (
    <div className="min-h-dvh bg-[var(--ra-canvas)] text-[var(--ra-ink)]">
      {/* Strict 3-zone sticky top bar */}
      <header className="sticky top-0 z-50 bg-[var(--ra-canvas)]/92 backdrop-blur-md border-b border-[var(--ra-border)]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-10 h-16 flex items-center justify-between gap-2 sm:gap-8">
          <a
            href="#top"
            className="inline-flex items-center gap-2 sm:gap-2.5 text-base sm:text-lg font-bold tracking-tight text-[var(--ra-ink)] whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ra-forest)] rounded-lg"
          >
            <span className="w-7 h-7 sm:w-8 sm:h-8 rounded-lg bg-[#0B1224] dark:bg-[#2563EB] text-white inline-flex items-center justify-center shrink-0">
              <Compass className="w-4 h-4" strokeWidth={2.1} aria-hidden="true" />
            </span>
            <span>RoadAhead</span>
          </a>

          <nav
            aria-label="Landing navigation"
            className="hidden md:flex items-center gap-8 text-sm font-medium text-[var(--ra-ink-muted)]"
          >
            {NAV_LINKS.map((item) => (
              <a
                key={item.href}
                href={item.href}
                className="hover:text-[var(--ra-ink)] transition-colors whitespace-nowrap shrink-0 underline-offset-8 hover:underline decoration-[var(--ra-forest)]"
              >
                {item.label}
              </a>
            ))}
          </nav>

          <div className="flex items-center gap-1 sm:gap-2 shrink-0">
            <button
              type="button"
              onClick={onStartExploring}
              data-testid="landing-nav-start-btn"
              aria-label="Start Exploring"
              className="min-h-[40px] px-3 sm:px-5 py-2 rounded-lg bg-[var(--ra-forest)] hover:bg-[var(--ra-forest-hover)] text-white text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ra-forest)] focus-visible:ring-offset-2"
            >
              <span className="min-[360px]:hidden">Explore</span>
              <span className="hidden min-[360px]:inline">Start Exploring</span>
            </button>
            <button
              type="button"
              onClick={() => setMobileMenuOpen((v) => !v)}
              aria-label={mobileMenuOpen ? 'Close navigation menu' : 'Open navigation menu'}
              aria-expanded={mobileMenuOpen}
              className="md:hidden min-w-[44px] min-h-[44px] rounded-lg flex items-center justify-center text-[var(--ra-ink)] hover:bg-[var(--ra-sage)]"
            >
              {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </button>
          </div>
        </div>

        {mobileMenuOpen && (
          <nav
            aria-label="Mobile navigation"
            className="md:hidden border-t border-[var(--ra-border)] bg-[var(--ra-canvas)] px-4 py-3 flex flex-col gap-1"
          >
            {NAV_LINKS.map((item) => (
              <a
                key={item.href}
                href={item.href}
                onClick={() => setMobileMenuOpen(false)}
                className="min-h-[44px] px-2 flex items-center text-sm font-medium text-[var(--ra-ink)] hover:text-[var(--ra-forest-text)]"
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
              className="min-h-[44px] px-2 flex items-center gap-2 text-sm font-medium text-[var(--ra-ink-muted)] text-left"
            >
              {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
              <span>{theme === 'dark' ? 'Switch to Light Mode' : 'Switch to Night Driving Mode'}</span>
            </button>
          </nav>
        )}
      </header>

      <main id="top">
        {/* 1. Full-Bleed Editorial Travel Hero */}
        <section className="relative w-full min-h-[540px] sm:min-h-[600px] lg:min-h-[660px] flex items-end overflow-hidden bg-[#0B1224]">
          <ImageWithFallback
            src={HERO_HIGHWAY_IMG}
            alt="Canadian divided highway curving through pine forests toward snow-dusted mountain peaks at golden hour"
            className="absolute inset-0 w-full h-full object-cover object-center"
            fallbackTitle="Across Canada's Highways"
            fallbackSubtitle="From mountain passes and lakefronts to quiet roadside stops"
          />
          {/* Measured deep-navy atmospheric scrim for crisp WCAG AA legibility */}
          <div
            aria-hidden="true"
            className="absolute inset-0 bg-gradient-to-t from-[#070C18]/92 via-[#0B1224]/55 to-[#0B1224]/18"
          />
          <div
            aria-hidden="true"
            className="absolute inset-0 bg-gradient-to-r from-[#070C18]/80 via-[#0B1224]/30 to-transparent"
          />

          <div className="relative z-10 w-full max-w-7xl mx-auto px-4 sm:px-6 lg:px-10 pt-24 pb-12 sm:pb-16 lg:pb-20">
            <div className="max-w-3xl space-y-6">
              <p className="text-xs sm:text-sm font-medium text-[#BFDBFE] tracking-wide">
                Travel discovery across Canada · 10 provinces &amp; 3 territories
              </p>

              <h1
                className="font-display font-medium text-white leading-[1.03] tracking-tight"
                style={{
                  fontSize: 'clamp(2.55rem, 5.4vw, 4.75rem)',
                  textWrap: 'balance',
                }}
              >
                Find the right place to{' '}
                <span className="font-display italic font-normal text-[#60A5FA]">
                  stop
                </span>{' '}
                on your journey.
              </h1>

              <p className="text-base sm:text-lg text-[#E2E8F0] leading-relaxed max-w-xl">
                Turn-by-turn navigation gets you from A to B. RoadAhead reveals the worthwhile
                roadside stops in between — fuel, EV charging, rest areas, washrooms, food
                stops, hotels, and truck stops — before you pass the exit.
              </p>

              <div className="flex flex-col sm:flex-row sm:items-center gap-3 pt-2">
                <button
                  type="button"
                  onClick={onStartExploring}
                  data-testid="landing-hero-start-btn"
                  className="min-h-[50px] px-7 py-3 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-sm font-semibold inline-flex items-center justify-center gap-2.5 transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#60A5FA] focus-visible:ring-offset-2 focus-visible:ring-offset-[#0B1224]"
                >
                  <span>Start Exploring</span>
                  <ArrowRight className="w-4 h-4" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={onOpenRoutePlanner}
                  data-testid="landing-hero-plan-btn"
                  className="min-h-[50px] px-6 py-3 rounded-lg border border-white/30 bg-[#0B1224]/45 hover:bg-white/15 backdrop-blur-sm text-white text-sm font-semibold inline-flex items-center justify-center gap-2.5 transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
                >
                  <Route className="w-4 h-4 text-[#93C5FD]" aria-hidden="true" />
                  <span>Plan a Route</span>
                </button>
              </div>

              <p className="text-xs text-[#CBD5E1] pt-1">
                No sign-in required · Optional Google account · OpenStreetMap (ODbL 1.0)
              </p>
            </div>
          </div>
        </section>

        {/* 2. Open Unboxed Proof Ledger (no bordered KPI boxes) */}
        <section aria-label="Bundled dataset coverage" className="bg-[var(--ra-canvas)] border-b border-[var(--ra-border)]">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-10 py-10 sm:py-12 grid grid-cols-2 lg:grid-cols-4 gap-y-8 gap-x-8 lg:divide-x divide-[var(--ra-border-soft)]">
            <div className="lg:pr-6">
              <p className="font-display text-3xl sm:text-4xl font-medium tabular-nums text-[var(--ra-ink)]">
                {stats ? stats.totalServices.toLocaleString() : '96,277'}
              </p>
              <p className="text-xs sm:text-sm text-[var(--ra-ink-muted)] mt-1.5 leading-snug">
                Mapped roadside services across 7 bundled categories
              </p>
            </div>
            <div className="lg:px-8">
              <p className="font-display text-3xl sm:text-4xl font-medium tabular-nums text-[var(--ra-ink)]">
                {stats ? stats.totalExits.toLocaleString() : '6,748'}
              </p>
              <p className="text-xs sm:text-sm text-[var(--ra-ink-muted)] mt-1.5 leading-snug">
                Canadian highway exits &amp; interchanges
              </p>
            </div>
            <div className="lg:px-8">
              <p className="font-display text-3xl sm:text-4xl font-medium tabular-nums text-[var(--ra-ink)]">
                {stats ? `${stats.regionCount} / 13` : '13 / 13'}
              </p>
              <p className="text-xs sm:text-sm text-[var(--ra-ink-muted)] mt-1.5 leading-snug">
                Provinces &amp; territories in offline packs
              </p>
            </div>
            <div className="lg:pl-8">
              <p className="font-display text-3xl sm:text-4xl font-medium tabular-nums text-[var(--ra-ink)]">
                {stats ? formatMegabytes(stats.totalBytes) : '8.6 MB'}
              </p>
              <p className="text-xs sm:text-sm text-[var(--ra-ink-muted)] mt-1.5 leading-snug">
                Total offline archive ({stats?.latestSnapshot ?? '2026-12-18'})
              </p>
            </div>
          </div>
        </section>

        {/* 3. Editorial Alternating Travel Spreads (zero SaaS card boxes!) */}
        <section id="discover" className="bg-[var(--ra-canvas)] py-20 lg:py-28">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-10 space-y-20 lg:space-y-28">
            {/* Section Opening Statement */}
            <div className="grid lg:grid-cols-12 gap-6 lg:gap-12 items-end pb-10 border-b border-[var(--ra-border)]">
              <div className="lg:col-span-7 space-y-3">
                <p className="text-xs font-semibold text-[var(--ra-forest-text)] tracking-wide">
                  What makes a journey memorable
                </p>
                <h2
                  className="font-display text-3xl sm:text-5xl font-medium text-[var(--ra-ink)] leading-[1.08] tracking-tight"
                  style={{ textWrap: 'balance' }}
                >
                  Worthwhile stops, not just{' '}
                  <span className="editorial-accent">pins</span> on a map.
                </h2>
              </div>
              <div className="lg:col-span-5">
                <p className="text-sm sm:text-base text-[var(--ra-ink-muted)] leading-relaxed">
                  Every category below reflects what RoadAhead actually loads today — seven
                  essential roadside categories ship in our regional datasets, while nine
                  outdoor and scenic categories are planned but not yet ingested.
                </p>
              </div>
            </div>

            {/* Spread 1: Scenic & Outdoor (Large Photo Left, Editorial Text Right) */}
            <div className="grid lg:grid-cols-12 gap-8 lg:gap-14 items-center">
              <div className="lg:col-span-7">
                <div className="aspect-[4/3] sm:aspect-[16/10] w-full overflow-hidden rounded-2xl bg-[var(--ra-sage)]">
                  <ImageWithFallback
                    src={SCENIC_VIEWPOINT_IMG}
                    alt="Wooden roadside viewpoint overlooking a turquoise Canadian glacial lake, pine forest, shoreline beach, and picnic table"
                    className="w-full h-full object-cover object-center"
                    fallbackTitle="Scenic Viewpoints, Beaches & Parks"
                    fallbackSubtitle="Planned outdoor stop categories not yet included in current datasets"
                  />
                </div>
              </div>
              <div className="lg:col-span-5 space-y-5">
                <p className="text-xs font-medium text-[var(--ra-ink-subtle)]">
                  01 · Roadmap · Not yet in datasets or live queries
                </p>
                <h3
                  className="font-display text-2xl sm:text-4xl font-medium text-[var(--ra-ink)] leading-[1.12]"
                  style={{ textWrap: 'balance' }}
                >
                  Scenic viewpoints, beaches &amp; parks
                </h3>
                <p className="text-sm sm:text-base text-[var(--ra-ink-muted)] leading-relaxed">
                  Canada&apos;s best stops are often a quiet glacial overlook or a shoreline
                  picnic table. Definitions for nine outdoor categories — viewpoints, beaches,
                  parks, attractions, picnic sites, campsites, drinking water, showers, and
                  playgrounds — exist in the app interface, but data ingestion is not yet
                  active in our regional packs or live Overpass queries.
                </p>
                <p className="text-xs text-[var(--ra-ink-subtle)] pt-2 border-t border-[var(--ra-border-soft)]">
                  Shown here honestly as planned scope — never populated with placeholder places.
                </p>
              </div>
            </div>

            {/* Spread 2: Food Stops (Editorial Text Left, Large Photo Right) */}
            <div className="grid lg:grid-cols-12 gap-8 lg:gap-14 items-center">
              <div className="lg:col-span-5 space-y-5 order-2 lg:order-1">
                <p className="text-xs font-medium text-[var(--ra-forest-text)]">
                  02 · Included in offline packs
                </p>
                <h3
                  className="font-display text-2xl sm:text-4xl font-medium text-[var(--ra-ink)] leading-[1.12]"
                  style={{ textWrap: 'balance' }}
                >
                  Food stops &amp; roadside dining
                </h3>
                <p className="text-sm sm:text-base text-[var(--ra-ink-muted)] leading-relaxed">
                  Skip guessing at the next cloverleaf. Browse mapped restaurants and quick
                  stops near upcoming highway exits directly from your downloaded provincial
                  snapshot — filtered by distance ahead and detour effort.
                </p>
                <div className="pt-3 border-t border-[var(--ra-border-soft)] flex items-baseline gap-3">
                  <Utensils className="w-4 h-4 text-[#C2410C] dark:text-[#FDBA74] shrink-0 translate-y-0.5" aria-hidden="true" />
                  <span className="font-mono tabular-nums text-lg font-semibold text-[var(--ra-ink)]">
                    {stats ? stats.byCategory.restaurant.toLocaleString() : '56,049'}
                  </span>
                  <span className="text-xs text-[var(--ra-ink-subtle)]">
                    mapped food stops nationwide
                  </span>
                </div>
              </div>
              <div className="lg:col-span-7 order-1 lg:order-2">
                <div className="aspect-[4/3] sm:aspect-[16/10] w-full overflow-hidden rounded-2xl bg-[var(--ra-sage)]">
                  <ImageWithFallback
                    src={ROADSIDE_CAFE_IMG}
                    alt="Wooden roadside bakery and coffee patio nestled beside evergreens along a mountain highway in Canada"
                    className="w-full h-full object-cover object-center"
                    fallbackTitle="Food Stops & Restaurants"
                    fallbackSubtitle="Mapped restaurants and fast-food stops near highway exits"
                  />
                </div>
              </div>
            </div>

            {/* Spread 3: EV Charging & Rest Areas (Large Photo Left, Editorial Text Right) */}
            <div className="grid lg:grid-cols-12 gap-8 lg:gap-14 items-center">
              <div className="lg:col-span-7">
                <div className="aspect-[4/3] sm:aspect-[16/10] w-full overflow-hidden rounded-2xl bg-[var(--ra-sage)]">
                  <ImageWithFallback
                    src={EV_REST_IMG}
                    alt="EV fast charging stalls and timber rest pavilion surrounded by fir trees in Canada"
                    className="w-full h-full object-cover object-center"
                    fallbackTitle="EV Charging & Rest Areas"
                    fallbackSubtitle="Charging stations and quiet highway rest stops"
                  />
                </div>
              </div>
              <div className="lg:col-span-5 space-y-5">
                <p className="text-xs font-medium text-[var(--ra-forest-text)]">
                  03 · Included in offline packs
                </p>
                <h3
                  className="font-display text-2xl sm:text-4xl font-medium text-[var(--ra-ink)] leading-[1.12]"
                  style={{ textWrap: 'balance' }}
                >
                  EV charging &amp; quiet rest areas
                </h3>
                <p className="text-sm sm:text-base text-[var(--ra-ink-muted)] leading-relaxed">
                  Spot charging stations with connector types, stall counts, and power ratings
                  where mapped in OpenStreetMap — paired with highway rest areas for an easy
                  stretch break between long stretches.
                </p>
                <div className="pt-3 border-t border-[var(--ra-border-soft)] flex flex-wrap items-center gap-x-6 gap-y-2">
                  <div className="flex items-baseline gap-2">
                    <Zap className="w-4 h-4 text-[var(--ra-forest-text)] shrink-0 translate-y-0.5" aria-hidden="true" />
                    <span className="font-mono tabular-nums text-lg font-semibold text-[var(--ra-ink)]">
                      {stats ? stats.byCategory.ev.toLocaleString() : '4,138'}
                    </span>
                    <span className="text-xs text-[var(--ra-ink-subtle)]">EV stations</span>
                  </div>
                  <div className="flex items-baseline gap-2">
                    <Trees className="w-4 h-4 text-[var(--ra-forest-text)] shrink-0 translate-y-0.5" aria-hidden="true" />
                    <span className="font-mono tabular-nums text-lg font-semibold text-[var(--ra-ink)]">
                      {stats ? stats.byCategory.restArea.toLocaleString() : '1,280'}
                    </span>
                    <span className="text-xs text-[var(--ra-ink-subtle)]">rest areas</span>
                  </div>
                </div>
              </div>
            </div>

            {/* Open 4-Column Practical Services Ledger (no boxed cards!) */}
            <div className="pt-12 border-t border-[var(--ra-border)] space-y-8">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h3 className="font-display text-2xl font-medium text-[var(--ra-ink)]">
                  Plus every roadside essential in offline packs
                </h3>
                <span className="text-xs text-[var(--ra-ink-subtle)]">
                  Counts from latest bundled snapshot ({stats?.latestSnapshot ?? '2026-12-18'})
                </span>
              </div>

              <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-8 lg:gap-10">
                <div className="pt-5 border-t border-[var(--ra-border-soft)] space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <Fuel className="w-4 h-4 text-[var(--ra-forest-text)]" aria-hidden="true" />
                    <span className="font-mono tabular-nums text-sm font-semibold text-[var(--ra-ink)]">
                      {stats ? stats.byCategory.fuel.toLocaleString() : '12,370'}
                    </span>
                  </div>
                  <h4 className="text-base font-semibold text-[var(--ra-ink)]">Fuel Stations</h4>
                  <p className="text-sm text-[var(--ra-ink-muted)] leading-relaxed">
                    Gas and diesel stops mapped before remote stretches. Pump prices are never
                    guessed.
                  </p>
                </div>

                <div className="pt-5 border-t border-[var(--ra-border-soft)] space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <Bath className="w-4 h-4 text-[#334155] dark:text-[#CBD5E1]" aria-hidden="true" />
                    <span className="font-mono tabular-nums text-sm font-semibold text-[var(--ra-ink)]">
                      {stats ? stats.byCategory.washroom.toLocaleString() : '15,284'}
                    </span>
                  </div>
                  <h4 className="text-base font-semibold text-[var(--ra-ink)]">Washrooms</h4>
                  <p className="text-sm text-[var(--ra-ink-muted)] leading-relaxed">
                    Public washrooms plus stops tagged with toilets, accessibility, and hours
                    where mapped.
                  </p>
                </div>

                <div className="pt-5 border-t border-[var(--ra-border-soft)] space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <BedDouble className="w-4 h-4 text-[#1E3A8A] dark:text-[#93C5FD]" aria-hidden="true" />
                    <span className="font-mono tabular-nums text-sm font-semibold text-[var(--ra-ink)]">
                      {stats ? stats.byCategory.hotel.toLocaleString() : '6,949'}
                    </span>
                  </div>
                  <h4 className="text-base font-semibold text-[var(--ra-ink)]">Accommodation</h4>
                  <p className="text-sm text-[var(--ra-ink-muted)] leading-relaxed">
                    Hotels and motels near highways for multi-day trips, late arrivals, or
                    weather stops.
                  </p>
                </div>

                <div className="pt-5 border-t border-[var(--ra-border-soft)] space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <Truck className="w-4 h-4 text-[#0F172A] dark:text-[#94A3B8]" aria-hidden="true" />
                    <span className="font-mono tabular-nums text-sm font-semibold text-[var(--ra-ink)]">
                      {stats ? stats.byCategory.truckStop.toLocaleString() : '207'}
                    </span>
                  </div>
                  <h4 className="text-base font-semibold text-[var(--ra-ink)]">Truck Stops</h4>
                  <p className="text-sm text-[var(--ra-ink-muted)] leading-relaxed">
                    Highway service plazas and commercial vehicle stops with diesel and parking
                    details when tagged.
                  </p>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* 4. Deep-Navy Signature Corridor Experience */}
        <section id="corridor" className="bg-[#0B1224] dark:bg-[#070C18] text-white py-20 lg:py-28">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-10 space-y-10">
            <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-6">
              <div className="space-y-3 max-w-2xl">
                <p className="text-xs font-medium text-[#93C5FD] tracking-wide">
                  Corridor-first route planning
                </p>
                <h2
                  className="font-display text-3xl sm:text-5xl font-medium text-white leading-[1.08] tracking-tight"
                  style={{ textWrap: 'balance' }}
                >
                  Built around your{' '}
                  <span className="font-display italic font-normal text-[#60A5FA]">
                    route,
                  </span>{' '}
                  not a crowded city map.
                </h2>
                <p className="text-sm sm:text-base text-[#B8C4D8] leading-relaxed">
                  Pick a corridor and choose a 5, 15, or 30 km search width. RoadAhead groups
                  what&apos;s ahead into direct highway stops, exit-adjacent stops, and
                  optional detours.
                </p>
              </div>
              {selectedPreset && (
                <button
                  type="button"
                  onClick={() => onLaunchCorridor(selectedPreset)}
                  data-testid="landing-launch-corridor-btn"
                  className="w-full sm:w-auto max-w-full min-h-[48px] px-6 py-3 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors whitespace-normal text-center leading-snug self-start lg:self-auto"
                >
                  <span>Open {selectedPreset.title}</span>
                  <ArrowRight className="w-4 h-4 shrink-0" aria-hidden="true" />
                </button>
              )}
            </div>

            {/* Clean Underline Corridor Tab Strip (no pill buttons) */}
            <div
              role="group"
              aria-label="Preview Canadian highway corridors"
              className="flex items-center gap-6 overflow-x-auto no-scrollbar border-b border-[#253454]"
            >
              {featuredPresets.map((preset) => {
                const isSelected = preset.id === selectedPreset?.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => setSelectedPresetId(preset.id)}
                    className={`min-h-[48px] pb-3 pt-2 text-sm font-medium whitespace-nowrap shrink-0 border-b-2 transition-colors -mb-px ${
                      isSelected
                        ? 'border-[#60A5FA] text-white'
                        : 'border-transparent text-[#95A5BF] hover:text-white'
                    }`}
                  >
                    {preset.title}
                  </button>
                );
              })}
            </div>

            {/* Full-Width Interactive Map Showcase */}
            <div className="rounded-2xl overflow-hidden border border-[#253454] bg-[#111A30] shadow-2xl">
              <div className="h-[340px] sm:h-[460px] w-full relative">
                <CanadaMap
                  center={previewMapCenter}
                  zoom={previewMapZoom}
                  locations={[]}
                  exits={[]}
                  showExits={false}
                  selectedLocationId={null}
                  activeRoute={previewRoute}
                  userLocation={IDLE_USER_LOCATION}
                  onSelectLocation={() => {}}
                  onRequestUserLocation={onStartExploring}
                  onResetCanadaView={() => setSelectedPresetId(featuredPresets[0]?.id ?? '')}
                />
              </div>
              <div className="px-5 py-4 border-t border-[#253454] flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-[#B8C4D8]">
                <span className="font-medium text-white">
                  {selectedPreset
                    ? `${selectedPreset.title} · ${selectedPreset.highwayLabel} · ${selectedPreset.provinceLabel}`
                    : 'Canadian highway network'}
                </span>
                <span>
                  Direct endpoint preview · Open corridor to calculate driving route &amp; load stops
                </span>
              </div>
            </div>
          </div>
        </section>

        {/* 5. Open 3-Step Editorial How It Works */}
        <section
          id="how-it-works"
          className="bg-[var(--ra-sage)] border-b border-[var(--ra-border)] py-20 lg:py-24"
        >
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-10">
            <div className="max-w-2xl space-y-3 mb-14">
              <h2
                className="font-display text-3xl sm:text-4xl font-medium text-[var(--ra-ink)] leading-[1.12]"
                style={{ textWrap: 'balance' }}
              >
                Built for calm planning before you{' '}
                <span className="editorial-accent">head out</span>
              </h2>
              <p className="text-sm sm:text-base text-[var(--ra-ink-muted)] leading-relaxed">
                Start browsing immediately as a guest — no signup wall before seeing the map.
              </p>
            </div>

            <div className="grid md:grid-cols-3 gap-10 lg:gap-14">
              <div className="pt-6 border-t border-[var(--ra-border)] space-y-3">
                <p className="font-display text-3xl text-[var(--ra-forest-text)] tabular-nums">
                  01
                </p>
                <h3 className="text-lg font-semibold text-[var(--ra-ink)]">
                  Pick your journey
                </h3>
                <p className="text-sm text-[var(--ra-ink-muted)] leading-relaxed">
                  Enter an origin and destination anywhere in Canada, choose a classic highway
                  corridor, or explore near your location with a 5, 15, or 30 km search width.
                </p>
              </div>

              <div className="pt-6 border-t border-[var(--ra-border)] space-y-3">
                <p className="font-display text-3xl text-[var(--ra-forest-text)] tabular-nums">
                  02
                </p>
                <h3 className="text-lg font-semibold text-[var(--ra-ink)]">
                  See what&apos;s ahead
                </h3>
                <p className="text-sm text-[var(--ra-ink-muted)] leading-relaxed">
                  Browse fuel, EV charging, washrooms, rest areas, hotels, truck stops, and
                  food stops from regional packs, with optional live Overpass refresh and
                  spoken cues in foreground Live Journey mode.
                </p>
              </div>

              <div className="pt-6 border-t border-[var(--ra-border)] space-y-3">
                <p className="font-display text-3xl text-[var(--ra-forest-text)] tabular-nums">
                  03
                </p>
                <h3 className="text-lg font-semibold text-[var(--ra-ink)]">
                  Save for low signal
                </h3>
                <p className="text-sm text-[var(--ra-ink-muted)] leading-relaxed">
                  Bookmark stops and routes on your device, and download provincial packs for
                  quick lookups when highway reception fades. Install as a lightweight web app
                  from your browser.
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* 6. Honest Offline vs. Online + Regional Pack Table */}
        <section id="offline-data" className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-10 py-20 lg:py-28">
          <div className="grid lg:grid-cols-12 gap-12 lg:gap-16 items-start">
            <div className="lg:col-span-6 min-w-0 space-y-8">
              <div className="space-y-3">
                <h2
                  className="font-display text-3xl sm:text-4xl font-medium text-[var(--ra-ink)] leading-[1.12]"
                  style={{ textWrap: 'balance' }}
                >
                  Clear about what works{' '}
                  <span className="editorial-accent">offline</span>
                </h2>
                <p className="text-sm sm:text-base text-[var(--ra-ink-muted)] leading-relaxed">
                  RoadAhead helps you prepare for stretches with patchy cell service — without
                  pretending every live web feature runs without a connection.
                </p>
              </div>

              <div className="grid sm:grid-cols-2 gap-8 pt-2">
                <div className="space-y-3.5">
                  <p className="text-xs font-semibold text-[var(--ra-forest-text)] inline-flex items-center gap-1.5">
                    <WifiOff className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Offline after pack download</span>
                  </p>
                  <ul className="space-y-3 text-sm text-[var(--ra-ink)]">
                    <li className="flex items-start gap-2.5">
                      <Check className="w-4 h-4 text-[var(--ra-forest-text)] shrink-0 mt-0.5" aria-hidden="true" />
                      <span>7 bundled service categories &amp; highway exits inside downloaded provinces</span>
                    </li>
                    <li className="flex items-start gap-2.5">
                      <Check className="w-4 h-4 text-[var(--ra-forest-text)] shrink-0 mt-0.5" aria-hidden="true" />
                      <span>Saved stops, saved routes, and previously cached map tiles</span>
                    </li>
                    <li className="flex items-start gap-2.5">
                      <Check className="w-4 h-4 text-[var(--ra-forest-text)] shrink-0 mt-0.5" aria-hidden="true" />
                      <span>Installed app shell via service worker</span>
                    </li>
                  </ul>
                </div>

                <div className="space-y-3.5">
                  <p className="text-xs font-semibold text-[var(--ra-ink)] inline-flex items-center gap-1.5">
                    <Wifi className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Requires internet</span>
                  </p>
                  <ul className="space-y-3 text-sm text-[var(--ra-ink-muted)]">
                    <li className="flex items-start gap-2.5">
                      <span className="mt-2 w-1.5 h-1.5 rounded-full bg-[var(--ra-ink-subtle)] shrink-0" aria-hidden="true" />
                      <span>New route calculations &amp; place search (OSRM &amp; Nominatim)</span>
                    </li>
                    <li className="flex items-start gap-2.5">
                      <span className="mt-2 w-1.5 h-1.5 rounded-full bg-[var(--ra-ink-subtle)] shrink-0" aria-hidden="true" />
                      <span>Live Overpass refresh for core highway categories &amp; exits</span>
                    </li>
                    <li className="flex items-start gap-2.5">
                      <span className="mt-2 w-1.5 h-1.5 rounded-full bg-[var(--ra-ink-subtle)] shrink-0" aria-hidden="true" />
                      <span>Uncached map tiles &amp; optional Google account sign-in</span>
                    </li>
                  </ul>
                </div>
              </div>

              <p className="text-xs text-[var(--ra-ink-subtle)] leading-relaxed border-t border-[var(--ra-border-soft)] pt-5">
                Regional packs are gzip-compressed, verified with SHA-256 checksums, and stored
                locally in IndexedDB. Mobile browsers pause live GPS tracking when backgrounded
                or locked.
              </p>

              <button
                type="button"
                onClick={onOpenOfflineSettings}
                className="min-h-[44px] px-5 rounded-lg border border-[var(--ra-border)] bg-[var(--ra-surface)] hover:bg-[var(--ra-sage)] text-sm font-semibold text-[var(--ra-ink)] inline-flex items-center gap-2 transition-colors"
              >
                <Database className="w-4 h-4 text-[var(--ra-forest-text)]" aria-hidden="true" />
                <span>Manage Offline Packs</span>
              </button>
            </div>

            <div className="lg:col-span-6 min-w-0">
              <div className="border-t border-[var(--ra-border)] pt-5">
                <div className="flex flex-wrap items-baseline justify-between gap-2 pb-4">
                  <h3 className="text-sm font-semibold text-[var(--ra-ink)]">
                    Sample regional pack sizes
                  </h3>
                  <span className="text-xs text-[var(--ra-ink-subtle)] font-mono tabular-nums">
                    Snapshot {stats?.latestSnapshot ?? '2026-12-18'}
                  </span>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs sm:text-sm">
                    <thead className="border-b border-[var(--ra-border)] text-xs text-[var(--ra-ink-muted)]">
                      <tr>
                        <th className="py-2.5 pr-3 font-medium">Region</th>
                        <th className="py-2.5 px-2 font-medium text-right">Services</th>
                        <th className="py-2.5 px-2 font-medium text-right">Exits</th>
                        <th className="py-2.5 pl-3 font-medium text-right">Size</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--ra-border-soft)]">
                      {(stats?.sampleRegions ?? []).map((r) => (
                        <tr key={r.regionCode}>
                          <td className="py-3.5 pr-3 font-medium text-[var(--ra-ink)]">
                            {r.regionName || r.regionCode}{' '}
                            <span className="text-xs font-mono text-[var(--ra-ink-subtle)]">
                              {r.regionCode}
                            </span>
                          </td>
                          <td className="py-3.5 px-2 text-right font-mono tabular-nums text-[var(--ra-ink-muted)]">
                            {r.recordCount.toLocaleString()}
                          </td>
                          <td className="py-3.5 px-2 text-right font-mono tabular-nums text-[var(--ra-ink-muted)]">
                            {r.exitCount.toLocaleString()}
                          </td>
                          <td className="py-3.5 pl-3 text-right font-mono tabular-nums text-[var(--ra-ink-muted)]">
                            {formatMegabytes(r.byteSize)}
                          </td>
                        </tr>
                      ))}
                      {!stats && (
                        <tr>
                          <td colSpan={4} className="py-8 text-center text-xs text-[var(--ra-ink-subtle)]">
                            Loading bundled regional dataset manifest...
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
                <div className="pt-4 mt-2 border-t border-[var(--ra-border-soft)] text-xs text-[var(--ra-ink-subtle)] flex flex-wrap items-center justify-between gap-2">
                  <span>All 13 regions available inside Settings.</span>
                  <span className="font-mono">ODbL-1.0</span>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* 7. Open Data Honesty & Closing Call to Action */}
        <section
          id="data-sources"
          className="bg-[var(--ra-sage)] border-t border-[var(--ra-border)] py-20 lg:py-24"
        >
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-10 space-y-16">
            <div className="grid md:grid-cols-2 gap-10 lg:gap-16 items-start">
              <div className="space-y-3">
                <h2
                  className="font-display text-3xl sm:text-4xl font-medium text-[var(--ra-ink)] leading-[1.12]"
                  style={{ textWrap: 'balance' }}
                >
                  Open data,{' '}
                  <span className="editorial-accent">honestly</span> labelled
                </h2>
                <p className="text-sm sm:text-base text-[var(--ra-ink-muted)] leading-relaxed">
                  Every place displays its data source and snapshot or cache date. When a
                  detail isn&apos;t mapped in OpenStreetMap, RoadAhead marks it unavailable
                  instead of guessing.
                </p>
              </div>
              <div className="space-y-4 text-sm text-[var(--ra-ink-muted)] pt-5 md:pt-0 border-t md:border-t-0 md:border-l border-[var(--ra-border)] md:pl-10">
                <p>
                  <strong className="text-[var(--ra-ink)]">OpenStreetMap (ODbL 1.0)</strong>{' '}
                  — Source for stops, exits, map tiles, geocoding (Nominatim), and routing
                  (OSRM).
                </p>
                <p>
                  <strong className="text-[var(--ra-ink)]">What&apos;s not included yet</strong>{' '}
                  — No user reviews or star ratings, no station-level fuel prices, and no live
                  provincial 511 road-closure overlays yet.
                </p>
                <p>
                  <strong className="text-[var(--ra-ink)]">Your choice on accounts</strong>{' '}
                  — Explore, plan routes, and save stops directly on your device without an
                  account. Optional Google sign-in is available whenever you want it.
                </p>
              </div>
            </div>

            <div className="rounded-2xl bg-[#0B1224] dark:bg-[#070C18] border border-[#1E2E52] text-white p-8 sm:p-14 flex flex-col md:flex-row md:items-center justify-between gap-8 shadow-xl">
              <div className="space-y-3 max-w-xl">
                <h2 className="font-display text-3xl sm:text-4xl font-medium text-white leading-[1.1]">
                  Ready to see what&apos;s along your{' '}
                  <span className="font-display italic font-normal text-[#60A5FA]">
                    route?
                  </span>
                </h2>
                <p className="text-sm sm:text-base text-[#CBD5E1] leading-relaxed">
                  Open RoadAhead right away — no sign-up required. Explore your region, plan a
                  Canadian road trip, or download packs before heading out of range.
                </p>
              </div>
              <div className="shrink-0">
                <button
                  type="button"
                  onClick={onStartExploring}
                  data-testid="landing-footer-start-btn"
                  className="w-full sm:w-auto min-h-[50px] px-7 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap"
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
      <footer className="border-t border-[var(--ra-border)] bg-[var(--ra-canvas)] py-10">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-10 space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <span className="inline-flex items-center gap-2 text-base font-bold tracking-tight text-[var(--ra-ink)]">
                <span className="w-6 h-6 rounded-md bg-[#0B1224] dark:bg-[#2563EB] text-white inline-flex items-center justify-center">
                  <Compass className="w-3.5 h-3.5" aria-hidden="true" />
                </span>
                RoadAhead
              </span>
              <span aria-hidden="true" className="text-[var(--ra-ink-subtle)]">·</span>
              <span className="text-xs text-[var(--ra-ink-subtle)]">
                Find the right place to stop on your journey
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-6 text-xs text-[var(--ra-ink-muted)]">
              <button
                type="button"
                onClick={onStartExploring}
                className="hover:text-[var(--ra-ink)]"
              >
                Open App
              </button>
              <a
                href="/datasets/ODbL-LICENSE.txt"
                target="_blank"
                rel="noreferrer"
                className="hover:text-[var(--ra-ink)]"
              >
                ODbL 1.0 License
              </a>
              <a
                href="https://www.openstreetmap.org/copyright"
                target="_blank"
                rel="noreferrer"
                className="hover:text-[var(--ra-ink)]"
              >
                OSM Attribution
              </a>
              <a
                href="mailto:support@roadahead.ca"
                className="hover:text-[var(--ra-ink)]"
              >
                Contact
              </a>
              <button
                type="button"
                onClick={onToggleTheme}
                className="hover:text-[var(--ra-ink)] inline-flex items-center gap-1.5"
              >
                {theme === 'dark' ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
                <span>{theme === 'dark' ? 'Day' : 'Night'}</span>
              </button>
            </div>
          </div>

          <div className="pt-5 border-t border-[var(--ra-border-soft)] flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-[var(--ra-ink-subtle)]">
            <p>
              Map data © OpenStreetMap contributors (ODbL 1.0). Routing by OSRM. Geocoding by
              Nominatim. Live core-service refresh by Overpass.
            </p>
            <p className="inline-flex items-center gap-1.5">
              <MapPin className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>Guest mode works without an account. Saved routes &amp; GPS stay on your device.</span>
            </p>
          </div>
        </div>
      </footer>
    </div>
  );
}
