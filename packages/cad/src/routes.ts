import { createDefaultPreviewRoutes, type FormatDefinition } from '@filens/core/preview-runtime';

export const GERBER_EXTENSIONS = ['gbr', 'ger', 'gtl', 'gbl', 'gts', 'gbs', 'gto', 'gbo', 'gtp', 'gbp', 'gko', 'gm1'];
export const EXCELLON_EXTENSIONS = ['drl', 'xln'];

export type FabricationFiletype = 'gerber' | 'drill' | 'kicad';

export function fabricationFiletype(extension: string): FabricationFiletype | undefined {
  if (GERBER_EXTENSIONS.includes(extension)) return 'gerber';
  if (EXCELLON_EXTENSIONS.includes(extension)) return 'drill';
  if (extension === 'kicad_pcb') return 'kicad';
}

export const CAD_FORMAT_ROUTES: FormatDefinition[] = [
  {
    extensions: ['cad-json'], family: 'cad', driverId: 'cad', targetFormat: 'cad-json',
    contentTypes: ['application/vnd.filens.cad+json']
  },
  {
    extensions: ['dxf'],
    family: 'cad',
    driverId: 'cad',
    targetFormat: 'dxf',
    contentTypes: ['image/vnd.dxf', 'application/dxf', 'application/x-dxf']
  },
  {
    extensions: GERBER_EXTENSIONS, family: 'cad', driverId: 'cad', targetFormat: 'gbr',
    contentTypes: ['application/vnd.gerber']
  },
  {
    extensions: EXCELLON_EXTENSIONS, family: 'cad', driverId: 'cad'
  },
  {
    extensions: ['kicad_pcb'], family: 'cad', driverId: 'cad'
  }
];

export function createCadPreviewRoutes(baseRoutes = createDefaultPreviewRoutes()): FormatDefinition[] {
  return [
    ...CAD_FORMAT_ROUTES,
    ...baseRoutes.filter((route) => !route.extensions.some((extension) =>
      extension === 'dxf' || extension === 'cad-json' || fabricationFiletype(extension)))
  ];
}
