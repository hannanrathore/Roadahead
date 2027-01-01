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
  // Keep filter strip scannable: always show the 7 core categories + any outdoor category with records (or currently active)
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
      className="flex items-center gap-5 overflow-x-auto no-scrollbar border-b border-[var(--ra-border)]"
    >
      <button
        type="button"
        onClick={() => onSelectCategory('all')}
        className={`min-h-[44px] pb-2.5 pt-1 text-xs sm:text-[13px] font-semibold whitespace-nowrap shrink-0 border-b-2 -mb-px transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ra-forest)] ${
          selectedCategory === 'all'
            ? 'border-[var(--ra-forest)] text-[var(--ra-ink)]'
            : 'border-transparent text-[var(--ra-ink-muted)] hover:text-[var(--ra-ink)]'
        }`}
      >
        All
        {counts?.all !== undefined && (
          <span className="ml-1.5 font-mono tabular-nums text-[11px] text-[var(--ra-ink-subtle)]">
            {counts.all.toLocaleString()}
          </span>
        )}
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
            className={`min-h-[44px] pb-2.5 pt-1 text-xs sm:text-[13px] font-medium whitespace-nowrap shrink-0 flex items-center gap-1.5 border-b-2 -mb-px transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ra-forest)] ${
              isActive
                ? 'border-[var(--ra-forest)] text-[var(--ra-forest-text)] font-semibold'
                : 'border-transparent text-[var(--ra-ink-muted)] hover:text-[var(--ra-ink)]'
            }`}
          >
            <CategoryIcon category={category} className="w-3.5 h-3.5 shrink-0" />
            <span>{meta.shortLabel}</span>
            {count !== undefined && (
              <span className="font-mono tabular-nums text-[11px] text-[var(--ra-ink-subtle)]">
                {count.toLocaleString()}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
