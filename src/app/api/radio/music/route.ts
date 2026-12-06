import { NextResponse } from "next/server";
import { getAppUser } from "@/lib/admin";
import { prisma } from "@/lib/prisma";
import { musicLibraryPlayback } from "@/lib/radio/engine";
import { musicLibraryTrack } from "@/lib/radio/music-library";
import { canReviewMusic, MUSIC_REVIEW_PENDING } from "@/lib/radio/music-review";

export const dynamic = "force-dynamic";

export async function GET() {
  const user = await getAppUser();
  if (!user) return NextResponse.json({ error: "Bitte erneut anmelden." }, { status: 401 });
  const canReview = canReviewMusic(user);
  const kinds = ["music", "music-candidate"];
  if (canReview) kinds.push(MUSIC_REVIEW_PENDING);
  // Separate query: no date filter or news archive limit can hide music.
  const tracks = await prisma.radioAsset.findMany({
    where: { kind: { in: kinds } }, orderBy: [{ title: "asc" }, { createdAt: "asc" }],
    select: { id: true, title: true, kind: true, duration: true, metadata: true, createdAt: true },
  });
  const reviewTracks = tracks.filter(track => track.kind === MUSIC_REVIEW_PENDING).map(({ id, title, duration }) => ({ id, title, duration }));
  return NextResponse.json({
    tracks: tracks.filter(track => track.kind !== MUSIC_REVIEW_PENDING).map(track => musicLibraryTrack(track)),
    canManage: user.role === "admin",
    ...(canReview ? { reviewTracks } : {}),
    ...musicLibraryPlayback(),
  }, { headers: { "Cache-Control": "private, no-store" } });
}
