# Compatibility entry point for the portable Node.js setup tool.
[CmdletBinding()]
param(
  [ValidateSet('llama.cpp','strata')] [string]$Engine='llama.cpp',
  [ValidateSet('Plan','Install','Start')] [string]$Action='Plan',
  [switch]$CPU, [switch]$Small,
  [ValidateRange(1,65535)] [int]$Port=8080,
  [string]$Cache
)
$options=@('--engine',$Engine.ToLowerInvariant(),'--action',$Action.ToLowerInvariant(),'--port',"$Port")
if ($CPU) { $options+='--cpu' }
if ($Small) { $options+='--small' }
if ($Cache) { $options+=@('--cache',$Cache) }
& node (Join-Path $PSScriptRoot 'setup-local.ts') @options
if ($LASTEXITCODE -ne 0) { throw 'Engine setup failed' }
