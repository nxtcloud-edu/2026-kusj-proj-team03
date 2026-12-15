"""Offline integration checks for the CloudShell runner. No keys, requests or actual deployments."""
import base64, contextlib, io, json, os, subprocess, sys, tempfile, unittest, zipfile
from pathlib import Path
from unittest.mock import patch
root=Path(__file__).resolve().parents[2]
sys.path.insert(0,str(root/'scripts'))
with patch.dict(os.environ, {
    "TAROT_AWS_USER":"tarot-lab-demo", "TAROT_AWS_ACCOUNT_ID":"0"*12,
    "TAROT_LAB_EC2_ID":"i-"+"0"*17, "TAROT_LAB_RDS_ID":"lab-example",
}):
    import release21 as app
    import check21 as pre

class Runner(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.path=Path(self.tmp.name)/'release'
        self.z=root/'build/tarot21.zip'
        for key,val in [('ROOT',self.path),('TF',self.path/'infrastructure/terraform'),('ARCHIVE',self.z)]:
            p=patch.object(app,key,val);p.start();self.addCleanup(p.stop)
        self.m=app.files()
        self.n=app.NAME
        self.o=dict(region='us-east-1',site_url='https://dxyz123.cloudfront.net',cloudfront_distribution_id='A',
            ec2_instance_id='i-0123456789abcdef0',rds_endpoint='db.internal',
            frontend_bucket=self.n+'-web-12345678',artifacts_bucket=self.n+'-artifacts-12345678',
            gemini_function_name=self.n+'-gemini',nova_function_name=self.n+'-nova')
        self.mutations=[]
        self.saved={}
        self.public=False
        self.url=None

    def digest(self,n):
        return base64.b64encode(bytes.fromhex(self.m['build/'+n+'.zip'])).decode()

    def aws(self,s,a,*args,**kwargs):
        if a=='describe-instances':
            return dict(Tags=[dict(Key='Name',Value=self.n+'-api'),dict(Key='ManagedBy',Value='terraform')],State={'Name':'running'},VpcId='v1',SecurityGroups=[dict(GroupId='sg-api')])
        if a=='describe-db-instances':
            return dict(PubliclyAccessible=self.public,StorageEncrypted=True,Engine='mysql',DBInstanceStatus='available',Endpoint={'Address':'db.internal'},DBSubnetGroup={'VpcId':'v1'},VpcSecurityGroups=[{'VpcSecurityGroupId':'sg-db'}])
        if a=='describe-security-groups':
            return [dict(IpProtocol='tcp',FromPort=3306,ToPort=3306,UserIdGroupPairs=[dict(GroupId=g) for g in ('sg-api','sg-worker')])]
        if a=='get-public-access-block':return dict.fromkeys('abcd',True)
        if a=='get-distribution':
            return dict(deployed='Deployed',domain='dxyz123.cloudfront.net',origins=[dict(id='web',host=self.o['frontend_bucket']+'.s3.us-east-1.amazonaws.com',oac='abc'),dict(id='api',tls='https-only')],paths=[dict(path='/api/*',target='api',tls='https-only')])
        if a=='get-foundation-model':return dict(modelLifecycle={'status':'ACTIVE'},inferenceTypesSupported=['ON_DEMAND'])
        if a=='get-function-configuration':
            fn=args[1]
            return dict(state='Active',timeout=30,role='/'+fn+'-lambda',v=dict(VpcId='v1',SubnetIds=['a','b'],SecurityGroupIds=['sg-worker']),
                layers=['arn:aws:lambda:us-east-1:'+app.ACCOUNT+':layer:'+self.n+'-pymysql:1'],
                hash=self.digest('gemini-lambda' if fn.endswith('gemini') else 'bedrock-lambda'))
        if a=='get-function-url-config':return self.url
        if a=='get-policy':return None
        if a=='get-layer-version-by-arn':return self.digest('pymysql-layer')
        if a=='describe-log-groups':return [args[1]]
        if a=='describe-alarms':return [self.n+'-'+x for x in ['api-5xx','ai-failed','gemini-errors','nova-errors','rds-cpu','rds-free-storage']]
        if a=='describe-secret':return {'version':['AWSCURRENT']}
        if a=='put-object':
            assert args[args.index('--if-none-match')+1]=='*'
            key=args[3]
            if key in self.saved:raise app.Stop("PreconditionFailed")
            self.mutations.append(key)
            self.saved[key]=args[args.index('--checksum-sha256')+1]
            return {}
        if a=='head-object':return self.saved[args[3]]
        if a=='send-command':
            assert args[1]==self.o['ec2_instance_id']
            self.mutations.append(a)
            return 'command-id'
        if a=='get-command-invocation':return 'Success'
        raise AssertionError(a)

    def test_user_mismatch(self):
        with patch.object(pre,'query',return_value=('OK','arn:wrong')):
            with self.assertRaises(app.Stop):app.identify()
            self.assertEqual(pre.main(),1)

    def test_dry_run_scoped(self):
        calls=[]
        def fake(cmd,**kwargs):
            calls.append(cmd)
            if cmd[2]=='get-caller-identity':return subprocess.CompletedProcess(cmd,0,json.dumps('arn:aws:iam::'+app.ACCOUNT+':user/'+pre.P).encode(),b'')
            return subprocess.CompletedProcess(cmd,1,b'',b'AccessDenied')
        with patch.object(subprocess,'run',side_effect=fake),patch.object(sys,'argv',[str(self.z)]),patch.dict(os.environ):
            self.assertIsNone(app.main())
        self.assertTrue(any('create-vpc' in c for c in calls))
        for c in calls:
            self.assertTrue(c[2].startswith(('get-','describe-','simulate-')) or '--dry-run' in c)
            self.assertNotIn('get-secret-value',c)

    def test_prepare_and_protect(self):
        app.prepare()
        self.assertTrue((app.TF/'versions.tf').is_file())
        self.assertTrue((app.TF/'.terraform.lock.hcl').is_file())
        config=json.loads((app.TF/'terraform.tfvars.json').read_text())
        self.assertEqual(config['lab_account_id'], app.ACCOUNT)
        self.assertEqual(config['lab_iam_user'], pre.P)
        with self.assertRaises(app.Stop):app.prepare()

    def test_wrong_instance_and_public_block(self):
        with patch.object(app,'aws',self.aws):
            with self.assertRaises(app.Stop):app.inspect(dict(self.o,ec2_instance_id=pre.EC2),self.m)
            self.public=True
            with self.assertRaises(app.Stop):app.inspect(self.o,self.m)
            self.public=False
            self.url={'AuthType':'NONE'}
            with self.assertRaises(app.Stop):app.inspect(self.o,self.m)
        self.assertFalse(self.mutations)

    def test_publish_offline(self):
        def http(url,*args,**kwargs):
            if url.endswith('/health'):return {'db':'ok'}
            if '/draw?' in url:return [1,2,3]
            with zipfile.ZipFile(self.z) as z:return z.read('frontend/dist/'+('about.html' if url.endswith('/') else 'index.html'))
        with patch.object(app,'aws',self.aws),patch.object(app,'request',http),patch.object(app.time,'sleep'):
            app.inspect(self.o,self.m)
            app.publish(self.o,self.m)
            self.assertEqual(self.mutations[-1],'about.html')
            self.assertEqual(len(self.saved),1+len([n for n in self.m if n.startswith('frontend/dist/')]))
            self.saved[self.mutations[0]]='conflicting hash'
            with self.assertRaises(app.Stop):app.publish(self.o,self.m)
            self.assertEqual(self.mutations.count('send-command'),1)

    def test_mock_live_probe(self):
        models=[]
        def http(url,data=None,sid=None,code=200):
            if url.endswith('/health'):return {'db':'ok'}
            if '/draw?' in url:return [1,2,3]
            if url.endswith('/classic'):return dict(sid='secret-session',reading={'share_id':'abc12345'})
            if url.endswith('-readings'):
                self.assertEqual(code,202)
                models.append(url.split('/')[-1].split('-')[0])
                return dict(request_id='rid')
            self.assertEqual(sid,'secret-session')
            return dict(request_id='rid',ai_type=models[-1],ai_status='completed',ai_result=dict(model=models[-1],version=1,reading='해석'))
        with patch.object(app,'request',http),patch.object(app.time,'sleep') as sleep:
            app.smoke(self.o,True)
            self.assertEqual(models,['gemini','nova'])
            self.assertEqual(sleep.call_count,2)
            sleep.assert_called_with(10)

if __name__=='__main__':
    with contextlib.redirect_stdout(io.StringIO()):
        unittest.main()
