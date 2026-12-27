import {
  Bell,
  Check,
  ClipboardCopy,
  Home,
  Info,
  LocateFixed,
  Moon,
  Smartphone,
  Sun,
  Volume2,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { CANADIAN_REGIONS } from '../../data/canadianRegions';
import { useOnlineStatus } from '../../hooks/useOnlineStatus';
import { regionalDatasetDb } from '../../services/storage/regionalDatasetDb';
import {
  liveJourneyService,
  type JourneyState,
} from '../../services/liveJourneyService';
import { CATEGORY_LABELS } from '../../services/locationService';
import type {
  AppSettings,
  ProvinceTerritoryCode,
  ServiceCategory,
  UserLocationState,
} from '../../types/roadahead';
import { PWAInstallButton } from '../common/PWAInstallButton';
import { AccountSection } from '../settings/AccountSection';
import { RegionalDatasetsSection } from '../settings/RegionalDatasetsSection';

interface SettingsViewProps {
  settings: AppSettings;
  userLocation: UserLocationState;
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
  onRequestUserLocation: () => void;
  onDatasetChanged?: (
    regionCode: ProvinceTerritoryCode,
    action: 'installed' | 'deleted'
  ) => void;
  onOpenHome?: () => void;
}

const ALERT_DISTANCE_OPTIONS_KM = [5, 10, 15, 20] as const;
const ALERT_CATEGORY_OPTIONS: ServiceCategory[] = [
  'fuel',
  'ev_charging',
  'rest_area',
  'washroom',
  'restaurant',
  'hotel',
  'truck_stop',
];

export function SettingsView({
  settings,
  userLocation,
  onUpdateSettings,
  onRequestUserLocation,
  onDatasetChanged,
  onOpenHome,
}: SettingsViewProps) {
  const isOnline = useOnlineStatus();
  const [journeyState, setJourneyState] = useState<JourneyState>(() =>
    liveJourneyService.getState()
  );
  const [copiedDiag, setCopiedDiag] = useState(false);

  useEffect(() => {
    return liveJourneyService.subscribe(setJourneyState);
  }, []);

  const handleToggleAlertCategory = (category: ServiceCategory) => {
    const current = journeyState.settings.alertCategories;
    const exists = current.includes(category);
    const next = exists
      ? current.filter((c) => c !== category)
      : [...current, category];
    if (next.length === 0) {
      return; // Require at least one category enabled
    }
    liveJourneyService.updateSettings({ alertCategories: next });
  };

  const handleCopyDiagnosticSummary = async () => {
    try {
      const installedMeta = await regionalDatasetDb
        .getAllRegionMetadata()
        .catch(() => []);
      const installedCodes = installedMeta
        .filter((m) => m.installStatus === 'installed')
        .map((m) => `${m.regionCode}(${m.datasetVersion || 'unknown'})`);

      const isStandalone =
        window.matchMedia('(display-mode: standalone)').matches ||
        (window.navigator as unknown as { standalone?: boolean }).standalone ===
          true;

      const summary = [
        'RoadAhead Beta Diagnostic Summary',
        `Timestamp: ${new Date().toISOString()}`,
        `Online: ${isOnline ? 'yes' : 'no'}`,
        `Display Mode: ${isStandalone ? 'standalone-pwa' : 'browser-tab'}`,
        `Service Worker Controller: ${navigator.serviceWorker?.controller ? 'active' : 'none'}`,
        `Geolocation API: ${'geolocation' in navigator ? 'yes' : 'no'} (status=${userLocation.status})`,
        `Speech Synthesis: ${journeyState.voiceSupported ? 'supported' : 'unsupported'}`,
        `Screen Wake Lock: ${journeyState.wakeLockSupported ? 'supported' : 'unsupported'}`,
        `Units: ${settings.distanceUnit}`,
        `Installed Regional Packs (${installedCodes.length}/13): ${installedCodes.join(', ') || 'none'}`,
        `User Agent: ${navigator.userAgent}`,
      ].join('\n');

      await navigator.clipboard.writeText(summary);
      setCopiedDiag(true);
      setTimeout(() => setCopiedDiag(false), 2500);
    } catch {
      // Clipboard may be unavailable in restricted contexts
    }
  };

  return (
    <div className="flex-1 h-[calc(100dvh-4rem)] lg:h-dvh overflow-y-auto bg-slate-50 dark:bg-slate-950">
      <div className="max-w-3xl mx-auto px-4 sm:px-6 py-5 space-y-6">
        <header className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <h1 className="text-xl font-bold text-slate-900 dark:text-slate-100">
              Settings & Data Sources
            </h1>
            <p className="text-sm text-slate-600 dark:text-slate-400">
              Configure driving display, voice alerts, offline installation, and open data transparency.
            </p>
          </div>
          {onOpenHome && (
            <button
              type="button"
              onClick={onOpenHome}
              className="min-h-[38px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-1.5 shrink-0"
            >
              <Home className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" />
              <span>Overview Page</span>
            </button>
          )}
        </header>

        {/* Optional Google Account (Guest-First) */}
        <AccountSection />

        {/* Display & Units */}
        <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 divide-y divide-slate-100 dark:divide-slate-800">
          <div className="p-4 flex items-center justify-between gap-4">
            <div>
              <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Driving Display Mode
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Switch between high-contrast daylight and low-glare night driving.
              </p>
            </div>
            <div className="flex items-center gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-800 shrink-0">
              <button
                type="button"
                onClick={() => onUpdateSettings({ theme: 'light' })}
                className={`min-h-[38px] px-3 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors ${
                  settings.theme === 'light'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                <Sun className="w-3.5 h-3.5" />
                <span>Day</span>
              </button>
              <button
                type="button"
                onClick={() => onUpdateSettings({ theme: 'dark' })}
                className={`min-h-[38px] px-3 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors ${
                  settings.theme === 'dark'
                    ? 'bg-slate-900 text-white shadow-xs'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                <Moon className="w-3.5 h-3.5" />
                <span>Night</span>
              </button>
            </div>
          </div>

          <div className="p-4 flex items-center justify-between gap-4">
            <div>
              <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Distance Units
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Canadian highway signage uses kilometres (km).
              </p>
            </div>
            <div className="flex items-center gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-800 shrink-0">
              <button
                type="button"
                onClick={() => onUpdateSettings({ distanceUnit: 'km' })}
                className={`min-h-[38px] px-3 rounded-lg text-xs font-mono font-semibold transition-colors ${
                  settings.distanceUnit === 'km'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                km
              </button>
              <button
                type="button"
                onClick={() => onUpdateSettings({ distanceUnit: 'mi' })}
                className={`min-h-[38px] px-3 rounded-lg text-xs font-mono font-semibold transition-colors ${
                  settings.distanceUnit === 'mi'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                mi
              </button>
            </div>
          </div>

          <div className="p-4 flex items-center justify-between gap-4">
            <div>
              <label
                htmlFor="default-region-select"
                className="text-sm font-semibold text-slate-900 dark:text-slate-100 block"
              >
                Default Province / Territory
              </label>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Optional regional preference. Startup always opens on Canada Overview until you select a region or scan an area.
              </p>
            </div>
            <select
              id="default-region-select"
              value={settings.defaultRegion ?? ''}
              onChange={(e) =>
                onUpdateSettings({
                  defaultRegion: e.target.value
                    ? (e.target.value as ProvinceTerritoryCode)
                    : null,
                })
              }
              className="min-h-[40px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-semibold text-slate-900 dark:text-slate-100"
            >
              <option value="">Canada (National Overview)</option>
              {CANADIAN_REGIONS.map((r) => (
                <option key={r.code} value={r.code}>
                  {r.code} — {r.name}
                </option>
              ))}
            </select>
          </div>
        </section>

        {/* Live Journey & Voice Alert Preferences */}
        <section
          aria-labelledby="journey-settings-heading"
          className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 divide-y divide-slate-100 dark:divide-slate-800"
        >
          <div className="p-4 flex items-center justify-between gap-4">
            <div className="space-y-0.5">
              <div className="flex items-center gap-2">
                <Volume2 className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
                <h2
                  id="journey-settings-heading"
                  className="text-sm font-semibold text-slate-900 dark:text-slate-100"
                >
                  Spoken Stop Guidance
                </h2>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {journeyState.voiceSupported
                  ? 'Announces approaching highway services in foreground journeys. Visual banners always display.'
                  : 'Browser speech synthesis is unavailable on this device; visual alerts remain active.'}
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={journeyState.settings.voiceEnabled}
              onClick={() =>
                liveJourneyService.updateSettings({
                  voiceEnabled: !journeyState.settings.voiceEnabled,
                })
              }
              className={`w-12 h-7 rounded-full transition-colors p-0.5 shrink-0 ${
                journeyState.settings.voiceEnabled
                  ? 'bg-emerald-600'
                  : 'bg-slate-300 dark:bg-slate-700'
              }`}
            >
              <span
                className={`block w-6 h-6 rounded-full bg-white shadow-xs transition-transform ${
                  journeyState.settings.voiceEnabled
                    ? 'translate-x-5'
                    : 'translate-x-0'
                }`}
              />
            </button>
          </div>

          <div className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Upcoming Stop Alert Lead Distance
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Trigger stop alerts when an eligible highway service is within this distance ahead.
              </p>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              {ALERT_DISTANCE_OPTIONS_KM.map((km) => {
                const selected = journeyState.settings.alertDistanceKm === km;
                const label =
                  settings.distanceUnit === 'mi'
                    ? `${Math.max(1, Math.round(km * 0.621371))} mi`
                    : `${km} km`;
                return (
                  <button
                    key={km}
                    type="button"
                    onClick={() =>
                      liveJourneyService.updateSettings({ alertDistanceKm: km })
                    }
                    className={`min-h-[36px] px-2.5 rounded-lg text-xs font-mono font-semibold border transition-colors ${
                      selected
                        ? 'bg-emerald-700 border-emerald-700 text-white'
                        : 'bg-white dark:bg-slate-800 border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="p-4 space-y-2.5">
            <div className="flex items-center gap-2">
              <Bell className="w-4 h-4 text-slate-500 dark:text-slate-400" />
              <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Alert Service Categories
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              {ALERT_CATEGORY_OPTIONS.map((cat) => {
                const enabled =
                  journeyState.settings.alertCategories.includes(cat);
                return (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => handleToggleAlertCategory(cat)}
                    aria-pressed={enabled}
                    className={`min-h-[34px] px-3 rounded-xl text-xs font-semibold border transition-colors ${
                      enabled
                        ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-300 dark:border-emerald-700 text-emerald-800 dark:text-emerald-200'
                        : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    {CATEGORY_LABELS[cat]}
                  </button>
                );
              })}
            </div>
          </div>
        </section>

        {/* Map & Data Transparency */}
        <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 divide-y divide-slate-100 dark:divide-slate-800">
          <div className="p-4 flex items-center justify-between gap-4">
            <div>
              <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Show Highway Exits on Map
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Displays tagged OpenStreetMap motorway junctions along corridors.
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={settings.showExitsOnMap}
              onClick={() =>
                onUpdateSettings({ showExitsOnMap: !settings.showExitsOnMap })
              }
              className={`w-12 h-7 rounded-full transition-colors p-0.5 shrink-0 ${
                settings.showExitsOnMap
                  ? 'bg-emerald-600'
                  : 'bg-slate-300 dark:bg-slate-700'
              }`}
            >
              <span
                className={`block w-6 h-6 rounded-full bg-white shadow-xs transition-transform ${
                  settings.showExitsOnMap ? 'translate-x-5' : 'translate-x-0'
                }`}
              />
            </button>
          </div>

          <div className="p-4 flex items-center justify-between gap-4">
            <div>
              <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Include Sample UI Preview Data
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Adds clearly flagged, unverified sample stops for interface preview when offline.
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={settings.includeSamplePreview}
              onClick={() =>
                onUpdateSettings({
                  includeSamplePreview: !settings.includeSamplePreview,
                })
              }
              className={`w-12 h-7 rounded-full transition-colors p-0.5 shrink-0 ${
                settings.includeSamplePreview
                  ? 'bg-amber-600'
                  : 'bg-slate-300 dark:bg-slate-700'
              }`}
            >
              <span
                className={`block w-6 h-6 rounded-full bg-white shadow-xs transition-transform ${
                  settings.includeSamplePreview
                    ? 'translate-x-5'
                    : 'translate-x-0'
                }`}
              />
            </button>
          </div>

          <div className="p-4 flex items-center justify-between gap-4">
            <div>
              <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Current Location Access
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                {userLocation.status === 'granted' && userLocation.coordinates
                  ? userLocation.isOutsideCanada
                    ? `Active outside Canada (${userLocation.coordinates.lat.toFixed(4)}, ${userLocation.coordinates.lng.toFixed(4)})`
                    : `Active (${userLocation.coordinates.lat.toFixed(4)}, ${userLocation.coordinates.lng.toFixed(4)})`
                  : userLocation.errorMessage || 'Permission not requested yet.'}
              </p>
            </div>
            <button
              type="button"
              onClick={onRequestUserLocation}
              className="min-h-[40px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-1.5 shrink-0"
            >
              <LocateFixed className="w-4 h-4 text-sky-600 dark:text-sky-400" />
              <span>
                {userLocation.status === 'granted'
                  ? 'Refresh GPS'
                  : 'Allow Location'}
              </span>
            </button>
          </div>
        </section>

        {/* Beta PWA Installation & Mobile Lifecycle Limits */}
        <section
          aria-labelledby="pwa-beta-heading"
          className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-0.5">
              <div className="flex items-center gap-2">
                <Smartphone className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
                <h2
                  id="pwa-beta-heading"
                  className="text-sm font-bold text-slate-900 dark:text-slate-100"
                >
                  Home Screen Installation &amp; Beta Readiness
                </h2>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Network status:{' '}
                <strong className="text-slate-800 dark:text-slate-200">
                  {isOnline ? 'Online' : 'Offline'}
                </strong>{' '}
                · Install RoadAhead as a Home Screen PWA for app-shell offline restarts.
              </p>
            </div>
            <PWAInstallButton showFallbackStatus />
          </div>

          <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700/70 space-y-1.5 text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed">
            <p className="font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
              <Info className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
              <span>Important Mobile Web / PWA Beta Limitations</span>
            </p>
            <ul className="list-disc pl-4 space-y-1">
              <li>
                <strong>Foreground GPS only:</strong> Web browsers suspend GPS updates if your screen locks, you switch apps, or you swipe RoadAhead closed. Keep the app open in foreground while driving (Wake Lock keeps the screen awake when supported).
              </li>
              <li>
                <strong>Voice audio on iOS &amp; Android:</strong> Safari/Chrome media volume and autoplay rules require tapping &quot;Start Live Journey&quot; directly. Visual stop banners still appear if speech is muted or unsupported.
              </li>
              <li>
                <strong>Offline scope:</strong> Downloaded provincial packs, saved stops/routes, and previously calculated routes persist locally across restarts. Uncached OSRM routes, Nominatim search, and unvisited map tiles require connectivity.
              </li>
            </ul>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <span className="text-xs text-slate-500 dark:text-slate-400">
              Found an issue during beta testing? Copy non-personal diagnostic info for your report.
            </span>
            <button
              type="button"
              onClick={() => void handleCopyDiagnosticSummary()}
              data-testid="copy-beta-diagnostics-btn"
              className="min-h-[36px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-1.5 shrink-0"
            >
              {copiedDiag ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-600" />
                  <span>Copied Diagnostics</span>
                </>
              ) : (
                <>
                  <ClipboardCopy className="w-3.5 h-3.5 text-slate-500" />
                  <span>Copy Beta Diagnostics</span>
                </>
              )}
            </button>
          </div>
        </section>

        {/* Regional Offline Datasets */}
        <RegionalDatasetsSection onDatasetChanged={onDatasetChanged} />

        {/* Open Data Attribution & Scalability */}
        <section className="p-4 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-2 text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Open Data Sources & Verification Policy
          </h2>
          <p>
            Map tiles, place search, highway routing, regional snapshot packs, and live service
            locations are powered by{' '}
            <strong className="text-slate-800 dark:text-slate-200">OpenStreetMap</strong>{' '}
            (<span className="font-medium">© OpenStreetMap contributors</span>, licensed under{' '}
            <a
              href="https://opendatacommons.org/licenses/odbl/1-0/"
              target="_blank"
              rel="noreferrer"
              className="font-medium text-emerald-700 dark:text-emerald-400 hover:underline"
            >
              ODbL 1.0
            </a>
            ),{' '}
            <strong className="text-slate-800 dark:text-slate-200">Nominatim</strong>,{' '}
            <strong className="text-slate-800 dark:text-slate-200">OSRM</strong>, and{' '}
            <strong className="text-slate-800 dark:text-slate-200">Overpass API</strong>.
          </p>
          <p>
            RoadAhead never invents missing amenities or exit numbers. Any attribute not tagged in
            the OpenStreetMap record is explicitly labeled{' '}
            <span className="font-semibold text-slate-800 dark:text-slate-200">Unavailable</span>,
            and optional UI preview samples remain strictly separated from OpenStreetMap-derived
            datasets. The provider layer is structured to plug in Natural Resources Canada National
            Road Network (NRN) datasets and provincial/territorial 511 feeds.
          </p>
        </section>
      </div>
    </div>
  );
}
