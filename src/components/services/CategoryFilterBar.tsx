import type { ServiceCategory } from '../../types/roadahead';
import { CATEGORY_META, CategoryIcon } from '../common/CategoryIcon';

interface CategoryFilterBarProps {
  selectedCategory: ServiceCategory | 'all';
  onSelectCategory: (category: ServiceCategory | 'all') => void;
  counts?: Partial<Record<ServiceCategory | 'all', number>>;
}

const ORDERED_CATEGORIES: ServiceCategory[] = [
  // Core highway travel services first
  'fuel',
  'ev_charging',
  'rest_area',
  'washroom',
  'restaurant',
  'hotel',
  'truck_stop',
  // Practical roadside facilities
  'drinking_water',
  'shower',
  'picnic_site',
  // Outdoor & scenic stops
  'viewpoint',
  'campsite',
  'beach',
  'park',
  'attraction',
  'playground',
];

const CORE_CATEGORIES = new Set<ServiceCategory>([
  'fuel',
  'ev_charging',
  'rest_area',
  'washroom',
  'restaurant',
  'hotel',
  'truck_stop',
]);

export function CategoryFilterBar({
  selectedCategory,
  onSelectCategory,
  counts,
}: CategoryFilterBarProps) {
  // Keep mobile filter strip scannable: always show the 7 core categories + any Phase 6 category with records (or currently active)
  const visibleCategories = ORDERED_CATEGORIES.filter((cat) => {
    if (!counts) return true;
    if (CORE_CATEGORIES.has(cat)) return true;
    if (selectedCategory === cat) return true;
    return (counts[cat] ?? 0) > 0;
  });

  return (
    <div
      role="group"
      aria-label="Filter highway services and outdoor stops by category"
      className="flex items-center gap-1.5 overflow-x-auto no-scrollbar py-0.5"
    >
      <button
        type="button"
        onClick={() => onSelectCategory('all')}
        className={`min-h-[40px] px-3.5 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 transition-colors border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 ${
          selectedCategory === 'all'
            ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 border-slate-900 dark:border-slate-100 shadow-sm'
            : 'bg-white/95 dark:bg-slate-900/95 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800'
        }`}
      >
        All{counts?.all !== undefined ? ` (${counts.all})` : ''}
      </button>

      {visibleCategories.map((category) => {
        const meta = CATEGORY_META[category];
        const isActive = selectedCategory === category;
        const count = counts?.[category];
        return (
          <button
            key={category}
            type="button"
            onClick={() => onSelectCategory(category)}
            className={`min-h-[40px] px-3 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 flex items-center gap-1.5 transition-colors border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 ${
              isActive
                ? 'bg-emerald-700 text-white border-emerald-700 shadow-sm'
                : 'bg-white/95 dark:bg-slate-900/95 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800'
            }`}
          >
            <CategoryIcon category={category} className="w-3.5 h-3.5 shrink-0" />
            <span>
              {meta.shortLabel}
              {count !== undefined ? ` (${count})` : ''}
            </span>
          </button>
        );
      })}
    </div>
  );
}
