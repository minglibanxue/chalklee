/**
 * Pictures that go on being redrawn after their document is closed, told to the window: when the document is closed
 * with pictures still being drawn, and when they are done. Kept apart from the redrawing itself, so the window can
 * listen without loading the editor.
 */
export type FigureBackgroundEvent =
  /** Closed with `count` pictures being drawn or in line. `stop` gives them up, as when the workspace changes. */
  | { kind: "left"; path: string; count: number; stop(): void }
  /** All of them are done, or were given up: `drawn` wait to be checked, `failed` could not be drawn. */
  | { kind: "done"; path: string; drawn: number; failed: number; stop(): void };

const listeners = new Set<(event: FigureBackgroundEvent) => void>();

export function onFigureBackground(listener: (event: FigureBackgroundEvent) => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function tellFigureBackground(event: FigureBackgroundEvent): void {
  for (const listener of [...listeners]) listener(event);
}
