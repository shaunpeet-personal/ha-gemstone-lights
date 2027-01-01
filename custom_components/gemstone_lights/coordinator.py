"""Data coordinator for Gemstone Lights.

State and commands use the controller's local HTTP API. Optional account mode
adds cloud discovery, catalog import and fallback; local-only mode makes no
cloud requests. User-owned content is persisted independently in Home Assistant.
"""

from __future__ import annotations

import asyncio
import logging
import uuid
from collections.abc import Callable
from contextlib import asynccontextmanager
from copy import deepcopy
from datetime import datetime, timedelta
from time import monotonic
from typing import Any

from homeassistant.components.bluetooth import async_ble_device_from_address
from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant
from homeassistant.exceptions import ConfigEntryAuthFailed, HomeAssistantError
from homeassistant.helpers.aiohttp_client import async_create_clientsession
from homeassistant.helpers.event import async_call_later
from homeassistant.helpers.update_coordinator import DataUpdateCoordinator, UpdateFailed
from homeassistant.util import dt as dt_util

from .api import GemstoneApi, GemstoneAuthError, GemstoneError
from .bluetooth_api import GemstoneBluetoothApi, GemstoneBluetoothCommandError
from .catalog import LocalCatalog
from .commands import serialized
from .const import (
    CATALOG_REFRESH_INTERVAL,
    CONF_LOCAL_DEVICE,
    DATA_DESIGNS,
    DATA_DEVICES,
    DATA_INFO,
    DATA_LOCAL,
    DATA_PATTERNS,
    DATA_SETTINGS,
    DATA_STATE,
    DEFAULT_SCAN_INTERVAL,
    DEFAULT_SPEED,
    DOMAIN,
    EFFECT_SOLID,
    LIBRARY_REFRESH_INTERVAL,
    LOCAL_RETRY_BACKOFF,
    LOCAL_WRITE_GAP,
)
from .geometry import decode_lights
from .local_api import (
    GemstoneLocalApi,
    GemstoneLocalError,
    GemstoneLocalServerError,
    GemstoneLocalTimeout,
)
from .playback import timer_has_no_content
from .recovery import RecoveryPolicy
from .state import encode_cloud_design, matches_playback, same_content, scale_color
from .storage import GemstoneStore
from .studio_model import require_animation_firmware
from .studio_timings import PollHistory, elapsed, http_trace, mark, measure

_LOGGER = logging.getLogger(__name__)
_COMMAND_SETTLE_SECONDS = 5
_SETTINGS_RETRY_MIN = timedelta(minutes=1)
_SETTINGS_RETRY_MAX = timedelta(minutes=15)
_POLL_GRACE_SECONDS = 0.45
_REBOOT_GRACE = timedelta(seconds=90)
# Studio can retry a missed read or verify an uncertain write directly.
# Other HA actions keep their normal transport and cloud fallback deadlines.
_STUDIO_SETTINGS_TIMEOUT = 0.75
_STUDIO_STATE_TIMEOUT = 1.2
_STUDIO_ACK_TIMEOUT = 1.5


class _PollYielded(Exception):
    """An interactive command took priority over a background LAN read."""


class StudioUnavailable(HomeAssistantError):
    """A LAN transaction failed without establishing a change of ownership."""


class StudioPartialStart(HomeAssistantError):
    """A confirmed power change left the old design playing after a Studio POST."""

    def __init__(self, playback):
        self.playback = playback
        super().__init__("The controller powered on without starting the design.")


class GemstoneCoordinator(DataUpdateCoordinator[dict[str, Any]]):
    """Poll controller state and cache the design/pattern catalog."""

    def __init__(
        self,
        hass: HomeAssistant,
        entry: ConfigEntry,
        api: GemstoneApi | None,
        *,
        bluetooth_address: str | None = None,
        host_override: str | None = None,
        host_device_id: str | None = None,
        prefer_local: bool = True,
        enable_local: bool = False,
        enable_library: bool = True,
        auto_recovery: bool = False,
        fast_preview_recovery: bool = False,
        recovery_delay_minutes: int = 10,
        recovery_cooldown_minutes: int = 360,
    ) -> None:
        """Initialise the coordinator."""
        super().__init__(
            hass,
            _LOGGER,
            name=DOMAIN,
            update_interval=DEFAULT_SCAN_INTERVAL,
            config_entry=entry,
        )
        self._lan_session = async_create_clientsession(
            hass, trace_configs=[http_trace()]
        )
        self.api = api
        self.recovery = RecoveryPolicy()
        self._auto_recovery = auto_recovery and api is not None
        self._fast_preview = self._auto_recovery and fast_preview_recovery
        self._previewing: set[str] = set()
        self._preview_checks: dict[str, Callable[[], None]] = {}
        self._recovery_delay = max(5, recovery_delay_minutes) * 60
        self._recovery_cooldown = max(15, recovery_cooldown_minutes) * 60
        self.catalog = LocalCatalog(self)
        self._bluetooth_address = bluetooth_address
        self._host_override = host_override
        self._host_device_id = host_device_id
        self._prefer_local = prefer_local or api is None or bool(bluetooth_address)
        self._enable_local = enable_local and api is not None
        self._enable_library = enable_library and api is not None
        self._enable_attempted: set[str] = set()
        self._enable_retry_after: dict[str, datetime] = {}
        self._known_devices: list[dict[str, Any]] = []
        self._discovery_next: datetime | None = None
        self._cloud_available = api is not None
        self._reauth_started = False
        self._store = GemstoneStore(hass, 1, f"{DOMAIN}.{entry.entry_id}")
        self._cache_lock = asyncio.Lock()
        self._saved_cache: dict[str, Any] | None = None

        # Gemstone's official pattern library, keyed by folder id.
        self._library_folders: dict[str, dict[str, Any]] = {}
        self._library: dict[str, list[dict[str, Any]]] = {}
        self._library_refreshed: datetime | None = None
        self._selected_folder: dict[str, str] = {}

        self._device_ids: list[str] = []
        self._designs: dict[str, list[dict[str, Any]]] = {}
        self._patterns: list[dict[str, Any]] = []
        self._zones: dict[str, list[dict[str, Any]]] = {}
        self._catalog_refreshed: datetime | None = None
        self._catalog_retry_after: datetime | None = None
        self._library_retry_after: datetime | None = None
        self._speeds: dict[str, int] = {}

        # The controller drops writes that arrive too close together.
        self._write_locks: dict[str, asyncio.Lock] = {}
        self._write_owners: dict[str, asyncio.Task] = {}
        self._poll_reads: dict[str, tuple[str, asyncio.Timeout]] = {}
        self._poll_history: dict[str, PollHistory] = {}
        self._explicit_refreshes: set[asyncio.Task] = set()
        self._settings_source: dict[str, tuple] = {}
        self._settings_retry: dict[str, tuple[datetime, timedelta]] = {}
        self._last_write: dict[str, float] = {}
        self._pending_states: dict[str, tuple[float, dict[str, Any]]] = {}
        self._state_aliases: dict[str, dict[str, Any]] = {}
        self._state_versions: dict[str, int] = {}
        self._refresh_cancel = None
        self._local: dict[str, GemstoneLocalApi | GemstoneBluetoothApi] = {}
        self._local_ok: dict[str, bool] = {}
        # Don't retry a controller we can't reach on every single poll.
        self._local_retry_after: dict[str, datetime] = {}
        self._early_retry: dict[str, Callable[[], None]] = {}
        self._settings: dict[str, dict[str, Any]] = {}

    async def _async_setup(self) -> None:
        """Restore discovery before attempting any cloud authentication."""
        cached = await self._store.async_load()
        if not isinstance(cached, dict):
            if CONF_LOCAL_DEVICE not in self.config_entry.data:
                return
            cached = {"devices": [self.config_entry.data[CONF_LOCAL_DEVICE]]}
        self.catalog.restore(cached.get("local_catalog"))
        self.recovery.restore(cached.get("recovery"))
        devices = cached.get("devices", [])
        if not isinstance(devices, list) or any(
            not isinstance(d, dict) or not d.get("id") for d in devices
        ):
            return
        self._known_devices = devices
        self._device_ids = [d["id"] for d in devices]
        for key in (
            "zones",
            "designs",
            "library",
            "library_folders",
            "speeds",
            "selected_folder",
            "state_aliases",
        ):
            if isinstance(cached.get(key), dict):
                setattr(self, f"_{key}", cached[key])
        if isinstance(cached.get("patterns"), list):
            self._patterns = cached["patterns"]
        if devices:
            # The first refresh can complete locally, even if Cognito is down.
            self._discovery_next = dt_util.utcnow() + DEFAULT_SCAN_INTERVAL
            self._catalog_refreshed = dt_util.utcnow()
            self._library_refreshed = dt_util.utcnow()

    async def _async_save_cache(self) -> None:
        """Persist discovery and catalogs, never passwords or session tokens."""
        async with self._cache_lock:
            await self._async_write_cache()

    async def _async_write_cache(self) -> None:
        """Write a fresh snapshot while holding the shared cache lock."""
        devices = []
        for device in self._known_devices:
            info = {
                k: device[k]
                for k in ("id", "name", "online", "firmware")
                if k in device
            }
            hub = device.get("hub") or {}
            info["hub"] = {
                k: hub[k]
                for k in (
                    "localIp",
                    "tcpEnabled",
                    "pixelCount",
                    "outputNames",
                    "rgbwSequence",
                )
                if k in hub
            }
            devices.append(info)
        cached = deepcopy(
            {
                "devices": devices,
                "local_catalog": self.catalog.data,
                "recovery": self.recovery.history,
                "zones": self._zones,
                "designs": self._designs,
                "patterns": self._patterns,
                "library": self._library,
                "library_folders": self._library_folders,
                "speeds": self._speeds,
                "selected_folder": self._selected_folder,
                "state_aliases": self._state_aliases,
            }
        )
        if cached != self._saved_cache:
            await self._store.async_save(cached)
            self._saved_cache = cached

    # -- basics -------------------------------------------------------------

    @asynccontextmanager
    async def _device_lock(self, device_id: str):
        """Serialize each device while allowing nested commands in the same task."""
        task = asyncio.current_task()
        if self._write_owners.get(device_id) is task:
            yield
            return
        lock = self._write_locks.setdefault(device_id, asyncio.Lock())
        async with lock:
            self._write_owners[device_id] = task
            try:
                yield
            finally:
                self._write_owners.pop(device_id, None)

    async def async_shutdown(self) -> None:
        """Cancel delayed command refreshes on unload."""
        if self._refresh_cancel:
            self._refresh_cancel()
            self._refresh_cancel = None
        for cancel in self._early_retry.values():
            cancel()
        self._early_retry.clear()
        for cancel in self._preview_checks.values():
            cancel()
        self._preview_checks.clear()
        self._previewing.clear()
        await super().async_shutdown()

    def _publish_command(
        self,
        device_id: str,
        state: dict[str, Any],
        wire_state: dict[str, Any] | None = None,
        *,
        verified: bool = False,
    ) -> None:
        """Only optimistic commands need echo protection and a delayed refresh."""
        self._state_versions[device_id] = self._state_versions.get(device_id, 0) + 1
        if verified:
            # Studio has read the actual frame under the controller lock.
            # A later app change should be visible on the very next poll.
            self._pending_states.pop(device_id, None)
            self._state_aliases.pop(device_id, None)
        else:
            self._pending_states[device_id] = (
                monotonic() + _COMMAND_SETTLE_SECONDS,
                deepcopy(state),
            )
            self._state_aliases[device_id] = {
                "logical": deepcopy(state),
                "wire": deepcopy(wire_state or state),
            }
        data = dict(self.data or {})
        records = dict(data.get(DATA_DEVICES, {}))
        records[device_id] = {
            **records.get(device_id, {}),
            DATA_STATE: deepcopy(state),
            "timer_playlist": None,
            "available": True,
        }
        data[DATA_DEVICES] = records
        self.async_set_updated_data(data)
        if verified:
            # Do not cancel or postpone another controller's outstanding check.
            if self._refresh_cancel and not self._pending_states:
                self._refresh_cancel()
                self._refresh_cancel = None
            return
        if self._refresh_cancel:
            self._refresh_cancel()

        async def refresh(_now):
            self._refresh_cancel = None
            await self.async_request_refresh()

        # Read hardware after optimistic state protection expires; an earlier
        # refresh would merely republish the requested state, hiding mismatches.
        self._refresh_cancel = async_call_later(
            self.hass, _COMMAND_SETTLE_SECONDS + 0.1, refresh
        )

    def _local_failed(
        self, device_id: str, error: GemstoneLocalError, backoff: timedelta
    ) -> None:
        """Give a previously healthy LAN route one early retry before backoff."""
        early = isinstance(
            error, (GemstoneLocalTimeout, GemstoneLocalServerError)
        ) and self.is_local(device_id)
        self._local_ok[device_id] = False
        if not early:
            self._local_retry_after[device_id] = dt_util.utcnow() + backoff
            return

        retry_at = dt_util.utcnow() + timedelta(seconds=_COMMAND_SETTLE_SECONDS)
        self._local_retry_after[device_id] = retry_at
        if cancel := self._early_retry.pop(device_id, None):
            cancel()

        async def retry(_now):
            self._early_retry.pop(device_id, None)
            # An ordinary refresh, a reboot or another failure may already
            # have cleared or replaced this deadline.
            if self._local_retry_after.get(device_id) == retry_at:
                await self.async_request_refresh()

        # The account-wide post-command refresh normally gets here first.
        # Other controllers can postpone it while the user is editing a show.
        self._early_retry[device_id] = async_call_later(
            self.hass, _COMMAND_SETTLE_SECONDS + 1, retry
        )

    @property
    def device_ids(self) -> list[str]:
        """Return the known controller ids."""
        return self._device_ids

    def zones(self, device_id: str) -> list[dict[str, Any]]:
        """Return the zones configured on a controller."""
        return self.catalog.merge("zone", device_id, self._zones.get(device_id, []))

    def device_info_raw(self, device_id: str) -> dict[str, Any]:
        """Return the raw controller record from the cloud."""
        return (
            (self.data or {})
            .get(DATA_DEVICES, {})
            .get(device_id, {})
            .get(DATA_INFO, {})
        )

    def device_state(self, device_id: str) -> dict[str, Any]:
        """Return the controller's currently-playing state."""
        return (
            (self.data or {})
            .get(DATA_DEVICES, {})
            .get(device_id, {})
            .get(DATA_STATE, {})
        )

    def playing_playlist(self, device_id: str) -> dict[str, Any]:
        """Return playlist metadata for the sensor, separate from command state."""
        record = (self.data or {}).get(DATA_DEVICES, {}).get(device_id, {})
        return (
            record.get(DATA_STATE, {}).get("playlist")
            or record.get("timer_playlist")
            or {}
        )

    def designs(self, device_id: str) -> list[dict[str, Any]]:
        """Return saved designs for a controller."""
        return self.catalog.merge(
            "design",
            device_id,
            (self.data or {}).get(DATA_DESIGNS, {}).get(device_id, []),
        )

    def patterns(self) -> list[dict[str, Any]]:
        """Return the account's patterns."""
        return self.catalog.merge(
            "pattern", None, (self.data or {}).get(DATA_PATTERNS, [])
        )

    def settings(self, device_id: str) -> dict[str, Any]:
        """Return hub settings read locally (empty when cloud-only)."""
        return self._settings.get(device_id, {})

    def is_local(self, device_id: str) -> bool:
        """Return True when this controller is being driven without cloud commands."""
        return bool(self._local_ok.get(device_id))

    def local_host(self, device_id: str) -> str | None:
        """Return the controller's local address, if known."""
        client = self._local.get(device_id)
        return client.host if isinstance(client, GemstoneLocalApi) else None

    def bluetooth_address(self, device_id: str) -> str | None:
        """Return the explicitly selected Bluetooth address for this controller."""
        if self._host_device_id == device_id or (
            not self._host_device_id and self._device_ids == [device_id]
        ):
            return self._bluetooth_address or None
        return None

    def control_transport(self, device_id: str) -> str:
        """Report the transport actually used for successful state reads."""
        if not self.is_local(device_id):
            return "cloud"
        return (
            "bluetooth"
            if isinstance(self._local.get(device_id), GemstoneBluetoothApi)
            else "local"
        )

    # -- transport ----------------------------------------------------------

    def recovery_details(self, device_id: str) -> dict[str, Any]:
        """Explain automatic recovery without making network requests."""
        now = dt_util.utcnow().timestamp()
        history = self.recovery.history.get(device_id, {})
        failure = self.recovery.failures.get(device_id)
        last_attempt = history.get("last_attempt")
        cooldown_until = (
            last_attempt + self._recovery_cooldown if last_attempt is not None else None
        )
        info = self.device_info_raw(device_id)
        if self.api is None:
            status = "local_only"
        elif not self._auto_recovery:
            status = "disabled"
        elif not self._prefer_local:
            status = "local_not_preferred"
        elif self.bluetooth_address(device_id):
            status = "bluetooth"
        elif self.is_local(device_id):
            status = "local_available"
        elif (info.get("hub") or {}).get("tcpEnabled") is False:
            status = "local_commands_disabled"
        elif self._reauth_started or not self._cloud_available:
            status = "cloud_unavailable"
        else:
            status = self.recovery.status(
                device_id, now, self._recovery_delay, self._recovery_cooldown
            )

        def timestamp(value: float | None) -> str | None:
            if value is None:
                return None
            try:
                return dt_util.utc_from_timestamp(value).isoformat()
            except ValueError, OverflowError, OSError:
                return None

        return {
            "recovery_status": status,
            "recovery_last_attempt": timestamp(last_attempt),
            "recovery_cooldown_until": timestamp(cooldown_until),
            "recovery_failure_since": timestamp(failure[1] if failure else None),
            "recovery_failed_probes": failure[2] if failure else 0,
        }

    @serialized
    async def async_rearm_recovery(self, device_id: str) -> None:
        """Reset the outage limit while retaining cooldown and requiring fresh probes."""
        if device_id not in self._device_ids:
            raise GemstoneError("Unknown Gemstone controller")
        try:
            await self._async_save_recovery(device_id)
        except OSError as err:
            raise GemstoneError(
                "Could not persist recovery re-arm; recovery limits unchanged"
            ) from err
        self.async_update_listeners()
        _LOGGER.info(
            "Gemstone %s: LAN recovery re-armed; cooldown preserved and fresh failed probes required",
            device_id,
        )

    async def _async_save_recovery(
        self, device_id: str, *, attempt_at: float | None = None
    ) -> None:
        """Commit a reservation or explicit re-arm without leaking provisional state."""
        async with self._cache_lock:
            previous = deepcopy(self.recovery.history.get(device_id))
            failure = self.recovery.failures.get(device_id)
            if attempt_at is None:
                self.recovery.rearm(device_id)
            else:
                self.recovery.reserve(device_id, attempt_at)
            try:
                await self._async_write_cache()
            except OSError:
                if previous is None:
                    self.recovery.history.pop(device_id, None)
                else:
                    self.recovery.history[device_id] = previous
                if failure is None:
                    self.recovery.failures.pop(device_id, None)
                else:
                    self.recovery.failures[device_id] = failure
                raise

    def _pinned_host(self, device_id: str) -> str | None:
        """Limit a manually supplied address to its own controller."""
        if self._host_device_id == device_id or (
            not self._host_device_id and self._device_ids == [device_id]
        ):
            return self._host_override
        return None

    def poll_diagnostics(self, device_id):
        """Return recent LAN read metadata without performing any I/O."""
        history = self._poll_history.get(device_id) or PollHistory()
        return {
            **history.snapshot(),
            "policy": {
                "enabled": self._auto_recovery,
                "fast_preview": self._fast_preview,
                "delay_minutes": self._recovery_delay // 60,
                "cooldown_minutes": self._recovery_cooldown // 60,
                **self.recovery_details(device_id),
            },
        }

    def _recovery_event(self, device_id, event, **fields):
        """Capture decisions separately from the busy read log. Omit addresses and payloads."""
        history = self._poll_history.setdefault(device_id, PollHistory())
        retry = self._local_retry_after.get(device_id)
        history.recovery.appendleft(
            {
                "started": dt_util.utcnow().isoformat(timespec="milliseconds"),
                "event": event,
                "retry_at": retry.isoformat() if retry else None,
                **self.recovery_details(device_id),
                **fields,
            }
        )

    @asynccontextmanager
    async def _poll_read(self, device_id, client, step):
        """Give a healthy in-flight GET a chance to finish before a Studio write."""
        if not isinstance(client, GemstoneLocalApi):
            yield
            return
        history = self._poll_history.setdefault(device_id, PollHistory())
        with history.record(step) as event:
            if device_id not in (self.data or {}).get(DATA_DEVICES, {}):
                yield event
                return
            deadline = asyncio.timeout(None)
            try:
                async with deadline:
                    self._poll_reads[device_id] = (step, deadline)
                    try:
                        yield event
                    finally:
                        self._poll_reads.pop(device_id, None)
            except TimeoutError as err:
                if not deadline.expired():
                    raise
                event["yielded"] = True
                raise _PollYielded from err
            except GemstoneLocalError as err:
                if deadline.when() is None:
                    raise
                # A waiting Studio action has its own fresh checks. Don't start
                # a cloud request under its lock if this background read failed.
                event["error"] = type(err).__name__
                raise _PollYielded from err
            if deadline.when() is not None:
                event["finished_for_studio"] = True
                raise _PollYielded

    @asynccontextmanager
    async def studio_lock(self, device_id: str):
        """Yield only a polling GET. Always wait for the actual device lock."""
        start = monotonic()
        event = mark("device_lock")
        if poll := self._poll_reads.get(device_id):
            step, deadline = poll
            if not deadline.expired() and deadline.when() is None:
                mark("poll_yield", kind=step)
                deadline.reschedule(
                    asyncio.get_running_loop().time() + _POLL_GRACE_SECONDS
                )
        async with self._device_lock(device_id):
            if event is not None:
                event["ms"] = elapsed(start)
            yield

    @asynccontextmanager
    async def studio_worker(self, device_id, parent):
        """Lend a held lock to exactly one joined worker for this controller."""
        if self._write_owners.get(device_id) is not parent:
            # Independent restores have no enclosing Studio transaction.
            async with self.studio_lock(device_id):
                yield
            return
        self._write_owners[device_id] = asyncio.current_task()
        try:
            yield
        finally:
            self._write_owners[device_id] = parent

    async def async_refresh_native_zones(self, device_id: str) -> None:
        """Read just this controller's app zones without polling or operating lights."""
        if not self.api or self._reauth_started:
            raise HomeAssistantError("Checking app zones requires a Gemstone account.")
        previous = self._zones.get(device_id)
        try:
            zones = await self.api.async_get_zones(device_id)
        except GemstoneError as err:
            self._handle_cloud_error(err)
            raise HomeAssistantError(
                "Could not check Gemstone zones. The last known list is unchanged."
            ) from err
        if not isinstance(zones, list) or any(not isinstance(z, dict) for z in zones):
            raise HomeAssistantError("Could not read the Gemstone zone list.")
        if (
            device_id not in self._device_ids
            or self._zones.get(device_id) is not previous
        ):
            raise HomeAssistantError("The controller catalog changed. Check again.")
        self._zones[device_id] = zones
        try:
            await self._async_save_cache()
        except OSError as err:
            if self._zones.get(device_id) is zones:
                if previous is None:
                    self._zones.pop(device_id)
                else:
                    self._zones[device_id] = previous
            raise HomeAssistantError("Could not cache the Gemstone zones.") from err
        self.async_update_listeners()

    def native_zone_pixels(self, device_id: str) -> dict[str, tuple[int, ...]]:
        """Exclude local overrides and unconfirmed zone geometry."""
        native = self._zone_pixels(
            [
                zone
                for zone in self._zones.get(device_id, [])
                if zone.get("confirmed") is not False
            ]
        )
        return {
            key: pixels
            for key, pixels in self.zone_pixels(device_id).items()
            if not key.startswith("ha:") and native.get(key) == pixels
        }

    def _studio_client(self, device_id: str) -> GemstoneLocalApi:
        """Require a current, permitted endpoint even for the first settings read."""
        client = self._local.get(device_id)
        info = next((d for d in self._known_devices if d.get("id") == device_id), {})
        hub = info.get("hub") or {}
        pinned = self._pinned_host(device_id)
        if (
            not self._prefer_local
            or not isinstance(client, GemstoneLocalApi)
            or not info
            or client.host != (pinned or hub.get("localIp"))
            or (not pinned and hub.get("tcpEnabled") is False)
        ):
            raise HomeAssistantError("No active LAN endpoint for this controller")

        last_reboot = self.recovery.history.get(device_id, {}).get("last_attempt")
        cutoff = (dt_util.utcnow() - _REBOOT_GRACE).timestamp()
        if last_reboot is not None and last_reboot > cutoff:
            raise StudioUnavailable("Wait for the controller to finish restarting")
        return client

    def studio_can_retry(self, device_id):
        """Allow an interactive check of a configured endpoint during backoff."""
        if device_id not in self._local_retry_after:
            return False
        try:
            self._studio_client(device_id)
        except HomeAssistantError:
            return False
        return True

    def set_preview(self, device_id, active):
        """Track only live show previews. Ending one releases its fast checks."""
        if active:
            self._previewing.add(device_id)
        else:
            self._previewing.discard(device_id)
            self._cancel_preview_check(device_id)

    def _cancel_preview_check(self, device_id):
        if cancel := self._preview_checks.pop(device_id, None):
            cancel()

    def preview_failed(self, device_id):
        """Check just the failed hub. Never queue a delayed playback command."""
        if not self._fast_preview:
            return False
        if device_id in self._preview_checks:
            return True
        try:
            client = self._studio_client(device_id)
        except HomeAssistantError:
            return False
        started = dt_util.utcnow()
        failures = 0
        first_failure = None
        cancel = None
        self._recovery_event(device_id, "preview_checks_started")

        def schedule(delay):
            nonlocal cancel
            cancel = async_call_later(self.hass, delay, check)
            self._preview_checks[device_id] = cancel

        async def check(_now):
            nonlocal failures, first_failure
            async with self._device_lock(device_id):
                if self._preview_checks.get(device_id) is not cancel:
                    return
                # A normal poll, Stop, reboot or an unload may clear this
                # window while the callback is waiting on the device lock.
                try:
                    if self._studio_client(device_id) is not client:
                        self._cancel_preview_check(device_id)
                        return
                    async with self._poll_read(device_id, client, "preview_probe"):
                        await client.async_get_state(timeout=2)
                except _PollYielded:
                    # A competing interactive command takes priority.
                    if self._preview_checks.get(device_id) is cancel:
                        self._cancel_preview_check(device_id)
                    return
                except GemstoneLocalError as err:
                    first_failure = first_failure or dt_util.utcnow()
                    failures += 1
                    self.recovery.failed(
                        device_id, client.host, dt_util.utcnow().timestamp()
                    )
                    self._recovery_event(
                        device_id,
                        "preview_probe_failed",
                        probes=failures,
                        error=type(err).__name__,
                    )
                except HomeAssistantError:
                    self._cancel_preview_check(device_id)
                    return
                else:
                    self._cancel_preview_check(device_id)
                    self._studio_recovered(device_id, client)
                    self._recovery_event(device_id, "preview_probe_ok")
                    return
                if self._preview_checks.get(device_id) is not cancel:
                    return
                age = (dt_util.utcnow() - started).total_seconds()
                if age > 60:
                    self._cancel_preview_check(device_id)
                elif failures >= 3 and dt_util.utcnow() - first_failure >= timedelta(
                    seconds=30
                ):
                    self._cancel_preview_check(device_id)
                    await self._async_recover_lan(device_id, client.host, preview=True)
                else:
                    schedule(10)

        schedule(0)
        return True

    def _studio_recovered(self, device_id, client):
        """Retire only the failed route that just answered a Studio read."""
        if self._studio_client(device_id) is not client:
            raise HomeAssistantError(
                "Controller changed during playback. Refresh first."
            )
        self._cancel_preview_check(device_id)
        if self.is_local(device_id):
            self.recovery.recovered(device_id)
            return
        self._local_ok[device_id] = True
        self._local_retry_after.pop(device_id, None)
        self._recovery_event(device_id, "lan_restored", source="studio")
        if cancel := self._early_retry.pop(device_id, None):
            cancel()
        self.recovery.recovered(device_id)
        mark("lan_recovered")
        data = dict(self.data)
        records = dict(data[DATA_DEVICES])
        records[device_id] = {**records[device_id], DATA_LOCAL: True, "available": True}
        data[DATA_DEVICES] = records
        self._state_versions[device_id] = self._state_versions.get(device_id, 0) + 1
        self.async_set_updated_data(data)

    @serialized
    async def async_read_local_playback(
        self, device_id: str, *, retry=False
    ) -> dict[str, Any]:
        """Keep diagnostic snapshots read-only. Studio transactions can recover LAN."""
        client = self._studio_client(device_id)
        try:
            observed = await client.async_get_state(
                timeout=_STUDIO_STATE_TIMEOUT if retry else None
            )
        except GemstoneLocalError as err:
            if not retry or not isinstance(err, GemstoneLocalTimeout):
                raise StudioUnavailable("Could not read current LAN playback") from err
            mark("retry_state")
            try:
                observed = await client.async_get_state(timeout=2)
            except GemstoneLocalError as second:
                raise StudioUnavailable(
                    "Could not read current LAN playback"
                ) from second
        if retry:
            self._studio_recovered(device_id, client)
        return observed

    @serialized
    async def async_check_studio_layout(self, device_id, counts, *, animated):
        """Check current hub settings under the same lock as the fresh snapshot."""
        client = self._studio_client(device_id)
        try:
            settings = await client.async_get_settings(timeout=_STUDIO_SETTINGS_TIMEOUT)
        except GemstoneLocalError as err:
            # Retry a dropped read immediately. Give an explicit error a short
            # pause. A mismatching layout is never retried or taken from cache.
            try:
                mark("retry_settings")
                if not isinstance(err, GemstoneLocalTimeout):
                    await asyncio.sleep(0.2)
                settings = await client.async_get_settings(timeout=2)
            except GemstoneLocalError:
                raise StudioUnavailable(
                    "Cannot verify controller outputs over LAN. Check the connection."
                ) from None
        if animated:
            require_animation_firmware(settings.get("firmware"))
        if settings.get("pixelCount") != counts:
            mark("layout_changed")
            raise HomeAssistantError(
                "Controller outputs changed. Refresh before applying."
            )
        # Only a verified layout can replace the cached one. A rejected
        # handoff must leave the current show's restoration path intact.
        self._remember_settings(device_id, settings)

    def _studio_write_delay(self, device_id):
        return LOCAL_WRITE_GAP - (monotonic() - self._last_write.get(device_id, 0))

    @serialized
    async def async_studio_restore(
        self, device_id, claim, *, power_off, allow_cloud_off=False
    ):
        """Restore only a known frame. Return foreign or already restored playback."""
        # The recovery journal already exists. Check the layout first, then
        # use one fresh comparison immediately before the write. A changed
        # owner can still be released if the layout is no longer available.
        layout_error = None
        try:
            await self.async_check_studio_layout(
                device_id, claim["counts"], animated=False
            )
        except HomeAssistantError as err:
            layout_error = err
        # A rapid Stop may still be inside the previous write's settling
        # interval. Check for an outage or a different owner without waiting.
        settling = self._studio_write_delay(device_id) > 0
        mark("compare")
        try:
            actual = await self.async_read_local_playback(device_id, retry=True)
        except StudioUnavailable:
            awaiting_off = claim.get("cloud_off_sent") is True
            if (
                not power_off
                or not (allow_cloud_off or awaiting_off)
                or not self.api
                or self._reauth_started
                or (layout_error and not isinstance(layout_error, StudioUnavailable))
            ):
                raise
            # Only an explicit HA shutdown can send a cloud command.
            # A later retry can read its result, never repeat the write.
            self._studio_client(device_id)
            if not awaiting_off:
                await self._cloud_shutdown(device_id, claim)
            await self._confirm_cloud_off(device_id)
            return None
        if not actual["onState"] and (power_off or actual == claim["original"]):
            return actual
        partial = actual == claim.get("partial")
        if not partial and not any(
            matches_playback(actual, claim[field])
            for field in ("sent", "previous")
            if field in claim
        ):
            return actual
        if layout_error:
            raise layout_error
        power_only = partial or power_off
        state = {"onState": False} if power_only else claim["original"]
        if partial or settling:
            # Recheck transient frames and any read taken before the gap ended.
            await self.async_studio_write(
                device_id, actual, state, power_only=power_only
            )
        else:
            await self._send_studio_write(
                device_id, actual, state, power_only=power_only
            )
        return None

    async def _cloud_shutdown(self, device_id, claim):
        """Only power off a freshly matched Studio design."""
        if (delay := self._studio_write_delay(device_id)) > 0:
            await asyncio.sleep(delay)
        mark("cloud_compare")
        actual = await self.api.async_get_state(device_id)
        # The cloud can lag a handoff. A match to the previous frame is
        # insufficient evidence for an unattended power command.
        frame = claim["sent"]
        design = frame.get("architectural") or {}
        if (
            not isinstance(actual, dict)
            or actual.get("onState") is not True
            or not isinstance(actual.get("architectural"), dict)
            or not design.get("id")
            or not design.get("name")
            or not matches_playback(actual, frame)
        ):
            raise HomeAssistantError("Cloud playback cannot confirm Studio ownership.")
        mark("cloud_power_off")
        await self.api.async_set_power(device_id, False)
        self._last_write[device_id] = monotonic()
        # The player journals outstanding claims if immediate readback fails.
        claim["cloud_off_sent"] = True

    async def _confirm_cloud_off(self, device_id):
        """Acknowledge delayed power-off only from a fresh, explicit Off."""
        mark("cloud_off_readback")
        confirmed = await self.api.async_get_state(device_id)
        if not isinstance(confirmed, dict) or confirmed.get("onState") is not False:
            raise HomeAssistantError("Cloud shutdown was not confirmed.")
        self._publish_command(device_id, confirmed, verified=True)
        mark("cloud_off_confirmed")

    @serialized
    async def async_studio_write(
        self, device_id, expected, state, *, power_only=False, checked_at=None
    ):
        """Compare after journalling, then verify the result."""
        if (delay := self._studio_write_delay(device_id)) > 0:
            with measure("write_gap"):
                await asyncio.sleep(delay)
            checked_at = None
        # Reuse only a just-completed post-journal read under the same lock.
        # If a slower peer held up the group, compare again on this hub.
        if checked_at is not None and monotonic() - checked_at <= 0.05:
            mark("handoff_compare")
        else:
            mark("compare")
            observed = await self.async_read_local_playback(device_id, retry=True)
            if observed != expected:
                mark("compare_changed")
                raise HomeAssistantError(
                    "Playback changed before the write. Check the controller."
                )
        await self._send_studio_write(device_id, expected, state, power_only=power_only)

    async def _send_studio_write(self, device_id, expected, state, *, power_only):
        """Send once under the lock immediately after comparing playback."""
        client = self._studio_client(device_id)
        try:
            observed = await client.async_play(
                state, null_modes=not power_only, ack_timeout=_STUDIO_ACK_TIMEOUT
            )
        except GemstoneLocalTimeout as err:
            # Never resend an uncertain command. A late acknowledgement can
            # leave the requested frame on the device after the first probe.
            mark("uncertain_write")
            try:
                async with asyncio.timeout(3):
                    late = await self.async_read_local_playback(device_id)
            except TimeoutError, HomeAssistantError:
                late = None
            if late is None or not matches_playback(late, state):
                raise StudioUnavailable(
                    "Could not confirm the Studio LAN command."
                ) from err
            mark("late_match")
            mark("confirmed")
            self._publish_command(device_id, late, verified=True)
            return
        except GemstoneLocalError as err:
            raise StudioUnavailable(
                "Could not confirm the Studio LAN command."
            ) from err
        finally:
            self._last_write[device_id] = monotonic()
        if observed is None:
            mark("accepted")
            design = state.get("architectural") or {}
            if design.get("zonePatterns") and design.get("staticColors"):
                # Allow the hub to install both layers before asking for the
                # full design again. This is after acknowledgement, never before play.
                with measure("settle_design"):
                    await asyncio.sleep(0.2)
            mark("verify")
            observed = await self._verify_studio_write(device_id, expected, state)
        mark("confirmed")
        self._publish_command(device_id, observed, verified=True)

    async def _verify_studio_write(self, device_id, before, requested):
        """Allow a delayed frame, without retransmitting or claiming a new owner."""
        # An on/off bit alone cannot identify the previous design. Only a fresh,
        # acknowledged start from off can produce a compensating power-off.
        previous = before.get("architectural") or before.get("pattern") or {}
        can_restore_power = (
            not before["onState"]
            and requested["onState"]
            and previous.get("id")
            and previous.get("name")
        )
        power_change = {**before, "onState": True}
        partial_reads = 0
        received = False
        for delay in (0, 0.2, 0.5):
            if delay:
                await asyncio.sleep(delay)
            try:
                async with asyncio.timeout(2):
                    actual = await self.async_read_local_playback(device_id)
            except StudioUnavailable, TimeoutError:
                continue
            received = True
            if matches_playback(actual, requested):
                return actual
            if can_restore_power and actual == power_change:
                mark("power_only_frame")
                partial_reads += 1
            elif actual == before:
                mark("previous_frame")
                partial_reads = 0
            else:
                mark("unexpected_frame")
                # A different design, timer or writer is never ours to undo.
                break
        else:
            if not received:
                raise StudioUnavailable(
                    "The controller did not confirm the requested playback."
                )
            if partial_reads >= 2:
                raise StudioPartialStart(power_change)
        raise HomeAssistantError(
            "The controller did not confirm the requested playback."
        )

    def _local_client(
        self, device_id: str, info: dict[str, Any]
    ) -> GemstoneLocalApi | GemstoneBluetoothApi | None:
        """Return the selected Bluetooth or LAN client when local control applies.

        The address comes from the controller's own cloud record, so nothing
        has to be configured by hand. The record also says whether "Allow
        Local Commands" is switched on, which saves pointless connections.
        """
        if not self._prefer_local:
            return None

        retry_after = self._local_retry_after.get(device_id)
        if self.api is not None and retry_after and dt_util.utcnow() < retry_after:
            return None
        if address := self.bluetooth_address(device_id):
            existing = self._local.get(device_id)
            if (
                isinstance(existing, GemstoneBluetoothApi)
                and existing.address == address
            ):
                return existing
            client = GemstoneBluetoothApi(
                address,
                lambda: async_ble_device_from_address(
                    self.hass, address, connectable=True
                ),
            )
            self._local[device_id] = client
            return client

        hub = info.get("hub") or {}
        override = self._pinned_host(device_id)
        host = override or hub.get("localIp")
        if not host:
            return None

        # Respect the app's own switch, unless an address was pinned by hand.
        if not override and hub.get("tcpEnabled") is False:
            if (
                self._enable_local
                and not self._reauth_started
                and device_id not in self._enable_attempted
                and (
                    device_id not in self._enable_retry_after
                    or dt_util.utcnow() >= self._enable_retry_after[device_id]
                )
            ):
                # Change the controller's setting only after the user opts in.
                self._enable_attempted.add(device_id)
                self.config_entry.async_create_background_task(
                    self.hass,
                    self._async_enable_local(device_id),
                    f"Enable Gemstone local control: {device_id}",
                )
            elif self._local_ok.get(device_id) is not False:
                _LOGGER.info(
                    "Gemstone %s: 'Allow Local Commands' is off, using cloud",
                    device_id,
                )
            self._local_ok[device_id] = False
            return None

        existing = self._local.get(device_id)
        if existing is not None and existing.host == host:
            return existing

        if existing is not None:
            _LOGGER.info(
                "Gemstone %s: local address changed from %s to %s",
                device_id,
                existing.host,
                host,
            )
        client = GemstoneLocalApi(self._lan_session, host)
        self._local[device_id] = client
        self._settings.pop(device_id, None)
        self._settings_retry.pop(device_id, None)
        self._settings_source.pop(device_id, None)
        return client

    async def _async_enable_local(self, device_id: str) -> None:
        """Switch on local commands via the cloud with the user's consent."""
        try:
            if not self._enable_local or self.api is None:
                return
            await self.api.async_set_local_enabled(device_id, True)
        except GemstoneError as err:
            self._handle_cloud_error(err)
            self._enable_retry_after[device_id] = dt_util.utcnow() + LOCAL_RETRY_BACKOFF
            _LOGGER.warning(
                "Gemstone %s: could not enable local control (%s); "
                "turn on 'Allow Local Commands' in the Gemstone app",
                device_id,
                err,
            )
            return
        finally:
            self._enable_attempted.discard(device_id)
        for device in self._known_devices:
            if device.get("id") == device_id:
                device.setdefault("hub", {})["tcpEnabled"] = True
        self._enable_retry_after.pop(device_id, None)
        await self._async_save_cache()
        _LOGGER.info("Gemstone %s: enabled local control on the controller", device_id)

    # -- polling ------------------------------------------------------------

    def _handle_cloud_error(self, err: GemstoneError) -> None:
        """Request new credentials once while keeping reachable local devices alive."""
        if isinstance(err, GemstoneAuthError):
            self._cloud_available = False
            if not self._reauth_started:
                self._reauth_started = True
                self.config_entry.async_start_reauth(self.hass)

    async def _async_discover(self) -> list[dict[str, Any]]:
        """Find every controller across all homegroups on the account."""
        devices: list[dict[str, Any]] = []
        for homegroup in await self.api.async_get_homegroups():
            homegroup_id = homegroup.get("id")
            if not homegroup_id:
                continue
            devices.extend(
                {**device, "homegroupId": homegroup_id}
                for device in await self.api.async_get_devices(homegroup_id)
            )
        return devices

    async def _async_refresh_catalog(self, device_ids: list[str]) -> None:
        """Replace each complete catalog atomically, including successful empty results."""
        complete = True
        for device_id in device_ids:
            try:
                designs = await self.api.async_get_designs(device_id)
                zones = await self.api.async_get_zones(device_id)
            except GemstoneError as err:
                complete = False
                self._handle_cloud_error(err)
                _LOGGER.debug("Could not load catalog for %s: %s", device_id, err)
            else:
                self._designs[device_id] = designs
                self._zones[device_id] = zones

        patterns: list[dict[str, Any]] = []
        try:
            if self._reauth_started:
                raise GemstoneAuthError("Gemstone account needs reauthentication")
            for folder in await self.api.async_get_folders():
                folder_id = folder.get("folderId")
                if not folder_id:
                    continue
                for item in await self.api.async_get_folder_patterns(folder_id):
                    data = item.get("patternData")
                    if not isinstance(data, dict) or not data.get("name"):
                        continue
                    patterns.append(
                        {
                            "folder": folder.get("name") or "",
                            "name": data["name"],
                            "data": data,
                        }
                    )
        except GemstoneError as err:
            complete = False
            self._handle_cloud_error(err)
            _LOGGER.debug("Could not load patterns: %s", err)
        else:
            self._patterns = patterns
        if complete:
            self._catalog_refreshed = dt_util.utcnow()
            self._catalog_retry_after = None
        else:
            self._catalog_retry_after = dt_util.utcnow() + timedelta(minutes=1)

    async def async_refresh(self) -> None:
        """Keep on-demand refreshes complete, including HA's Update Entity action."""
        task = asyncio.current_task()
        self._explicit_refreshes.add(task)
        try:
            await super().async_refresh()
        finally:
            self._explicit_refreshes.discard(task)

    def _remember_settings(self, device_id: str, settings: dict[str, Any]) -> bool:
        """Keep the last complete LAN layout, including a fresh Studio check."""
        counts = settings.get("pixelCount")
        if (
            settings.get("firmware")
            and isinstance(counts, list)
            and all(type(n) is int and n >= 0 for n in counts)
            and any(counts)
        ):
            self._settings[device_id] = settings
            self._settings_retry.pop(device_id, None)
            return True
        return False

    async def _async_poll_settings(self, device_id, client, info):
        """Refresh on discovery changes or demand. Back off only a missing layout."""
        if not isinstance(client, GemstoneLocalApi):
            # Preserve the existing Bluetooth transport's refresh policy.
            try:
                self._settings[device_id] = await client.async_get_settings()
            except GemstoneLocalError:
                pass
            return

        # Compare successive discovery records. A cloud record lagging behind
        # the local layout must not trigger repeated GETs.
        source = (info.get("firmware"), (info.get("hub") or {}).get("pixelCount"))
        discovered = device_id not in (self.data or {}).get(DATA_DEVICES, {})
        if discovered or self._settings_source.get(device_id) != source:
            self._settings_source[device_id] = deepcopy(source)
            self._settings.pop(device_id, None)
            self._settings_retry.pop(device_id, None)
        retry = self._settings_retry.get(device_id)
        cached = device_id in self._settings and retry is None
        if asyncio.current_task() in self._explicit_refreshes:
            reason = "refresh"
        elif cached or (retry and dt_util.utcnow() < retry[0]):
            return
        elif retry:
            reason = "retry"
        else:
            reason = "discovery"
        try:
            async with self._poll_read(device_id, client, "settings") as event:
                event["reason"] = reason
                settings = await client.async_get_settings()
        except GemstoneLocalError:
            pass
        else:
            if self._remember_settings(device_id, settings):
                return
            self._settings.setdefault(device_id, settings)
        if not cached:
            delay = (
                min(retry[1] * 2, _SETTINGS_RETRY_MAX) if retry else _SETTINGS_RETRY_MIN
            )
            self._settings_retry[device_id] = (dt_util.utcnow() + delay, delay)

    async def _async_state_for(
        self, device_id: str, info: dict[str, Any]
    ) -> dict[str, Any]:
        """Read state locally when possible, otherwise from the cloud."""
        client = self._local_client(device_id, info)
        failed_lan = False
        if client:
            try:
                async with self._poll_read(device_id, client, "state"):
                    state = await client.async_get_state()
                if not self._local_ok.get(device_id):
                    _LOGGER.info(
                        "Gemstone %s: using local control at %s", device_id, client.host
                    )
                self._local_retry_after.pop(device_id, None)
                recovered = self._local_ok.get(device_id) is False and isinstance(
                    client, GemstoneLocalApi
                )
                self._local_ok[device_id] = True
                self._cancel_preview_check(device_id)
                if recovered:
                    self._recovery_event(device_id, "lan_restored", source="poll")
                self.recovery.recovered(device_id)
                await self._async_poll_settings(device_id, client, info)
                return state
            except GemstoneLocalError as err:
                if isinstance(client, GemstoneLocalApi):
                    failed_lan = True
                    self.recovery.failed(
                        device_id, client.host, dt_util.utcnow().timestamp()
                    )
                if self._local_ok.get(device_id) is not False:
                    _LOGGER.warning(
                        "Gemstone %s: local control unavailable (%s)",
                        device_id,
                        err,
                    )
                backoff = LOCAL_RETRY_BACKOFF
                if self._auto_recovery and failed_lan:
                    # A final shorter interval lets a five-minute threshold
                    # fall between two ordinary two-minute probes.
                    _, since, _ = self.recovery.failures[device_id]
                    remaining = (
                        since + self._recovery_delay - dt_util.utcnow().timestamp()
                    )
                    backoff = timedelta(
                        seconds=min(120, remaining) if remaining > 0 else 120
                    )
                self._local_failed(device_id, err, backoff)
                if failed_lan:
                    if device_id in self._previewing:
                        self.preview_failed(device_id)
                    self._recovery_event(
                        device_id, "lan_probe_failed", error=type(err).__name__
                    )

        if self.api is None:
            raise GemstoneError(
                "Controller unavailable locally; cloud access is disabled"
            )
        if self._reauth_started:
            raise GemstoneAuthError("Gemstone account needs reauthentication")
        try:
            state = await self.api.async_get_state(device_id)
        except GemstoneError as err:
            if failed_lan:
                self._recovery_event(
                    device_id, "cloud_read_failed", error=type(err).__name__
                )
            raise
        if failed_lan:
            self._recovery_event(device_id, "cloud_read_ok")
            await self._async_recover_lan(device_id, client.host)
        return state

    async def _async_recover_lan(
        self, device_id: str, host: str, *, preview=False
    ) -> None:
        """Recover only sustained LAN failures with a fresh healthy cloud route."""
        if device_id in self._preview_checks:
            return
        if not self._auto_recovery or not self.recovery.due(
            device_id,
            dt_util.utcnow().timestamp(),
            30 if preview else self._recovery_delay,
            self._recovery_cooldown,
        ):
            return
        try:
            await self.async_soft_reboot(
                device_id, automatic_host=host, preview=preview
            )
        except GemstoneError as err:
            self._handle_cloud_error(err)
            _LOGGER.warning(
                "Gemstone %s: automatic LAN recovery failed (%s)", device_id, err
            )

    @serialized
    async def async_soft_reboot(
        self, device_id: str, *, automatic_host: str | None = None, preview=False
    ) -> None:
        """Request one cloud soft reboot, including when the light is unavailable."""
        if self.api is None:
            raise GemstoneError(
                "Soft reboot requires cloud access; local-only mode is enabled"
            )
        if self._reauth_started:
            raise GemstoneAuthError("Gemstone account needs reauthentication")
        if device_id not in self._device_ids:
            raise GemstoneError("Unknown Gemstone controller")
        now = dt_util.utcnow().timestamp()
        if (
            now
            - self.recovery.history.get(device_id, {}).get(
                "last_attempt", float("-inf")
            )
            < 120
        ):
            raise GemstoneError(
                "A reboot was recently requested; wait at least two minutes"
            )
        source = "automatic" if automatic_host is not None else "manual"
        self._recovery_event(device_id, "reboot_check", source=source, preview=preview)
        blocked = "cloud_check"
        try:
            devices = await self._async_discover()
            current = next((d for d in devices if d.get("id") == device_id), {})
            if not current.get("homegroupId") or current.get("online") is not True:
                blocked = "offline_or_missing"
                raise GemstoneError(
                    "Cloud did not confirm an online controller in this account"
                )
            hub = current.get("hub") or {}
            if automatic_host is not None and (
                hub.get("tcpEnabled") is not True
                or hub.get("localIp") != automatic_host
            ):
                blocked = (
                    "address_changed"
                    if hub.get("localIp") != automatic_host
                    else "local_disabled"
                )
                raise GemstoneError(
                    "Automatic reboot skipped: LAN address or local-command setting changed"
                )
            await self.api.async_get_state(device_id)
        except GemstoneError as err:
            self._recovery_event(
                device_id,
                "reboot_blocked",
                reason=blocked,
                source=source,
                error=type(err).__name__,
            )
            if isinstance(err, GemstoneAuthError):
                self._handle_cloud_error(err)
            raise
        try:
            await self._async_save_recovery(device_id, attempt_at=now)
        except OSError as err:
            self._recovery_event(device_id, "reboot_blocked", reason="storage")
            raise GemstoneError(
                "Could not persist reboot cooldown; no reboot sent"
            ) from err
        # A lost response is ambiguous: never automatically repeat this attempt.
        self._local_ok[device_id] = False
        self._local_retry_after[device_id] = dt_util.utcnow() + _REBOOT_GRACE
        self._cancel_preview_check(device_id)
        self._pending_states.pop(device_id, None)
        self._recovery_event(device_id, "reboot_requested", source=source)
        try:
            await self.api.async_soft_reboot(device_id, current["homegroupId"])
        except GemstoneError as err:
            self._recovery_event(
                device_id, "reboot_unconfirmed", source=source, error=type(err).__name__
            )
            if isinstance(err, GemstoneAuthError):
                self._handle_cloud_error(err)
            raise
        self._recovery_event(device_id, "reboot_accepted", source=source)
        _LOGGER.warning(
            "Gemstone %s: cloud soft reboot requested; waiting for local service recovery",
            device_id,
        )

    def device_available(self, device_id: str) -> bool:
        """Use successful state reads, not the cloud's stale online flag."""
        record = (self.data or {}).get(DATA_DEVICES, {}).get(device_id, {})
        return record.get("available", bool(record.get(DATA_STATE)))

    async def _async_timer_playlist(
        self, device_id: str, state: dict[str, Any]
    ) -> dict[str, Any] | None:
        """Look up ambiguous local timer playback using an already linked account."""
        if not (
            self.is_local(device_id)
            and self.api
            and self._cloud_available
            and not self._reauth_started
            and timer_has_no_content(state)
        ):
            return None
        try:
            remote = await self.api.async_get_state(device_id)
        except GemstoneError as err:
            self._handle_cloud_error(err)
            _LOGGER.debug("Playlist metadata unavailable for %s: %s", device_id, err)
            return None
        if remote.get("onState"):
            return remote.get("playlist")
        return None

    async def _async_update_data(self) -> dict[str, Any]:
        """Fetch controller state (and the catalog when due)."""
        try:
            now = dt_util.utcnow()
            if (
                self.api is not None
                and not self._reauth_started
                and (self._discovery_next is None or now >= self._discovery_next)
            ):
                self._discovery_next = now + timedelta(minutes=1)
                try:
                    discovered = await self._async_discover()
                except GemstoneError as err:
                    self._cloud_available = False
                    if not self._known_devices:
                        raise
                    self._handle_cloud_error(err)
                    _LOGGER.debug(
                        "Cloud discovery unavailable; using cached controllers"
                    )
                else:
                    new_devices = list(
                        {d["id"]: d for d in discovered if d.get("id")}.values()
                    )
                    if {d["id"] for d in new_devices} != set(self._device_ids):
                        self._catalog_refreshed = None
                    self._known_devices = new_devices
                    self._cloud_available = True
                    self._discovery_next = now + timedelta(minutes=5)
            devices = self._known_devices
            self._device_ids = [d["id"] for d in devices if d.get("id")]

            due = (
                self._catalog_refreshed is None
                or dt_util.utcnow() - self._catalog_refreshed > CATALOG_REFRESH_INTERVAL
            )
            if (
                due
                and self.api is not None
                and self._cloud_available
                and (
                    self._catalog_retry_after is None
                    or now >= self._catalog_retry_after
                )
            ):
                await self._async_refresh_catalog(self._device_ids)

            library_due = self._enable_library and (
                self._library_refreshed is None
                or dt_util.utcnow() - self._library_refreshed > LIBRARY_REFRESH_INTERVAL
            )
            if (
                library_due
                and self.api is not None
                and self._cloud_available
                and (
                    self._library_retry_after is None
                    or now >= self._library_retry_after
                )
            ):
                await self._async_refresh_library()

            result: dict[str, Any] = {DATA_DEVICES: {}}
            versions = dict(self._state_versions)
            for device in devices:
                device_id = device.get("id")
                if not device_id:
                    continue
                available = True
                try:
                    async with self._device_lock(device_id):
                        # Skip a queued read only if Studio verified playback
                        # while we waited. Optimistic commands and recovering
                        # cloud routes still need their settlement checks.
                        if (
                            device_id not in self._pending_states
                            and self.is_local(device_id)
                            and self._state_versions.get(device_id, 0)
                            != versions.get(device_id, 0)
                        ):
                            raise _PollYielded
                        state = await self._async_state_for(device_id, device)
                        pending = self._pending_states.get(device_id)
                        if pending and monotonic() < pending[0]:
                            state = deepcopy(pending[1])
                        else:
                            self._pending_states.pop(device_id, None)
                            alias = self._state_aliases.get(device_id)
                            if alias and same_content(state, alias["wire"]):
                                state = {
                                    **deepcopy(alias["logical"]),
                                    "onState": state["onState"],
                                }
                            else:
                                self._state_aliases.pop(device_id, None)
                except _PollYielded:
                    # Keep the last published record until Studio publishes a
                    # verified frame or a subsequent refresh reads the device.
                    result[DATA_DEVICES][device_id] = self.data[DATA_DEVICES][device_id]
                    continue
                except GemstoneError as err:
                    self._handle_cloud_error(err)
                    _LOGGER.debug("State fetch failed for %s: %s", device_id, err)
                    state = self.device_state(device_id)
                    available = False
                result[DATA_DEVICES][device_id] = {
                    DATA_INFO: device,
                    DATA_STATE: state,
                    "timer_playlist": await self._async_timer_playlist(device_id, state)
                    if available
                    else None,
                    "available": available,
                    DATA_LOCAL: self.is_local(device_id),
                    DATA_SETTINGS: self._settings.get(device_id, {}),
                }

            result[DATA_DESIGNS] = self._designs
            result[DATA_PATTERNS] = self._patterns
            await self._async_save_cache()
            for device_id in result[DATA_DEVICES]:
                if self._state_versions.get(device_id, 0) != versions.get(device_id, 0):
                    result[DATA_DEVICES][device_id] = self.data[DATA_DEVICES][device_id]
            return result

        except GemstoneAuthError as err:
            raise ConfigEntryAuthFailed(str(err)) from err
        except GemstoneError as err:
            raise UpdateFailed(str(err)) from err

    # -- pattern construction ----------------------------------------------

    def speed(self, device_id: str) -> int:
        """Return the speed to use when building patterns."""
        return self._speeds.get(device_id, DEFAULT_SPEED)

    def set_speed(self, device_id: str, value: int) -> None:
        """Remember the desired animation speed."""
        self._speeds[device_id] = max(0, min(255, int(value)))

    @serialized
    async def async_set_speed(self, device_id: str, value: int) -> None:
        """Apply speed to active patterns, and only store it while off."""
        self.set_speed(device_id, value)
        state = self.device_state(device_id)
        if state.get("onState") and (pattern := state.get("pattern")):
            await self.async_play_pattern(
                device_id, {**pattern, "speed": self.speed(device_id)}
            )
        else:
            await self._async_save_cache()
            self.async_update_listeners()

    def build_pattern(
        self,
        device_id: str,
        colors: list[int],
        animation: str,
        *,
        name: str | None = None,
        brightness: int = 255,
    ) -> dict[str, Any]:
        """Build a pattern payload the controller accepts.

        The controller plays any well-formed pattern, saved or not, which is
        what makes free-form effect selection possible.
        """
        return {
            "id": str(uuid.uuid4()),
            "name": name or animation.replace("_", " ").title(),
            "colors": colors or [0xFFFFFF],
            "animation": "motionless" if animation == EFFECT_SOLID else animation,
            "speed": self.speed(device_id),
            "brightness": max(1, min(255, brightness)),
            "direction": 0,
            "backgroundColor": 0,
        }

    # -- commands (local first, cloud fallback) ----------------------------

    async def _async_command(
        self,
        device_id: str,
        local_coro,
        cloud_coro,
        state: dict[str, Any],
        local_state: dict[str, Any] | None = None,
        cloud_state: dict[str, Any] | None = None,
    ) -> None:
        """Run a command locally when possible, else via the cloud.

        Writes are serialised and spaced: the controller silently ignores
        commands that arrive back to back.
        """
        delay = LOCAL_WRITE_GAP - (monotonic() - self._last_write.get(device_id, 0))
        if delay > 0:
            await asyncio.sleep(delay)
        if local_coro is not None and self.is_local(device_id):
            try:
                await local_coro()
                self._last_write[device_id] = monotonic()
                self._publish_command(device_id, state, local_state)
                await self._async_save_cache()
                return
            except GemstoneBluetoothCommandError as err:
                # An application rejection proves connectivity; do not replay via cloud.
                raise GemstoneError(str(err)) from err
            except GemstoneLocalError as err:
                _LOGGER.warning(
                    "Gemstone %s: local command failed (%s)",
                    device_id,
                    err,
                )
                self._local_failed(device_id, err, LOCAL_RETRY_BACKOFF)

        try:
            if self.api is None:
                raise GemstoneError(
                    "Command could not be sent locally; cloud access is disabled"
                )
            if self._reauth_started:
                raise GemstoneAuthError("Gemstone account needs reauthentication")
            await cloud_coro()
        except GemstoneAuthError as err:
            self._handle_cloud_error(err)
            raise
        self._last_write[device_id] = monotonic()
        self._publish_command(device_id, state, cloud_state)
        await self._async_save_cache()

    @serialized
    async def async_set_power(self, device_id: str, on: bool) -> None:
        """Turn a controller on or off."""
        client = self._local.get(device_id)
        wire = self._state_aliases.get(device_id, {}).get(
            "wire", self.device_state(device_id)
        )
        await self._async_command(
            device_id,
            (lambda: client.async_set_power(on)) if client else None,
            lambda: self.api.async_set_power(device_id, on),
            {**self.device_state(device_id), "onState": on},
            {**wire, "onState": on},
            {**wire, "onState": on},
        )

    @serialized
    async def async_play_color(
        self, device_id: str, packed: int, brightness: int
    ) -> None:
        """Show one solid colour.

        Locally the controller takes brightness as its own field. The cloud
        has no equivalent for solid colours, so brightness is folded into the
        colour there.
        """
        client = self._local.get(device_id)

        def _cloud() -> Any:
            return self.api.async_play_color(device_id, scale_color(packed, brightness))

        await self._async_command(
            device_id,
            (
                lambda: client.async_play(
                    {
                        "onState": True,
                        "colorB": {"value": packed, "brightness": brightness},
                    }
                )
            )
            if client
            else None,
            _cloud,
            {"onState": True, "colorB": {"value": packed, "brightness": brightness}},
        )

    @serialized
    async def async_play_pattern(self, device_id: str, pattern: dict[str, Any]) -> None:
        """Play a pattern."""
        client = self._local.get(device_id)
        await self._async_command(
            device_id,
            (lambda: client.async_play({"onState": True, "pattern": pattern}))
            if client
            else None,
            lambda: self.api.async_play_pattern(device_id, pattern),
            {"onState": True, "pattern": deepcopy(pattern)},
        )

    @serialized
    async def async_play_design(self, device_id: str, design: dict[str, Any]) -> None:
        """Play an architectural design."""
        client = self._local.get(device_id)
        payload = {**design, "preview": False}
        cloud_payload = encode_cloud_design(payload)
        cloud_reported = deepcopy(cloud_payload)
        for zone in cloud_reported.get("zonePatterns") or []:
            # Hub2 reports the master's level in each zone after cloud play.
            # This is a redundant report, not another physical dimming factor.
            zone["pattern"]["brightness"] = cloud_reported.get("brightness", 255)
        local_payload = (
            self._local_zone_design(device_id, payload)
            if payload.get("zonePatterns")
            else payload
        )
        if local_payload is None:
            vendor_pixels = self._zone_pixels(self._zones.get(device_id, []))
            pixels = self.zone_pixels(device_id)
            if any(
                vendor_pixels.get(zone["zoneId"]) != pixels.get(zone["zoneId"])
                or zone["zoneId"] not in vendor_pixels
                for zone in payload.get("zonePatterns", [])
            ):
                raise HomeAssistantError(
                    "New or resized HA zones support motionless palettes only; "
                    "native animated zones must already be configured on the controller"
                )
            if self.api is None:
                raise HomeAssistantError(
                    "Local animated zones are verified on Hub2 firmware 1.1.5 only; "
                    "cloud access is disabled"
                )
        await self._async_command(
            device_id,
            (
                lambda: client.async_play(
                    {"onState": True, "architectural": local_payload}
                )
            )
            if client and local_payload is not None
            else None,
            lambda: self.api.async_play_design(device_id, cloud_payload),
            {"onState": True, "architectural": deepcopy(payload)},
            {"onState": True, "architectural": local_payload}
            if local_payload
            else None,
            {"onState": True, "architectural": cloud_reported},
        )

    @serialized
    async def async_set_brightness(self, device_id: str, brightness: int) -> bool:
        """Dim or brighten whatever is playing without replacing it.

        A pattern or design carries its own brightness, so the same content is
        sent again with just that field changed. This keeps every colour of a
        multi-colour pattern and every zone of a design intact, which building
        a fresh single-colour pattern would not. Returns False when a solid
        colour (or nothing) is playing, since that path is handled elsewhere.
        """
        state = self.device_state(device_id)
        brightness = max(1, min(255, int(brightness)))

        if pattern := state.get("pattern"):
            await self.async_play_pattern(
                device_id, {**pattern, "brightness": brightness}
            )
            return True

        if design := state.get("architectural"):
            updated = {**design, "brightness": brightness}
            await self.async_play_design(device_id, updated)
            return True

        return False

    # -- Gemstone's official pattern library ---------------------------------

    async def _async_refresh_library(self) -> None:
        """Load the official library: ~1700 patterns across ~68 folders."""
        try:
            folders = await self.api.async_get_library_folders()
            patterns = await self.api.async_get_library_patterns()
        except GemstoneError as err:
            _LOGGER.debug("Could not load the pattern library: %s", err)
            self._handle_cloud_error(err)
            self._library_retry_after = dt_util.utcnow() + timedelta(minutes=5)
            return

        self._library_folders = {f["id"]: f for f in folders if f.get("id")}
        grouped: dict[str, list[dict[str, Any]]] = {}
        for item in patterns:
            folder_id = item.get("downloadableFolderId")
            data = item.get("patternData")
            name = item.get("patternName")
            if not folder_id or not data or not name:
                continue
            grouped.setdefault(folder_id, []).append({"name": name, "data": data})

        for entries in grouped.values():
            entries.sort(key=lambda e: e["name"])
        self._library = {**grouped, **self.catalog.data["library"]}
        self._library_folders.update(self.catalog.data["library_folders"])
        self._library_refreshed = dt_util.utcnow()
        self._library_retry_after = None
        _LOGGER.debug(
            "Loaded %s library patterns across %s folders",
            sum(len(v) for v in grouped.values()),
            len(grouped),
        )

    def _folder_label(self, folder_id: str) -> str:
        """Return a readable "category / folder" label."""
        folder = self._library_folders.get(folder_id, {})
        name = folder.get("folderName") or "Unknown"
        category = (folder.get("category") or "other").replace("-", " ")
        return f"{category} / {name}"

    def library_folder_options(self) -> list[str]:
        """Return every library folder, grouped by category."""
        labels = [
            self._folder_label(folder_id)
            for folder_id in self._library
            if self._library.get(folder_id)
        ]
        return sorted(labels)

    def selected_folder(self, device_id: str) -> str | None:
        """Return the library folder currently being browsed."""
        return self._selected_folder.get(device_id)

    def set_selected_folder(self, device_id: str, label: str) -> None:
        """Remember which library folder is being browsed."""
        self._selected_folder[device_id] = label

    def library_pattern_options(self, device_id: str) -> list[str]:
        """Return the patterns inside the folder being browsed."""
        label = self._selected_folder.get(device_id)
        if not label:
            return []
        for folder_id, entries in self._library.items():
            if self._folder_label(folder_id) == label:
                return [e["name"] for e in entries]
        return []

    def find_library_pattern(
        self, name: str, folder_label: str | None = None
    ) -> dict[str, Any] | None:
        """Find a library pattern by name, optionally within one folder."""
        wanted = name.strip().casefold()
        for folder_id, entries in self._library.items():
            if folder_label and self._folder_label(folder_id) != folder_label:
                continue
            for entry in entries:
                if entry["name"].casefold() == wanted:
                    return entry["data"]
        return None

    def library_pattern_names(self) -> list[str]:
        """Return every library pattern name (used for error hints)."""
        return [e["name"] for entries in self._library.values() for e in entries]

    def library_size(self) -> int:
        """Return how many library patterns are loaded."""
        return sum(len(v) for v in self._library.values())

    # -- zones ---------------------------------------------------------------

    @staticmethod
    def _zone_pixels(zones: list[dict[str, Any]]) -> dict[str, tuple[int, ...]]:
        """Return only verified complete selections, never guessed bounds."""
        result = {}
        for zone in zones:
            if not isinstance(zone.get("id"), str):
                continue
            try:
                result[zone["id"]] = decode_lights(zone.get("lights"))
            except ValueError:
                continue
        return result

    def zone_pixels(self, device_id: str) -> dict[str, tuple[int, ...]]:
        """Return each zone's ordered physical pixel selection."""
        return self._zone_pixels(self.zones(device_id))

    def zone_ranges(self, device_id: str) -> dict[str, tuple[int, int]]:
        """Return bounds only for contiguous zones; never flatten a gapped zone."""
        return {
            zid: (pixels[0], pixels[-1])
            for zid, pixels in self.zone_pixels(device_id).items()
            if pixels == tuple(range(pixels[0], pixels[-1] + 1))
        }

    def zone_states(self, device_id: str) -> dict[str, dict[str, Any]]:
        """Return what each zone is showing.

        Cloud-applied designs carry ``zonePatterns``; the controller itself
        only reports ``staticColors``, so those are mapped back onto zones by
        matching pixel ranges.
        """
        design = self.device_state(device_id).get("architectural") or {}

        if not design:
            if self.device_state(device_id).get("playlist") or self.device_state(
                device_id
            ).get("impulse"):
                return {}
            return {
                zone_id: {
                    "color": (entry["pattern"].get("colors") or [0])[0],
                    "brightness": entry["pattern"].get("brightness", 255),
                    "animation": entry["pattern"].get("animation", EFFECT_SOLID),
                }
                for zone_id, entry in self._zone_entries(device_id).items()
            }

        if zone_patterns := design.get("zonePatterns"):
            result: dict[str, dict[str, Any]] = {}
            for entry in zone_patterns:
                zone_id = entry.get("zoneId")
                pattern = entry.get("pattern") or {}
                colors = pattern.get("colors") or []
                if zone_id:
                    result[zone_id] = {
                        "color": colors[0] if colors else 0,
                        "brightness": round(
                            pattern.get("brightness", 255)
                            * design.get("brightness", 255)
                            / 255
                        ),
                        "animation": pattern.get("animation") or EFFECT_SOLID,
                    }
            return result

        static = design.get("staticColors") or []
        if not static:
            return {}

        result = {}
        brightness = design.get("brightness", 255)
        for zone_id, pixels in self.zone_pixels(device_id).items():
            for entry in static:
                lights = entry.get("lights") or []
                if not lights or entry.get("color") in (None, 0):
                    continue
                covered = set(lights)
                if all(pixel in covered for pixel in pixels):
                    result[zone_id] = {
                        "color": entry["color"],
                        "brightness": brightness,
                        "animation": EFFECT_SOLID,
                    }
                    break
        return result

    def _zone_entries(self, device_id: str) -> dict[str, dict[str, Any]]:
        """Keep complete vendor patterns and entry metadata for neighboring zones."""
        state = self.device_state(device_id)
        if state.get("onState") and (state.get("playlist") or state.get("impulse")):
            raise HomeAssistantError(
                "Stop the playlist or music mode before editing individual zones"
            )
        design = state.get("architectural") or {}
        if not design:
            state = self.device_state(device_id)
            pattern = state.get("pattern")
            if not pattern:
                color_b = state.get("colorB") or {}
                color = color_b.get("value", state.get("color"))
                if color is None:
                    return {}
                pattern = self.build_pattern(
                    device_id,
                    [color],
                    EFFECT_SOLID,
                    brightness=color_b.get("brightness", 255),
                )
            return {
                zone["id"]: {"zoneId": zone["id"], "pattern": deepcopy(pattern)}
                for zone in self.zones(device_id)
                if zone.get("id")
            }
        if design.get("zonePatterns") is not None:
            entries = {
                entry["zoneId"]: deepcopy(entry)
                for entry in design["zonePatterns"]
                if entry.get("zoneId") and isinstance(entry.get("pattern"), dict)
            }
            if design.get("brightness", 255) != 255:
                for entry in entries.values():
                    pattern = entry["pattern"]
                    pattern["brightness"] = round(
                        pattern.get("brightness", 255) * design["brightness"] / 255
                    )
            return entries
        if static := design.get("staticColors"):
            mapped = self.zone_states(device_id)
            selections = self.zone_pixels(device_id)
            represented = {pixel for zid in mapped for pixel in selections.get(zid, ())}
            lit = {
                pixel
                for item in static
                if item.get("color")
                for pixel in item.get("lights", [])
            }
            if not lit.issubset(represented):
                raise HomeAssistantError(
                    "This pixel design cannot be preserved as zones. Select a zone design before editing individual zones"
                )
        return {
            zone_id: {
                "zoneId": zone_id,
                "pattern": self.build_pattern(
                    device_id,
                    [spec["color"]],
                    spec["animation"],
                    brightness=spec["brightness"],
                ),
            }
            for zone_id, spec in self.zone_states(device_id).items()
        }

    async def _async_play_zones(
        self, device_id: str, entries: dict[str, dict[str, Any]]
    ) -> None:
        """Send the complete layout while preserving neighboring zone content."""
        if not entries:
            await self.async_set_power(device_id, False)
            return
        design = {
            "id": str(uuid.uuid4()),
            "name": "Home Assistant Zones",
            "brightness": 255,
            "preview": False,
            "zonePatterns": list(entries.values()),
        }
        await self.async_play_design(device_id, design)

    def _local_zone_design(
        self, device_id: str, design: dict[str, Any]
    ) -> dict[str, Any] | None:
        """Render static palettes locally or use verified firmware-native animations."""
        selections = self.zone_pixels(device_id)
        patterns = {
            entry["zoneId"]: entry["pattern"] for entry in design["zonePatterns"]
        }
        if not patterns or not all(zid in selections for zid in patterns):
            raise HomeAssistantError(
                "Cannot determine the complete pixel layout for these zones"
            )
        if any(
            pattern.get("animation") not in (EFFECT_SOLID, "motionless")
            for pattern in patterns.values()
        ):
            # Hub2 1.1.5 was verified physically to render native zonePatterns
            # over LAN. Zone IDs must already belong to the controller; HA-only
            # ranges cannot create firmware zone definitions through this API.
            firmware = str(self.settings(device_id).get("firmware") or "")
            vendor_pixels = self._zone_pixels(self._zones.get(device_id, []))
            if firmware == "1.1.5" and all(
                vendor_pixels.get(zid) == selections[zid] for zid in patterns
            ):
                return deepcopy(design)
            return None
        # Expand a motionless palette into explicit pixels. This works for
        # newly created HA-only zones as well as controller-defined zones.
        static = [
            {
                **deepcopy(item),
                "color": scale_color(item["color"], design.get("brightness", 255)),
            }
            for item in design.get("staticColors") or []
        ]
        for zid, pattern in patterns.items():
            colors = pattern.get("colors") or [0]
            groups: dict[int, list[int]] = {}
            for index, pixel in enumerate(selections[zid]):
                color = scale_color(
                    colors[index % len(colors)],
                    round(
                        pattern.get("brightness", 255)
                        * design.get("brightness", 255)
                        / 255
                    ),
                )
                groups.setdefault(color, []).append(pixel)
            static.extend(
                {"lights": lights, "color": color} for color, lights in groups.items()
            )
        return {
            "id": design.get("id") or str(uuid.uuid4()),
            "name": design.get("name") or "Home Assistant Zones",
            "preview": False,
            "brightness": 255,
            "staticColors": static,
        }

    @serialized
    async def async_play_zone_pattern(
        self, device_id: str, zone_id: str, pattern: dict[str, Any]
    ) -> None:
        """Play a saved palette in one zone without changing its neighbors."""
        if zone_id not in {z.get("id") for z in self.zones(device_id)}:
            raise HomeAssistantError("This zone no longer exists")
        desired = (
            self._zone_entries(device_id)
            if self.device_state(device_id).get("onState")
            else {}
        )
        desired[zone_id] = {"zoneId": zone_id, "pattern": deepcopy(pattern)}
        await self._async_play_zones(device_id, desired)

    @serialized
    async def async_set_zone(
        self, device_id: str, zone_id: str, spec: dict[str, Any] | None
    ) -> None:
        """Apply only the requested fields, preserving every other zone's content."""
        if zone_id not in {z.get("id") for z in self.zones(device_id)}:
            raise HomeAssistantError("This zone no longer exists")
        desired = self._zone_entries(device_id)
        if not self.device_state(device_id).get("onState") and spec is not None:
            desired = {zone_id: desired[zone_id]} if zone_id in desired else {}
        if spec is None:
            desired.pop(zone_id, None)
        else:
            entry = desired.get(
                zone_id,
                {
                    "zoneId": zone_id,
                    "pattern": self.build_pattern(device_id, [0xFFFFFF], EFFECT_SOLID),
                },
            )
            pattern = entry["pattern"]
            if "color" in spec:
                pattern["colors"] = [spec["color"]]
            if "brightness" in spec:
                pattern["brightness"] = spec["brightness"]
            if "animation" in spec:
                pattern["animation"] = (
                    "motionless"
                    if spec["animation"] == EFFECT_SOLID
                    else spec["animation"]
                )
            desired[zone_id] = entry
        await self._async_play_zones(device_id, desired)
