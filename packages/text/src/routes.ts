import { DEFAULT_FORMAT_ROUTES, type FormatDefinition } from '@filens/core/preview-runtime';
import { createEbookPreviewRoutes } from '@filens/books/routes';

export const SCIENTIFIC_FORMAT_ROUTES: FormatDefinition[] = [
  {
    extensions: ['tex', 'latex', 'ltx'],
    family: 'flow',
    driverId: 'scientific',
    targetFormat: 'tex',
    contentTypes: ['application/x-tex', 'text/x-tex']
  },
  {
    extensions: ['nb', 'wl', 'wls'],
    family: 'flow',
    driverId: 'scientific',
    targetFormat: 'nb',
    contentTypes: ['application/vnd.wolfram.mathematica', 'application/mathematica', 'application/vnd.wolfram.wl', 'text/x-wolfram']
  }
];

const SCIENTIFIC_EXTENSIONS = new Set(SCIENTIFIC_FORMAT_ROUTES.flatMap((route) => route.extensions));
const TEXT_DRIVER_IDS = new Set(['text', 'html']);
const TEXT_CORE_ROUTES = DEFAULT_FORMAT_ROUTES.filter((route) => TEXT_DRIVER_IDS.has(route.driverId));

export function createTextPreviewRoutes(baseRoutes = TEXT_CORE_ROUTES): FormatDefinition[] {
  const withEbook = createEbookPreviewRoutes(baseRoutes);
  return [
    ...SCIENTIFIC_FORMAT_ROUTES,
    ...withEbook.map((route) => {
      if (!route.extensions.some((ext) => SCIENTIFIC_EXTENSIONS.has(ext))) return route;
      const remaining = route.extensions.filter((ext) => !SCIENTIFIC_EXTENSIONS.has(ext));
      return remaining.length ? { ...route, extensions: remaining } : null;
    }).filter((route): route is FormatDefinition => route !== null)
  ];
}
