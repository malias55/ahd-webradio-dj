import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { isAuthorized } from "@/lib/admin";
import { equalizerFromPreset, normalizeEqualizer } from "@/lib/equalizer";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

// Speakers of the zone pick the change up with their next source poll (≤ 2 s).
export async function PUT(req: Request, { params }: Ctx) {
  if (!(await isAuthorized())) return NextResponse.json({ error: "Bitte erneut anmelden." }, { status: 401 });
  const { id } = await params;
  const body = await req.json().catch(() => null) as Record<string, unknown> | null;
  if (!body || typeof body !== "object") return NextResponse.json({ error: "Ungültige Einstellung." }, { status: 400 });
  const fromPreset = typeof body.preset === "string" && body.preset !== "custom" ? equalizerFromPreset(body.preset) : null;
  if (typeof body.preset === "string" && body.preset !== "custom" && !fromPreset) return NextResponse.json({ error: "Unbekannte Voreinstellung." }, { status: 400 });
  const equalizer = fromPreset ?? normalizeEqualizer(body);
  try {
    await prisma.zone.update({ where: { id }, data: { equalizer } });
  } catch {
    return NextResponse.json({ error: "Zone nicht gefunden." }, { status: 404 });
  }
  return NextResponse.json({ zoneId: id, equalizer });
}
