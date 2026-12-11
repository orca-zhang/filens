type ChartExRenderModule = typeof import('./chart-ex-render');

let cached: ChartExRenderModule | undefined;

export async function ensureChartExRenderer(): Promise<ChartExRenderModule> {
  return (cached ??= await import('./chart-ex-render'));
}

export function getChartExRenderer(): ChartExRenderModule | undefined {
  return cached;
}
