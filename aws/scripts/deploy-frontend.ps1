<#
.SYNOPSIS
  React 프론트를 VITE_SERVER_URL=/api 로 빌드해 S3에 올리고 CloudFront 캐시를 무효화한다.
  캐시: assets/(해시 파일명) 1년, 이미지 1일, index.html은 매번 확인(no-cache).
.EXAMPLE
  .\scripts\deploy-frontend.ps1
  .\scripts\deploy-frontend.ps1 -DryRun
#>
param([switch]$DryRun, [switch]$SkipTests)
. "$PSScriptRoot\common.ps1"

$fe = Join-Path $Root 'frontend'
Invoke-Checked npm @('ci', '--no-audit', '--no-fund') $fe
if (-not $SkipTests) { Invoke-Checked npm @('test') $fe }
$env:VITE_SERVER_URL = '/api'   # CloudFront 같은 도메인의 /api/* → EC2. 비밀값은 넣지 않는다.
try { Invoke-Checked npm @('run', 'build') $fe } finally { Remove-Item Env:VITE_SERVER_URL }
$dist = Join-Path $fe 'dist'
if (Select-String -Path (Join-Path $dist 'assets\*.js') -Pattern 'AIza[0-9A-Za-z_-]{20,}|AKIA[0-9A-Z]{16}' -Quiet) { throw '번들에 키 형태 문자열이 있습니다. 배포를 중단합니다.' }
Write-Host "빌드: $dist" -ForegroundColor Green
if ($DryRun) { Write-Host 'DryRun: AWS에 올리지 않았습니다.'; return }

Assert-AwsCli
$o = Get-TfOutputs
$s3 = "s3://$($o.frontend_bucket)"
$r = @('--region', $o.region, '--only-show-errors')
# 기존 배포의 자산과 구버전 HTML 참조를 보존한다.
Invoke-Checked aws (@('s3', 'sync', "$dist\assets", "$s3/assets", '--cache-control', 'public,max-age=31536000,immutable') + $r)
Invoke-Checked aws (@('s3', 'sync', $dist, $s3, '--exclude', 'assets/*', '--exclude', 'index.html', '--cache-control', 'public,max-age=86400') + $r)
Invoke-Checked aws (@('s3', 'cp', "$dist\index.html", "$s3/index.html", '--cache-control', 'no-cache', '--content-type', 'text/html; charset=utf-8') + $r)
Invoke-Checked aws @('cloudfront', 'create-invalidation', '--distribution-id', $o.cloudfront_distribution_id, '--paths', '/*', '--query', 'Invalidation.Id', '--output', 'text')
Write-Host "배포 완료: $($o.site_url)" -ForegroundColor Green
