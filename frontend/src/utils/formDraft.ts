/**
 * Unsaved form drafts in localStorage. A phone may throw the page away while
 * the user is in another app (copying a serial number, say); when it reloads,
 * the half-filled form comes back instead of being lost.
 */

export function loadDraft<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

/** Saves `value`; when it doesn't fit (photos are big), saves `fallback` instead. */
export function saveDraft<T>(key: string, value: T, fallback?: T) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    try {
      if (fallback !== undefined) localStorage.setItem(key, JSON.stringify(fallback));
    } catch {
      /* storage full or blocked — the draft is a nice-to-have */
    }
  }
}

export function clearDraft(key: string) {
  try {
    localStorage.removeItem(key);
  } catch {
    /* ignore */
  }
}
