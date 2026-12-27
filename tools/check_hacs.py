"""Rehearse the same-domain switch in throwaway HA config directories only."""

import hashlib
import shutil
import subprocess
import sys
from pathlib import Path
from tempfile import TemporaryDirectory
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]
BASE = "8e61ca3575a6498d7e9ec44873272811fd5601b1"
HACS_205 = "97be6b824a4f38e683728cc6dd72367f6b8bad0a43428b1b3b987a3087adf413"


def main() -> None:
    """Stage both archives before allowing HACS to touch its private directory."""
    if len(sys.argv) != 2 or not __debug__:
        raise SystemExit("Usage: python tools/check_hacs.py /path/to/hacs-2.0.5.zip")
    hacs = Path(sys.argv[1])
    if hashlib.sha256(hacs.read_bytes()).hexdigest() != HACS_205:
        raise SystemExit("Expected the official HACS 2.0.5 release ZIP")
    with TemporaryDirectory(prefix="studio-hacs-") as tmp:
        stage = Path(tmp)
        subprocess.run(
            [
                "git",
                "archive",
                "--format=zip",
                "--prefix=upstream/",
                f"--output={stage / 'upstream.zip'}",
                BASE,
                "custom_components",
                "hacs.json",
            ],
            cwd=ROOT,
            check=True,
        )
        with ZipFile(stage / "studio.zip", "w") as archive:
            archive.write(ROOT / "hacs.json", "studio/hacs.json")
            for path in (ROOT / "custom_components").rglob("*"):
                if "__pycache__" not in path.parts and path.suffix != ".pyc":
                    archive.write(path, f"studio/{path.relative_to(ROOT).as_posix()}")
        for phases in (("fresh",), ("upstream", "studio", "rollback")):
            config = stage / phases[0]
            with ZipFile(hacs) as release:
                release.extractall(config / "custom_components" / "hacs")
            shutil.copyfile(ROOT / "tests/vendor.py", config / "vendor.py")
            shutil.copyfile(ROOT / "tools/hacs_cycle.py", config / "cycle.py")
            for phase in phases:
                subprocess.run(
                    [sys.executable, "-B", "-E", "-s", "cycle.py", phase],
                    cwd=config,
                    check=True,
                )


if __name__ == "__main__":
    main()
