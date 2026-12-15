# 배포 스크립트 공통 함수. 다른 스크립트에서 . "$PSScriptRoot\common.ps1" 로 불러 쓴다.
$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot
$TfDir = Join-Path $Root 'infrastructure\terraform'

function Invoke-Checked {
    param([Parameter(Mandatory)][string]$Exe, [string[]]$Arguments = @(), [string]$WorkDir = $PWD.Path)
    Push-Location $WorkDir
    try {
        Write-Host "+ $Exe $($Arguments -join ' ')" -ForegroundColor DarkGray
        & $Exe @Arguments
        if ($LASTEXITCODE -ne 0) { throw "$Exe 실패 (종료 코드 $LASTEXITCODE)" }
    } finally { Pop-Location }
}

function Get-Terraform {
    $local = Join-Path $Root '.tools\terraform.exe'
    if (Test-Path $local) { return $local }
    $cmd = Get-Command terraform -ErrorAction SilentlyContinue
    if ($cmd) { return $cmd.Source }
    throw 'terraform을 찾을 수 없습니다. 설치하거나 .tools\terraform.exe 에 두세요.'
}

function Get-TfOutputs {
    $tf = Get-Terraform
    Push-Location $TfDir
    try {
        $json = & $tf output -json
        if ($LASTEXITCODE -ne 0) { throw 'terraform output 실패. 먼저 terraform apply를 실행하세요.' }
    } finally { Pop-Location }
    $o = $json | ConvertFrom-Json
    $h = @{}
    foreach ($p in $o.PSObject.Properties) { $h[$p.Name] = $p.Value.value }
    return $h
}

function Assert-AwsCli {
    if (-not (Get-Command aws -ErrorAction SilentlyContinue)) { throw 'AWS CLI v2가 필요합니다: https://docs.aws.amazon.com/cli/latest/userguide/getting-started-install.html' }
    $id = aws sts get-caller-identity --region us-east-1 --output json --cli-connect-timeout 5 --cli-read-timeout 8 | ConvertFrom-Json
    if ($LASTEXITCODE -ne 0) { throw 'AWS 본인 확인 실패. 앞의 오류에서 네트워크, 로그인 만료 또는 권한 오류를 확인하세요.' }
    if ($env:TAROT_AWS_ACCOUNT_ID -cnotmatch '^[0-9]{12}$' -or $env:TAROT_AWS_USER -cnotmatch '^[a-z][a-z0-9-]{2,19}$') {
        throw 'TAROT_AWS_ACCOUNT_ID와 TAROT_AWS_USER를 확인하세요.'
    }
    $expected = 'arn:aws:iam::' + $env:TAROT_AWS_ACCOUNT_ID + ':user/' + $env:TAROT_AWS_USER
    if ($id.Arn -cne $expected) { throw '지정한 수업용 IAM 사용자와 일치하지 않아 중단합니다.' }
    Write-Host '지정된 실습 계정 확인 완료' -ForegroundColor Cyan
}

# SSM Run Command로 EC2에서 셸 명령을 실행하고 끝날 때까지 기다린다(SSH 불필요).
function Invoke-Ssm {
    param([Parameter(Mandatory)][string]$InstanceId, [Parameter(Mandatory)][string]$Command, [Parameter(Mandatory)][string]$Region, [string]$Comment = 'tarot-gg')
    $tmp = New-TemporaryFile
    try {
        @{ commands = @($Command) } | ConvertTo-Json -Compress | Set-Content -Path $tmp -Encoding utf8NoBOM
        $cid = aws ssm send-command --region $Region --instance-ids $InstanceId --document-name AWS-RunShellScript `
            --comment $Comment --timeout-seconds 900 --parameters "file://$tmp" --query 'Command.CommandId' --output text
        if ($LASTEXITCODE -ne 0) { throw 'ssm send-command 실패' }
    } finally { Remove-Item $tmp -ErrorAction SilentlyContinue }
    Write-Host "SSM 명령 $cid 실행 중…"
    $deadline = (Get-Date).AddMinutes(16)
    do {
        if ((Get-Date) -gt $deadline) { throw "SSM 확인 시간 초과. 명령 상태를 콘솔에서 확인하세요." }
        Start-Sleep -Seconds 5
        $inv = aws ssm get-command-invocation --region $Region --command-id $cid --instance-id $InstanceId --output json 2>$null | ConvertFrom-Json
    } while (-not $inv -or $inv.Status -in @('Pending', 'InProgress', 'Delayed'))
    Write-Host $inv.StandardOutputContent
    if ($inv.Status -ne 'Success') {
        Write-Host $inv.StandardErrorContent -ForegroundColor Red
        throw "EC2 명령 실패: $($inv.Status)"
    }
}
