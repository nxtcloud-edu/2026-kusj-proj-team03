<#
.SYNOPSIS
  AWS 없이 할 수 있는 검증을 모두 실행한다: 백엔드(실제 MySQL), Gemini Lambda, Bedrock Lambda,
  프론트(타입 검사·테스트·빌드), 전체 흐름 E2E, Lambda ZIP 패키징 검증, Terraform 검증.
.EXAMPLE
  .\scripts\test-all.ps1
#>
param([switch]$SkipTerraform)
. "$PSScriptRoot\common.ps1"

$py = @((Join-Path $Root '.venv\Scripts\python.exe'), (Join-Path $Root '.venv/bin/python')) | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $py) { throw '.venv가 없습니다. README의 "개발 환경 설정" 절을 먼저 실행하세요.' }
$env:PYTHONUTF8 = '1'
$results = [ordered]@{}
function Step($name, [scriptblock]$body) {
    Write-Host "`n=== $name" -ForegroundColor Cyan
    $t = Get-Date
    & $body
    $results[$name] = '{0:N1}s' -f ((Get-Date) - $t).TotalSeconds
}

Step 'backend: typecheck + test' { Invoke-Checked npm @('run', 'typecheck') "$Root\backend"; Invoke-Checked npm @('test') "$Root\backend" }
Step 'lambda/gemini: test' { Invoke-Checked npm @('test') "$Root\lambda\gemini" }
Step 'lambda/bedrock: pytest' { Invoke-Checked $py @('-m', 'pytest', '-q', 'lambda/bedrock') $Root }
Step 'frontend: typecheck + test + build' { Invoke-Checked npm @('run', 'typecheck') "$Root\frontend"; Invoke-Checked npm @('test') "$Root\frontend"; Invoke-Checked npm @('run', 'build') "$Root\frontend" }
Step 'e2e' { Invoke-Checked npm @('run', 'build') "$Root\backend"; $env:PYTHON = $py; Invoke-Checked node @('tests/e2e/run-e2e.mjs') $Root }
Step 'CloudFront paths' { Invoke-Checked node @('tests/e2e/edge.mjs') $Root }
Step 'offline API' { Invoke-Checked node @('tests/e2e/offline.mjs') $Root }
Step 'lambda packages' { Invoke-Checked $py @('scripts/package_lambdas.py', '--skip-ca') $Root; Invoke-Checked $py @('tests/package/verify_zips.py') $Root }
Step 'CloudShell package' { Invoke-Checked $py @('scripts/package_release.py') $Root; Invoke-Checked $py @('build/tarot21.zip', '--offline') $Root; Invoke-Checked $py @('tests/package/test_release.py') $Root }
if (-not $SkipTerraform) {
    Step 'terraform fmt + validate + test' {
        $tf = Get-Terraform
        Invoke-Checked $tf @('fmt', '-check', '-recursive') $TfDir
        Invoke-Checked $tf @('init', '-backend=false', '-input=false') $TfDir
        Invoke-Checked $tf @('validate') $TfDir
        Invoke-Checked $tf @('test') $TfDir   # mock provider로 plan 시험(AWS 불필요)
    }
}
Write-Host "`n모두 통과" -ForegroundColor Green
$results.GetEnumerator() | ForEach-Object { '{0,-40} {1}' -f $_.Key, $_.Value }
