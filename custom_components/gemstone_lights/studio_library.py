"""Studio keeps its library separate from the controller catalog."""

from copy import deepcopy
from dataclasses import dataclass

from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers import entity_registry as er

from .const import DOMAIN
from .coordinator import GemstoneCoordinator
from .geometry import MAX_PIXELS
from .storage import GemstoneStore
from .studio_model import (
    FAVOURITE,
    MAP,
    SCHEDULE,
    SHOW,
    check_map,
    compile_show,
    hidden_bulbs,
    show_selections,
)

DOCUMENTS = {
    "favourites": FAVOURITE,
    "maps": MAP,
    "drafts": SHOW,
    "shows": SHOW,
    "schedules": SCHEDULE,
}


@dataclass(frozen=True)
class Target:
    coordinator: GemstoneCoordinator
    device: str
    details: dict

    async def read(self):
        return await self.coordinator.async_read_local_playback(self.device)

    async def read_for_playback(self, *, animated):
        try:
            observed = await self.read()
            await self.coordinator.async_check_studio_layout(
                self.device, self.details["counts"], animated=animated
            )
            return observed
        except HomeAssistantError as err:
            raise HomeAssistantError(f"{self.details['name']} — {err}") from err

    async def write(self, expected, state, *, power_only=False):
        await self.coordinator.async_studio_write(
            self.device, expected, state, power_only=power_only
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
                raise HomeAssistantError(
                    "This selection includes hidden bulbs. Review the controller map and group."
                )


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
        raise HomeAssistantError(
            "Show or schedule missing. Refresh the library."
        ) from err
    if any(frame.keys() != frames[0].keys() for frame in frames):
        raise HomeAssistantError(
            "Every show in a rotation must use the same controllers."
        )
    return frames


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
        return self.data

    def view(self, user):
        return deepcopy(
            {
                "revision": self.data["revision"],
                "shows": self.data["shows"],
                "schedules": self.data["schedules"],
                "favourites": {},
                **self.data["users"].get(user, {"maps": {}, "drafts": {}}),
            }
        )

    async def change(self, user, msg, devices, active):
        if msg["revision"] != self.data["revision"]:
            raise HomeAssistantError("The library changed. Refresh before saving.")
        next_data = deepcopy(self.data)
        section, key = msg["section"], msg["key"]
        if section in ("drafts", "maps", "favourites"):
            private = next_data["users"].setdefault(user, {"maps": {}, "drafts": {}})
            collection = private.setdefault(section, {})
        else:
            if active:
                raise HomeAssistantError(
                    "Stop playback before editing the shared library."
                )
            collection = next_data[section]
        if msg["op"] == "delete":
            if key not in collection:
                raise HomeAssistantError("Item missing. Refresh the library.")
            if section == "shows" and any(
                key in s["shows"] for s in next_data["schedules"].values()
            ):
                raise HomeAssistantError("Remove this show from schedules first.")
            del collection[key]
        else:
            value = DOCUMENTS[section](msg["value"])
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
                check_visibility(
                    next_data, value, owner=user if section == "drafts" else None
                )
            collection[key] = value
            if section == "shows":
                compile_show(value, devices)
                for schedule_id, schedule in next_data["schedules"].items():
                    if key in schedule["shows"]:
                        plan(next_data, "schedule", schedule_id, devices)
            elif section == "schedules":
                plan(next_data, "schedule", key, devices)
        next_data["revision"] += 1
        try:
            await self.store.async_save(next_data)
        except OSError as err:
            raise HomeAssistantError(
                "Could not save the Studio library. Check HA storage."
            ) from err
        self.data = next_data
