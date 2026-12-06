"""Render original instrumental tracks on the GX10 with ACE-Step 1.5 XL SFT."""

import argparse
import hashlib
import json
import re
from pathlib import Path

import soundfile
import torch
from acestep.handler import AceStepHandler
from acestep.inference import GenerationConfig, GenerationParams, generate_music

MODEL = "acestep-v15-xl-sft"
STEPS = 50
GUIDANCE = 7.0


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("ace_step", type=Path, help="ACE-Step checkout with model checkpoints")
    parser.add_argument("briefs", type=Path, help="JSON file with the batch and track briefs")
    parser.add_argument("output", type=Path)
    parser.add_argument("--cuda-gib", type=float, default=12, help="PyTorch allocation limit on the shared GPU")
    args = parser.parse_args()
    batch = json.loads(args.briefs.read_text())
    output = args.output.resolve()
    output.mkdir(parents=True, exist_ok=True)
    slugs = [track["slug"] for track in batch["tracks"]]
    if len(set(slugs)) != len(slugs) or not all(re.fullmatch(r"[a-z0-9]+(?:-[a-z0-9]+)*", slug) for slug in slugs):
        raise ValueError("Track slugs must be unique and contain only lowercase words separated by hyphens.")
    tracks = [track for track in batch["tracks"] if not (output / (track["slug"] + ".json")).is_file()]
    if not tracks:
        return

    gpu_memory = torch.cuda.get_device_properties(0).total_memory
    torch.cuda.set_per_process_memory_fraction(min(1.0, args.cuda_gib * 2**30 / gpu_memory))
    handler = AceStepHandler()
    status, ok = handler.initialize_service(
        project_root=str(args.ace_step.resolve()), config_path=MODEL, device="cuda",
        offload_to_cpu=True,
    )
    if not ok:
        raise RuntimeError(status)

    config = GenerationConfig(batch_size=1, use_random_seed=False, audio_format="flac")
    for track in tracks:
        print(f"Rendering {track['title']}", flush=True)
        params = GenerationParams(
            caption=track["caption"], lyrics="[Instrumental]", instrumental=True, vocal_language="unknown",
            duration=track["duration"], bpm=track["bpm"], keyscale=track["key"], timesignature=track["meter"],
            inference_steps=STEPS, guidance_scale=GUIDANCE, thinking=False,
            use_cot_caption=False, use_cot_metas=False, use_cot_language=False,
        )
        config.seeds = [track["seed"]]
        result = generate_music(handler, None, params, config, save_dir=None)
        if not result.success or len(result.audios) != 1:
            raise RuntimeError(result.error or result.status_message)
        audio = result.audios[0]
        slug = track["slug"]
        path = output / f"{slug}.flac"
        waveform = audio["tensor"].float().cpu().numpy().T
        soundfile.write(path, waveform, audio["sample_rate"], subtype="PCM_24")
        metadata = {
            **track, "batch": batch["batch"], "file": path.name, "model": MODEL, "inferenceSteps": STEPS,
            "guidanceScale": GUIDANCE, "sourceSha256": hashlib.sha256(path.read_bytes()).hexdigest(),
        }
        receipt = output / f"{slug}.json.tmp"
        receipt.write_text(json.dumps(metadata, ensure_ascii=False, indent=2) + "\n")
        receipt.replace(output / f"{slug}.json")
        print(f"Saved {path}", flush=True)
        del result, audio, waveform
        torch.cuda.empty_cache()


if __name__ == "__main__":
    main()
