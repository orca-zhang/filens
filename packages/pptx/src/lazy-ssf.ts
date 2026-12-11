type SsfModule = typeof import('ssf');

let loaded: SsfModule | undefined;
let loading: Promise<SsfModule> | undefined;

export function getSsf(): SsfModule | undefined {
  return loaded;
}

export function ensureSsf(): Promise<SsfModule> {
  if (loaded) return Promise.resolve(loaded);
  return (loading ??= import('ssf').then((mod) => {
    const resolved = (mod as unknown as { default?: SsfModule }).default ?? (mod as unknown as SsfModule);
    loaded = resolved;
    return resolved;
  }));
}
