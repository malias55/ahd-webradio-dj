import { nativeSourceInfo } from "@/lib/radio/config";
import { normalizeEqualizer } from "@/lib/equalizer";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { usesContinuousSpeaker, speakerStreamUrl } from "@/lib/speaker-stream-url";
import { currentMode, announceRelaysForZone } from "@/lib/broadcast";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(req: Request, { params }: Ctx) {
  const { id } = await params;
  const zone = await prisma.zone.findUnique({ where: { id } });
  if (!zone) return NextResponse.json({ error: "not found" }, { status: 404 });

  const mode = currentMode(id);
  const origin = new URL(req.url).origin;
  const speakerUrl = usesContinuousSpeaker(zone) ? speakerStreamUrl(id, origin) : undefined;

  if (mode === "announce") {
    const relays = announceRelaysForZone(id);
    const sources = relays.map(r => ({
      url: `${origin}/api/zones/${id}/live?r=${r.relayId}`,
      relayId: r.relayId,
      kind: "announce" as const,
    }));
    return NextResponse.json({
      zoneId: id,
      zoneName: zone.name,
      speakerUrl,
      url: sources[0]?.url ?? null,
      sources,
      live: true,
      mode: "announce",
      volume: zone.volume,
      equalizer: normalizeEqualizer(zone.equalizer),
    });
  }

  if (mode === "stream") {
    const url = `${origin}/api/zones/${id}/live?m=stream`;
    return NextResponse.json({
      zoneId: id,
      zoneName: zone.name,
      speakerUrl,
      url,
      sources: [{ url, kind: "stream" as const }],
      live: true,
      mode: "stream",
      volume: zone.volume,
      equalizer: normalizeEqualizer(zone.equalizer),
    });
  }

  return NextResponse.json({
    zoneId: id,
    zoneName: zone.name,
    speakerUrl,
    ...nativeSourceInfo(zone, origin),
    sources: [],
    live: false,
    mode: null,
    volume: zone.volume,
    equalizer: normalizeEqualizer(zone.equalizer),
  });
}
