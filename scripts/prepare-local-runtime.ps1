$ErrorActionPreference = 'Stop'
if ([Environment]::OSVersion.Platform -ne 'Win32NT' -or [System.Runtime.InteropServices.RuntimeInformation]::OSArchitecture -ne 'X64') { exit 0 }
$release = 'b12675'
$cpuDigest = 'BC362BE03528651701E6218672BB0CBF48B55BA7ACAD0EB5006449567F4CF821'
$vulkanDigest = 'B3285EF7E298FB292B971B79C3BAD9A50EA79C470B1E83721DD0EBF4783D71A5'
$pluginDigest = '491544A31C0DB0EC7D72B6C416A59BA742DA01CD2C8E0774B1F7ED277362482A'
$destination = Join-Path (Split-Path -Parent $PSScriptRoot) 'src-tauri/local-runtime'
$marker = Join-Path $destination 'runtime-version.txt'
$pluginDirectory = Join-Path $destination 'vulkan'
$plugin = Join-Path $pluginDirectory 'ggml-vulkan.dll'
function Save-Download([string]$uri, [string]$path) {
    & curl.exe --fail --silent --show-error --location --retry 3 --output $path $uri
    if ($LASTEXITCODE -ne 0) { throw 'Could not download the pinned llama.cpp release resource' }
}
function Get-Sha256([string]$path) {
    $sha = [Security.Cryptography.SHA256]::Create()
    $stream = [IO.File]::OpenRead($path)
    try { [BitConverter]::ToString($sha.ComputeHash($stream)).Replace('-', '') }
    finally { $stream.Dispose(); $sha.Dispose() }
}
$cpuReady = (Test-Path -LiteralPath (Join-Path $destination 'llama-server.exe')) -and (Test-Path -LiteralPath $marker) -and ((Get-Content -LiteralPath $marker -Raw).Trim() -eq $release)
$vulkanReady = (Test-Path -LiteralPath $plugin -PathType Leaf) -and ((Get-Sha256 $plugin) -eq $pluginDigest)
if ($cpuReady -and $vulkanReady) { exit 0 }
$staging = Join-Path ([IO.Path]::GetTempPath()) ('hourchord-runtime-' + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $staging | Out-Null
try {
    $base = 'https://github.com/ggml-org/llama.cpp/releases/download'
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    if (!$cpuReady) {
        $zip = Join-Path $staging 'cpu.zip'
        Save-Download "$base/$release/llama-$release-bin-win-cpu-x64.zip" $zip
        if ((Get-Sha256 $zip) -ne $cpuDigest) { throw 'llama.cpp CPU archive checksum mismatch' }
        $expanded = Join-Path $staging 'expanded'
        [IO.Compression.ZipFile]::ExtractToDirectory($zip, $expanded)
        $license = Join-Path $expanded 'LICENSE-llama.cpp'
        Save-Download "https://raw.githubusercontent.com/ggml-org/llama.cpp/$release/LICENSE" $license
        $fixed = @('llama-server.exe', 'llama-server-impl.dll', 'llama.dll', 'llama-common.dll', 'mtmd.dll', 'libomp.dll', 'ggml.dll', 'ggml-base.dll', 'ggml-rpc.dll', 'LICENSE-llama.cpp', 'LICENSE-LLVM-OpenMP')
        foreach ($file in $fixed) { Copy-Item -LiteralPath (Join-Path $expanded $file) -Destination $destination -Force }
        Get-ChildItem -LiteralPath $expanded -File -Filter 'ggml-cpu-*.dll' | ForEach-Object { Copy-Item -LiteralPath $_.FullName -Destination $destination -Force }
        Set-Content -LiteralPath $marker -Value $release -Encoding ascii
    }
    if (!$vulkanReady) {
        $zip = Join-Path $staging 'vulkan.zip'
        Save-Download "$base/$release/llama-$release-bin-win-vulkan-x64.zip" $zip
        if ((Get-Sha256 $zip) -ne $vulkanDigest) { throw 'llama.cpp Vulkan archive checksum mismatch' }
        $archive = [IO.Compression.ZipFile]::OpenRead($zip)
        $stagedPlugin = Join-Path $staging 'ggml-vulkan.dll'
        try {
            $entry = $archive.GetEntry('ggml-vulkan.dll')
            if (!$entry) { throw 'Vulkan archive does not contain ggml-vulkan.dll' }
            [IO.Compression.ZipFileExtensions]::ExtractToFile($entry, $stagedPlugin)
        } finally { $archive.Dispose() }
        if ((Get-Sha256 $stagedPlugin) -ne $pluginDigest) { throw 'Vulkan plugin checksum mismatch' }
        New-Item -ItemType Directory -Path $pluginDirectory -Force | Out-Null
        Copy-Item -LiteralPath $stagedPlugin -Destination $plugin -Force
    }
} finally {
    $root = [IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd([IO.Path]::DirectorySeparatorChar)
    $resolved = (Resolve-Path -LiteralPath $staging).ProviderPath
    if ([IO.Path]::GetDirectoryName($resolved) -eq $root -and [IO.Path]::GetFileName($resolved).StartsWith('hourchord-runtime-')) {
        Remove-Item -LiteralPath $resolved -Recurse -Force
    }
}
