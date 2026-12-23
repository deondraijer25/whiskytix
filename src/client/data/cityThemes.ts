export type CityKey = 'denhaag' | 'amsterdam' | 'gent';

export interface CityTheme {
  id: CityKey;
  label: string;
  primary: string;
  light: string;
  border: string;
  gradientClass: string;
  badgeClass: string;
  activeBtnClass: string;
  textClass: string;
  dotBg: string;
  progressBg: string;
  checkboxAccent: string;
  softBg: string;
  hoverBg: string;
  borderLeft: string;
  statusAvailableClass: string;
  activeRowClass: string;
}

export const CITY_THEMES: Record<CityKey, CityTheme> = {
  denhaag: {
    id: 'denhaag',
    label: 'Den Haag',
    primary: '#006448',
    light: '#d8e7e2',
    border: '#8ba198',
    gradientClass: 'bg-gradient-to-br from-[#003B2A] via-[#006448] to-[#047857]',
    badgeClass: 'bg-[#d8e7e2] text-[#006448] border-[#8ba198]',
    activeBtnClass: 'bg-[#006448] text-white',
    textClass: 'text-[#006448]',
    dotBg: 'bg-[#006448]',
    progressBg: 'bg-[#006448]',
    checkboxAccent: 'accent-[#006448]',
    softBg: 'bg-[#d8e7e2]',
    hoverBg: 'hover:bg-[#d8e7e2]',
    borderLeft: 'border-[#006448]',
    statusAvailableClass: 'bg-emerald-100 text-[#006448] border-[#006448]',
    activeRowClass: 'bg-[#d8e7e2] text-[#006448] border-l-4 border-[#006448]',
  },
  amsterdam: {
    id: 'amsterdam',
    label: 'Amsterdam',
    primary: '#8C0223',
    light: '#FCE8EC',
    border: '#F5B7C2',
    gradientClass: 'bg-gradient-to-br from-[#5C0117] via-[#8C0223] to-[#B91C1C]',
    badgeClass: 'bg-[#FCE8EC] text-[#8C0223] border-[#F5B7C2]',
    activeBtnClass: 'bg-[#8C0223] text-white',
    textClass: 'text-[#8C0223]',
    dotBg: 'bg-[#8C0223]',
    progressBg: 'bg-[#8C0223]',
    checkboxAccent: 'accent-[#8C0223]',
    softBg: 'bg-[#FCE8EC]',
    hoverBg: 'hover:bg-[#FCE8EC]',
    borderLeft: 'border-[#8C0223]',
    statusAvailableClass: 'bg-[#FCE8EC] text-[#8C0223] border-[#8C0223]',
    activeRowClass: 'bg-[#FCE8EC] text-[#8C0223] border-l-4 border-[#8C0223]',
  },
  gent: {
    id: 'gent',
    label: 'Gent',
    primary: '#1E3A8A',
    light: '#EBF3FB',
    border: '#BFDBFE',
    gradientClass: 'bg-gradient-to-br from-[#172554] via-[#1E3A8A] to-[#1D4ED8]',
    badgeClass: 'bg-[#EBF3FB] text-[#1E3A8A] border-[#BFDBFE]',
    activeBtnClass: 'bg-[#1E3A8A] text-white',
    textClass: 'text-[#1E3A8A]',
    dotBg: 'bg-[#1E3A8A]',
    progressBg: 'bg-[#1E3A8A]',
    checkboxAccent: 'accent-[#1E3A8A]',
    softBg: 'bg-[#EBF3FB]',
    hoverBg: 'hover:bg-[#EBF3FB]',
    borderLeft: 'border-[#1E3A8A]',
    statusAvailableClass: 'bg-[#EBF3FB] text-[#1E3A8A] border-[#1E3A8A]',
    activeRowClass: 'bg-[#EBF3FB] text-[#1E3A8A] border-l-4 border-[#1E3A8A]',
  },
};

export function getCityTheme(cityId?: string | null): CityTheme {
  const norm = (cityId || '').toLowerCase().trim();
  if (norm === 'amsterdam') return CITY_THEMES.amsterdam;
  if (norm === 'gent') return CITY_THEMES.gent;
  return CITY_THEMES.denhaag;
}
