param(
    [Parameter(Mandatory)] [string] $NodeMobile,
    [Parameter(Mandatory)] [string] $Ndk,
    [Parameter(Mandatory)] [string] $WorkingDirectory
)
$ErrorActionPreference = 'Stop'
$mobile = (Resolve-Path -LiteralPath $NodeMobile).Path
$sdk = (Resolve-Path -LiteralPath $Ndk).Path
$toolchain = Join-Path $sdk 'toolchains/llvm/prebuilt/windows-x86_64'
$includes = Join-Path $mobile 'include/node'
$stage = (New-Item -ItemType Directory -Force $WorkingDirectory).FullName
$node = (New-Item -ItemType Directory -Force (Join-Path $stage 'runtime')).FullName
$native = (New-Item -ItemType Directory -Force (Join-Path $stage 'native/lib')).FullName
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'package.json'),(Join-Path $PSScriptRoot 'package-lock.json') -Destination $node -Force
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'modules') -Destination $node -Recurse -Force
$runtime = Join-Path $stage 'discord-runtime.zip'
Push-Location $node
try {
    & npm.cmd ci --ignore-scripts
    if ($LASTEXITCODE) { throw 'Installation des dépendances Node impossible.' }
    & node.exe (Join-Path $PSScriptRoot 'prepare-unicode.cjs') $node
    if ($LASTEXITCODE) { throw 'Compilation Unicode du moteur Node impossible.' }
    & npm.cmd prune --ignore-scripts --omit=dev
    if ($LASTEXITCODE) { throw 'Préparation des dépendances de production impossible.' }
    & tar.exe -a -cf $runtime --exclude=node_modules/@tesseract.js-data/eng/4.0.0 modules node_modules
    if ($LASTEXITCODE) { throw 'Création de la création du paquet Node impossible.' }
} finally { Pop-Location }
$targets = @{
    'arm64-v8a' = @('aarch64-linux-android26','aarch64-linux-android')
    'armeabi-v7a' = @('armv7a-linux-androideabi26','arm-linux-androideabi')
    'x86_64' = @('x86_64-linux-android26','x86_64-linux-android')
}
foreach ($abi in $targets.Keys) {
    $target = $targets[$abi]
    $source = Join-Path $mobile "bin/$abi"
    $dest = (New-Item -ItemType Directory -Force (Join-Path $native $abi)).FullName
    Copy-Item -LiteralPath (Join-Path $source 'libnode.so'),(Join-Path $toolchain "sysroot/usr/lib/$($target[1])/libc++_shared.so") -Destination $dest -Force
    & (Join-Path $toolchain "bin/$($target[0])-clang++.cmd") '-std=c++17' '-O2' '-fPIE' '-pie' '-I' $includes (Join-Path $PSScriptRoot 'runner.cpp') '-L' $source '-lnode' '-o' (Join-Path $dest 'libmxrpnode.so')
    if ($LASTEXITCODE) { throw "Compilation du moteur Android $abi impossible." }
}
Write-Output "RuntimeNative=$native"
Write-Output "RuntimeArchive=$runtime"


