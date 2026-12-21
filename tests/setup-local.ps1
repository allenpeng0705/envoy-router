$ErrorActionPreference='Stop'
$result=(& "$PSScriptRoot/../scripts/setup-local.ps1" -Small -CPU -Action Plan -Cache "$env:TEMP/test cache" | Out-String)
if ($result -notmatch 'Qwen3.5-0.8B' -or $result -notmatch 'test cache') { throw $result }
