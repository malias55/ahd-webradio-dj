// Lift news independently of the continuous music and the zone volume.
// Apply it once, at broadcast output, so existing and future bulletins behave
// alike without changing saved audio or compounding gain on repeated editions.
export const NEWS_GAIN_DB = 6;
// The musical opener is mixed loud and bass-heavy; the speech lift made it boom.
// Play only the opener cue below the speech level, again without touching saved audio.
export const NEWS_OPENER_CUT_DB = 8;
const LIMITER = "alimiter=limit=0.794328:level=false:latency=true";
const ENCODE = ["-ar", "44100", "-ac", "2", "-c:a", "libmp3lame", "-b:a", "128k"];
export const NEWS_PLAYBACK_CODEC = ["-af", `volume=${NEWS_GAIN_DB}dB,${LIMITER}`, ...ENCODE];

type Cue = { kind?: unknown; start?: unknown; end?: unknown };

export function newsOpenerRanges(metadata: unknown): Array<[number, number]> {
  const timeline = (metadata as { timeline?: unknown } | null)?.timeline;
  if (!Array.isArray(timeline)) return [];
  return (timeline as Cue[]).flatMap(cue => cue?.kind === "opener" && typeof cue.start === "number" && typeof cue.end === "number"
    && Number.isFinite(cue.start) && Number.isFinite(cue.end) && cue.end > cue.start && cue.start >= 0
    ? [[cue.start, cue.end] as [number, number]] : []);
}

export function newsPlaybackCodec(metadata: unknown): string[] {
  const ranges = newsOpenerRanges(metadata);
  if (!ranges.length) return NEWS_PLAYBACK_CODEC;
  const when = ranges.map(([start, end]) => `between(t,${start.toFixed(3)},${end.toFixed(3)})`).join("+");
  return ["-af", `volume=${NEWS_GAIN_DB}dB,volume=-${NEWS_OPENER_CUT_DB}dB:enable='${when}',${LIMITER}`, ...ENCODE];
}

// Music is played this much quieter than its stored -18 LUFS level, so news
// stands out clearly against it (user request 2026-11-25: news sounded too
// quiet next to the music; raising news further would only press it into the
// limiter). Applied at broadcast output for every track, stored audio unchanged.
export const MUSIC_GAIN_DB = -6;
export function musicFilter(extra?: string) {
  return [`volume=${MUSIC_GAIN_DB}dB`, extra].filter(Boolean).join(",");
}
