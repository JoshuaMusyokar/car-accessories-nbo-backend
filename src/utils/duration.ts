const UNITS: Record<string, number> = {
  ms: 1,
  s: 1000,
  m: 60_000,
  h: 3_600_000,
  d: 86_400_000,
  w: 604_800_000,
};

/** Parses "15m", "7d", "3600s" or a plain number of seconds into milliseconds. */
export function parseDurationMs(value: string): number {
  const trimmed = value.trim();
  if (/^\d+$/.test(trimmed)) return Number(trimmed) * 1000;
  const match = /^(\d+)\s*(ms|s|m|h|d|w)$/.exec(trimmed);
  if (!match) throw new Error(`Invalid duration: ${value}`);
  return Number(match[1]) * (UNITS[match[2] as string] as number);
}
