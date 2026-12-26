$ErrorActionPreference = 'Stop'

function Write-Step([string]$Message) {
  Write-Host "`n== $Message ==" -ForegroundColor Cyan
}

function Set-EnvValue([string]$Path, [string]$Name, [string]$Value) {
  $lines = [System.Collections.Generic.List[string]]::new()
  if (Test-Path -LiteralPath $Path) {
    foreach ($line in [System.IO.File]::ReadAllLines($Path)) {
      $lines.Add($line)
    }
  }

  $prefix = "$Name="
  $found = $false
  for ($index = 0; $index -lt $lines.Count; $index += 1) {
    if ($lines[$index].StartsWith($prefix, [System.StringComparison]::Ordinal)) {
      $lines[$index] = "$Name=$Value"
      $found = $true
    }
  }
  if (-not $found) {
    $lines.Add("$Name=$Value")
  }

  [System.IO.File]::WriteAllLines($Path, $lines, [System.Text.UTF8Encoding]::new($false))
}

function Get-EnvValue([string]$Path, [string]$Name) {
  if (-not (Test-Path -LiteralPath $Path)) { return '' }
  foreach ($line in [System.IO.File]::ReadAllLines($Path)) {
    if ($line -match ('^' + [regex]::Escape($Name) + '=(.*)$')) {
      return $Matches[1].Trim()
    }
  }
  return ''
}

function Get-NodeExe {
  $candidates = @()
  if ($env:ProgramFiles) { $candidates += (Join-Path $env:ProgramFiles 'nodejs\node.exe') }
  if ($env:LOCALAPPDATA) { $candidates += (Join-Path $env:LOCALAPPDATA 'Programs\nodejs\node.exe') }
  $command = Get-Command node.exe -ErrorAction SilentlyContinue
  if ($command) { $candidates += $command.Source }

  foreach ($candidate in ($candidates | Select-Object -Unique)) {
    if (-not (Test-Path -LiteralPath $candidate)) { continue }
    $versionText = (& $candidate --version 2>$null)
    if ($LASTEXITCODE -ne 0) { continue }
    try {
      $version = [version]($versionText.Trim().TrimStart('v'))
      if ($version -ge [version]'22.9.0') { return $candidate }
    } catch {
      continue
    }
  }
  return $null
}

try {
  $projectRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
  Set-Location -LiteralPath $projectRoot

  if (-not (Test-Path -LiteralPath (Join-Path $projectRoot 'package.json'))) {
    throw 'package.json was not found. Run this setup from a complete PrinScaX project folder.'
  }
  if (-not (Get-Command winget.exe -ErrorAction SilentlyContinue)) {
    throw 'WinGet is required to install Node.js and SumatraPDF. Install/update Microsoft App Installer, then run setup again.'
  }

  Write-Step 'Checking Node.js'
  $nodeExe = Get-NodeExe
  if (-not $nodeExe) {
    $existingNode = Get-Command node.exe -ErrorAction SilentlyContinue
    if ($existingNode) {
      Write-Host 'Updating Node.js to the current LTS release with WinGet...'
      & winget.exe upgrade --id OpenJS.NodeJS.LTS --exact --accept-source-agreements --accept-package-agreements
      if ($LASTEXITCODE -ne 0 -or -not (Get-NodeExe)) {
        Write-Host 'WinGet could not upgrade the existing Node.js installation; trying the LTS installer...'
        & winget.exe install --id OpenJS.NodeJS.LTS --exact --accept-source-agreements --accept-package-agreements
      }
    } else {
      Write-Host 'Installing the current Node.js LTS release with WinGet...'
      & winget.exe install --id OpenJS.NodeJS.LTS --exact --accept-source-agreements --accept-package-agreements
    }
    if ($LASTEXITCODE -ne 0) {
      throw 'Node.js installation/update failed. Install Node.js LTS manually, reopen this setup, and try again.'
    }
    $nodeExe = Get-NodeExe
  }
  if (-not $nodeExe) {
    throw 'Node.js 22.9 or newer was not found. Finish the Node.js installation, reopen this setup, and try again.'
  }
  $nodeDirectory = Split-Path -Parent $nodeExe
  $env:PATH = "$nodeDirectory;$env:PATH"
  Write-Host "Using $nodeExe ($(& $nodeExe --version))"

  Write-Step 'Checking SumatraPDF'
  $sumatraExe = Join-Path $env:LOCALAPPDATA 'SumatraPDF\SumatraPDF.exe'
  if (-not (Test-Path -LiteralPath $sumatraExe)) {
    Write-Host 'Installing SumatraPDF for the current Windows user with WinGet...'
    & winget.exe install --id SumatraPDF.SumatraPDF --exact --scope user --accept-source-agreements --accept-package-agreements
    if ($LASTEXITCODE -ne 0 -and -not (Test-Path -LiteralPath $sumatraExe)) {
      throw 'SumatraPDF installation failed. Install it manually from https://www.sumatrapdfreader.org/ and run setup again.'
    }
  }
  if (Test-Path -LiteralPath $sumatraExe) {
    Write-Host "Found $sumatraExe"
  } else {
    Write-Warning 'SumatraPDF was installed, but its path differs from the default. Set SUMATRA_PATH in .env if PDF printing is not detected.'
  }

  Write-Step 'Creating local configuration'
  $envPath = Join-Path $projectRoot '.env'
  $createdEnv = $false
  if (-not (Test-Path -LiteralPath $envPath)) {
    Copy-Item -LiteralPath (Join-Path $projectRoot '.env.example') -Destination $envPath
    $createdEnv = $true
    Write-Host 'Created .env from .env.example.'
  } else {
    Write-Host 'Keeping existing .env settings; the setup wizard updates only printer and duplex selection.'
  }
  if ($createdEnv) {
    Set-EnvValue $envPath 'API_HOST' '0.0.0.0'
    Set-EnvValue $envPath 'API_PORT' '3001'
    Set-EnvValue $envPath 'SUMATRA_PATH' ''
  }

  Write-Step 'Selecting the Windows printer'
  $printers = @(Get-Printer -ErrorAction SilentlyContinue | Sort-Object Name)
  if ($printers.Count -eq 0) {
    Write-Warning 'No installed Windows printers were found. Install the printer driver, then edit PRINTER_NAME in .env and run setup again.'
    Set-EnvValue $envPath 'PRINTER_NAME' ''
  } else {
    for ($index = 0; $index -lt $printers.Count; $index += 1) {
      $defaultLabel = if ($printers[$index].Default) { ' (Windows default)' } else { '' }
      Write-Host ("[{0}] {1}{2}" -f ($index + 1), $printers[$index].Name, $defaultLabel)
    }
    $defaultIndex = 1
    $hasWindowsDefault = $false
    for ($index = 0; $index -lt $printers.Count; $index += 1) {
      if ($printers[$index].Default) {
        $defaultIndex = $index + 1
        $hasWindowsDefault = $true
        break
      }
    }
    $selectionPrompt = if ($hasWindowsDefault) {
      "Enter a printer number, or press Enter for Windows default [$defaultIndex]"
    } else {
      "Enter a printer number, or press Enter for the first printer [$defaultIndex]"
    }
    $selection = Read-Host $selectionPrompt
    if ([string]::IsNullOrWhiteSpace($selection)) {
      $selection = [string]$defaultIndex
    }
    $selectedIndex = 0
    if (-not [int]::TryParse($selection, [ref]$selectedIndex) -or $selectedIndex -lt 1 -or $selectedIndex -gt $printers.Count) {
      throw 'Invalid printer selection. Run setup again and choose one of the listed numbers.'
    }
    Set-EnvValue $envPath 'PRINTER_NAME' $printers[$selectedIndex - 1].Name
    Write-Host "Selected $($printers[$selectedIndex - 1].Name)"

    $duplexAnswer = Read-Host 'Does this printer support automatic two-sided/duplex printing? (y/N)'
    $duplexValue = if ($duplexAnswer -match '^(?i:y|yes)$') { 'true' } else { 'false' }
    Set-EnvValue $envPath 'PRINTER_DUPLEX' $duplexValue
  }

  Write-Step 'Optional OneDrive customer logs'
  $currentRecordsDir = Get-EnvValue $envPath 'CUSTOMER_RECORDS_DIR'
  $prompt = if ($currentRecordsDir) {
    'Update the OneDrive customer-log folder and station ID? (y/N)'
  } else {
    'Store this station''s customer visit log in a shared OneDrive folder? (y/N)'
  }
  $configureOneDrive = Read-Host $prompt
  if ($configureOneDrive -match '^(?i:y|yes)$') {
    $oneDriveRoot = @($env:OneDriveCommercial, $env:OneDriveConsumer, $env:OneDrive) |
      Where-Object { $_ -and (Test-Path -LiteralPath $_ -PathType Container) } |
      Select-Object -First 1
    $defaultRecordsDir = if ($currentRecordsDir) {
      $currentRecordsDir
    } elseif ($oneDriveRoot) {
      Join-Path $oneDriveRoot 'Printdesk-Customer-Logs'
    } else {
      ''
    }
    $recordsDir = Read-Host "Enter the local OneDrive-synced folder path for logs [$defaultRecordsDir]"
    if ([string]::IsNullOrWhiteSpace($recordsDir)) { $recordsDir = $defaultRecordsDir }
    if ([string]::IsNullOrWhiteSpace($recordsDir)) {
      throw 'Enter the folder path where OneDrive syncs the shared customer-log folder.'
    }
    $recordsDir = [System.IO.Path]::GetFullPath($recordsDir)
    New-Item -ItemType Directory -Path $recordsDir -Force | Out-Null

    $defaultStationId = Get-EnvValue $envPath 'STATION_ID'
    if (-not $defaultStationId) {
      $defaultStationId = ($env:COMPUTERNAME.ToLowerInvariant() -replace '[^a-z0-9_-]', '-').Trim('-')
    }
    $stationId = Read-Host "Enter a unique station ID (letters, numbers, hyphen, underscore) [$defaultStationId]"
    if ([string]::IsNullOrWhiteSpace($stationId)) { $stationId = $defaultStationId }
    if ($stationId -notmatch '^[A-Za-z0-9][A-Za-z0-9_-]{0,47}$') {
      throw 'Station ID must start with a letter or number and contain only letters, numbers, hyphens, or underscores (maximum 48 characters).'
    }
    Set-EnvValue $envPath 'CUSTOMER_RECORDS_DIR' $recordsDir
    Set-EnvValue $envPath 'STATION_ID' $stationId.ToLowerInvariant()
    Write-Host "This station will write customer-records-$($stationId.ToLowerInvariant()).json in $recordsDir"
    Write-Host 'Configure every station with access to this same OneDrive folder, and give each station a different ID.'
  } elseif ($currentRecordsDir) {
    Write-Host 'Keeping the existing OneDrive log folder and station ID.'
  } else {
    Write-Host 'Keeping customer visit logs in the local .data folder.'
  }

  Write-Step 'Installing project packages'
  $npmCli = Join-Path $nodeDirectory 'node_modules\npm\bin\npm-cli.js'
  if (-not (Test-Path -LiteralPath $npmCli -PathType Leaf)) {
    $npmCli = $null
    foreach ($npmCommand in (Get-Command npm.cmd -All -ErrorAction SilentlyContinue)) {
      $candidate = Join-Path (Split-Path -Parent $npmCommand.Source) 'node_modules\npm\bin\npm-cli.js'
      if (Test-Path -LiteralPath $candidate -PathType Leaf) {
        $npmCli = $candidate
        break
      }
    }
  }
  if (-not $npmCli) {
    throw 'A working npm installation could not be found. Install Node.js LTS with npm or ensure npm.cmd is on PATH, then run setup again.'
  }
  & $nodeExe $npmCli ci
  if ($LASTEXITCODE -ne 0) {
    throw 'npm ci failed. Check the network connection and package-lock.json, then run setup again.'
  }

  Write-Step 'Building PrinScaX'
  & $nodeExe $npmCli run build
  if ($LASTEXITCODE -ne 0) {
    throw 'The production build failed. Review the errors above before starting PrinScaX.'
  }

  Write-Host "`nSetup finished." -ForegroundColor Green
  Write-Host 'Next: review .env, configure the guest Wi-Fi from the station Admin page, and follow README.md for private-network firewall setup.'
  Write-Host 'Microsoft Word is optional and is required only to print .doc/.docx files.'
  exit 0
} catch {
  Write-Host "`nSetup failed: $($_.Exception.Message)" -ForegroundColor Red
  exit 1
}
