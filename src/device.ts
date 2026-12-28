/** What this phone and browser can do. Facts are detected, not assumed from the iOS version. */
import { hasJSPI, hasWebGPU } from './engine';

export interface DeviceFacts {
  browser: string;
  homeScreen: boolean;
  webgpu: string;
  jspi: boolean;
  isolated: boolean;
  cores: number;
  wakeLock: boolean;
  opfs: boolean;
  encoders: string;
  storage: string;
}

export const isHomeScreen = (): boolean =>
  matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;

/** Newer versions of Safari freeze the iOS number they report, so Safari's own version is the reliable one. */
export function browserName(ua: string): string {
  const version = /Version\/([\d.]+)/.exec(ua)?.[1];
  const ios = /(?:iPhone )?OS (\d+)[_.](\d+)/.exec(ua);
  if (/iPhone/.test(ua)) return version ? `Safari ${version} on iPhone` : `iPhone web app (reports iOS ${ios ? `${ios[1]}.${ios[2]}` : '?'})`;
  return /(Chrome|Firefox)\/[\d]+/.exec(ua)?.[0].replace('/', ' ') ?? 'Unknown browser';
}

export async function deviceFacts(): Promise<DeviceFacts> {
  let webgpu = 'Not available';
  if (hasWebGPU()) {
    const adapter = await navigator.gpu.requestAdapter().catch(() => null);
    webgpu = adapter ? `Available${adapter.features.has('shader-f16') ? ', with 16-bit maths' : ''}` : 'Present, but it would not start';
  }
  const encoders: string[] = [];
  if ('AudioEncoder' in self) {
    for (const [name, codec] of [['AAC', 'mp4a.40.2'], ['Opus', 'opus']]) {
      for (const sampleRate of [24000, 48000]) {
        const { supported } = await AudioEncoder.isConfigSupported({ codec, sampleRate, numberOfChannels: 1, bitrate: 48000 }).catch(() => ({ supported: false }));
        if (supported) encoders.push(`${name} ${sampleRate / 1000} kHz`);
      }
    }
  }
  const { quota = 0, usage = 0 } = (await navigator.storage?.estimate?.().catch(() => undefined)) ?? {};
  const opfs = await navigator.storage?.getDirectory?.().then(() => true, () => false) ?? false;
  return {
    browser: browserName(navigator.userAgent),
    homeScreen: isHomeScreen(),
    webgpu,
    jspi: hasJSPI(),
    isolated: self.crossOriginIsolated,
    cores: navigator.hardwareConcurrency || 1,
    wakeLock: 'wakeLock' in navigator,
    opfs,
    encoders: encoders.join(', ') || 'None built in',
    storage: quota ? `${(usage / 1e6).toFixed(0)} MB used of ${(quota / 1e9).toFixed(1)} GB allowed` : 'Unknown',
  };
}

export const deviceRows = (f: DeviceFacts): [string, string][] => [
  ['Browser', f.browser],
  ['Opened from', f.homeScreen ? 'Home Screen' : 'Browser tab'],
  ['WebGPU (graphics chip)', f.webgpu],
  ['WebGPU for Supertonic', f.jspi ? 'Yes' : 'No, needs iOS 27'],
  ['Multiple processor cores', f.isolated ? `Yes (${f.cores} reported)` : 'No: speeds will be much too low'],
  ['Keep screen on', f.wakeLock ? 'Yes' : 'No'],
  ['Audio encoders', f.encoders],
  ['Private file storage', f.opfs ? 'Yes' : 'No'],
  ['Storage', f.storage],
];
