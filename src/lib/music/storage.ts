// Failed writes remain visible for this session. Reading stale disk data
// immediately after a quota failure would undo the user's change silently.
const pending = new Map<string, string>();
const listeners = new Set<() => void>();
export const hasPendingMusicWrites = () => pending.size > 0;
export function subscribeMusicWrites(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
export function readMusicPreference(key: string) {
  return pending.get(key) ?? localStorage.getItem(key);
}
export function writeMusicPreference(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
    pending.delete(key);
  } catch { pending.set(key, value); }
  listeners.forEach(listener => listener());
}
export function retryMusicWrites() {
  for (const [key, value] of [...pending]) writeMusicPreference(key, value);
}
