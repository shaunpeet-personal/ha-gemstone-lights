"""One offline HA process, run only from check_hacs.py's temporary directory."""

import asyncio
import base64
import json
import logging
import os
import sys
import time
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock, patch
from zipfile import ZipFile

from aiohttp.resolver import ThreadedResolver
from aioresponses import aioresponses
from awesomeversion import AwesomeVersion
from custom_components.hacs.base import HacsBase
from custom_components.hacs.enums import HacsCategory
from custom_components.hacs.repositories.integration import HacsIntegrationRepository
from custom_components.hacs.utils.data import HacsData
from homeassistant import auth, bootstrap, config_entries, loader
from homeassistant.components import frontend, websocket_api
from homeassistant.components.frontend.storage import async_user_store
from homeassistant.const import __version__
from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er
from homeassistant.setup import async_setup_component
from pytest_socket import disable_socket
from vendor import HTTPResponse, Vendor

DOMAIN = "gemstone_lights"
PANEL = "gemstone-roofline-studio"
COMPONENT = Path("custom_components") / DOMAIN
STORAGE = Path(".storage")


class OfflineResolver(ThreadedResolver):
    """HA defers cleanup of shared DNS resolvers until shutdown."""

    real_close = ThreadedResolver.close


async def repository(hacs, kind):
    """Feed local GitHub responses to real HACS registration and installation."""
    name = (
        "xagon0" if kind == "upstream" else "shaunpeet-personal"
    ) + "/ha-gemstone-lights"
    archive = Path("..") / f"{kind}.zip"
    with ZipFile(archive) as package:
        files = {
            p.split("/", 1)[1]: package.read(p) for p in package.namelist() if "/" in p
        }
    tree = [
        SimpleNamespace(
            full_path=p.rstrip("/"), filename=Path(p).name, is_directory=p.endswith("/")
        )
        for p in sorted(files)
        if p
    ]
    manifest = json.loads(files[f"{COMPONENT}/manifest.json"])
    version = manifest["version"]
    release = SimpleNamespace(
        draft=False, prerelease="-" in version, tag_name=version, assets=[]
    )

    async def content(*, repository, path, params):
        assert repository == name
        return SimpleNamespace(
            data=SimpleNamespace(content=base64.b64encode(files[path]).decode())
        )

    remote = SimpleNamespace(
        full_name=name,
        get_tree=AsyncMock(return_value=tree),
        attributes={"id": 100 if kind == "upstream" else 101, "default_branch": "main"},
    )
    hacs.github = SimpleNamespace(
        get_repo=AsyncMock(return_value=remote),
        client=SimpleNamespace(last_response=SimpleNamespace(etag=kind)),
    )
    hacs.githubapi = SimpleNamespace(
        repos=SimpleNamespace(
            contents=SimpleNamespace(get=content),
            releases=SimpleNamespace(
                list=AsyncMock(return_value=SimpleNamespace(data=[release]))
            ),
        )
    )
    repo = hacs.repositories.get_by_full_name(name) or HacsIntegrationRepository(
        hacs, name
    )
    repo.data.show_beta = release.prerelease
    await repo.async_registration()
    assert repo.display_available_version == version
    assert version in repo.data.published_tags
    if release.prerelease:
        assert repo.data.prerelease == version
        assert repo.data.last_version is None
    assert repo.validate.success and repo.data.domain == DOMAIN
    assert repo.repository_manifest.name == manifest["name"]
    assert Path(repo.localpath) == COMPONENT.resolve()
    hacs.repositories.register(repo)
    return repo


async def switch(hacs, previous, kind):
    """Remove only the old HACS download. Never remove the HA entry."""
    repo = await repository(hacs, kind)
    if previous:
        await previous.uninstall()
        assert not previous.data.installed
    assert not COMPONENT.exists()
    archive = Path("..") / f"{kind}.zip"
    version = repo.display_available_version
    url = f"https://github.com/{repo.data.full_name}/archive/refs/tags/{version}.zip"
    metadata = (
        f"https://raw.githubusercontent.com/{repo.data.full_name}/{version}/hacs.json"
    )

    async def download(requested, **kwargs):
        if requested == metadata:
            with ZipFile(archive) as package:
                return package.read(f"{kind}/hacs.json")
        assert requested == url
        return archive.read_bytes()

    with patch.object(hacs, "async_download_file", download):
        await repo.async_download_repository(ref=version)
    assert repo.data.installed and repo.data.installed_version == version
    assert [r for r in hacs.repositories.list_all if r.data.installed] == [repo]
    await hacs.data.async_force_write()
    with ZipFile(archive) as package:
        prefix = f"{kind}/{COMPONENT}/"
        assert {
            str(p.relative_to(COMPONENT)): p.read_bytes()
            for p in COMPONENT.rglob("*")
            if p.is_file()
        } == {
            p.removeprefix(prefix): package.read(p)
            for p in package.namelist()
            if p.startswith(prefix) and not p.endswith("/")
        }
    return repo


def authenticate(user, password=None):
    """Use only synthetic Cognito data."""
    payload = base64.urlsafe_b64encode(
        json.dumps({"exp": time.time() + 3600}).encode()
    ).decode()
    user.access_token = user.id_token = f"header.{payload}.signature"
    user.refresh_token = "refresh"


async def restore_or_install(hass, phase):
    """Open the HACS store in the new process or perform a clean download."""
    hacs = HacsBase()
    hacs.hass = hass
    hacs.core.config_path = Path.cwd()
    hacs.core.ha_version = AwesomeVersion(__version__)
    hacs.common.categories.add(HacsCategory.INTEGRATION)
    hacs.data = HacsData(hacs)
    assert await hacs.data.restore()
    studio = phase in ("fresh", "studio")
    kind = "studio" if studio else "upstream"
    if phase in ("fresh", "upstream"):
        repo = await switch(hacs, None, kind)
    else:
        (repo,) = [r for r in hacs.repositories.list_all if r.data.installed]
        assert repo.data.domain == DOMAIN
        assert (
            repo.data.installed_version
            == json.loads((COMPONENT / "manifest.json").read_text())["version"]
        )
        assert repo.data.full_name.startswith(
            "shaunpeet-personal/" if studio else "xagon0/"
        )
    return hacs, repo


async def seed_existing_install(hass, registry):
    """Exercise real renames and local catalog persistence before the switch."""
    for uid, label in (("hub_light", "controller"), ("hub_zone_front", "zone")):
        registry.async_update_entity(
            registry.async_get_entity_id("light", DOMAIN, uid),
            new_entity_id=f"light.renamed_{label}",
        )
    await hass.async_block_till_done()
    await hass.services.async_call(
        DOMAIN,
        "save_content",
        {
            "controller": "light.renamed_controller",
            "kind": "pattern",
            "name": "Synthetic",
            "content": {"colors": [255, 65280], "animation": "chase", "speed": 42},
        },
        blocking=True,
    )
    preferences = await async_user_store(hass, "synthetic")
    await preferences.async_set_item("example_preferences", {"compact": True})
    Path("automations.yaml").write_text(
        json.dumps(
            [
                {
                    "alias": "Synthetic reference",
                    "triggers": [{"trigger": "event", "event_type": "synthetic_event"}],
                    "actions": [
                        {
                            "action": "light.turn_on",
                            "target": {"entity_id": "light.renamed_zone"},
                        }
                    ],
                }
            ]
        )
    )


async def verify_library(hass, entry, identities):
    """Save synthetic data through the installed panel's admin API, then reload."""
    admin = await hass.auth.async_create_user("Test admin", group_ids=["system-admin"])
    responses = asyncio.Queue()
    connection = websocket_api.ActiveConnection(
        logging.getLogger(__name__), hass, responses.put_nowait, admin, None, None
    )

    async def request(index, **payload):
        connection.async_handle(
            {"id": index, "type": f"{DOMAIN}/studio/workspace", **payload}
        )
        message = await asyncio.wait_for(responses.get(), timeout=10)
        if not isinstance(message, dict):
            message = json.loads(message)
        assert message["success"], message
        return message["result"]

    try:
        initial = await request(1, op="load")
        assert not any(
            initial[k] for k in ("maps", "drafts", "shows", "schedules", "session")
        )
        first, second = (identities[f"{name}_light"][2] for name in ("hub", "second"))
        assert set(initial["controllers"]) == {first, second}
        assert not initial["controllers"][second]["native"]
        layout = {
            "counts": [24],
            "runs": [
                {
                    "name": "Edge",
                    "start": 1,
                    "end": 10,
                    "skip": [5],
                    "side": "Front",
                    "direction": 2,
                    "x": 0,
                    "y": 0,
                    "height": 4,
                    "finish": 4,
                    "peak": 3,
                }
            ],
        }
        show = {
            "name": "Example",
            "brightness": 135,
            "allow_speed": False,
            "allow_brightness": True,
            "groups": [
                {
                    "name": "Static",
                    "controller": device,
                    "counts": [24],
                    "bulbs": [1, 2, 4],
                    "colors": [255],
                    "level": 170,
                    "bulb_levels": {"1": 0, "2": 80, "4": 255},
                }
                for device in (first, second)
            ],
        }
        layout["show_zones"] = [{"name": "Private label", "bulbs": [1, 2, 4]}]
        show["groups"][0]["sources"] = [
            {
                "controller": first,
                "kind": "zone",
                "name": "Private label",
                "bulbs": [1, 2, 4],
            }
        ]
        show["groups"][1]["sources"] = []
        for rev, (section, key, value) in enumerate(
            (
                ("maps", first, layout),
                ("drafts", "1" * 32, show),
                ("shows", "2" * 32, show),
                (
                    "schedules",
                    "3" * 32,
                    {
                        "name": "Rotation",
                        "minutes": 10,
                        "shows": ["2" * 32],
                        "annual": True,
                        "start": "2025-12-31",
                        "end": "2026-01-02",
                        "enabled": False,
                    },
                ),
            )
        ):
            saved = await request(
                rev + 2, op="save", revision=rev, section=section, key=key, value=value
            )
        assert await hass.config_entries.async_reload(entry.entry_id)
        assert await request(6, op="load") == saved
        assert saved["schedules"]["3" * 32]["order"] == "random"
        assert saved["selection"]["eligible"] == []
        assert saved["shows"]["2" * 32]["groups"] == [
            {**group, "reverse": False, "speed": 128} for group in show["groups"]
        ]
        content = (STORAGE / f"{DOMAIN}.studio_library").read_bytes()
        library = json.loads(content)["data"]
        assert library["revision"] == 4
        assert "Private label" not in json.dumps(library["shows"])
        Path("saved-library.json").write_bytes(content)
    finally:
        connection.async_handle_close()


async def exercise(hass, phase, vendor):
    # Given two simulated controllers, one with native zones and one without.
    vendor.devices.append({"id": "second", "name": "Second", "online": True})
    vendor.states["second"] = {"onState": False}
    for device in vendor.devices:
        device["hub"] = {"pixelCount": [24]}
    hacs, repo = await restore_or_install(hass, phase)
    studio = phase in ("fresh", "studio")
    initial = phase in ("fresh", "upstream")
    assert await async_setup_component(hass, "frontend", {})
    assert await async_setup_component(hass, DOMAIN, {})
    await hass.async_start()
    if initial:
        flow = await hass.config_entries.flow.async_init(
            DOMAIN, context={"source": "user"}
        )
        flow = await hass.config_entries.flow.async_configure(
            flow["flow_id"], {"next_step_id": "cloud"}
        )
        result = await hass.config_entries.flow.async_configure(
            flow["flow_id"], {"email": "test@example.invalid", "password": "test"}
        )
        assert result["type"] == "create_entry", result
    await hass.async_block_till_done()
    (entry,) = hass.config_entries.async_loaded_entries(DOMAIN)
    registry = er.async_get(hass)
    if phase == "upstream":
        await seed_existing_install(hass, registry)
    # When each package loads the same config, compare IDs, membership and targets.
    identities = {
        row.unique_id: [row.entity_id, row.id, row.device_id, row.config_entry_id]
        for row in registry.entities.values()
        if row.platform == DOMAIN
    }
    assert {
        "hub_light",
        "second_light",
        "hub_zone_front",
        "hub_zone_back",
    } <= identities.keys()
    # Studio adds one library switch, independent of the existing devices.
    # Check its lifecycle separately so the upstream snapshot stays exact.
    studio_switch = identities.pop("roofline_studio", None)
    switch_record = Path("studio-switch.json")
    if studio:
        assert studio_switch and studio_switch[0] == "switch.roofline_studio"
        assert studio_switch[2:] == [None, entry.entry_id]
        assert hass.states.is_state(studio_switch[0], "off")
        switch_record.write_text(json.dumps(studio_switch))
    elif phase == "rollback":
        installed = json.loads(switch_record.read_text())
        if studio_switch:
            assert studio_switch == installed
        state = hass.states.get(installed[0])
        assert state is None or state.state == "unavailable"
    else:
        assert studio_switch is None and not switch_record.exists()
    assert all(hass.states.get(row[0]) for row in identities.values())
    for name in (
        "read_local_playback",
        "get_studio",
        "start_current_schedule",
        "stop_current_schedule",
        "start_show",
        "stop_show",
        "start_schedule",
        "stop_schedule",
    ):
        assert hass.services.has_service(DOMAIN, name) == studio
    assert frontend.async_panel_exists(hass, PANEL) == studio
    if studio:
        panel = hass.data[frontend.DATA_PANELS][PANEL]
        assert panel.require_admin
        assert (
            panel.config["_panel_custom"]["module_url"] == "/gemstone_lights/studio.js"
        )
        for filename in (
            "studio.js",
            "editor.js",
            "setup.js",
            "geometry.js",
            "preview.js",
            "scene.js",
            "designer.js",
            "selection.js",
            "show_zones.js",
        ):
            assert (COMPONENT / filename).is_file()
        await verify_library(hass, entry, identities)
    if phase == "rollback":
        assert (STORAGE / f"{DOMAIN}.studio_library").read_bytes() == Path(
            "saved-library.json"
        ).read_bytes()
    if phase == "restored":
        assert not (STORAGE / f"{DOMAIN}.studio_library").exists()
        assert not Path("saved-library.json").exists()
    snapshot = {
        "entities": identities,
        "catalog": entry.runtime_data.catalog.export("hub"),
        "entry": [
            entry.entry_id,
            entry.unique_id,
            entry.version,
            entry.minor_version,
            dict(entry.data),
            dict(entry.options),
        ],
    }
    baseline = Path("identities.json")
    if phase == "upstream":
        baseline.write_text(json.dumps(snapshot))
    elif not initial:
        assert json.loads(baseline.read_text()) == snapshot
        automation = json.loads(Path("automations.yaml").read_text())[0]
        target = automation["actions"][0]["target"]["entity_id"]
        assert registry.async_get(target).unique_id == "hub_zone_front"
        preferences = await async_user_store(hass, "synthetic")
        assert preferences.data == {"example_preferences": {"compact": True}}
    # Then there is one owner, no lighting writes, and no residue after replacement.
    if phase in ("replace", "studio"):
        await switch(hacs, repo, "studio" if phase == "replace" else "upstream")
        assert hass.config_entries.async_loaded_entries(DOMAIN) == [entry]
    assert await hass.config_entries.async_unload(entry.entry_id)
    assert not frontend.async_panel_exists(hass, PANEL)
    assert not vendor.writes
    print(f"HA {__version__} {phase}: {len(identities)} entities, no writes")


async def main():
    if Path(__file__).name != "cycle.py" or not Path("../studio.zip").is_file():
        raise SystemExit("Run tools/check_hacs.py instead")
    disable_socket(allow_unix_socket=True)
    os.environ.update(
        AWS_EC2_METADATA_DISABLED="true",
        AWS_ACCESS_KEY_ID="testing",
        AWS_SECRET_ACCESS_KEY="testing",
    )
    hass = HomeAssistant(str(Path.cwd()))
    hass.config.skip_pip = True
    loader.async_setup(hass)
    hass.config_entries = config_entries.ConfigEntries(hass, {})
    await loader.async_get_custom_components(hass)
    assert await bootstrap.async_load_base_functionality(hass)
    hass.auth = await auth.auth_manager_from_config(hass, [], [])
    try:
        with (
            patch(
                "homeassistant.helpers.aiohttp_client._async_make_resolver",
                return_value=OfflineResolver(),
            ),
            patch.object(
                hass.loop, "create_server", return_value=Mock(spec=asyncio.Server)
            ),
            patch(
                "homeassistant.components.http.async_get_source_ip",
                return_value="127.0.0.1",
            ),
            patch("bluetooth_adapters.systems.linux.LinuxAdapters.refresh"),
            patch("bluetooth_adapters.systems.linux.LinuxAdapters.history", {}),
            patch("aioresponses.core.ClientResponse", HTTPResponse),
            aioresponses() as http,
            patch("pycognito.Cognito.authenticate", authenticate),
            patch("pycognito.Cognito.renew_access_token", authenticate),
        ):
            await exercise(hass, sys.argv[1], Vendor(http))
    finally:
        await hass.async_stop(force=True)


if __name__ == "__main__":
    asyncio.run(main())
