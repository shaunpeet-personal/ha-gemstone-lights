"""Run the HA tests against only the component folder distributed by HACS."""

import json
import shutil
import subprocess
import sys
from pathlib import Path
from tempfile import TemporaryDirectory

ROOT = Path(__file__).resolve().parents[1]


def main() -> int:
    """Isolate runtime imports from the checkout and optional blueprint examples."""
    hacs = json.loads((ROOT / "hacs.json").read_text(encoding="utf-8"))
    if hacs.get("content_in_root") or hacs.get("zip_release"):
        raise SystemExit("Review staging rules for the changed HACS package format.")
    folders = [
        item
        for item in (ROOT / "custom_components").iterdir()
        if item.is_dir() and item.name != "__pycache__"
    ]
    if len(folders) != 1:
        raise SystemExit("Expected exactly one integration under custom_components.")
    component = folders[0]
    manifest = json.loads((component / "manifest.json").read_text(encoding="utf-8"))
    if manifest["domain"] != component.name:
        raise SystemExit("The integration directory must match its domain.")

    with TemporaryDirectory(prefix="hacs-test-") as temporary:
        stage = Path(temporary)
        ignore = shutil.ignore_patterns("__pycache__", "*.pyc")
        shutil.copytree(
            component, stage / "custom_components" / component.name, ignore=ignore
        )
        shutil.copytree(ROOT / "tests", stage / "tests", ignore=ignore)
        shutil.copyfile(ROOT / "pyproject.toml", stage / "pyproject.toml")
        # Isolated mode drops the caller's PYTHONPATH. The staged pytest
        # configuration adds only the temporary project's own root.
        return subprocess.run(
            [
                sys.executable,
                "-I",
                "-m",
                "pytest",
                "--ignore=tests/test_blueprints.py",
                *sys.argv[1:],
            ],
            cwd=stage,
            check=False,
        ).returncode


if __name__ == "__main__":
    sys.exit(main())
