param(
    [Parameter(Mandatory = $true)][string]$Root,
    [Parameter(Mandatory = $true)][string]$Output
)

$ErrorActionPreference = 'Stop'
$rootPath = (Resolve-Path -LiteralPath $Root).Path
$assets = @(
    @{ RelativePath = 'index.html'; SourcePath = Join-Path (Join-Path $rootPath 'src/web') 'index.html' },
    @{ RelativePath = 'styles.css'; SourcePath = Join-Path (Join-Path $rootPath 'src/web') 'styles.css' },
    @{ RelativePath = 'app.js'; SourcePath = Join-Path (Join-Path $rootPath 'src/web') 'app.js' },
    @{ RelativePath = 'large-markdown-worker.js'; SourcePath = Join-Path (Join-Path $rootPath 'src/web') 'large-markdown-worker.js' },
    @{ RelativePath = 'code-highlighting.js'; SourcePath = Join-Path (Join-Path $rootPath 'src/web') 'code-highlighting.js' },
    @{ RelativePath = 'markdown-rendering.js'; SourcePath = Join-Path (Join-Path $rootPath 'src/web') 'markdown-rendering.js' },
    @{ RelativePath = 'editor-ui.js'; SourcePath = Join-Path (Join-Path $rootPath 'src/web') 'editor-ui.js' },
    @{ RelativePath = 'vendor/markdown-it.js'; SourcePath = Join-Path (Join-Path $rootPath 'src/web') 'vendor/markdown-it.js' },
    @{ RelativePath = 'vendor/markdown-it-footnote.js'; SourcePath = Join-Path (Join-Path $rootPath 'src/web') 'vendor/markdown-it-footnote.js' },
    @{ RelativePath = 'vendor/highlight.min.js'; SourcePath = Join-Path $rootPath 'src/web/vendor/highlight.min.js' },
    @{ RelativePath = 'vendor/highlight-powershell.min.js'; SourcePath = Join-Path $rootPath 'src/web/vendor/highlight-powershell.min.js' },
    @{ RelativePath = 'vendor/highlight.LICENSE.txt'; SourcePath = Join-Path $rootPath 'src/web/vendor/highlight.LICENSE.txt' },
    @{ RelativePath = 'fonts/libertinus/LibertinusSerif-Regular.woff2'; SourcePath = Join-Path $rootPath 'src/web/fonts/libertinus/LibertinusSerif-Regular.woff2' },
    @{ RelativePath = 'fonts/libertinus/LibertinusSerif-Italic.woff2'; SourcePath = Join-Path $rootPath 'src/web/fonts/libertinus/LibertinusSerif-Italic.woff2' },
    @{ RelativePath = 'fonts/libertinus/LibertinusSerif-Semibold.woff2'; SourcePath = Join-Path $rootPath 'src/web/fonts/libertinus/LibertinusSerif-Semibold.woff2' },
    @{ RelativePath = 'fonts/libertinus/LibertinusSerif-SemiboldItalic.woff2'; SourcePath = Join-Path $rootPath 'src/web/fonts/libertinus/LibertinusSerif-SemiboldItalic.woff2' },
    @{ RelativePath = 'fonts/libertinus/LibertinusSerif-Bold.woff2'; SourcePath = Join-Path $rootPath 'src/web/fonts/libertinus/LibertinusSerif-Bold.woff2' },
    @{ RelativePath = 'fonts/libertinus/LibertinusSerif-BoldItalic.woff2'; SourcePath = Join-Path $rootPath 'src/web/fonts/libertinus/LibertinusSerif-BoldItalic.woff2' },
    @{ RelativePath = 'fonts/libertinus/LibertinusMono-Regular.woff2'; SourcePath = Join-Path $rootPath 'src/web/fonts/libertinus/LibertinusMono-Regular.woff2' },
    @{ RelativePath = 'fonts/libertinus/OFL.txt'; SourcePath = Join-Path $rootPath 'src/web/fonts/libertinus/OFL.txt' },
    @{ RelativePath = 'fonts/arboryx/Arboryx-Bold.ttf'; SourcePath = Join-Path $rootPath 'src/web/fonts/arboryx/Arboryx-Bold.ttf' },
    @{ RelativePath = 'fonts/arboryx/Arboryx-BoldItalic.ttf'; SourcePath = Join-Path $rootPath 'src/web/fonts/arboryx/Arboryx-BoldItalic.ttf' },
    @{ RelativePath = 'fonts/arboryx/Arboryx-Italic.ttf'; SourcePath = Join-Path $rootPath 'src/web/fonts/arboryx/Arboryx-Italic.ttf' },
    @{ RelativePath = 'fonts/arboryx/Arboryx-Regular.ttf'; SourcePath = Join-Path $rootPath 'src/web/fonts/arboryx/Arboryx-Regular.ttf' },
    @{ RelativePath = 'fonts/arboryx/ArboryxMono-Bold.ttf'; SourcePath = Join-Path $rootPath 'src/web/fonts/arboryx/ArboryxMono-Bold.ttf' },
    @{ RelativePath = 'fonts/arboryx/ArboryxMono-BoldItalic.ttf'; SourcePath = Join-Path $rootPath 'src/web/fonts/arboryx/ArboryxMono-BoldItalic.ttf' },
    @{ RelativePath = 'fonts/arboryx/ArboryxMono-Italic.ttf'; SourcePath = Join-Path $rootPath 'src/web/fonts/arboryx/ArboryxMono-Italic.ttf' },
    @{ RelativePath = 'fonts/arboryx/ArboryxMono-Regular.ttf'; SourcePath = Join-Path $rootPath 'src/web/fonts/arboryx/ArboryxMono-Regular.ttf' },
    @{ RelativePath = 'fonts/arboryx/OFL.txt'; SourcePath = Join-Path $rootPath 'src/web/fonts/arboryx/OFL.txt' },
    @{ RelativePath = 'fonts/noto-cjk/OFL.txt'; SourcePath = Join-Path $rootPath 'src/web/fonts/noto-cjk/OFL.txt' },
    @{ RelativePath = 'fonts/noto-cjk/README.md'; SourcePath = Join-Path $rootPath 'src/web/fonts/noto-cjk/README.md' }
)
$notoFontPath = Join-Path $rootPath 'src/web/fonts/noto-cjk/NotoSansCJKsc-Regular.otf'

$builder = [System.Text.StringBuilder]::new()
[void]$builder.AppendLine('#pragma once')
[void]$builder.AppendLine('#include <cstddef>')
[void]$builder.AppendLine('struct EmbeddedWebAsset { const wchar_t* path; const unsigned char* data; size_t size; };')
[void]$builder.AppendLine('inline constexpr int kEmbeddedNotoCjkFontResourceId = 101;')

for ($assetIndex = 0; $assetIndex -lt $assets.Count; $assetIndex++) {
    $asset = $assets[$assetIndex]
    $bytes = [System.IO.File]::ReadAllBytes($asset.SourcePath)
    [void]$builder.AppendLine("inline constexpr unsigned char kEmbeddedWebAsset$assetIndex`[] = {")
    for ($offset = 0; $offset -lt $bytes.Length; $offset += 16) {
        $limit = [Math]::Min($offset + 15, $bytes.Length - 1)
        $chunk = for ($i = $offset; $i -le $limit; $i++) { '0x{0:X2}' -f $bytes[$i] }
        [void]$builder.AppendLine('    ' + ($chunk -join ', ') + ',')
    }
    [void]$builder.AppendLine('};')
}

[void]$builder.AppendLine('inline constexpr EmbeddedWebAsset kEmbeddedWebAssets[] = {')
for ($assetIndex = 0; $assetIndex -lt $assets.Count; $assetIndex++) {
    $relativePath = $assets[$assetIndex].RelativePath.Replace('/', '\\')
    $length = (Get-Item -LiteralPath $assets[$assetIndex].SourcePath).Length
    [void]$builder.AppendLine(('    {{ L"{0}", kEmbeddedWebAsset{1}, {2} }},' -f $relativePath, $assetIndex, $length))
}
[void]$builder.AppendLine('};')

$outputPath = [System.IO.Path]::GetFullPath($Output)
[System.IO.Directory]::CreateDirectory([System.IO.Path]::GetDirectoryName($outputPath)) | Out-Null
[System.IO.File]::WriteAllText($outputPath, $builder.ToString(), [System.Text.UTF8Encoding]::new($false))
$fontRcPath = $notoFontPath.Replace('\', '\\').Replace('"', '\"')
$resourceScript = "#include <windows.h>`r`n101 RCDATA `"$fontRcPath`"`r`n"
$resourcePath = Join-Path ([System.IO.Path]::GetDirectoryName($outputPath)) 'EmbeddedNotoCjkFont.rc'
[System.IO.File]::WriteAllText($resourcePath, $resourceScript, [System.Text.Encoding]::Unicode)
