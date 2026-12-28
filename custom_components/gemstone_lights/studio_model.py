"""Portable Studio documents and conversion to Hub2 playback."""

from datetime import date
from uuid import uuid4

import voluptuous as vol
from homeassistant.exceptions import HomeAssistantError

from .const import ANIMATIONS
from .geometry import MAX_PIXELS
from .state import scale_color

KEY = vol.All(str, vol.Match(r"^[0-9a-f]{32}\Z"))
NAME = vol.All(str, str.strip, vol.Length(min=1, max=80))
EFFECTS = [effect for effect in ANIMATIONS if effect != "motionless"]


def integer(low, high):
    """JSON booleans are not numbers in Studio documents."""

    def check(value):
        if type(value) is not int or not low <= value <= high:
            raise vol.Invalid(f"Expected a whole number between {low} and {high}")
        return value

    return check


LEVEL = integer(0, 255)
BULB = integer(1, MAX_PIXELS)
COUNTS = vol.All([integer(0, MAX_PIXELS)], vol.Length(min=1, max=64))
PALETTE = vol.All([integer(0, 0xFFFFFFFF)], vol.Length(min=1, max=20))


def coordinate(value):
    """Allow fractional bulb spacings for angled runs."""
    if type(value) not in (int, float) or not -MAX_PIXELS <= value <= MAX_PIXELS:
        raise vol.Invalid("Invalid run coordinate")
    return value


RUN = vol.Schema(
    {
        "name": NAME,
        "start": BULB,
        "end": BULB,
        "skip": [BULB],
        "x": coordinate,
        "y": coordinate,
        "direction": integer(0, 7),
        "height": vol.All(coordinate, vol.Range(min=0)),
        "finish": vol.All(coordinate, vol.Range(min=0)),
        "peak": vol.All(coordinate, vol.Range(min=0)),
        vol.Optional("stride"): vol.All(coordinate, vol.Range(min=0, max=1)),
    },
    required=True,
)
SHOW_ZONE = vol.Schema(
    {
        "name": NAME,
        "bulbs": vol.All([BULB], vol.Length(min=1, max=MAX_PIXELS)),
        vol.Optional("zone"): NAME,
    },
    required=True,
)
MAP = vol.Schema(
    {
        "counts": COUNTS,
        "runs": vol.All([RUN], vol.Length(max=512)),
        vol.Optional("show_zones"): vol.All([SHOW_ZONE], vol.Length(max=512)),
    },
    required=True,
)


def check_bulb_levels(group):
    """Overrides follow physical labels, never positions in a repeating palette."""
    if "bulb_levels" not in group:
        return group
    if "animation" in group or "zone" in group:
        raise vol.Invalid("Individual brightness is only available for static bulbs")
    selected = {str(n) for n in group["bulbs"]}
    if not selected.issuperset(group["bulb_levels"]):
        raise vol.Invalid("Choose brightness only for bulbs in this group")
    return group


GROUP = vol.Schema(
    {
        "name": NAME,
        "controller": KEY,
        "counts": COUNTS,
        "bulbs": vol.All([BULB], vol.Length(max=MAX_PIXELS)),
        "colors": PALETTE,
        "level": LEVEL,
        vol.Optional("bulb_levels"): {str: LEVEL},
        vol.Optional("mirror_colors"): bool,
        vol.Optional("zone"): NAME,
        vol.Optional("animation"): vol.In(EFFECTS),
        vol.Optional("background"): integer(0, 0xFFFFFFFF),
        vol.Optional("reverse", default=False): bool,
        vol.Optional("speed", default=128): LEVEL,
    },
    required=True,
)
SHOW = vol.Schema(
    {
        "name": NAME,
        "brightness": LEVEL,
        "allow_brightness": bool,
        "allow_speed": bool,
        "groups": vol.All([vol.All(GROUP, check_bulb_levels)], vol.Length(max=128)),
    },
    required=True,
)


def check_dates(item):
    if item["order"] == "random" and len(set(item["shows"])) != len(item["shows"]):
        raise vol.Invalid("Use each show only once in a random rotation")
    if not item.get("start") and not item.get("end"):
        return item
    try:
        start = date.fromisoformat(item["start"])
        end = date.fromisoformat(item["end"])
    except (ValueError, KeyError) as err:
        raise vol.Invalid("Choose a start and end date") from err
    if end < start or (item.get("annual") and (end - start).days >= 365):
        raise vol.Invalid("Invalid schedule date range")
    return item


def eligible(item, today):
    """HA starts a rotation explicitly, within its optional inclusive date range."""
    if not item.get("enabled", True):
        return False
    if not item.get("start"):
        return True
    start = date.fromisoformat(item["start"])
    end = date.fromisoformat(item["end"])
    if not item.get("annual"):
        return start <= today <= end
    a, b, now = ((d.month, d.day) for d in (start, end, today))
    return a <= now <= b if a <= b else now >= a or now <= b


def schedule_selection(schedules, today):
    """Prefer dated seasons. Equal matches require an explicit choice."""
    matches = [key for key, item in schedules.items() if eligible(item, today)]
    candidates = [key for key in matches if schedules[key].get("start")] or matches
    return {
        "eligible": matches,
        "candidates": candidates,
        "current": candidates[0] if len(candidates) == 1 else None,
    }


SCHEDULE = vol.All(
    vol.Schema(
        {
            "name": NAME,
            "minutes": integer(1, 1440),
            vol.Optional("order", default="random"): vol.In(("random", "ordered")),
            "shows": vol.All([KEY], vol.Length(min=1, max=128)),
            vol.Optional("start"): str,
            vol.Optional("end"): str,
            vol.Optional("annual"): bool,
            vol.Optional("enabled"): bool,
        },
        required=True,
    ),
    check_dates,
)
IDENTIFY = vol.Schema(
    {"controller": KEY, "counts": COUNTS, "start": BULB, "end": BULB}, required=True
)


def check_counts(counts, device):
    if not device or not counts or counts != device["counts"]:
        raise HomeAssistantError(
            "Controller missing or outputs changed. Review the bulb layout."
        )


def check_map(layout, device, previous=None):
    """Validate physical wire ranges, including skipped positions, by output."""
    check_counts(layout["counts"], device)
    occupied = set()
    for run in layout["runs"]:
        low, high = sorted((run["start"], run["end"]))
        end = 0
        for count in layout["counts"]:
            if end < low <= high <= end + count:
                break
            end += count
        else:
            raise HomeAssistantError("Each run must fit on one output.")
        span = range(low, high + 1)
        if occupied.intersection(span):
            raise HomeAssistantError("Two runs use the same bulbs.")
        occupied.update(span)
        if len(set(run["skip"])) != len(run["skip"]) or any(
            n not in span or n in (low, high) for n in run["skip"]
        ):
            raise HomeAssistantError("Only interior bulbs of this run can be skipped.")

    # A map can be partial. Zone members are physical addresses, independent
    # of later changes to run names, ordering, placement or skipped positions.
    names = set()
    size = sum(layout["counts"])
    existing = {
        (item["zone"], frozenset(item["bulbs"]))
        for item in (previous or {}).get("show_zones", [])
        if "zone" in item
    }
    for item in layout.get("show_zones", []):
        name = item["name"].casefold()
        if name in names:
            raise HomeAssistantError("Use a different name for each Show Zone.")
        names.add(name)
        members = frozenset(item["bulbs"])
        if len(members) != len(item["bulbs"]) or max(members) > size:
            raise HomeAssistantError("Choose distinct bulbs on this controller.")
        if "zone" in item:
            native = device["native"].get(item["zone"])
            # Keep a broken link visible for review. Never accept a new wrong link.
            if (item["zone"], members) not in existing and (
                not native or members != set(native["bulbs"])
            ):
                raise HomeAssistantError(
                    "The Gemstone zone changed. Check again before linking."
                )


def identification(value, devices):
    """Use an explicit pair of static pixels, even with no app zones."""
    item = IDENTIFY(value)
    start, end = item["start"], item["end"]
    return compile_show(
        {
            "name": "Identify",
            "brightness": 100,
            "allow_brightness": False,
            "allow_speed": False,
            "groups": [
                {
                    "controller": item["controller"],
                    "counts": item["counts"],
                    "level": 255,
                    "bulbs": [start] if start == end else [start, end],
                    "name": "Endpoints",
                    "colors": [0xFFFF00, 0x88FF],
                }
            ],
        },
        devices,
    )


def compile_show(value, devices, brightness_pct=None, speed=None):
    """Resolve all targets against current output counts and exact native pixels."""
    show = SHOW(value)
    if not show["groups"]:
        raise HomeAssistantError("Add at least one group to the show.")
    brightness = show["brightness"]
    if show["allow_brightness"] and brightness_pct is not None:
        brightness = round(brightness_pct * 255 / 100)
    designs = {}
    used = set()
    for group in show["groups"]:
        if not group["bulbs"]:
            raise HomeAssistantError(
                "Assign bulbs to each group before sharing or playing."
            )
        key = group["controller"]
        device = devices.get(key)
        check_counts(group["counts"], device)
        design = designs.setdefault(
            key,
            {
                "id": str(uuid4()),
                "name": show["name"],
                "preview": False,
                "brightness": brightness,
                "staticColors": [],
                "zonePatterns": [],
            },
        )
        pixels = []
        size = sum(device["counts"])
        for bulb in group["bulbs"]:
            if bulb > size or (key, bulb) in used:
                raise HomeAssistantError(
                    "Bulbs must exist and belong to only one group."
                )
            used.add((key, bulb))
            pixels.append(bulb - 1)
        if "animation" in group or "zone" in group:
            zone = device["native"].get(group.get("zone"))
            if not zone or group["bulbs"] != zone["bulbs"] or "animation" not in group:
                raise HomeAssistantError(
                    "Select an unchanged native zone for each animated group."
                )
            if device["firmware"] != "1.1.5":
                raise HomeAssistantError(
                    "LAN zone animations require verified Hub2 firmware 1.1.5."
                )
            if len(design["zonePatterns"]) >= 4:
                raise HomeAssistantError(
                    "Use at most four animated zones on each controller."
                )
            design["zonePatterns"].append(
                {
                    "zoneId": group["zone"],
                    "pattern": {
                        "id": str(uuid4()),
                        "name": group["name"],
                        "animation": group["animation"],
                        "direction": int(group["reverse"]),
                        "colors": group["colors"],
                        "speed": speed
                        if show["allow_speed"] and speed is not None
                        else group["speed"],
                        "brightness": group["level"],
                        "backgroundColor": group.get("background", 0),
                    },
                }
            )
        else:
            colors = group["colors"]
            levels = group.get("bulb_levels", {})
            by_color = {}
            for i, pixel in enumerate(pixels):
                index = min(i, len(pixels) - 1 - i) if group.get("mirror_colors") else i
                level = levels.get(str(pixel + 1), group["level"])
                color = scale_color(colors[index % len(colors)], level)
                by_color.setdefault(color, []).append(pixel)
            design["staticColors"].extend(
                {"color": color, "lights": lights} for color, lights in by_color.items()
            )
    return {
        key: {"onState": True, "architectural": design}
        for key, design in designs.items()
    }
