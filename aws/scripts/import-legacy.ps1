<#
.SYNOPSIS
  기존 tarot(FastAPI)의 공유 결과 SQLite(data/shares.db)를 RDS readings 테이블로 옮긴다.
  기존 /r/{id} 링크의 ID를 그대로 쓰며, 이미 옮긴 행은 건너뛴다(여러 번 실행해도 안전). 원본 파일은 바꾸지 않는다.
  RDS는 Private Subnet에 있으므로 파일을 S3에 올린 뒤 EC2에서 SSM으로 실행한다.
.EXAMPLE
  .\scripts\import-legacy.ps1 -SqlitePath ..\tarot\data\shares.db
#>
param([Parameter(Mandatory)][string]$SqlitePath)
. "$PSScriptRoot\common.ps1"

$path = Resolve-Path $SqlitePath
Assert-AwsCli
$o = Get-TfOutputs
$key = 'backend/legacy/shares.db'
Invoke-Checked aws @('s3', 'cp', $path, "s3://$($o.artifacts_bucket)/$key", '--region', $o.region, '--only-show-errors')
try {
    Invoke-Ssm -InstanceId $o.ec2_instance_id -Region $o.region -Command '/usr/local/bin/tarot-import-legacy' -Comment 'import legacy shares'
} finally {
    # 개인 해석 데이터가 S3에 남지 않게 지운다
    Invoke-Checked aws @('s3', 'rm', "s3://$($o.artifacts_bucket)/$key", '--region', $o.region, '--only-show-errors')
}
