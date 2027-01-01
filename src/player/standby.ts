/**
 * Keeps the app awake for a while after something other than its own button paused the book, such as an AirPod coming
 * out. Otherwise iOS puts a web app to sleep within seconds of falling silent, and it then sleeps through being told
 * to play again. What keeps it awake is a player of its own, playing silence.
 */
import { silentWav } from '../lib/audio';

const MINUTES = 10;

export class Standby {
  #timer: ReturnType<typeof setTimeout> | undefined;
  #primed = false;
  on = false;

  constructor(private readonly audio: HTMLAudioElement, private readonly wanted: () => boolean) {
    audio.loop = true;
  }

  /** Call from a tap: iOS only lets a player start by itself later if a tap has started it once. */
  prime(): void {
    if (this.#primed || !this.wanted()) return;
    this.#primed = true;
    // Under five seconds, so that it counts as a sound effect and not as something for the lock screen to show.
    this.audio.src = URL.createObjectURL(new Blob([silentWav(4)], { type: 'audio/wav' }));
    this.audio.play().catch(() => {});
    this.audio.pause();
  }

  begin(): void {
    if (this.on || !this.#primed || !this.wanted()) return;
    this.on = true;
    this.audio.play().catch(() => this.end());
    this.#timer = setTimeout(() => this.end(), MINUTES * 60_000);
  }

  end(): void {
    clearTimeout(this.#timer);
    if (!this.on) return;
    this.on = false;
    this.audio.pause();
  }
}
