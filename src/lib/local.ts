/** Save a small setting. Returns false instead of failing when the phone is full, so that listening never stops over it. */
export function keep(key: string, value: string): boolean {
  try {
    localStorage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}
