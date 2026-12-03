/**
 * Runs once the window has shown what was just rendered, so a spinner set before heavy work, such as building or
 * taking down a long paper's editor, is on screen while that work holds up the window. A window that draws no frames
 * (hidden or minimised) still goes on after a short wait. Returns a function that cancels the call.
 */
export function afterNextPaint(run: () => void, fallbackMs = 250): () => void {
  let settled = false;
  let frame = 0;
  let afterFrame: number | undefined;
  const cancel = () => {
    settled = true;
    if (frame && typeof cancelAnimationFrame === "function") cancelAnimationFrame(frame);
    window.clearTimeout(afterFrame);
    window.clearTimeout(fallback);
  };
  const finish = () => {
    if (settled) return;
    cancel();
    run();
  };
  // A frame's callbacks run before it is drawn; a task queued from one runs after it.
  if (typeof requestAnimationFrame === "function") frame = requestAnimationFrame(() => { afterFrame = window.setTimeout(finish, 0); });
  const fallback = window.setTimeout(finish, fallbackMs);
  return cancel;
}

export function nextPaint(): Promise<void> {
  return new Promise(resolve => { afterNextPaint(resolve); });
}
