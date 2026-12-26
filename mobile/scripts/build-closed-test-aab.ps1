param([switch]$Apk)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

$mobileRoot = Split-Path -Parent $PSScriptRoot
$androidRoot = Join-Path $mobileRoot 'android'
$appGradlePath = Join-Path $androidRoot 'app\build.gradle'
$gradleWrapper = Join-Path $androidRoot 'gradlew.bat'
$javaHome = Join-Path $env:ProgramFiles 'Android\Android Studio\jbr'
$keyTool = Join-Path $javaHome 'bin\keytool.exe'
$jarSigner = Join-Path $javaHome 'bin\jarsigner.exe'
$keyDirectory = Join-Path $env:LOCALAPPDATA 'PrinScaX\AndroidSigning'
$keyStorePath = Join-Path $keyDirectory 'prinscax-upload-key.p12'
$keyAlias = 'prinscax-upload'
$bundlePath = Join-Path $androidRoot 'app\build\outputs\bundle\release\app-release.aab'
$apkPath = Join-Path $androidRoot 'app\build\outputs\apk\release\app-release.apk'
$gradleTask = 'bundleRelease'
$artifactPath = $bundlePath
$artifactDescription = 'closed-testing Android App Bundle'
if ($Apk) {
    $gradleTask = 'assembleRelease'
    $artifactPath = $apkPath
    $artifactDescription = 'demo Android APK'
}

if (!(Test-Path -LiteralPath $appGradlePath)) {
    throw "Android project not found: $appGradlePath"
}
if (!(Test-Path -LiteralPath $gradleWrapper)) {
    throw "Gradle wrapper not found: $gradleWrapper"
}
if (!(Test-Path -LiteralPath $keyTool) -or !(Test-Path -LiteralPath $jarSigner)) {
    throw "Android Studio JDK tools not found under: $javaHome"
}

$confirmation = Read-Host 'Confirm this is a CLOSED-TEST build using test student data and Razorpay Test Mode (type TEST)'
if ($confirmation -cne 'TEST') {
    throw 'Build stopped. Confirm test data and Razorpay Test Mode before creating this bundle.'
}

function ConvertTo-PlainText {
    param([Parameter(Mandatory = $true)][Security.SecureString]$Value)
    $pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($Value)
    try {
        return [Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer)
    }
    finally {
        [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer)
    }
}

function Read-UploadPassword {
    param([Parameter(Mandatory = $true)][bool]$Confirm)

    $securePassword = Read-Host 'Upload-key password (16+ characters; input is hidden)' -AsSecureString
    $plainPassword = ConvertTo-PlainText -Value $securePassword
    if ($plainPassword.Length -lt 16) {
        throw 'Use an upload-key password of at least 16 characters.'
    }

    if ($Confirm) {
        $secureConfirmation = Read-Host 'Confirm upload-key password (input is hidden)' -AsSecureString
        $plainConfirmation = ConvertTo-PlainText -Value $secureConfirmation
        if ($plainPassword -cne $plainConfirmation) {
            throw 'The upload-key passwords do not match.'
        }
    }

    return $plainPassword
}

try {
    New-Item -ItemType Directory -Path $keyDirectory -Force | Out-Null
    $password = Read-UploadPassword -Confirm (!(Test-Path -LiteralPath $keyStorePath))
    $env:PRINSCAX_UPLOAD_PASSWORD = $password

    if (!(Test-Path -LiteralPath $keyStorePath)) {
        & $keyTool -genkeypair -v `
            -keystore $keyStorePath `
            -storetype PKCS12 `
            -alias $keyAlias `
            -keyalg RSA `
            -keysize 2048 `
            -validity 10000 `
            -dname 'CN=PrinScaX Android Upload' `
            -storepass:env PRINSCAX_UPLOAD_PASSWORD `
            -keypass:env PRINSCAX_UPLOAD_PASSWORD
        if ($LASTEXITCODE -ne 0) {
            throw 'Could not create the Android upload key.'
        }
    }
    else {
        & $keyTool -list -alias $keyAlias -keystore $keyStorePath -storepass:env PRINSCAX_UPLOAD_PASSWORD | Out-Null
        if ($LASTEXITCODE -ne 0) {
            throw 'The upload key could not be opened with that password.'
        }
    }

    $appGradle = Get-Content -LiteralPath $appGradlePath -Raw
    if ($appGradle -notmatch "System\.getenv\('PRINSCAX_UPLOAD_KEYSTORE'\)") {
        $oldSigningConfigs = '(?s)    signingConfigs \{\s*debug \{\s*storeFile file\(''debug\.keystore''\)\s*storePassword ''android''\s*keyAlias ''androiddebugkey''\s*keyPassword ''android''\s*\}\s*\}'
        $newSigningConfigs = @'
    signingConfigs {
        debug {
            storeFile file('debug.keystore')
            storePassword 'android'
            keyAlias 'androiddebugkey'
            keyPassword 'android'
        }
        release {
            def uploadStoreFile = System.getenv('PRINSCAX_UPLOAD_KEYSTORE')
            def uploadPassword = System.getenv('PRINSCAX_UPLOAD_PASSWORD')
            if (!uploadStoreFile || !uploadPassword) {
                throw new GradleException('Missing local Android upload-key settings.')
            }
            storeFile file(uploadStoreFile)
            storePassword uploadPassword
            keyAlias 'prinscax-upload'
            keyPassword uploadPassword
        }
    }
'@
        $updatedGradle = [regex]::Replace($appGradle, $oldSigningConfigs, $newSigningConfigs, 1)
        if ($updatedGradle -ceq $appGradle) {
            throw 'Could not safely add the release signing configuration to app/build.gradle.'
        }
        $appGradle = $updatedGradle
    }

    if ($appGradle -notmatch '(?s)buildTypes\s*\{.*?release\s*\{.*?signingConfig signingConfigs\.release') {
        $updatedGradle = [regex]::Replace(
            $appGradle,
            '(?s)(buildTypes\s*\{.*?release\s*\{.*?signingConfig\s+)signingConfigs\.debug',
            '${1}signingConfigs.release',
            1
        )
        if ($updatedGradle -ceq $appGradle) {
            throw 'Could not safely switch the release build from debug signing to the upload key.'
        }
        $appGradle = $updatedGradle
    }

    Set-Content -LiteralPath $appGradlePath -Value $appGradle -NoNewline
    $env:PRINSCAX_UPLOAD_KEYSTORE = $keyStorePath
    $env:PRINSCAX_UPLOAD_KEY_ALIAS = $keyAlias
    $env:JAVA_HOME = $javaHome
    $env:PATH = "$javaHome\bin;$env:PATH"

    Push-Location $androidRoot
    try {
        & $gradleWrapper $gradleTask
        if ($LASTEXITCODE -ne 0) {
            throw "Gradle failed to build the $artifactDescription."
        }
    }
    finally {
        Pop-Location
    }

    if (!(Test-Path -LiteralPath $artifactPath)) {
        throw "Gradle completed but the expected artifact was not found: $artifactPath"
    }
    & $jarSigner -verify $artifactPath | Out-Null
    if ($LASTEXITCODE -ne 0) {
        throw "The $artifactDescription signature verification failed."
    }

    Write-Output "Signed $artifactDescription created and signature verified: $artifactPath"
    Write-Warning 'Keep the upload-key file and its password backed up securely and separately. Do not commit the key or share its password.'
}
finally {
    Remove-Item Env:\PRINSCAX_UPLOAD_PASSWORD -ErrorAction SilentlyContinue
    Remove-Item Env:\PRINSCAX_UPLOAD_KEYSTORE -ErrorAction SilentlyContinue
    Remove-Item Env:\PRINSCAX_UPLOAD_KEY_ALIAS -ErrorAction SilentlyContinue
}
