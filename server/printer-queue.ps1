param(
  [string]$PrinterName
)

$ErrorActionPreference = 'Stop'

try {
  if ([string]::IsNullOrWhiteSpace($PrinterName)) {
    $printer = Get-Printer | Where-Object { $_.Default } | Select-Object -First 1
    if (-not $printer) {
      Write-Output (@{ available = $false; error = 'default-printer-not-found' } | ConvertTo-Json -Compress)
      exit 0
    }
    $PrinterName = $printer.Name
  } else {
    $printer = Get-Printer -Name $PrinterName -ErrorAction Stop | Select-Object -First 1
    if (-not $printer) {
      Write-Output (@{ available = $false; error = 'printer-not-found' } | ConvertTo-Json -Compress)
      exit 0
    }
  }

  $printerStatus = ([string]$printer.PrinterStatus).ToLowerInvariant() -replace '[^a-z]', ''
  $status = switch -Regex ($printerStatus) {
    '^normal$' { 'ready'; break }
    '^offline$' { 'offline'; break }
    '^error$' { 'error'; break }
    'paperout|nopaper' { 'paper-out'; break }
    'paperjam' { 'paper-jam'; break }
    'toner|ink' { 'no-toner'; break }
    'dooropen' { 'door-open'; break }
    'paperproblem|userintervention|outputbinfull' { 'error'; break }
    default { 'unknown' }
  }
  $errorCodes = [System.Collections.Generic.List[string]]::new()
  switch ($status) {
    'error' { $errorCodes.Add('printer-error') }
    'offline' { $errorCodes.Add('offline') }
    'paper-out' { $errorCodes.Add('paper-out') }
    'paper-jam' { $errorCodes.Add('paper-jam') }
    'no-toner' { $errorCodes.Add('no-toner') }
    'door-open' { $errorCodes.Add('door-open') }
  }

  $jobs = @(Get-PrintJob -PrinterName $PrinterName | ForEach-Object {
    $jobStatus = [string]$_.JobStatus
    if ($jobStatus -match '(?i)paper\s*out|no\s*paper') { $errorCodes.Add('paper-out') }
    if ($jobStatus -match '(?i)paper\s*jam') { $errorCodes.Add('paper-jam') }
    if ($jobStatus -match '(?i)offline') { $errorCodes.Add('offline') }
    if ($jobStatus -match '(?i)error|blocked|userintervention') { $errorCodes.Add('print-error') }
    @{
      id = $_.ID
      status = $jobStatus
      pagesPrinted = $_.PagesPrinted
      totalPages = $_.TotalPages
      document = $_.DocumentName
      submittedAt = if ($_.SubmittedTime) { $_.SubmittedTime.ToString('o') } else { $null }
    }
  })

  Write-Output (@{
    available = $true
    printerName = $PrinterName
    count = $jobs.Count
    status = $status
    errorCodes = @($errorCodes | Select-Object -Unique)
    jobs = $jobs
  } | ConvertTo-Json -Depth 5 -Compress)
} catch {
  Write-Output (@{ available = $false; error = 'printer-queue-unavailable' } | ConvertTo-Json -Compress)
}
