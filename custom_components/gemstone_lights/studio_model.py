"""Portable Studio documents and conversion to Hub2 playback."""

import hashlib
import math
import re
import unicodedata
from datetime import date, timedelta
from uuid import uuid4

import voluptuous as vol
from homeassistant.exceptions import HomeAssistantError

from .const import ANIMATIONS
from .geometry import MAX_PIXELS
from .state import scale_color
from .studio_timings import controller, mark

KEY = vol.All(str, vol.Match(r"^[0-9a-f]{32}\Z"))
NAME = vol.All(str, str.strip, vol.Length(min=1, max=80))
# Motionless is a native zone palette. Studio Static has no animation key
# and compiles to individual static pixels instead.
EFFECTS = list(ANIMATIONS)
# Conservative Hub2 limit based on pattern readback. Keep Studio names intact.
CONTROLLER_NAME_BYTES = 31


def controller_name(name):
    """Use compact ASCII labels on the wire, including for nested patterns."""
    if len(name) <= CONTROLLER_NAME_BYTES and re.fullmatch(r"[a-zA-Z0-9 _.-]+", name):
        return name
    normalized = unicodedata.normalize("NFKD", name).encode("ascii", "ignore").decode()
    label = re.sub(r"[^a-zA-Z0-9]+", " ", normalized).strip() or "Studio"
    # Distinguish long titles with the same prefix, including non-Latin names.
    suffix = hashlib.sha256(name.encode()).hexdigest()[:8]
    prefix = label[: CONTROLLER_NAME_BYTES - len(suffix) - 1].rstrip()
    return f"{prefix}-{suffix}"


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
COLOR = integer(0, 0xFFFFFFFF)
PALETTE = vol.All([COLOR], vol.Length(min=1, max=20))
FAVOURITE = vol.Schema({"color": COLOR}, required=True)


def coordinate(value):
    """Allow fractional bulb spacings for angled runs."""
    if type(value) not in (int, float) or not -MAX_PIXELS <= value <= MAX_PIXELS:
        raise vol.Invalid("Invalid run coordinate")
    return value


CATEGORIES = vol.Schema(
    {
        "items": vol.All([{"id": KEY, "name": NAME}], vol.Length(max=128)),
        vol.Optional("replace"): KEY,
    },
    required=True,
)
BUILDINGS = vol.Schema(
    {
        "items": vol.All(
            [
                {
                    "id": KEY,
                    "name": NAME,
                    "controllers": vol.All([KEY], vol.Length(min=1, max=128)),
                    vol.Optional("relative"): KEY,
                    "side": vol.In(("Front", "Right", "Rear", "Left")),
                    "align": vol.In(("start", "centre", "end")),
                    "unit": vol.In(("ft", "m")),
                    "gap": vol.All(coordinate, vol.Range(min=0)),
                    "offset": coordinate,
                    "ground": coordinate,
                    "rotation": vol.All(coordinate, vol.Range(min=-360, max=360)),
                    "spacing": vol.All(coordinate, vol.Range(min=0.01, max=1000)),
                }
            ],
            vol.Length(max=128),
        ),
    },
    required=True,
)


RUN = vol.Schema(
    {
        "name": NAME,
        "start": BULB,
        "end": BULB,
        "skip": [BULB],
        vol.Optional("side"): vol.In(("Front", "Right", "Rear", "Left")),
        vol.Optional("hidden"): bool,
        vol.Optional("automatic"): bool,
        vol.Optional("join"): vol.Schema({"end": BULB, "height": bool}, required=True),
        "x": coordinate,
        "y": coordinate,
        # Heading uses clockwise eighth turns from the rear axis. RC4 maps
        # use integers. Fractional values permit measured non-square corners.
        "direction": vol.All(coordinate, vol.Range(min=0, max=8, max_included=False)),
        "height": vol.All(coordinate, vol.Range(min=0)),
        "finish": vol.All(coordinate, vol.Range(min=0)),
        "peak": vol.All(coordinate, vol.Range(min=0)),
        vol.Optional("stride"): vol.All(coordinate, vol.Range(min=0, max=1)),
    },
    required=True,
)
SHOW_ZONE = vol.Schema(
    {
        vol.Optional("favourite"): bool,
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
        vol.Optional("measure"): vol.Schema(
            {
                "unit": vol.In(("ft", "m")),
                "spacing": vol.All(coordinate, vol.Range(min=0.01, max=1000)),
            },
            required=True,
        ),
        vol.Optional("show_zones"): vol.All([SHOW_ZONE], vol.Length(max=512)),
    },
    required=True,
)


def selections(group):
    """Read a multi-selection group or a single RC5 group without migrating it."""
    return group.get("targets", [group])


def show_selections(show):
    """Yield the controller-local addresses for visibility and ownership checks."""
    for group in show["groups"]:
        yield from selections(group)


def playback_groups(show):
    """Repeat a shared appearance independently in each selection's order."""
    for group in show["groups"]:
        if "targets" not in group:
            yield group
            continue
        style = {key: value for key, value in group.items() if key != "targets"}
        for target in group["targets"]:
            yield {**style, **target}


def check_groups(groups):
    """Limit total hardware targets and keep per-bulb levels controller-local."""
    if sum(len(selections(group)) for group in groups) > 128:
        raise vol.Invalid("Use at most 128 selections per show")
    for group in groups:
        if "sources" in group:
            available = {
                (part["controller"], n)
                for part in selections(group)
                for n in part["bulbs"]
            }
            for source in group["sources"]:
                for bulb in source["bulbs"]:
                    pair = (source["controller"], bulb)
                    if pair not in available:
                        raise vol.Invalid("Overlapping or unassigned selection source")
                    available.remove(pair)
        if "color_levels" in group and len(group["color_levels"]) != len(
            group["colors"]
        ):
            raise vol.Invalid("Choose one brightness per colour")
        if "rocket_level" in group and (
            group.get("animation") != "fireworks" or "effect_settings" not in group
        ):
            raise vol.Invalid("Enable custom fireworks for rocket brightness")
        if "effect_settings" in group:
            fields = EFFECT_SETTINGS.get(group.get("animation"))
            if not fields:
                raise vol.Invalid("Choose an effect that supports native settings")
            schema = {key: validator for key, _, validator in fields}
            vol.Schema(schema, required=True)(group["effect_settings"])
        for target in selections(group):
            if "bulb_levels" not in target:
                continue
            if "animation" in group or "zone" in target:
                raise vol.Invalid(
                    "Individual brightness is only available for static bulbs"
                )
            selected = {str(n) for n in target["bulbs"]}
            if not selected.issuperset(target["bulb_levels"]):
                raise vol.Invalid("Choose brightness only for bulbs in this selection")
    return groups


# Only generate known, versioned pattern fields. Never forward arbitrary options.
_ON_OFF_LENGTHS = (
    ("on_length", "On Length", integer(1, 255)),
    ("off_length", "Off Length", integer(0, 255)),
)
EFFECT_SETTINGS = {
    "accent": _ON_OFF_LENGTHS,
    "fireworks": (
        ("count", "Firework Count", integer(1, 255)),
        ("rocket_color", "Rocket Color", COLOR),
        ("travel", "Rocket Travel %", integer(0, 100)),
    ),
    "glitter": (
        ("reverse_fade", "Reverse Fade", integer(0, 1)),
        ("active_pct", "Active Light %", integer(0, 100)),
    ),
    "isofade": _ON_OFF_LENGTHS,
    "pyramid_chase": (
        ("pyramid_length", "Pyramid Length", integer(1, 255)),
        ("color_length", "Color Length", integer(1, 255)),
    ),
    "smooth": (
        ("color_length", "Color Length", integer(1, 255)),
        ("spacing", "Spacing", integer(0, 255)),
    ),
    "tremor": (("intensity", "Intensity Percentage", integer(0, 100)),),
}


def native_parameters(group):
    """Build the optional v0 payload in the controller's parameter order."""
    settings = group.get("effect_settings")
    if settings is None:
        return {}
    if "rocket_level" in group:
        settings = {
            **settings,
            "rocket_color": scale_color(
                settings["rocket_color"], group["rocket_level"]
            ),
        }
    fields = EFFECT_SETTINGS[group["animation"]]
    parameters = {
        str(index): {"name": label, "value": settings[key]}
        for index, (key, label, _) in enumerate(fields)
    }
    return {"extraParameters": {**parameters, "version": 0}}


SELECTION = {
    "controller": KEY,
    "counts": COUNTS,
    "bulbs": vol.All([BULB], vol.Length(max=MAX_PIXELS)),
    vol.Optional("bulb_levels"): {str: LEVEL},
    vol.Optional("zone"): NAME,
}
# Selection origins describe membership only. A single origin may span several
# independent playback targets (and vice versa). Unlabelled bulbs are individual.
ORIGIN = vol.Schema(
    {
        "controller": KEY,
        "kind": vol.In(("zone", "section")),
        "name": NAME,
        "bulbs": vol.All([BULB], vol.Length(min=1, max=MAX_PIXELS)),
    },
    required=True,
)
APPEARANCE = {
    vol.Optional("sources"): vol.All([ORIGIN], vol.Length(max=1024)),
    "name": NAME,
    "colors": PALETTE,
    vol.Optional("color_levels"): vol.All([LEVEL], vol.Length(min=1, max=20)),
    vol.Optional("background_level"): LEVEL,
    vol.Optional("rocket_level"): LEVEL,
    "level": LEVEL,
    vol.Optional("mirror_colors"): bool,
    vol.Optional("animation"): vol.In(EFFECTS),
    vol.Optional("effect_settings"): dict,
    vol.Optional("background"): integer(0, 0xFFFFFFFF),
    vol.Optional("reverse", default=False): bool,
    vol.Optional("speed", default=128): LEVEL,
}
GROUP = vol.Any(
    vol.Schema({**APPEARANCE, **SELECTION}, required=True),
    vol.Schema(
        {
            **APPEARANCE,
            "targets": vol.All(
                [vol.Schema(SELECTION, required=True)], vol.Length(min=2, max=128)
            ),
        },
        required=True,
    ),
)
FIELD_KEY = vol.All(str, vol.Match(r"^[a-z][a-z0-9_]{0,47}\Z"))
FIELD_VALUE = vol.Any(bool, int, float, vol.All(str, vol.Length(max=160)))
PROPERTIES = vol.Schema({FIELD_KEY: FIELD_VALUE})
ATTRIBUTE_SETUP = vol.Schema(
    {
        "fields": vol.All(
            [
                vol.Schema(
                    {
                        "key": FIELD_KEY,
                        "name": NAME,
                        "type": vol.In(("boolean", "number", "text")),
                        vol.Optional("default"): FIELD_VALUE,
                    },
                    required=True,
                )
            ],
            vol.Length(max=32),
        )
    },
    required=True,
)


def check_properties(fields, properties):
    types = {f["key"]: f["type"] for f in fields}
    for key, v in properties.items():
        kind = types.get(key)
        if not (
            (kind == "boolean" and type(v) is bool)
            or (kind == "text" and isinstance(v, str))
            or (
                kind == "number"
                and type(v) in (int, float)
                and abs(v) <= 2**53 - 1
                and math.isfinite(v)
            )
        ):
            raise HomeAssistantError(f"Check the definition and value of {key}.")


def effective_properties(data, schedule_id, show_id):
    """Resolve inheritance by presence, preserving explicit false, zero and empty text."""
    return {
        **{f["key"]: f["default"] for f in data.get("fields", []) if "default" in f},
        **data["schedules"].get(schedule_id, {}).get("properties", {}),
        **data["shows"].get(show_id, {}).get("properties", {}),
    }


SHOW = vol.Schema(
    {
        vol.Optional("category"): KEY,
        "name": NAME,
        "brightness": LEVEL,
        "allow_brightness": bool,
        "allow_speed": bool,
        vol.Optional("properties"): PROPERTIES,
        vol.Optional("allow_direct"): bool,
        "groups": vol.All([GROUP], vol.Length(max=128), check_groups),
    },
    required=True,
)


# Only RC8 documents lack an ordered list of stage definitions.
_RC8_STAGES = {
    "dusk": "Dusk",
    "twilight": "Twilight",
    "late": "Late evening",
    "overnight": "Overnight",
}
STAGE_ID = vol.All(str, vol.Match(r"^[a-z0-9][a-z0-9_-]{0,79}\Z"))
STAGE_DEFINITION = vol.Schema({"id": STAGE_ID, "name": NAME}, required=True)
STAGE_SHOW = vol.Schema(
    {
        "show": KEY,
        vol.Optional("brightness_pct"): integer(1, 100),
        vol.Optional("speed"): LEVEL,
    },
    required=True,
)
STAGE = vol.Any(
    STAGE_SHOW, vol.Schema({"hold": vol.All(bool, vol.IsTrue())}, required=True)
)
PROFILE = vol.Schema(
    {"name": NAME, "stages": {STAGE_ID: STAGE}},
    required=True,
)
_EVERYDAY = vol.Schema(
    {
        "mode": vol.In(("fixed", "random", "ordered")),
        "selected": integer(0, 63),
        vol.Optional("stages"): vol.All([STAGE_DEFINITION], vol.Length(min=1)),
        "profiles": vol.All([PROFILE], vol.Length(max=64)),
    },
    required=True,
)


def everyday_settings(settings):
    """Expose old profiles without changing stored keys or writing on read."""
    if settings is None:
        return {
            "mode": "fixed",
            "selected": 0,
            "stages": [{"id": "default", "name": "Default"}],
            "profiles": [],
        }
    if "stages" in settings:
        return settings
    return {
        **settings,
        "stages": [{"id": key, "name": name} for key, name in _RC8_STAGES.items()],
    }


def check_stages(value):
    """Names and stable automation IDs must resolve to exactly one stage."""
    settings = everyday_settings(value)
    keys = set()
    taken = {"unknown", "unavailable", "none", "null"}
    for stage in settings["stages"]:
        aliases = {stage["id"], stage["name"].casefold()}
        if aliases & taken:
            raise HomeAssistantError(
                "Choose distinct stage names and IDs. Avoid missing-state values."
            )
        taken.update(aliases)
        keys.add(stage["id"])
    if any(p["stages"].keys() != keys for p in settings["profiles"]):
        raise vol.Invalid("Each profile needs a setting for each stage")
    first = settings["stages"][0]["id"]
    for profile in settings["profiles"]:
        if profile["stages"][first].get("hold"):
            raise HomeAssistantError(f"Choose a starting show for {profile['name']}.")
    return settings


EVERYDAY = vol.All(_EVERYDAY, check_stages)


def resolve_stage(settings, value):
    """A template may produce a missing state or a non-string."""
    if isinstance(value, str):
        key = value.strip().casefold()
        for stage in settings["stages"]:
            if key in (stage["id"], stage["name"].casefold()):
                return stage["id"]
    return None


def check_dates(item):
    if item["order"] == "random" and len(set(item["shows"])) != len(item["shows"]):
        mark("duplicate_random_member")
        raise vol.Invalid("Use each show only once in a random rotation")
    if not item.get("start") and not item.get("end"):
        return item
    try:
        start = date.fromisoformat(item["start"])
        end = date.fromisoformat(item["end"])
    except (ValueError, KeyError) as err:
        mark("missing_or_invalid_dates")
        raise vol.Invalid("Choose a start and end date") from err
    if end < start or (item.get("annual") and (end - start).days >= 365):
        mark("invalid_date_range")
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
    default = next((k for k in matches if schedules[k].get("default")), None)
    other = [k for k in matches if k != default]
    candidates = [key for key in other if schedules[key].get("start")]
    if not candidates and default is None:
        candidates = other
    return {
        "date": today.isoformat(),
        "default": default,
        "eligible": matches,
        "candidates": candidates,
        "current": candidates[0] if len(candidates) == 1 else None,
    }


def _schedule_boundaries(schedules, today):
    """Only a start or the day after an inclusive end can change selection."""
    changes = set()
    annual = set()
    for item in schedules.values():
        if not item.get("enabled", True) or not item.get("start"):
            continue
        start = date.fromisoformat(item["start"])
        end = date.fromisoformat(item["end"])
        if item.get("annual"):
            # Use a leap year to keep Feb 29 as a possible transition.
            annual.add(start.replace(year=2000))
            after = end.replace(year=2000) + timedelta(days=1)
            annual.add(after.replace(year=2000))
        else:
            changes.add(start)
            if end < date.max:
                changes.add(end + timedelta(days=1))

    if annual:
        # Between one-off boundaries the same calendar repeats. Include the
        # previous cycle and two future cycles to close the upcoming range.
        # Leap days can be eight years apart across a non-leap century.
        span = 8 if date(2000, 2, 29) in annual else 1
        anchors = {today.year, *(day.year for day in changes)}
        years = {
            year
            for anchor in anchors
            for year in range(anchor - span, anchor + 2 * span + 1)
            if date.min.year <= year <= date.max.year
        }
        for year in years:
            for boundary in annual:
                try:
                    changes.add(boundary.replace(year=year))
                except ValueError:
                    # Month/day eligibility skips directly from Feb 28 to Mar 1.
                    changes.add(date(year, 3, 1))
    return sorted(changes)


def schedule_calendar(schedules, today):
    """Return contiguous effective ranges for today and the next distinct preset."""

    def selected(day):
        selection = schedule_selection(schedules, day)
        return selection["current"] or selection["default"]

    changes = _schedule_boundaries(schedules, today)
    key = selected(today)
    current = upcoming = None
    if key:
        current = {"key": key, "start": None, "end": None}
        for day in reversed(changes):
            if day <= today and (
                day == date.min or selected(day - timedelta(days=1)) != key
            ):
                current["start"] = day.isoformat()
                break

    for day in changes:
        if day <= today:
            continue
        match = selected(day)
        if upcoming:
            if match != upcoming["key"]:
                upcoming["end"] = (day - timedelta(days=1)).isoformat()
                break
        elif match != key:
            if current and current["end"] is None:
                current["end"] = (day - timedelta(days=1)).isoformat()
            if match:
                upcoming = {"key": match, "start": day.isoformat(), "end": None}
    return {"current": current, "upcoming": upcoming}


def staged_shows(settings):
    return list(
        dict.fromkeys(
            step["show"]
            for p in settings["profiles"]
            for step in p["stages"].values()
            if "show" in step
        )
    )


def schedule_members(item):
    if "lighting" in item:
        item["shows"] = staged_shows(item["lighting"])
    elif len(item["shows"]) > 128:
        raise vol.Invalid("Use at most 128 shows in a rotation")
    if not item["shows"]:
        mark("empty_schedule")
        raise HomeAssistantError("Add a show or profile to this schedule.")
    return item


SCHEDULE = vol.All(
    vol.Schema(
        {
            "name": NAME,
            vol.Optional("default"): bool,
            vol.Optional("properties"): PROPERTIES,
            vol.Optional("lighting"): EVERYDAY,
            vol.Optional("minutes", default=15): integer(1, 1440),
            vol.Optional("order", default="random"): vol.In(("random", "ordered")),
            vol.Optional("shows", default=list): [KEY],
            vol.Optional("start"): str,
            vol.Optional("end"): str,
            vol.Optional("annual"): bool,
            vol.Optional("enabled"): bool,
        },
        required=True,
    ),
    schedule_members,
    check_dates,
)
IDENTIFY = vol.Schema(
    {
        "controller": KEY,
        "counts": COUNTS,
        "start": BULB,
        "end": BULB,
        vol.Optional("skip", default=list): [BULB],
        vol.Optional("hidden", default=False): bool,
    },
    required=True,
)


def check_counts(counts, device):
    if not device or not counts or counts != device["counts"]:
        mark("controller_missing" if not device else "output_counts_changed")
        raise HomeAssistantError(
            "Controller missing or outputs changed. Review the bulb layout."
        )


def section_span(run, counts):
    """Reserve the entire wire span, even when a bulb cannot be seen."""
    low, high = sorted((run["start"], run["end"]))
    end = 0
    for count in counts:
        if end < low <= high <= end + count:
            break
        end += count
    else:
        raise HomeAssistantError("Each section must fit on one output.")
    skipped = run["skip"]
    if len(set(skipped)) != len(skipped) or any(not low < n < high for n in skipped):
        raise HomeAssistantError("Only interior bulbs of this section can be excluded.")
    return range(low, high + 1)


def hidden_bulbs(layout):
    """Return physical labels unavailable to Studio zones and groups."""
    hidden = set()
    for run in layout["runs"]:
        hidden.update(
            section_span(run, layout["counts"]) if run.get("hidden") else run["skip"]
        )
    return hidden


def check_map(layout, device, previous=None):
    """Accept unmigrated RC4 sections without inferring the front of a building."""
    check_counts(layout["counts"], device)
    legacy = {
        (r["start"], r["end"])
        for r in (previous or {}).get("runs", [])
        if "side" not in r
    }
    occupied = set()
    ends = set()
    for run in layout["runs"]:
        span = section_span(run, layout["counts"])
        if occupied.intersection(span):
            raise HomeAssistantError("Two sections use the same bulbs.")
        occupied.update(span)
        if "join" in run and (
            run.get("hidden") or run.get("automatic") or run["join"]["end"] not in ends
        ):
            raise HomeAssistantError("Choose an earlier visible section to connect to.")
        if not run.get("hidden"):
            ends.add(run["end"])
        if "side" not in run and (
            (run["start"], run["end"]) not in legacy
            or run.get("automatic")
            or run.get("hidden")
        ):
            raise HomeAssistantError("Choose the building side for each new section.")

    hidden = hidden_bulbs(layout)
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
        if members & hidden:
            raise HomeAssistantError(
                f"Remove hidden bulbs from Show Zone {item['name']} before saving."
            )
        if "zone" in item:
            native = device["native"].get(item["zone"])
            # Keep a broken link visible for review. Never accept a new wrong link.
            if (item["zone"], members) not in existing and (
                not native or members != set(native["bulbs"])
            ):
                raise HomeAssistantError(
                    "The Gemstone zone changed. Check again before linking."
                )


def identification(value, devices, *, alternate=False):
    """Illuminate the edited section independently of saved masks and app zones."""
    item = IDENTIFY(value)
    key = item["controller"]
    check_counts(item["counts"], devices.get(key))
    start, end = item["start"], item["end"]
    span = section_span(item, item["counts"])
    # Controller colour words are packed WBBGGRR. Group by colour to keep
    # long sections within the local payload limit.
    green, red, cool_white, amber = 0x00FF00, 0x0000FF, 0xFFE6CC, 0x0088FF
    skipped = set(item["skip"])
    by_color = {}
    for bulb in span:
        if start == end:
            color = red if alternate else green
        elif bulb == start:
            color = green
        elif bulb == end:
            color = red
        elif item["hidden"] or bulb in skipped:
            color = amber
        else:
            color = cool_white
        by_color.setdefault(color, []).append(bulb)
    return compile_show(
        {
            "name": "Identify",
            "brightness": 100,
            "allow_brightness": False,
            "allow_speed": False,
            "groups": [
                {
                    "controller": key,
                    "counts": item["counts"],
                    "level": 255,
                    "bulbs": members,
                    "name": "Section",
                    "colors": [color],
                }
                for color, members in by_color.items()
            ],
        },
        devices,
    )


def require_animation_firmware(firmware):
    """An absent local reading says nothing about firmware compatibility."""
    if not firmware:
        raise HomeAssistantError(
            "Could not read firmware locally. Check the LAN connection and refresh."
        )
    if firmware != "1.1.5":
        raise HomeAssistantError(
            f"Hub2 firmware {firmware} is unsupported for LAN effects. "
            "Use Static or firmware 1.1.5."
        )


def compile_show(
    value, devices, brightness_pct=None, speed=None, *, require_online=True
):
    """Resolve all targets against current output counts and exact native pixels."""
    show = SHOW(value)
    if not show["groups"]:
        mark("empty_show")
        raise HomeAssistantError("Add at least one group to the show.")
    brightness = show["brightness"]
    label = controller_name(show["name"])
    if show["allow_brightness"] and brightness_pct is not None:
        brightness = round(brightness_pct * 255 / 100)
    designs = {}
    used = set()
    for group in playback_groups(show):
        if not group["bulbs"]:
            mark("empty_selection")
            raise HomeAssistantError(
                "Assign bulbs to each group before sharing or playing."
            )
        key = group["controller"]
        device = devices.get(key)
        if device and "animation" in group:
            if (
                require_online
                and not device.get("can_retry")
                and (not device["available"] or not device["lan"])
            ):
                with controller(key):
                    mark("no_local_route")
                raise HomeAssistantError(
                    f"{device['name']} is unavailable locally. "
                    "Check Wi-Fi and Allow Local Commands, then refresh."
                )
            try:
                require_animation_firmware(device["firmware"])
            except HomeAssistantError as err:
                with controller(key):
                    mark("firmware_check_failed")
                raise HomeAssistantError(f"{device['name']} — {err}") from err
        check_counts(group["counts"], device)
        design = designs.setdefault(
            key,
            {
                "id": str(uuid4()),
                "name": label,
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
                mark("bulb_out_of_range" if bulb > size else "duplicate_bulb")
                raise HomeAssistantError(
                    "Bulbs must exist and belong to only one group."
                )
            used.add((key, bulb))
            pixels.append(bulb - 1)
        # Preserve the full RGBW words in the library. Only the compiled
        # controller palette gets the individual colour multipliers.
        colors = group["colors"]
        if "color_levels" in group:
            colors = [
                scale_color(c, level)
                for c, level in zip(colors, group["color_levels"], strict=True)
            ]
        if "animation" in group or "zone" in group:
            zone = device["native"].get(group.get("zone"))
            if not zone or group["bulbs"] != zone["bulbs"] or "animation" not in group:
                mark("native_zone_mismatch")
                raise HomeAssistantError(
                    "Select an unchanged native zone for each animated group."
                )
            if len(design["zonePatterns"]) >= 4:
                mark("animation_slot_limit")
                raise HomeAssistantError(
                    "Use at most four animated zones on each controller."
                )
            design["zonePatterns"].append(
                {
                    "zoneId": group["zone"],
                    "pattern": {
                        "id": str(uuid4()),
                        "name": controller_name(group["name"]),
                        "animation": group["animation"],
                        "direction": int(group["reverse"]),
                        "colors": colors,
                        "speed": speed
                        if show["allow_speed"] and speed is not None
                        else group["speed"],
                        "brightness": group["level"],
                        "backgroundColor": scale_color(
                            group.get("background", 0),
                            group.get("background_level", 255),
                        ),
                        **native_parameters(group),
                    },
                }
            )
        else:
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
