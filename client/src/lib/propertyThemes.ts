import type { ColorGroup } from '@monopoly/engine';
import brazil from '../assets/flags/br.png';
import china from '../assets/flags/cn.png';
import germany from '../assets/flags/de.png';
import france from '../assets/flags/fr.png';
import unitedKingdom from '../assets/flags/gb.png';
import italy from '../assets/flags/it.png';
import sriLanka from '../assets/flags/lk.png';
import unitedStates from '../assets/flags/us.png';

interface PropertyTheme {
  country: string;
  flag: string;
  accent: string;
  shade: string;
}

// National flags from FlagCDN (https://flagcdn.com), bundled for use offline.
export const PROPERTY_THEMES: Record<ColorGroup, PropertyTheme> = {
  brown: { country: 'Sri Lanka', flag: sriLanka, accent: '#c17b53', shade: '#632b3f' },
  sky: { country: 'Brazil', flag: brazil, accent: '#42cc91', shade: '#174c65' },
  magenta: { country: 'France', flag: france, accent: '#b58dff', shade: '#3b2b63' },
  amber: { country: 'Germany', flag: germany, accent: '#f38843', shade: '#5a3025' },
  crimson: { country: 'United States', flag: unitedStates, accent: '#f46a8a', shade: '#3b2e5a' },
  gold: { country: 'China', flag: china, accent: '#f5c345', shade: '#6b3031' },
  emerald: { country: 'Italy', flag: italy, accent: '#6add7c', shade: '#204a36' },
  sapphire: { country: 'United Kingdom', flag: unitedKingdom, accent: '#678df8', shade: '#23386a' },
};
