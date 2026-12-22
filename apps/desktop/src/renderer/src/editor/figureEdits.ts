type End = () => Promise<boolean>;

let held: End | null = null;
const listeners = new Set<() => void>();
const changed = () => listeners.forEach(listener => listener());

/** The picture being changed by hand holds what was done to it here, so closing the window ends that first. */
export function holdFigureEdit(end: End) {
  held = end;
  changed();
  return () => { if (held === end) { held = null; changed(); } };
}
export const hasFigureEdit = () => held !== null;
export function subscribeFigureEdit(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
/** Saves the picture and goes back to the paper; false when it could not be saved and stays open with the reason. */
export const endFigureEdit = () => held ? held() : Promise.resolve(true);
