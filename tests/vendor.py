"""Stateful external HTTP boundary used by behavior tests."""

import asyncio
import json
import re
from copy import deepcopy
from types import SimpleNamespace

from aiohttp import ClientResponse
from aioresponses import CallbackResult


class HTTPResponse(ClientResponse):
    """Bridge aioresponses 0.7.9 to aiohttp 3.14's new writer argument."""

    def __init__(self, *args, **kwargs):
        super().__init__(*args, stream_writer=SimpleNamespace(output_size=0), **kwargs)


class Vendor:
    """Emulate only vendor network responses, never integration helpers."""

    def __init__(self, http):
        self.devices = [{"id": "hub", "name": "House", "online": True}]
        self.states = {"hub": {"onState": True, "color": 255}}
        self.local_states = {}
        self.settings = {}
        self.reject_local_writes = set()
        self.power_only_starts = set()
        self.post_write_readbacks = {}
        self.settings_failures = {}
        self.hold_play_reply = False
        self.on_lan_request = None
        self.lost_replies = set()
        self.zones = {
            "hub": [
                {"id": "front", "name": "Front", "lights": [10, 11, 12]},
                {"id": "back", "name": "Back", "lights": [13, 14, 15]},
            ]
        }
        self.designs = []
        self.folders = []
        self.patterns = {}
        self.writes = []
        self.failures = {}
        self.cloud_offline = False
        self.echo_writes = True
        self.first_write_started = None
        self.release_first_write = None
        cloud = re.compile(
            r"https://mytpybpq12\.execute-api\.us-west-2\.amazonaws\.com/.*"
        )
        local = re.compile(r"http://192\.0\.2\.\d+/.*")
        http.get(cloud, callback=self.cloud, repeat=True)
        http.put(cloud, callback=self.cloud, repeat=True)
        http.post(cloud, callback=self.cloud, repeat=True)
        http.get(local, callback=self.local, repeat=True)
        http.post(local, callback=self.local, repeat=True)

    async def cloud(self, url, **kwargs):
        path = url.path.removeprefix("/prod")
        query_path = f"{path}?{url.query_string}"
        if query_path in self.failures:
            return CallbackResult(status=self.failures[query_path])
        if self.cloud_offline or path in self.failures:
            return CallbackResult(status=self.failures.get(path, 503))
        device = url.query.get("deviceOrGroupId", url.query.get("deviceId", "hub"))
        if path == "/deviceControl/softReboot":
            self.writes.append(("cloud", device, path, dict(url.query)))
            return CallbackResult(payload={"data": None})
        if "json" in kwargs and kwargs["json"] is not None:
            body = deepcopy(kwargs["json"])
            self.writes.append(("cloud", device, path, body))
            if path == "/deviceControl/deviceSettings":
                for info in self.devices:
                    if info["id"] == device:
                        info.setdefault("hub", {}).update(body)
            if len(self.writes) == 1 and self.release_first_write is not None:
                self.first_write_started.set()
                await self.release_first_write.wait()
            if self.echo_writes and path != "/deviceControl/deviceSettings":
                if "onState" in body:
                    self.states.setdefault(device, {}).update(body)
                else:
                    self.states[device] = {"onState": True, **deepcopy(body)}
                    design = self.states[device].get("architectural") or {}
                    if design.get("zonePatterns"):
                        # Observed on Hub2 1.1.5: cloud play copies the master
                        # brightness into every nested pattern's reported level.
                        design.setdefault("staticColors", [])
                        for entry in design["zonePatterns"]:
                            entry["pattern"]["brightness"] = design.get(
                                "brightness", 255
                            )
            return CallbackResult(payload={"data": None})
        data = {
            "/homegroup/list": [{"id": "home"}],
            "/homegroup/devices": self.devices,
            "/deviceControl/currentlyPlaying": self.states.get(
                device, {"onState": False}
            ),
            "/deviceControl/zone/list": self.zones.get(device, []),
            "/deviceControl/architectural/list": self.designs,
            "/folders/list": self.folders,
            "/folders/pattern/list": self.patterns.get(url.query.get("folderId"), []),
            "/downloads/folders/listGemstoneManaged": [],
            "/downloads/folders/pattern/listGemstoneManaged": [],
        }[path]
        return CallbackResult(payload={"data": deepcopy(data)})

    async def local(self, url, **kwargs):
        if url.path in self.failures:
            return CallbackResult(status=self.failures[url.path])
        device = next(
            (
                d["id"]
                for d in self.devices
                if (d.get("hub") or {}).get("localIp") == url.host
            ),
            "hub",
        )
        if self.on_lan_request:
            await self.on_lan_request(device, url.path)
        if "data" in kwargs:
            playing = json.loads(kwargs["data"])["state"]["desired"]["currentlyPlaying"]
            self.writes.append(("local", device, url.path, deepcopy(playing)))
            if device in self.reject_local_writes:
                return CallbackResult(status=503)
            if device in self.power_only_starts and playing.get("onState"):
                self.states[device]["onState"] = True
                return CallbackResult(status=200)
            native_zones = (playing.get("architectural") or {}).get(
                "zonePatterns"
            ) or []
            missing_identity = any(
                not (zone.get("pattern") or {}).get("id")
                or not (zone.get("pattern") or {}).get("name")
                for zone in native_zones
            )
            # Hub2 1.1.5 acknowledges but does not apply native zone patterns
            # without identity fields (observed during 1.6.0 candidate testing).
            if self.echo_writes and not missing_identity:
                self.states.setdefault(device, {}).update(playing)
            if device in self.lost_replies:
                self.lost_replies.remove(device)
                raise TimeoutError
            if self.hold_play_reply:
                self.hold_play_reply = False
                await asyncio.sleep(4)
            return CallbackResult(status=200)
        key = (
            "currentlyPlaying"
            if url.path.endswith("currently-playing")
            else "hubSettings"
        )
        data = (
            self.local_states.get(device, self.states[device])
            if key == "currentlyPlaying"
            else self.settings.get(device, {"firmware": "1.1.5"})
        )
        if key == "hubSettings" and self.settings_failures.get(device):
            self.settings_failures[device] -= 1
            return CallbackResult(status=503)
        if (
            key == "currentlyPlaying"
            and self.post_write_readbacks.get(device)
            and any(write[1] == device for write in self.writes)
        ):
            data = self.post_write_readbacks[device].pop(0)
            if isinstance(data, int):
                return CallbackResult(status=data)
        return CallbackResult(payload={"state": {"reported": {key: deepcopy(data)}}})
