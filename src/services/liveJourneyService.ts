import type {
  DistanceUnit,
  GeoPoint,
  HighwayServiceLocation,
  RouteData,
  ServiceCategory,
} from '../types/roadahead';
import {
  buildRoutePolylineIndex,
  haversineDistanceKm,
  projectPointOntoIndexedRoute,
  type RoutePolylineIndex,
} from './geoUtils';
import { selectNextRelevantStop } from './routeIntelligence';

export type JourneyStatus =
  | 'idle'
  | 'waiting_for_gps'
  | 'navigating'
  | 'paused'
  | 'off_route'
  | 'gps_unavailable'
  | 'ended';
export type JourneyGpsStatus =
  | 'idle'
  | 'searching'
  | 'tracking'
  | 'denied'
  | 'unavailable'
  | 'timeout';

export interface JourneySettings {
  voiceEnabled: boolean;
  muted: boolean;
  alertDistanceKm: number;
  alertCategories: ServiceCategory[];
}

export interface JourneyActiveAlert {
  stopId: string;
  stopName: string;
  category: ServiceCategory;
  distanceAheadKm: number;
  exitLabel: string | null;
  message: string;
  timestampMs: number;
}

export interface JourneyState {
  status: JourneyStatus;
  gpsStatus: JourneyGpsStatus;
  gpsErrorMessage: string | null;
  route: RouteData | null;
  currentPosition: GeoPoint | null;
  gpsAccuracyMeters: number | null;
  currentProgressKm: number;
  distanceRemainingKm: number;
  progressPercent: number;
  offRouteKm: number;
  isOffRoute: boolean;
  nextStop: HighwayServiceLocation | null;
  activeAlert: JourneyActiveAlert | null;
  lastAnnouncementText: string | null;
  lastAnnouncementTimeMs: number;
  voiceSupported: boolean;
  wakeLockSupported: boolean;
  wakeLockActive: boolean;
  settings: JourneySettings;
}

type JourneyListener = (state: JourneyState) => void;

interface WakeLockSentinelLike {
  released: boolean;
  release: () => Promise<void>;
  addEventListener?: (type: 'release', listener: () => void) => void;
}

const DEFAULT_ALERT_CATEGORIES: ServiceCategory[] = [
  'fuel',
  'ev_charging',
  'rest_area',
  'washroom',
  'restaurant',
  'hotel',
  'truck_stop',
];

class LiveJourneyService {
  private route: RouteData | null = null;
  private routeIndex: RoutePolylineIndex | null = null;
  private locations: HighwayServiceLocation[] = [];
  private distanceUnit: DistanceUnit = 'km';
  private status: JourneyStatus = 'idle';
  private gpsStatus: JourneyGpsStatus = 'idle';
  private gpsErrorMessage: string | null = null;
  private currentPosition: GeoPoint | null = null;
  private gpsAccuracyMeters: number | null = null;
  private currentProgressKm = 0;
  private distanceRemainingKm = 0;
  private progressPercent = 0;
  private offRouteKm = 0;
  private isOffRoute = false;
  private lastValidTimestamp = 0;
  private offRouteStartTimeMs: number | null = null;

  private alertedStopIds = new Set<string>();
  private activeAlert: JourneyActiveAlert | null = null;
  private lastAnnouncementText: string | null = null;
  private lastAnnouncementTimeMs = 0;

  private watchId: number | null = null;
  private wakeLockSentinel: WakeLockSentinelLike | null = null;
  private wakeLockActive = false;
  private visibilityListenerAttached = false;
  private announcedConnectionForSession = false;
  private endResetTimer: ReturnType<typeof setTimeout> | null = null;
  private listeners = new Set<JourneyListener>();

  private settings: JourneySettings = {
    voiceEnabled: true,
    muted: false,
    alertDistanceKm: 10,
    alertCategories: [...DEFAULT_ALERT_CATEGORIES],
  };

  constructor() {
    this.loadPersistedSettings();
  }

  private loadPersistedSettings() {
    try {
      if (typeof localStorage === 'undefined') return;
      const raw = localStorage.getItem('roadahead_journey_settings_v1');
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<JourneySettings>;
        this.settings = {
          voiceEnabled:
            typeof parsed.voiceEnabled === 'boolean'
              ? parsed.voiceEnabled
              : this.settings.voiceEnabled,
          muted:
            typeof parsed.muted === 'boolean' ? parsed.muted : this.settings.muted,
          alertDistanceKm:
            typeof parsed.alertDistanceKm === 'number' &&
            Number.isFinite(parsed.alertDistanceKm) &&
            parsed.alertDistanceKm >= 2 &&
            parsed.alertDistanceKm <= 30
              ? parsed.alertDistanceKm
              : this.settings.alertDistanceKm,
          alertCategories:
            Array.isArray(parsed.alertCategories) && parsed.alertCategories.length > 0
              ? parsed.alertCategories
              : [...DEFAULT_ALERT_CATEGORIES],
        };
      }
    } catch {
      // ignore storage read error
    }
  }

  private savePersistedSettings() {
    try {
      if (typeof localStorage === 'undefined') return;
      localStorage.setItem(
        'roadahead_journey_settings_v1',
        JSON.stringify(this.settings)
      );
    } catch {
      // ignore storage quota error
    }
  }

  public getSettings(): JourneySettings {
    return {
      ...this.settings,
      alertCategories: [...this.settings.alertCategories],
    };
  }

  public updateSettings(patch: Partial<JourneySettings>) {
    this.settings = {
      ...this.settings,
      ...patch,
      alertCategories: patch.alertCategories
        ? [...patch.alertCategories]
        : [...this.settings.alertCategories],
    };
    this.savePersistedSettings();
    this.notifyListeners();
  }

  public setDistanceUnit(unit: DistanceUnit) {
    if (this.distanceUnit !== unit) {
      this.distanceUnit = unit;
      this.notifyListeners();
    }
  }

  private isVoiceSupported(): boolean {
    return typeof window !== 'undefined' && 'speechSynthesis' in window;
  }

  private isWakeLockSupported(): boolean {
    return typeof navigator !== 'undefined' && 'wakeLock' in navigator;
  }

  private computeNextStop(): HighwayServiceLocation | null {
    if (!this.route) return null;
    const minProgressKm = Math.max(0.2, this.currentProgressKm - 0.1);
    const allowedCategories = new Set(this.settings.alertCategories);

    const aheadLocations = this.locations.filter((loc) => {
      if (loc.verificationStatus === 'sample_preview') return false;
      if (allowedCategories.size > 0 && !allowedCategories.has(loc.category)) {
        return false;
      }
      const prog =
        loc.routeIntelligence?.distanceFromOriginKm ?? loc.routeProgressKm ?? -1;
      return prog >= minProgressKm;
    });

    if (aheadLocations.length > 0) {
      return selectNextRelevantStop(aheadLocations, 'all');
    }

    // Fallback to any non-passed stop regardless of alert category filter
    const anyAhead = this.locations.filter((loc) => {
      if (loc.verificationStatus === 'sample_preview') return false;
      const prog =
        loc.routeIntelligence?.distanceFromOriginKm ?? loc.routeProgressKm ?? -1;
      return prog >= minProgressKm;
    });
    return anyAhead.length > 0 ? selectNextRelevantStop(anyAhead, 'all') : null;
  }

  public getState(): JourneyState {
    const nextStop = this.computeNextStop();
    return {
      status: this.status,
      gpsStatus: this.gpsStatus,
      gpsErrorMessage: this.gpsErrorMessage,
      route: this.route,
      currentPosition: this.currentPosition,
      gpsAccuracyMeters: this.gpsAccuracyMeters,
      currentProgressKm: Math.round(this.currentProgressKm * 10) / 10,
      distanceRemainingKm: Math.round(this.distanceRemainingKm * 10) / 10,
      progressPercent: Math.round(this.progressPercent * 10) / 10,
      offRouteKm: Math.round(this.offRouteKm * 10) / 10,
      isOffRoute: this.isOffRoute,
      nextStop,
      activeAlert: this.activeAlert,
      lastAnnouncementText: this.lastAnnouncementText,
      lastAnnouncementTimeMs: this.lastAnnouncementTimeMs,
      voiceSupported: this.isVoiceSupported(),
      wakeLockSupported: this.isWakeLockSupported(),
      wakeLockActive: this.wakeLockActive,
      settings: this.getSettings(),
    };
  }

  public subscribe(listener: JourneyListener): () => void {
    this.listeners.add(listener);
    listener(this.getState());
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notifyListeners() {
    const state = this.getState();
    for (const listener of this.listeners) {
      try {
        listener(state);
      } catch {
        // ignore listener failure
      }
    }
  }

  public startJourney(
    route: RouteData,
    initialLocations: HighwayServiceLocation[],
    distanceUnit?: DistanceUnit
  ) {
    if (this.endResetTimer) {
      clearTimeout(this.endResetTimer);
      this.endResetTimer = null;
    }
    this.stopGpsWatch();
    void this.releaseWakeLock();

    if (distanceUnit) {
      this.distanceUnit = distanceUnit;
    }

    this.route = route;
    this.routeIndex = buildRoutePolylineIndex(route.geometry, route.distanceKm);
    this.locations = initialLocations;
    this.status = 'waiting_for_gps';
    this.gpsStatus = 'searching';
    this.gpsErrorMessage = null;
    this.currentPosition = null;
    this.gpsAccuracyMeters = null;
    this.currentProgressKm = 0;
    this.distanceRemainingKm = route.distanceKm;
    this.progressPercent = 0;
    this.offRouteKm = 0;
    this.isOffRoute = false;
    this.lastValidTimestamp = 0;
    this.offRouteStartTimeMs = null;
    this.announcedConnectionForSession = false;
    this.alertedStopIds.clear();
    this.activeAlert = null;
    this.lastAnnouncementText = null;
    this.lastAnnouncementTimeMs = 0;

    this.attachVisibilityListener();
    this.startGpsWatch();
    this.notifyListeners();
  }

  public retryGps() {
    if (!this.route) return;
    if (
      this.status !== 'gps_unavailable' &&
      this.status !== 'waiting_for_gps' &&
      this.status !== 'paused'
    ) {
      return;
    }
    this.stopGpsWatch();
    this.status = 'waiting_for_gps';
    this.gpsStatus = 'searching';
    this.gpsErrorMessage = null;
    this.startGpsWatch();
    this.notifyListeners();
  }

  public pauseJourney() {
    if (
      this.status === 'navigating' ||
      this.status === 'off_route' ||
      this.status === 'waiting_for_gps'
    ) {
      const wasTracking = this.status === 'navigating' || this.status === 'off_route';
      this.status = 'paused';
      this.stopGpsWatch();
      void this.releaseWakeLock();
      if (wasTracking) {
        this.speak('Journey paused.');
      }
      this.notifyListeners();
    }
  }

  public resumeJourney() {
    if (this.status === 'paused' && this.route) {
      this.status = 'waiting_for_gps';
      this.gpsStatus = 'searching';
      this.gpsErrorMessage = null;
      this.startGpsWatch();
      this.notifyListeners();
    }
  }

  public endJourney() {
    const wasTracking =
      this.status === 'navigating' ||
      this.status === 'off_route' ||
      this.status === 'paused';
    this.status = 'ended';
    this.gpsStatus = 'idle';
    this.gpsErrorMessage = null;
    this.announcedConnectionForSession = false;
    this.stopGpsWatch();
    void this.releaseWakeLock();
    this.detachVisibilityListener();
    if (wasTracking) {
      this.speak('Journey completed. Drive safely.');
    }

    this.route = null;
    this.routeIndex = null;
    this.currentPosition = null;
    this.gpsAccuracyMeters = null;
    this.currentProgressKm = 0;
    this.distanceRemainingKm = 0;
    this.progressPercent = 0;
    this.offRouteKm = 0;
    this.isOffRoute = false;
    this.lastValidTimestamp = 0;
    this.offRouteStartTimeMs = null;
    this.alertedStopIds.clear();
    this.activeAlert = null;
    this.notifyListeners();

    this.endResetTimer = setTimeout(() => {
      if (this.status === 'ended') {
        this.status = 'idle';
        this.notifyListeners();
      }
      this.endResetTimer = null;
    }, 1500);
  }

  public dismissActiveAlert() {
    if (this.activeAlert) {
      this.activeAlert = null;
      this.notifyListeners();
    }
  }

  public updateLocations(locations: HighwayServiceLocation[]) {
    this.locations = locations;
    this.checkUpcomingStops();
    if (
      this.status === 'waiting_for_gps' ||
      this.status === 'navigating' ||
      this.status === 'off_route' ||
      this.status === 'paused' ||
      this.status === 'gps_unavailable'
    ) {
      this.notifyListeners();
    }
  }

  private handleVisibilityChange = () => {
    if (
      typeof document !== 'undefined' &&
      document.visibilityState === 'visible' &&
      (this.status === 'navigating' || this.status === 'off_route')
    ) {
      void this.acquireWakeLock();
    }
  };

  private attachVisibilityListener() {
    if (typeof document === 'undefined' || this.visibilityListenerAttached) return;
    document.addEventListener('visibilitychange', this.handleVisibilityChange);
    this.visibilityListenerAttached = true;
  }

  private detachVisibilityListener() {
    if (typeof document === 'undefined' || !this.visibilityListenerAttached) return;
    document.removeEventListener('visibilitychange', this.handleVisibilityChange);
    this.visibilityListenerAttached = false;
  }

  private async acquireWakeLock() {
    if (typeof navigator === 'undefined') return;
    const nav = navigator as unknown as {
      wakeLock?: { request: (type: 'screen') => Promise<WakeLockSentinelLike> };
    };
    if (!nav.wakeLock || (this.wakeLockSentinel && !this.wakeLockSentinel.released)) {
      return;
    }
    try {
      const sentinel = await nav.wakeLock.request('screen');
      this.wakeLockSentinel = sentinel;
      this.wakeLockActive = !sentinel.released;
      sentinel.addEventListener?.('release', () => {
        this.wakeLockActive = false;
        this.wakeLockSentinel = null;
        this.notifyListeners();
      });
      this.notifyListeners();
    } catch {
      this.wakeLockActive = false;
    }
  }

  private async releaseWakeLock() {
    if (!this.wakeLockSentinel) {
      this.wakeLockActive = false;
      return;
    }
    try {
      await this.wakeLockSentinel.release();
    } catch {
      // ignore release errors
    } finally {
      this.wakeLockSentinel = null;
      this.wakeLockActive = false;
    }
  }

  private startGpsWatch() {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      this.status = 'gps_unavailable';
      this.gpsStatus = 'unavailable';
      this.gpsErrorMessage =
        'GPS geolocation is unavailable in this browser. Route planning and corridor browsing remain active.';
      void this.releaseWakeLock();
      return;
    }
    if (this.watchId !== null) return;

    this.gpsStatus = 'searching';
    this.gpsErrorMessage = null;

    this.watchId = navigator.geolocation.watchPosition(
      (pos) => {
        this.handleGpsPosition({
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          accuracy: pos.coords.accuracy,
          timestamp: pos.timestamp,
        });
      },
      (err) => {
        if (err.code === 1) {
          this.gpsStatus = 'denied';
          this.gpsErrorMessage =
            'Location permission denied. Allow location access in browser settings, then tap Retry GPS. Planned route stops remain browsable.';
        } else if (err.code === 3) {
          this.gpsStatus = 'timeout';
          this.gpsErrorMessage =
            'GPS fix timed out. Ensure location services are enabled and tap Retry GPS.';
        } else {
          this.gpsStatus = 'unavailable';
          this.gpsErrorMessage =
            err.message ||
            'Device GPS signal is currently unavailable. Tap Retry GPS when signal returns.';
        }
        if (
          this.status === 'waiting_for_gps' ||
          this.status === 'navigating' ||
          this.status === 'off_route'
        ) {
          this.status = 'gps_unavailable';
        }
        this.stopGpsWatch();
        void this.releaseWakeLock();
        this.notifyListeners();
      },
      {
        enableHighAccuracy: true,
        maximumAge: 5000,
        timeout: 15000,
      }
    );
  }

  private stopGpsWatch() {
    if (
      this.watchId !== null &&
      typeof navigator !== 'undefined' &&
      navigator.geolocation
    ) {
      navigator.geolocation.clearWatch(this.watchId);
      this.watchId = null;
    }
  }

  /**
   * Public entry point for applying GPS updates (used by watchPosition and deterministic tests).
   */
  public processGpsReading(reading: {
    lat: number;
    lng: number;
    accuracy?: number;
    timestamp?: number;
  }) {
    this.handleGpsPosition({
      lat: reading.lat,
      lng: reading.lng,
      accuracy: reading.accuracy ?? 12,
      timestamp: reading.timestamp ?? Date.now(),
    });
  }

  private handleGpsPosition(
    rawPos: GeoPoint & { accuracy: number; timestamp: number }
  ) {
    if (
      !this.route ||
      !this.routeIndex ||
      (this.status !== 'waiting_for_gps' &&
        this.status !== 'navigating' &&
        this.status !== 'off_route')
    ) {
      return;
    }

    if (!Number.isFinite(rawPos.lat) || !Number.isFinite(rawPos.lng)) {
      return;
    }

    const posTimeMs =
      typeof rawPos.timestamp === 'number' && Number.isFinite(rawPos.timestamp)
        ? rawPos.timestamp
        : Date.now();

    // Reject physically implausible GPS jumps / teleports
    if (this.currentPosition && this.lastValidTimestamp > 0) {
      const dtSeconds = (posTimeMs - this.lastValidTimestamp) / 1000;
      const distKm = haversineDistanceKm(this.currentPosition, rawPos);
      if (dtSeconds > 0 && dtSeconds < 30) {
        const impliedSpeedKmh = (distKm / dtSeconds) * 3600;
        if (impliedSpeedKmh > 220 || (distKm > 8 && dtSeconds < 5)) {
          return;
        }
      }
    }

    const transitioningFromWaiting = this.status === 'waiting_for_gps';
    if (transitioningFromWaiting) {
      this.status = this.isOffRoute ? 'off_route' : 'navigating';
      void this.acquireWakeLock();
      if (!this.announcedConnectionForSession) {
        this.announcedConnectionForSession = true;
        this.speak('Journey started. Live guidance active.');
      }
    }

    this.currentPosition = { lat: rawPos.lat, lng: rawPos.lng };
    this.gpsAccuracyMeters = Math.round(rawPos.accuracy);
    this.gpsStatus = 'tracking';
    this.gpsErrorMessage = null;
    this.lastValidTimestamp = posTimeMs;

    const proj = projectPointOntoIndexedRoute(
      this.currentPosition,
      this.routeIndex
    );
    this.currentProgressKm = proj.scaledRouteProgressKm;
    this.distanceRemainingKm = Math.max(
      0,
      this.route.distanceKm - this.currentProgressKm
    );
    this.progressPercent =
      this.route.distanceKm > 0
        ? Math.min(
            100,
            Math.max(0, (this.currentProgressKm / this.route.distanceKm) * 100)
          )
        : 0;

    this.offRouteKm = Math.round(proj.distanceOffRouteKm * 10) / 10;

    // Off-route deviation: > 2.5 km off corridor sustained for > 20s
    if (this.offRouteKm > 2.5) {
      if (this.offRouteStartTimeMs === null) {
        this.offRouteStartTimeMs = posTimeMs;
      } else if (posTimeMs - this.offRouteStartTimeMs > 20000) {
        if (this.status !== 'off_route') {
          this.status = 'off_route';
          this.isOffRoute = true;
          this.speak(
            'Route deviation detected. Please return to the highway corridor.'
          );
        }
      }
    } else {
      this.offRouteStartTimeMs = null;
      if (this.status === 'off_route') {
        this.status = 'navigating';
        this.isOffRoute = false;
        this.speak('Back on route corridor.');
      } else {
        this.isOffRoute = false;
      }
    }

    this.checkUpcomingStops();
    this.notifyListeners();
  }

  private formatSpokenDistance(km: number): string {
    if (this.distanceUnit === 'mi') {
      const miles = Math.max(1, Math.round(km * 0.621371));
      return `${miles} ${miles === 1 ? 'mile' : 'miles'}`;
    }
    const roundedKm = Math.max(1, Math.round(km));
    return `${roundedKm} ${roundedKm === 1 ? 'kilometre' : 'kilometres'}`;
  }

  private checkUpcomingStops() {
    if (!this.route || this.status !== 'navigating') return;

    const alertDist = this.settings.alertDistanceKm;
    const allowedCategories = new Set(this.settings.alertCategories);

    const upcoming = this.locations
      .filter((loc) => {
        if (loc.verificationStatus === 'sample_preview') return false;
        if (loc.routeIntelligence?.isPrimaryHighwayStop === false) {
          return false;
        }
        if (
          loc.routeIntelligence?.accessStatus === 'restricted' ||
          loc.routeIntelligence?.directionCompatibility === 'opposite'
        ) {
          return false;
        }
        if (allowedCategories.size > 0 && !allowedCategories.has(loc.category)) {
          return false;
        }
        const prog =
          loc.routeIntelligence?.distanceFromOriginKm ?? loc.routeProgressKm ?? -1;
        return prog >= Math.max(0.2, this.currentProgressKm);
      })
      .filter((loc) => {
        const prog =
          loc.routeIntelligence?.distanceFromOriginKm ?? loc.routeProgressKm ?? -1;
        const distAhead = prog - this.currentProgressKm;
        return distAhead <= alertDist && !this.alertedStopIds.has(loc.id);
      })
      .sort((a, b) => {
        const progA =
          a.routeIntelligence?.distanceFromOriginKm ?? a.routeProgressKm ?? 0;
        const progB =
          b.routeIntelligence?.distanceFromOriginKm ?? b.routeProgressKm ?? 0;
        return progA - progB;
      });

    if (upcoming.length > 0) {
      const target = upcoming[0];
      const prog =
        target.routeIntelligence?.distanceFromOriginKm ??
        target.routeProgressKm ??
        0;
      const distAheadKm = Math.max(
        0.5,
        Math.round((prog - this.currentProgressKm) * 10) / 10
      );

      this.alertedStopIds.add(target.id);

      const categoryLabel =
        target.category === 'fuel'
          ? 'Fuel station'
          : target.category === 'ev_charging'
          ? 'EV charging station'
          : target.category === 'restaurant'
          ? 'Restaurant'
          : target.category === 'hotel'
          ? 'Hotel'
          : target.category === 'rest_area'
          ? 'Rest area'
          : target.category === 'washroom'
          ? 'Washroom facility'
          : target.category === 'drinking_water'
          ? 'Drinking water point'
          : target.category === 'shower'
          ? 'Public shower'
          : target.category === 'picnic_site'
          ? 'Picnic area'
          : target.category === 'beach'
          ? 'Beach'
          : target.category === 'park'
          ? 'Park'
          : target.category === 'viewpoint'
          ? 'Scenic viewpoint'
          : target.category === 'attraction'
          ? 'Tourist attraction'
          : target.category === 'campsite'
          ? 'Campsite'
          : target.category === 'playground'
          ? 'Playground'
          : 'Truck stop';

      const exitAssoc = target.routeIntelligence?.exitAssociation;
      const hasVettedExit =
        exitAssoc &&
        (exitAssoc.status === 'explicit_osm' ||
          exitAssoc.status === 'corridor_match') &&
        Boolean(exitAssoc.exitNumber);

      const exitSpoken = hasVettedExit ? ` at Exit ${exitAssoc!.exitNumber}` : '';
      const exitLabel = hasVettedExit ? `Exit ${exitAssoc!.exitNumber}` : null;

      const spokenDist = this.formatSpokenDistance(distAheadKm);
      const announcement = `${categoryLabel} ahead in ${spokenDist}${exitSpoken}.`;

      this.activeAlert = {
        stopId: target.id,
        stopName: target.name,
        category: target.category,
        distanceAheadKm: distAheadKm,
        exitLabel,
        message: announcement,
        timestampMs: Date.now(),
      };

      this.speak(announcement);
    }
  }

  public speak(text: string) {
    if (!this.settings.voiceEnabled || this.settings.muted) return;
    if (!this.isVoiceSupported()) return;

    const now = Date.now();
    if (
      this.lastAnnouncementText === text &&
      now - this.lastAnnouncementTimeMs < 45000
    ) {
      return;
    }

    this.lastAnnouncementText = text;
    this.lastAnnouncementTimeMs = now;

    try {
      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.rate = 1.0;
      utterance.pitch = 1.0;
      utterance.volume = 1.0;

      const voices = window.speechSynthesis.getVoices();
      const enVoice = voices.find((v) => v.lang.startsWith('en'));
      if (enVoice) {
        utterance.voice = enVoice;
      }

      window.speechSynthesis.speak(utterance);
    } catch {
      // Ignore synthesis runtime errors in restricted browsers
    }
  }
}

export const liveJourneyService = new LiveJourneyService();
