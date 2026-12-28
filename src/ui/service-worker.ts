/**
 * GitHub Pages cannot send the two headers that unlock multi-core processing, so the service
 * worker adds them. They only apply from the second load, hence one automatic reload.
 */
export async function setUpServiceWorker(): Promise<void> {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;
  try {
    await navigator.serviceWorker.register(`sw.js?v=${encodeURIComponent(__BUILD__)}`);
    if (self.crossOriginIsolated || sessionStorage.getItem('reloaded')) return;
    await navigator.serviceWorker.ready;
    sessionStorage.setItem('reloaded', '1');
    location.reload();
    await new Promise(() => {});
  } catch (error) {
    console.warn('Service worker unavailable:', error);
  }
}
