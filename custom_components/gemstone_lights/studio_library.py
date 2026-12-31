"""Studio keeps its library separate from the controller catalog."""

from copy import deepcopy
from dataclasses import dataclass

from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers import entity_registry as er

from .const import DOMAIN
from .coordinator import GemstoneCoordinator, StudioUnavailable
from .geometry import MAX_PIXELS
from .local_api import GemstoneLocalApi, GemstoneLocalError
from .storage import GemstoneStore
from .studio_model import (
    ATTRIBUTE_SETUP,
    BUILDINGS,
    CATEGORIES,
    EVERYDAY,
    FAVOURITE,
    MAP,
    SCHEDULE,
    SHOW,
    check_counts,
    check_map,
    check_properties,
    compile_show,
    everyday_settings,
    hidden_bulbs,
    selections,
    show_selections,
    staged_shows,
)
from .studio_timings import mark

DOCUMENTS = {
    "buildings": BUILDINGS,
    "categories": CATEGORIES,
    "attributes": ATTRIBUTE_SETUP,
    "everyday": EVERYDAY,
    "favourites": FAVOURITE,
    "maps": MAP,
    "drafts": SHOW,
    "shows": SHOW,
    "schedules": SCHEDULE,
}


def save_setup(data, user, section, value, devices):
    """Keep placement private and update shared category references atomically."""
    items = value["items"]
    ids = {item["id"] for item in items}
    names = {item["name"].casefold() for item in items}
    if len(ids) != len(items) or len(names) != len(items):
        raise HomeAssistantError("Choose a unique name for each item.")
    if section == "buildings":
        workspace = data["users"].setdefault(user, {"maps": {}, "drafts": {}})
        available = set(devices) | set(workspace["maps"])
        placed = set()
        for item in items:
            if "relative" in item and item["relative"] not in placed:
                raise HomeAssistantError("Choose an earlier building for alignment.")
            placed.add(item["id"])
            for controller in item["controllers"]:
                if controller not in available:
                    raise HomeAssistantError(
                        "Choose an available controller only once."
                    )
                available.remove(controller)
        workspace[section] = items
        return

    replacement = value.get("replace")
    if replacement and replacement not in ids:
        raise HomeAssistantError("Choose an existing replacement category.")
    collections = [data["shows"], *(w["drafts"] for w in data["users"].values())]
    for collection in collections:
        for show in collection.values():
            if "category" in show and show["category"] not in ids:
                if replacement:
                    show["category"] = replacement
                else:
                    del show["category"]
    data[section] = items


@dataclass(frozen=True)
class Target:
    coordinator: GemstoneCoordinator
    device: str
    details: dict

    async def read(self):
        try:
            return await self.coordinator.async_read_local_playback(
                self.device, retry=True
            )
        except StudioUnavailable as err:
            if self.details["can_retry"]:
                raise StudioUnavailable(
                    "Controller is unavailable locally. Check Wi-Fi and Allow Local Commands."
                ) from err
            raise

    async def read_for_playback(self, *, animated):
        try:
            await self.coordinator.async_check_studio_layout(
                self.device, self.details["counts"], animated=animated
            )
            return await self.read()
        except StudioUnavailable as err:
            raise StudioUnavailable(f"{self.details['name']} — {err}") from err
        except HomeAssistantError as err:
            raise HomeAssistantError(f"{self.details['name']} — {err}") from err

    async def write(self, expected, state, *, checked_at=None):
        power_only = state == {"onState": False}
        if power_only and not expected["onState"]:
            mark("already_off")
            return
        await self.coordinator.async_studio_write(
            self.device, expected, state, power_only=power_only, checked_at=checked_at
        )


def targets(hass, unloading=None):
    """Resolve the stable HA device registry ID to a single loaded owner."""
    registry = er.async_get(hass)
    result = {}
    entries = list(hass.config_entries.async_loaded_entries(DOMAIN))
    if unloading is not None and unloading not in entries:
        entries.append(unloading)
    for entry in entries:
        coordinator = entry.runtime_data
        for device in coordinator.device_ids:
            entity_id = registry.async_get_entity_id("light", DOMAIN, f"{device}_light")
            entity = registry.async_get(entity_id) if entity_id else None
            if (
                not entity
                or entity.disabled
                or entity.config_entry_id != entry.entry_id
                or not entity.device_id
            ):
                continue
            info = coordinator.device_info_raw(device)
            settings = coordinator.settings(device)
            counts = settings.get("pixelCount") or (info.get("hub") or {}).get(
                "pixelCount"
            )
            if (
                not isinstance(counts, list)
                or len(counts) > 64
                or any(type(n) is not int or n < 0 for n in counts)
                or not 0 < sum(counts) <= MAX_PIXELS
            ):
                counts = []
            zones = coordinator.zones(device)
            names = {
                z.get("id"): z.get("name")
                for z in zones
                if isinstance(z.get("id"), str)
            }
            native = {
                key: {"name": names.get(key) or key, "bulbs": [p + 1 for p in pixels]}
                for key, pixels in coordinator.native_zone_pixels(device).items()
                if max(pixels) < sum(counts)
            }
            state = hass.states.get(entity_id)
            result[entity.device_id] = Target(
                coordinator,
                device,
                {
                    "entity_id": entity_id,
                    "name": state.name if state else entity.name or entity_id,
                    "zones": len(zones),
                    "available": coordinator.last_update_success
                    and coordinator.device_available(device),
                    "counts": counts,
                    "native": native,
                    "firmware": str(settings.get("firmware") or ""),
                    "lan": coordinator.is_local(device)
                    and bool(coordinator.local_host(device)),
                    "can_retry": coordinator.studio_can_retry(device),
                },
            )
    return result


def descriptions(resolved):
    return {key: target.details for key, target in resolved.items()}


def check_visibility(library, show, *, owner=None):
    """Private drafts use the editor's map. Shared playback must work for every admin."""
    users = library["users"]
    workspaces = [users.get(owner, {})] if owner is not None else users.values()
    for workspace in workspaces:
        masks = {}
        for group in show_selections(show):
            key = group["controller"]
            layout = workspace.get("maps", {}).get(key)
            if not layout or layout["counts"] != group["counts"]:
                continue
            if key not in masks:
                masks[key] = hidden_bulbs(layout)
            if masks[key].intersection(group["bulbs"]):
                mark("hidden_bulbs")
                raise HomeAssistantError(
                    "This selection includes hidden bulbs. Review the controller map and group."
                )


def preflight(command):
    try:
        GemstoneLocalApi.encode_play(command)
    except GemstoneLocalError as err:
        mark("payload_too_large")
        raise HomeAssistantError(
            "This design or its restore exceeds the 15 KiB LAN limit."
        ) from err


def preflight_frames(frames):
    for frame in frames:
        for command in frame.values():
            preflight(command)


def plan(library, kind, key, devices, **overrides):
    """Check every rotation member before playing the first one."""
    try:
        ids = [key] if kind == "show" else library["schedules"][key]["shows"]
        for item in ids:
            check_visibility(library, library["shows"][item])
        frames = [
            compile_show(library["shows"][item], devices, **overrides) for item in ids
        ]
    except KeyError as err:
        mark("missing_show_or_schedule")
        raise HomeAssistantError(
            "Show or schedule missing. Refresh the library."
        ) from err
    return frames


def schedule_controllers(data, source, profile, devices):
    """Own the union of a rotation or the selected profile, never unrelated devices."""
    schedule = data["schedules"][source]
    ids = schedule["shows"]
    if profile is not None:
        stages = schedule["lighting"]["profiles"][profile]["stages"]
        ids = [step["show"] for step in stages.values() if "show" in step]
    controllers = set()
    for key in dict.fromkeys(ids):
        for part in show_selections(data["shows"][key]):
            device = part["controller"]
            check_counts(part["counts"], devices.get(device))
            controllers.add(device)
    return controllers


def check_everyday(data, settings, devices, changed_show=None):
    """Check references, permissions and targets for every stage."""
    profiles = settings["profiles"]
    if profiles and settings["selected"] >= len(profiles):
        raise HomeAssistantError("Select an everyday profile.")
    if len({p["name"].casefold() for p in profiles}) != len(profiles):
        raise HomeAssistantError("Use distinct everyday names.")
    for profile in profiles:
        stages = [s for s in profile["stages"].values() if "show" in s]
        if changed_show and not any(s["show"] == changed_show for s in stages):
            continue
        checked = set()
        for step in stages:
            show = data["shows"].get(step["show"])
            if not show:
                raise HomeAssistantError("Choose a shared show for each stage.")
            if "brightness_pct" in step and not show["allow_brightness"]:
                raise HomeAssistantError(
                    "Enable brightness overrides or use the saved level."
                )
            if "speed" in step and not show["allow_speed"]:
                raise HomeAssistantError(
                    "Enable speed overrides or use the saved speed."
                )
            if step["show"] in checked:
                continue
            checked.add(step["show"])
            plan(data, "show", step["show"], devices, require_online=False)


def default_key(data):
    return next((k for k, s in data["schedules"].items() if s.get("default")), None)


def default_profiles(data):
    schedule = data["schedules"].get(default_key(data), {})
    return everyday_settings(schedule.get("lighting", data.get("everyday")))


def save_legacy_profiles(data, settings):
    """Project pre-RC10 profiles into the same schedule model without writing on load."""
    key = default_key(data)
    if key is None:
        if not settings["profiles"]:
            data["everyday"] = settings
            return
        key = next(
            f"{n:032x}"
            for n in range(len(data["schedules"]) + 1)
            if f"{n:032x}" not in data["schedules"]
        )
        data["schedules"][key] = {
            "name": "Everyday",
            "default": True,
            "order": "ordered",
            "minutes": 15,
        }
    schedule = data["schedules"][key]
    if "lighting" not in schedule and "shows" in schedule:
        raise HomeAssistantError("Edit this default in Schedules.")
    if not settings["profiles"]:
        raise HomeAssistantError("Remove the schedule to delete the last profile.")
    data.pop("everyday", None)
    schedule.update(lighting=settings, shows=staged_shows(settings))


def check_fields(data, fields):
    keys = {f["key"] for f in fields}
    if (
        len(keys) != len(fields)
        or len({f["name"].casefold() for f in fields}) != len(fields)
        or keys & {"constructor", "prototype"}
    ):
        raise HomeAssistantError("Use unique attribute names and keys.")
    check_properties(fields, {f["key"]: f["default"] for f in fields if "default" in f})
    for collection in (
        data["shows"],
        data["schedules"],
        *(u.get("drafts", {}) for u in data["users"].values()),
    ):
        for item in collection.values():
            check_properties(fields, item.get("properties", {}))


def check_animation_selections(show, previous):
    """Allow saved legacy sequences to keep their independent start points."""

    def split_sequences(document):
        for group in document["groups"]:
            if not group.get("animation"):
                continue
            zones = {}
            for part in selections(group):
                zones.setdefault(part["controller"], []).append(
                    (part.get("zone"), tuple(part["bulbs"]))
                )
            for controller, parts in zones.items():
                if len(parts) > 1:
                    yield controller, tuple(parts)

    required = set(split_sequences(show))
    if not required:
        return
    for saved in previous:
        required.difference_update(split_sequences(saved))
    if required:
        mark("multiple_zones_per_controller")
        raise HomeAssistantError(
            "Choose one native zone per controller in each animated group. "
            "Use separate groups for independent animations."
        )


def infer_sources(group, maps, devices):
    """Identify whole Show Zones without changing any playback boundaries."""
    sources = []
    by_device = {}
    for part in selections(group):
        if part["bulbs"]:
            by_device.setdefault(part["controller"], []).append(part)
    for key, parts in by_device.items():
        layout = maps.get(key)
        if not layout or any(t["counts"] != layout["counts"] for t in parts):
            continue
        zones = layout.get("show_zones", [])
        native = devices.get(key, {}).get("native", {})

        def match(bulbs, link=None, *, options=zones, catalog=native, controller=key):
            ids = set(bulbs)
            if len(ids) != len(bulbs):
                return False
            candidates = [z for z in options if set(z["bulbs"]) == ids]
            if link:
                if link in catalog and catalog[link]["bulbs"] != bulbs:
                    return False
                exact = [z for z in candidates if z.get("zone") == link]
                candidates = exact or [
                    z for z in candidates if not z.get("zone") and link in catalog
                ]
            if len(candidates) != 1:
                return False
            sources.append(
                {
                    "controller": controller,
                    "kind": "zone",
                    "name": candidates[0]["name"],
                    "bulbs": list(bulbs),
                }
            )
            return True

        if len(parts) > 1 and not group.get("animation"):
            if match([n for part in parts for n in part["bulbs"]]):
                continue
        for part in parts:
            match(part["bulbs"], part.get("zone"))
    return sources


def migrate_sources(data, devices):
    """Keep each admin's labels private. Never infer a second time after editing."""
    for workspace in data["users"].values():
        if not workspace.get("maps"):
            continue
        origins = workspace.setdefault("selection_sources", {})
        for section, collection in (
            ("shows", data["shows"]),
            ("drafts", workspace.get("drafts", {})),
        ):
            history = origins.setdefault(section, {})
            for key, show in collection.items():
                if key not in history:
                    history[key] = [
                        infer_sources(group, workspace["maps"], devices)
                        for group in show["groups"]
                    ]


def save_sources(data, user, section, key, show=None):
    """Remove editor metadata from playback, including shared restart payloads."""
    if section == "shows":
        previous = data["shows"].get(key)

        def addresses(doc):
            return [
                [(p["controller"], p["bulbs"]) for p in selections(g)]
                for g in doc["groups"]
            ]

        if not show or not previous or addresses(show) != addresses(previous):
            for workspace in data["users"].values():
                workspace.get("selection_sources", {}).get(section, {}).pop(key, None)
    workspace = data["users"].setdefault(user, {"maps": {}, "drafts": {}})
    history = workspace.setdefault("selection_sources", {}).setdefault(section, {})
    if show is None or not any("sources" in g for g in show["groups"]):
        history.pop(key, None)
    else:
        history[key] = [group.pop("sources", []) for group in show["groups"]]


class StudioLibrary:
    """Call under the shared Studio lock. Commit to disk before exposing changes."""

    def __init__(self, hass):
        self.store = GemstoneStore(
            hass, 1, f"{DOMAIN}.studio_library", private=True, atomic_writes=True
        )
        self.data = None

    async def load(self):
        if self.data is None:
            self.data = await self.store.async_load() or {
                "revision": 0,
                "users": {},
                "shows": {},
                "schedules": {},
            }
            if self.data.get("everyday", {}).get("profiles"):
                self.data = deepcopy(self.data)
                save_legacy_profiles(
                    self.data, everyday_settings(self.data["everyday"])
                )
        return self.data

    async def upgrade_sources(self, devices):
        """Migrate existing libraries atomically once the catalog is available."""
        if self.data.get("selection_version") == 1:
            return
        updated = deepcopy(self.data)
        migrate_sources(updated, devices)
        updated["selection_version"] = 1
        if any(
            w.get("selection_sources") and (updated["shows"] or w.get("drafts"))
            for w in updated["users"].values()
        ):
            await self.commit(updated)
        else:
            self.data = updated

    def view(self, user):
        result = deepcopy(
            {
                "revision": self.data["revision"],
                "shows": self.data["shows"],
                "schedules": self.data["schedules"],
                "everyday": default_profiles(self.data),
                "fields": self.data.get("fields", []),
                "favourites": {},
                "categories": self.data.get("categories", []),
                "buildings": [],
                **self.data["users"].get(user, {"maps": {}, "drafts": {}}),
            }
        )

        origins = result.pop("selection_sources", {})
        for section, history in origins.items():
            for key, sources in history.items():
                if key in result[section] and len(
                    result[section][key]["groups"]
                ) == len(sources):
                    for group, labels in zip(
                        result[section][key]["groups"], sources, strict=True
                    ):
                        group["sources"] = labels
        return result

    async def change(self, user, msg, devices, active):
        if msg["revision"] != self.data["revision"]:
            mark("revision_conflict")
            raise HomeAssistantError("The library changed. Refresh before saving.")
        next_data = deepcopy(self.data)
        section = msg["section"]
        if section in ("buildings", "categories"):
            if msg["op"] != "save":
                raise HomeAssistantError("Save the updated list.")
            save_setup(
                next_data, user, section, DOCUMENTS[section](msg["value"]), devices
            )
            await self.commit(next_data)
            return
        if section == "attributes":
            if active or msg["op"] != "save":
                raise HomeAssistantError("Stop playback before editing attributes.")
            fields = ATTRIBUTE_SETUP(msg["value"])["fields"]
            check_fields(next_data, fields)
            next_data["fields"] = fields
            await self.commit(next_data)
            return
        if section == "everyday":
            if msg["op"] != "save":
                raise HomeAssistantError(
                    "Save the everyday settings to change profiles."
                )
            if active:
                raise HomeAssistantError(
                    "Stop everyday lighting before changing profiles."
                )
            settings = EVERYDAY(msg["value"])
            if (
                "stages" not in msg["value"]
                and default_key(next_data) is not None
                and settings["stages"] != default_profiles(next_data)["stages"]
            ):
                raise HomeAssistantError("Refresh Studio before editing stages.")
            check_everyday(next_data, settings, devices)
            save_legacy_profiles(next_data, settings)
            await self.commit(next_data)
            return
        key = msg["key"]
        if section in ("drafts", "maps", "favourites"):
            private = next_data["users"].setdefault(user, {"maps": {}, "drafts": {}})
            collection = private.setdefault(section, {})
        else:
            if active and (section != "shows" or msg["op"] != "save"):
                mark("playback_active")
                raise HomeAssistantError(
                    "Stop playback before deleting a show or editing schedules."
                )
            collection = next_data[section]
        if msg["op"] == "delete":
            if key not in collection:
                raise HomeAssistantError("Item missing. Refresh the library.")
            if section == "shows" and any(
                key in s["shows"] for s in next_data["schedules"].values()
            ):
                raise HomeAssistantError("Remove this show from schedules first.")
            if section == "shows" and any(
                step.get("show") == key
                for profile in next_data.get("everyday", {}).get("profiles", [])
                for step in profile["stages"].values()
            ):
                raise HomeAssistantError("Remove this show from Everyday first.")
            del collection[key]
            if section in ("shows", "drafts"):
                save_sources(next_data, user, section, key)
        else:
            value = DOCUMENTS[section](msg["value"])
            check_properties(next_data.get("fields", []), value.get("properties", {}))
            if section == "favourites":
                if key not in collection and len(collection) >= 24:
                    raise HomeAssistantError(
                        "Remove a favourite before adding another."
                    )
                if any(other == value and k != key for k, other in collection.items()):
                    raise HomeAssistantError("This colour is already a favourite.")
            elif section == "maps":
                previous = collection.get(key)
                check_map(value, devices.get(key), previous)
                # Never silently rewrite existing shows or disable a running rotation.
                new_hidden = hidden_bulbs(value)
                if previous and previous["counts"] == value["counts"]:
                    new_hidden -= hidden_bulbs(previous)
                if new_hidden and active and key in active["claims"]:
                    raise HomeAssistantError("Stop playback before hiding bulbs.")
                for show in next_data["shows"].values():
                    if any(
                        group["controller"] == key
                        and group["counts"] == value["counts"]
                        and new_hidden.intersection(group["bulbs"])
                        for group in show_selections(show)
                    ):
                        raise HomeAssistantError(
                            f"Remove the hidden bulbs from shared show {show['name']} before saving."
                        )
            elif section in ("shows", "drafts"):
                if "category" in value and value["category"] not in {
                    item["id"] for item in next_data.get("categories", [])
                }:
                    raise HomeAssistantError("Choose an existing show category.")
                check_visibility(
                    next_data, value, owner=user if section == "drafts" else None
                )
                check_animation_selections(
                    value,
                    [
                        *self.data["shows"].values(),
                        *self.data["users"].get(user, {}).get("drafts", {}).values(),
                    ],
                )
                save_sources(next_data, user, section, key, value)
            collection[key] = value
            if section == "shows":
                commands = compile_show(value, devices, require_online=False)
                preflight_frames([commands])
                for schedule_id, schedule in next_data["schedules"].items():
                    running = active and active.get("source") == schedule_id
                    if "lighting" in schedule:
                        check_everyday(next_data, schedule["lighting"], devices, key)
                    elif key in schedule["shows"]:
                        # The timer preflights every member on each advance.
                        # Avoid interrupting it with an oversized edit.
                        options = active.get("options") if running else None
                        frames = plan(
                            next_data,
                            "schedule",
                            schedule_id,
                            devices,
                            require_online=False,
                            **(options or {}),
                        )
                        if running:
                            preflight_frames(frames)
                    if running and key in schedule["shows"]:
                        profile = (active.get("everyday") or {}).get("index")
                        before = schedule_controllers(
                            self.data, schedule_id, profile, devices
                        )
                        after = schedule_controllers(
                            next_data, schedule_id, profile, devices
                        )
                        if before != after:
                            mark("active_controller_set_changed")
                            raise HomeAssistantError(
                                "Stop this schedule before changing its controllers."
                            )
            elif section == "schedules":
                if value.get("default"):
                    for other, schedule in collection.items():
                        if other != key:
                            schedule.pop("default", None)
                if "lighting" in value:
                    check_everyday(next_data, value["lighting"], devices)
                else:
                    plan(next_data, "schedule", key, devices, require_online=False)
        await self.commit(next_data)

    async def commit(self, next_data):
        next_data["revision"] += 1
        try:
            await self.store.async_save(next_data)
        except OSError as err:
            raise HomeAssistantError(
                "Could not save the Studio library. Check HA storage."
            ) from err
        self.data = next_data
