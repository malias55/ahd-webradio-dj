import { spawn } from "node:child_process";
import { mkdtemp, writeFile, readFile, rm, mkdir, readdir, rename, stat } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { prisma } from "../prisma";

export async function command(binary: string, args: string[], timeout = 120_000, output: "stdout" | "stderr" = "stdout"): Promise<string> {
  return new Promise((resolve, reject) => {
    const p = spawn(/* turbopackIgnore: true */ binary, args, { stdio: ["ignore", "pipe", "pipe"] });
    let out = "", err = "";
    p.stdout.on("data", b => { out = (out + b).slice(-16000); });
    p.stderr.on("data", b => { err = (err + b).slice(-2000); });
    const timer = setTimeout(() => { p.kill("SIGKILL"); reject(new Error(`${binary} timed out`)); }, timeout);
    p.on("error", e => { clearTimeout(timer); reject(e); });
    p.on("close", code => { clearTimeout(timer); code === 0 ? resolve(output === "stderr" ? err : out) : reject(new Error(`${binary} exited ${code}: ${err}`)); });
  });
}

export async function normalizeAudio(input: Buffer, maxDuration = 600) {
  return normalize(input, maxDuration, "128k");
}

// Measure first, then apply one constant gain. Dynamic loudnorm was lifting
// quiet passages by different amounts and reducing the music's dynamics.
// Higher bitrate avoids additional loss; it cannot restore a lossy source.
export async function normalizeMusic(input: Buffer, maxDuration = 600) {
  return normalize(input, maxDuration, "320k", true);
}

async function normalize(input: Buffer, maxDuration: number, bitrate: string, music = false) {
  const dir = await mkdtemp(join(tmpdir(), "ahd-audio-"));
  try {
    const src = join(dir, "input"), dst = join(dir, "output.mp3");
    await writeFile(src, input);
    let filter = "loudnorm=I=-18:TP=-2:LRA=9";
    if (music) {
      const report = await command(process.env.FFMPEG_PATH || "ffmpeg", ["-hide_banner", "-nostats", "-nostdin", "-i", src,
        "-t", String(maxDuration), "-vn", "-af", `${filter}:print_format=json`, "-f", "null", "-"], 120_000, "stderr");
      const measured = JSON.parse(report.slice(report.lastIndexOf("{"), report.lastIndexOf("}") + 1)) as { input_i: string; input_tp: string };
      const integrated = Number(measured.input_i), peak = Number(measured.input_tp);
      if (!Number.isFinite(integrated) || !Number.isFinite(peak)) throw new Error("Musik enthält kein messbares Audiosignal");
      // Leave 0.5 dB extra headroom for MP3 encoding. A dynamic recording may
      // remain slightly below -18 LUFS rather than flattening its peaks.
      const gain = Math.min(-18 - integrated, -2.5 - peak);
      filter = `volume=${gain.toFixed(4)}dB`;
    }
    await command(process.env.FFMPEG_PATH || "ffmpeg", ["-v", "error", "-nostdin", "-i", src,
      "-t", String(maxDuration), "-vn", "-af", filter,
      "-ar", "44100", "-ac", "2", "-c:a", "libmp3lame", "-b:a", bitrate, "-y", dst]);
    const duration = Number(await command(process.env.FFPROBE_PATH || "ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "default=nw=1:nk=1", dst]));
    if (!Number.isFinite(duration) || duration < 1) throw new Error("Invalid generated audio");
    return { audio: await readFile(dst), duration };
  } finally { await rm(dir, { recursive: true, force: true }); }
}

const cacheDir = join(tmpdir(), "ahd-radio-cache");
const pendingFiles = new Map<string, Promise<string>>();
const chunkSize = 512 * 1024;

// Radio audio is immutable per asset ID. Keep Prisma's binary/JSON conversions
// bounded even for long, high bitrate tracks. PostgreSQL bytea offsets start at 1.
export async function audioSize(id: string) {
  const [asset] = await prisma.$queryRaw<{ size: number }[]>`SELECT octet_length(audio) AS size FROM radio_assets WHERE id = ${id}`;
  if (!asset) throw new Error("Audio nicht gefunden");
  return asset.size;
}

export async function* audioChunks(id: string, start: number, endExclusive: number) {
  for (let offset = start; offset < endExclusive; offset += chunkSize) {
    const length = Math.min(chunkSize, endExclusive - offset);
    const [part] = await prisma.$queryRaw<{ bytes: Uint8Array }[]>`
      SELECT substring(audio FROM ${offset + 1}::int FOR ${length}::int) AS bytes
      FROM radio_assets WHERE id = ${id}`;
    if (part?.bytes.byteLength !== length) throw new Error("Unvollständige Audiodatei");
    yield part.bytes;
  }
}

async function ensureFile(id: string) {
  const path = join(cacheDir, `${id}.mp3`);
  try {
    if ((await stat(path)).size > 0) return path;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  await mkdir(cacheDir, { recursive: true });
  const size = await audioSize(id);
  if (!size) throw new Error("Leere Audiodatei");
  // Only completed files may be opened by FFmpeg, including across module copies.
  const temporary = join(cacheDir, `${randomUUID()}.part`);
  try {
    await writeFile(temporary, audioChunks(id, 0, size), { flag: "wx" });
    await rename(temporary, path);
    return path;
  } finally { await rm(temporary, { force: true }); }
}

export function assetFile(id: string) {
  const pending = pendingFiles.get(id);
  if (pending) return pending;
  const work = ensureFile(id).finally(() => pendingFiles.delete(id));
  pendingFiles.set(id, work);
  return work;
}

export async function withJob(key: string, work: () => Promise<void>) {
  await prisma.radioJob.createMany({ data: [{ key }], skipDuplicates: true });
  const claimed = await prisma.radioJob.updateMany({ where: {
    key, attempts: { lt: 3 }, OR: [{ status: "pending" }, { status: "failed", leaseUntil: { lt: new Date() } }, { status: "running", leaseUntil: { lt: new Date() } }],
  }, data: { status: "running", attempts: { increment: 1 }, leaseUntil: new Date(Date.now() + 15 * 60_000), error: null } });
  if (!claimed.count) return false;
  try {
    await work();
    await prisma.radioJob.update({ where: { key }, data: { status: "done", leaseUntil: null } });
    return true;
  } catch (e) {
    const message = e instanceof Error ? e.message : "Generation failed";
    await prisma.radioJob.update({ where: { key }, data: { status: "failed", error: message.slice(0, 500), leaseUntil: new Date(Date.now() + 60_000) } });
    throw e;
  }
}

export async function pruneCache() {
  const assets = await prisma.radioAsset.findMany({ select: { id: true } });
  const keep = new Set(assets.map(a => `${a.id}.mp3`));
  const files = await readdir(cacheDir).catch(() => [] as string[]);
  await Promise.all(files.filter(f => f.endsWith(".mp3") && !keep.has(f)).map(f => rm(join(cacheDir, f), { force: true })));
}
