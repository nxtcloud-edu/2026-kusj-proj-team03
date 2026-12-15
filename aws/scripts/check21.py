#!/usr/bin/env python3
"""TAROT21 · lab-scoped metadata and deployment permission preflight. No data-plane operations."""
import sys,os,subprocess,json,re,concurrent.futures
REGION="us-east-1"
P=os.environ.get("TAROT_AWS_USER","")
ACCOUNT=os.environ.get("TAROT_AWS_ACCOUNT_ID","")
EC2=os.environ.get("TAROT_LAB_EC2_ID","")
RDS=os.environ.get("TAROT_LAB_RDS_ID","")

def configured():
    return bool(re.fullmatch(r"[a-z][a-z0-9-]{2,19}",P)
                and re.fullmatch(r"[0-9]{12}",ACCOUNT)
                and re.fullmatch(r"i-[a-f0-9]{17}",EC2)
                and re.fullmatch(r"[a-z][a-z0-9-]{0,62}",RDS))

def is_expected_user(arn):
    return configured() and arn=="arn:aws:iam::"+ACCOUNT+":user/"+P
def log(*a):print(*a,flush=True)
def query(service,action,args,fields):
    if (service,action) not in {
        ("sts","get-caller-identity"),("ec2","describe-instances"),("rds","describe-db-instances"),
        ("ec2","describe-route-tables"),("ec2","describe-subnets"),("ec2","describe-security-groups"),
        ("lambda","get-function-configuration"),("lambda","get-function-url-config"),
        ("iam","simulate-principal-policy"),("iam","get-instance-profile"),
        ("secretsmanager","describe-secret"),("bedrock","get-foundation-model"),
        ("logs","describe-log-groups"),("cloudwatch","describe-alarms")}:
        raise ValueError("action")
    try:
        r=subprocess.run(["aws",service,action,*args,"--query",fields,"--region",REGION,"--output","json",
         "--no-cli-pager","--cli-connect-timeout","5","--cli-read-timeout","10"],capture_output=True,timeout=24)
        if not r.returncode:return "OK",json.loads(r.stdout or b"null")
        msg=r.stderr
        if b"ResourceNotFound" in msg or b"DBInstanceNotFound" in msg:return "MISSING",None
        if b"AccessDenied" in msg or b"UnauthorizedOperation" in msg:return "DENIED",None
        if b"ExpiredToken" in msg:return "EXPIRED",None
    except (subprocess.SubprocessError,OSError,ValueError):pass
    return "UNKNOWN",None
def many(jobs):
    with concurrent.futures.ThreadPoolExecutor(max_workers=3) as pool:
        return dict(zip(jobs,pool.map(lambda a:query(*a),jobs.values())))
def main():
    os.environ.update(AWS_PAGER="",AWS_MAX_ATTEMPTS="1",AWS_CLI_AUTO_PROMPT="off",AWS_IGNORE_CONFIGURED_ENDPOINT_URLS="true")
    if not configured():
        log("STOP · 실습 대상 환경 변수를 확인하세요. docs/CLOUDSHELL.md");return 1
    s,identity=query("sts","get-caller-identity",[],"Arn")
    if s!="OK" or not is_expected_user(identity):
        log("STOP · STS_"+s if s!="OK" else "STOP · WRONG_ACCOUNT");return 1
    account=identity.split(":")[4]
    log("TAROT21 · 실습 계정 일치 · us-east-1 · 읽기 전용")
    jobs={"vm":("ec2","describe-instances",["--instance-ids",EC2],"Reservations[0].Instances[0].{v:VpcId,state:State.Name,profile:IamInstanceProfile.Arn}"),
      "db":("rds","describe-db-instances",["--db-instance-identifier",RDS],"DBInstances[0].{v:DBSubnetGroup.VpcId,public:PubliclyAccessible}"),
      "novaModel":("bedrock","get-foundation-model",["--model-identifier","amazon.nova-lite-v1:0"],"modelDetails.{state:modelLifecycle.status,onDemand:contains(inferenceTypesSupported, 'ON_DEMAND')}"),
      "alarms":("cloudwatch","describe-alarms",["--alarm-name-prefix",P+"-tarot-"],"length(MetricAlarms)"),
      "logs":("logs","describe-log-groups",["--log-group-name-prefix","/aws/lambda/"+P+"-tarot-"],"length(logGroups)")}
    for model in ["gemini","nova"]:
        jobs[model]=("lambda","get-function-configuration",["--function-name",P+"-"+model],"{role:Role,net:VpcConfig.VpcId,state:State}")
        jobs[model+"Url"]=("lambda","get-function-url-config",["--function-name",P+"-"+model],"AuthType")
        jobs[model+"New"]=("lambda","get-function-configuration",["--function-name",P+"-tarot-"+model],"{state:State,net:VpcConfig.VpcId}")
    for k in ["api","worker","gemini"]:
        jobs["secret"+k]=("secretsmanager","describe-secret",["--secret-id",P+"-tarot/"+{"api":"mysql-app","worker":"mysql-worker","gemini":"gemini-api-key"}[k]],"Name")
    q=many(jobs)
    vm=q["vm"][1] or {};db=q["db"][1] or {}
    log("EC2",vm.get("state",q["vm"][0]),"· RDS public",db.get("public",q["db"][0]))
    for k in ('gemini','nova'):
        c=q[k][1] or {}
        log(k,"· 수업 함수",c.get("state",q[k][0]),"· URL",q[k+"Url"][1] or q[k+"Url"][0],"· 타로 전용 함수",q[k+"New"][0])
    log("Nova Lite 카탈로그",q["novaModel"][1] or q["novaModel"][0])
    log("전용 Secrets 상태",*[k+"="+q["secret"+k][0] for k in ["api","worker","gemini"]])
    log("전용 CloudWatch",*[k+"="+str(q[k][1] if q[k][0]=="OK" else q[k][0]) for k in ["logs","alarms"]])
    if vm.get("v") and vm["v"]==db.get("v"):
        f=["--filters","Name=vpc-id,Values="+vm["v"]]
        net=many({"sub":("ec2","describe-subnets",f,"Subnets[].{id:SubnetId,az:AvailabilityZone,free:AvailableIpAddressCount}"),
         "rt":("ec2","describe-route-tables",f,"RouteTables[].{a:Associations[].{id:SubnetId,main:Main},routes:Routes[?DestinationCidrBlock=='0.0.0.0/0' && State=='active'].{nat:NatGatewayId,igw:GatewayId}}"),
         "sg":("ec2","describe-security-groups",["--filters",f[1],"Name=group-name,Values="+P+"-tarot-*"],"length(SecurityGroups)")})
        if net['sub'][0]==net['rt'][0]=='OK':
            rt=net['rt'][1]; main=next((t for t in rt if any(a['main'] for a in t['a'])),{})
            azs=set();isolated=set()
            for n in net['sub'][1]:
                if n['free']<10:continue
                table=next((t for t in rt if any(a['id']==n['id'] for a in t['a'])),main)
                if not table:continue
                if any(r.get('nat') for r in table['routes']):azs.add(n['az'])
                if not table['routes']:isolated.add(n['az'])
            log("같은 VPC · NAT 경로 AZ",len(azs),"· IPv4 기본 경로 없는 AZ",len(isolated))
        else:log("네트워크 조회",net['sub'][0],net['rt'][0])
        log("타로 전용 SG 수",net['sg'][1] if net['sg'][0]=='OK' else net['sg'][0])
    checks={}
    def sim(label,arn,actions,resources):
        if not arn:return
        checks[label]=("iam","simulate-principal-policy",["--policy-source-arn",arn,"--action-names",*actions,"--resource-arns",*resources],"EvaluationResults[].{action:EvalActionName,result:EvalDecision}")
    def arn(service,suffix):return "arn:aws:"+service+":"+REGION+":"+account+":"+suffix
    functions=[arn('lambda','function:'+P+'-tarot-'+k) for k in ['gemini','nova']]
    sim("개인 Lambda",identity,["lambda:CreateFunction","lambda:UpdateFunctionCode","lambda:InvokeFunction"],functions)
    sim("개인 레이어",identity,["lambda:PublishLayerVersion"],[arn("lambda","layer:"+P+"-tarot-pymysql")])
    sim("역할",identity,["iam:CreateRole","iam:PassRole"],["arn:aws:iam::"+account+":role/"+P+"-tarot-gemini-lambda"])
    sim("비밀",identity,["secretsmanager:CreateSecret"],[arn("secretsmanager","secret:"+P+"-tarot/mysql-worker-000000")])
    sim("배포",identity,["ssm:SendCommand","ssm:GetCommandInvocation","route53:ChangeResourceRecordSets","s3:CreateBucket","sns:CreateTopic"],["*"])
    sim("인프라",identity,["ec2:CreateSecurityGroup","ec2:CreateVpc","rds:CreateDBInstance","cloudfront:CreateDistribution","cloudwatch:PutMetricAlarm","logs:CreateLogGroup"],["*"])
    sim("Nova 역할", (q["nova"][1] or {}).get("role"),["bedrock:InvokeModel"],["arn:aws:bedrock:us-east-1::foundation-model/amazon.nova-lite-v1:0"])
    if vm.get('profile'):
        _,role=query("iam","get-instance-profile",["--instance-profile-name",vm['profile'].split('/')[-1]],"InstanceProfile.Roles[0].Arn")
        sim("EC2 역할",role,["lambda:InvokeFunction"],functions)
    log('권한 시뮬레이션 · 조회 DENIED는 시뮬레이터 접근 실패, 실제 배포 권한은 미확인')
    for label,(st,results) in many(checks).items():
        if st!="OK":log(label,st);continue
        log(label,*sorted(set(r["action"].split(":")[-1]+"="+r["result"] for r in results)))
    for command,params in [("create-vpc",["--cidr-block","10.30.0.0/16"]),("allocate-address",["--domain","vpc"])]:
        try:
            run=subprocess.run(["aws","ec2",command,*params,"--dry-run","--region",REGION,"--no-cli-pager"],capture_output=True,timeout=16)
            value="DRYRUN_OK" if b"DryRunOperation" in run.stderr else ("DENIED" if b"UnauthorizedOperation" in run.stderr or b"AccessDenied" in run.stderr else "UNKNOWN")
        except (OSError,subprocess.SubprocessError):
            value="UNKNOWN"
        log("EC2 DryRun",command,value)
    log("TAROT21_CHECK_DONE · 설정 변경과 비밀값 조회, 과금 모델 호출 없음")
if __name__=="__main__":
    try:sys.exit(main())
    except Exception as e:log("STOP",type(e).__name__);sys.exit(1)
