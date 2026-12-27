# Roofline Studio development

This fork starts from [Gemstone Lights v1.8.2](https://github.com/xagon0/ha-gemstone-lights/tree/8e61ca3575a6498d7e9ec44873272811fd5601b1).
Credit for the original integration and protocol work belongs to Ethan Frances and
the upstream contributors. See the [original MIT licence](LICENSE).

The development branch shares the upstream `gemstone_lights` domain. Use a clean,
isolated HA test instance. Installing both versions into the same instance can
overwrite the same files. No Studio HACS release has been published.

## Available in this branch

- [Timeout recovery](RECOVERY.md) checks physical state before replaying a command
  through the cloud and gives each affected controller an early recovery check.
- **Read local playback** is an administrator action for taking a fresh snapshot.
  Use the whole-controller light from the entity selector. Home Assistant resolves
  the controller through its registry. The action takes no address or credentials.

To try the action in an isolated instance, open **Developer tools → Actions**,
choose **Gemstone Lights → Read local playback**, select a controller and run
the action. Inspect the `currentlyPlaying` response. Automation authors can save
the response using `response_variable` and inspect the returned `onState` and
active mode before beginning a preview.

The action shares the controller's command lock. It can check LAN while ordinary
polling is in backoff. It respects the configured LAN route and restart grace
period, leaves the selected transport unchanged and never enables LAN, writes
playback or substitutes cloud or cached state. If the read fails, the caller
should defer the preview until a safe snapshot is available.

## Path to one HACS installation

The [HACS integration layout](https://www.hacs.xyz/docs/publish/integration/)
requires one integration directory containing every required runtime file.

1. Keep one controller owner. Decide the release domain and test migration of
   config entries, entity IDs, zone references and automation actions before
   distribution. Preserve a rollback path to the original installation.
2. Ship the Studio panel and assets inside the integration. Discover controllers
   and capabilities from loaded entries. Allow any number of controllers and
   support starting with zero mapped zones. Make mapping and drafts usable
   without an active controller session.
3. Run identification, preview, playback restoration and the scheduler inside
   the integration. Expose typed HA actions for automations. Keep user-defined
   schedules and external automations optional. A clean install must work
   without custom REST commands, dashboard resources or imported blueprints.
4. Validate fresh install, upgrade, unload, intermittent connectivity and
   rollback. Test the packaged installation with a single simulated controller
   and with several. Validate HACS and hassfest and perform an opt-in hardware
   smoke test before tagging a release.

## Check the package

Use the [locked test environment](CONTRIBUTING.md). Run both commands from
the repository root.

```sh
python -m pytest
python tools/check_install.py
```

The second command stages just the component directory, tests and pytest
configuration in a temporary project. It excludes the optional blueprint tests
because their examples only ship in the source repository. The first command
includes them. This package check complements HACS validation and hassfest.

## Installation data stays local

Use synthetic fixtures and reserved documentation addresses in tests. Keep
installation settings, catalogs, mapping data, device identifiers, account
details, captures, logs, backups and generated configurations out of source
control. Obtain configuration from Home Assistant at runtime. A new user starts
with an empty library and no assumptions about controller names, building
geometry, connected equipment or calendar dates.
