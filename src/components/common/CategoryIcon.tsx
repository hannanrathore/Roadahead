import {
  Bath,
  BedDouble,
  Binoculars,
  Droplets,
  Fuel,
  Landmark,
  ShowerHead,
  Smile,
  TentTree,
  TreePine,
  Trees,
  Truck,
  Utensils,
  Waves,
  Zap,
} from 'lucide-react';
import type { ServiceCategory } from '../../types/roadahead';

interface CategoryMeta {
  label: string;
  shortLabel: string;
  bgClass: string;
  textClass: string;
  markerHex: string;
  markerGlyph: string;
  group: 'highway' | 'facility' | 'outdoor';
}

export const CATEGORY_META: Record<ServiceCategory, CategoryMeta> = {
  fuel: {
    label: 'Fuel Station',
    shortLabel: 'Fuel',
    bgClass: 'bg-emerald-600/10 dark:bg-emerald-500/15',
    textClass: 'text-emerald-700 dark:text-emerald-400',
    markerHex: '#059669',
    markerGlyph: 'F',
    group: 'highway',
  },
  ev_charging: {
    label: 'EV Charging',
    shortLabel: 'EV',
    bgClass: 'bg-sky-600/10 dark:bg-sky-500/15',
    textClass: 'text-sky-700 dark:text-sky-400',
    markerHex: '#0284c7',
    markerGlyph: 'EV',
    group: 'highway',
  },
  rest_area: {
    label: 'Rest Area',
    shortLabel: 'Rest Area',
    bgClass: 'bg-teal-600/10 dark:bg-teal-500/15',
    textClass: 'text-teal-700 dark:text-teal-400',
    markerHex: '#0d9488',
    markerGlyph: 'R',
    group: 'highway',
  },
  washroom: {
    label: 'Washroom',
    shortLabel: 'Washroom',
    bgClass: 'bg-indigo-600/10 dark:bg-indigo-500/15',
    textClass: 'text-indigo-700 dark:text-indigo-400',
    markerHex: '#4f46e5',
    markerGlyph: 'W',
    group: 'facility',
  },
  restaurant: {
    label: 'Restaurant',
    shortLabel: 'Food',
    bgClass: 'bg-amber-600/10 dark:bg-amber-500/15',
    textClass: 'text-amber-700 dark:text-amber-400',
    markerHex: '#d97706',
    markerGlyph: 'D',
    group: 'highway',
  },
  hotel: {
    label: 'Hotel / Lodging',
    shortLabel: 'Hotel',
    bgClass: 'bg-slate-600/10 dark:bg-slate-500/20',
    textClass: 'text-slate-700 dark:text-slate-300',
    markerHex: '#475569',
    markerGlyph: 'H',
    group: 'highway',
  },
  truck_stop: {
    label: 'Truck Stop',
    shortLabel: 'Truck Stop',
    bgClass: 'bg-orange-600/10 dark:bg-orange-500/15',
    textClass: 'text-orange-700 dark:text-orange-400',
    markerHex: '#ea580c',
    markerGlyph: 'T',
    group: 'highway',
  },
  drinking_water: {
    label: 'Drinking Water',
    shortLabel: 'Water',
    bgClass: 'bg-cyan-600/10 dark:bg-cyan-500/15',
    textClass: 'text-cyan-700 dark:text-cyan-400',
    markerHex: '#0891b2',
    markerGlyph: 'DW',
    group: 'facility',
  },
  shower: {
    label: 'Public Shower',
    shortLabel: 'Showers',
    bgClass: 'bg-blue-600/10 dark:bg-blue-500/15',
    textClass: 'text-blue-700 dark:text-blue-400',
    markerHex: '#2563eb',
    markerGlyph: 'SH',
    group: 'facility',
  },
  picnic_site: {
    label: 'Picnic Facility',
    shortLabel: 'Picnic',
    bgClass: 'bg-lime-600/10 dark:bg-lime-500/15',
    textClass: 'text-lime-700 dark:text-lime-400',
    markerHex: '#65a30d',
    markerGlyph: 'PC',
    group: 'outdoor',
  },
  viewpoint: {
    label: 'Scenic Viewpoint',
    shortLabel: 'Viewpoint',
    bgClass: 'bg-violet-600/10 dark:bg-violet-500/15',
    textClass: 'text-violet-700 dark:text-violet-400',
    markerHex: '#7c3aed',
    markerGlyph: 'VP',
    group: 'outdoor',
  },
  beach: {
    label: 'Beach',
    shortLabel: 'Beach',
    bgClass: 'bg-cyan-700/10 dark:bg-cyan-500/15',
    textClass: 'text-cyan-800 dark:text-cyan-300',
    markerHex: '#0e7490',
    markerGlyph: 'B',
    group: 'outdoor',
  },
  park: {
    label: 'Park / Reserve',
    shortLabel: 'Parks',
    bgClass: 'bg-green-600/10 dark:bg-green-500/15',
    textClass: 'text-green-700 dark:text-green-400',
    markerHex: '#16a34a',
    markerGlyph: 'P',
    group: 'outdoor',
  },
  attraction: {
    label: 'Tourist Attraction',
    shortLabel: 'Attractions',
    bgClass: 'bg-rose-600/10 dark:bg-rose-500/15',
    textClass: 'text-rose-700 dark:text-rose-400',
    markerHex: '#e11d48',
    markerGlyph: 'A',
    group: 'outdoor',
  },
  campsite: {
    label: 'Campsite / RV Park',
    shortLabel: 'Camping',
    bgClass: 'bg-emerald-700/10 dark:bg-emerald-500/15',
    textClass: 'text-emerald-800 dark:text-emerald-300',
    markerHex: '#047857',
    markerGlyph: 'C',
    group: 'outdoor',
  },
  playground: {
    label: 'Playground',
    shortLabel: 'Playground',
    bgClass: 'bg-fuchsia-600/10 dark:bg-fuchsia-500/15',
    textClass: 'text-fuchsia-700 dark:text-fuchsia-400',
    markerHex: '#c026d3',
    markerGlyph: 'PL',
    group: 'outdoor',
  },
};

export function CategoryIcon({
  category,
  className = 'w-4 h-4',
}: {
  category: ServiceCategory;
  className?: string;
}) {
  switch (category) {
    case 'fuel':
      return <Fuel className={className} aria-hidden="true" />;
    case 'ev_charging':
      return <Zap className={className} aria-hidden="true" />;
    case 'rest_area':
      return <Trees className={className} aria-hidden="true" />;
    case 'washroom':
      return <Bath className={className} aria-hidden="true" />;
    case 'restaurant':
      return <Utensils className={className} aria-hidden="true" />;
    case 'hotel':
      return <BedDouble className={className} aria-hidden="true" />;
    case 'truck_stop':
      return <Truck className={className} aria-hidden="true" />;
    case 'drinking_water':
      return <Droplets className={className} aria-hidden="true" />;
    case 'shower':
      return <ShowerHead className={className} aria-hidden="true" />;
    case 'picnic_site':
      return <Trees className={className} aria-hidden="true" />;
    case 'viewpoint':
      return <Binoculars className={className} aria-hidden="true" />;
    case 'beach':
      return <Waves className={className} aria-hidden="true" />;
    case 'park':
      return <TreePine className={className} aria-hidden="true" />;
    case 'attraction':
      return <Landmark className={className} aria-hidden="true" />;
    case 'campsite':
      return <TentTree className={className} aria-hidden="true" />;
    case 'playground':
      return <Smile className={className} aria-hidden="true" />;
  }
}
