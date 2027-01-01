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
    bgClass: 'bg-[#2563EB]/10 dark:bg-[#60A5FA]/15',
    textClass: 'text-[#1D4ED8] dark:text-[#60A5FA]',
    markerHex: '#1D4ED8',
    markerGlyph: 'F',
    group: 'highway',
  },
  ev_charging: {
    label: 'EV Charging',
    shortLabel: 'EV',
    bgClass: 'bg-[#0284C7]/12 dark:bg-[#38BDF8]/15',
    textClass: 'text-[#0369A1] dark:text-[#7DD3FC]',
    markerHex: '#0284C7',
    markerGlyph: 'EV',
    group: 'highway',
  },
  rest_area: {
    label: 'Rest Area',
    shortLabel: 'Rest Area',
    bgClass: 'bg-[#0F766E]/10 dark:bg-[#5EEAD4]/15',
    textClass: 'text-[#115E59] dark:text-[#5EEAD4]',
    markerHex: '#0F766E',
    markerGlyph: 'R',
    group: 'highway',
  },
  washroom: {
    label: 'Washroom',
    shortLabel: 'Washroom',
    bgClass: 'bg-[#334155]/10 dark:bg-[#94A3B8]/16',
    textClass: 'text-[#334155] dark:text-[#CBD5E1]',
    markerHex: '#334155',
    markerGlyph: 'W',
    group: 'facility',
  },
  restaurant: {
    label: 'Restaurant',
    shortLabel: 'Food',
    bgClass: 'bg-[#C2410C]/10 dark:bg-[#FB923C]/15',
    textClass: 'text-[#9A3412] dark:text-[#FDBA74]',
    markerHex: '#C2410C',
    markerGlyph: 'D',
    group: 'highway',
  },
  hotel: {
    label: 'Hotel / Lodging',
    shortLabel: 'Hotel',
    bgClass: 'bg-[#1E3A8A]/10 dark:bg-[#93C5FD]/15',
    textClass: 'text-[#1E3A8A] dark:text-[#93C5FD]',
    markerHex: '#1E3A8A',
    markerGlyph: 'H',
    group: 'highway',
  },
  truck_stop: {
    label: 'Truck Stop',
    shortLabel: 'Truck Stop',
    bgClass: 'bg-[#0B1224]/10 dark:bg-[#94A3B8]/18',
    textClass: 'text-[#0B1224] dark:text-[#E2E8F0]',
    markerHex: '#0B1224',
    markerGlyph: 'T',
    group: 'highway',
  },
  drinking_water: {
    label: 'Drinking Water',
    shortLabel: 'Water',
    bgClass: 'bg-[#0369A1]/10 dark:bg-[#38BDF8]/15',
    textClass: 'text-[#075985] dark:text-[#7DD3FC]',
    markerHex: '#0369A1',
    markerGlyph: 'DW',
    group: 'facility',
  },
  shower: {
    label: 'Public Shower',
    shortLabel: 'Showers',
    bgClass: 'bg-[#1D4ED8]/10 dark:bg-[#60A5FA]/15',
    textClass: 'text-[#1E40AF] dark:text-[#93C5FD]',
    markerHex: '#2563EB',
    markerGlyph: 'SH',
    group: 'facility',
  },
  picnic_site: {
    label: 'Picnic Facility',
    shortLabel: 'Picnic',
    bgClass: 'bg-[#15803D]/10 dark:bg-[#4ADE80]/15',
    textClass: 'text-[#166534] dark:text-[#86EFAC]',
    markerHex: '#15803D',
    markerGlyph: 'PC',
    group: 'outdoor',
  },
  viewpoint: {
    label: 'Scenic Viewpoint',
    shortLabel: 'Viewpoint',
    bgClass: 'bg-[#3730A3]/10 dark:bg-[#A5B4FC]/15',
    textClass: 'text-[#312E81] dark:text-[#C7D2FE]',
    markerHex: '#3730A3',
    markerGlyph: 'VP',
    group: 'outdoor',
  },
  beach: {
    label: 'Beach',
    shortLabel: 'Beach',
    bgClass: 'bg-[#0E7490]/10 dark:bg-[#22D3EE]/15',
    textClass: 'text-[#155E75] dark:text-[#67E8F9]',
    markerHex: '#0E7490',
    markerGlyph: 'B',
    group: 'outdoor',
  },
  park: {
    label: 'Park / Reserve',
    shortLabel: 'Parks',
    bgClass: 'bg-[#0F766E]/10 dark:bg-[#2DD4BF]/15',
    textClass: 'text-[#115E59] dark:text-[#5EEAD4]',
    markerHex: '#0F766E',
    markerGlyph: 'P',
    group: 'outdoor',
  },
  attraction: {
    label: 'Tourist Attraction',
    shortLabel: 'Attractions',
    bgClass: 'bg-[#BE123C]/10 dark:bg-[#FDA4AF]/15',
    textClass: 'text-[#9F1239] dark:text-[#FDA4AF]',
    markerHex: '#BE123C',
    markerGlyph: 'A',
    group: 'outdoor',
  },
  campsite: {
    label: 'Campsite / RV Park',
    shortLabel: 'Camping',
    bgClass: 'bg-[#1D4ED8]/10 dark:bg-[#60A5FA]/15',
    textClass: 'text-[#1E40AF] dark:text-[#93C5FD]',
    markerHex: '#1E40AF',
    markerGlyph: 'C',
    group: 'outdoor',
  },
  playground: {
    label: 'Playground',
    shortLabel: 'Playground',
    bgClass: 'bg-[#B45309]/10 dark:bg-[#FCD34D]/15',
    textClass: 'text-[#92400E] dark:text-[#FCD34D]',
    markerHex: '#B45309',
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
