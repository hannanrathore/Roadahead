import { CheckCircle2, Download, Share, Smartphone, X } from 'lucide-react';
import { useState } from 'react';
import { usePWAInstall } from '../../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  compact?: boolean;
  showFallbackStatus?: boolean;
}

export function PWAInstallButton({
  compact = false,
  showFallbackStatus = false,
}: PWAInstallButtonProps) {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  // Suppress button automatically when running in standalone installed mode
  if (isInstalled) {
    if (!showFallbackStatus) return null;
    return (
      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[var(--ra-forest-soft)] text-[var(--ra-forest-text)] text-xs font-semibold">
        <CheckCircle2 className="w-3.5 h-3.5" />
        <span>Installed App (Standalone)</span>
      </span>
    );
  }

  // Chromium / Android / Desktop install prompt
  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={() => void install()}
        data-testid="pwa-install-button"
        className={
          compact
            ? 'min-h-[36px] px-3 rounded-lg bg-[var(--ra-forest)] hover:bg-[var(--ra-forest-hover)] text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors'
            : 'min-h-[42px] px-4 rounded-xl bg-[var(--ra-forest)] hover:bg-[var(--ra-forest-hover)] text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors'
        }
      >
        <Download className="w-3.5 h-3.5" />
        <span>Install App</span>
      </button>
    );
  }

  // iOS Safari flow (no beforeinstallprompt support in WebKit)
  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          data-testid="pwa-ios-install-button"
          className="min-h-[40px] px-3.5 rounded-xl border border-[var(--ra-border)] bg-[var(--ra-surface)] text-xs font-semibold text-[var(--ra-ink)] hover:bg-[var(--ra-sage)] flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
        >
          <Share className="w-3.5 h-3.5 text-[var(--ra-forest-text)]" />
          <span>Install on iOS</span>
        </button>

        {showIOSGuide && (
          <div className="fixed inset-0 z-[700] flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs">
            <div className="w-full max-w-sm rounded-2xl bg-[var(--ra-surface)] border border-[var(--ra-border)] p-5 shadow-2xl space-y-3.5">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Smartphone className="w-4 h-4 text-[var(--ra-forest-text)]" />
                  <h3 className="font-display text-lg font-medium text-[var(--ra-ink)]">
                    Install RoadAhead on iPhone / iPad
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setShowIOSGuide(false)}
                  aria-label="Close iOS install instructions"
                  className="min-w-[38px] min-h-[38px] rounded-lg flex items-center justify-center text-[var(--ra-ink-subtle)] hover:bg-[var(--ra-sage)] transition-colors"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <ol className="text-xs text-[var(--ra-ink-muted)] space-y-2 list-decimal pl-4 leading-relaxed">
                <li>
                  Open RoadAhead in <strong className="text-[var(--ra-ink)]">Safari</strong> (iOS requires Safari for Home Screen installation).
                </li>
                <li>
                  Tap the <strong className="text-[var(--ra-ink)]">Share</strong> icon in Safari&apos;s toolbar.
                </li>
                <li>
                  Scroll down and tap <strong className="text-[var(--ra-ink)]">Add to Home Screen</strong>, then confirm <strong className="text-[var(--ra-ink)]">Add</strong>.
                </li>
              </ol>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="w-full min-h-[42px] rounded-xl bg-[var(--ra-forest)] hover:bg-[var(--ra-forest-hover)] text-xs font-semibold text-white transition-colors"
              >
                Got it
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  if (!showFallbackStatus) {
    return null;
  }

  return (
    <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[var(--ra-sage)] border border-[var(--ra-border-soft)] text-[var(--ra-ink-muted)] text-xs font-medium">
      <Smartphone className="w-3.5 h-3.5" />
      <span>Use browser menu → Install / Add to Home Screen</span>
    </span>
  );
}
