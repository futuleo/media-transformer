const number = "-?\\d+(?:\\.\\d+)?";
const catalogLine = new RegExp(`^\\[(ev:\\d+)\\] (${number})-(${number})s: (\\S.*)$`);
const clock = "-?(?:\\d{1,2}:)?\\d{1,2}:\\d{2}(?:\\.\\d+)?";
const separator = "\\s*[-–—]\\s*";
const unit = "\\s*(?:seconds?|secs?|s)\\b";
const timestamps = new RegExp(
  [
    `(?<![\\w:.])(${clock})(?:${separator}(${clock}))?(?![\\d:])(?:${unit})?`,
    `(?<![\\w:.])(${number})(?:${unit})?${separator}(${number})${unit}`,
    `\\b(?:at\\s+(?:exactly\\s+)?|timestamp:?\\s*)(${number})${unit}`,
  ].join("|"),
  "gi",
);

function clockSeconds(clock) {
  const sign = clock.startsWith("-") ? -1 : 1;
  return (
    sign *
    clock
      .replace(/^-/, "")
      .split(":")
      .reduce((total, part) => total * 60 + Number(part), 0)
  );
}

export function timestampRanges(content) {
  return [...content.matchAll(timestamps)].map(([, clockStart, clockEnd, start, end, point]) =>
    clockStart
      ? [clockSeconds(clockStart), clockSeconds(clockEnd ?? clockStart)]
      : [Number(start ?? point), Number(end ?? point)],
  );
}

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
