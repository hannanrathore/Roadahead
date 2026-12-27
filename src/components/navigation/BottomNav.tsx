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
        className="lg:hidden fixed bottom-0 left-0 right-0 z-[500] h-16 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border-t border-slate-200 dark:border-slate-800 grid grid-cols-5 items-center px-1"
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
              className={`min-h-[44px] flex flex-col items-center justify-center rounded-xl transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 ${
                isActive
                  ? 'text-emerald-700 dark:text-emerald-400'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
              }`}
            >
              <div className="relative">
                <Icon className="w-[22px] h-[22px]" strokeWidth={isActive ? 2.4 : 1.9} />
                {tab.id === 'saved' && savedCount > 0 && (
                  <span className="absolute -top-1.5 -right-2.5 min-w-[16px] h-4 px-1 rounded-full bg-emerald-600 text-white text-[10px] font-semibold font-mono flex items-center justify-center">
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
        className="hidden lg:flex flex-col w-20 shrink-0 bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800 py-5 items-center justify-between z-30"
      >
        <div className="flex flex-col items-center gap-6 w-full px-2">
          <button
            type="button"
            onClick={onOpenHome}
            title="RoadAhead Home"
            aria-label="Go to RoadAhead home page"
            className="flex flex-col items-center text-center rounded-xl p-1 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600"
          >
            <div className="w-10 h-10 rounded-xl bg-emerald-700 text-white font-bold text-sm flex items-center justify-center shadow-sm">
              RA
            </div>
            <span className="text-[11px] font-bold tracking-tight text-slate-900 dark:text-slate-100 mt-1.5 whitespace-nowrap">
              RoadAhead
            </span>
          </button>

          <div className="flex flex-col gap-2 w-full">
            {TABS.map((tab) => {
              const Icon = tab.icon;
              const isActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => onSelectTab(tab.id)}
                  aria-current={isActive ? 'page' : undefined}
                  className={`w-full min-h-[52px] flex flex-col items-center justify-center rounded-xl transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 ${
                    isActive
                      ? 'bg-emerald-600/10 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-400'
                      : 'text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  <div className="relative">
                    <Icon className="w-5 h-5" strokeWidth={isActive ? 2.4 : 1.9} />
                    {tab.id === 'saved' && savedCount > 0 && (
                      <span className="absolute -top-1.5 -right-2.5 min-w-[16px] h-4 px-1 rounded-full bg-emerald-600 text-white text-[10px] font-semibold font-mono flex items-center justify-center">
                        {savedCount > 99 ? '99+' : savedCount}
                      </span>
                    )}
                  </div>
                  <span className="text-[11px] font-medium mt-1 whitespace-nowrap">{tab.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        <span className="text-[10px] font-mono text-slate-400 dark:text-slate-500">CA · 13</span>
      </nav>
    </>
  );
}
