import { familyAssetAllowed } from "@/lib/radio/family";
import { getAppUser } from "@/lib/admin";
import { canReviewMusic, MUSIC_REVIEW_PENDING, MUSIC_REVIEW_REJECTED } from "@/lib/radio/music-review";
import { audioResponse } from "@/lib/radio/audio-range";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getAppUser();
  if (!user) return new Response("Unauthorized", { status: 401 });
  const { id } = await params;
  const asset = await prisma.radioAsset.findUnique({ where: { id, kind: { notIn: canReviewMusic(user) ? [MUSIC_REVIEW_REJECTED] : [MUSIC_REVIEW_PENDING, MUSIC_REVIEW_REJECTED] } }, select: { audio: true, script: true, kind: true, metadata: true } });
  if (!asset) return new Response("Not found", { status: 404 });
  if (!familyAssetAllowed(asset)) return new Response("Diese Ausgabe entspricht nicht den aktuellen Inhaltsregeln.", { status: 410 });
  const response = audioResponse(asset.audio, req.headers.get("range"));
  if (asset.kind === MUSIC_REVIEW_PENDING) response.headers.set("Cache-Control", "private, no-store");
  return response;
}
