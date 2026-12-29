"""Transfer label centres and lay out callouts around fixed soundstage marks."""

import itertools
import json
import math
import subprocess
import unicodedata
from dataclasses import dataclass

from PIL import ImageFont


@dataclass(frozen=True)
class Mark:
    key: str
    text: str
    group: str
    x: float
    y: float


@dataclass(frozen=True)
class Panel:
    mix: str
    file: str
    panel: int
    frame: tuple
    producer_label_xy: tuple
    overheads_span: tuple
    marks: tuple

    @property
    def slug(self):
        return unicodedata.normalize("NFKD", self.mix).encode("ascii", "ignore").decode().lower()

    def relative_xy(self, x, y):
        left, back, right, front = self.frame
        return (x - left) / (right - left), (y - back) / (front - back)


def load_panels(path):
    for entry in json.loads(path.read_text(encoding="utf-8")):
        entry["marks"] = tuple(Mark(*mark) for mark in entry["marks"])
        yield Panel(**entry)


@dataclass(frozen=True)
class Box:
    x: float
    y: float
    half_width: float
    half_height: float

    def overlaps(self, other):
        return (abs(self.x - other.x) <= self.half_width + other.half_width
                and abs(self.y - other.y) <= self.half_height + other.half_height)

    def crosses(self, segment):
        left, right = self.x - self.half_width, self.x + self.half_width
        top, bottom = self.y - self.half_height, self.y + self.half_height
        a, b = segment
        if max(a[0], b[0]) < left or min(a[0], b[0]) > right:
            return False
        if max(a[1], b[1]) < top or min(a[1], b[1]) > bottom:
            return False
        a_inside = left <= a[0] <= right and top <= a[1] <= bottom
        b_inside = left <= b[0] <= right and top <= b[1] <= bottom
        corners = [(left, top), (right, top), (right, bottom), (left, bottom)]
        sides = zip(corners, corners[1:] + corners[:1])
        return a_inside or b_inside or any(segments_cross(segment, side) for side in sides)


def segments_cross(first, second):
    def orientation(a, b, c):
        cross = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
        return 0 if abs(cross) < 1e-8 else math.copysign(1, cross)

    a, b = first
    c, d = second
    for axis in (0, 1):
        if max(a[axis], b[axis]) < min(c[axis], d[axis]) or max(c[axis], d[axis]) < min(a[axis], b[axis]):
            return False
    return orientation(a, b, c) * orientation(a, b, d) <= 0 and orientation(c, d, a) * orientation(c, d, b) <= 0


@dataclass(frozen=True)
class Callout:
    box: Box
    leader: tuple
    gap: float

    def conflicts(self, other):
        return (self.box.overlaps(other.box) or self.box.crosses(other.leader)
                or other.box.crosses(self.leader) or segments_cross(self.leader, other.leader))


@dataclass(frozen=True)
class Stage:
    left: int
    top: int
    width: int
    height: int
    inset: int

    def map(self, u, v):
        return (round(self.left + u * self.width, 3), round(self.top + v * self.height, 3))

    def contains(self, box):
        top = box.y - box.half_height
        bottom = box.y + box.half_height
        inset = self.inset * (1 - (top - self.top) / self.height)
        return (top >= self.top + 3 and bottom <= self.top + self.height - 3
                and self.left + inset + 4 <= box.x - box.half_width
                and box.x + box.half_width <= self.left + self.width - inset - 4)


def label_lines(mark, narrow):
    label = mark.text.replace("Harmonizing", "Harmonising")
    if narrow:
        return {
            "Harmonising vocals": ("Harmonising", "vocals"),
            "Cymbals (overheads)": ("Cymbals", "(overheads)"),
        }.get(label, (label,))
    return (label,)


def candidates(point, box_width, box_height, stage, dots, spans, radius):
    x, y = point
    # Prefer near-horizontal labels, with short leaders and a little breathing room.
    angles = (0, 180, 90, 270, 30, 150, 330, 210, 60, 120, 300, 240)
    for gap, degrees in itertools.product((radius + 6, radius + 14, radius + 24, radius + 36,
                                            radius + 54, radius + 76, radius + 100), angles):
        angle = math.radians(degrees)
        dx, dy = math.cos(angle), math.sin(angle)
        inset = min(box_width / max(abs(dx), 1e-9), box_height / max(abs(dy), 1e-9))
        box = Box(x + dx * (gap + inset), y + dy * (gap + inset), box_width, box_height)
        if not stage.contains(box) or any(box.overlaps(dot) for dot in dots):
            continue
        leader = ((x + dx * radius, y + dy * radius), (x + dx * (gap + 1), y + dy * (gap + 1)))
        if any(dot.crosses(leader) for dot in dots if (dot.x, dot.y) != point):
            continue
        if any(box.crosses(span) or segments_cross(leader, span) for span in spans):
            continue
        yield Callout(box, leader, gap)


def choose_callouts(options):
    """Resolve the most constrained label first and backtrack on conflicts."""
    if not options:
        return {}
    key = min(options, key=lambda k: len(options[k]))
    rest = {k: values for k, values in options.items() if k != key}
    for option in options[key]:
        remaining = {k: [candidate for candidate in values if not option.conflicts(candidate)]
                     for k, values in rest.items()}
        if all(remaining.values()):
            solution = choose_callouts(remaining)
            if solution is not None:
                return {key: option, **solution}
    return None


GLYPHS = {
    "drums": ("circle", "blue"),
    "bass": ("square", "ink_soft"),
    "guitars": ("diamond", "orange"),
    "voices": ("triangle", "teal"),
    "synths": ("hexagon", "grey_lt"),
}


def glyph(canvas, x, y, radius, group):
    shape, fill_key = GLYPHS[group]
    fill, stroke = canvas.palette[fill_key], canvas.palette["ink"]
    outline = 0.9
    if shape == "circle":
        canvas.circle(x, y, radius, fill=fill, stroke=stroke, sw=outline)
    elif shape == "square":
        canvas.rect(x - radius, y - radius, 2 * radius, 2 * radius,
                    fill=fill, stroke=stroke, sw=outline, rx=0)
    else:
        offsets = {
            "diamond": [(0, -1), (1, 0), (0, 1), (-1, 0)],
            "triangle": [(0, -1), (1, 0.85), (-1, 0.85)],
            "hexagon": [(-0.53, -0.87), (0.53, -0.87), (1, 0), (0.53, 0.87), (-0.53, 0.87), (-1, 0)],
        }
        canvas.polygon([(round(x + radius * u, 3), round(y + radius * v, 3)) for u, v in offsets[shape]],
                       fill=fill, stroke=stroke, sw=outline)


def legend(canvas, narrow, radius):
    p = canvas.palette
    canvas.line(18 if narrow else 26, 533 if narrow else 488, canvas.width - (18 if narrow else 26),
                533 if narrow else 488, stroke=p["grey_lt"], sw=1, marker=False)
    positions = ([(36, 552), (137, 552), (237, 552), (36, 575), (137, 575)] if narrow
                 else [(92, 514), (235, 514), (378, 514), (521, 514), (664, 514)])
    for group, (x, y) in zip(GLYPHS, positions, strict=True):
        glyph(canvas, x, y, radius, group)
        canvas.text(x + radius + 7, y + (5 if narrow else 6), group.capitalize(),
                    size=14 if narrow else 18, anchor="start")


def coordinate_rows(panel, stage, narrow, points, labels):
    def row(key, source, source_xy, target_xy=None, label_xy=None):
        u, v = panel.relative_xy(*source_xy)
        return {
            "source_file": panel.file, "source_panel": panel.panel, "mix": panel.mix,
            "layout": "narrow" if narrow else "wide", "id": key, "original_label": source,
            "original_x_px": source_xy[0], "original_y_px": source_xy[1],
            "relative_x": round(u, 6), "relative_depth": round(v, 6),
            "transferred_x_svg": target_xy[0] if target_xy else "",
            "transferred_y_svg": target_xy[1] if target_xy else "",
            "display_label_x_svg": round(label_xy.x, 3) if label_xy else "",
            "display_label_y_svg": round(label_xy.y, 3) if label_xy else "",
        }

    yield row("producer", panel.mix, panel.producer_label_xy)
    for mark in panel.marks:
        yield row(mark.key, mark.text, (mark.x, mark.y), points[mark.key], labels[mark.key].box)
    left, right, y = panel.overheads_span
    for side, x in (("left", left), ("right", right)):
        yield row(f"overheads-span-{side}", "Cymbal span endpoint", (x, y), stage.map(*panel.relative_xy(x, y)))


def soundstage(canvas, panel, narrow):
    p = canvas.palette
    stage = Stage(15, 35, 320, 455, 31) if narrow else Stage(30, 45, 740, 395, 71)
    l, t, w, h, inset = stage.left, stage.top, stage.width, stage.height, stage.inset
    canvas.polygon([(l + inset, t), (l + w - inset, t), (l + w, t + h), (l, t + h)],
                   fill=p["white"], stroke=p["grey"], sw=1.4)
    axis_font = 15 if narrow else 19
    canvas.text(canvas.width / 2, t - 10, "back", size=axis_font, weight="bold")
    for x, text in ((l + 7, "left"), (l + w / 2, "front"), (l + w - 7, "right")):
        canvas.text(x, t + h + (23 if narrow else 26), text, size=axis_font, weight="bold")

    points = {mark.key: stage.map(*panel.relative_xy(mark.x, mark.y)) for mark in panel.marks}
    span_l, span_r, span_y = panel.overheads_span
    left = stage.map(*panel.relative_xy(span_l, span_y))
    right = stage.map(*panel.relative_xy(span_r, span_y))
    midpoint = points["overheads"][0]
    clear = 10 if narrow else 12
    spans = [(left, (midpoint - clear, left[1])), ((midpoint + clear, right[1]), right)]

    radius = 3.4 if narrow else 5.2
    size = 14 if narrow else 19
    line_height = 16 if narrow else 22
    font_path = subprocess.check_output(["fc-match", "-f", "%{file}", "Arial"], text=True)
    font = ImageFont.truetype(font_path, size * 2)
    outlines = [Box(x, y, radius + 0.45, radius + 0.45) for x, y in points.values()]
    if any(first.overlaps(second) for first, second in itertools.combinations(outlines, 2)):
        raise ValueError(f"{panel.mix}: soundstage symbols share space")
    dots = [Box(x, y, radius + 2, radius + 2) for x, y in points.values()]

    options = {}
    lines = {}
    for mark in panel.marks:
        lines[mark.key] = label_lines(mark, narrow)
        width = max(font.getlength(line) / 2 for line in lines[mark.key])
        half_width = width / 2 + 3
        half_height = (size + 1 + (len(lines[mark.key]) - 1) * line_height) / 2 + 3
        options[mark.key] = list(candidates(points[mark.key], half_width, half_height, stage, dots, spans, radius))

    callouts = choose_callouts(options)
    if callouts is None:
        raise ValueError(f"{panel.mix}: no soundstage label layout fits")

    for a, b in spans:
        canvas.line(*a, *b, stroke=p["grey"], sw=1, dash="4 3", marker=False)
    for x, y in (left, right):
        canvas.line(x, y - 3, x, y + 3, stroke=p["grey"], sw=1, marker=False)

    for mark in panel.marks:
        callout = callouts[mark.key]
        shifted_vertically = abs(callout.box.y - points[mark.key][1]) > 1
        if callout.gap > radius + 6 or shifted_vertically or mark.key == "overheads":
            a, b = callout.leader
            canvas.line(*a, *b, stroke=p["grey"], sw=1, marker=False)
        glyph(canvas, *points[mark.key], radius, mark.group)
        box = callout.box
        text_lines = lines[mark.key]
        base = box.y + size * 0.32 - line_height * (len(text_lines) - 1) / 2
        for i, line in enumerate(text_lines):
            canvas.text(round(box.x, 3), round(base + i * line_height, 3), line, size=size)

    legend(canvas, narrow, radius)
    return list(coordinate_rows(panel, stage, narrow, points, callouts))
