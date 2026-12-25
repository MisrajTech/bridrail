// Small facts about places, for examples and defaults that fit the shop.
export const TIME_ZONES: Record<string, string> = { SA: 'Asia/Riyadh', AE: 'Asia/Dubai', KW: 'Asia/Kuwait', BH: 'Asia/Bahrain', QA: 'Asia/Qatar', OM: 'Asia/Muscat', JO: 'Asia/Amman', EG: 'Africa/Cairo', IQ: 'Asia/Baghdad', MA: 'Africa/Casablanca', TR: 'Europe/Istanbul' };
const DIALS: Record<string, string> = { SA: '+966', AE: '+971', KW: '+965', BH: '+973', QA: '+974', OM: '+968', JO: '+962', EG: '+20', IQ: '+964', MA: '+212', TR: '+90' };
const LOCAL: Record<string, string> = { SA: '500000000', AE: '500000000', KW: '50000000', BH: '30000000', QA: '30000000', OM: '90000000', JO: '790000000', EG: '1000000000', IQ: '7900000000', MA: '600000000', TR: '5300000000' };
export const dial = (country: string): string => DIALS[country] ?? '+966';
/** Made up. Nobody is called. */
export const phone = (country: string): string => `${dial(country)}${LOCAL[country] ?? LOCAL.SA}`;
