# Opens a PDF with Windows' own PDF reader (Windows.Data.Pdf) and prints its
# page count, rendering the given pages to PNG files to show they draw.
#   windows-pdf-pages.ps1 -Path file.pdf [-Render 1,40] [-Output directory]
param([Parameter(Mandatory)] [string] $Path, [string] $Render = '', [string] $Output = '')
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Storage.StorageFile, Windows.Storage, ContentType = WindowsRuntime]
$null = [Windows.Data.Pdf.PdfDocument, Windows.Data.Pdf, ContentType = WindowsRuntime]
$null = [Windows.Storage.Streams.InMemoryRandomAccessStream, Windows.Storage.Streams, ContentType = WindowsRuntime]
$asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' }
$asAction = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncAction' }
function Wait-Operation($operation, [type] $type) {
  $task = $asTask.MakeGenericMethod($type).Invoke($null, @($operation))
  $null = $task.Wait(-1)
  $task.Result
}
$file = Wait-Operation ([Windows.Storage.StorageFile]::GetFileFromPathAsync((Resolve-Path $Path).Path)) ([Windows.Storage.StorageFile])
$document = Wait-Operation ([Windows.Data.Pdf.PdfDocument]::LoadFromFileAsync($file)) ([Windows.Data.Pdf.PdfDocument])
$rendered = @()
foreach ($number in @($Render -split ',' | Where-Object { $_ } | ForEach-Object { [int] $_ })) {
  if ($number -lt 1 -or $number -gt $document.PageCount) { continue }
  $page = $document.GetPage($number - 1)
  $stream = New-Object Windows.Storage.Streams.InMemoryRandomAccessStream
  $null = ($asAction[0].Invoke($null, @($page.RenderToStreamAsync($stream)))).Wait(-1)
  $size = $stream.Size
  if ($Output) {
    $reader = New-Object Windows.Storage.Streams.DataReader($stream.GetInputStreamAt(0))
    $null = Wait-Operation ($reader.LoadAsync([uint32] $size)) ([uint32])
    $bytes = New-Object byte[] $size
    $reader.ReadBytes($bytes)
    [IO.File]::WriteAllBytes((Join-Path $Output "page-$number.png"), $bytes)
  }
  $rendered += [pscustomobject]@{ page = $number; pngBytes = $size; width = $page.Size.Width; height = $page.Size.Height }
}
[pscustomobject]@{ pages = $document.PageCount; rendered = $rendered } | ConvertTo-Json -Depth 4 -Compress
