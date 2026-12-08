// Per-zone tone settings for browser speakers. Stored on the zone, delivered
// with the current source and applied locally through Web Audio filters, so
// the shared stream and the saved audio stay unchanged.

export type EqualizerBands = { bass: number; lowMid: number; mid: number; treble: number };
export type Equalizer = EqualizerBands & { preset: string; highpass: number };

export const EQUALIZER_BANDS: Array<{ key: keyof EqualizerBands; label: string; type: BiquadFilterType; frequency: number; min: number; max: number }> = [
  { key: "bass", label: "Bass (120 Hz)", type: "lowshelf", frequency: 120, min: -24, max: 6 },
  { key: "lowMid", label: "Tiefmitten (300 Hz)", type: "peaking", frequency: 300, min: -12, max: 6 },
  { key: "mid", label: "Mitten (1,5 kHz)", type: "peaking", frequency: 1500, min: -12, max: 6 },
  { key: "treble", label: "Höhen (5 kHz)", type: "highshelf", frequency: 5000, min: -12, max: 6 },
];
// 0 switches the low cut off. Two cascaded filters give a steep 24 dB/octave cut.
export const HIGHPASS_OPTIONS = [0, 60, 100, 150, 200] as const;

export const EQUALIZER_PRESETS: Array<{ id: string; label: string; description: string; values: Omit<Equalizer, "preset"> }> = [
  { id: "neutral", label: "Neutral", description: "Unverändert", values: { highpass: 0, bass: 0, lowMid: 0, mid: 0, treble: 0 } },
  { id: "less-bass", label: "Weniger Bass", description: "Leicht abgesenkter Bass", values: { highpass: 0, bass: -6, lowMid: -2, mid: 0, treble: 0 } },
  { id: "strong-cut", label: "Bass stark reduziert", description: "Tiefbass weg, Bass deutlich leiser", values: { highpass: 100, bass: -12, lowMid: -4, mid: 0, treble: 1 } },
  { id: "bass-heavy-system", label: "Bassstarke Anlage", description: "Für Anlagen mit Subwoofer oder Dröhnen", values: { highpass: 150, bass: -18, lowMid: -6, mid: 1, treble: 2 } },
  { id: "speech", label: "Sprache klar", description: "Nachrichten und Durchsagen verständlicher", values: { highpass: 150, bass: -12, lowMid: -5, mid: 3, treble: 3 } },
];

export const NEUTRAL_EQUALIZER: Equalizer = { preset: "neutral", ...EQUALIZER_PRESETS[0].values };

function clamp(value: unknown, min: number, max: number) {
  return typeof value === "number" && Number.isFinite(value) ? Math.max(min, Math.min(max, Math.round(value))) : 0;
}

export function normalizeEqualizer(input: unknown): Equalizer {
  if (!input || typeof input !== "object") return { ...NEUTRAL_EQUALIZER };
  const raw = input as Record<string, unknown>;
  const result = { preset: "custom", highpass: 0 } as Equalizer;
  for (const band of EQUALIZER_BANDS) result[band.key] = clamp(raw[band.key], band.min, band.max);
  const highpass = clamp(raw.highpass, 0, 200);
  result.highpass = HIGHPASS_OPTIONS.reduce((best, option) => Math.abs(option - highpass) < Math.abs(best - highpass) ? option : best, 0);
  const match = EQUALIZER_PRESETS.find(preset => (Object.keys(preset.values) as Array<keyof typeof preset.values>).every(key => preset.values[key] === result[key]));
  result.preset = match?.id ?? "custom";
  return result;
}

export function equalizerFromPreset(id: string): Equalizer | null {
  const preset = EQUALIZER_PRESETS.find(p => p.id === id);
  return preset ? { preset: preset.id, ...preset.values } : null;
}

export function isNeutralEqualizer(eq: Equalizer) {
  return eq.highpass === 0 && EQUALIZER_BANDS.every(band => eq[band.key] === 0);
}
