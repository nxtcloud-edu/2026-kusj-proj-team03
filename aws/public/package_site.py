import subprocess
from pathlib import Path
import hashlib,re,base64,sys,json
w=Path('work/t26');w.mkdir(exist_ok=True,parents=True)
d=Path('../frontend/website/dist')
s=(d/'index.html').read_text('utf8')
js=next((d/'assets').glob('*.js')).read_text('utf8').strip()
css=next((d/'assets').glob('*.css')).read_text('utf8').strip()
assert not re.search(r'(?i)</script|gemini|nova[-/ ]|/api/|localhost|127[.]0[.]0[.]1|aws_access_key|aws_secret|db_(host|user|name|password)|fetch\(|xmlhttprequest|VITE_|\.lambda-url\.|\.rds\.amazonaws|AIza[a-z0-9_-]{27}|AKIA[A-Z0-9]{16}',js)
assert '</style' not in css and 'url(' not in css
s=re.sub(r'  <script type="module" crossorigin src="[^"]+"></script>\n','',s)
s=re.sub(r'  <link rel="stylesheet" crossorigin href="[^"]+">','',s)
sha=base64.b64encode(hashlib.sha256(js.encode()).digest()).decode()
csp="default-src 'none'; base-uri 'none'; form-action 'none'; object-src 'none'; connect-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; script-src 'sha256-"+sha+"'"
s=s.replace('<meta charset="utf-8">','<meta charset="utf-8">\n  <meta http-equiv="Content-Security-Policy" content="'+csp+'">')
s=s.replace('</head>','  <link rel="icon" href="/tarot-gg/releases/0f160b9d413317ccedcf06f6/card-back.svg">\n<style>'+css+'</style></head>')
s=s.replace('</body>','<script type="module">'+js+'</script></body>')
b=s.encode()
(w/'index.html').write_bytes(b)
assets=json.loads(Path('work/t26/expected-images.json').read_text('utf8'))
assert len(assets)==84
for name,(size,h) in assets.items():
 data=(Path('../frontend/public')/name).read_bytes()
 if len(data)!=size or hashlib.sha256(data).hexdigest()!=h:raise ValueError('이미지 해시 불일치 '+name)
(w/'images.json').write_bytes(json.dumps(assets,sort_keys=True,separators=(',',':')).encode())
import hashlib,zipfile,json
w=Path('work/t26')
body=(w/'deploy.in').read_text("utf8").replace('@HASH@',hashlib.sha256((w/'index.html').read_bytes()).hexdigest()).replace('@MANIFEST@',hashlib.sha256((w/'images.json').read_bytes()).hexdigest())
compile(body,'__main__.py','exec')
(w/'runner.py').write_bytes(body.encode('utf8'))
with zipfile.ZipFile(w/'tarot26.zip','w',zipfile.ZIP_DEFLATED,compresslevel=9) as z:
 z.writestr('__main__.py',body.encode('utf-8'))
 for n in ('index.html','images.json'):z.write(w/n,'site/'+n)
 if (w/'README.md').exists():z.write(w/'README.md','README.md')
print('size', (w/'tarot26.zip').stat().st_size)
r=subprocess.run([sys.executable,str(w/'tarot26.zip'),'--check'],capture_output=True,timeout=15)
print('check',r.returncode,r.stdout.decode('utf8','replace'),r.stderr.decode('utf8','replace')[:200])
if r.returncode:raise SystemExit(r.returncode)
import shutil
www=w/'preview'
www.mkdir(exist_ok=True)
shutil.copyfile(w/'index.html',www/'index.html')
for name in assets:
 dest=www/'tarot-gg/releases/0f160b9d413317ccedcf06f6'/name
 dest.parent.mkdir(exist_ok=True,parents=True)
 shutil.copyfile(Path('../frontend/public')/name,dest)
print('Preview ready. python -m http.server 8026 --bind 127.0.0.1 --directory work/t26/preview')
