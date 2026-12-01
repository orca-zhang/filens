export interface Converter {
  viewBox: number[];
  units: 'mm' | 'in';
  on(event: 'warning', listener: (warning: { message: string; line: number }) => void): void;
}

export default function gerberToSvg(
  source: string,
  options: { id: string; filetype: 'gerber' | 'drill'; attributes: Record<string, string> },
  done: (error: Error | null, svg: string) => void
): Converter;
