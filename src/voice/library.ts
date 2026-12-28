/** The user's saved voices, and which of them reads what. */
import { keep } from '../lib/local';
import { PLAIN, type VoiceSettings, clean } from './settings';

export interface SavedVoice {
  id: string;
  name: string;
  settings: VoiceSettings;
}

export type Role = 'narrator' | 'dialogue';

export interface Library {
  voices: SavedVoice[];
  narrator: string | null;
  /** Null means the narrator reads the dialogue too. */
  dialogue: string | null;
}

const KEY = 'epub-listener.voices';

const VINCENT: SavedVoice = { id: 'vincent', name: 'Vincent', settings: PLAIN };

/** The narrator chosen in phase 2: Vincent with some of Otis's depth. */
export const starter = (): Library => ({
  voices: [{ id: 'vincent-otis', name: 'Vincent and Otis', settings: { ...PLAIN, blend: 'otis', mix: 0.4 } }, VINCENT],
  narrator: 'vincent-otis',
  // A little higher than the narrator, and close enough in character not to distract.
  dialogue: 'vincent',
});

export function parseLibrary(json: string | null): Library {
  let raw: (Partial<Library> & { version?: number }) | null = null;
  try {
    raw = JSON.parse(json ?? 'null');
  } catch { /* Damaged: start again. */ }
  if (!Array.isArray(raw?.voices)) return starter();
  const voices = raw.voices
    .filter((v) => v && typeof v.id === 'string' && typeof v.name === 'string')
    .map((v) => ({ id: v.id, name: v.name, settings: clean(v.settings) }));
  const role = (id: unknown) => voices.find((v) => v.id === id)?.id ?? null;
  const library = { voices, narrator: role(raw.narrator), dialogue: role(raw.dialogue) };
  if (raw.version) return library;
  // A library that is exactly what an earlier version began with was never changed: use today's.
  const same = (old: Library) => JSON.stringify(library) === JSON.stringify(old);
  const untouched = same({ voices: [VINCENT], narrator: 'vincent', dialogue: null }) || same({ ...starter(), dialogue: null });
  return untouched ? starter() : library;
}

export const loadLibrary = (): Library => parseLibrary(localStorage.getItem(KEY));
/** localStorage saves at once, so nothing is lost if the app is closed right after a tap. */
export const storeLibrary = (library: Library): boolean => keep(KEY, JSON.stringify({ ...library, version: 3 }));

export const findByName = (library: Library, name: string): SavedVoice | undefined =>
  library.voices.find((v) => v.name.toLowerCase() === name.trim().toLowerCase());

/** Save under a name, replacing the voice that already has it. The first voice becomes the narrator. */
export function keepVoice(library: Library, name: string, settings: VoiceSettings, id: string): Library {
  const existing = findByName(library, name);
  const voice = { id: existing?.id ?? id, name: name.trim(), settings: { ...settings } };
  const voices = existing ? library.voices.map((v) => (v === existing ? voice : v)) : [...library.voices, voice];
  return { ...library, voices, narrator: library.narrator ?? voice.id };
}

export function removeVoice(library: Library, id: string): Library {
  const voices = library.voices.filter((v) => v.id !== id);
  return {
    voices,
    narrator: library.narrator === id ? (voices[0]?.id ?? null) : library.narrator,
    dialogue: library.dialogue === id ? null : library.dialogue,
  };
}

/** Give a voice a role. Tapping the dialogue voice again hands dialogue back to the narrator. */
export function assign(library: Library, role: Role, id: string): Library {
  if (role === 'dialogue' && library.dialogue === id) return { ...library, dialogue: null };
  return { ...library, [role]: id };
}
