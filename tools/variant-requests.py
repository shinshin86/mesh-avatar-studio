# /// script
# requires-python = ">=3.10"
# dependencies = ["pillow>=10.4", "numpy", "opencv-python-headless"]
# ///
"""Prepare local edit masks and instructions for optional drawn eye/mouth variants."""

import argparse
import sys
from pathlib import Path

from agent_common import (
    ALL_EYE_VARIANTS,
    ALL_MOUTH_VARIANTS,
    EXTENDED_EYE_VARIANTS,
    EXTENDED_MOUTH_VARIANTS,
    custom_variants_from_manifest,
    is_eye_variant,
    edit_masks,
    inside_repo,
    project_image,
    read_rig,
    rgba_mask,
    save_image,
)

CHANGES = {
    "eyes_closed": "Close both eyes naturally, as in a relaxed blink: one clean upper lash line per eye that curves gently downward, not the upward arc of a smiling closed eye. Remove all visible iris and eye white, and the original upper lash and eyelid crease lines, so only the closed lash line remains. Keep the eyebrows unchanged.",
    "eyes_half": "Draw both eyes half closed, with the upper lids halfway down. Keep the iris visible only below the upper lid and preserve the original gaze.",
    "eyes_smile": "Draw both eyes closed in a gentle smiling upward arc, with clean lashes and no visible iris or eye white. Keep the eyebrows unchanged.",
    "eyes_sad": "Redraw both eyes as sad open eyes: the upper lids drooping at the outer corners and raised toward the nose, softer and slightly moist, with the gaze a little downward. Do not draw tears on the cheeks. Keep each eye in place and the eyebrows unchanged; they are moved separately.",
    "eyes_surprise": "Redraw both eyes as surprised wide-open eyes: the upper lids raised to show eye white above the iris, slightly smaller irises with clear highlights, and the gaze straight ahead. Keep each eye in place and the eyebrows unchanged; they are moved separately.",
    "mouth_angry": "Redraw the closed mouth as angry: a tight, closed mouth with the corners turned down into a firm frown (an upside-down V), slightly shorter than the original. Keep it closed with no teeth, and keep its center in place.",
    "mouth_sad": "Redraw the closed mouth as sad: a small closed mouth with the corners drooping downward in a gentle, soft curve, slightly wavering. Keep it closed with no teeth, and keep its center in place.",
    "mouth_a": "Open the mouth in the Japanese vowel あ (a): a natural vertically open mouth, with a subtle tongue and upper teeth.",
    "mouth_a_half": "Draw the Japanese vowel あ (a) at half openness: a smaller, gently open mouth.",
    "mouth_i": "Draw the Japanese vowel い (i): a wide, narrow open smile with subtle upper teeth.",
    "mouth_o": "Draw the Japanese vowel お (o): a small rounded open mouth.",
    "eyes_angry": "Draw both eyes glaring, with the inner upper lid slanting down toward the nose and the gaze focused forward. Keep the irises recognizable and the eyebrows unchanged.",
    "eyes_half_lidded": "Draw both eyes with relaxed, lowered upper lids and a slightly bored gaze. Keep a visible strip of iris and eye white so the expression reads as half-lidded, and keep the eyebrows unchanged.",
    "eyes_shy": "Draw both eyes open with soft upper lids and a bashful glance down and to the side. Shift both irises consistently and keep the eyebrows unchanged.",
    "mouth_smile": "Draw a gentle closed smile with both corners curving upward. Keep the original mouth center; do not show teeth or an open gap.",
    "mouth_shy": "Draw a small, slightly asymmetric closed smile with restrained upward corners. Keep the original mouth center and do not show teeth.",
    "mouth_half_lidded": "Draw a relaxed closed mouth with a subtle, nearly horizontal line and loose corners. Keep the line centered and do not show teeth.",
    "mouth_e": "Draw the Japanese vowel え (e), a medium-open mouth wider than あ (a) and taller than い (i), with gently spread corners and a little visible upper teeth.",
    "mouth_u": "Draw the Japanese vowel う (u), a narrow, softly pursed opening with the corners pulled inward. Keep it centered and visibly narrower than お (o).",
}


def custom_change(name, label, blink):
    if is_eye_variant(name):
        pose = ("Draw them open so the runtime can blink with its existing closed-eye drawings."
                if blink else "These eyes hold their shape during a blink, so use the expression's intended open, closed or stylized eye shape.")
        return f'Draw both eyes for the "{label}" expression. {pose} Keep both eyes in place and the eyebrows unchanged.'
    return f'Draw the closed mouth for the "{label}" expression. Keep its center in place; the runtime switches to vowel drawings during speech.'


def generate(project, extended=False):
    project = inside_repo(project)
    image, rig = project_image(project), read_rig(project)
    if rig["image"] != {"width": image.width, "height": image.height}:
        raise ValueError("rig.image must match source.png")
    eyes, mouth = edit_masks(rig, image.size)
    output = project / "variant-requests"
    output.mkdir(exist_ok=True)
    custom = custom_variants_from_manifest(project)
    standard = (*ALL_EYE_VARIANTS, *ALL_MOUTH_VARIANTS)
    extra = (*EXTENDED_EYE_VARIANTS, *EXTENDED_MOUTH_VARIANTS) if extended else ()
    names = tuple(dict.fromkeys((*standard, *extra, *custom)))
    for name in names:
        folder = output / name
        save_image(
            rgba_mask((eyes[0] | eyes[1]) if is_eye_variant(name) else mouth),
            folder / "mask.png",
        )
        prompt = (
            f"Edit the supplied source.png, exactly {image.width} x {image.height} pixels.\n\n"
            + (CHANGES[name] if name in CHANGES else custom_change(name, *custom[name]))
            + "\n\n"
            "Only fully transparent pixels (alpha = 0) in the supplied mask.png are editable; "
            "opaque pixels are protected. Preserve the original drawing style, line weight, "
            "skin colour, head pose, hair, accessories, clothing and transparent background. "
            "Return a full-size RGBA PNG, not a crop. Pixels outside the edit region must be "
            "identical to source.png, including alpha. Do not resize, shift, recolour or redraw "
            "the rest of the image. Keep all changes at least 4 pixels inside the mask edge "
            "so sprite feathering blends into the unchanged source.\n"
        )
        (folder / "prompt.md").write_text(prompt, encoding="utf-8")
    (output / "README.md").write_text(
        "# Drawn variant requests\n\n"
        f"Required output size: **{image.width} x {image.height}** pixels, RGBA PNG.\n\n"
        "For each variant below, supply `../source.png`, the variant's `mask.png`, and its "
        "`prompt.md` to an image editor you trust. The expression eyes (`eyes_sad`, `eyes_surprise`) "
        "and closed mouths (`mouth_angry`, `mouth_sad`) are optional; generate only the ones you want. Transparent mask pixels may change; opaque "
        "mask pixels must stay identical. Generating these files is a separate action: this "
        "command uploads nothing. If the image must stay local, use a local editor.\n\n"
        + "\n".join(
            f"- `{name}/mask.png` + `{name}/prompt.md` → `../variants/{name}.png`"
            for name in names
        )
        + "\n\nCreate the `variants/` directory in the project and save each full-size result there. "
        "Then run `uv run tools/build-sprites.py projects/<name>` from the repository root. "
        "It measures outside-mask changes and rejects shifted or redrawn images. Missing "
        "variants are skipped. Review the resulting poses again.\n",
        encoding="utf-8",
    )
    print(
        f"Prepared {len(names)} variant requests in {project.relative_to(project.parents[1])}/variant-requests/"
    )


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("project", type=Path)
    parser.add_argument("--extended", action="store_true", help="Include the optional built-in variants")
    args = parser.parse_args()
    try:
        generate(args.project, args.extended)
    except (OSError, ValueError, KeyError, TypeError) as error:
        print(f"variant-requests: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
