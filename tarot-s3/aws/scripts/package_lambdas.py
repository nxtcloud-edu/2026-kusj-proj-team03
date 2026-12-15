"""Lambda 배포 ZIP 3개를 build/ 에 만든다(Windows/macOS/Linux 공통).

  python scripts/package_lambdas.py [--skip-ca]

만드는 파일
  build/gemini-lambda.zip   index.js, lib/, shared/, package.json, node_modules(운영 의존성만)
  build/bedrock-lambda.zip  lambda_function.py, shared/
  build/pymysql-layer.zip   python/pymysql/, python/global-bundle.pem (Amazon RDS CA 번들)

ZIP 항목 경로는 항상 '/'를 쓴다(PowerShell 5.1 Compress-Archive의 역슬래시 경로 문제를 피한다).
의존성(@google/genai, mysql2, pymysql)은 모두 순수 JS/Python이라 arm64 Lambda에서 그대로 동작한다.
"""
from __future__ import annotations

import argparse
import hashlib
import shutil
import subprocess
import sys
import tempfile
import urllib.request
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
BUILD = ROOT / "build"
SHARED = ROOT / "lambda" / "shared"
SHARED_FILES = ["reading-prompt.txt", "tarot-prompt-data.json", "reading-schema.json"]
RDS_CA_URL = "https://truststore.pki.rds.amazonaws.com/global/global-bundle.pem"
PYMYSQL_VERSION = "1.1.2"
# 결정적 ZIP: 같은 소스면 같은 해시가 나와 Terraform source_code_hash가 불필요하게 바뀌지 않는다.
FIXED_TIME = (2020, 1, 1, 0, 0, 0)


def add_tree(zf: zipfile.ZipFile, src: Path, arc_prefix: str, skip=lambda p: False) -> int:
    n = 0
    for p in sorted(src.rglob("*")):
        rel = p.relative_to(src)
        if p.is_dir() or skip(rel):
            continue
        add_file(zf, p, f"{arc_prefix}{rel.as_posix()}")
        n += 1
    return n


def add_file(zf: zipfile.ZipFile, path: Path, arcname: str) -> None:
    info = zipfile.ZipInfo(arcname, FIXED_TIME)
    info.compress_type = zipfile.ZIP_DEFLATED
    info.external_attr = 0o644 << 16
    zf.writestr(info, path.read_bytes())


def run(cmd: list[str], cwd: Path) -> None:
    print("+", " ".join(cmd), f"(cwd={cwd.relative_to(ROOT) if cwd.is_relative_to(ROOT) else cwd})")
    subprocess.run(cmd, cwd=cwd, check=True, shell=sys.platform == "win32")


def sha256(p: Path) -> str:
    return hashlib.sha256(p.read_bytes()).hexdigest()[:16]


def package_gemini() -> Path:
    src = ROOT / "lambda" / "gemini"
    with tempfile.TemporaryDirectory() as tmp:
        stage = Path(tmp)
        for name in ("package.json", "package-lock.json"):
            shutil.copy2(src / name, stage / name)
        run(["npm", "ci", "--omit=dev", "--no-audit", "--no-fund", "--ignore-scripts"], stage)
        out = BUILD / "gemini-lambda.zip"
        with zipfile.ZipFile(out, "w") as zf:
            add_file(zf, src / "index.js", "index.js")
            add_file(zf, src / "package.json", "package.json")
            add_tree(zf, src / "lib", "lib/")
            for f in SHARED_FILES:
                add_file(zf, SHARED / f, f"shared/{f}")
            n = add_tree(zf, stage / "node_modules", "node_modules/", skip=lambda r: r.parts[0] == ".bin" or r.suffix in {".md", ".map", ".ts"} and r.name != "index.d.ts")
        print(f"  {out.name}: node_modules {n} files, {out.stat().st_size / 1e6:.1f} MB, sha256 {sha256(out)}")
        return out


def package_bedrock() -> Path:
    src = ROOT / "lambda" / "bedrock"
    out = BUILD / "bedrock-lambda.zip"
    with zipfile.ZipFile(out, "w") as zf:
        add_file(zf, src / "lambda_function.py", "lambda_function.py")
        for f in SHARED_FILES:
            add_file(zf, SHARED / f, f"shared/{f}")
    print(f"  {out.name}: {out.stat().st_size / 1e3:.1f} KB, sha256 {sha256(out)}")
    return out


def package_layer(skip_ca: bool, use_installed: bool = False) -> Path:
    layer_dir = ROOT / "lambda" / "layers" / "pymysql"
    layer_dir.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory() as tmp:
        target = Path(tmp) / "python"
        if use_installed:
            import importlib.metadata
            import pymysql
            dist = importlib.metadata.distribution("PyMySQL")
            if dist.version != PYMYSQL_VERSION:
                raise RuntimeError("PyMySQL version mismatch")
            shutil.copytree(Path(pymysql.__file__).parent, target / "pymysql", ignore=shutil.ignore_patterns("__pycache__"))
            for file in dist.files or ():
                if file.name in ("METADATA", "LICENSE") and ".dist-info" in file.as_posix():
                    dst = target / file
                    dst.parent.mkdir(parents=True, exist_ok=True)
                    shutil.copy2(dist.locate_file(file), dst)
        else:
            run([sys.executable, "-m", "pip", "install", "--quiet", "--no-compile", "--target", str(target), f"pymysql=={PYMYSQL_VERSION}"], ROOT)
        ca = layer_dir / "global-bundle.pem"
        if not skip_ca:
            print(f"+ download {RDS_CA_URL}")
            with urllib.request.urlopen(RDS_CA_URL, timeout=30) as r:
                data = r.read()
            if b"BEGIN CERTIFICATE" not in data:
                raise SystemExit("RDS CA 번들 형식이 올바르지 않습니다.")
            ca.write_bytes(data)
        if not ca.is_file():
            raise SystemExit(f"{ca} 가 없습니다. --skip-ca 없이 실행해 내려받으세요.")
        shutil.copy2(ca, target / "global-bundle.pem")
        out = BUILD / "pymysql-layer.zip"
        with zipfile.ZipFile(out, "w") as zf:
            add_tree(zf, target, "python/", skip=lambda r: "__pycache__" in r.parts or r.parts[0].endswith(".dist-info") and r.name not in {"METADATA", "LICENSE"})
        print(f"  {out.name}: {out.stat().st_size / 1e3:.1f} KB, sha256 {sha256(out)}")
        return out


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--skip-ca", action="store_true", help="RDS CA 번들을 다시 내려받지 않고 lambda/layers/pymysql/global-bundle.pem을 쓴다")
    ap.add_argument("--installed-pymysql", action="store_true", help="Use installed, version-matched PyMySQL without downloading")
    args = ap.parse_args()
    BUILD.mkdir(exist_ok=True)
    for f in SHARED_FILES:
        if not (SHARED / f).is_file():
            raise SystemExit(f"{SHARED / f} 가 없습니다. scripts/export-tarot-data.py를 먼저 실행하세요.")
    package_gemini()
    package_bedrock()
    package_layer(args.skip_ca, args.installed_pymysql)
    print("완료:", BUILD)


if __name__ == "__main__":
    main()
