"""Restore only the public React project and its image manifest from the original source archive."""
import hashlib
import sys
from pathlib import Path, PurePosixPath
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parent
SHA256 = "6a9fca6a7a55d8b90350193016b90a2dedb584c749ba604435d258ae9885e499"
MANIFEST = "work/t26/expected-images.json"


def restore(source):
    if hashlib.sha256(source.read_bytes()).hexdigest() != SHA256:
        raise SystemExit("Expected the original tarot26-source.zip (SHA-256 mismatch)")
    pending = {}
    with ZipFile(source) as archive:
        for entry in archive.infolist():
            name = entry.filename
            if entry.is_dir() or not (name.startswith("project/frontend/") or name == MANIFEST):
                continue
            parts = PurePosixPath(name).parts
            if ".." in parts or "\\" in name or ":" in name or any(x.startswith(".") for x in parts):
                raise SystemExit("Invalid source path")
            dest = ROOT.joinpath(*parts)
            if not dest.resolve().is_relative_to(ROOT) or dest.is_symlink():
                raise SystemExit("Unexpected target")
            data = archive.read(entry)
            if dest.exists():
                if dest.read_bytes() != data:
                    raise SystemExit("Preserving local changes in " + name)
                continue
            pending[dest] = data
    for dest, data in pending.items():
        dest.parent.mkdir(parents=True, exist_ok=True)
        with dest.open("xb") as stream:
            stream.write(data)
    print("Public frontend restored. Files added:", len(pending))


if __name__ == "__main__":
    if len(sys.argv) != 2:
        raise SystemExit("python restore.py /path/to/tarot26-source.zip")
    restore(Path(sys.argv[1]))
