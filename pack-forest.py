# Packs one theme's PNG frames into a looping GIF.
# Frames are quantized to one shared palette first, so ffmpeg's GIF encoder stores only the
# pixels that changed. gifsicle then merges the identical empty-hold frames and the identical
# regrown frames. GIF delays are in centiseconds, so each travel frame is 3/100s (as close as
# a GIF gets to 30fps). The merged hold is set to 1.5s and the regrown forest to 1s.
import os
import shutil
import subprocess
import sys
import tempfile

from PIL import Image


def quantize(src, dest):
    names = sorted(name for name in os.listdir(src) if name.endswith('.png'))
    if not names:
        raise SystemExit(f'no frames in {src}')
    first = Image.open(os.path.join(src, names[0])).convert('RGB')
    mid = Image.open(os.path.join(src, names[len(names) // 2])).convert('RGB')
    sample = Image.new('RGB', (first.width, first.height * 2))
    sample.paste(first, (0, 0))
    sample.paste(mid, (0, first.height))
    palette = sample.quantize(colors=64, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE)
    os.makedirs(dest, exist_ok=True)
    for name in names:
        frame = Image.open(os.path.join(src, name)).convert('RGB')
        frame.quantize(palette=palette, dither=Image.Dither.NONE).save(os.path.join(dest, name))
    return len(names)


def graphic_control_delays(data):
    if data[:6] not in (b'GIF87a', b'GIF89a'):
        raise SystemExit('not a gif')
    i = 6
    packed = data[i + 4]
    i += 7
    if packed & 0x80:
        i += 3 * (1 << ((packed & 7) + 1))
    spots = []
    while i < len(data):
        kind = data[i]
        if kind == 0x3B:
            break
        if kind == 0x21:
            ext = data[i + 1]
            i += 2
            if ext == 0xF9:
                size = data[i]
                spots.append(i + 2)
                i += 1 + size + 1
            else:
                while True:
                    size = data[i]
                    i += 1 + size
                    if size == 0:
                        break
        elif kind == 0x2C:
            i += 1
            local = data[i + 8]
            i += 9
            if local & 0x80:
                i += 3 * (1 << ((local & 7) + 1))
            i += 1
            while True:
                size = data[i]
                i += 1 + size
                if size == 0:
                    break
        else:
            raise SystemExit(f'bad gif byte {kind:#x} at {i}')
    return spots


def set_tail_delays(path):
    data = bytearray(open(path, 'rb').read())
    spots = graphic_control_delays(data)
    hold, regrow = spots[-2], spots[-1]
    # The optimizer merges the identical tail frames, so these two delays are the long ones.
    current = data[hold] | (data[hold + 1] << 8), data[regrow] | (data[regrow + 1] << 8)
    if current[0] < 20 or current[1] < 20:
        raise SystemExit(f'expected the hold and regrow at the end of {path}, got delays {current}')
    for spot, delay in ((hold, 150), (regrow, 100)):
        data[spot] = delay & 255
        data[spot + 1] = (delay >> 8) & 255
    open(path, 'wb').write(data)


def main():
    if len(sys.argv) != 3:
        raise SystemExit('usage: pack-forest.py FRAME_DIR OUT.gif')
    src, out = sys.argv[1], sys.argv[2]
    tmp = tempfile.mkdtemp(prefix='forest-gif-')
    raw = os.path.join(tmp, 'raw.gif')
    try:
        frames = quantize(src, os.path.join(tmp, 'png'))
        subprocess.check_call(
            [
                'ffmpeg',
                '-y',
                '-framerate',
                '30',
                '-i',
                os.path.join(tmp, 'png', '%04d.png'),
                '-filter_complex',
                '[0:v]split[a][b];[a]palettegen=max_colors=64:stats_mode=single[p];[b][p]paletteuse=dither=none',
                '-loop',
                '0',
                raw,
            ],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        subprocess.check_call(['gifsicle', '--delay=3', '-O3', '-o', out, raw])
        set_tail_delays(out)
        print(f'{out} {os.path.getsize(out)} bytes from {frames} frames')
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


if __name__ == '__main__':
    main()
