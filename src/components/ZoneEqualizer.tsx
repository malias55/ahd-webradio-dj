"use client";

import { useEffect, useRef, useState } from "react";
import { SlidersHorizontal } from "lucide-react";
import type { Zone } from "@/types";
import { EQUALIZER_BANDS, EQUALIZER_PRESETS, HIGHPASS_OPTIONS, normalizeEqualizer, type Equalizer } from "@/lib/equalizer";
import { previewSpeakerEqualizer, speakerEqualizerState, subscribeSpeaker, type SpeakerEqualizerState } from "@/lib/speakerMode";

const stateText: Record<SpeakerEqualizerState, string> = {
  off: "",
  active: "Auf diesem Gerät aktiv.",
  "needs-tap": "Zum Aktivieren auf diesem Gerät einmal irgendwo auf die Seite tippen. Der Ton läuft so lange ohne Equalizer weiter.",
  unsupported: "Dieser Browser unterstützt keinen Equalizer.",
};

export function ZoneEqualizer({ zone, speakerActive }: { zone: Zone; speakerActive: boolean }) {
  const saved = JSON.stringify(normalizeEqualizer(zone.equalizer));
  const [eq, setEq] = useState<Equalizer>(() => normalizeEqualizer(zone.equalizer));
  const [error, setError] = useState("");
  const [deviceState, setDeviceState] = useState<SpeakerEqualizerState>("off");
  const pending = useRef(false);
  // Follow changes from other devices unless this page is saving its own.
  useEffect(() => { if (!pending.current) setEq(JSON.parse(saved)); }, [saved]);
  useEffect(() => {
    const sync = () => setDeviceState(speakerEqualizerState());
    sync();
    return subscribeSpeaker(sync);
  }, []);

  const save = async (next: Equalizer) => {
    const normalized = normalizeEqualizer(next);
    setEq(normalized);
    setError("");
    // Apply on this device at once, inside the tap that changed it.
    previewSpeakerEqualizer(zone.id, normalized);
    pending.current = true;
    try {
      const response = await fetch(`/api/zones/${encodeURIComponent(zone.id)}/equalizer`, {
        method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(normalized),
      });
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        setError(typeof body.error === "string" ? body.error : "Die Klangeinstellung konnte nicht gespeichert werden.");
      }
    } catch {
      setError("Die Klangeinstellung konnte nicht gespeichert werden.");
    } finally { pending.current = false; }
  };

  const presetLabel = EQUALIZER_PRESETS.find(p => p.id === eq.preset)?.label ?? "Eigene Einstellung";

  return (
    <details className="rounded-lg border border-neutral-200 p-3 dark:border-neutral-800">
      <summary className="flex cursor-pointer items-center justify-between gap-2 text-sm">
        <span className="inline-flex items-center gap-1.5 text-neutral-600 dark:text-neutral-400">
          <SlidersHorizontal className="h-4 w-4" aria-hidden /> Klang (Equalizer)
        </span>
        <span className="text-xs font-medium">{presetLabel}</span>
      </summary>
      <div className="mt-3 space-y-3">
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2" role="radiogroup" aria-label="Voreinstellungen">
          {EQUALIZER_PRESETS.map(preset => (
            <button
              key={preset.id}
              type="button"
              role="radio"
              aria-checked={eq.preset === preset.id}
              onClick={() => void save({ preset: preset.id, ...preset.values })}
              className={`${eq.preset === preset.id ? "btn-primary" : "btn-outline"} flex-col items-start text-left`}
            >
              <span>{preset.label}</span>
              <span className="text-xs font-normal opacity-75">{preset.description}</span>
            </button>
          ))}
        </div>

        <label className="block text-sm">
          <span className="mb-1 flex justify-between"><span>Tiefbass abschneiden</span></span>
          <select
            value={eq.highpass}
            onChange={e => void save({ ...eq, highpass: Number(e.target.value) })}
            className="w-full rounded-md border border-neutral-300 bg-transparent px-2 py-1.5 dark:border-neutral-700"
          >
            {HIGHPASS_OPTIONS.map(hz => <option key={hz} value={hz}>{hz ? `unter ${hz} Hz` : "aus"}</option>)}
          </select>
        </label>

        {EQUALIZER_BANDS.map(band => {
          const commit = (value: number) => void save({ ...eq, [band.key]: value });
          return (
            <label key={band.key} className="block text-sm">
              <span className="mb-1 flex justify-between">
                <span>{band.label}</span>
                <span className="font-mono">{eq[band.key] > 0 ? "+" : ""}{eq[band.key]} dB</span>
              </span>
              <input
                type="range" min={band.min} max={band.max} step={1} value={eq[band.key]}
                onChange={e => setEq({ ...eq, [band.key]: Number(e.target.value), preset: "custom" })}
                onMouseUp={e => commit(Number((e.target as HTMLInputElement).value))}
                onTouchEnd={e => commit(Number((e.target as HTMLInputElement).value))}
                onKeyUp={e => commit(Number(e.currentTarget.value))}
                className="w-full accent-brand-600"
              />
            </label>
          );
        })}

        <p className="text-xs text-neutral-500" role="status">
          {error || (speakerActive && stateText[deviceState]) || "Gilt für alle Browser-Lautsprecher dieser Zone (Lautsprecher-Modus), Änderungen wirken nach etwa zwei Sekunden."}
        </p>
      </div>
    </details>
  );
}
