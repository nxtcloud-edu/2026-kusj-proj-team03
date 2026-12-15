# PowerShell 7.2+. Read-only calls and AWS EC2 DryRun only. No deployment or inference.
. "$PSScriptRoot\common.ps1"
$env:AWS_PAGER = ''
$env:AWS_MAX_ATTEMPTS = '2'
$region = 'us-east-1'
Assert-AwsCli
$results = [Collections.Generic.List[object]]::new()
function Test-LabAccess([string]$Label,[string[]]$Call,[switch]$Dry) {
    $out = (& aws @Call --region $region --no-cli-pager --cli-connect-timeout 6 --cli-read-timeout 10 2>&1 | Out-String)
    $ok = if ($Dry) { $out -match 'DryRunOperation' } else { $LASTEXITCODE -eq 0 }
    $reason = if ($ok) { 'OK' } elseif ($out -match 'UnauthorizedOperation|AccessDenied') { 'DENIED' } else { 'CHECK' }
    $results.Add([pscustomobject]@{Test=$Label;Result=$reason})
    if ($ok -and !$Dry) { return $out.Trim() }
}
$vpc = Test-LabAccess 'CreateVpc dry run' @('ec2','create-vpc','--cidr-block','10.30.0.0/16','--dry-run') -Dry
$eip = Test-LabAccess 'AllocateAddress dry run' @('ec2','allocate-address','--domain','vpc','--dry-run') -Dry
$ami = Test-LabAccess 'AL2023 public parameter' @('ssm','get-parameter','--name','/aws/service/ami-amazon-linux-latest/al2023-ami-kernel-default-x86_64','--query','Parameter.Value','--output','text')
$nova = Test-LabAccess 'Nova Lite catalog' @('bedrock','get-foundation-model','--model-identifier','amazon.nova-lite-v1:0','--query','modelDetails.modelLifecycle.status','--output','text')
$test = Test-LabAccess 'MySQL 8.4 catalog' @('rds','describe-db-engine-versions','--engine','mysql','--query',"length(DBEngineVersions[?starts_with(EngineVersion,'8.4.')])",'--output','text')
$results | Format-Table -AutoSize
Write-Host "Nova lifecycle = $nova. MySQL 8.4 releases = $test."
if (($results | Where-Object Result -ne 'OK') -or $nova -ne 'ACTIVE' -or [int]$test -lt 1) {
    throw '실습 계정에 필요한 권한 또는 리전 지원 여부를 확인하세요. 리소스를 생성하지 않았습니다.'
}
Write-Host 'Basic checks passed. Verify IAM, Lambda, RDS, Route 53, CloudFront and SSM access before deployment.'
