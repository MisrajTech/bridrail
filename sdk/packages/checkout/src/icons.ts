// The icons of the checkout templates: eight and an arrow, drawn for them. They are not Apple's SF Symbols.
export const icons = {
  address: 'M3 10 12 3l9 7v11h-6v-7H9v7H3Z',
  delivery: 'M2 5h12v12H2z M14 9h4l4 4v4h-8 M6 17a2 2 0 1 0 0 4 2 2 0 0 0 0-4 M18 17a2 2 0 1 0 0 4 2 2 0 0 0 0-4',
  payment: 'M5 5h14a3 3 0 0 1 3 3v8a3 3 0 0 1-3 3H5a3 3 0 0 1-3-3V8a3 3 0 0 1 3-3Z M2 10h20 M6 15h4',
  order: 'M4 7h16l1 14H3Z M8 7V5a4 4 0 0 1 8 0v2',
  location: 'M12 22S4 14 4 10a8 8 0 0 1 16 0c0 4-8 12-8 12Z M12 7a3 3 0 1 0 0 6 3 3 0 0 0 0-6',
  schedule: 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20 M12 6v6l4 2',
  secure: 'M5 10h14v11H5Z M8 10V6a4 4 0 0 1 8 0v4',
  success: 'm5 12 4 4L19 6',
  arrow: 'M5 12h14m-6-6 6 6-6 6',
} as const;
export type IconName = keyof typeof icons;
/** The icon as markup, for templates and pages of your own. It takes the colour of the text. */
export const iconSvg = (name: IconName, size = 24): string => `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${icons[name]}"/></svg>`;
