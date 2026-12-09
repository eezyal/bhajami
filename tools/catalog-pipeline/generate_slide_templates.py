"""Wave B: Generate unified style-consistent Deity medallions (10) and text-free 16:9
devotional background canvases (8) using `gemini-nano-banana-2.1` (~US$0.034/image -> ~CA$0.85 total!).

Outputs optimized PNG/WebP assets to:
  - apps/web/public/images/templates/medallions/{id}.png
  - apps/web/public/images/templates/backgrounds/{id}.jpg
"""

from __future__ import annotations

import base64
import io
import os
import sys
import time
from pathlib import Path


def load_env_file(env_path: Path) -> None:
    if not env_path.exists():
        return
    for line in env_path.read_text().splitlines():
        if "=" in line and not line.strip().startswith("#"):
            k, v = line.split("=", 1)
            os.environ.setdefault(k.strip(), v.strip().strip('"').strip("'"))


MEDALLION_SPECS = [
    ("ganesha", "Serene fine-ink devotional line-art illustration of Lord Ganesha seated on a blooming lotus, delicate warm sepia and muted antique gold linework on a clean solid ivory background, circular medallion composition, no text, no letters, graceful sacred minimalism"),
    ("shiva", "Serene fine-ink devotional line-art illustration of Lord Shiva in calm dhyana meditation with crescent moon and gentle trishul motif, warm sepia and muted antique gold inkwork on a clean solid ivory background, circular medallion composition, no text, sacred minimalism"),
    ("devi", "Serene fine-ink devotional line-art illustration of Mother Devi Durga / Shakti with graceful lotus halo and gentle blessing mudra, warm sepia and muted antique gold inkwork on a clean solid ivory background, circular medallion composition, no text, sacred minimalism"),
    ("saraswati", "Serene fine-ink devotional line-art illustration of Goddess Saraswati playing the classical veena beside a swan and lotus petals, warm sepia and muted antique gold inkwork on a clean solid ivory background, circular medallion composition, no text, sacred minimalism"),
    ("rama", "Serene fine-ink devotional line-art illustration of Lord Sri Rama with noble peaceful countenance and slender bow resting calmly, warm sepia and muted antique gold inkwork on a clean solid ivory background, circular medallion composition, no text, sacred minimalism"),
    ("krishna", "Serene fine-ink devotional line-art illustration of Lord Sri Krishna playing the bamboo flute with peacock feather and gentle smile, warm sepia and muted antique gold inkwork on a clean solid ivory background, circular medallion composition, no text, sacred minimalism"),
    ("hanuman", "Serene fine-ink devotional line-art illustration of Lord Hanuman kneeling in humble devotion with palms folded in namaskaram, warm sepia and muted antique gold inkwork on a clean solid ivory background, circular medallion composition, no text, sacred minimalism"),
    ("sai-lotus", "Serene fine-ink devotional line-art illustration of a radiant multi-petalled sacred lotus cradling a warm glowing brass diya oil lamp with gentle aura rays, warm sepia and muted antique gold inkwork on a clean solid ivory background, circular medallion composition, no text"),
    ("sarva-dharma", "Serene fine-ink devotional line-art illustration of a harmonious sacred lotus pillar with delicate sun rays, lotus petals, and peaceful unity motifs, warm sepia and muted antique gold inkwork on a clean solid ivory background, circular medallion composition, no text, no letters"),
    ("om-diya", "Serene fine-ink devotional line-art illustration of a traditional South Indian brass temple deepam oil lamp with soft rising flame encircled by delicate marigold and lotus petals, warm sepia and muted antique gold inkwork on a clean solid ivory background, circular medallion composition, no text, no letters"),
]

BACKGROUND_SPECS = [
    ("sandalwood-parchment", "Minimalist 16:9 widescreen devotional presentation slide background: soft warm handmade sandalwood ivory parchment texture with extremely delicate faint lotus corner flourishes only along the far outer edges, huge clean uncluttered bright ivory center area for high-contrast dark lyrics text, zero text, zero letters, calm museum-grade editorial aesthetic"),
    ("saffron-sunrise", "Minimalist 16:9 widescreen devotional presentation slide background: ultra-soft watercolor wash of dawn cream ivory fading into subtle warm saffron and muted gold along the top and bottom borders only, generous clean pale cream center safe-zone for readable lyrics text, zero text, zero letters, peaceful Prasanthi dawn mood"),
    ("twilight-indigo", "Minimalist 16:9 widescreen dark devotional presentation slide background: deep serene midnight indigo velvet gradient with subtle warm antique-gold filigree accent line along the far corners and soft distant candle glow at bottom edge, huge clean dark uncluttered center area for crisp ivory lyrics text, zero text, zero letters"),
    ("lotus-rose", "Minimalist 16:9 widescreen devotional presentation slide background: pale rosewater ivory silk texture with delicate translucent pink lotus petals tucked softly in the far bottom-right and top-left corners only, huge clean uncluttered light center safe-zone for dark lyrics text, zero text, zero letters"),
    ("temple-sandstone", "Minimalist 16:9 widescreen devotional presentation slide background: warm travertine temple sandstone ivory canvas with subtle carved South Indian pillar border accents confined to the far left and right edges only, clean unobstructed bright center for lyrics text, zero text, zero letters"),
    ("forest-sage", "Minimalist 16:9 widescreen devotional presentation slide background: calm pale eucalyptus sage and warm alabaster linen texture with delicate faint tulsi leaf sketches strictly in the far corners, large bright unobstructed center area for dark lyrics text, zero text, zero letters"),
    ("shivaratri-slate", "Minimalist 16:9 widescreen dark devotional presentation slide background: deep charcoal slate and lunar silver-blue sanctuary mist with a faint crescent shimmer in the far top-right corner, huge clean unobstructed dark center area for crisp white lyrics text, zero text, zero letters"),
    ("navaratri-gold", "Minimalist 16:9 widescreen devotional presentation slide background: rich deep maroon-burgundy silk along the very outer perimeter framing a soft warm ivory-gold recessed sanctuary backdrop with subtle brass corner motifs, unobstructed readable center, zero text, zero letters"),
]


def extract_image_bytes(interaction) -> bytes | None:
    direct = getattr(interaction, "output_image", None)
    if direct is not None:
        data = getattr(direct, "data", direct)
        if isinstance(data, bytes):
            return data
        if isinstance(data, str) and data:
            return base64.b64decode(data)
    for step in getattr(interaction, "steps", None) or []:
        if getattr(step, "type", None) == "model_output":
            for item in getattr(step, "content", None) or []:
                if getattr(item, "type", None) == "image" and getattr(item, "data", None):
                    data = item.data
                    if isinstance(data, bytes):
                        return data
                    if isinstance(data, str):
                        return base64.b64decode(data)
    return None


def main() -> int:
    repo_root = Path(__file__).resolve().parents[2]
    load_env_file(repo_root / "apps" / "web" / ".env.local")
    api_key = os.environ.get("GEMINI_API_KEY", "").strip()
    if not api_key:
        raise RuntimeError("GEMINI_API_KEY missing")

    from google import genai

    client = genai.Client(api_key=api_key, http_options={"api_version": "v1beta"})

    med_dir = repo_root / "apps" / "web" / "public" / "images" / "templates" / "medallions"
    bg_dir = repo_root / "apps" / "web" / "public" / "images" / "templates" / "backgrounds"
    med_dir.mkdir(parents=True, exist_ok=True)
    bg_dir.mkdir(parents=True, exist_ok=True)

    # Use existing Swami fine-ink sketch as visual style anchor for medallions
    style_ref_path = repo_root / "apps" / "web" / "public" / "images" / "sketch" / "mask-01-krishna-idol.png"
    style_ref_b64 = base64.b64encode(style_ref_path.read_bytes()).decode("ascii") if style_ref_path.exists() else None

    generated = 0
    for slug, prompt in MEDALLION_SPECS:
        out_path = med_dir / f"{slug}.png"
        if out_path.exists() and out_path.stat().st_size > 15_000:
            print(f"[wave-b] Skipping existing medallion {slug}")
            continue
        inp = (
            [
                {"type": "text", "text": f"Match the delicate fine-ink line-art engraving style and peaceful devotional warmth of this reference sketch, and create: {prompt}"},
                {"type": "image", "data": style_ref_b64, "mime_type": "image/png"},
            ]
            if style_ref_b64
            else prompt
        )
        for attempt in range(3):
            try:
                res = client.interactions.create(
                    model="gemini-nano-banana-2.1",
                    input=inp,
                    response_modalities=["image"],
                    generation_config={"image_config": {"aspect_ratio": "1:1", "image_size": "1K"}},
                )
                img_bytes = extract_image_bytes(res)
                if not img_bytes:
                    raise RuntimeError("No image returned")
                out_path.write_bytes(img_bytes)
                generated += 1
                print(f"[wave-b] Generated medallion {slug} ({len(img_bytes)/1024:.1f} KB)")
                break
            except Exception as exc:
                print(f"[wave-b] Retry {attempt+1} medallion {slug}: {exc}", file=sys.stderr)
                time.sleep(2 * (attempt + 1))

    for slug, prompt in BACKGROUND_SPECS:
        out_path = bg_dir / f"{slug}.png"
        if out_path.exists() and out_path.stat().st_size > 15_000:
            print(f"[wave-b] Skipping existing background {slug}")
            continue
        for attempt in range(3):
            try:
                res = client.interactions.create(
                    model="gemini-nano-banana-2.1",
                    input=prompt,
                    response_modalities=["image"],
                    generation_config={"image_config": {"aspect_ratio": "16:9", "image_size": "1K"}},
                )
                img_bytes = extract_image_bytes(res)
                if not img_bytes:
                    raise RuntimeError("No image returned")
                out_path.write_bytes(img_bytes)
                generated += 1
                print(f"[wave-b] Generated background {slug} ({len(img_bytes)/1024:.1f} KB)")
                break
            except Exception as exc:
                print(f"[wave-b] Retry {attempt+1} background {slug}: {exc}", file=sys.stderr)
                time.sleep(2 * (attempt + 1))

    print(f"[wave-b] Complete! Newly generated={generated}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
