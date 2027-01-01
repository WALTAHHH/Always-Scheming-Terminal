/**
 * Repeats `fn` every `ms` while the browser tab is on screen, and stops while
 * it is hidden. Coming back after `ms` or more runs it at once, so the reader
 * sees fresh data. With `immediate`, it also runs at the start, or on first
 * showing when the tab opened in the background. Returns the clean-up.
 * A short look away restarts the wait, so the next run can come a little late.
 *
 * A tab left open in the background used to ask the server for new data all
 * day, which spent most of the hosting plan's processing time (decision 072).
 */
export function everyWhileVisible(fn: () => void, ms: number, { immediate = false } = {}): () => void {
  let last = Date.now();
  let timer: ReturnType<typeof setInterval> | undefined;
  const run = () => {
    last = Date.now();
    fn();
  };
  const sync = () => {
    clearInterval(timer);
    if (document.hidden) return;
    if (Date.now() - last >= ms) run();
    timer = setInterval(run, ms);
  };
  if (immediate) last = -Infinity;
  sync();
  document.addEventListener("visibilitychange", sync);
  return () => {
    clearInterval(timer);
    document.removeEventListener("visibilitychange", sync);
  };
}
