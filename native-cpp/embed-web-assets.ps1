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
    @{ RelativePath = 'indexeddb-insert-buffer.js'; SourcePath = Join-Path (Join-Path $rootPath 'src/web') 'indexeddb-insert-buffer.js' },
    @{ RelativePath = 'large-markdown-worker.js'; SourcePath = Join-Path (Join-Path $rootPath 'src/web') 'large-markdown-worker.js' },
    @{ RelativePath = 'markdown-page-stream.js'; SourcePath = Join-Path (Join-Path $rootPath 'src/web') 'markdown-page-stream.js' },
    @{ RelativePath = 'markdown-scan-index.js'; SourcePath = Join-Path (Join-Path $rootPath 'src/web') 'markdown-scan-index.js' },
    @{ RelativePath = 'markdown-context-index.js'; SourcePath = Join-Path (Join-Path $rootPath 'src/web') 'markdown-context-index.js' },
    @{ RelativePath = 'markdown-page-reconstruction.js'; SourcePath = Join-Path (Join-Path $rootPath 'src/web') 'markdown-page-reconstruction.js' },
    @{ RelativePath = 'rendered-search.js'; SourcePath = Join-Path (Join-Path $rootPath 'src/web') 'rendered-search.js' },
    @{ RelativePath = 'word-count.js'; SourcePath = Join-Path (Join-Path $rootPath 'src/web') 'word-count.js' },
    @{ RelativePath = 'table-columns.js'; SourcePath = Join-Path (Join-Path $rootPath 'src/web') 'table-columns.js' },
    @{ RelativePath = 'visual-regions.js'; SourcePath = Join-Path (Join-Path $rootPath 'src/web') 'visual-regions.js' },
    @{ RelativePath = 'open-document-store.js'; SourcePath = Join-Path (Join-Path $rootPath 'src/web') 'open-document-store.js' },
    @{ RelativePath = 'document-core.js'; SourcePath = Join-Path (Join-Path $rootPath 'src/web') 'document-core.js' },
    @{ RelativePath = 'streaming-inline-format.js'; SourcePath = Join-Path (Join-Path $rootPath 'src/web') 'streaming-inline-format.js' },
    @{ RelativePath = 'remote-document-store.js'; SourcePath = Join-Path (Join-Path $rootPath 'src/web') 'remote-document-store.js' },
    @{ RelativePath = 'reader-page-virtualizer.js'; SourcePath = Join-Path (Join-Path $rootPath 'src/web') 'reader-page-virtualizer.js' },
    @{ RelativePath = 'paged-source-editor.js'; SourcePath = Join-Path (Join-Path $rootPath 'src/web') 'paged-source-editor.js' },
    @{ RelativePath = 'code-highlighting.js'; SourcePath = Join-Path (Join-Path $rootPath 'src/web') 'code-highlighting.js' },
    @{ RelativePath = 'json-stream.js'; SourcePath = Join-Path (Join-Path $rootPath 'src/web') 'json-stream.js' },
    @{ RelativePath = 'markdown-rendering.js'; SourcePath = Join-Path (Join-Path $rootPath 'src/web') 'markdown-rendering.js' },
    @{ RelativePath = 'editor-ui.js'; SourcePath = Join-Path (Join-Path $rootPath 'src/web') 'editor-ui.js' },
    @{ RelativePath = 'vendor/markdown-it.js'; SourcePath = Join-Path (Join-Path $rootPath 'src/web') 'vendor/markdown-it.js' },
    @{ RelativePath = 'vendor/markdown-it-footnote.js'; SourcePath = Join-Path (Join-Path $rootPath 'src/web') 'vendor/markdown-it-footnote.js' },
    @{ RelativePath = 'vendor/highlight.min.js'; SourcePath = Join-Path $rootPath 'src/web/vendor/highlight.min.js' },
    @{ RelativePath = 'vendor/highlight-powershell.min.js'; SourcePath = Join-Path $rootPath 'src/web/vendor/highlight-powershell.min.js' },
    @{ RelativePath = 'vendor/highlight.LICENSE.txt'; SourcePath = Join-Path $rootPath 'src/web/vendor/highlight.LICENSE.txt' },
    @{ RelativePath = 'fonts/arboryx/Arboryx-Bold.ttf'; SourcePath = Join-Path $rootPath 'src/web/fonts/arboryx/Arboryx-Bold.ttf' },
    @{ RelativePath = 'fonts/arboryx/Arboryx-BoldItalic.ttf'; SourcePath = Join-Path $rootPath 'src/web/fonts/arboryx/Arboryx-BoldItalic.ttf' },
    @{ RelativePath = 'fonts/arboryx/Arboryx-Italic.ttf'; SourcePath = Join-Path $rootPath 'src/web/fonts/arboryx/Arboryx-Italic.ttf' },
    @{ RelativePath = 'fonts/arboryx/Arboryx-Regular.ttf'; SourcePath = Join-Path $rootPath 'src/web/fonts/arboryx/Arboryx-Regular.ttf' },
    @{ RelativePath = 'fonts/arboryx/ArboryxMono-Bold.ttf'; SourcePath = Join-Path $rootPath 'src/web/fonts/arboryx/ArboryxMono-Bold.ttf' },
    @{ RelativePath = 'fonts/arboryx/ArboryxMono-BoldItalic.ttf'; SourcePath = Join-Path $rootPath 'src/web/fonts/arboryx/ArboryxMono-BoldItalic.ttf' },
    @{ RelativePath = 'fonts/arboryx/ArboryxMono-Italic.ttf'; SourcePath = Join-Path $rootPath 'src/web/fonts/arboryx/ArboryxMono-Italic.ttf' },
    @{ RelativePath = 'fonts/arboryx/ArboryxMono-Regular.ttf'; SourcePath = Join-Path $rootPath 'src/web/fonts/arboryx/ArboryxMono-Regular.ttf' },
    @{ RelativePath = 'fonts/arboryx/OFL.txt'; SourcePath = Join-Path $rootPath 'src/web/fonts/arboryx/OFL.txt' }
)

$builder = [System.Text.StringBuilder]::new()
[void]$builder.AppendLine('#pragma once')
[void]$builder.AppendLine('#include <cstddef>')
[void]$builder.AppendLine('struct EmbeddedWebAsset { const wchar_t* path; const unsigned char* data; size_t size; };')

# Each size comes from the bytes actually embedded. Reading it from the file
# system again would let an edit made during the build declare a size larger
# than the array, and the host would read past the end of it.
$embeddedLengths = [System.Collections.Generic.List[long]]::new()
for ($assetIndex = 0; $assetIndex -lt $assets.Count; $assetIndex++) {
    $asset = $assets[$assetIndex]
    $bytes = [System.IO.File]::ReadAllBytes($asset.SourcePath)
    $embeddedLengths.Add($bytes.Length)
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
    $length = $embeddedLengths[$assetIndex]
    [void]$builder.AppendLine(('    {{ L"{0}", kEmbeddedWebAsset{1}, {2} }},' -f $relativePath, $assetIndex, $length))
}
[void]$builder.AppendLine('};')

$outputPath = [System.IO.Path]::GetFullPath($Output)
[System.IO.Directory]::CreateDirectory([System.IO.Path]::GetDirectoryName($outputPath)) | Out-Null
[System.IO.File]::WriteAllText($outputPath, $builder.ToString(), [System.Text.UTF8Encoding]::new($false))
