"""Read-only, opt-in conversion of compatible legacy Studio items for review."""

import json
import math
from uuid import NAMESPACE_URL, uuid5

import voluptuous as vol
from homeassistant.components.frontend.storage import async_user_store
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers.storage import Store

from .studio_model import MAP, SCHEDULE, SHOW, check_map, compile_show

MAP_PREFIX = "roofline_studio_physical_v1_"
WALK_PREFIX = "roofline_studio_walk_v1_"


def converted_key(kind, original):
    """Keep membership references stable through separate review and save steps."""
    if not isinstance(original, str) or not original:
        raise ValueError
    return uuid5(NAMESPACE_URL, f"gemstone_lights:studio:{kind}:{original}").hex


def wiring(counts):
    result = []
    offset = 0
    for number, count in enumerate(counts, 1):
        if count:
            result.append([number, offset + 1, offset + count])
        offset += count
    return result


def convert_map(old, device):
    """Resolve each join to a fixed start point in units of one bulb spacing."""
    counts = device["counts"]
    if old["version"] != 1 or [
        [o["number"], o["a"], o["b"]] for o in old["outputs"]
    ] != wiring(counts):
        raise ValueError
    runs = {run["id"]: run for run in old["runs"]}
    if (
        len(runs) != len(old["runs"])
        or len(runs) > 512
        or not 0.1 <= old["spacing"] <= 120
    ):
        raise ValueError
    scale = 12 / old["spacing"]
    ends = {}
    pending = dict(runs)
    converted = {}
    while pending:
        before = len(pending)
        for key, run in list(pending.items()):
            join = run.get("join")
            if join and join["id"] not in ends:
                continue
            length = run["b"] - run["a"] + 1 - len(run["skip"])
            if length < 1 or len(set(run["skip"])) != len(run["skip"]):
                raise ValueError
            angle = math.radians(
                {
                    "straight": 0,
                    "rise": run["pitch"],
                    "fall": -run["pitch"],
                    "up": 90,
                    "down": -90,
                }[run["shape"]]
            )
            direction = run["dir"] * math.pi / 4
            stride = math.cos(angle)
            dx, dy, dz = (
                math.sin(direction) * stride,
                math.cos(direction) * stride,
                math.sin(angle),
            )
            if join:
                x, y, z = ends[join["id"]][join["to"]]
                if join["at"] == "b":
                    x, y, z = x - dx * length, y - dy * length, z - dz * length
            else:
                x, y = run["x"] * scale, run["y"] * scale
                z = run["height"] * scale - dz * (length - 0.5 if dz < 0 else 0.5)
            ends[key] = {
                "a": (x, y, z),
                "b": (x + dx * length, y + dy * length, z + dz * length),
            }
            converted[key] = {
                "name": run["name"],
                "start": run["a"],
                "end": run["b"],
                "skip": run["skip"],
                "x": x + dx * 0.5,
                "y": y + dy * 0.5,
                "direction": run["dir"],
                "stride": stride,
                "height": z + dz * 0.5,
                "finish": z + dz * (length - 0.5),
                "peak": 0,
            }
            del pending[key]
        if len(pending) == before:
            raise ValueError
    item = MAP({"counts": counts, "runs": [converted[k] for k in runs]})
    check_map(item, device)
    return item


def convert_show(old, aliases, devices):
    """Reject unsupported effects or changed geometry instead of approximating them."""
    if old.get("density") or old.get("brightnessByController"):
        raise ValueError
    groups = []

    def add(source, alias, bulbs, colors, **effect):
        if source.get("bulbBrightness"):
            raise ValueError
        key = aliases[alias]
        counts = devices[key]["counts"]
        if "counts" in source and source["counts"] != counts:
            raise ValueError
        groups.append(
            {
                "name": source.get("patternName")
                or source.get("name")
                or f"Group {len(groups) + 1}",
                "controller": key,
                "counts": counts,
                "bulbs": bulbs,
                "colors": colors,
                "level": source.get("brightness", 255),
                **effect,
            }
        )

    if old.get("kind") == "architectural":
        (effect,) = old["effects"]
        (color,) = effect["colors"]
        for target in effect["targets"]:
            alias = target["controller"]
            if target["outputs"] != wiring(devices[aliases[alias]]["counts"]):
                raise ValueError
            add(target, alias, target["bulbs"], [color])
    else:
        for effect in old["effects"]:
            if (
                effect.get("extraParameters")
                or effect.get("backgroundColor")
                or not effect["targets"]
            ):
                raise ValueError
            for target in effect["targets"]:
                alias, zone = json.loads(target["key"])
                bulbs = devices[aliases[alias]]["native"][zone]["bulbs"]
                if target["selection"] != ",".join(map(str, bulbs)):
                    raise ValueError
                speed = target.get("speed")
                if speed is None:
                    speed = old.get("speed")
                if speed is None:
                    speed = min(255, max(0, effect["speed"] + target.get("trim", 0)))
                add(
                    target,
                    alias,
                    bulbs,
                    effect["colors"],
                    zone=zone,
                    animation=effect["animation"],
                    reverse=bool(effect["direction"]) != bool(target.get("reverse")),
                    speed=speed,
                )
        for group in old.get("staticGroups", []):
            if "counts" not in group:
                raise ValueError
            add(group, group["controller"], group["bulbs"], [group["color"]])
    item = SHOW(
        {
            "name": old["name"],
            "brightness": old["brightness"],
            "groups": groups,
            "allow_brightness": old.get(
                "allowBrightnessOverride", old.get("brightnessSource") == "ha"
            ),
            "allow_speed": old.get("allowSpeedOverride", False),
        }
    )
    compile_show(item, devices)
    return item


async def review(hass, user, devices, aliases, library):
    """Read only this user's prior Studio keys and the separate shared store."""
    if (
        len(aliases) != len(set(aliases.values()))
        or not set(aliases.values()) <= devices.keys()
    ):
        raise HomeAssistantError(
            "Match each prior controller to a different current controller."
        )
    prefs = (await async_user_store(hass, user)).data
    shared = await Store(hass, 1, "gem_show_schedule").async_load() or {}
    maps = {
        k.removeprefix(MAP_PREFIX): v
        for k, v in prefs.items()
        if k.startswith(MAP_PREFIX)
    }
    names = set(maps)
    rows = []
    drafts = prefs.get("roofline_studio_drafts_v1") or {}
    if (
        not isinstance(shared, dict)
        or not isinstance(drafts, dict)
        or not isinstance(shared.get("shows", []), list)
        or not isinstance(shared.get("seasons", []), list)
        or not isinstance(drafts.get("entries", []), list)
        or (drafts and drafts.get("version") != 1)
    ):
        raise HomeAssistantError("Unknown legacy format. Original data is unchanged.")
    errors = (
        TypeError,
        ValueError,
        KeyError,
        AttributeError,
        vol.Invalid,
        HomeAssistantError,
        OverflowError,
        IndexError,
    )
    for section, items in (
        ("maps", maps.items()),
        (
            "drafts",
            (
                (d.get("id"), d.get("show"))
                for d in drafts.get("entries", [])
                if isinstance(d, dict)
            ),
        ),
        (
            "shows",
            ((s.get("id"), s) for s in shared.get("shows", []) if isinstance(s, dict)),
        ),
        (
            "schedules",
            (
                (s.get("id"), s)
                for s in shared.get("seasons", [])
                if isinstance(s, dict)
            ),
        ),
    ):
        for original, old in items:
            label = (
                old.get("name", "Untitled") if isinstance(old, dict) else "Unreadable"
            )
            row = {
                "section": section,
                "name": str(original if section == "maps" else label),
            }
            rows.append(row)
            try:
                if section == "maps":
                    key = aliases[original]
                    value = convert_map(old, devices[key])
                elif section == "schedules":
                    key = converted_key(section, original)
                    value = SCHEDULE(
                        {
                            **{
                                k: old[k]
                                for k in ("name", "start", "end", "annual", "enabled")
                            },
                            "minutes": shared.get("rotation_minutes", 15),
                            "shows": [
                                converted_key("shows", i) for i in old["show_ids"]
                            ],
                        }
                    )
                    if not set(value["shows"]) <= library["shows"].keys():
                        row["reason"] = "Review and share each member show first."
                        continue
                else:
                    for group in old.get("staticGroups", []):
                        names.add(group["controller"])
                    for effect in old.get("effects", []):
                        for target in effect.get("targets", []):
                            names.add(
                                target.get("controller") or json.loads(target["key"])[0]
                            )
                    key = converted_key(section, original)
                    value = convert_show(old, aliases, devices)
                if key in library[section]:
                    row["reason"] = "Already saved here. No replacement."
                else:
                    row.update(key=key, value=value)
            except errors:
                row["reason"] = (
                    "Check controller matches, wiring and supported options. Original retained."
                )
    return {
        "aliases": sorted(n for n in names if isinstance(n, str)),
        "items": rows,
        "walks": sum(k.startswith(WALK_PREFIX) for k in prefs),
    }
