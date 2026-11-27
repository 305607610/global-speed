"""Generate extension icons from the 3D app artwork (app.png).

Dev-only helper. Requires Pillow:
    python -I tools/generate-icons.py

The rendered PNGs are committed, so the extension itself has no dependencies.
"""

from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
SOURCE = ROOT / "app.png"
OUT_DIR = ROOT / "icons"
SIZES = (16, 32, 48, 128)
PADDING = 0.04


def main() -> None:
    if not SOURCE.exists():
        raise SystemExit(f"source image not found: {SOURCE}")

    image = Image.open(SOURCE).convert("RGBA")

    # Trim the transparent canvas so the artwork can be centered consistently.
    alpha = image.getchannel("A")
    bbox = alpha.point(lambda value: 255 if value > 8 else 0).getbbox()
    if bbox:
        image = image.crop(bbox)

    side = max(image.size)
    padding = round(side * PADDING)
    canvas_side = side + padding * 2
    canvas = Image.new("RGBA", (canvas_side, canvas_side), (0, 0, 0, 0))
    canvas.paste(
        image,
        ((canvas_side - image.width) // 2, (canvas_side - image.height) // 2),
        image,
    )

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    for size in SIZES:
        icon = canvas.resize((size, size), Image.Resampling.LANCZOS)
        destination = OUT_DIR / f"icon{size}.png"
        icon.save(destination, format="PNG", optimize=True)
        print(f"wrote {destination.relative_to(ROOT)}")


if __name__ == "__main__":
    main()