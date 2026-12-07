const registrations = new WeakMap<typeof CSS, Set<string>>();

export function registerAnimationProperty(document: Document, name: string, syntax: string, initialValue: string): boolean {
  const css = document.defaultView?.CSS;
  if (typeof css?.registerProperty !== 'function') return false;
  let registered = registrations.get(css);
  if (!registered) registrations.set(css, registered = new Set());
  if (!registered.has(name)) {
    try {
      css.registerProperty({ name, syntax, inherits: false, initialValue });
    } catch (error) {
      if (!(error instanceof Error) || error.name !== 'InvalidModificationError') return false;
    }
    registered.add(name);
  }
  return true;
}
