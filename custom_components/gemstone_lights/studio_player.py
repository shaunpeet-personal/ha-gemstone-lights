"""Exclusive Studio sessions with durable, conditional LAN recovery."""

import asyncio
import logging
import random
from contextlib import AsyncExitStack
from copy import deepcopy
from time import monotonic
from uuid import uuid4

from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers.dispatcher import async_dispatcher_send
from homeassistant.helpers.event import async_call_later
from homeassistant.util import dt as dt_util
from homeassistant.util.hass_dict import HassKey

from .const import DOMAIN
from .coordinator import StudioPartialStart, StudioUnavailable
from .state import matches_playback, scale_color
from .storage import GemstoneStore
from .studio_library import (
    StudioLibrary,
    default_profiles,
    descriptions,
    plan,
    preflight,
    preflight_frames,
    schedule_controllers,
    targets,
)
from .studio_model import (
    effective_properties,
    eligible,
    identification,
    resolve_stage,
    schedule_calendar,
    schedule_selection,
    selections,
)
from .studio_timings import PlaybackTimings, controller, mark, measure, outcome

_LOGGER = logging.getLogger(__name__)
DEFAULT_STAGE = object()
PREVIEW_SECONDS = {"identify": 90, "preview": 900}
STUDIO_CHANGED = f"{DOMAIN}_studio_changed"


def timestamp():
    return dt_util.utcnow().timestamp()


def snapshot(state):
    """Retain one replayable mode plus power. Never replay timers or unknown modes."""
    if any(state.get(k) for k in ("timerId", "timer", "playlist", "impulse")):
        raise HomeAssistantError(
            "Wait for the current timer or playlist to finish first."
        )
    modes = [mode for mode in ("architectural", "pattern", "colorB") if state.get(mode)]
    if len(modes) > 1:
        raise HomeAssistantError(
            "Playback has multiple active modes. Cannot restore safely."
        )
    result = {"onState": state["onState"]}
    if modes:
        mode = modes[0]
        result[mode] = state[mode]
    elif state.get("color") is not None:
        result["colorB"] = {"value": state["color"], "brightness": 255}
    elif state["onState"]:
        raise HomeAssistantError("No restorable playback was reported.")
    return result


def stage_options(step, options):
    """Use the same stage overrides for activation and an in-place restart."""
    return {
        **options,
        **{k: step[k] for k in ("brightness_pct", "speed") if k in step},
    }


def next_member(schedule, previous):
    """Draw a complete shuffle before reshuffling, avoiding repeats at the seam."""
    count = len(schedule["shows"])
    last = previous["index"] if previous else -1
    if schedule.get("order", "ordered") == "ordered":
        return (last + 1) % count, []
    remaining = list(previous["remaining"]) if previous else []
    if not remaining:
        remaining = list(range(count))
        random.shuffle(remaining)
        if count > 1 and remaining[-1] == last:
            remaining[0], remaining[-1] = remaining[-1], remaining[0]
    return remaining.pop(), remaining


def schedule_frame(commands, controllers):
    """Explicitly darken omitted peers so an earlier effect cannot keep running."""
    return {
        **commands,
        **{key: {"onState": False} for key in sorted(controllers - commands.keys())},
    }


def expected_frame(actual, command):
    """Power-only Off retains the previous design. Keep its identity for ownership checks."""
    if command["onState"]:
        return command
    return {**snapshot(actual), "onState": False}


def intended_frames(session):
    """Include absent peers when preparing the next stage or a temporary overlay."""
    return {
        **{
            key: claim["sent"] if claim["sent"]["onState"] else {"onState": False}
            for key, claim in session["claims"].items()
        },
        **{key: item["command"] for key, item in session.get("deferred", {}).items()},
    }


def waiting(session):
    return [
        key
        for key, item in session.get("deferred", {}).items()
        if not item.get("released")
    ]


def overlay_static(base, commands):
    """Keep unselected static bulbs at their effective RGBW levels."""
    if base.keys() != commands.keys():
        raise HomeAssistantError("Use the same controllers for temporary lighting.")
    result = deepcopy(commands)
    for key, out in result.items():
        old = base[key].get("architectural")
        new = out["architectural"]
        if (old and old.get("zonePatterns")) or new.get("zonePatterns"):
            raise HomeAssistantError(
                "Preserving unselected bulbs requires two static shows."
            )
        if not old:
            continue
        colors = {}
        for frame in (old, new):
            for group in frame["staticColors"]:
                color = scale_color(group["color"], frame["brightness"])
                for bulb in group["lights"]:
                    colors[bulb] = color
        groups = {}
        for bulb, color in colors.items():
            groups.setdefault(color, []).append(bulb)
        new["brightness"] = 255
        new["staticColors"] = [
            {"lights": lights, "color": color} for color, lights in groups.items()
        ]
    return result


async def run_controllers(resolved, keys, operation):
    """Join every independent worker before any compensation or lock release."""
    parent = asyncio.current_task()
    results = {}

    async def worker(key):
        target = resolved[key]
        with controller(key):
            try:
                async with target.coordinator.studio_worker(target.device, parent):
                    results[key] = await operation(key, target)
            except HomeAssistantError as err:
                mark("controller_error", kind=type(err).__name__)
                results[key] = err

    if len(keys) == 1:
        await worker(next(iter(keys)))
    else:
        async with asyncio.TaskGroup() as group:
            for key in keys:
                group.create_task(worker(key))
    return results


class StudioPlayer:
    """Serialize library changes, HA actions, manual controls and expiration."""

    def __init__(self, hass):
        self.hass = hass
        self.lock = asyncio.Lock()
        self.timings = PlaybackTimings()
        self.library = StudioLibrary(hass)
        self.sequence = GemstoneStore(
            hass, 1, f"{DOMAIN}.studio_sequence", private=True, atomic_writes=True
        )
        self.switch_platforms = {}
        self.journal = GemstoneStore(
            hass, 1, f"{DOMAIN}.studio_session", private=True, atomic_writes=True
        )
        self.session = None
        self.cancel = None
        self.entries = set()
        self.notice = None
        self.retry_delay = 30
        self.rejoin_delay = 30
        self.rejoin_at = None

    async def initialize(self):
        """A restart ends playback and retries only outstanding controller cleanup."""
        self.session = await self.journal.async_load() or None
        if self.session:
            # Older journals recorded power_off only for explicit switch Off.
            # Honour a recovery already in progress, including failed-start rollback.
            self.session.setdefault(
                "power_off",
                not self.session.get("restoring")
                and self.session["kind"] not in PREVIEW_SECONDS,
            )
            self.session["restoring"] = True
        await self.library.load()

    def attach(self, entry):
        self.entries.add(entry.entry_id)
        self.arm()

    async def detach(self, entry):
        async with self.lock:
            self.entries.discard(entry.entry_id)
            if self.session:
                resolved = targets(self.hass, entry)
                if not self.entries or any(
                    resolved[key].coordinator is entry.runtime_data
                    for key in self.session["claims"]
                    if key in resolved
                ):
                    await self.finish(resolved)
            self.arm()

    def status(self, user):
        if not (session := self.session):
            return None
        return {
            "kind": session["kind"],
            "manual": session["user"] is not None,
            "everyday": session.get("everyday"),
            "schedule_id": session.get("source"),
            "override": (session.get("temporary") or {}).get("name"),
            "key": session.get("key"),
            "name": session.get("name"),
            "show_name": session.get("show_name"),
            "show_id": session.get("show_id"),
            "restart_id": self.restart_id(user),
            "token": session["token"],
            "mine": user == session["user"],
            "due": session.get("due"),
            "restoring": session["restoring"],
            "waiting": waiting(session),
            "power_off": session["restoring"] and session["power_off"],
            "index": session["index"],
        }

    def restart_id(self, user):
        """A session token spans rotations. Bind a restart to this occurrence only."""
        s = self.session
        if (
            not s
            or s["kind"] not in ("show", "schedule")
            or s["user"] not in (None, user)
            or s["restoring"]
            or s.get("temporary")
            or s.get("deferred")
            or (s["due"] is not None and s["due"] <= timestamp())
        ):
            return None
        return s.get("restart_id")

    def check_restart(self, user, msg):
        if (
            msg["op"] != "save"
            or msg.get("section") != "shows"
            or msg["restart_id"] != self.restart_id(user)
            or msg.get("key") != self.session["show_id"]
        ):
            raise HomeAssistantError(
                "Playback changed. Review the current show or save without restarting."
            )

    async def restart_show(self, resolved):
        """Recompile only the saved member, without advancing or taking control."""
        s = self.session
        options = s["options"] or {}
        if profile := s.get("everyday"):
            lighting = self.library.data["schedules"][s["source"]]["lighting"]
            step = lighting["profiles"][profile["index"]]["stages"][profile["stage"]]
            options = stage_options(step, options)
        commands = plan(
            self.library.data, "show", s["show_id"], descriptions(resolved), **options
        )[0]
        if s.get("source"):
            commands = schedule_frame(commands, s["claims"].keys())
        await self.replace_frame(commands, resolved, restart=True)

    async def write_journal(self, session):
        try:
            with measure("journal"):
                await self.journal.async_save(session or {})
        except OSError as err:
            raise HomeAssistantError(
                "Could not save Studio playback. Check HA storage."
            ) from err

    async def persist(self, session):
        await self.write_journal(session)
        self.session = session
        self.arm()

    def arm(self):
        if self.cancel:
            self.cancel()
            self.cancel = None
        if not self.session or self.session["restoring"] or not waiting(self.session):
            self.rejoin_at = None
            self.rejoin_delay = 30
        if not self.session or not self.entries:
            return
        due = self.session.get("due")
        if not self.session["restoring"] and waiting(self.session):
            # If recovery and a rotation coincide, advance first and retry
            # against the new member on the next tick.
            if self.rejoin_at is None:
                self.rejoin_at = timestamp() + self.rejoin_delay
            elif self.rejoin_at <= timestamp():
                self.rejoin_at = timestamp() + 1
            due = min(due, self.rejoin_at) if due else self.rejoin_at
        if self.session["restoring"]:
            delay = self.retry_delay
        elif due:
            delay = max(0, due - timestamp())
        else:
            return
        if self.blinking() and not self.session["restoring"]:
            delay = min(2, delay)
        self.cancel = async_call_later(self.hass, delay, self.timer)

    def blinking(self):
        return self.session["kind"] == "identify" and bool(self.session.get("options"))

    async def alternate_endpoint(self):
        """Use the existing conditional write and journal, without renewing the timeout."""
        session = self.session
        options = session["options"]
        alternate = not options["alternate"]
        resolved = targets(self.hass)
        try:
            commands = identification(
                options["section"], descriptions(resolved), alternate=alternate
            )
            await self.apply(
                "identify",
                commands,
                resolved,
                user=session["user"],
                token=session["token"],
                options={**options, "alternate": alternate},
                advance_blink=True,
            )
        except HomeAssistantError:
            if self.session and not self.session["restoring"]:
                await self.finish(resolved)

    async def rejoin(self, resolved):
        """Catch up only missing peers. Leave the rotation clock and other hubs alone."""
        for key in waiting(self.session):
            target = resolved.get(key)
            # A cloud route already has its own background recovery probes.
            if not target or not target.details["lan"]:
                continue
            with controller(key):
                try:
                    async with target.coordinator.studio_lock(target.device):
                        await self.rejoin_one(key, target)
                except HomeAssistantError:
                    mark("rejoin_pending")

    async def rejoin_one(self, key, target):
        session = deepcopy(self.session)
        item = session["deferred"][key]
        command = item["command"]
        claim = session["claims"].get(key)
        if item["counts"] != target.details["counts"]:
            mark("layout_changed")
            return
        actual = await target.read_for_playback(
            animated=bool(command.get("architectural", {}).get("zonePatterns"))
        )
        if session.get("due") and session["due"] <= timestamp():
            return
        if claim and matches_playback(actual, claim["sent"]):
            owned = claim["sent"]
        elif (
            claim
            and item.get("uncertain")
            and "previous" in claim
            and matches_playback(actual, claim["previous"])
        ):
            owned = claim["previous"]
        elif not actual["onState"] and (
            not claim
            or (
                item.get("uncertain")
                and not claim["original"]["onState"]
                and "previous" not in claim
            )
        ):
            # A controller absent at start may join only from a safe idle state.
            original = snapshot(actual)
            preflight(original)
            claim = {"original": original, "counts": item["counts"]}
            owned = None
        else:
            # An external change permanently releases this peer for this run,
            # even if it is subsequently turned off.
            mark("owner_changed")
            session["claims"].pop(key, None)
            item["released"] = True
            await self.persist(session)
            self.notice = (
                "Playback changed outside Studio. The controller was left alone."
            )
            self.changed()
            return
        expected = expected_frame(actual, command)
        if owned != expected:
            updated = {**claim, "sent": expected}
            if owned:
                updated["previous"] = owned
            session["claims"][key] = updated
            item["uncertain"] = True
            # Save both possible identities before attempting a delayed join.
            await self.persist(session)
            await target.write(actual, command)
        session = deepcopy(self.session)
        del session["deferred"][key]
        if not command["onState"]:
            session["claims"][key].pop("previous", None)
        await self.persist(session)
        mark("rejoined")
        self.changed()

    async def timer(self, now):
        async with self.timings.operation(self.lock, "timer"):
            if not (session := self.session):
                return
            if session["restoring"]:
                mark("retry_restore")
                self.retry_delay = min(900, self.retry_delay * 2)
                await self.finish(targets(self.hass))
                return
            if (
                self.rejoin_at
                and self.rejoin_at <= now.timestamp()
                and (not session.get("due") or session["due"] > now.timestamp())
            ):
                self.rejoin_delay = min(300, self.rejoin_delay * 2)
                self.rejoin_at = None
                try:
                    await self.rejoin(targets(self.hass))
                finally:
                    self.arm()
                return
            if self.blinking() and session["due"] > now.timestamp():
                await self.alternate_endpoint()
                return
            if not session.get("due") or session["due"] > now.timestamp():
                self.arm()
                return
            resolved = targets(self.hass)
            if session.get("temporary"):
                try:
                    await self.end_override(resolved)
                except HomeAssistantError:
                    if self.session and not self.session["restoring"]:
                        self.notice = (
                            "Temporary lighting expired. Retrying restoration."
                        )
                        self.cancel = async_call_later(self.hass, 30, self.timer)
                return
            if session["kind"] != "schedule":
                await self.finish(resolved)
                return
            mark("advance")
            try:
                await self.play_saved(
                    "schedule",
                    session["key"],
                    session["options"],
                    resolved,
                    user=session["user"],
                    advance=True,
                )
            except HomeAssistantError as err:
                outcome("rotation_stopped")
                mark("advance_failed", kind=type(err).__name__)
                self.notice = (
                    "Rotation stopped. Check the controller layout and playback."
                )
                if self.session and not self.session["restoring"]:
                    await self.finish(resolved)

    def verify_token(self, token, user=None):
        session = self.session
        if (
            not session
            or session["token"] != token
            or (user and user != session["user"])
        ):
            raise HomeAssistantError("This session changed. Refresh before continuing.")

    async def extend(self, token, user):
        self.verify_token(token, user)
        session = self.session
        if (
            session["restoring"]
            or session["kind"] not in PREVIEW_SECONDS
            or session["due"] <= timestamp()
        ):
            raise HomeAssistantError("This preview can no longer be extended.")
        await self.persist(
            {**session, "due": timestamp() + PREVIEW_SECONDS[session["kind"]]}
        )

    def selection(self):
        return schedule_selection(self.library.data["schedules"], dt_util.now().date())

    def panel_schedules(self):
        """Use one HA date for the picker and ranges, outside the playback path."""
        schedules = self.library.data["schedules"]
        today = dt_util.now().date()
        return {
            "selection": schedule_selection(schedules, today),
            "calendar": schedule_calendar(schedules, today),
        }

    def changed(self):
        """Refresh sensor metadata without polling or writing controllers."""
        async_dispatcher_send(self.hass, STUDIO_CHANGED)

    def playback(self, device=None):
        """Expose only shared IDs and playback progress, never claims or tokens."""
        session = self.session
        if (
            session
            and device in session.get("deferred", {})
            and not session["restoring"]
        ):
            return {"state": "waiting" if device in waiting(session) else "idle"}
        if not session or (device is not None and device not in session["claims"]):
            return {"state": "idle"}
        if (
            device is not None
            and not session["restoring"]
            and not session["claims"][device]["sent"]["onState"]
        ):
            return {"state": "idle"}
        schedule = session["kind"] == "schedule"
        source = session.get("source")
        temporary = session.get("temporary") or {}
        preset = self.library.data["schedules"].get(source, {})
        return {
            "state": "restoring" if session["restoring"] else session["kind"],
            "waiting_controllers": waiting(session),
            "shutdown_pending": session["restoring"] and session["power_off"],
            "manual": session["user"] is not None,
            "stage": (session.get("everyday") or {}).get("stage"),
            "profile": (session.get("everyday") or {}).get("name"),
            "show_id": session.get("show_id"),
            "show_name": session.get("show_name"),
            "schedule_id": source,
            "schedule_name": preset.get("name"),
            "default": bool(preset.get("default")),
            "override_id": temporary.get("show_id"),
            "override_name": temporary.get("name"),
            "override_from_idle": temporary.get("idle", False),
            "properties": deepcopy(session.get("properties", {})),
            "position": session["index"] + 1 if schedule else None,
            "due": session.get("due"),
        }

    def overview(self, devices):
        """Build an admin action response from the shared catalog only."""
        data = self.library.data
        selection = self.selection()
        shows = {}
        for key, show in data["shows"].items():
            groups = []
            for group in show["groups"]:
                parts = selections(group)
                ids = dict.fromkeys(part["controller"] for part in parts)
                entities = [
                    devices[key]["entity_id"] if key in devices else None for key in ids
                ]
                groups.append(
                    {
                        "name": group["name"],
                        "controller": entities[0] if len(entities) == 1 else None,
                        "controllers": entities,
                        "level": group["level"],
                        "animation": group.get("animation"),
                        "speed": group["speed"] if group.get("animation") else None,
                        "bulb_count": sum(len(part["bulbs"]) for part in parts),
                    }
                )
            shows[key] = {
                "name": show["name"],
                "brightness": show["brightness"],
                "allow_brightness": show["allow_brightness"],
                "allow_speed": show["allow_speed"],
                "allow_direct": show.get("allow_direct", True),
                "properties": deepcopy(show.get("properties", {})),
                "groups": groups,
            }
        return {
            "shows": shows,
            "fields": deepcopy(data.get("fields", [])),
            "everyday": deepcopy(default_profiles(data)),
            "default_schedule_id": selection["default"],
            "selected_schedule_id": selection["current"] or selection["default"],
            "schedules": {
                key: {
                    "name": item["name"],
                    "default": item.get("default", False),
                    "properties": deepcopy(item.get("properties", {})),
                    "lighting": deepcopy(item.get("lighting")),
                    "enabled": item.get("enabled", True),
                    "start": item.get("start") or None,
                    "end": item.get("end") or None,
                    "annual": item.get("annual", False),
                    "minutes": item["minutes"],
                    "order": item.get("order", "ordered"),
                    "shows": list(item["shows"]),
                    "eligible": key in selection["eligible"],
                }
                for key, item in data["schedules"].items()
            },
            "current_schedule_id": selection["current"],
            "candidate_schedule_ids": selection["candidates"],
            "playback": self.playback(),
        }

    async def turn_on(
        self,
        resolved,
        *,
        everyday=False,
        stage=DEFAULT_STAGE,
        options=None,
        user=None,
        takeover=None,
        profile=None,
        schedule_id=None,
        automatic=None,
        manual=False,
        replace_show_id=None,
    ):
        """Select once per activation. A repeated automation cannot seize a manual session."""
        selection = self.selection()
        explicit = schedule_id is not None
        if not explicit:
            schedule_id = (None if everyday else selection["current"]) or selection[
                "default"
            ]
        preset = self.library.data["schedules"].get(schedule_id, {})
        if (
            explicit
            and schedule_id not in selection["eligible"]
            and not (user and manual)
        ):
            raise HomeAssistantError(
                "This schedule is disabled or outside its date range."
            )
        if explicit and not preset.get("lighting"):
            raise HomeAssistantError("Select a schedule with profiles.")
        settings = preset.get("lighting") or default_profiles(self.library.data)
        if stage is DEFAULT_STAGE:
            stage = settings["stages"][0]["id"]
        else:
            stage = resolve_stage(settings, stage)
            if stage is None:
                if user is not None:
                    raise HomeAssistantError("Choose a saved Everyday stage.")
                _LOGGER.warning("Ignored Studio start with an invalid Everyday stage")
                return
        if replace_show_id is not None:
            # Compare under the player lock. A late schedule signal must not
            # wake idle lights or supersede a different choice or a preview.
            active = self.session
            if (
                not everyday
                or not active
                or active.get("show_id") != replace_show_id
                or active["restoring"]
                or active["kind"] in PREVIEW_SECONDS
                or (active.get("temporary") or {}).get("idle")
            ):
                raise HomeAssistantError(
                    "Playback changed. The default schedule was not started."
                )
        if self.session and not takeover and replace_show_id is None:
            if explicit:
                raise HomeAssistantError(
                    "Studio is busy. Stop the active session first."
                )
            if self.session["kind"] in PREVIEW_SECONDS or self.session["restoring"]:
                raise HomeAssistantError(
                    "Studio is busy. Finish preview or restoration first."
                )
            return
        options = options or {}
        if automatic is None:
            automatic = not everyday
        conflict = not explicit and not everyday and len(selection["candidates"]) > 1
        if preset and "lighting" not in preset:
            await self.play_saved(
                "schedule",
                schedule_id,
                options,
                resolved,
                user=user,
                takeover=takeover,
                automatic=automatic,
                replace_active=replace_show_id is not None,
            )
            if conflict:
                self.notice = "Multiple schedules match. Playing the default."
            return
        profiles = settings["profiles"]
        if not profiles or not preset:
            if conflict:
                raise HomeAssistantError(
                    "Multiple schedules match. Configure Everyday or choose a schedule."
                )
            raise HomeAssistantError("No schedule matches. Configure Everyday first.")
        ordered = profile is None and settings["mode"] == "ordered"
        if profile is None:
            if settings["mode"] == "random":
                profile = random.randrange(len(profiles))
            elif ordered:
                cursor = await self.sequence.async_load() or {}
                legacy = cursor.get("next", 0) if schedule_id == "0" * 32 else 0
                profile = cursor.get(schedule_id, legacy) % len(profiles)
            else:
                profile = settings["selected"]
        if not 0 <= profile < len(profiles):
            raise HomeAssistantError("Select an everyday profile.")
        started = await self.play_stage(
            profile,
            stage,
            options,
            resolved,
            user=user,
            takeover=takeover,
            automatic=automatic,
            source=schedule_id,
            replace_active=replace_show_id is not None,
        )
        if not started:
            return
        if conflict:
            self.notice = "Multiple schedules match. Playing the default."
        if ordered:
            try:
                await self.sequence.async_save(
                    {**cursor, schedule_id: (profile + 1) % len(profiles)}
                )
            except OSError:
                self.notice = "Could not save the next everyday selection."

    async def set_stage(self, stage, resolved):
        """A phase signal never starts idle lights or interrupts a manual choice."""
        session = self.session
        if not session or session["restoring"] or session["user"] is not None:
            return
        active = session.get("everyday")
        if not active:
            return
        stage = resolve_stage(
            self.library.data["schedules"][session["source"]]["lighting"], stage
        )
        if stage is None:
            _LOGGER.warning("Ignored invalid Everyday stage")
            return
        if active["stage"] == stage:
            return
        await self.play_stage(
            active["index"],
            stage,
            session["options"],
            resolved,
            continuing=True,
            automatic=session.get("automatic", False),
            source=session["source"],
        )

    async def play_stage(
        self,
        index,
        stage,
        options,
        resolved,
        *,
        user=None,
        continuing=False,
        takeover=None,
        automatic=False,
        source,
        replace_active=False,
    ):
        profile = self.library.data["schedules"][source]["lighting"]["profiles"][index]
        step = profile["stages"][stage]
        if step.get("hold"):
            if user is not None:
                raise HomeAssistantError("Choose a stage with a show to play.")
            return False
        levels = stage_options(step, options)
        frame = plan(
            self.library.data,
            "show",
            step["show"],
            descriptions(resolved),
            require_online=user is not None,
            **levels,
        )[0]
        frame = schedule_frame(
            frame,
            schedule_controllers(
                self.library.data, source, index, descriptions(resolved)
            ),
        )
        temporary = None
        if continuing and self.session.get("temporary"):
            previous = self.session["temporary"]
            guard = previous.get("required_attribute")
            if (
                not guard
                or effective_properties(self.library.data, source, step["show"]).get(
                    guard
                )
                is True
            ):
                temporary = {**previous, "base": frame}
                frame = (
                    overlay_static(frame, previous["commands"])
                    if previous["overlay"]
                    else previous["commands"]
                )
        await self.apply(
            "show",
            frame,
            resolved,
            temporary=temporary,
            key=step["show"],
            options=options,
            user=user,
            continuing=continuing,
            everyday={"index": index, "name": profile["name"], "stage": stage},
            source=source,
            takeover=takeover,
            automatic=automatic,
            replace_active=replace_active,
        )
        return True

    async def start_override(
        self,
        resolved,
        show_id,
        seconds,
        *,
        allow_idle=False,
        required_attribute=None,
        preserve_unselected=False,
    ):
        """Hold one temporary frame. Renewals never capture the temporary frame as the base."""
        session = self.session
        if session and (session["restoring"] or session["kind"] in PREVIEW_SECONDS):
            return
        if session and session.get("temporary"):
            active = session["temporary"]
            if (
                active["show_id"] == show_id
                and active.get("required_attribute") == required_attribute
            ):
                expires = timestamp() + seconds
                await self.persist(
                    {
                        **session,
                        "due": expires,
                        "temporary": {**active, "expires": expires},
                    }
                )
                self.changed()
            return
        if not session and not allow_idle:
            return
        if session:
            if required_attribute:
                if self.playback()["properties"].get(required_attribute) is not True:
                    return
            elif session["user"] is not None:
                return
        show = self.library.data["shows"].get(show_id)
        if not show or not show.get("allow_direct", True):
            raise HomeAssistantError(
                "Choose a shared show with direct HA activation enabled."
            )
        commands = plan(
            self.library.data,
            "show",
            show_id,
            descriptions(resolved),
            require_online=False,
        )[0]
        active = {
            "show_id": show_id,
            "name": show["name"],
            "expires": timestamp() + seconds,
            "idle": session is None,
            "required_attribute": required_attribute,
            "overlay": preserve_unselected,
            "commands": commands,
        }
        if not session:
            await self.apply("show", commands, resolved, key=show_id, temporary=active)
            return
        base = intended_frames(session)
        active.update(
            base=base,
            remaining_seconds=max(1, session["due"] - timestamp())
            if session["due"]
            else None,
        )
        if preserve_unselected:
            commands = overlay_static(base, commands)
        await self.replace_frame(commands, resolved, temporary=active)

    async def replace_frame(
        self, commands, resolved, *, temporary=None, seconds=None, restart=False
    ):
        s = self.session
        await self.apply(
            s["kind"],
            commands,
            resolved,
            user=s["user"],
            key=s["key"],
            options=s["options"],
            index=s["index"],
            remaining=s.get("remaining"),
            everyday=s.get("everyday"),
            source=s.get("source"),
            automatic=s.get("automatic", False),
            continuing=True,
            temporary=temporary,
            seconds=seconds,
            restart=restart,
            preserve_base=not restart,
        )

    async def end_override(self, resolved, show_id=None):
        session = self.session
        if not session or session["restoring"]:
            return
        active = session.get("temporary")
        if not active or (show_id and active["show_id"] != show_id):
            return
        if active["idle"]:
            await self.finish(resolved)
            return
        await self.replace_frame(
            active["base"], resolved, seconds=active.get("remaining_seconds")
        )

    async def turn_off(self, resolved, *, allow_cloud_off=False):
        """Explicit switch Off may end manual lighting, never a preview or a foreign frame."""
        if not self.session:
            return
        if self.session["kind"] in PREVIEW_SECONDS or (
            self.session["restoring"] and not self.session["power_off"]
        ):
            raise HomeAssistantError(
                "Studio is busy. Finish preview or restoration first."
            )
        await self.persist({**self.session, "power_off": True, "restoring": True})
        await self.finish(resolved, allow_cloud_off=allow_cloud_off)
        if self.session:
            raise HomeAssistantError(
                "Shutdown pending. Studio will retry when controllers respond."
            )

    async def play_saved(
        self,
        kind,
        key,
        options,
        resolved,
        *,
        user=None,
        advance=False,
        manual=False,
        takeover=None,
        automatic=False,
        replace_active=False,
    ):
        data = await self.library.load()
        if kind == "schedule" and "lighting" in data["schedules"].get(key, {}):
            return await self.turn_on(
                resolved,
                schedule_id=key,
                user=user,
                takeover=takeover,
                options=options,
                automatic=automatic,
                manual=manual,
            )
        mark("compile")
        # Automated schedules may run on a subset. Each participating
        # controller still needs a fresh LAN snapshot, layout and match.
        frames = plan(
            data,
            kind,
            key,
            descriptions(resolved),
            require_online=not advance and (kind != "schedule" or user is not None),
            **options,
        )
        if (
            kind == "show"
            and user is None
            and not data["shows"][key].get("allow_direct", True)
        ):
            raise HomeAssistantError("Direct HA activation is disabled for this show.")
        if (
            kind == "schedule"
            and not advance
            and not (user and manual)
            and not eligible(data["schedules"][key], dt_util.now().date())
        ):
            raise HomeAssistantError(
                "This schedule is disabled or outside its date range."
            )
        preflight_frames(frames)
        index, remaining, seconds = 0, [], None
        if kind == "schedule":
            schedule = data["schedules"][key]
            index, remaining = next_member(schedule, self.session if advance else None)
            seconds = schedule["minutes"] * 60
            frames[index] = schedule_frame(
                frames[index], {device for frame in frames for device in frame}
            )
        await self.apply(
            kind,
            frames[index],
            resolved,
            user=user,
            key=key,
            options=options,
            index=index,
            remaining=remaining,
            seconds=seconds,
            continuing=advance,
            takeover=takeover,
            automatic=self.session.get("automatic", False) if advance else automatic,
            replace_active=replace_active,
        )

    async def apply(
        self,
        kind,
        commands,
        resolved,
        *,
        user=None,
        token=None,
        key=None,
        options=None,
        index=0,
        remaining=None,
        seconds=None,
        continuing=False,
        advance_blink=False,
        restart=False,
        preserve_base=False,
        temporary=None,
        everyday=None,
        source=None,
        takeover=None,
        automatic=False,
        replace_active=False,
    ):
        """Acquire every snapshot and journal old and new identities before sending."""
        if token is not None:
            self.verify_token(token, user)
            continuing = True
        if takeover:
            self.verify_token(takeover)
            if (
                user is None
                or self.session["kind"] in PREVIEW_SECONDS
                or self.session["restoring"]
            ):
                raise HomeAssistantError("Finish preview or restoration first.")
            continuing = True
        if replace_active:
            continuing = True
        if self.session and not continuing:
            raise HomeAssistantError(
                "Studio is busy. Stop the active session before starting another."
            )
        if continuing and (
            (self.session["kind"] != kind and not takeover and not replace_active)
            or self.session["restoring"]
            or (
                not takeover and commands.keys() != intended_frames(self.session).keys()
            )
        ):
            raise HomeAssistantError(
                "Stop before changing the controllers or playback mode."
            )
        if token and self.session["due"] <= timestamp():
            raise HomeAssistantError("This preview has expired.")
        seconds = PREVIEW_SECONDS.get(kind, seconds)
        due = timestamp() + seconds if seconds else None
        if advance_blink or restart:
            due = self.session["due"]
        if temporary:
            due = temporary["expires"]
        session = {
            "temporary": temporary,
            "kind": kind,
            "token": self.session["token"]
            if continuing and not takeover and not replace_active
            else uuid4().hex,
            "everyday": everyday,
            "source": key if kind == "schedule" else source,
            "automatic": automatic,
            "user": user,
            "key": key,
            "options": options,
            "index": index,
            "due": due,
            "restoring": False,
            # Only temporary lighting borrows the previous state. Ending a
            # normal show or schedule leaves its owned controllers off.
            "power_off": kind not in PREVIEW_SECONDS
            and not (temporary and temporary["idle"]),
            "claims": {},
        }
        if kind in ("show", "schedule"):
            item = self.library.data[f"{kind}s"][key]
            show_id = item["shows"][index] if kind == "schedule" else key
            session.update(
                name=item["name"],
                remaining=remaining,
                show_id=show_id,
                show_name=self.library.data["shows"][show_id]["name"],
                restart_id=uuid4().hex,
                properties=effective_properties(
                    self.library.data, session["source"], show_id
                ),
            )
            if preserve_base:
                # An override and its restoration reuse the captured lighting,
                # even when the saved show was edited during the override.
                for field in ("name", "show_name", "properties"):
                    session[field] = self.session[field]
        self.notice = None
        self.retry_delay = 30
        # Isolate transport failures only for unattended, multi-controller
        # schedules, stages and timed overrides. Keep interactive edits atomic.
        independent = (
            len(commands) > 1
            and user is None
            and not restart
            and (kind == "schedule" or everyday is not None or temporary is not None)
        )
        previous = self.session if continuing else None
        deferred = session["deferred"] = {}
        if previous and independent:
            for k, item in previous.get("deferred", {}).items():
                deferred[k] = {**item, "command": commands[k]}
                if k in previous["claims"]:
                    session["claims"][k] = previous["claims"][k]
        active = commands.keys() - deferred.keys()
        mark("preflight", targets=len(commands))
        async with AsyncExitStack() as stack:
            routes = [t.coordinator.local_host(t.device) for t in resolved.values()]
            for k in sorted(commands):
                target = resolved[k]
                route = target.coordinator.local_host(target.device)
                if route and routes.count(route) > 1:
                    raise HomeAssistantError(
                        "More than one entry points to this controller. Resolve duplicate entries first."
                    )
                preflight(commands[k])
                if k not in active:
                    continue
                with controller(k):
                    await stack.enter_async_context(
                        target.coordinator.studio_lock(target.device)
                    )

            # On a like-for-like handoff the original snapshots are already
            # durable. Record both possible frames before the ownership reads.
            # New targets, edits, overrides and previews keep the two-read path.
            handoff = (
                continuing
                and not deferred
                and kind in ("show", "schedule")
                and not restart
                and not temporary
                and not self.session.get("temporary")
                and commands.keys() == self.session["claims"].keys()
                and all(
                    claim["counts"] == resolved[k].details["counts"]
                    for k, claim in self.session["claims"].items()
                )
            )
            checked = {}
            if handoff:
                for k, claim in self.session["claims"].items():
                    session["claims"][k] = {
                        **claim,
                        "previous": claim["sent"],
                        "sent": expected_frame(claim["sent"], commands[k]),
                    }
                await self.write_journal(session)

            async def prepare(key, target):
                mark("snapshot")
                actual = await target.read_for_playback(
                    animated=bool(
                        commands[key].get("architectural", {}).get("zonePatterns")
                    )
                )
                if handoff:
                    checked[key] = monotonic()
                return actual

            try:
                observed = await run_controllers(
                    resolved, [k for k in commands if k in active], prepare
                )
                if kind == "preview":
                    for k, result in observed.items():
                        if isinstance(result, StudioUnavailable):
                            target = resolved[k]
                            if target.coordinator.preview_failed(target.device):
                                observed[k] = StudioUnavailable(
                                    f"{target.details['name']} — Checking the local connection. Retry Preview live when connected."
                                )
                can_wait = independent and any(
                    not isinstance(value, HomeAssistantError)
                    for value in observed.values()
                )
                for k, actual in observed.items():
                    if can_wait and isinstance(actual, StudioUnavailable):
                        active.remove(k)
                        deferred[k] = {
                            "command": commands[k],
                            "counts": resolved[k].details["counts"],
                        }
                        if previous and k in previous["claims"]:
                            session["claims"][k] = previous["claims"][k]
                        with controller(k):
                            mark("deferred")
                        continue
                    if isinstance(actual, HomeAssistantError):
                        raise actual
            except BaseException:
                if handoff:
                    await self.write_journal(self.session)
                raise
            for k, command in commands.items():
                if k not in active:
                    continue
                if temporary and temporary["idle"] and observed[k]["onState"]:
                    raise HomeAssistantError(
                        "Another source is controlling these lights."
                    )
                if continuing and k in self.session["claims"]:
                    claim = self.session["claims"][k]
                    if not matches_playback(observed[k], claim["sent"]):
                        mark("owner_changed")
                        await self.finish(resolved)
                        raise HomeAssistantError(
                            "Another writer changed playback. Studio stopped."
                        )
                    session["claims"][k] = {
                        **claim,
                        "previous": claim["sent"],
                        "sent": expected_frame(observed[k], command),
                    }
                else:
                    original = snapshot(observed[k])
                    preflight(original)
                    session["claims"][k] = {
                        "original": original,
                        "sent": expected_frame(observed[k], command),
                        "counts": resolved[k].details["counts"].copy(),
                    }
            if restart and due is not None and due <= timestamp():
                raise HomeAssistantError("The schedule has reached its next show.")
            if takeover:
                # Release controllers omitted by the new show. A failed handoff must
                # retain their old claims for recovery before any new write.
                for k, claim in self.session["claims"].items():
                    if k in commands:
                        continue
                    if k not in resolved:
                        raise HomeAssistantError(
                            "A previous controller is unavailable."
                        )
                    target = resolved[k]
                    async with target.coordinator.studio_lock(target.device):
                        actual = await target.read()
                        if matches_playback(actual, claim["sent"]):
                            await target.coordinator.async_check_studio_layout(
                                target.device, claim["counts"], animated=False
                            )
                            await target.write(actual, {"onState": False})
            if handoff and not deferred:
                self.session = session
                self.arm()
            else:
                await self.persist(session)

            async def send(key, target):
                await target.write(
                    observed[key], commands[key], checked_at=checked.get(key)
                )

            try:
                results = await run_controllers(
                    resolved, [k for k in commands if k in active], send
                )
            except asyncio.CancelledError:
                await self.finish(resolved, rollback=not continuing)
                raise
            # Once Off was verified, switching the prior design back on is a
            # new external action, including when its identity is unchanged.
            released_design = False
            for k, result in results.items():
                if result is None and not commands[k]["onState"]:
                    prior = session["claims"][k].pop("previous", None)
                    if prior and prior["onState"]:
                        released_design = True
            failures = [key for key in results if results[key] is not None]
            if (
                independent
                and failures
                and len(failures) < len(results)
                and all(isinstance(results[k], StudioUnavailable) for k in failures)
            ):
                for k in failures:
                    # Keep both possible identities until a new read resolves
                    # the uncertain write. Never immediately replay the POST.
                    deferred[k] = {
                        "command": commands[k],
                        "counts": resolved[k].details["counts"],
                        "uncertain": True,
                    }
                    with controller(k):
                        mark("deferred_write")
                await self.persist(session)
                failures = []
            elif released_design and not failures:
                # A restart must respect the same change of owner as a live rotation.
                await self.write_journal(session)
            if failures:
                for key in failures:
                    if isinstance(results[key], StudioPartialStart):
                        self.session["claims"][key]["partial"] = results[key].playback
                mark("compensate")
                await self.finish(resolved, rollback=not continuing)
                failed = failures[0]
                err = results[failed]
                name = resolved[failed].details["name"]
                raise HomeAssistantError(f"{name} — {err}") from err
            if kind == "preview":
                for k in commands:
                    resolved[k].coordinator.set_preview(resolved[k].device, True)
            self.changed()

    async def finish(self, resolved, *, rollback=False, allow_cloud_off=False):
        """End a session only on controllers that still match our last write."""
        session = deepcopy(self.session)
        if rollback:
            # A failed initial start must undo partial writes, even on retry.
            session["power_off"] = False
        session["restoring"] = True
        session.pop("deferred", None)
        # Cleanup must still run if the disk fills after a successful Apply.
        # An older journal is always interpreted as recovery on startup.
        self.session = session
        self.arm()
        claims = session["claims"]
        power_off = session["power_off"]
        mark("restore", targets=len(claims))

        async def finish_one(key, target):
            claim = claims[key]
            actual = await target.coordinator.async_studio_restore(
                target.device,
                claim,
                power_off=power_off,
                allow_cloud_off=allow_cloud_off,
            )
            if actual is None:
                mark("powered_off" if power_off else "restored")
            elif power_off and not actual["onState"]:
                mark("already_off")
            elif power_off or not matches_playback(actual, claim["original"]):
                mark("owner_changed")
                self.notice = "Playback changed outside Studio. The newer setting was left in place."
            else:
                mark("already_restored")

        results = await run_controllers(
            resolved, [k for k in claims if k in resolved], finish_one
        )
        pending = {k: v for k, v in claims.items() if k not in results or results[k]}
        if session["kind"] == "preview":
            for k, result in results.items():
                target = resolved[k]
                if isinstance(result, StudioUnavailable):
                    target.coordinator.preview_failed(target.device)
                elif not result:
                    target.coordinator.set_preview(target.device, False)
        if pending:
            outcome("restore_pending")
        if pending and len(pending) != len(session["claims"]):
            _LOGGER.warning(
                "Some Studio controllers are still waiting for safe cleanup"
            )
        try:
            await self.persist({**session, "claims": pending} if pending else None)
        except HomeAssistantError:
            self.notice = "Could not clear the recovery record. Check HA storage."
            self.arm()
        self.changed()


PLAYER = HassKey[StudioPlayer]("gemstone_lights.studio_player")
