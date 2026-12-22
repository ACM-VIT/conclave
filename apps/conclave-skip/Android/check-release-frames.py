import argparse
import hashlib
import re
import subprocess
from zipfile import ZipFile


def check(apk, dexdump):
    with ZipFile(apk) as archive:
        manifest = archive.read("assets/crash-code-frames.bin")
    if not manifest or len(manifest) % 8:
        raise SystemExit("Missing or incomplete crash frame hashes")
    expected = {manifest[i:i + 8] for i in range(0, len(manifest), 8)}
    found = set()
    name = None
    with subprocess.Popen([dexdump, apk], stdout=subprocess.PIPE) as process:
        for line in process.stdout:
            if line.startswith(b"  Class descriptor"):
                match = re.search(rb"'L((?:conclave|skip)/[^;]+);'", line)
                name = match[1].replace(b"/", b".") if match else None
            elif name and line.startswith(b"  source_file_idx"):
                source = re.search(rb"\((.*)\)", line)
                if source:
                    found.add(hashlib.sha256(name + b"\t" + source[1]).digest()[:8])
                name = None
        if process.wait():
            raise SystemExit("dexdump failed")
    print(f"{len(expected & found)} of {len(expected)} crash frame hashes match the APK")
    if not expected <= found:
        raise SystemExit("Release DEX lost class names or source files from the crash manifest")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("apk")
    parser.add_argument("--dexdump", default="dexdump")
    args = parser.parse_args()
    check(args.apk, args.dexdump)
