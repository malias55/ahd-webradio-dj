import { NextResponse } from "next/server";
import { getAppUser } from "@/lib/admin";
import { prisma } from "@/lib/prisma";
import { canReviewMusic, MUSIC_REVIEW_PENDING, MUSIC_REVIEW_REJECTED } from "@/lib/radio/music-review";
import { publicOrigin } from "@/lib/radio/config";
import { MusicControlError, musicLibraryChanged, playMusicNow, skipMusic } from "@/lib/radio/engine";

type Context = { params: Promise<{ id: string }> };
const failure = (error: string, status: number) => NextResponse.json({ error }, { status });

export async function POST(request: Request, { params }: Context) {
  const user = await getAppUser();
  if (!user) return failure("Bitte erneut anmelden.", 401);
  const origin = request.headers.get("origin");
  if (origin && origin !== publicOrigin() && origin !== new URL(request.url).origin) return failure("Origin mismatch", 403);
  const { id } = await params;
  const data = await request.json().catch(() => null);
  const reviewing = data?.action === "approve" || data?.action === "reject";
  if (reviewing ? !canReviewMusic(user) : user.role !== "admin") {
    return failure("Du hast keine Berechtigung für diese Aktion.", 403);
  }
  if (!reviewing && !["play", "skip"].includes(data?.action) && !(data?.action === "rotation" && typeof data.enabled === "boolean")) return failure("Ungültige Aktion.", 400);
  try {
    if (reviewing) {
      const approved = data.action === "approve";
      const outcome = approved ? "music" : MUSIC_REVIEW_REJECTED;
      // Compare the kind in the UPDATE so only one review decision can win.
      const changed = await prisma.$executeRaw`UPDATE radio_assets
        SET kind = ${outcome}, metadata = COALESCE(NULLIF(metadata, 'null'::jsonb), '{}'::jsonb) ||
          jsonb_build_object('rotationEnabled', ${approved}::boolean, 'reviewedAt', CURRENT_TIMESTAMP)
        WHERE id = ${id} AND kind = ${MUSIC_REVIEW_PENDING}`;
      if (!changed) return failure("Der Titel steht nicht mehr zur Überprüfung aus.", 409);
      if (approved) {
        await musicLibraryChanged(id, true).catch(error => console.error("[music review] Queue refresh failed", error));
      }
      return NextResponse.json({ id, approved });
    }
    if (data.action === "play") return NextResponse.json({ playing: await playMusicNow(id) });
    if (data.action === "skip") { await skipMusic(id); return NextResponse.json({ skipped: id }); }
    // Update just the preference atomically; preserve generation/review metadata
    // even when another request writes to the same asset concurrently.
    const changed = await prisma.$executeRaw`UPDATE radio_assets
      SET metadata = jsonb_set(COALESCE(NULLIF(metadata, 'null'::jsonb), '{}'::jsonb), '{rotationEnabled}', ${JSON.stringify(data.enabled)}::jsonb, true)
      WHERE id = ${id} AND kind IN ('music', 'music-candidate')`;
    if (!changed) return failure("Musiktitel nicht gefunden.", 404);
    await musicLibraryChanged(id, data.enabled);
    return NextResponse.json({ id, rotationEnabled: data.enabled });
  } catch (error) {
    if (error instanceof MusicControlError) return failure(error.message, error.status);
    console.error("[music control]", error instanceof Error ? error.message : "failed");
    return failure("Die Musiksteuerung ist gerade nicht erreichbar. Bitte erneut versuchen.", 500);
  }
}
