param(
  [Parameter(Mandatory = $true)][string]$InputPath,
  [Parameter(Mandatory = $true)][string]$OutputPath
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
  # Read-only open with macros force-disabled; 17 = wdExportFormatPDF.
  $document = $word.Documents.Open($InputPath, $false, $true, $false)
  $document.ExportAsFixedFormat($OutputPath, 17)
} finally {
  if ($document) { $document.Close([ref]$false) }
  if ($word -and -not $wasRunning) { $word.Quit([ref]$false) }
}
