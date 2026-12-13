const number = "-?\\d+(?:\\.\\d+)?";
const catalogLine = new RegExp(`^\\[(ev:\\d+)\\] (${number})-(${number})s: (\\S.*)$`);
export const timestampRange = new RegExp(`(${number})\\s*[-–]\\s*(${number})\\s*s\\b`, "g");

export function parseCatalog(catalog, duration) {
  const entries = new Map();
  for (const line of catalog.split("\n")) {
    const match = catalogLine.exec(line);
    if (!match) throw new Error(`Invalid catalog entry: ${line}`);
    const [, id, start, end, content] = match;
    if (
      entries.has(id) ||
      Number(start) < 0 ||
      Number(end) > duration ||
      Number(end) < Number(start)
    ) {
      throw new Error(`Duplicate citation or invalid catalog range: ${line}`);
    }
    entries.set(id, { start: Number(start), end: Number(end), content });
  }
  return entries;
}
