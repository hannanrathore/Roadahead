import { Bookmark, Compass, Map, Search, Settings } from 'lucide-react';
import type { NavTab } from '../../types/roadahead';

interface BottomNavProps {
  activeTab: NavTab;
  savedCount: number;
  onSelectTab: (tab: NavTab) => void;
  onOpenHome?: () => void;
}

const TABS: Array<{ id: NavTab; label: string; icon: typeof Map }> = [
  { id: 'explore', label: 'Explore', icon: Compass },
  { id: 'map', label: 'Map', icon: Map },
  { id: 'search', label: 'Search', icon: Search },
  { id: 'saved', label: 'Saved', icon: Bookmark },
  { id: 'settings', label: 'Settings', icon: Settings },
];

export function BottomNav({ activeTab, savedCount, onSelectTab, onOpenHome }: BottomNavProps) {
  return (
    <>
      {/* Mobile fixed bottom navigation bar */}
      <nav
        aria-label="Primary navigation"
        className="lg:hidden fixed bottom-0 left-0 right-0 z-[500] h-16 bg-[var(--ra-surface)]/95 backdrop-blur-md border-t border-[var(--ra-border)] grid grid-cols-5 items-center px-1"
      >
        {TABS.map((tab) => {
          const Icon = tab.icon;
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => onSelectTab(tab.id)}
              aria-current={isActive ? 'page' : undefined}
              className={`min-h-[44px] flex flex-col items-center justify-center rounded-xl transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ra-forest)] ${
                isActive
                  ? 'text-[var(--ra-forest-text)]'
                  : 'text-[var(--ra-ink-subtle)] hover:text-[var(--ra-ink)]'
              }`}
            >
              <div className="relative">
                <Icon className="w-[22px] h-[22px]" strokeWidth={isActive ? 2.3 : 1.85} />
                {tab.id === 'saved' && savedCount > 0 && (
                  <span className="absolute -top-1.5 -right-2.5 min-w-[16px] h-4 px-1 rounded-full bg-[var(--ra-forest)] text-white text-[10px] font-semibold font-mono flex items-center justify-center">
                    {savedCount > 99 ? '99+' : savedCount}
                  </span>
                )}
              </div>
              <span className={`text-[11px] mt-1 tracking-tight whitespace-nowrap ${isActive ? 'font-semibold' : 'font-medium'}`}>
                {tab.label}
              </span>
            </button>
          );
        })}
      </nav>

      {/* Desktop left vertical navigation rail */}
      <nav
        aria-label="Desktop primary navigation"
        className="hidden lg:flex flex-col w-[84px] shrink-0 bg-[var(--ra-surface)] border-r border-[var(--ra-border)] py-5 items-center justify-between z-30"
      >
        <div className="flex flex-col items-center gap-6 w-full px-2">
          <button
            type="button"
            onClick={onOpenHome}
            title="RoadAhead Home"
            aria-label="Go to RoadAhead home page"
            className="flex flex-col items-center text-center rounded-xl p-1.5 hover:bg-[var(--ra-sage)] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ra-forest)]"
          >
            <div className="w-10 h-10 rounded-xl bg-[#0B1224] dark:bg-[#2563EB] text-white flex items-center justify-center shadow-xs">
              <Compass className="w-5 h-5" strokeWidth={2} aria-hidden="true" />
            </div>
            <span className="text-[11px] font-bold tracking-tight text-[var(--ra-ink)] mt-1.5 whitespace-nowrap">
              RoadAhead
            </span>
          </button>

          <div className="flex flex-col gap-1.5 w-full">
            {TABS.map((tab) => {
              const Icon = tab.icon;
              const isActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => onSelectTab(tab.id)}
                  aria-current={isActive ? 'page' : undefined}
                  className={`relative w-full min-h-[54px] flex flex-col items-center justify-center rounded-xl transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ra-forest)] ${
                    isActive
                      ? 'bg-[var(--ra-forest-soft)] text-[var(--ra-forest-text)]'
                      : 'text-[var(--ra-ink-subtle)] hover:bg-[var(--ra-sage)] hover:text-[var(--ra-ink)]'
                  }`}
                >
                  <div className="relative">
                    <Icon className="w-5 h-5" strokeWidth={isActive ? 2.3 : 1.85} />
                    {tab.id === 'saved' && savedCount > 0 && (
                      <span className="absolute -top-1.5 -right-2.5 min-w-[16px] h-4 px-1 rounded-full bg-[var(--ra-forest)] text-white text-[10px] font-semibold font-mono flex items-center justify-center">
                        {savedCount > 99 ? '99+' : savedCount}
                      </span>
                    )}
                  </div>
                  <span className={`text-[11px] mt-1 whitespace-nowrap ${isActive ? 'font-semibold' : 'font-medium'}`}>
                    {tab.label}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        <span className="text-[10px] font-mono tracking-wide text-[var(--ra-ink-subtle)]">CA · 13</span>
      </nav>
    </>
  );
}
