export interface VttCue {
  id: string;
  start: number;
  end: number;
  text: string;
}

export function parseVttTimestamp(raw: string): number | null {
  const cleaned = raw.trim().replace(',', '.');
  const match = cleaned.match(/^(?:(\d+):)?(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?$/);
  if (!match) return null;

  const hours = match[1] ? parseInt(match[1], 10) : 0;
  const minutes = parseInt(match[2], 10);
  const seconds = parseInt(match[3], 10);
  const msStr = (match[4] || '0').padEnd(3, '0').slice(0, 3);
  const millis = parseInt(msStr, 10);

  if (minutes >= 60 || seconds >= 60) return null;
  return hours * 3600 + minutes * 60 + seconds + millis / 1000;
}

function cleanCueText(rawLines: string[]): string {
  return rawLines
    .join('\n')
    // Strip WebVTT inline tags (<c>, <v>, <i>, <b>, <00:00:00.000>, etc.) safely
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .trim();
}

export function parseWebVtt(content: string): VttCue[] {
  if (!content) return [];
  const normalized = content
    .replace(/^\uFEFF/, '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n');

  const blocks = normalized.split(/\n{2,}/);
  const cues: VttCue[] = [];

  for (let i = 0; i < blocks.length; i += 1) {
    const block = blocks[i].trim();
    if (!block) continue;

    const lines = block.split('\n').map((l) => l.trimEnd());
    const firstLine = lines[0].trim();

    if (
      firstLine.startsWith('WEBVTT') ||
      firstLine.startsWith('NOTE') ||
      firstLine.startsWith('STYLE') ||
      firstLine.startsWith('REGION')
    ) {
      continue;
    }

    const timingIndex = lines.findIndex((line) => line.includes('-->'));
    if (timingIndex === -1) continue;

    const timingLine = lines[timingIndex];
    const [rawStart, rawEndWithSettings] = timingLine.split('-->');
    if (!rawStart || !rawEndWithSettings) continue;

    const rawEnd = rawEndWithSettings.trim().split(/\s+/)[0];
    const start = parseVttTimestamp(rawStart);
    const end = parseVttTimestamp(rawEnd);
    if (start === null || end === null || end < start) continue;

    const textLines = lines.slice(timingIndex + 1);
    const text = cleanCueText(textLines);
    if (!text) continue;

    const cueId =
      timingIndex > 0 && lines[0].trim() ? lines[0].trim() : `cue-${i}-${start}`;

    cues.push({
      id: `${cueId}-${cues.length}`,
      start,
      end,
      text,
    });
  }

  cues.sort((a, b) => a.start - b.start);
  return cues;
}

export function getActiveCues(cues: VttCue[], currentTime: number): VttCue[] {
  if (cues.length === 0) return [];
  const active: VttCue[] = [];
  for (let i = 0; i < cues.length; i += 1) {
    const cue = cues[i];
    if (cue.start <= currentTime && currentTime <= cue.end) {
      active.push(cue);
    } else if (cue.start > currentTime) {
      break;
    }
  }
  return active;
}

export function isValidVttContent(content: string): boolean {
  const trimmed = content.replace(/^\uFEFF/, '').trim();
  if (!trimmed) return false;
  return trimmed.startsWith('WEBVTT') || trimmed.includes('-->');
}

export function deriveSubtitleLabel(rawUrlOrName: string): string {
  try {
    const parsed = new URL(rawUrlOrName.trim());
    const last = parsed.pathname.split('/').filter(Boolean).pop();
    if (last) return decodeURIComponent(last).slice(0, 64);
    return parsed.hostname;
  } catch {
    return rawUrlOrName.trim().slice(0, 64) || 'Subtitles.vtt';
  }
}
