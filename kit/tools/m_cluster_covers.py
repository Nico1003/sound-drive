"""M Kombi - Testbilder für das Albumcover (apps/m_cluster/jpeg.js, png.js, cover.js).

Erzeugt mit Pillow eigene, abstrakte Bilder (keine echten Cover) in kit/tools/m_cluster_covers/:
  quad_*.jpg / quad_*.png   kleine Bilder mit vier einfarbigen Vierteln in allen Arten, die der Leser können muss
                            (Baseline, Progressive, 4:2:0 / 4:2:2 / 4:4:4, Graustufen, Restart-Marken, krumme Größen,
                            PNG mit Palette, Graustufen, Graustufen + Alpha); test_m_cluster.js prüft die Farben der Viertel
  photo_*.jpg               Verläufe mit Rauschen (wie ein Foto) zum Vergleich mit Pillows Pixeln (--check)
  cover_1..4                die Cover des Simulators (m_cluster_car.js), je Titel eins, in verschiedenen Arten

  python kit/tools/m_cluster_covers.py           neu erzeugen
  python kit/tools/m_cluster_covers.py --check   zusätzlich Pillows Pixel als .rgb ablegen (für den Vergleich beim
                                                 Entwickeln; die .rgb-Dateien gehören nicht ins Repository)
"""
import math
import os
import random
import sys

from PIL import Image, ImageDraw, ImageFilter

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'm_cluster_covers')
QUAD = [(230, 40, 40), (40, 200, 60), (40, 60, 220), (235, 235, 235)]
GRAY = [20, 90, 160, 235]


def quad(w, h, mode='RGB'):
    im = Image.new(mode, (w, h))
    d = ImageDraw.Draw(im)
    cols = QUAD if mode == 'RGB' else GRAY
    hw, hh = w // 2, h // 2
    for i, (x0, y0, x1, y1) in enumerate([(0, 0, hw, hh), (hw, 0, w, hh), (0, hh, hw, h), (hw, hh, w, h)]):
        d.rectangle([x0, y0, x1 - 1, y1 - 1], fill=cols[i])
    return im


def photo(w, h, seed):
    rnd = random.Random(seed)
    im = Image.new('RGB', (w, h))
    px = im.load()
    for y in range(h):
        for x in range(w):
            r = int(128 + 100 * math.sin(x / 23.0 + seed) * math.cos(y / 31.0))
            g = int(128 + 90 * math.sin((x + y) / 41.0))
            b = int(120 + 100 * math.cos(x / 17.0 - y / 29.0))
            n = rnd.randint(-18, 18)
            px[x, y] = (max(0, min(255, r + n)), max(0, min(255, g + n)), max(0, min(255, b - n)))
    return im


def art(w, h, top, bottom, accent, kind, seed):
    """abstraktes Cover: Verlauf, Kreise oder Streifen, weich"""
    rnd = random.Random(seed)
    im = Image.new('RGB', (w, h))
    d = ImageDraw.Draw(im)
    for y in range(h):
        t = y / (h - 1)
        d.line([(0, y), (w, y)], fill=tuple(int(top[i] + (bottom[i] - top[i]) * t) for i in range(3)))
    if kind == 'sun':
        r = w // 4
        d.ellipse([w // 2 - r, h // 2 - r - h // 10, w // 2 + r, h // 2 + r - h // 10], fill=accent)
        for i in range(6):
            y = h // 2 + i * h // 22
            d.rectangle([0, y, w, y + max(2, h // 90)], fill=bottom)
    elif kind == 'rings':
        for i in range(7, 0, -1):
            r = i * w // 16
            c = tuple(int(accent[k] * (0.4 + 0.6 * i / 7)) for k in range(3))
            d.ellipse([w // 2 - r, h // 2 - r, w // 2 + r, h // 2 + r], outline=c, width=max(3, w // 60))
    elif kind == 'bars':
        for i in range(14):
            x = i * w // 14
            bh = int(h * (0.2 + 0.6 * rnd.random()))
            d.rectangle([x + 4, h - bh, x + w // 14 - 4, h], fill=accent)
    elif kind == 'grid':
        for i in range(0, w, w // 8):
            d.line([(i, 0), (w - i, h)], fill=accent, width=max(2, w // 120))
    return im.filter(ImageFilter.GaussianBlur(1.2))


def save_jpg(im, name, **kw):
    im.save(os.path.join(OUT, name), 'JPEG', **kw)


def main():
    os.makedirs(OUT, exist_ok=True)
    check = '--check' in sys.argv
    # vier Viertel in allen Arten (Größe durch 16 teilbar und krumm)
    save_jpg(quad(128, 96), 'quad_base420.jpg', quality=92, subsampling=2)
    save_jpg(quad(128, 96), 'quad_base444.jpg', quality=92, subsampling=0)
    save_jpg(quad(101, 77), 'quad_422_rst.jpg', quality=92, subsampling=1, restart_marker_blocks=5)
    save_jpg(quad(128, 96), 'quad_prog444.jpg', quality=92, subsampling=0, progressive=True)
    save_jpg(quad(101, 77), 'quad_prog420_rst.jpg', quality=92, subsampling=2, progressive=True, restart_marker_blocks=3)
    save_jpg(quad(128, 96, 'L'), 'quad_gray.jpg', quality=92)
    save_jpg(quad(97, 66, 'L'), 'quad_gray_prog.jpg', quality=92, progressive=True)
    quad(64, 48).convert('P', palette=Image.ADAPTIVE, colors=8).save(os.path.join(OUT, 'quad_pal.png'))
    quad(64, 48, 'L').save(os.path.join(OUT, 'quad_gray.png'))
    quad(64, 48, 'L').convert('LA').save(os.path.join(OUT, 'quad_ga.png'))
    # wie ein Foto, zum Vergleich mit Pillow
    photos = [('photo_base420.jpg', dict(quality=85, subsampling=2)), ('photo_prog420.jpg', dict(quality=85, subsampling=2, progressive=True)),
              ('photo_prog444_rst.jpg', dict(quality=90, subsampling=0, progressive=True, restart_marker_rows=2))]
    for i, (name, kw) in enumerate(photos):
        save_jpg(photo(160 + 13 * i, 120 + 7 * i, i + 1), name, **kw)
    # die Cover des Simulators: zwei groß (nur Gleichanteile), eins klein progressiv (ganz gerechnet), eins PNG
    save_jpg(art(600, 600, (38, 18, 66), (232, 96, 60), (255, 206, 92), 'sun', 1), 'cover_1.jpg', quality=86, subsampling=2)
    save_jpg(art(640, 640, (12, 14, 30), (190, 30, 60), (250, 80, 120), 'rings', 2), 'cover_2.jpg', quality=86, subsampling=2, progressive=True)
    save_jpg(art(400, 400, (8, 40, 60), (20, 140, 150), (240, 230, 200), 'bars', 3), 'cover_3.jpg', quality=88, subsampling=0, progressive=True)
    art(300, 300, (60, 20, 10), (200, 150, 70), (250, 245, 230), 'grid', 4).save(os.path.join(OUT, 'cover_4.png'))
    if check:
        for f in sorted(os.listdir(OUT)):
            if f.endswith('.jpg') or f.endswith('.png'):
                im = Image.open(os.path.join(OUT, f)).convert('RGB')
                with open(os.path.join(OUT, f + '.rgb'), 'wb') as fh:
                    fh.write(bytes([im.width >> 8, im.width & 255, im.height >> 8, im.height & 255]) + im.tobytes())
    print('Testbilder in ' + OUT)


if __name__ == '__main__':
    main()
