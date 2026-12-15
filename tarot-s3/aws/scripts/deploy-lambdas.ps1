<#
.SYNOPSIS
  Lambda ZIP을 만들고(scripts/package_lambdas.py), 패키지 검증 후 Terraform으로 함수 코드를 갱신한다.
  Terraform이 source_code_hash로 바뀐 ZIP만 올린다.
.EXAMPLE
  .\scripts\deploy-lambdas.ps1            # 패키징 → 검증 → terraform apply(대상: Lambda와 Layer)
  .\scripts\deploy-lambdas.ps1 -DryRun    # 패키징과 검증만
#>
param([switch]$DryRun)
. "$PSScriptRoot\common.ps1"

$py = @((Join-Path $Root '.venv\Scripts\python.exe'), (Join-Path $Root '.venv/bin/python')) | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $py) { $py = 'python' }
$env:PYTHONUTF8 = '1'
Invoke-Checked $py @((Join-Path $Root 'scripts\package_lambdas.py')) $Root
Invoke-Checked $py @((Join-Path $Root 'tests\package\verify_zips.py')) $Root
if ($DryRun) { Write-Host 'DryRun: AWS에 올리지 않았습니다.'; return }

Assert-AwsCli
$tf = Get-Terraform
Invoke-Checked $tf @('apply', '-target=aws_lambda_layer_version.pymysql', '-target=aws_lambda_function.gemini', '-target=aws_lambda_function.nova') $TfDir
