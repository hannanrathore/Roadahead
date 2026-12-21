import {
  AlertTriangle,
  Bell,
  Loader2,
  Navigation,
  Pause,
  Play,
  Radio,
  RotateCcw,
  Square,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { formatDistance } from '../../services/geoUtils';
import {
  liveJourneyService,
  type JourneyState,
} from '../../services/liveJourneyService';
import { CATEGORY_LABELS } from '../../services/locationService';
import type { DistanceUnit, HighwayServiceLocation } from '../../types/roadahead';

interface ActiveJourneyBarProps {
  distanceUnit: DistanceUnit;
  onSelectLocation: (loc: HighwayServiceLocation) => void;
}

export function ActiveJourneyBar({
  distanceUnit,
  onSelectLocation,
}: ActiveJourneyBarProps) {
  const [journey, setJourney] = useState<JourneyState>(() =>
    liveJourneyService.getState()
  );

  useEffect(() => {
    return liveJourneyService.subscribe(setJourney);
  }, []);

  if (journey.status === 'idle' || journey.status === 'ended') {
    return null;
  }

  const isWaitingForGps = journey.status === 'waiting_for_gps';
  const isGpsUnavailable = journey.status === 'gps_unavailable';
  const isPaused = journey.status === 'paused';
  const isOffRoute = journey.status === 'off_route';
  const isLiveTracking = journey.status === 'navigating' || isOffRoute;
  const isGpsDenied = journey.gpsStatus === 'denied';
  const hasGpsIssue =
    isGpsUnavailable ||
    journey.gpsStatus === 'denied' ||
    journey.gpsStatus === 'unavailable' ||
    journey.gpsStatus === 'timeout';

  const nextStopAheadKm = journey.nextStop?.routeIntelligence
    ? Math.max(
        0,
        journey.nextStop.routeIntelligence.distanceFromOriginKm -
          journey.currentProgressKm
      )
    : null;

  return (
    <div
      data-testid="active-journey-bar"
      data-journey-status={journey.status}
      className="absolute top-3 left-3 right-3 lg:left-16 lg:right-16 z-[470] pointer-events-none"
    >
      <div className="pointer-events-auto max-w-2xl mx-auto p-3.5 rounded-2xl bg-slate-900/95 text-white shadow-2xl border border-slate-700/80 backdrop-blur-md space-y-2.5">
        {/* Top Status Header */}
        <div className="flex items-center justify-between gap-2.5">
          <div className="flex items-center gap-2.5 min-w-0">
            <div
              className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                isGpsUnavailable
                  ? 'bg-amber-500/20 text-amber-400'
                  : isWaitingForGps
                  ? 'bg-sky-500/20 text-sky-300'
                  : isOffRoute
                  ? 'bg-amber-500/20 text-amber-400 animate-pulse'
                  : isPaused
                  ? 'bg-amber-500/20 text-amber-300'
                  : 'bg-emerald-500/20 text-emerald-400'
              }`}
            >
              {isGpsUnavailable ? (
                <AlertTriangle className="w-4 h-4" />
              ) : isWaitingForGps ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Navigation className="w-4 h-4" />
              )}
            </div>

            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <p className="text-xs font-bold uppercase tracking-wider text-slate-200 truncate">
                  {isGpsUnavailable
                    ? isGpsDenied
                      ? 'Location Permission Denied'
                      : 'GPS Signal Unavailable'
                    : isWaitingForGps
                    ? 'Waiting for GPS'
                    : isOffRoute
                    ? `Off Route (${formatDistance(journey.offRouteKm, distanceUnit)})`
                    : isPaused
                    ? 'Journey Paused'
                    : 'Live Journey'}
                </p>

                {(isLiveTracking || isPaused) && (
                  <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-800 text-slate-300">
                    {Math.round(journey.progressPercent)}%
                  </span>
                )}

                {isLiveTracking && journey.gpsStatus === 'tracking' && (
                  <span className="inline-flex items-center gap-1 text-[10px] font-mono px-1.5 py-0.5 rounded bg-emerald-950/70 text-emerald-300 border border-emerald-800/70">
                    <Radio className="w-2.5 h-2.5" />
                    GPS
                    {journey.gpsAccuracyMeters !== null
                      ? ` ±${journey.gpsAccuracyMeters}m`
                      : ''}
                  </span>
                )}
              </div>

              {isGpsUnavailable ? (
                <p className="text-xs text-amber-300/90 truncate mt-0.5">
                  Live tracking inactive · planned route stays browsable
                </p>
              ) : isWaitingForGps ? (
                <p className="text-xs text-sky-300/90 truncate mt-0.5">
                  Requesting browser location &amp; initial GPS fix...
                </p>
              ) : (
                <p className="text-xs font-mono text-emerald-400 truncate mt-0.5">
                  {formatDistance(journey.distanceRemainingKm, distanceUnit)} left ·{' '}
                  {formatDistance(journey.currentProgressKm, distanceUnit)} traveled
                </p>
              )}
            </div>
          </div>

          {/* Controls: State-specific actions */}
          <div className="flex items-center gap-1.5 shrink-0">
            {!isGpsUnavailable && (
              <button
                type="button"
                onClick={() =>
                  liveJourneyService.updateSettings({
                    muted: !journey.settings.muted,
                  })
                }
                title={
                  journey.settings.muted
                    ? 'Unmute voice guidance'
                    : 'Mute voice guidance'
                }
                aria-label={
                  journey.settings.muted
                    ? 'Unmute voice guidance'
                    : 'Mute voice guidance'
                }
                className="min-w-[38px] min-h-[38px] rounded-xl bg-slate-800 hover:bg-slate-700 flex items-center justify-center text-slate-300 transition-colors"
              >
                {journey.settings.muted || !journey.settings.voiceEnabled ? (
                  <VolumeX className="w-4 h-4 text-amber-400" />
                ) : (
                  <Volume2 className="w-4 h-4 text-emerald-400" />
                )}
              </button>
            )}

            {isGpsUnavailable ? (
              <button
                type="button"
                onClick={() => liveJourneyService.retryGps()}
                data-testid="retry-gps-btn"
                className="px-3 min-h-[38px] rounded-xl bg-emerald-600 hover:bg-emerald-700 text-xs font-semibold flex items-center gap-1.5 transition-colors text-white"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Retry GPS</span>
              </button>
            ) : isWaitingForGps ? null : isPaused ? (
              <button
                type="button"
                onClick={() => liveJourneyService.resumeJourney()}
                className="px-3 min-h-[38px] rounded-xl bg-emerald-600 hover:bg-emerald-700 text-xs font-semibold flex items-center gap-1.5 transition-colors"
              >
                <Play className="w-3.5 h-3.5" fill="currentColor" />
                <span>Resume</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => liveJourneyService.pauseJourney()}
                className="px-3 min-h-[38px] rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-semibold flex items-center gap-1.5 transition-colors text-slate-200"
              >
                <Pause className="w-3.5 h-3.5" />
                <span>Pause</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => liveJourneyService.endJourney()}
              data-testid="end-journey-btn"
              title="End journey"
              aria-label="End active journey"
              className="min-w-[38px] min-h-[38px] px-2.5 rounded-xl bg-red-600/20 hover:bg-red-600/30 text-red-400 flex items-center justify-center gap-1.5 text-xs font-semibold transition-colors"
            >
              <Square className="w-3.5 h-3.5" fill="currentColor" />
              {(isGpsUnavailable || isWaitingForGps) && <span>Cancel</span>}
            </button>
          </div>
        </div>

        {/* GPS error / permission notice */}
        {hasGpsIssue && journey.gpsErrorMessage && (
          <div
            role="alert"
            data-testid="journey-gps-error"
            className="px-3 py-2 rounded-xl bg-amber-500/15 border border-amber-500/40 text-[11px] text-amber-200 flex items-start gap-2"
          >
            <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
            <span>{journey.gpsErrorMessage}</span>
          </div>
        )}

        {/* Active visual upcoming-stop alert banner (works when tracking is active) */}
        {(isLiveTracking || isPaused) && journey.activeAlert && (
          <div
            data-testid="journey-active-alert"
            className="px-3 py-2 rounded-xl bg-emerald-600/25 border border-emerald-500/50 flex items-center justify-between gap-2 text-xs"
          >
            <div className="flex items-center gap-2 min-w-0">
              <Bell className="w-3.5 h-3.5 text-emerald-300 shrink-0" />
              <p className="text-emerald-100 font-medium truncate">
                {journey.activeAlert.message} ({journey.activeAlert.stopName})
              </p>
            </div>
            <button
              type="button"
              onClick={() => liveJourneyService.dismissActiveAlert()}
              aria-label="Dismiss upcoming stop alert"
              className="w-6 h-6 rounded-md flex items-center justify-center text-emerald-200 hover:bg-emerald-500/20 shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Next Relevant Stop Banner in Journey (shown once live tracking or paused) */}
        {(isLiveTracking || isPaused) && journey.nextStop && (
          <button
            type="button"
            onClick={() => journey.nextStop && onSelectLocation(journey.nextStop)}
            data-testid="journey-next-stop"
            className="w-full p-2.5 rounded-xl bg-slate-800/90 hover:bg-slate-800 border border-slate-700 text-left flex items-center justify-between gap-3 transition-colors"
          >
            <div className="min-w-0">
              <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-400 block">
                Next {CATEGORY_LABELS[journey.nextStop.category]}
              </span>
              <p className="text-sm font-bold text-white truncate mt-0.5">
                {journey.nextStop.name}
              </p>
            </div>
            {nextStopAheadKm !== null && (
              <span className="text-xs font-mono font-semibold text-emerald-300 shrink-0">
                {formatDistance(nextStopAheadKm, distanceUnit)} ahead
              </span>
            )}
          </button>
        )}

        {/* Foreground browser guidance limitation note — shown only when actually tracking */}
        {isLiveTracking && (
          <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-slate-400 pt-0.5">
            <span>
              Keep RoadAhead open in foreground · closing or locking phone pauses web GPS
            </span>
            {journey.wakeLockActive && (
              <span className="text-emerald-400 font-medium">Screen awake</span>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
