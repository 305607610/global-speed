"""Create a store-ready ZIP with POSIX entry names.

Usage: python -I tools/make_zip.py <stage_dir> <zip_path>

Windows ZIP creators sometimes write backslashes into entry names. The Chrome
Web Store expects manifest.json at the archive root with forward-slash paths,
so this helper writes entries explicitly.
"""

import sys
import zipfile
from pathlib import Path


def main() -> None:
    if len(sys.argv) != 3:
        raise SystemExit("usage: make_zip.py <stage_dir> <zip_path>")

    stage = Path(sys.argv[1])
    destination = Path(sys.argv[2])
    destination.parent.mkdir(parents=True, exist_ok=True)

    with zipfile.ZipFile(
        destination,
        mode="w",
        compression=zipfile.ZIP_DEFLATED,
        compresslevel=9,
    ) as archive:
        for path in sorted(stage.rglob("*")):
            if not path.is_file():
                continue
            name = path.relative_to(stage).as_posix()
            archive.write(path, name)
            print(name)


if __name__ == "__main__":
    main()