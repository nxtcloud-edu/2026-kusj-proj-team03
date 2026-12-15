"""패키징된 ZIP을 Lambda와 같은 배치로 풀어 handler를 실제로 불러 본다(AWS 불필요).

  python tests/package/verify_zips.py      (먼저 scripts/package_lambdas.py 실행)

확인 항목
  - ZIP 항목 경로에 역슬래시가 없다(Linux Lambda에서 폴더 구조가 깨지지 않음)
  - gemini: /var/task 에 풀고 node로 index.handler를 import → 잘못된 요청은 DB 접근 없이 400
  - bedrock: 함수 ZIP(/var/task) + Layer ZIP(/opt/python) 만으로 lambda_function을 import → 같은 확인
  - Layer에 RDS CA 번들이 들어 있다
"""
import json
import os
import subprocess
import sys
import tempfile
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
BUILD = ROOT / "build"
RID = "6f1c1a8e-2a4b-4c3d-9e8f-0a1b2c3d4e5f"


def check_paths(z: Path) -> list[str]:
    names = zipfile.ZipFile(z).namelist()
    bad = [n for n in names if "\\" in n]
    assert not bad, f"{z.name}: 역슬래시 경로 {bad[:3]}"
    return names


def main() -> None:
    gem, bed, layer = BUILD / "gemini-lambda.zip", BUILD / "bedrock-lambda.zip", BUILD / "pymysql-layer.zip"
    g_names, b_names, l_names = check_paths(gem), check_paths(bed), check_paths(layer)
    for must in ("index.js", "lib/worker.js", "shared/reading-prompt.txt", "shared/tarot-prompt-data.json", "node_modules/mysql2/package.json", "node_modules/@google/genai/package.json"):
        assert must in g_names, f"gemini ZIP에 {must} 없음"
    for must in ("lambda_function.py", "shared/reading-prompt.txt", "shared/tarot-prompt-data.json"):
        assert must in b_names, f"bedrock ZIP에 {must} 없음"
    assert not any(n.startswith("pymysql/") for n in b_names), "pymysql은 함수 ZIP이 아니라 Layer에 있어야 한다"
    assert "python/pymysql/__init__.py" in l_names and "python/global-bundle.pem" in l_names
    print("ok  ZIP 구조")

    with tempfile.TemporaryDirectory() as tmp:
        task, opt = Path(tmp, "task"), Path(tmp, "opt")
        zipfile.ZipFile(gem).extractall(task / "gemini")
        zipfile.ZipFile(bed).extractall(task / "bedrock")
        zipfile.ZipFile(layer).extractall(opt)

        # Gemini: 깨끗한 디렉터리에서 ZIP 안의 node_modules만으로 import 되어야 한다
        js = (
            "const m = await import(process.argv[1]);"
            "const r1 = await m.handler({ readingId: 0, requestId: 'x' });"
            "const r2 = await m.handler({ requestContext: {}, body: '{bad' });"
            "console.log(JSON.stringify([r1, r2.statusCode]));"
        )
        url = (task / "gemini" / "index.js").as_uri()
        out = subprocess.run(["node", "--input-type=module", "-e", js, url], capture_output=True, text=True, encoding="utf-8", cwd=task / "gemini")
        assert out.returncode == 0, out.stderr
        r1, code = json.loads(out.stdout.strip().splitlines()[-1])
        assert r1["status"] == "rejected" and code == 400, out.stdout
        print("ok  gemini ZIP handler (node_modules 포함, 잘못된 요청 400)")

        # Bedrock: 시스템 site-packages 없이(-S -I) 함수 ZIP + Layer 경로만으로 import
        py = (
            "import sys, json; sys.path[:0] = [sys.argv[1], sys.argv[2]];"
            "import lambda_function as lf;"
            "r = lf.lambda_handler({'readingId': 'x', 'requestId': 'y'}, None);"
            "u = lf.lambda_handler({'requestContext': {}, 'body': json.dumps({'readingId': 0})}, None);"
            "print(json.dumps([r['status'], u['statusCode'], lf.pymysql.__file__]))"
        )
        env = {k: v for k, v in os.environ.items() if not k.startswith("PYTHON")}
        out = subprocess.run([sys.executable, "-X", "utf8", "-S", "-I", "-c", py, str(task / "bedrock"), str(opt / "python")], capture_output=True, text=True, encoding="utf-8", env=env)
        assert out.returncode == 0, out.stderr
        status, code, where = json.loads(out.stdout.strip().splitlines()[-1])
        assert status == "rejected" and code == 400
        assert Path(where).is_relative_to(opt), f"pymysql이 Layer가 아닌 곳에서 로드됨: {where}"
        print("ok  bedrock ZIP + pymysql Layer handler (잘못된 요청 400)")
    print("모든 패키지 확인 통과")


if __name__ == "__main__":
    main()
