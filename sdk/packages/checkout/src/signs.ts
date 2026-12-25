// Currency signs as outlines. Unicode has the new ones of the region (U+20C1 since version 17, U+20C3 and U+20C4 since 18),
// but most devices have no font with them yet and would show an empty box.
//
// Drawn as the Saudi Central Bank's guidelines ask: left of the number in every language and left of a minus sign,
// with a space between, as tall as the digits, never stretched, in the colour of the text.

export interface CurrencySign { width: number; height: number; path: string }

export const signs: Readonly<Record<string, CurrencySign>> = {
  /** Saudi riyal. Compared with the bank's own image: the same outline. */
  SAR: { width: 1124.14, height: 1256.39, path: 'M699.62,1113.02h0c-20.06,44.48-33.32,92.75-38.4,143.37l424.51-90.24c20.06-44.47,33.31-92.75,38.4-143.37l-424.51,90.24ZM1085.73,895.8c20.06-44.47,33.32-92.75,38.4-143.37l-330.68,70.33v-135.2l292.27-62.11c20.06-44.47,33.32-92.75,38.4-143.37l-330.68,70.27V66.13c-50.67,28.45-95.67,66.32-132.25,110.99v403.35l-132.25,28.11V0c-50.67,28.44-95.67,66.32-132.25,110.99v525.69l-295.91,62.88c-20.06,44.47-33.33,92.75-38.42,143.37l334.33-71.05v170.26l-358.3,76.14c-20.06,44.47-33.32,92.75-38.4,143.37l375.04-79.7c30.53-6.35,56.77-24.4,73.83-49.24l68.78-101.97v-.02c7.14-10.55,11.3-23.27,11.3-36.97v-149.98l132.25-28.11v270.4l424.53-90.28Z' },
  /** Omani rial, as the Central Bank of Oman published it in November 2025; redrawn, 99.8 % the same area as its own image. */
  OMR: { width: 1000, height: 528, path: 'M0 528L54 429H430L380 378.7H82L136 281H346C346.5 245 349 224 353 202.9C364.1 148.6 387.5 95.9 419.5 53.6C424.6 46.9 431.4 39.2 437.9 32.8C473.5 -2.2 514.9 -8.9 568 11.7C586 18.6 612 33 630.4 46.7C656.4 65.3 673.5 80.7 676.2 86.6C679.4 93.4 674.2 116.7 654 186C645.2 216.3 638.5 241 635.5 255C625 243.5 614 233 605.3 225.1C576.1 197.2 552.8 179.8 525.8 165.7C509.4 157.1 489.9 151 473.9 149.3C448.2 146.7 422.1 154.8 403.5 171.1C384.1 188.1 385.2 214.3 406.7 245.2C415.9 258.5 427 271 437 281H1000L946 378.7L545 376V380C556 387.3 566 392.1 574.4 395.3C606 408 645 420 676 426L918.5 429L864 528Z' },
  /** Turkish lira. */
  TRY: { width: 1032, height: 1510, path: 'M425 0V1490L198 1498V0ZM801 823H1032Q1032 1051 954 1204Q877 1357 740 1434Q602 1510 420 1510Q360 1510 300 1506Q239 1503 198 1498L420 1310Q530 1310 616 1262Q702 1215 752 1108Q802 1001 801 823ZM706 115V309L0 593V400ZM706 454V645L0 930V737Z' },
  /** UAE dirham. */
  AED: { width: 1000, height: 870, path: 'm88.3 1c0.4 0.6 2.6 3.3 4.7 5.9 15.3 18.2 26.8 47.8 33 85.1 4.1 24.5 4.3 32.2 4.3 125.6v87h-41.8c-38.2 0-42.6-0.2-50.1-1.7-11.8-2.5-24-9.2-32.2-17.8-6.5-6.9-6.3-7.3-5.9 13.6 0.5 17.3 0.7 19.2 3.2 28.6 4 14.9 9.5 26 17.8 35.9 11.3 13.6 22.8 21.2 39.2 26.3 3.5 1 10.9 1.4 37.1 1.6l32.7 0.5v43.3 43.4l-46.1-0.3-46.3-0.3-8-3.2c-9.5-3.8-13.8-6.6-23.1-14.9l-6.8-6.1 0.4 19.1c0.5 17.7 0.6 19.7 3.1 28.7 8.7 31.8 29.7 54.5 57.4 61.9 6.9 1.9 9.6 2 38.5 2.4l30.9 0.4v89.6c0 54.1-0.3 94-0.8 100.8-0.5 6.2-2.1 17.8-3.5 25.9-6.5 37.3-18.2 65.4-35 83.6l-3.4 3.7h169.1c101.1 0 176.7-0.4 187.8-0.9 19.5-1 63-5.3 72.8-7.4 3.1-0.6 8.9-1.5 12.7-2.1 8.1-1.2 21.5-4 40.8-8.9 27.2-6.8 52-15.3 76.3-26.1 7.6-3.4 29.4-14.5 35.2-18 3.1-1.8 6.8-4 8.2-4.7 3.9-2.1 10.4-6.3 19.9-13.1 4.7-3.4 9.4-6.7 10.4-7.4 4.2-2.8 18.7-14.9 25.3-21 25.1-23.1 46.1-48.8 62.4-76.3 2.3-4 5.3-9 6.6-11.1 3.3-5.6 16.9-33.6 18.2-37.8 0.6-1.9 1.4-3.9 1.8-4.3 2.6-3.4 17.6-50.6 19.4-60.9 0.6-3.3 0.9-3.8 3.4-4.3 1.6-0.3 24.9-0.3 51.8-0.1 53.8 0.4 53.8 0.4 65.7 5.9 6.7 3.1 8.7 4.5 16.1 11.2 9.7 8.7 8.8 10.1 8.2-11.7-0.4-12.8-0.9-20.7-1.8-23.9-3.4-12.3-4.2-14.9-7.2-21.1-9.8-21.4-26.2-36.7-47.2-44l-8.2-3-33.4-0.4-33.3-0.5 0.4-11.7c0.4-15.4 0.4-45.9-0.1-61.6l-0.4-12.6 44.6-0.2c38.2-0.2 45.3 0 49.5 1.1 12.6 3.5 21.1 8.3 31.5 17.8l5.8 5.4v-14.8c0-17.6-0.9-25.4-4.5-37-7.1-23.5-21.1-41-41.1-51.8-13-7-13.8-7.2-58.5-7.5-26.2-0.2-39.9-0.6-40.6-1.2-0.6-0.6-1.1-1.6-1.1-2.4 0-0.8-1.5-7.1-3.5-13.9-23.4-82.7-67.1-148.4-131-197.1-8.7-6.7-30-20.8-38.6-25.6-3.3-1.9-6.9-3.9-7.8-4.5-4.2-2.3-28.3-14.1-34.3-16.6-3.6-1.6-8.3-3.6-10.4-4.4-35.3-15.3-94.5-29.8-139.7-34.3-7.4-0.7-17.2-1.8-21.7-2.2-20.4-2.3-48.7-2.6-209.4-2.6-135.8 0-169.9 0.3-169.4 1zm330.7 43.3c33.8 2 54.6 4.6 78.9 10.5 74.2 17.6 126.4 54.8 164.3 117 3.5 5.8 18.3 36 20.5 42.1 10.5 28.3 15.6 45.1 20.1 67.3 1.1 5.4 2.6 12.6 3.3 16 0.7 3.3 1 6.4 0.7 6.7-0.5 0.4-100.9 0.6-223.3 0.5l-222.5-0.2-0.3-128.5c-0.1-70.6 0-129.3 0.3-130.4l0.4-1.9h71.1c39 0 78 0.4 86.5 0.9zm297.5 350.3c0.7 4.3 0.7 77.3 0 80.9l-0.6 2.7-227.5-0.2-227.4-0.3-0.2-42.4c-0.2-23.3 0-42.7 0.2-43.1 0.3-0.5 97.2-0.8 227.7-0.8h227.2zm-10.2 171.7c0.5 1.5-1.9 13.8-6.8 33.8-5.6 22.5-13.2 45.2-20.9 62-3.8 8.6-13.3 27.2-15.6 30.7-1.1 1.6-4.3 6.7-7.1 11.2-18 28.2-43.7 53.9-73 72.9-10.7 6.8-32.7 18.4-38.6 20.2-1.2 0.3-2.5 0.9-3 1.3-0.7 0.6-9.8 4-20.4 7.8-19.5 6.9-56.6 14.4-86.4 17.5-19.3 1.9-22.4 2-96.7 2h-76.9v-129.7-129.8l220.9-0.4c121.5-0.2 221.6-0.5 222.4-0.7 0.9-0.1 1.8 0.5 2.1 1.2z' },
};

const known: Record<string, CurrencySign> = { ...signs };

/** Draws these signs too, everywhere in the checkout: those of `bridrail-fintech-checkout/marks`, or your own outlines. Call it before the first price is shown. */
export function addSigns(more: Readonly<Record<string, CurrencySign>>): void {
  for (const [currency, sign] of Object.entries(more)) if (/^[A-Z]{3}$/.test(currency)) known[currency] = sign;
}

/** The outline that stands for this currency now, if there is one. */
export const signOf = (currency: string): CurrencySign | undefined => Object.hasOwn(known, currency) ? known[currency] : undefined;

/** The sign's size as attributes, so that it is right even where a Content-Security-Policy refuses styles. */
export const signSize = ({ width, height }: CurrencySign, tall = 0.72) => ({ viewBox: `0 0 ${width} ${height}`, height: `${tall}em`, width: `${((tall * width) / height).toFixed(3)}em` });

/** The sign alone, as a piece of SVG for a page made of text, such as an e-mail or a template. */
export function signSvg(currency: string): string | undefined {
  const sign = signOf(currency);
  if (!sign) return undefined;
  const { viewBox, height, width } = signSize(sign);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}" width="${width}" height="${height}" fill="currentColor" role="img" aria-label="${currency}"><path d="${sign.path}"/></svg>`;
}
