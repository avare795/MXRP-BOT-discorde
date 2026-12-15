param(
    [Parameter(Mandatory)] [string] $PlatformJar,
    [Parameter(Mandatory)] [string] $BuildTools,
    [Parameter(Mandatory)] [string] $Dependencies,
    [Parameter(Mandatory)] [string] $SigningKey,
    [Parameter(Mandatory)] [string] $Output,
    [string] $RuntimeNative,
    [string] $RuntimeArchive
)
$ErrorActionPreference = 'Stop'
if (-not $env:JAVA_HOME) { throw 'Set JAVA_HOME to a JDK such as 21.' }
if (-not $env:MXRP_SIGN_PASSWORD) { throw 'Set MXRP_SIGN_PASSWORD for the keystore and key.' }
$jdk = Join-Path $env:JAVA_HOME 'bin'
$platform = (Resolve-Path -LiteralPath $PlatformJar).Path
$sdk = (Resolve-Path -LiteralPath $BuildTools).Path
$libs = @(Get-ChildItem -LiteralPath $Dependencies -Filter '*.jar' | Select-Object -ExpandProperty FullName)
if ($libs.Count -ne 3) { throw 'Expected NanoHTTPD 2.3.1, OkHttp 3.14.9 and Okio 1.17.2.' }
$keystore = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($SigningKey)
$target = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($Output)
$build = New-Item -ItemType Directory -Force (Join-Path ([System.IO.Path]::GetTempPath()) ('mxrp-build-' + [Guid]::NewGuid()))
$classes = New-Item -ItemType Directory (Join-Path $build.FullName 'classes')
$dex = New-Item -ItemType Directory (Join-Path $build.FullName 'dex')
function Run-Tool {
    param([string] $Program, [string[]] $ToolArgs)
    & $Program @ToolArgs
    if ($LASTEXITCODE -ne 0) { throw "$Program failed ($LASTEXITCODE)." }
}
$source = @(Get-ChildItem -Path (Join-Path $PSScriptRoot 'java') -Recurse -Filter '*.java' | Select-Object -ExpandProperty FullName)
Run-Tool (Join-Path $jdk 'javac.exe') (@('--release', '11', '-encoding', 'UTF-8', '-classpath', ((@($platform) + $libs) -join ';'), '-d', $classes.FullName) + $source)
$classFiles = @(Get-ChildItem -LiteralPath $classes.FullName -Recurse -Filter '*.class' | Select-Object -ExpandProperty FullName)
Run-Tool (Join-Path $sdk 'd8.bat') (@('--release', '--min-api', '26', '--lib', $platform, '--output', $dex.FullName) + $classFiles + $libs)
$unsigned = Join-Path $build.FullName 'unsigned.apk'
$aligned = Join-Path $build.FullName 'aligned.apk'
$resources = Join-Path $build.FullName 'resources.zip'
Run-Tool (Join-Path $sdk 'aapt2.exe') @('compile', '--dir', (Join-Path $PSScriptRoot 'res'), '-o', $resources)
Run-Tool (Join-Path $sdk 'aapt2.exe') @('link', '-o', $unsigned, '--manifest', (Join-Path $PSScriptRoot 'AndroidManifest.xml'), '-I', $platform, '-A', (Join-Path $PSScriptRoot 'assets'), $resources)
Push-Location $dex.FullName
try { Run-Tool (Join-Path $sdk 'aapt.exe') @('add', $unsigned, 'classes.dex') }
finally { Pop-Location }
if ($RuntimeNative -and $RuntimeArchive) {
    $package = New-Item -ItemType Directory (Join-Path $build.FullName 'package')
    $nativeFiles = @(Get-ChildItem -LiteralPath (Resolve-Path $RuntimeNative).Path -Recurse -Filter '*.so')
    foreach ($file in $nativeFiles) {
        $abi = $file.Directory.Name
        $dir = New-Item -ItemType Directory -Force (Join-Path $package.FullName "lib/$abi")
        Copy-Item -LiteralPath $file.FullName -Destination $dir.FullName
    }
    $assetDir = New-Item -ItemType Directory (Join-Path $package.FullName 'assets')
    $runtimePath = (Resolve-Path $RuntimeArchive).Path
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $runtimePackage = [System.IO.Compression.ZipFile]::OpenRead($runtimePath)
    try {
        foreach ($module in @('modules/automod.cjs', 'modules/self-roles.cjs')) {
            if (!$runtimePackage.GetEntry($module)) { throw "Module manquant dans le moteur Android : $module" }
        }
        foreach ($entry in $runtimePackage.Entries) {
            if ($entry.FullName -notlike 'modules/*.cjs') { continue }
            $reader = [System.IO.StreamReader]::new($entry.Open())
            try {
                $sourceText = $reader.ReadToEnd()
                if ($sourceText.Contains('\p{') -or $sourceText.Contains('\P{')) {
                    throw "Module Android non transformé : $($entry.FullName). Relance discord-runtime/prepare.ps1."
                }
            } finally { $reader.Dispose() }
        }
    } finally { $runtimePackage.Dispose() }
    Copy-Item -LiteralPath $runtimePath -Destination (Join-Path $assetDir.FullName 'discord-runtime.zip')
    Push-Location $package.FullName
    try {
        $nativeEntries = @($nativeFiles | ForEach-Object { "lib/$($_.Directory.Name)/$($_.Name)" })
        Run-Tool (Join-Path $sdk 'aapt.exe') (@('add', $unsigned, 'assets/discord-runtime.zip') + $nativeEntries)
    } finally { Pop-Location }
}
Run-Tool (Join-Path $sdk 'zipalign.exe') @('-f', '4', $unsigned, $aligned)
if (-not (Test-Path -LiteralPath $keystore)) {
    Run-Tool (Join-Path $jdk 'keytool.exe') @('-genkeypair', '-keystore', $keystore, '-storepass:env', 'MXRP_SIGN_PASSWORD', '-keypass:env', 'MXRP_SIGN_PASSWORD', '-alias', 'mxrp', '-keyalg', 'RSA', '-keysize', '2048', '-validity', '10000', '-dname', 'CN=MXRP Host')
}
Run-Tool (Join-Path $sdk 'apksigner.bat') @('sign', '--ks', $keystore, '--ks-key-alias', 'mxrp', '--ks-pass', 'env:MXRP_SIGN_PASSWORD', '--key-pass', 'env:MXRP_SIGN_PASSWORD', '--out', $target, $aligned)
Run-Tool (Join-Path $sdk 'apksigner.bat') @('verify', '--verbose', $target)


