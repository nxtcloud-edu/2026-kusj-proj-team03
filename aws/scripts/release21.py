"""TAROT21. The default action checks account metadata. No implicit provisioning."""
import base64, hashlib, json, mimetypes, os, re, shutil, subprocess, sys, time, zipfile
import urllib.request, urllib.error
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor
import check21 as check

NAME = check.P + "-tarot"
ROOT = Path.home() / "tarot21"
TF = ROOT / "infrastructure" / "terraform"
ACCOUNT = check.ACCOUNT
ARCHIVE = Path(sys.argv[0]).resolve()
out = check.log

class Stop(Exception):
    pass

def require(ok, msg):
    if not ok:
        raise Stop(msg)

def sha(data):
    return hashlib.sha256(data).hexdigest()

def files(install=False):
    with zipfile.ZipFile(ARCHIVE) as z:
        manifest = json.loads(z.read("release.json"))
        require(set(z.namelist()) == set(manifest) | {"release.json"} and len(z.namelist()) == len(manifest)+1,"파일 목록 오류")
        for n,digest in manifest.items():
            require(re.fullmatch(r"[a-zA-Z0-9._/-]+",n) and not n.startswith("/") and ".." not in n.split("/"),"경로 오류")
            data = z.read(n)
            require(sha(data)==digest,"릴리스 해시 오류")
            if install:
                dst = ROOT / n
                dst.parent.mkdir(parents=True,exist_ok=True)
                with dst.open("xb") as handle:
                    handle.write(data)
        out("BUILD_OK · React",sum(n.startswith("frontend/dist/") for n in manifest),"개 · Express · Gemini · Nova · Layer · Terraform")
        return manifest

def identify():
    require(check.configured(),"실습 대상 환경 변수 확인 · docs/CLOUDSHELL.md")
    status,arn = check.query("sts","get-caller-identity",[],"Arn")
    require(status=="OK" and check.is_expected_user(arn),"실습 계정 인증 필요 · "+status)

def aws(service,action,*args,fields=None,missing=False):
    cmd=["aws",service,action,*args,"--region",check.REGION,"--no-cli-pager","--output","json","--cli-connect-timeout","6","--cli-read-timeout","45"]
    if fields:cmd.extend(["--query",fields])
    r=subprocess.run(cmd,capture_output=True,timeout=65)
    if r.returncode:
        if missing and b"ResourceNotFoundException" in r.stderr:return None
        match=re.search(rb"\(([a-zA-Z0-9]+)\) when calling",r.stderr)
        raise Stop(service+" "+action+" · "+(match[1].decode() if match else "AWS 오류"))
    return json.loads(r.stdout or b"null")

def load_outputs():
    require((TF/"terraform.tfstate").is_file() or (TF/".terraform").is_dir(),"먼저 전용 Terraform 환경을 구성하세요.")
    r=subprocess.run(["terraform","output","-json"],cwd=TF,capture_output=True,timeout=60)
    require(r.returncode==0,"Terraform outputs 확인 실패")
    return {k:v["value"] for k,v in json.loads(r.stdout).items()}

def inspect(o,manifest):
    require(o["region"]==check.REGION and re.fullmatch(r"https://d[a-z0-9]+\.cloudfront\.net",o["site_url"]),"HTTPS 배포 주소 오류")
    require(re.fullmatch(r"i-[0-9a-f]{17}",o["ec2_instance_id"]) and o["ec2_instance_id"]!=check.EC2,"수업용 EC2 변경 금지")
    vm=aws("ec2","describe-instances","--instance-ids",o["ec2_instance_id"],fields="Reservations[0].Instances[0]")
    tags={t["Key"]:t["Value"] for t in vm.get("Tags",[])}
    require(tags.get("Name")==NAME+"-api" and tags.get("ManagedBy")=="terraform" and vm["State"]["Name"]=="running","전용 EC2 불일치")
    db=aws("rds","describe-db-instances","--db-instance-identifier",NAME+"-mysql",fields="DBInstances[0]")
    require(db["PubliclyAccessible"] is False and db["StorageEncrypted"] and db["Engine"]=="mysql" and db["DBInstanceStatus"]=="available" and db["Endpoint"]["Address"]==o["rds_endpoint"] and db["DBSubnetGroup"]["VpcId"]==vm["VpcId"],"전용 RDS 비공개·암호화·VPC 확인 실패")
    permissions=set()
    for sg in db["VpcSecurityGroups"]:
        rules=aws("ec2","describe-security-groups","--group-ids",sg["VpcSecurityGroupId"],fields="SecurityGroups[0].IpPermissions")
        for rule in rules:
            require(rule["IpProtocol"]=="tcp" and rule["FromPort"]==3306 and rule["ToPort"]==3306 and not any(rule.get(k) for k in ("IpRanges","Ipv6Ranges","PrefixListIds")),"RDS 인바운드 범위가 너무 넓습니다.")
            permissions.update(p["GroupId"] for p in rule["UserIdGroupPairs"])
    expected={sg["GroupId"] for sg in vm["SecurityGroups"]}
    for key,kind in (("frontend_bucket","web"),("artifacts_bucket","artifacts")):
        b=o[key]
        require(re.fullmatch(NAME+"-"+kind+"-[0-9a-f]{8}",b),"전용 버킷 불일치")
        flags=aws("s3api","get-public-access-block","--bucket",b,"--expected-bucket-owner",ACCOUNT,fields="PublicAccessBlockConfiguration")
        require(len(flags)==4 and all(flags.values()),"S3 공개 차단 확인 실패")
    cf=aws("cloudfront","get-distribution","--id",o["cloudfront_distribution_id"],fields="Distribution.{deployed:Status,domain:DomainName,origins:DistributionConfig.Origins.Items[].{id:Id,host:DomainName,oac:OriginAccessControlId,tls:CustomOriginConfig.OriginProtocolPolicy},paths:DistributionConfig.CacheBehaviors.Items[].{path:PathPattern,target:TargetOriginId,tls:ViewerProtocolPolicy}}")
    origins={x["id"]:x for x in cf["origins"]}
    require(cf["deployed"]=="Deployed" and "https://"+cf["domain"]==o["site_url"] and origins["web"]["oac"] and origins["web"]["host"].startswith(o["frontend_bucket"]+".s3.") and origins["api"]["tls"]=="https-only" and {"path":"/api/*","target":"api","tls":"https-only"} in cf["paths"],"CloudFront HTTPS 또는 OAC 오류")
    model=aws("bedrock","get-foundation-model","--model-identifier","amazon.nova-lite-v1:0",fields="modelDetails")
    require("ON_DEMAND" in model["inferenceTypesSupported"] and model["modelLifecycle"]["status"]=="ACTIVE","Nova 모델 상태를 확인하세요.")
    for k,zname in (("gemini","gemini-lambda"),("nova","bedrock-lambda")):
        fn=o[k+"_function_name"]
        require(fn==NAME+"-"+k,"전용 Lambda 불일치")
        args=["--function-name",fn]
        f=aws("lambda","get-function-configuration",*args,fields="{v:VpcConfig,hash:CodeSha256,timeout:Timeout,state:State,role:Role,layers:Layers[].Arn}")
        require(f["state"]=="Active" and f["timeout"]==30 and f["v"]["VpcId"]==vm["VpcId"] and len(f["v"]["SubnetIds"])>=2 and f["role"].endswith("/"+fn+"-lambda"),k+" VPC 또는 역할 설정 오류")
        expected.update(f["v"]["SecurityGroupIds"])
        require(base64.b64decode(f["hash"]).hex()==manifest["build/"+zname+".zip"],k+" 코드 불일치")
        require(aws("lambda","get-function-url-config",*args,missing=True) is None,k+" SDK 모드에 URL이 있습니다.")
        require(aws("lambda","get-policy",*args,missing=True) is None,k+" 추가 리소스 정책 검토 필요")
        if k=="nova":
            arn=f["layers"][0]
            require(arn.startswith("arn:aws:lambda:"+check.REGION+":"+ACCOUNT+":layer:"+NAME+"-pymysql:"),"Nova 레이어 불일치")
            digest=aws("lambda","get-layer-version-by-arn","--arn",arn,fields="Content.CodeSha256")
            require(base64.b64decode(digest).hex()==manifest["build/pymysql-layer.zip"],"레이어 해시 오류")
    require(permissions==expected and len(expected)==2,"DB는 API·Lambda 보안 그룹에서만 접근해야 합니다.")
    for k in ("gemini","nova"):
        groups=aws("logs","describe-log-groups","--log-group-name-prefix","/aws/lambda/"+NAME+"-"+k,fields="logGroups[].logGroupName")
        require("/aws/lambda/"+NAME+"-"+k in groups,"로그 그룹 누락")
    alarms=aws("cloudwatch","describe-alarms","--alarm-name-prefix",NAME+"-",fields="MetricAlarms[].AlarmName")
    require(all(NAME+"-"+x in alarms for x in ("ai-failed","api-5xx","gemini-errors","nova-errors","rds-cpu","rds-free-storage")),"CloudWatch 경보 누락")
    versions=aws("secretsmanager","describe-secret","--secret-id",NAME+"/gemini-api-key",fields="VersionIdsToStages") or {}
    require(any("AWSCURRENT" in s for s in versions.values()),"Secrets Manager에서 전용 Gemini 키를 먼저 등록하세요. 키를 채팅에 보내지 마세요.")
    out("AWS_CONFIG_OK · 전용 RDS, 비공개 Lambda, 패키지 해시, 로그와 경보, HTTPS, S3")

class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self,*args): return None

def request(url,data=None,sid=None,code=200,raw=False):
    headers={"Accept":"application/json"}
    if sid:headers["X-Reading-Session"]=sid
    body=None
    if data is not None:
        body=json.dumps(data,ensure_ascii=False).encode()
        headers["Content-Type"]="application/json"
    req=urllib.request.Request(url,body,headers)
    with urllib.request.build_opener(NoRedirect()).open(req,timeout=16) as r:
        require(r.status==code,"응답 코드 오류")
        content=r.read(1048576)
        return content if raw else json.loads(content)

def smoke(o,ai=False):
    url=o["site_url"]
    require(request(url+"/api/health")["db"]=="ok","DB 응답 오류")
    cards=request(url+"/api/draw?spread=three")
    require(len(cards)==3,"카드 응답 오류")
    out("HEALTH_OK · HTTPS → Express → MySQL · 카드 3장")
    if not ai:return
    for k in ("gemini","nova"):
        res=request(url+"/api/classic",{"cards":cards,"question":"오늘의 작은 실천은?"},code=201)
        sid=res["sid"]
        share=res["reading"]["share_id"]
        require(re.fullmatch("[a-zA-Z0-9_-]{8}",share),"리딩 식별자 오류")
        accepted=request(url+"/api/"+k+"-readings",{"sid":sid,"shareId":share},code=202)
        for _ in range(14):
            time.sleep(10)
            status=request(url+"/api/readings/"+share+"/status",sid=sid)
            require(status["request_id"]==accepted["request_id"] and status["ai_type"]==k,"다른 요청의 결과가 도착했습니다.")
            require(status["ai_status"]!="failed",k+" 해석 실패 · CloudWatch 확인")
            if status["ai_status"]=="completed":
                result=status["ai_result"]
                require(result["version"]==1 and not result["model"].startswith("mock") and re.search("[가-힣]",result["reading"]),k+" 결과 규격 오류")
                out(k,"LIVE_OK · HTTP 202 → completed · 한국어 해석 확인")
                break
        else:raise Stop(k+" 대기 시간 초과")

def publish(o,manifest):
    # Initial launch only. Existing keys must have the same SHA-256.
    def upload(bucket,key,n):
        digest=manifest[n]
        checksum=base64.b64encode(bytes.fromhex(digest)).decode()
        with zipfile.ZipFile(ARCHIVE) as z:
            data=z.read(n)
        require(sha(data)==digest,"로컬 파일 변조 감지")
        import tempfile
        with tempfile.TemporaryDirectory() as tmp:
            file=Path(tmp)/"asset"
            file.write_bytes(data)
            mime=mimetypes.guess_type(key)[0] or "application/octet-stream"
            if key.endswith(".js"):mime="application/javascript"
            args=["--bucket",bucket,"--key",key,"--expected-bucket-owner",ACCOUNT]
            try:
                aws("s3api","put-object",*args,"--if-none-match","*","--checksum-sha256",checksum,
                    "--cache-control","no-cache" if key.endswith(".html") else "public, max-age=3600",
                    "--content-type",mime,"--body",str(file))
            except Stop as e:
                if "PreconditionFailed" not in str(e) and "412" not in str(e):raise
            actual=aws("s3api","head-object",*args,"--checksum-mode","ENABLED",fields="ChecksumSHA256")
            require(actual==checksum,"기존 파일이 다릅니다. 덮어쓰지 않았습니다.")
    key="backend/releases/"+manifest["build/backend.tgz"][:24]+".tgz"
    upload(o["artifacts_bucket"],key,"build/backend.tgz")
    cmd=aws("ssm","send-command","--instance-ids",o["ec2_instance_id"],"--document-name","AWS-RunShellScript",
        "--parameters",json.dumps({"commands":["set -eu","cloud-init status --wait >/dev/null","/usr/local/bin/tarot-deploy "+key]}),
        "--timeout-seconds","600",fields="Command.CommandId")
    for _ in range(120):
        time.sleep(5)
        try:
            state=aws("ssm","get-command-invocation","--command-id",cmd,"--instance-id",o["ec2_instance_id"],fields="Status")
        except Stop as e:
            if "InvocationDoesNotExist" in str(e):continue
            raise
        if state=="Success":break
        require(state in ("Pending","Delayed","InProgress"),"배포 중단 · SSM "+state)
    else:raise Stop("SSM 대기 시간 초과 · 중복 실행 전 명령 상태 확인")
    smoke(o)
    names=sorted(n for n in manifest if n.startswith("frontend/dist/"))
    def push(n):
        upload(o["frontend_bucket"],n[len("frontend/dist/"):],n)
    with ThreadPoolExecutor(max_workers=3) as pool:
        list(pool.map(push,[n for n in names if not n.endswith(".html")]))
    for n in ("frontend/dist/index.html","frontend/dist/about.html"):push(n)
    out("S3_OK ·",len(names),"개 SHA-256 일치")
    for endpoint,index in [("/","about.html"),("/play","index.html"),("/classic","index.html")]:
        require(sha(request(o["site_url"]+endpoint,raw=True))==manifest["frontend/dist/"+index],"CloudFront 응답 검증 실패")
    out("TAROT21_ONLINE",o["site_url"],"· 실제 모델 호출은 별도 검사")

def prepare():
    require(not ROOT.exists() and not ROOT.is_symlink(),"기존 ~/tarot21 폴더 보존 · 덮어쓰지 않았습니다.")
    ROOT.mkdir(mode=0o700)
    files(True)
    tfvars={"lab_account_id":check.ACCOUNT,"lab_iam_user":check.P,"project":check.P,"environment":"tarot","nat_mode":"instance","lambda_invoke_mode":"sdk",
            "lambda_reserved_concurrency":2,"db_deletion_protection":True}
    (TF/"terraform.tfvars.json").write_text(json.dumps(tfvars,indent=2),encoding="utf-8")
    out("PREPARED ·",TF,"· AWS 변경 없음 · 전용 TLS 설정 후 Terraform 계획을 검토하세요.")

def main():
    os.umask(0o077)
    os.environ.update(AWS_PAGER="",AWS_MAX_ATTEMPTS="2",AWS_CLI_AUTO_PROMPT="off",AWS_IGNORE_CONFIGURED_ENDPOINT_URLS="true")
    args=sys.argv[1:] or ["--check"]
    require(len(args)==1 and args[0] in {"--check","--prepare","--verify","--publish","--test-ai","--offline"},"실행 옵션 확인 · --check / --offline / --prepare / --verify / --publish / --test-ai")
    action=args[0]
    manifest=files()
    if action=="--offline":return 0
    if action=="--check":
        out("Terraform", "설치됨" if shutil.which("terraform") else "없음 · 조회 가능")
        return check.main()
    identify()
    if action=="--prepare":
        prepare()
        return 0
    o=load_outputs()
    inspect(o,manifest)
    if action=="--publish":
        publish(o,manifest)
    elif action=="--test-ai":
        out("주의 · 전용 DB에 테스트 리딩 2건 저장 · 실제 유료 AI 요청 각 1회")
        require(input("실행하려면 LIVE 입력 > ").strip()=="LIVE","실제 AI 호출 취소")
        smoke(o,True)
    else:
        smoke(o)
    return 0

if __name__=="__main__":
    try:sys.exit(main())
    except Stop as e:out("STOP",str(e));sys.exit(1)
    except urllib.error.HTTPError as e:out("STOP HTTPS",e.code);sys.exit(1)
    except Exception as e:out("STOP",type(e).__name__);sys.exit(1)
