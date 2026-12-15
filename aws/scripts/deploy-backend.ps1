<#
.SYNOPSIS
  Express 백엔드를 빌드해 S3에 올리고, SSM Run Command로 EC2에 배포한다.
  EC2의 tarot-deploy가 npm ci → 마이그레이션 → 전환 → /health 확인을 하고, 실패하면 이전 버전으로 되돌린다.
.EXAMPLE
  .\scripts\deploy-backend.ps1            # 테스트 → 빌드 → 업로드 → 배포
  .\scripts\deploy-backend.ps1 -DryRun    # AWS 호출 없이 빌드와 묶음 파일만 만든다
#>
param([switch]$DryRun, [switch]$SkipTests, [switch]$AppOnly)
. "$PSScriptRoot\common.ps1"

$backend = Join-Path $Root 'backend'
Invoke-Checked npm @('ci', '--no-audit', '--no-fund') $backend
if (-not $SkipTests) { Invoke-Checked npm @('test') $backend }
Invoke-Checked npm @('run', 'build') $backend

# 묶음: dist/, package.json, package-lock.json, migrations/  (node_modules는 EC2에서 npm ci로 설치)
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$stage = Join-Path $Root "build\backend-$stamp"
New-Item -ItemType Directory -Force $stage | Out-Null
Copy-Item (Join-Path $backend 'dist') $stage -Recurse
Copy-Item (Join-Path $backend 'package.json'), (Join-Path $backend 'package-lock.json') $stage
Copy-Item (Join-Path $Root 'database\migrations') (Join-Path $stage 'migrations') -Recurse
Get-ChildItem $stage -Recurse -Filter *.map | Remove-Item
$tgz = Join-Path $Root "build\backend-$stamp.tgz"
Invoke-Checked tar @('-czf', $tgz, '-C', $stage, '.')
$resolvedStage = (Resolve-Path -LiteralPath $stage).Path
if ($resolvedStage -ne (Join-Path $Root "build\backend-$stamp") -or (Get-Item -LiteralPath $resolvedStage).LinkType) {throw '빌드 임시 경로 오류'}
Remove-Item -LiteralPath $resolvedStage -Recurse -Force
Write-Host "묶음: $tgz ($([math]::Round((Get-Item $tgz).Length / 1KB)) KB)" -ForegroundColor Green

if ($DryRun) { Write-Host 'DryRun: AWS에 올리지 않았습니다.'; return }

Assert-AwsCli
$o = Get-TfOutputs
$key = "backend/releases/$stamp.tgz"
Invoke-Checked aws @('s3', 'cp', $tgz, "s3://$($o.artifacts_bucket)/$key", '--region', $o.region, '--only-show-errors')
$mode = if ($AppOnly) { ' --app-only' } else { '' }
Invoke-Ssm -InstanceId $o.ec2_instance_id -Region $o.region -Command "/usr/local/bin/tarot-deploy $key$mode" -Comment "deploy $stamp"
Write-Host "배포 완료. 확인: $($o.site_url)/api/health" -ForegroundColor Green
