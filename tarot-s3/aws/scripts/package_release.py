"""Build a portable release from the frontend, backend and Lambda build outputs."""
from pathlib import Path
import tarfile, zipfile, hashlib, json
ROOT=Path(__file__).resolve().parents[1]
BUILD=ROOT/'build'
def pack():
    target=BUILD/'backend.tgz'
    assert (ROOT/'backend/dist/server.js').is_file()
    assert (ROOT/'frontend/dist/index.html').is_file()
    with tarfile.open(target,'w:gz',format=tarfile.PAX_FORMAT) as tar:
        for d,prefix in [('backend/dist','dist'),('database/migrations','migrations')]:
            for p in sorted((ROOT/d).rglob('*')):
                if p.is_file() and p.suffix in ('.js','.json','.sql'):
                    tar.add(p,prefix+'/'+p.relative_to(ROOT/d).as_posix(),recursive=False)
        for p in ['package.json','package-lock.json']:tar.add(ROOT/'backend'/p,p)
    out=BUILD/'tarot21.zip'
    with zipfile.ZipFile(out,'w',compression=zipfile.ZIP_DEFLATED) as z:
        manifest={}
        def add(p,name=None):
            key=name or p.relative_to(ROOT).as_posix()
            assert p.is_file() and not p.is_symlink() and key not in manifest
            data=p.read_bytes()
            manifest[key]=hashlib.sha256(data).hexdigest()
            z.writestr(key,data)
        add(ROOT/'scripts/release21.py','__main__.py')
        add(ROOT/'scripts/check21.py','check21.py')
        for d in ('frontend/dist','infrastructure/terraform'):
            for p in sorted((ROOT/d).rglob('*')):
                if '.terraform' in p.parts or p.is_dir():continue
                if d.startswith('infrastructure') and not (p.suffix in ('.tf','.tftpl','.hcl') or p.name=='terraform.tfvars.example'):continue
                if d.startswith('frontend') and p.suffix not in ('.svg','.html','.js','.css','.jpg','.webp','.png','.woff2'):continue
                add(p)
        for n in ('backend.tgz','gemini-lambda.zip','bedrock-lambda.zip','pymysql-layer.zip'):add(BUILD/n)
        z.writestr('release.json',json.dumps(manifest,sort_keys=True,indent=2))
    print(out.name,out.stat().st_size,hashlib.sha256(out.read_bytes()).hexdigest())

if __name__=='__main__':pack()
