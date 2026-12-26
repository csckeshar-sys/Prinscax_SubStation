param(
  [Parameter(Mandatory = $true)][string]$ProjectRoot,
  [Parameter(Mandatory = $true)][string]$ArchivePath,
  [Parameter(Mandatory = $true)][string]$ExpectedSha256,
  [Parameter(Mandatory = $true)][string]$Signature,
  [Parameter(Mandatory = $true)][string]$PublicKey,
  [Parameter(Mandatory = $true)][string]$Version,
  [Parameter(Mandatory = $true)][string]$CommandId,
  [Parameter(Mandatory = $true)][int]$ParentProcessId,
  [Parameter(Mandatory = $true)][string]$UpdateResultPath
)

$ErrorActionPreference = 'Stop'
$ProjectRoot = [System.IO.Path]::GetFullPath($ProjectRoot)
$ArchivePath = [System.IO.Path]::GetFullPath($ArchivePath)
$UpdateResultPath = [System.IO.Path]::GetFullPath($UpdateResultPath)
$workRoot = Join-Path $ProjectRoot ('.data\updates\work-' + [guid]::NewGuid().ToString('N'))
$stageRoot = Join-Path $workRoot 'package'
$backupRoot = Join-Path $workRoot 'backup'
$logPath = Join-Path $ProjectRoot ('.data\updates\install-' + [guid]::NewGuid().ToString('N') + '.log')
$resultStatus = 'failed'
$resultCode = 'update-install-failed'
$replaced = [System.Collections.Generic.List[string]]::new()
$preserved = @('src', 'server', 'dist', 'node_modules', 'index.html', 'package.json', 'package-lock.json',
  'tsconfig.json', 'tsconfig.app.json', 'tsconfig.node.json', 'vite.config.ts', '.env.example',
  'setup-printdesk.bat', 'setup-printdesk.ps1', 'setup-substation.bat', 'start-printdesk.bat')

function Write-InstallResult {
  $resultDirectory = Split-Path -Parent $UpdateResultPath
  New-Item -ItemType Directory -Path $resultDirectory -Force | Out-Null
  $result = @{ commandId = $CommandId; status = $resultStatus; result = $resultCode; version = $Version }
  $temporaryResult = "$UpdateResultPath.$([guid]::NewGuid().ToString('N')).tmp"
  $json = $result | ConvertTo-Json -Compress
  [System.IO.File]::WriteAllText($temporaryResult, $json, [System.Text.UTF8Encoding]::new($false))
  Move-Item -LiteralPath $temporaryResult -Destination $UpdateResultPath -Force
}

function Assert-SafeArchive([string]$Path) {
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  $archive = [System.IO.Compression.ZipFile]::OpenRead($Path)
  try {
    if ($archive.Entries.Count -eq 0 -or $archive.Entries.Count -gt 50000) {
      throw 'The release archive has an invalid number of entries.'
    }
    $names = [System.Collections.Generic.HashSet[string]]::new([System.StringComparer]::OrdinalIgnoreCase)
    [long]$totalUncompressed = 0
    foreach ($entry in $archive.Entries) {
      $name = $entry.FullName
      $normalizedName = $name.Replace('\', '/')
      if ([string]::IsNullOrWhiteSpace($name) -or $normalizedName.StartsWith('/')
        -or $normalizedName.Contains(':') -or $normalizedName -match '[\x00-\x1f]') {
        throw 'The release archive contains an unsafe path.'
      }
      $segments = $normalizedName.TrimEnd('/').Split('/')
      $unsafeSegment = @($segments | Where-Object { $_ -in @('', '.', '..') }).Count -gt 0
      if ($segments.Count -eq 0 -or $unsafeSegment) {
        throw 'The release archive contains an unsafe path segment.'
      }
      if (-not $names.Add($normalizedName)) { throw 'The release archive contains duplicate paths.' }
      $unixType = ([int]$entry.ExternalAttributes -shr 16) -band 0xF000
      if ($unixType -eq 0xA000) { throw 'Symbolic links are not allowed in release archives.' }
      $totalUncompressed += $entry.Length
      if ($totalUncompressed -gt 1GB) { throw 'The release archive is larger than the allowed extraction size.' }
    }
    foreach ($required in @('package.json', 'package-lock.json', 'server/index.mjs', 'server/verify-release.mjs', 'dist/index.html')) {
      if (-not $names.Contains($required)) { throw "Required release file is missing: $required" }
    }
  } finally {
    $archive.Dispose()
  }
}

function Start-Station {
  $batchPath = Join-Path $ProjectRoot 'start-printdesk.bat'
  if (-not (Test-Path -LiteralPath $batchPath -PathType Leaf)) { throw 'Station launch script is missing.' }
  Start-Process -FilePath $env:ComSpec -ArgumentList @('/c', "`"$batchPath`"") `
    -WorkingDirectory $ProjectRoot -WindowStyle Hidden
}

Start-Transcript -LiteralPath $logPath -Force | Out-Null
try {
  if ($ExpectedSha256 -notmatch '^[a-f0-9]{64}$' -or $CommandId -notmatch '^[a-f0-9-]{36}$') {
    throw 'Update approval metadata is invalid.'
  }
  $nodeExe = Join-Path $ProjectRoot 'node.exe'
  if (-not (Test-Path -LiteralPath $nodeExe -PathType Leaf)) {
    $nodeCommand = Get-Command node.exe -ErrorAction Stop
    $nodeExe = $nodeCommand.Source
  }
  $verifier = Join-Path $ProjectRoot 'server\verify-release.mjs'
  & $nodeExe $verifier $ArchivePath $Version $ExpectedSha256 $Signature $PublicKey
  if ($LASTEXITCODE -ne 0) { throw 'The update signature could not be verified immediately before installation.' }
  $actualHash = (Get-FileHash -LiteralPath $ArchivePath -Algorithm SHA256).Hash.ToLowerInvariant()
  if ($actualHash -ne $ExpectedSha256) { throw 'The update archive changed after verification.' }
  Assert-SafeArchive $ArchivePath

  while (Get-Process -Id $ParentProcessId -ErrorAction SilentlyContinue) {
    Start-Sleep -Milliseconds 500
  }

  New-Item -ItemType Directory -Path $stageRoot, $backupRoot -Force | Out-Null
  Expand-Archive -LiteralPath $ArchivePath -DestinationPath $stageRoot
  $package = Get-Content -LiteralPath (Join-Path $stageRoot 'package.json') -Raw | ConvertFrom-Json
  if ($package.version -ne $Version) { throw 'The packaged application version does not match the approved release.' }

  $npmCli = $null
  foreach ($npmCommand in (Get-Command npm.cmd -All -ErrorAction Stop)) {
    $candidate = Join-Path (Split-Path -Parent $npmCommand.Source) 'node_modules\npm\bin\npm-cli.js'
    if (Test-Path -LiteralPath $candidate -PathType Leaf) {
      $npmCli = $candidate
      break
    }
  }
  if (-not $npmCli) { throw 'A working npm installation could not be found.' }
  Push-Location $stageRoot
  try {
    & $nodeExe $npmCli ci --no-audit --no-fund
    if ($LASTEXITCODE -ne 0) { throw 'Installing release dependencies failed.' }
    & $nodeExe $npmCli run build
    if ($LASTEXITCODE -ne 0) { throw 'Building the staged release failed.' }
  } finally {
    Pop-Location
  }

  foreach ($name in $preserved) {
    $currentPath = Join-Path $ProjectRoot $name
    $stagedPath = Join-Path $stageRoot $name
    if (Test-Path -LiteralPath $currentPath) {
      Move-Item -LiteralPath $currentPath -Destination (Join-Path $backupRoot $name)
      $replaced.Add($name)
    }
    if (Test-Path -LiteralPath $stagedPath) {
      Copy-Item -LiteralPath $stagedPath -Destination $ProjectRoot -Recurse
      if (-not $replaced.Contains($name)) { $replaced.Add($name) }
    } elseif ($name -in @('src', 'server', 'dist', 'package.json', 'package-lock.json')) {
      throw "Required staged application content is missing: $name"
    }
  }

  $resultStatus = 'completed'
  $resultCode = 'update-installed'
} catch {
  Write-Error $_
  foreach ($name in $replaced) {
    $currentPath = Join-Path $ProjectRoot $name
    if (Test-Path -LiteralPath $currentPath) { Remove-Item -LiteralPath $currentPath -Recurse -Force }
    $backupPath = Join-Path $backupRoot $name
    if (Test-Path -LiteralPath $backupPath) {
      Move-Item -LiteralPath $backupPath -Destination $ProjectRoot
    }
  }
  $resultStatus = 'failed'
  $resultCode = 'update-install-failed'
} finally {
  try { Write-InstallResult } catch { Write-Error "Could not persist update result: $($_.Exception.Message)" }
  Stop-Transcript | Out-Null
}

try {
  Start-Station
} catch {
  Write-Error "Could not restart PrinScaX after update: $($_.Exception.Message)"
  exit 1
}

Remove-Item -LiteralPath $workRoot -Recurse -Force -ErrorAction SilentlyContinue
