/** Keeps the screen on while there is work to do. iOS lets go whenever the app is hidden, so it asks again on return. */
let wanted = false;
let lock: WakeLockSentinel | null = null;

async function ask(): Promise<void> {
  if (!wanted || document.hidden || lock) return;
  const got = (await navigator.wakeLock?.request('screen').catch(() => null)) ?? null;
  if (!got) return;
  if (!wanted || lock) return void got.release().catch(() => {});
  lock = got;
  got.addEventListener('release', () => {
    if (lock === got) lock = null;
  });
}
if (typeof document !== 'undefined') document.addEventListener('visibilitychange', () => void ask());

export function keepAwake(on: boolean): void {
  wanted = on;
  if (on) void ask();
  else {
    void lock?.release().catch(() => {});
    lock = null;
  }
}
export const isAwake = (): boolean => lock !== null;
