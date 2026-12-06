import { isMusicTrack, musicAvailableAt, musicRotationEnabled, musicSeason, type RotationTrack } from "./music-policy";

export type MusicLibraryTrack = {
  id: string; title: string; duration: number; createdAt: string;
  rotationEnabled: boolean; inRotation: boolean; season: string;
  note: string | null; version: string | null;
};
export type MusicReviewTrack = Pick<MusicLibraryTrack, "id" | "title" | "duration">;

export type MusicLibraryStatus = {
  reviewTracks?: MusicReviewTrack[];
  tracks: MusicLibraryTrack[]; canManage: boolean;
  playing: { id: string; title: string; kind: string } | null;
  playNowBlockedReason: string | null;
};

const notes: Record<string, string> = {
  "413569f1-dbeb-4451-8bae-e7ea7df3ff26": "Wegen des zu harten Beats aus der Automatik genommen.",
  "fec08a42-c91b-4850-b84c-328a45d1235a": "Für die ruhigere Musikauswahl wegen des Beats deaktiviert.",
  "8267380a-c242-4563-a7c7-0cb215332bec": "Für die ruhigere Musikauswahl wegen des Beats deaktiviert.",
  "f312e92e-f858-436e-b441-e82923a945db": "Für die ruhigere Musikauswahl wegen der rhythmischen Jazz-Begleitung deaktiviert.",
  "44fb331f-f2e1-4d7d-9e20-e78d660a5633": "Wegen Saxofon aus der Automatik genommen.",
  "7a045efb-77cc-4a3f-8af0-0bd0c88bf99b": "Wegen trompetenähnlicher Synthesizer aus der Automatik genommen.",
  "20ddc6ec-725d-42cd-8d19-28bfa51cda5f": "Wegen saxofonähnlicher Klänge aus der Automatik genommen.",
  "549cefd0-9204-4a19-b648-a2e1f3d52ec6": "Wegen flötenähnlicher Synthesizer aus der Automatik genommen.",
  "62445bbd-2ac3-4c58-b8b3-b0f961468d1d": "Bei der Audioanalyse wurden saxofonähnliche Klänge gemeldet.",
};

export function musicLibraryTrack(asset: RotationTrack & { title: string; duration: number; createdAt: Date }, date = new Date()): MusicLibraryTrack {
  if (!isMusicTrack(asset)) throw new Error("Kein Musiktitel");
  const metadata = (asset.metadata || {}) as { sourceAssetId?: string; gentleMusicReview?: { approvedEditId?: string } };
  const original = !!metadata.gentleMusicReview?.approvedEditId;
  return {
    id: asset.id, title: asset.title, duration: asset.duration, createdAt: asset.createdAt.toISOString(),
    rotationEnabled: musicRotationEnabled(asset), inRotation: musicAvailableAt(asset, date), season: musicSeason(asset),
    note: notes[asset.id] || (original ? "Die längere Originalfassung hat ein möglicherweise unruhigeres Ende. Eine ruhigere Fassung ist ebenfalls verfügbar." : asset.kind === "music-candidate" ? "Bisher nicht für die automatische Rotation ausgewählt." : null),
    version: original ? "Originalfassung" : metadata.sourceAssetId ? "Ruhige Fassung" : null,
  };
}
