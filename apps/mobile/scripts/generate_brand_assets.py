#!/usr/bin/env python3
"""
트릭포 (TrickFour) 브랜딩 에셋 생성 스크립트 (Pillow)

생성물:
  apps/mobile/assets/icon.png           1024x1024  앱 아이콘 (불투명, 앱스토어/플레이 스토어 규격)
  apps/mobile/assets/adaptive-icon.png  1024x1024  Android 적응형 아이콘 전경 (투명, 안전 영역 66% 안에 배치)
  apps/mobile/assets/splash-icon.png    1024x1024  스플래시 (투명, 배경색 #12233D는 app.json splash.backgroundColor)
  apps/mobile/assets/favicon.png        48x48      웹 파비콘
  apps/mobile/public/icons/icon-192.png       192x192   PWA 매니페스트 아이콘 (홈 화면 추가)
  apps/mobile/public/icons/icon-512.png       512x512   PWA 매니페스트 아이콘 (설치·스플래시)
  apps/mobile/public/icons/apple-touch-icon.png 180x180 iOS 홈 화면 아이콘

디자인:
  딥 네이비(#12233D) 바탕 + 골드/코랄/민트/스카이 포인트.
  4문양 모티프(해·달·별·구름)를 얹은 카드 3장 팬(fan) — 앞 카드는 크림색(#F8F5EA)에
  해(골드)·초승달(코랄)·구름(스카이)·별(민트)과 숫자 "4"(TrickFour)를 배치한다.
  원작 게임의 상표·일러스트·문양 명칭은 사용하지 않은 자체 디자인이다.

실행 (저장소 루트에서):
  python3 apps/mobile/scripts/generate_brand_assets.py
"""

from __future__ import annotations

import math
import os
from PIL import Image, ImageDraw, ImageFilter, ImageFont

try:
    import numpy as np
except Exception:  # pragma: no cover - numpy 없이도 동작하도록(느린 경로)
    np = None

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ASSETS = os.path.join(ROOT, "assets")
PUBLIC_ICONS = os.path.join(ROOT, "public", "icons")

NAVY = (18, 35, 61)          # #12233D
NAVY_DEEP = (11, 22, 40)     # #0B1628
NAVY_LIGHT = (28, 58, 94)    # #1C3A5E
NAVY_CARD = (44, 84, 134)    # #2C5486 (뒷면 카드 몸통)
NAVY_GLOW = (42, 86, 140)    # #2A568C
CREAM = (248, 245, 234)      # #F8F5EA
CREAM_EDGE = (217, 210, 190) # #D9D2BE
GOLD = (242, 193, 78)        # #F2C14E
GOLD_LIGHT = (251, 227, 161)# #FBE3A1
GOLD_DEEP = (226, 152, 44)   # #E2982C
CORAL = (255, 122, 89)       # #FF7A59
MINT = (61, 190, 139)        # #3DBE8B
SKY = (92, 200, 255)         # #5CC8FF
SKY_LIGHT = (165, 226, 255)  # #A5E2FF

FONT_CANDIDATES = [
    "/workspace/work_ppt/fonts/NanumSquareNeo-eHv.ttf",
    "/usr/share/fonts/pickle-hwp/NotoSansCJKkr-Regular.ttf",
    "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
]


def load_font(size: int) -> ImageFont.FreeTypeFont:
    for path in FONT_CANDIDATES:
        if os.path.exists(path):
            return ImageFont.truetype(path, size)
    return ImageFont.load_default()


def polar(cx: float, cy: float, r: float, deg: float) -> tuple[float, float]:
    rad = math.radians(deg)
    return (cx + r * math.cos(rad), cy + r * math.sin(rad))


def sparkle_points(cx: float, cy: float, r: float, waist: float = 0.26) -> list[tuple[float, float]]:
    """4-point star (반짝임)"""
    k = r * waist
    return [
        (cx, cy - r), (cx + k, cy - k), (cx + r, cy), (cx + k, cy + k),
        (cx, cy + r), (cx - k, cy + k), (cx - r, cy), (cx - k, cy - k),
    ]


def radial_gradient(size: tuple[int, int], center: tuple[float, float], inner: tuple[int, int, int], alpha_in: float,
                    radius: float) -> Image.Image:
    """중심에서 가장자리로 투명해지는 방사형 그라데이션 RGBA 레이어"""
    w, h = size
    if np is not None:
        yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
        d = np.sqrt((xx - center[0]) ** 2 + (yy - center[1]) ** 2) / radius
        falloff = np.clip(1.0 - d, 0.0, 1.0)
        a = falloff ** 2.0 * alpha_in
        # 8비트 양자화 띠(banding) 방지를 위한 미세 디더링
        rng = np.random.default_rng(20261227)
        a = a + (rng.random((h, w), dtype=np.float32) - 0.5) / 255.0
        rgba = np.zeros((h, w, 4), dtype=np.uint8)
        rgba[..., 0] = inner[0]
        rgba[..., 1] = inner[1]
        rgba[..., 2] = inner[2]
        rgba[..., 3] = np.clip(a * 255.0, 0, 255).astype(np.uint8)
        return Image.fromarray(rgba, "RGBA")
    return Image.new("RGBA", (w, h), (0, 0, 0, 0))


def linear_gradient(size: int, top: tuple[int, int, int], bottom: tuple[int, int, int]) -> Image.Image:
    w, h = size, size
    if np is not None:
        t = np.linspace(0.0, 1.0, h, dtype=np.float32)[:, None]
        # 대각선(왼쪽 위 → 오른쪽 아래) 느낌: 위→아래 기본 + 약간의 좌우 변화
        x = np.linspace(-0.12, 0.12, w, dtype=np.float32)[None, :]
        tt = np.clip(t + x, 0.0, 1.0)
        img = np.zeros((h, w, 3), dtype=np.float32)
        for i in range(3):
            img[..., i] = top[i] + (bottom[i] - top[i]) * tt
        return Image.fromarray(img.astype(np.uint8), "RGB")
    base = Image.new("RGB", (w, h), top)
    return base


# -----------------------------------------------------------------------------
# 카드 그리기 (로컬 좌표 = 작업 해상도 px, S = 슈퍼샘플 배율)
# -----------------------------------------------------------------------------


def draw_sun(layer: Image.Image, cx: float, cy: float, r: float, s: float) -> None:
    d = ImageDraw.Draw(layer)
    rays = 12
    for i in range(rays):
        a = i * (360.0 / rays) - 90.0
        p1 = polar(cx, cy, r * 1.20, a - 7.0)
        p2 = polar(cx, cy, r * 1.20, a + 7.0)
        p3 = polar(cx, cy, r * 1.62, a)
        d.polygon([p1, p2, p3], fill=GOLD_DEEP + (255,))
    # 원판: 위→아래 골드 그라데이션
    box = [cx - r, cy - r, cx + r, cy + r]
    disc = Image.new("RGBA", layer.size, (0, 0, 0, 0))
    dd = ImageDraw.Draw(disc)
    dd.ellipse(box, fill=GOLD + (255,))
    # 상단 하이라이트
    highlight = radial_gradient(layer.size, (cx - r * 0.32, cy - r * 0.36), GOLD_LIGHT, 0.85, r * 1.15)
    mask = Image.new("L", layer.size, 0)
    ImageDraw.Draw(mask).ellipse(box, fill=255)
    highlight.putalpha(Image.composite(highlight.getchannel("A"), Image.new("L", layer.size, 0), mask))
    disc.alpha_composite(highlight)
    layer.alpha_composite(disc)


def draw_crescent(layer: Image.Image, cx: float, cy: float, r: float, cut_dx: float, cut_dy: float,
                  cut_ratio: float, fill: tuple[int, int, int], cut_color: tuple[int, int, int]) -> None:
    """초승달: 원을 그리고 그 위에 카드 배경색 원을 겹쳐 잘라낸다."""
    d = ImageDraw.Draw(layer)
    d.ellipse([cx - r, cy - r, cx + r, cy + r], fill=fill + (255,))
    cr = r * cut_ratio
    ccx, ccy = cx + cut_dx, cy + cut_dy
    d.ellipse([ccx - cr, ccy - cr, ccx + cr, ccy + cr], fill=cut_color + (255,))


def draw_cloud(layer: Image.Image, cx: float, cy: float, w: float, fill: tuple[int, int, int],
               highlight: tuple[int, int, int]) -> None:
    d = ImageDraw.Draw(layer)
    h = w * 0.52
    # 바닥 라운드 사각형
    base_h = h * 0.52
    d.rounded_rectangle([cx - w * 0.46, cy - base_h * 0.2, cx + w * 0.46, cy + base_h], radius=base_h * 0.5, fill=fill + (255,))
    # 봉우리 3개
    circles = [
        (cx - w * 0.24, cy + h * 0.05, h * 0.40),
        (cx - w * 0.02, cy - h * 0.12, h * 0.56),
        (cx + w * 0.24, cy + h * 0.06, h * 0.42),
    ]
    for x, y, r in circles:
        d.ellipse([x - r, y - r, x + r, y + r], fill=fill + (255,))
    # 하이라이트 (가운데 봉우리 위쪽)
    x, y, r = circles[1]
    d.ellipse([x - r * 0.55, y - r * 0.62, x + r * 0.25, y + r * 0.05], fill=highlight + (255,))
    # 하이라이트가 봉우리 밖으로 나가지 않도록 아래쪽을 fill로 덮는다
    d.ellipse([x - r * 1.02, y - r * 0.05, x + r * 1.02, y + r * 1.02], fill=fill + (255,))
    d.rectangle([x - r * 1.02, y + r * 0.35, x + r * 1.02, y + r * 1.02], fill=fill + (255,))


def draw_back_card(s: float, w: float, h: float, border: tuple[int, int, int]) -> Image.Image:
    """뒷면 카드 (네이비 + 테두리 + 작은 반짝임 무늬)"""
    card = Image.new("RGBA", (int(w * s), int(h * s)), (0, 0, 0, 0))
    d = ImageDraw.Draw(card)
    W, H = card.size
    radius = int(46 * s)
    bw = max(2, int(9 * s))
    # 바깥 테두리 + 몸통
    d.rounded_rectangle([0, 0, W - 1, H - 1], radius=radius, fill=border + (255,))
    inset = bw
    d.rounded_rectangle([inset, inset, W - 1 - inset, H - 1 - inset], radius=max(4, radius - inset), fill=NAVY_CARD + (255,))
    # 반투명 요소는 별도 레이어에 그린 뒤 합성한다 (ImageDraw 는 RGBA 픽셀을 덮어써서 알파를 낮춘다)
    overlay = Image.new("RGBA", card.size, (0, 0, 0, 0))
    od = ImageDraw.Draw(overlay)
    # 안쪽 얇은 라인
    inner = int(24 * s)
    od.rounded_rectangle([inner, inner, W - inner, H - inner], radius=int(32 * s), outline=border + (120,), width=max(2, int(3 * s)))
    # 반짝임 패턴
    for (fx, fy, fr, col) in [(0.50, 0.26, 30, GOLD), (0.30, 0.44, 16, MINT), (0.70, 0.52, 20, SKY),
                              (0.44, 0.70, 18, GOLD), (0.66, 0.80, 13, CORAL)]:
        pts = sparkle_points(W * fx, H * fy, fr * s)
        od.polygon(pts, fill=col + (210,))
    card.alpha_composite(overlay)
    return card


def draw_front_card(s: float, w: float = 424, h: float = 612) -> Image.Image:
    """앞면 카드 (크림색) + 해·초승달·구름·별 + 숫자 4

    w/h 는 논리(1024 기준) 크기. 디자인 기준 카드 폭 424 를 기준으로 모든 요소를 비례 확대·축소한다.
    """
    card = Image.new("RGBA", (int(round(w * s)), int(round(h * s))), (0, 0, 0, 0))
    d = ImageDraw.Draw(card)
    W, H = card.size
    u = (w / 424.0) * s  # 디자인 1단위 → 실제 픽셀
    radius = int(52 * u)
    d.rounded_rectangle([0, 0, W - 1, H - 1], radius=radius, fill=CREAM + (255,))
    # 안쪽 헤어라인 (반투명 → 별도 레이어 합성)
    inset = int(22 * u)
    hairline = Image.new("RGBA", card.size, (0, 0, 0, 0))
    ImageDraw.Draw(hairline).rounded_rectangle(
        [inset, inset, W - 1 - inset, H - 1 - inset], radius=int(36 * u),
        outline=NAVY + (38,), width=max(2, int(round(4 * u))),
    )
    card.alpha_composite(hairline)
    # 모서리 숫자 "4" (카드 인덱스처럼 왼쪽 위 / 뒤집힌 오른쪽 아래)
    font = load_font(max(8, int(96 * u)))
    glyph_w, glyph_h = int(140 * u), int(130 * u)
    for rotated in (False, True):
        glyph = Image.new("RGBA", (glyph_w, glyph_h), (0, 0, 0, 0))
        gd = ImageDraw.Draw(glyph)
        gd.text((glyph_w // 2, glyph_h // 2), "4", font=font, fill=NAVY + (255,), anchor="mm")
        if rotated:
            glyph = glyph.rotate(180)
            pos = (W - int(158 * u), H - int(146 * u))
        else:
            pos = (int(28 * u), int(20 * u))
        card.alpha_composite(glyph, pos)

    # 해 (가운데 왼쪽)
    draw_sun(card, W * 0.41, H * 0.45, 80 * u, s)

    # 초승달 (오른쪽 위) — 카드 배경색으로 잘라낸다
    draw_crescent(card, W * 0.755, H * 0.275, 54 * u, cut_dx=22 * u, cut_dy=-12 * u, cut_ratio=0.84,
                  fill=CORAL, cut_color=CREAM)

    # 구름 (왼쪽 아래)
    draw_cloud(card, W * 0.375, H * 0.735, 188 * u, SKY, SKY_LIGHT)

    # 민트 별 반짝임
    for (fx, fy, fr, col) in [(0.745, 0.645, 26, MINT), (0.79, 0.535, 12, MINT), (0.63, 0.86, 10, GOLD)]:
        d.polygon(sparkle_points(W * fx, H * fy, fr * u), fill=col + (255,))
    return card


def paste_rotated(base: Image.Image, card: Image.Image, cx: float, cy: float, angle: float) -> None:
    rotated = card.rotate(angle, resample=Image.BICUBIC, expand=True)
    base.alpha_composite(rotated, (int(cx - rotated.width / 2), int(cy - rotated.height / 2)))


def add_card_shadow(base: Image.Image, cx: float, cy: float, w: float, h: float, s: float, radius: float = 52,
                    blur: float = 26, alpha: int = 130, dy: float = 16) -> None:
    shadow = Image.new("RGBA", base.size, (0, 0, 0, 0))
    sd = ImageDraw.Draw(shadow)
    sd.rounded_rectangle(
        [cx - w * s / 2, cy - h * s / 2 + dy * s, cx + w * s / 2, cy + h * s / 2 + dy * s],
        radius=radius * s, fill=(4, 10, 20, alpha),
    )
    shadow = shadow.filter(ImageFilter.GaussianBlur(blur * s))
    base.alpha_composite(shadow)


def draw_emblem(base: Image.Image, cx: float, cy: float, scale: float, s: float, shadow: bool = True) -> None:
    """카드 3장 팬(fan) 엠블럼. 로컬 좌표(1024 기준) × scale 로 배치한다."""
    back_w, back_h = 362 * scale, 556 * scale
    front_w, front_h = 424 * scale, 612 * scale

    left = draw_back_card(s, back_w, back_h, GOLD)
    right = draw_back_card(s, back_w, back_h, CORAL)
    paste_rotated(base, left, (cx - 96 * scale) * s, (cy + 26 * scale) * s, 19)
    paste_rotated(base, right, (cx + 96 * scale) * s, (cy + 26 * scale) * s, -19)

    if shadow:
        add_card_shadow(base, cx * s, cy * s, front_w, front_h, s, radius=52 * scale, blur=24 * scale, alpha=120, dy=18 * scale)

    front = draw_front_card(s, front_w, front_h)
    base.alpha_composite(front, (int(cx * s - front.width / 2), int(cy * s - front.height / 2)))


# -----------------------------------------------------------------------------
# 최종 에셋
# -----------------------------------------------------------------------------


def make_icon(out_size: int = 1024, supersample: int = 4) -> Image.Image:
    s = supersample
    size = out_size * s
    canvas = Image.new("RGBA", (size, size), NAVY + (255,))
    bg = linear_gradient(size, (30, 58, 96), (12, 24, 44)).convert("RGBA")
    canvas.alpha_composite(bg)
    # 중앙 글로우
    canvas.alpha_composite(radial_gradient((size, size), (size * 0.50, size * 0.46), NAVY_GLOW, 0.50, size * 0.66))
    # 테이블 링(장식)
    ring = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    rd = ImageDraw.Draw(ring)
    pad = 34 * s
    rd.ellipse([pad, pad, size - pad, size - pad], outline=GOLD + (34,), width=int(6 * s))
    rd.ellipse([pad + 20 * s, pad + 20 * s, size - pad - 20 * s, size - pad - 20 * s], outline=GOLD + (16,), width=int(3 * s))
    canvas.alpha_composite(ring)

    draw_emblem(canvas, 512, 508, 1.0, s)

    # 모서리 비네트
    vignette = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    vd = ImageDraw.Draw(vignette)
    vd.rectangle([0, 0, size, size], outline=(4, 10, 20, 140), width=int(120 * s))
    vignette = vignette.filter(ImageFilter.GaussianBlur(60 * s))
    canvas.alpha_composite(vignette)

    icon = canvas.convert("RGB").resize((out_size, out_size), Image.LANCZOS)
    return icon.convert("RGBA")


def make_adaptive_icon(out_size: int = 1024, supersample: int = 4) -> Image.Image:
    """Android 적응형 아이콘 전경: 투명 배경, 안전 영역(가운데 66% 원) 안에 엠블럼만 배치"""
    s = supersample
    size = out_size * s
    canvas = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    # 팬의 외곽 반지름 ≈ 345px(1024 기준) → 안전 원 반지름 330 안에 들어오도록 0.80 배율
    draw_emblem(canvas, 512, 512, 0.80, s)
    return canvas.resize((out_size, out_size), Image.LANCZOS)


def make_splash_icon(out_size: int = 1024, supersample: int = 4) -> Image.Image:
    """스플래시: 투명 배경 + 엠블럼 + 워드마크 (배경색은 app.json splash.backgroundColor)"""
    s = supersample
    size = out_size * s
    canvas = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    # 은은한 원형 글로우 (스플래시 배경 위에서도 자연스럽게)
    glow = radial_gradient((size, size), (size * 0.5, size * 0.40), NAVY_GLOW, 0.34, size * 0.50)
    canvas.alpha_composite(glow)

    draw_emblem(canvas, 512, 390, 0.62, s)

    d = ImageDraw.Draw(canvas)
    ko_font = load_font(int(104 * s))
    d.text((size * 0.5, 760 * s), "트릭포", font=ko_font, fill=GOLD_LIGHT + (255,), anchor="mm")
    en_font = load_font(int(34 * s))
    # 자간을 살짝 넓혀 TRICKFOUR
    text = "TRICKFOUR"
    gap = int(9 * s)
    widths = [d.textlength(ch, font=en_font) for ch in text]
    total = sum(widths) + gap * (len(text) - 1)
    x = size * 0.5 - total / 2
    for ch, cw in zip(text, widths):
        d.text((x, 852 * s), ch, font=en_font, fill=CREAM + (200,), anchor="ls")
        x += cw + gap
    return canvas.resize((out_size, out_size), Image.LANCZOS)


def make_favicon(out_size: int = 48, supersample: int = 16) -> Image.Image:
    """작은 크기에서도 읽히는 단순화 파비콘: 네이비 바탕 + 크림 카드 + 골드 해"""
    s = supersample
    size = out_size * s
    canvas = Image.new("RGBA", (size, size), NAVY + (255,))
    bg = linear_gradient(size, (30, 58, 96), (14, 28, 50)).convert("RGBA")
    canvas.alpha_composite(bg)
    d = ImageDraw.Draw(canvas)
    margin = 9 * s
    card = [margin, margin, size - margin, size - margin]
    d.rounded_rectangle(card, radius=7 * s, fill=CREAM + (255,))
    # 해
    cx, cy, r = size * 0.5, size * 0.47, size * 0.17
    for i in range(8):
        a = i * 45.0
        p1 = polar(cx, cy, r * 1.30, a - 12.0)
        p2 = polar(cx, cy, r * 1.30, a + 12.0)
        p3 = polar(cx, cy, r * 1.68, a)
        d.polygon([p1, p2, p3], fill=GOLD_DEEP + (255,))
    d.ellipse([cx - r, cy - r, cx + r, cy + r], fill=GOLD + (255,))
    # 작은 코랄 점 (달 자리)
    d.ellipse([size * 0.70, size * 0.20, size * 0.80, size * 0.30], fill=CORAL + (255,))
    # 작은 스카이 띠 (구름 자리)
    d.rounded_rectangle([size * 0.24, size * 0.72, size * 0.52, size * 0.80], radius=2.4 * s, fill=SKY + (255,))
    return canvas.resize((out_size, out_size), Image.LANCZOS)


def main() -> None:
    os.makedirs(ASSETS, exist_ok=True)
    icon = make_icon()
    outputs = {
        "icon.png": icon,
        "adaptive-icon.png": make_adaptive_icon(),
        "splash-icon.png": make_splash_icon(),
        "favicon.png": make_favicon(),
    }
    for name, img in outputs.items():
        path = os.path.join(ASSETS, name)
        img.save(path, "PNG", optimize=True)
        print(f"wrote {path} ({img.size[0]}x{img.size[1]}, {img.mode})")

    # PWA 아이콘 (public/icons) — 앱 아이콘(1024)을 축소해 같은 브랜드 이미지를 유지한다.
    os.makedirs(PUBLIC_ICONS, exist_ok=True)
    pwa_icons = {
        "icon-192.png": 192,
        "icon-512.png": 512,
        "apple-touch-icon.png": 180,
    }
    for name, size in pwa_icons.items():
        pwa = icon.resize((size, size), Image.LANCZOS)
        path = os.path.join(PUBLIC_ICONS, name)
        pwa.save(path, "PNG", optimize=True)
        print(f"wrote {path} ({pwa.size[0]}x{pwa.size[1]}, {pwa.mode})")


if __name__ == "__main__":
    main()
