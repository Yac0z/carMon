import { useEffect, useState } from 'react';

/**
 * Returns the current epoch-ms time, refreshed on an interval.
 *
 * Used by screens that render the age of telemetry and need to re-render every
 * second so the "stale" threshold and the "Ns ago" label stay accurate.
 */
export function useNow(intervalMs = 1000): number {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(timer);
  }, [intervalMs]);

  return now;
}
