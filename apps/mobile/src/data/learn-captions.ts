/** WebVTT cues of a lesson (the server converts from SubRip: no styles or positions). */
export interface Cue {
  readonly start: number;
  readonly end: number;
  readonly text: string;
}

const TIME = /(?:(\d+):)?(\d{2}):(\d{2})\.(\d{3})/;

function seconds(value: string): number | null {
  const match = TIME.exec(value);
  if (match === null) return null;
  return Number(match[1] ?? 0) * 3600 + Number(match[2]) * 60 + Number(match[3]) + Number(match[4]) / 1000;
}

export function parseVtt(vtt: string): Cue[] {
  const cues: Cue[] = [];
  for (const block of vtt.replace(/\r\n?/g, "\n").split(/\n{2,}/)) {
    const lines = block.split("\n");
    const at = lines.findIndex((line) => line.includes("-->"));
    if (at < 0) continue;
    const [from = "", to = ""] = lines[at]!.split("-->");
    const start = seconds(from);
    const end = seconds(to);
    const text = lines.slice(at + 1).join("\n").replace(/<[^>]*>/g, "").trim();
    if (start !== null && end !== null && text !== "") cues.push({ start, end, text });
  }
  return cues;
}

export const cueAt = (cues: readonly Cue[], time: number): string | null => cues.find((cue) => time >= cue.start && time < cue.end)?.text ?? null;
