"""Decode and compare the 8-bit RGB/RGBA PNGs emitted by Chromium."""

import struct
import zlib


def decode(data):
    if data[:8] != b"\x89PNG\r\n\x1a\n":
        raise ValueError("expected a PNG screenshot")
    width, height, depth, colour, compression, filters, interlace = struct.unpack_from(">IIBBBBB", data, 16)
    if depth != 8 or colour not in (2, 6) or compression or filters or interlace:
        raise ValueError("expected a non-interlaced 8-bit RGB/RGBA screenshot")
    channels = 3 if colour == 2 else 4
    stride = width * channels
    if not width or not height or (stride + 1) * height > 256 * 1024 * 1024:
        raise ValueError("unsupported screenshot dimensions")
    chunks = []
    pos = 8
    while pos + 12 <= len(data):
        size, kind = struct.unpack_from(">I4s", data, pos)
        pos += 8
        if pos + size + 4 > len(data):
            raise ValueError("truncated PNG chunk")
        if kind == b"IDAT":
            chunks.append(data[pos:pos + size])
        if kind == b"IEND":
            break
        pos += size + 4
    else:
        raise ValueError("missing PNG end chunk")
    inflater = zlib.decompressobj()
    size = (stride + 1) * height
    raw = inflater.decompress(b"".join(chunks), size + 1)
    if len(raw) != size or not inflater.eof:
        raise ValueError("PNG scanline length mismatch")
    rows = []
    previous = bytes(stride)
    for offset in range(0, size, stride + 1):
        mode = raw[offset]
        row = bytearray(raw[offset + 1:offset + 1 + stride])
        if mode > 4:
            raise ValueError("unsupported PNG filter")
        if mode:
            for i, value in enumerate(row):
                left = row[i - channels] if i >= channels else 0
                above = previous[i]
                corner = previous[i - channels] if i >= channels else 0
                if mode == 1:
                    adjustment = left
                elif mode == 2:
                    adjustment = above
                elif mode == 3:
                    adjustment = (left + above) // 2
                else:
                    pa, pb, pc = abs(above - corner), abs(left - corner), abs(left + above - 2 * corner)
                    adjustment = left if pa <= pb and pa <= pc else above if pb <= pc else corner
                row[i] = (value + adjustment) & 255
        previous = row
        rows.append(bytes(row) if channels == 3 else _rgb(row))
    return width, height, rows


def _rgb(row):
    rgb = bytearray(len(row) // 4 * 3)
    for channel in range(3):
        rgb[channel::3] = row[channel::4]
    return bytes(rgb)


def edge_difference(image, gutter, scrollbars=(0, 0)):
    width, _, rows = image
    left, right = scrollbars
    if gutter < 1 or width - left - right <= gutter + 5:
        raise ValueError("cannot sample page edge with this scrollbar width")
    columns = ((left + 1, left + gutter + 4), (width - right - 2, width - right - gutter - 5))
    result = 0
    for row in rows:
        for outer, inner in columns:
            result = max(result, *(abs(row[outer * 3 + c] - row[inner * 3 + c]) for c in range(3)))
    return result


def changed_area(before, after, tolerance=7):
    aw, ah, a = before
    bw, bh, b = after
    shared = min(aw, bw)
    overlap = sum(
        any(abs(left[i + c] - right[i + c]) > tolerance for c in range(3))
        for left, right in zip(a, b, strict=False)
        if left != right
        for i in range(0, shared * 3, 3)
    )
    return aw * ah + bw * bh - 2 * shared * min(ah, bh) + overlap
