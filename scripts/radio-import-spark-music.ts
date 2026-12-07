import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { prisma } from "../src/lib/prisma";
import { MUSIC_REVIEW_PENDING } from "../src/lib/radio/music-review";
import { normalizeMusic } from "../src/lib/radio/store";

type SparkRender = {
  batch: string;
  slug: string;
  title: string;
  file: string;
  duration: number;
  model: string;
  sourceSha256: string;
};

async function main(receipts: string[]) {
  if (!receipts.length) throw new Error("Usage: radio-import-spark-music.ts <render.json> [...]");

  const renders: (Awaited<ReturnType<typeof normalizeMusic>> & {
    key: string;
    kind: string;
    title: string;
    metadata: SparkRender & { generated: boolean; rotationEnabled: boolean };
  })[] = [];
  for (const receipt of receipts) {
    const render = JSON.parse(await readFile(receipt, "utf8")) as SparkRender;
    if (!/^spark-\d{8}$/.test(render.batch) || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(render.slug) ||
        render.file !== `${render.slug}.flac` ||
        typeof render.title !== "string" || !render.title.trim() || render.title.length > 100 ||
        typeof render.model !== "string" || !render.model.trim() ||
        !Number.isFinite(render.duration) || render.duration < 60 || render.duration > 300) {
      throw new Error(`Invalid Spark render receipt: ${receipt}`);
    }

    const source = await readFile(join(dirname(receipt), render.file));
    if (source.toString("ascii", 0, 4) !== "fLaC" || createHash("sha256").update(source).digest("hex") !== render.sourceSha256) {
      throw new Error(`Audio does not match the FLAC receipt: ${receipt}`);
    }
    const normalized = await normalizeMusic(source, render.duration + 5);
    if (Math.abs(normalized.duration - render.duration) > 3) throw new Error(`Unexpected duration for ${render.title}`);
    renders.push({
      key: `music:${render.batch}:${render.slug}`,
      kind: MUSIC_REVIEW_PENDING,
      title: render.title,
      ...normalized,
      metadata: { ...render, generated: true, rotationEnabled: false },
    });
  }

  const assets = await prisma.$transaction(async tx => {
    await tx.radioAsset.createMany({ data: renders, skipDuplicates: true });
    const rows = await tx.radioAsset.findMany({
      where: { key: { in: renders.map(render => render.key) } },
      select: { id: true, key: true, title: true, kind: true, duration: true, metadata: true },
      orderBy: { title: "asc" },
    });
    if (renders.some(render => !rows.some(row => row.key === render.key &&
      (row.metadata as { sourceSha256?: string } | null)?.sourceSha256 === render.metadata.sourceSha256))) {
      throw new Error("A Spark track key already belongs to a different render.");
    }
    return rows;
  }, { timeout: 60_000 });
  console.log(assets.map(({ id, title, kind, duration }) => ({ id, title, kind, duration })));
}

main(process.argv.slice(2))
  .catch(error => { console.error(error instanceof Error ? error.message : "Import failed"); process.exitCode = 1; })
  .finally(() => prisma.$disconnect());
