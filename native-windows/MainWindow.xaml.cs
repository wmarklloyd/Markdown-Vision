using System.Collections.Concurrent;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Text.Json;
using System.Windows;
using System.Windows.Media;
using Microsoft.Win32;
using Microsoft.Web.WebView2.Core;

namespace MarkdownVision.Native;

public partial class MainWindow : Window
{
    private static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web);
    private const long MaxSafeDocumentOffset = 9_007_199_254_740_991;
    private static readonly string PreferencesPath = Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData),
        "Markdown Vision",
        "preferences.json");

    private readonly string? _startupDocumentPath;
    private readonly ConcurrentDictionary<string, DocumentReadSession> _documentReadSessions = new(StringComparer.Ordinal);
    private readonly ConcurrentDictionary<string, OpenDocumentFile> _openDocuments = new(StringComparer.Ordinal);
    private readonly ConcurrentDictionary<string, StreamSaveSession> _streamSaves = new(StringComparer.Ordinal);
    private bool _initialDocumentTaken;
    private bool _rendererRecoveryPromptShown;

    public MainWindow()
    {
        InitializeComponent();
        _startupDocumentPath = FindDocumentPath(Environment.GetCommandLineArgs().Skip(1));
        Loaded += OnLoaded;
        Closed += (_, _) => CloseAllDocumentReadSessions();
    }

    private async void OnLoaded(object sender, RoutedEventArgs e)
    {
        try
        {
            var userDataFolder = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "Markdown Vision Native",
                "WebView2");
            var environment = await CoreWebView2Environment.CreateAsync(userDataFolder: userDataFolder);
            Browser.DefaultBackgroundColor = System.Drawing.Color.FromArgb(0xFF, 0x1C, 0x1C, 0x1B);
            await Browser.EnsureCoreWebView2Async(environment);
            var language = Environment.GetEnvironmentVariable("MARKDOWN_VISION_LANGUAGE");
            await Browser.CoreWebView2.AddScriptToExecuteOnDocumentCreatedAsync(
                BridgeScript + "\nwindow.__markdownVisionLanguageOverride = " + JsonSerializer.Serialize(language) + ";");

            Browser.CoreWebView2.Settings.AreDevToolsEnabled = false;
            Browser.CoreWebView2.Settings.AreDefaultContextMenusEnabled = true;
            Browser.CoreWebView2.WebMessageReceived += OnWebMessageReceived;
            Browser.CoreWebView2.ProcessFailed += OnWebViewProcessFailed;
            Browser.CoreWebView2.DocumentTitleChanged += (_, _) =>
                Dispatcher.Invoke(() => Title = Browser.CoreWebView2.DocumentTitle);
            Browser.CoreWebView2.ContainsFullScreenElementChanged += (_, _) =>
                Browser.CoreWebView2.PostWebMessageAsJson(JsonSerializer.Serialize(new
                {
                    type = "window.fullscreen",
                    fullscreen = Browser.CoreWebView2.ContainsFullScreenElement
                }, JsonOptions));
            Browser.CoreWebView2.NewWindowRequested += OnNewWindowRequested;

            var indexPath = Path.Combine(AppContext.BaseDirectory, "web", "index.html");
            Browser.Source = new Uri(indexPath);
        }
        catch (Exception exception)
        {
            var startupCulture = StartupCulture.FromLanguage(
                Environment.GetEnvironmentVariable("MARKDOWN_VISION_LANGUAGE"), CultureInfo.CurrentUICulture);
            var (message, rtl) = StartupTranslations.Format(startupCulture, exception.Message);
            MessageBox.Show(
                message,
                "Markdown Vision",
                MessageBoxButton.OK,
                MessageBoxImage.Error,
                MessageBoxResult.OK,
                rtl ? MessageBoxOptions.RtlReading | MessageBoxOptions.RightAlign : MessageBoxOptions.None);
            Close();
        }
    }

    private void OnWebViewProcessFailed(object? sender, CoreWebView2ProcessFailedEventArgs e)
    {
        if (e.ProcessFailedKind != CoreWebView2ProcessFailedKind.RenderProcessExited ||
            e.Reason != CoreWebView2ProcessFailedReason.OutOfMemory || _rendererRecoveryPromptShown)
            return;

        _rendererRecoveryPromptShown = true;
        CloseAllDocumentReadSessions();
        Dispatcher.BeginInvoke(() =>
        {
            if (!IsVisible) return;
            var response = MessageBox.Show(
                this,
                "Markdown Vision ran out of memory while displaying this document. Your file remains on disk. Any edits not saved before the crash may be lost. Reopen Markdown Vision without this document, then try again after closing other apps or opening a smaller file?",
                "Markdown Vision",
                MessageBoxButton.YesNo,
                MessageBoxImage.Warning,
                MessageBoxResult.Yes);
            if (response != MessageBoxResult.Yes)
            {
                Close();
                return;
            }

            // Do not reopen a startup file that just exhausted renderer memory.
            _initialDocumentTaken = true;
            try { Browser.CoreWebView2.Reload(); }
            catch { Close(); }
        });
    }

    private async void OnWebMessageReceived(object? sender, CoreWebView2WebMessageReceivedEventArgs e)
    {
        BridgeRequest? request;
        try
        {
            request = JsonSerializer.Deserialize<BridgeRequest>(e.WebMessageAsJson, JsonOptions);
        }
        catch (JsonException)
        {
            return;
        }

        if (request is null || string.IsNullOrWhiteSpace(request.Id))
            return;

        try
        {
            object? result = request.Method switch
            {
                "document.initial" => TakeInitialDocument(),
                "document.open" => OpenDocument(request.Payload),
                "document.readRange" => await ReadDocumentRangeAsync(request.Payload),
                "document.closeReadSession" => CloseDocumentReadSession(request.Payload),
                "document.setEncoding" => SetDocumentEncoding(request.Payload),
                "document.beginSave" => BeginDocumentSave(request.Payload),
                "document.writeSaveChunk" => await WriteDocumentSaveChunkAsync(request.Payload),
                "document.commitSave" => await CommitDocumentSaveAsync(request.Payload),
                "document.cancelSave" => CancelDocumentSave(request.Payload),
                "preferences.get" => ReadPreferences(),
                "preferences.set" => WritePreferences(request.Payload),
                "fonts.list" => ListSystemFonts(),
                _ => throw new InvalidOperationException($"Unknown native method: {request.Method}")
            };
            PostResponse(request.Id, result, null);
        }
        catch (Exception exception)
        {
            PostResponse(request.Id, null, exception.Message);
        }

        await Task.CompletedTask;
    }

    private object? TakeInitialDocument()
    {
        _rendererRecoveryPromptShown = false;
        if (_initialDocumentTaken || _startupDocumentPath is null) return null;
        _initialDocumentTaken = true;
        return OpenDocumentSession(_startupDocumentPath);
    }

    private static string FileDialogLabel(JsonElement labels, string key, string fallback)
    {
        if (labels.ValueKind != JsonValueKind.Object ||
            !labels.TryGetProperty(key, out var value) ||
            value.ValueKind != JsonValueKind.String)
            return fallback;
        var text = value.GetString();
        return string.IsNullOrWhiteSpace(text) || text.Length > 256 ||
            text.Contains('|') || text.Any(char.IsControl) ? fallback : text;
    }

    private object? OpenDocument(JsonElement labels)
    {
        var locationPath = Path.Combine(Path.GetDirectoryName(PreferencesPath)!, "last-open-directory");
        string? directory = null;
        try
        {
            var saved = File.ReadAllText(locationPath);
            if (Directory.Exists(saved)) directory = saved;
        }
        catch (IOException) { }
        catch (UnauthorizedAccessException) { }
        var markdown = FileDialogLabel(labels, "markdown", "Markdown files");
        var text = FileDialogLabel(labels, "text", "Text files");
        var dialog = new OpenFileDialog
        {
            Title = FileDialogLabel(labels, "open", "Open Markdown file"),
            Filter = $"{markdown} (*.md;*.markdown;*.mdown;*.mkd)|*.md;*.markdown;*.mdown;*.mkd|JSON (*.json)|*.json|{text} (*.txt)|*.txt",
            CheckFileExists = true,
            InitialDirectory = directory,
            Multiselect = false
        };
        if (dialog.ShowDialog(this) != true) return null;
        try
        {
            Directory.CreateDirectory(Path.GetDirectoryName(locationPath)!);
            File.WriteAllText(locationPath, Path.GetDirectoryName(dialog.FileName)!);
        }
        catch (IOException) { }
        catch (UnauthorizedAccessException) { }
        return OpenDocumentSession(dialog.FileName);
    }

    private object OpenDocumentSession(string filePath)
    {
        var resolvedPath = Path.GetFullPath(filePath);
        var documentId = Guid.NewGuid().ToString("N");
        var sessionId = Guid.NewGuid().ToString("N");
        var session = OpenReadSession(resolvedPath, sessionId);
        try
        {
            var snapshot = ReadFileSnapshot(resolvedPath);
            var document = new OpenDocumentFile(resolvedPath, snapshot, sessionId);
            if (!_openDocuments.TryAdd(documentId, document)) throw new IOException("Markdown Vision could not read this file.");
            return new
            {
                name = Path.GetFileName(resolvedPath),
                documentId,
                fileSession = new
                {
                    id = sessionId,
                    byteLength = session.ByteLength,
                    chunkBytes = DocumentReadSession.ReadBytes,
                    contentHashAlgorithm = "sha256-chain-v1"
                }
            };
        }
        catch
        {
            if (_documentReadSessions.TryRemove(sessionId, out var removed)) removed.Dispose();
            else session.Dispose();
            throw;
        }
    }

    private DocumentReadSession OpenReadSession(string path, string id)
    {
        var stream = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.Read,
            bufferSize: 1, FileOptions.Asynchronous | FileOptions.RandomAccess);
        try
        {
            var byteLength = stream.Length;
            if (byteLength > MaxSafeDocumentOffset)
                throw new IOException("Markdown Vision could not read this file.");
            var session = new DocumentReadSession(stream, byteLength, id);
            if (!_documentReadSessions.TryAdd(session.Id, session))
            {
                session.Dispose();
                throw new IOException("Markdown Vision could not read this file.");
            }
            return session;
        }
        catch
        {
            stream.Dispose();
            throw;
        }
    }

    private async Task<string> ReadDocumentRangeAsync(JsonElement payload)
    {
        if (payload.ValueKind != JsonValueKind.Object ||
            !payload.TryGetProperty("sessionId", out var idValue) || idValue.ValueKind != JsonValueKind.String ||
            !payload.TryGetProperty("offset", out var offsetValue) || !offsetValue.TryGetInt64(out var offset))
            throw new IOException("Markdown Vision could not read this file.");
        var id = idValue.GetString();
        if (string.IsNullOrWhiteSpace(id) || !_documentReadSessions.TryGetValue(id, out var session))
            throw new IOException("Markdown Vision could not read this file.");
        return await session.ReadRangeAsBase64Async(offset);
    }

    private bool CloseDocumentReadSession(JsonElement payload)
    {
        if (payload.ValueKind != JsonValueKind.Object ||
            !payload.TryGetProperty("sessionId", out var idValue) || idValue.ValueKind != JsonValueKind.String)
            return false;
        var id = idValue.GetString();
        if (string.IsNullOrWhiteSpace(id) || !_documentReadSessions.TryRemove(id, out var session)) return true;
        session.Dispose();
        return true;
    }

    private bool SetDocumentEncoding(JsonElement payload)
    {
        if (payload.ValueKind != JsonValueKind.Object ||
            !payload.TryGetProperty("documentId", out var idValue) || idValue.ValueKind != JsonValueKind.String ||
            !payload.TryGetProperty("encoding", out var encoding) || encoding.ValueKind != JsonValueKind.Object ||
            !encoding.TryGetProperty("contentHash", out var hashValue) || hashValue.ValueKind != JsonValueKind.String)
            return false;
        var id = idValue.GetString();
        if (string.IsNullOrWhiteSpace(id) || !_openDocuments.TryGetValue(id, out var document) ||
            !_documentReadSessions.TryGetValue(document.SessionId, out var session) ||
            !session.VerifyContentHash(hashValue.GetString() ?? string.Empty)) return false;
        if (!encoding.TryGetProperty("bom", out var bomValue) || bomValue.ValueKind is not (JsonValueKind.True or JsonValueKind.False) ||
            !encoding.TryGetProperty("lineEnding", out var endingValue) || endingValue.ValueKind != JsonValueKind.String)
            return false;
        var bom = bomValue.GetBoolean();
        var ending = endingValue.GetString();
        if (ending is not ("\n" or "\r\n" or "\r")) return false;
        document.Bom = bom;
        document.LineEnding = ending;
        document.EncodingVerified = true;
        document.Editable = encoding.TryGetProperty("validUtf8", out var validValue) && validValue.GetBoolean() &&
            encoding.TryGetProperty("mixedLineEndings", out var mixedValue) && !mixedValue.GetBoolean();
        return true;
    }

    private object BeginDocumentSave(JsonElement payload)
    {
        if (!payload.TryGetProperty("documentId", out var idValue) || idValue.ValueKind != JsonValueKind.String ||
            !payload.TryGetProperty("bom", out var bomValue) || bomValue.ValueKind is not (JsonValueKind.True or JsonValueKind.False) ||
            !payload.TryGetProperty("lineEnding", out var endingValue) || endingValue.ValueKind != JsonValueKind.String)
            throw new IOException("The save request could not be completed.");
        var documentId = idValue.GetString();
        var bom = bomValue.GetBoolean();
        var ending = endingValue.GetString();
        if (string.IsNullOrWhiteSpace(documentId) || ending is not ("\n" or "\r\n" or "\r") ||
            !_openDocuments.TryGetValue(documentId, out var document) || !document.EncodingVerified || !document.Editable ||
            document.Bom != bom || document.LineEnding != ending)
            throw new IOException("The save request could not be completed.");
        VerifyDocumentSnapshot(document);
        var directory = Path.GetDirectoryName(document.Path) ?? throw new IOException("The save request could not be completed.");
        var saveId = Guid.NewGuid().ToString("N");
        var temporaryPath = Path.Combine(directory, $".{Path.GetFileName(document.Path)}.{saveId}.mvtmp");
        var stream = new FileStream(temporaryPath, FileMode.CreateNew, FileAccess.Write, FileShare.None,
            bufferSize: 64 * 1024, FileOptions.Asynchronous | FileOptions.SequentialScan);
        var save = new StreamSaveSession(saveId, documentId, document.Path, document.Snapshot, bom, ending, temporaryPath, stream);
        if (!_streamSaves.TryAdd(saveId, save))
        {
            save.Dispose();
            throw new IOException("The save request could not be completed.");
        }
        return new { status = "ready", saveId };
    }

    private async Task<object> WriteDocumentSaveChunkAsync(JsonElement payload)
    {
        if (!TryGetSave(payload, out var save) ||
            !payload.TryGetProperty("sequence", out var sequenceValue) || !sequenceValue.TryGetInt64(out var sequence) ||
            !payload.TryGetProperty("bytesBase64", out var encodedValue) || encodedValue.ValueKind != JsonValueKind.String)
            throw new IOException("The save request could not be completed.");
        var encoded = encodedValue.GetString();
        if (sequence != save.NextSequence || string.IsNullOrEmpty(encoded) || encoded.Length > 6 * 1024 * 1024)
            throw new IOException("The save request could not be completed.");
        byte[] bytes;
        try { bytes = Convert.FromBase64String(encoded); }
        catch (FormatException) { throw new IOException("The save request could not be completed."); }
        if (bytes.Length is < 1 or > 4 * 1024 * 1024)
            throw new IOException("The save request could not be completed.");
        if (save.WrittenBytes > MaxSafeDocumentOffset - bytes.Length)
            throw new IOException("Markdown Vision could not read this file.");
        await save.Stream.WriteAsync(bytes);
        save.WrittenBytes += bytes.Length;
        save.NextSequence++;
        return new { status = "written", sequence };
    }

    private async Task<object> CommitDocumentSaveAsync(JsonElement payload)
    {
        if (!TryGetSave(payload, out var save))
            throw new IOException("The save request could not be completed.");
        if (!payload.TryGetProperty("chunkCount", out var countValue) || !countValue.TryGetInt64(out var chunkCount) ||
            !payload.TryGetProperty("writtenBytes", out var bytesValue) || !bytesValue.TryGetInt64(out var writtenBytes) ||
            chunkCount != save.NextSequence || writtenBytes != save.WrittenBytes)
        {
            _streamSaves.TryRemove(save.Id, out _);
            save.Dispose();
            throw new IOException("The save request could not be completed.");
        }
        if (!_openDocuments.TryGetValue(save.DocumentId, out var document) || document.Path != save.Path ||
            document.Snapshot != save.Snapshot || document.Bom != save.Bom || document.LineEnding != save.LineEnding)
        {
            _streamSaves.TryRemove(save.Id, out _);
            save.Dispose();
            throw new IOException("The save request could not be completed.");
        }

        try
        {
            await save.Stream.FlushAsync();
            save.Stream.Flush(true);
            save.Stream.Dispose();
            VerifyDocumentSnapshot(document);
        }
        catch
        {
            _streamSaves.TryRemove(save.Id, out _);
            save.Dispose();
            throw;
        }
        var backupPath = save.TemporaryPath + ".backup";
        if (_documentReadSessions.TryRemove(document.SessionId, out var oldSession)) oldSession.Dispose();
        var replaced = false;
        try
        {
            File.Replace(save.TemporaryPath, save.Path, backupPath);
            replaced = true;
            try { File.Delete(backupPath); } catch (Exception exception) when (exception is IOException or UnauthorizedAccessException) { }
            document.Snapshot = ReadFileSnapshot(save.Path);
            var sessionId = Guid.NewGuid().ToString("N");
            var reopened = OpenReadSession(save.Path, sessionId);
            document.SessionId = sessionId;
            _streamSaves.TryRemove(save.Id, out _);
            save.MarkCommitted();
            return new
            {
                status = "saved",
                documentId = save.DocumentId,
                fileSession = new { id = sessionId, byteLength = reopened.ByteLength,
                    chunkBytes = DocumentReadSession.ReadBytes, contentHashAlgorithm = "sha256-chain-v1" }
            };
        }
        catch
        {
            if (replaced)
            {
                try { document.Snapshot = ReadFileSnapshot(save.Path); } catch { }
                var recoveryId = Guid.NewGuid().ToString("N");
                try
                {
                    var recovery = OpenReadSession(save.Path, recoveryId);
                    document.SessionId = recoveryId;
                    save.MarkCommitted();
                    return new
                    {
                        status = "saved",
                        documentId = save.DocumentId,
                        fileSession = new { id = recoveryId, byteLength = recovery.ByteLength,
                            chunkBytes = DocumentReadSession.ReadBytes, contentHashAlgorithm = "sha256-chain-v1" }
                    };
                }
                catch
                {
                    save.MarkCommitted();
                    return new { status = "saved", documentId = save.DocumentId };
                }
            }
            if (!File.Exists(save.Path) && File.Exists(backupPath)) File.Move(backupPath, save.Path);
            if (File.Exists(save.Path))
            {
                var restoredId = Guid.NewGuid().ToString("N");
                try { document.SessionId = restoredId; OpenReadSession(save.Path, restoredId); }
                catch { }
            }
            throw;
        }
        finally
        {
            _streamSaves.TryRemove(save.Id, out _);
            save.Dispose();
        }
    }

    private bool CancelDocumentSave(JsonElement payload)
    {
        if (!TryGetSave(payload, out var save)) return true;
        if (_streamSaves.TryRemove(save.Id, out var removed)) removed.Dispose();
        return true;
    }

    private bool TryGetSave(JsonElement payload, out StreamSaveSession save)
    {
        save = null!;
        if (payload.ValueKind != JsonValueKind.Object ||
            !payload.TryGetProperty("saveId", out var idValue) || idValue.ValueKind != JsonValueKind.String) return false;
        var id = idValue.GetString();
        return !string.IsNullOrWhiteSpace(id) && _streamSaves.TryGetValue(id, out save!);
    }

    private static FileSnapshot ReadFileSnapshot(string path)
    {
        var info = new FileInfo(path);
        info.Refresh();
        if (!info.Exists) throw new IOException("Markdown Vision could not read this file.");
        return new FileSnapshot(info.Length, info.LastWriteTimeUtc.Ticks);
    }

    private static void VerifyDocumentSnapshot(OpenDocumentFile document)
    {
        if (ReadFileSnapshot(document.Path) != document.Snapshot)
            throw new IOException("The save request could not be completed.");
    }

    private readonly record struct FileSnapshot(long Length, long LastWriteUtcTicks);

    private sealed class OpenDocumentFile(string path, FileSnapshot snapshot, string sessionId)
    {
        public string Path { get; } = path;
        public FileSnapshot Snapshot { get; set; } = snapshot;
        public string SessionId { get; set; } = sessionId;
        public bool EncodingVerified { get; set; }
        public bool Editable { get; set; }
        public bool Bom { get; set; }
        public string LineEnding { get; set; } = "\n";
    }

    private sealed class StreamSaveSession(
        string id, string documentId, string path, FileSnapshot snapshot, bool bom, string lineEnding,
        string temporaryPath, FileStream stream) : IDisposable
    {
        private bool _committed;
        public string Id { get; } = id;
        public string DocumentId { get; } = documentId;
        public string Path { get; } = path;
        public FileSnapshot Snapshot { get; } = snapshot;
        public bool Bom { get; } = bom;
        public string LineEnding { get; } = lineEnding;
        public string TemporaryPath { get; } = temporaryPath;
        public FileStream Stream { get; } = stream;
        public long NextSequence { get; set; }
        public long WrittenBytes { get; set; }
        public void MarkCommitted() => _committed = true;
        public void Dispose()
        {
            Stream.Dispose();
            if (!_committed) try { File.Delete(TemporaryPath); } catch (Exception exception) when (exception is IOException or UnauthorizedAccessException) { }
        }
    }

    private void CloseAllDocumentReadSessions()
    {
        foreach (var pair in _documentReadSessions.ToArray())
        {
            if (_documentReadSessions.TryRemove(pair.Key, out var session)) session.Dispose();
        }
        foreach (var pair in _streamSaves.ToArray())
        {
            if (_streamSaves.TryRemove(pair.Key, out var save)) save.Dispose();
        }
        _openDocuments.Clear();
    }

    private static string? FindDocumentPath(IEnumerable<string> arguments)
    {
        var supportedExtensions = new HashSet<string>(
            [".md", ".markdown", ".mdown", ".mkd", ".txt", ".json"],
            StringComparer.OrdinalIgnoreCase);

        return arguments
            .Select(argument => argument.Trim('"'))
            .FirstOrDefault(argument =>
                !argument.StartsWith('-') &&
                supportedExtensions.Contains(Path.GetExtension(argument)) &&
                File.Exists(argument));
    }

    private static Dictionary<string, string>? ReadPreferences()
    {
        try
        {
            return JsonSerializer.Deserialize<Dictionary<string, string>>(
                File.ReadAllText(PreferencesPath),
                JsonOptions);
        }
        catch (IOException)
        {
            return null;
        }
        catch (JsonException)
        {
            return null;
        }
    }

    private static Dictionary<string, string> WritePreferences(JsonElement payload)
    {
        var defaults = new Dictionary<string, string>
        {
            ["theme"] = "light",
            ["font"] = "Arboryx",
            ["monoFont"] = "Arboryx Mono",
            ["size"] = "auto",
            ["line"] = "1.75",
            ["width"] = "auto"
        };
        if (payload.ValueKind == JsonValueKind.Object)
        {
            foreach (var property in payload.EnumerateObject())
                defaults[property.Name] = property.Value.ToString();
        }

        Directory.CreateDirectory(Path.GetDirectoryName(PreferencesPath)!);
        File.WriteAllText(
            PreferencesPath,
            JsonSerializer.Serialize(defaults, new JsonSerializerOptions(JsonOptions) { WriteIndented = true }));
        return defaults;
    }

    private static string[] ListSystemFonts() =>
        Fonts.SystemFontFamilies
            .Select(family => family.Source)
            .Distinct(StringComparer.CurrentCultureIgnoreCase)
            .OrderBy(name => name, StringComparer.CurrentCultureIgnoreCase)
            .ToArray();

    private void PostResponse(string id, object? result, string? error)
    {
        var json = JsonSerializer.Serialize(new
        {
            type = "response",
            id,
            result,
            error
        }, JsonOptions);
        Browser.CoreWebView2.PostWebMessageAsJson(json);
    }

    private static void OnNewWindowRequested(object? sender, CoreWebView2NewWindowRequestedEventArgs e)
    {
        e.Handled = true;
        if (Uri.TryCreate(e.Uri, UriKind.Absolute, out var uri) &&
            (uri.Scheme == Uri.UriSchemeHttp || uri.Scheme == Uri.UriSchemeHttps))
        {
            Process.Start(new ProcessStartInfo(uri.AbsoluteUri) { UseShellExecute = true });
        }
    }

    private sealed record BridgeRequest(string Id, string Method, JsonElement Payload);

    private const string BridgeScript = """
        (() => {
          let nextRequestId = 1;
          const pending = new Map();
          const documentListeners = [];
          const fullscreenListeners = [];

          chrome.webview.addEventListener('message', (event) => {
            const message = event.data;
            if (message?.type === 'response') {
              const request = pending.get(message.id);
              if (!request) return;
              pending.delete(message.id);
              if (message.error) request.reject(new Error(message.error));
              else request.resolve(message.result);
            } else if (message?.type === 'document.opened') {
              documentListeners.forEach((listener) => listener(message.document));
            } else if (message?.type === 'window.fullscreen') {
              fullscreenListeners.forEach((listener) => listener(Boolean(message.fullscreen)));
            }
          });

          const request = (method, payload = null) => new Promise((resolve, reject) => {
            const id = String(nextRequestId++);
            pending.set(id, { resolve, reject });
            chrome.webview.postMessage({ id, method, payload });
          });

          window.desktop = {
            getInitialDocument: () => request('document.initial'),
            getPreferences: () => request('preferences.get'),
            savePreferences: (preferences) => request('preferences.set', preferences),
            openMarkdownFile: (labels) => request('document.open', labels),
            readDocumentRange: async (sessionId, offset) => {
              const encoded = await request('document.readRange', { sessionId, offset });
              const binary = atob(encoded);
              return Uint8Array.from(binary, (character) => character.charCodeAt(0));
            },
            closeDocumentReadSession: (sessionId) => request('document.closeReadSession', { sessionId }),
            setDocumentEncoding: (documentId, encoding) => request('document.setEncoding', { documentId, encoding }),
            beginSave: ({ documentId, bom, lineEnding }) => request('document.beginSave', { documentId, bom, lineEnding }),
            writeSaveChunk: (saveId, sequence, bytes) => {
              let binary = '';
              for (let offset = 0; offset < bytes.length; offset += 32768) {
                binary += String.fromCharCode(...bytes.subarray(offset, Math.min(bytes.length, offset + 32768)));
              }
              return request('document.writeSaveChunk', { saveId, sequence, bytesBase64: btoa(binary) });
            },
            commitSave: (saveId, { chunkCount, writtenBytes }) => request('document.commitSave', { saveId, chunkCount, writtenBytes }),
            cancelSave: (saveId) => request('document.cancelSave', { saveId }),
            listSystemFonts: () => request('fonts.list'),
            onOpenDocument: (callback) => documentListeners.push(callback),
            onFullscreenChange: (callback) => fullscreenListeners.push(callback)
          };
        })();
        """;
}
