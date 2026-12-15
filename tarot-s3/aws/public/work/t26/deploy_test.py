import sys,os,tempfile,zipfile,json,hashlib,contextlib,io
from pathlib import Path
from unittest.mock import patch
sys.path.insert(0,'work/t26')
os.environ.update(TAROT_AWS_USER='test-tarot', TAROT_AWS_ACCOUNT_ID='0'*12, TAROT_WEBSITE_BUCKET='test-tarot-s3')
import runner as m
m.ZIP=Path('work/t26/tarot26.zip')
html,images=m.verify()
assets={m.IMAGES+k:(Path("../frontend/public")/k).read_bytes() for k in images}
def run_case(name,config,expected,*,home=False,deny_site=False,deny_root=False,fail_asset=False):
    global active
    active=config
    writes=[]
    files={**assets}
    if home:files['index.html']=b'class site'
    def cli(cmd):
        global active
        if cmd[1]=='get-bucket-website':
            if active=='absent':return 'NoSuchWebsiteConfiguration',None
            if active=='unknown':return 'AccessDenied',None
            if active=='routed':return 'OK',dict(RedirectAllRequestsTo={'HostName':'another.example'})
            return 'OK',dict(IndexDocument={'Suffix':'index.html'})
        if cmd[1]=='put-bucket-website':
            assert active=='absent'
            if deny_site:return 'AccessDenied',None
            active='active';return 'OK',None
        assert cmd[1]=='put-object' and cmd[cmd.index('--if-none-match')+1]=='*'
        key=cmd[cmd.index('--key')+1]
        if key in files:return 'PreconditionFailed',None
        if deny_root and not key.startswith('tarot-gg/'):return 'AccessDenied',None
        data=Path(cmd[cmd.index('--body')+1]).read_bytes()
        assert data==html
        files[key]=data
        writes.append(key)
        return 'OK',None
    def get(url,limit):
        if url.startswith(m.REST):k=url[len(m.REST):]
        else:
            assert url.startswith(m.WEB)
            if active=='absent':return (404,b'','')
            if active=='routed':return (302,b'','')
            k=url[len(m.WEB):]
            if not k or k.endswith('/'):k+='index.html'
        if k not in files:return 404,b'',''
        b=files[k]
        if fail_asset and k.endswith('cards/68.jpg'):b=b'wrong'
        return 200,b[:limit+1],'text/html' if k.endswith('.html') else 'image/jpeg'
    with patch.object(m,'get',get),patch.object(m,'cli',cli),patch.object(m.time,'sleep',lambda n:None):
        buf=io.StringIO()
        with contextlib.redirect_stdout(buf):
            try:
                m.publish(html,images,True)
                m.publish(html,images,True)
                m.publish(html,images,False)
                assert not fail_asset
            except m.Stop as e:
                if not fail_asset or str(e)!='PUBLIC_IMAGE_MISMATCH':raise
        if not fail_asset:
            assert expected in buf.getvalue(),buf.getvalue()[-380:]
            assert len(writes)==1,writes
        else:assert not writes
        if home:assert files['index.html']==b'class site'
    print('PASS',name, writes)
run_case('active and empty','active','TAROT26_ONLINE '+m.WEB+'\n')
run_case('without hosting','absent','TAROT26_ONLINE '+m.WEB+'\n')
run_case('class home','active','TAROT26_ONLINE '+m.WEB+'tarot/\n',home=True)
run_case('previous index','absent','TAROT26_ONLINE '+m.WEB+'tarot/\n',home=True)
run_case('deny website','absent','REST_OK '+m.REST+'index.html',deny_site=True)
run_case('redirect','routed','REST_OK '+m.REST+m.ALT)
run_case('unknown active','unknown','TAROT26_ONLINE '+m.WEB+'tarot/\n',home=True)
run_case('prefix only','active','TAROT26_ONLINE '+m.WEB+m.ALT,deny_root=True)
run_case('corrupt cards','absent','',fail_asset=True)
with patch.object(m.shutil,'which',return_value='aws'),patch.object(m,'cli',lambda *a:('OK',{'Account':m.OWNER,'Arn':'arn:aws:iam::'+m.OWNER+':user/other-user'})):
 try:m.identity()
 except m.Stop as e:assert str(e)=='WRONG_ACCOUNT'
 else:raise AssertionError
print('PASS other account blocked')