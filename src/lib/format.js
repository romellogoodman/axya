/**
 * Display formatting for durations, distances and sizes.
 */

/** Clock-style elapsed time: 0:07, 12:40, 1:03:20. */
export function formatClock(seconds) {
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}

/** A duration in words, as coarse as its size warrants: 45 s, 12 min, 3 h 27 min. */
export function formatDuration(seconds) {
  const s = Math.max(0, Math.round(seconds));
  if (s < 60) return `${s} s`;
  if (s < 600) {
    const rest = s % 60;
    return rest ? `${Math.floor(s / 60)} min ${rest} s` : `${s / 60} min`;
  }
  const minutes = Math.round(s / 60);
  if (minutes < 60) return `${minutes} min`;
  const rest = minutes % 60;
  const hours = Math.floor(minutes / 60);
  return rest ? `${hours} h ${rest} min` : `${hours} h`;
}

/** A length given in metres: 85 cm, 4.2 m, 357 m. */
export function formatDistance(metres) {
  if (metres < 0.995) return `${Math.round(metres * 100)} cm`;
  if (metres < 100) return `${metres.toFixed(1)} m`;
  return `${Math.round(metres)} m`;
}

/** 203 × 152 mm */
export function formatSize(widthMm, heightMm) {
  return `${Math.round(widthMm)} × ${Math.round(heightMm)} mm`;
}

/** Wall-clock time `seconds` from now: 14:32. */
export function formatFinishTime(seconds, now = Date.now()) {
  return new Date(now + seconds * 1000).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
  });
}
