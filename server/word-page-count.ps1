param(
  [Parameter(Mandatory = $true)][string]$InputPath
)
$ErrorActionPreference = 'Stop'
# Never quit or hide a Word the user already has open.
$wasRunning = [bool](Get-Process WINWORD -ErrorAction SilentlyContinue)
$word = $null
$document = $null
try {
  $word = New-Object -ComObject Word.Application
  if (-not $wasRunning) { $word.Visible = $false }
  $word.DisplayAlerts = 0
  $word.AutomationSecurity = 3
  $document = $word.Documents.Open($InputPath, $false, $true, $false)
  $document.Repaginate()
  # 2 = wdStatisticPages
  Write-Output $document.ComputeStatistics(2)
} finally {
  if ($document) { $document.Close([ref]$false) }
  if ($word -and -not $wasRunning) { $word.Quit([ref]$false) }
}
