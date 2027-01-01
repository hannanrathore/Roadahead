import { WifiOff } from 'lucide-react';
import { useOnlineStatus } from '../../hooks/useOnlineStatus';

export function OfflineIndicator() {
  const isOnline = useOnlineStatus();

  if (isOnline) {
    return null;
  }

  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="offline-indicator"
      className="fixed bottom-[174px] lg:bottom-4 left-3 lg:left-[96px] z-[465] pointer-events-none"
    >
      <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-[#0B1224] text-[#F8FAFC] text-xs font-semibold shadow-lg border border-[#F59E0B]/50">
        <WifiOff className="w-3.5 h-3.5 shrink-0 text-[#FCD34D]" />
        <span>Offline Mode · Installed packs &amp; cached routes active</span>
      </div>
    </div>
  );
}
