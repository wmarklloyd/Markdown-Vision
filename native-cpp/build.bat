@echo off
setlocal

set "ROOT=%~dp0.."
node "%ROOT%\tools\export-localization.cjs" --check-generated
if errorlevel 1 exit /b %errorlevel%
node "%ROOT%\tools\check-native-error-localization.cjs"
if errorlevel 1 exit /b %errorlevel%
node "%ROOT%\tools\check-web-asset-lists.cjs"
if errorlevel 1 exit /b %errorlevel%
set "ARCH=%~2"
if "%ARCH%"=="" set "ARCH=x64"
if /I not "%ARCH%"=="x64" if /I not "%ARCH%"=="arm64" exit /b 1
set "OUT_NAME=MarkdownVision-Native-Editor-3.0.10"
if /I "%ARCH%"=="arm64" set "OUT_NAME=MarkdownVision-Native-Editor-3.0.10-arm64"
if not "%~1"=="" set "OUT_NAME=%~1"
set "OUT=%ROOT%\dist\%OUT_NAME%"
set "TEST_DEFINE="
if /I "%~3"=="isolated-test" (
  if "%~1"=="" exit /b 1
  if /I "%OUT_NAME%"=="MarkdownVision-Native-Editor-3.0.10" exit /b 1
  if /I "%OUT_NAME%"=="MarkdownVision-Native-Editor-3.0.10-arm64" exit /b 1
  set "TEST_DEFINE=/DMARKDOWN_VISION_ISOLATED_TEST"
)
set "WV2=%USERPROFILE%\.nuget\packages\microsoft.web.webview2\1.0.3537.50\build\native"
if not exist "%OUT%" mkdir "%OUT%"

powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0embed-web-assets.ps1" -Root "%ROOT%" -Output "%OUT%\EmbeddedWebAssets.h"
if errorlevel 1 exit /b %errorlevel%

set "VSDEVCMD=C:\Program Files\Microsoft Visual Studio\18\Community\Common7\Tools\VsDevCmd.bat"
rem Other machines and CI runners: find the newest Visual Studio with C++ tools.
if not exist "%VSDEVCMD%" for /f "usebackq delims=" %%i in (`"%ProgramFiles(x86)%\Microsoft Visual Studio\Installer\vswhere.exe" -latest -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath`) do set "VSDEVCMD=%%i\Common7\Tools\VsDevCmd.bat"
if not exist "%VSDEVCMD%" exit /b 1
call "%VSDEVCMD%" -arch=%ARCH% -host_arch=x64
if errorlevel 1 exit /b %errorlevel%

if /I "%ARCH%"=="x64" (
  cl /nologo /std:c++17 /EHsc "%ROOT%\tools\test-startup-translations.cpp" ^
    /Fo:"%OUT%\test-startup-translations.obj" /Fe:"%OUT%\test-startup-translations.exe"
  if errorlevel 1 exit /b 1
  "%OUT%\test-startup-translations.exe"
  if errorlevel 1 exit /b 1
  del "%OUT%\test-startup-translations.obj" "%OUT%\test-startup-translations.exe"
)
rem The PDF joiner's test tool, for tools/qa/test-pdf-join.cjs.
if /I "%~3"=="isolated-test" if /I "%ARCH%"=="x64" (
  if not exist "%ROOT%\dist\tools" mkdir "%ROOT%\dist\tools"
  cl /nologo /std:c++17 /O2 /EHsc /W4 /DUNICODE /D_UNICODE /DNOMINMAX "%ROOT%\tools\test-pdf-join.cpp" ^
    /Fo:"%ROOT%\dist\tools\test-pdf-join.obj" /Fe:"%ROOT%\dist\tools\test-pdf-join.exe"
  if errorlevel 1 exit /b 1
)

if exist "%OUT%\MarkdownVisionNative.exe" del "%OUT%\MarkdownVisionNative.exe"
if exist "%OUT%\Markdown-Vision.exe" del "%OUT%\Markdown-Vision.exe"
if exist "%OUT%\MarkdownVisionPreviewHandler.dll" del "%OUT%\MarkdownVisionPreviewHandler.dll"

rc /nologo /fo "%OUT%\MarkdownVision.res" "%~dp0MarkdownVision.rc"
if errorlevel 1 exit /b %errorlevel%

cl /nologo /std:c++17 /O2 /EHsc /W4 /DUNICODE /D_UNICODE /DNOMINMAX %TEST_DEFINE% ^
  /I"%WV2%\include" "%~dp0WebViewHost.cpp" "%OUT%\MarkdownVision.res" ^
  /I"%OUT%" ^
  /Fo:"%OUT%\MarkdownVision.obj" ^
  /Fe:"%OUT%\Markdown-Vision.exe" ^
  /link /SUBSYSTEM:WINDOWS user32.lib gdi32.lib comctl32.lib comdlg32.lib ^
  shell32.lib advapi32.lib ole32.lib shlwapi.lib dwmapi.lib urlmon.lib bcrypt.lib "%WV2%\%ARCH%\WebView2LoaderStatic.lib"
if errorlevel 1 exit /b %errorlevel%

if /I "%~3"=="isolated-test" if /I "%ARCH%"=="x64" (
  "%OUT%\Markdown-Vision.exe" --markdown-vision-test-document-sessions
  if errorlevel 1 exit /b 1
)

cl /nologo /std:c++17 /O2 /EHsc /W4 /DUNICODE /D_UNICODE /DNOMINMAX /LD ^
  "%~dp0PreviewHandler.cpp" ^
  /Fo:"%OUT%\PreviewHandler.obj" ^
  /Fe:"%OUT%\MarkdownVisionPreviewHandler.dll" ^
  /link /SUBSYSTEM:WINDOWS user32.lib gdi32.lib ole32.lib shell32.lib comctl32.lib ^
  uuid.lib
if errorlevel 1 exit /b %errorlevel%

del "%OUT%\MarkdownVision.res" 2>nul
del "%OUT%\MarkdownVision.obj" 2>nul
del "%OUT%\PreviewHandler.obj" 2>nul
copy /y "%ROOT%\LICENSE" "%OUT%\LICENSE" >nul
if not exist "%OUT%\web" mkdir "%OUT%\web"
copy /y "%ROOT%\src\web\index.html" "%OUT%\web\index.html" >nul
copy /y "%ROOT%\src\web\styles.css" "%OUT%\web\styles.css" >nul
copy /y "%ROOT%\src\web\app.js" "%OUT%\web\app.js" >nul
copy /y "%ROOT%\src\web\large-markdown-worker.js" "%OUT%\web\large-markdown-worker.js" >nul
copy /y "%ROOT%\src\web\markdown-page-stream.js" "%OUT%\web\markdown-page-stream.js" >nul
copy /y "%ROOT%\src\web\markdown-scan-index.js" "%OUT%\web\markdown-scan-index.js" >nul
copy /y "%ROOT%\src\web\markdown-context-index.js" "%OUT%\web\markdown-context-index.js" >nul
copy /y "%ROOT%\src\web\open-document-store.js" "%OUT%\web\open-document-store.js" >nul
copy /y "%ROOT%\src\web\document-core.js" "%OUT%\web\document-core.js" >nul
copy /y "%ROOT%\src\web\remote-document-store.js" "%OUT%\web\remote-document-store.js" >nul
copy /y "%ROOT%\src\web\reader-page-virtualizer.js" "%OUT%\web\reader-page-virtualizer.js" >nul
copy /y "%ROOT%\src\web\paged-source-editor.js" "%OUT%\web\paged-source-editor.js" >nul
copy /y "%ROOT%\src\web\code-highlighting.js" "%OUT%\web\code-highlighting.js" >nul
copy /y "%ROOT%\src\web\json-stream.js" "%OUT%\web\json-stream.js" >nul
copy /y "%ROOT%\src\web\markdown-rendering.js" "%OUT%\web\markdown-rendering.js" >nul
copy /y "%ROOT%\src\web\editor-ui.js" "%OUT%\web\editor-ui.js" >nul
copy /y "%ROOT%\src\web\streaming-inline-format.js" "%OUT%\web\streaming-inline-format.js" >nul
copy /y "%ROOT%\src\web\indexeddb-insert-buffer.js" "%OUT%\web\indexeddb-insert-buffer.js" >nul
copy /y "%ROOT%\src\web\markdown-page-reconstruction.js" "%OUT%\web\markdown-page-reconstruction.js" >nul
copy /y "%ROOT%\src\web\rendered-search.js" "%OUT%\web\rendered-search.js" >nul
copy /y "%ROOT%\src\web\word-count.js" "%OUT%\web\word-count.js" >nul
copy /y "%ROOT%\src\web\table-columns.js" "%OUT%\web\table-columns.js" >nul
copy /y "%ROOT%\src\web\visual-regions.js" "%OUT%\web\visual-regions.js" >nul
if not exist "%OUT%\web\vendor" mkdir "%OUT%\web\vendor"
copy /y "%ROOT%\src\web\vendor\*" "%OUT%\web\vendor\" >nul
if errorlevel 1 exit /b %errorlevel%
if exist "%OUT%\web\fonts" rmdir /s /q "%OUT%\web\fonts"
if exist "%OUT%\web\fonts" exit /b 1
if not exist "%OUT%\web\fonts\arboryx" mkdir "%OUT%\web\fonts\arboryx"
copy /y "%ROOT%\src\web\fonts\arboryx\*" "%OUT%\web\fonts\arboryx\" >nul
if errorlevel 1 exit /b %errorlevel%
set "ARCHIVE=%ROOT%\dist\%OUT_NAME%-win-%ARCH%.zip"
if /I "%ARCH%"=="arm64" if /I "%OUT_NAME%"=="MarkdownVision-Native-Editor-3.0.10-arm64" set "ARCHIVE=%ROOT%\dist\MarkdownVision-Native-Editor-3.0.10-win-arm64.zip"
if exist "%ARCHIVE%" del "%ARCHIVE%"
powershell.exe -NoProfile -NonInteractive -Command ^
  "Compress-Archive -Path '%OUT%\Markdown-Vision.exe' -DestinationPath '%ARCHIVE%' -CompressionLevel Optimal"
if errorlevel 1 exit /b %errorlevel%

echo %ARCHIVE%
