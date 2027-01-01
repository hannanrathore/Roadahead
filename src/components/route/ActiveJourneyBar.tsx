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

  const clampedProgress = Math.max(0, Math.min(100, journey.progressPercent));

  return (
    <div
      data-testid="active-journey-bar"
      data-journey-status={journey.status}
      className="absolute top-3 left-3 right-3 lg:left-16 lg:right-16 z-[470] pointer-events-none"
    >
      <div className="pointer-events-auto max-w-2xl mx-auto p-3.5 rounded-2xl bg-[#0B1224]/95 text-[#F8FAFC] shadow-2xl border border-[#253454] backdrop-blur-md space-y-2.5">
        {/* Top Status Header */}
        <div className="flex items-center justify-between gap-2.5">
          <div className="flex items-center gap-2.5 min-w-0">
            <div
              className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                isGpsUnavailable
                  ? 'bg-[#F59E0B]/20 text-[#FCD34D]'
                  : isWaitingForGps
                  ? 'bg-[#2563EB]/25 text-[#93C5FD]'
                  : isOffRoute
                  ? 'bg-[#F59E0B]/20 text-[#FCD34D] animate-pulse'
                  : isPaused
                  ? 'bg-[#F59E0B]/20 text-[#FCD34D]'
                  : 'bg-[#2563EB]/25 text-[#60A5FA]'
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
                <p className="text-xs font-bold uppercase tracking-[0.1em] text-[#F8FAFC] truncate">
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
                  <span className="text-[10px] font-mono tabular-nums text-[#B8C4D8]">
                    · {Math.round(clampedProgress)}%
                  </span>
                )}

                {isLiveTracking && journey.gpsStatus === 'tracking' && (
                  <span className="inline-flex items-center gap-1 text-[10px] font-mono tabular-nums text-[#93C5FD]">
                    <Radio className="w-2.5 h-2.5" />
                    GPS
                    {journey.gpsAccuracyMeters !== null
                      ? ` ±${journey.gpsAccuracyMeters}m`
                      : ''}
                  </span>
                )}
              </div>

              {isGpsUnavailable ? (
                <p className="text-xs text-[#FCD34D] truncate mt-0.5">
                  Live tracking inactive · planned route stays browsable
                </p>
              ) : isWaitingForGps ? (
                <p className="text-xs text-[#93C5FD] truncate mt-0.5">
                  Requesting browser location &amp; initial GPS fix...
                </p>
              ) : (
                <p className="text-xs font-mono tabular-nums text-[#60A5FA] truncate mt-0.5">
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
                className="min-w-[40px] min-h-[40px] rounded-xl bg-[#16213B] hover:bg-[#223052] border border-[#253454] flex items-center justify-center text-[#F8FAFC] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#60A5FA]"
              >
                {journey.settings.muted || !journey.settings.voiceEnabled ? (
                  <VolumeX className="w-4 h-4 text-[#FCD34D]" />
                ) : (
                  <Volume2 className="w-4 h-4 text-[#60A5FA]" />
                )}
              </button>
            )}

            {isGpsUnavailable ? (
              <button
                type="button"
                onClick={() => liveJourneyService.retryGps()}
                data-testid="retry-gps-btn"
                className="px-3 min-h-[40px] rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-xs font-semibold flex items-center gap-1.5 transition-colors text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#60A5FA]"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Retry GPS</span>
              </button>
            ) : isWaitingForGps ? null : isPaused ? (
              <button
                type="button"
                onClick={() => liveJourneyService.resumeJourney()}
                className="px-3 min-h-[40px] rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-xs font-semibold flex items-center gap-1.5 transition-colors text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#60A5FA]"
              >
                <Play className="w-3.5 h-3.5" fill="currentColor" />
                <span>Resume</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => liveJourneyService.pauseJourney()}
                className="px-3 min-h-[40px] rounded-xl bg-[#16213B] hover:bg-[#223052] border border-[#253454] text-xs font-semibold flex items-center gap-1.5 transition-colors text-[#F8FAFC] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#60A5FA]"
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
              className="min-w-[40px] min-h-[40px] px-2.5 rounded-xl bg-red-500/15 hover:bg-red-500/25 border border-red-500/35 text-red-200 flex items-center justify-center gap-1.5 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-400"
            >
              <Square className="w-3.5 h-3.5" fill="currentColor" />
              {(isGpsUnavailable || isWaitingForGps) && <span>Cancel</span>}
            </button>
          </div>
        </div>

        {/* Visual corridor progress bar */}
        {(isLiveTracking || isPaused) && (
          <div
            aria-hidden="true"
            className="h-1.5 w-full rounded-full bg-[#1C2946] overflow-hidden"
          >
            <div
              className={`h-full rounded-full transition-all duration-300 ${
                isOffRoute
                  ? 'bg-[#F59E0B]'
                  : isPaused
                  ? 'bg-[#F59E0B]/85'
                  : 'bg-gradient-to-r from-[#2563EB] to-[#60A5FA]'
              }`}
              style={{ width: `${Math.max(2, clampedProgress)}%` }}
            />
          </div>
        )}

        {/* GPS error / permission notice */}
        {hasGpsIssue && journey.gpsErrorMessage && (
          <div
            role="alert"
            data-testid="journey-gps-error"
            className="px-3 py-2 rounded-xl bg-[#F59E0B]/15 border border-[#F59E0B]/40 text-[11px] text-[#FEF3C7] flex items-start gap-2"
          >
            <AlertTriangle className="w-3.5 h-3.5 text-[#FCD34D] shrink-0 mt-0.5" />
            <span>{journey.gpsErrorMessage}</span>
          </div>
        )}

        {/* Active visual upcoming-stop alert banner (works when tracking is active) */}
        {(isLiveTracking || isPaused) && journey.activeAlert && (
          <div
            data-testid="journey-active-alert"
            className="px-3 py-2 rounded-xl bg-[#1E3A8A]/70 border border-[#3B82F6]/60 flex items-center justify-between gap-2 text-xs"
          >
            <div className="flex items-center gap-2 min-w-0">
              <Bell className="w-3.5 h-3.5 text-[#93C5FD] shrink-0" />
              <p className="text-[#F8FAFC] font-medium truncate">
                {journey.activeAlert.message} ({journey.activeAlert.stopName})
              </p>
            </div>
            <button
              type="button"
              onClick={() => liveJourneyService.dismissActiveAlert()}
              aria-label="Dismiss upcoming stop alert"
              className="w-7 h-7 rounded-md flex items-center justify-center text-[#B8C4D8] hover:text-white hover:bg-[#2563EB]/40 shrink-0"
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
            className="w-full px-3.5 py-3 rounded-xl bg-[#131F3A] hover:bg-[#1A294B] border border-[#253454] text-left flex items-center justify-between gap-3 transition-colors min-h-[48px]"
          >
            <div className="min-w-0 space-y-0.5">
              <span className="text-[11px] font-semibold tracking-wide text-[#60A5FA] block">
                Next Stop · {CATEGORY_LABELS[journey.nextStop.category]}
              </span>
              <p className="font-display text-base font-medium text-[#F8FAFC] truncate">
                {journey.nextStop.name}
              </p>
            </div>
            {nextStopAheadKm !== null && (
              <span className="text-sm font-mono tabular-nums font-semibold text-[#93C5FD] shrink-0">
                {formatDistance(nextStopAheadKm, distanceUnit)}
              </span>
            )}
          </button>
        )}

        {/* Foreground browser guidance limitation note — shown only when actually tracking */}
        {isLiveTracking && (
          <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-[#B8C4D8] pt-0.5">
            <span>
              Keep RoadAhead open in foreground · closing or locking phone pauses web GPS
            </span>
            {journey.wakeLockActive && (
              <span className="text-[#93C5FD] font-medium">Screen awake</span>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
