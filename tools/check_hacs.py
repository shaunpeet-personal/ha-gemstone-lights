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


def stage_studio(destination: Path, candidate: Path | None) -> None:
    """Check the manual ZIP against this checkout, adding the GitHub archive prefix."""
    files = {"hacs.json": (ROOT / "hacs.json").read_bytes()}
    for path in (ROOT / "custom_components").rglob("*"):
        if path.is_file() and "__pycache__" not in path.parts and path.suffix != ".pyc":
            files[path.relative_to(ROOT).as_posix()] = path.read_bytes()
    if candidate:
        with ZipFile(candidate) as package:
            assert package.testzip() is None
            assert len(package.namelist()) == len(set(package.namelist()))
            packaged = {
                name: package.read(name)
                for name in package.namelist()
                if name == "hacs.json"
                or (name.startswith("custom_components/") and not name.endswith("/"))
            }
            assert packaged == files, "Candidate differs from the checkout"
            files = packaged
    with ZipFile(destination, "w") as archive:
        folders = {p for f in files for p in Path(f).parents if p != Path(".")}
        for folder in sorted(folders):
            archive.writestr(f"studio/{folder.as_posix()}/", b"")
        for name, content in files.items():
            archive.writestr(f"studio/{name}", content)


def main() -> None:
    """Stage both archives before allowing HACS to touch its private directory."""
    if len(sys.argv) not in (2, 3) or not __debug__:
        raise SystemExit(
            "Usage: python tools/check_hacs.py hacs-2.0.5.zip [candidate.zip]"
        )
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
        stage_studio(
            stage / "studio.zip", Path(sys.argv[2]) if len(sys.argv) == 3 else None
        )
        for phases in (
            ("fresh",),
            ("upstream", "replace", "studio", "rollback", "restored"),
        ):
            config = stage / phases[0]
            with ZipFile(hacs) as release:
                release.extractall(config / "custom_components" / "hacs")
            shutil.copyfile(ROOT / "tests/vendor.py", config / "vendor.py")
            shutil.copyfile(ROOT / "tools/hacs_cycle.py", config / "cycle.py")
            for phase in phases:
                # Save a stopped synthetic config, including .storage and HACS.
                if phase == "replace":
                    backup = shutil.make_archive(str(stage / "before"), "zip", config)
                if phase == "restored":
                    config = stage / "restored"
                    shutil.unpack_archive(backup, config)
                subprocess.run(
                    [sys.executable, "-B", "-E", "-s", "cycle.py", phase],
                    cwd=config,
                    check=True,
                )


if __name__ == "__main__":
    main()
