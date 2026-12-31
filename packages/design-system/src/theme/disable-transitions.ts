const DISABLE_TRANSITIONS_CLASS = 'guara-disable-transitions';

export function disableTransitions(
  doc: Document | undefined = globalThis.document,
  win: (Window & typeof globalThis) | undefined = globalThis.window,
): void {
  if (!doc) {
    return;
  }
  const root = doc.documentElement;
  root.classList.add(DISABLE_TRANSITIONS_CLASS);
  void root.offsetHeight;

  const schedule = win?.requestAnimationFrame ?? globalThis.requestAnimationFrame;
  if (typeof schedule === 'function') {
    schedule(() => {
      root.classList.remove(DISABLE_TRANSITIONS_CLASS);
    });
    return;
  }
  root.classList.remove(DISABLE_TRANSITIONS_CLASS);
}
