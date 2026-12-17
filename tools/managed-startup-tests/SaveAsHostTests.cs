using System;
using System.IO;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Threading.Tasks;
using MarkdownVision.Native;

internal static class SaveAsHostTests
{
    private static readonly BindingFlags InstancePrivate = BindingFlags.Instance | BindingFlags.NonPublic;
    private static readonly BindingFlags StaticPrivate = BindingFlags.Static | BindingFlags.NonPublic;

    [STAThread]
    private static int Main()
    {
        var root = Path.Combine(Path.GetTempPath(), $"mv-managed-save-{Guid.NewGuid():N}");
        Directory.CreateDirectory(root);
        Environment.SetEnvironmentVariable("APPDATA", Path.Combine(root, "appdata"));
        MainWindow? host = null;
        try
        {
            Directory.CreateDirectory(Environment.GetEnvironmentVariable("APPDATA")!);
            host = new MainWindow();
            Task.Run(() => RunTests(host, root)).GetAwaiter().GetResult();
            Console.WriteLine("Managed WPF Save/Save As host tests passed, including a 1,000,000,001-byte streamed commit.");
            return 0;
        }
        catch (Exception error)
        {
            Console.Error.WriteLine(error);
            return 1;
        }
        finally
        {
            if (host is not null)
            {
                try { Invoke(host, "CloseAllDocumentReadSessions"); } catch { }
            }
            try { Directory.Delete(root, recursive: true); } catch { }
        }
    }

    private static async Task RunTests(MainWindow host, string root)
    {
        await CheckGigabyteSaveAs(host, root);
        await CheckDestinationConflict(host, root);
        await CheckMissingManagedImageRollback(host, root);
        await CheckInlineSmallFileSave(host, root);
        await CheckNewDocumentSaveAs(host, root);
        Invoke(host, "CloseAllDocumentReadSessions");
    }

    private static async Task CheckGigabyteSaveAs(MainWindow host, string root)
    {
        const long outputLength = 1_000_000_001;
        const int chunkLength = 4 * 1024 * 1024;
        var sourcePath = Path.Combine(root, "gigabyte-source.md");
        var destinationPath = Path.Combine(root, "gigabyte-copy.md");
        await File.WriteAllTextAsync(sourcePath, "unchanged source");
        var context = CreateSaveContext(host, sourcePath, destinationPath);
        var pattern = new byte[chunkLength];
        for (var index = 0; index < pattern.Length; index++) pattern[index] = (byte)((index * 31 + 17) % 251);
        var fullChunkBase64 = Convert.ToBase64String(pattern);
        using var expectedHash = IncrementalHash.CreateHash(HashAlgorithmName.SHA256);
        long written = 0;
        long chunks = 0;
        while (written < outputLength)
        {
            var count = (int)Math.Min(chunkLength, outputLength - written);
            var encoded = count == chunkLength ? fullChunkBase64 : Convert.ToBase64String(pattern, 0, count);
            await WriteChunk(host, context.SaveId, chunks, encoded);
            expectedHash.AppendData(pattern, 0, count);
            written += count;
            chunks++;
        }

        var committed = await Commit(host, context.SaveId, chunks, written);
        Check(Property<string>(committed, "status") == "saved", "host reports the streamed Save As committed");
        Check(Property<string>(committed, "name") == Path.GetFileName(destinationPath), "Save As returns the new name");
        var session = Property<object>(committed, "fileSession");
        Check(Property<long>(session, "byteLength") == outputLength, "reopened range session reports the full 1 GB + 1 byte length");
        Check(await File.ReadAllTextAsync(sourcePath) == "unchanged source", "Save As leaves the original source unchanged");

        using var actualHash = IncrementalHash.CreateHash(HashAlgorithmName.SHA256);
        await using (var stream = new FileStream(destinationPath, FileMode.Open, FileAccess.Read, FileShare.Read,
                         bufferSize: chunkLength, FileOptions.Asynchronous | FileOptions.SequentialScan))
        {
            Check(stream.Length == outputLength, "atomically published destination has the exact length");
            var firstByte = new byte[1];
            Check(await stream.ReadAsync(firstByte) == 1 && firstByte[0] == pattern[0],
                "destination begins with the first streamed chunk");
            stream.Position = 0;
            var buffer = new byte[chunkLength];
            while (true)
            {
                var read = await stream.ReadAsync(buffer);
                if (read == 0) break;
                actualHash.AppendData(buffer, 0, read);
            }
        }
        Check(Convert.ToHexString(actualHash.GetHashAndReset()) ==
              Convert.ToHexString(expectedHash.GetHashAndReset()), "published bytes match all chunks by SHA-256");
        CloseAllReadSessions(host);
    }

    private static async Task CheckDestinationConflict(MainWindow host, string root)
    {
        var sourcePath = Path.Combine(root, "conflict-source.md");
        var destinationPath = Path.Combine(root, "conflict-target.md");
        await File.WriteAllTextAsync(sourcePath, "source");
        await File.WriteAllTextAsync(destinationPath, "external version");
        var context = CreateSaveContext(host, sourcePath, destinationPath);
        await WriteChunk(host, context.SaveId, 0, Convert.ToBase64String(Encoding.UTF8.GetBytes("draft")));
        await File.WriteAllTextAsync(destinationPath, "external changed during Save As");
        var failed = false;
        try { await Commit(host, context.SaveId, 1, 5); }
        catch (IOException) { failed = true; }
        Check(failed, "Save As rejects a destination changed during transfer");
        Check(await File.ReadAllTextAsync(destinationPath) == "external changed during Save As",
            "conflicting external destination remains untouched");
        Check(!File.Exists(context.TemporaryPath), "conflicted Save As removes its staged document");
    }

    private static async Task CheckMissingManagedImageRollback(MainWindow host, string root)
    {
        var sourcePath = Path.Combine(root, "media-source.md");
        var destinationPath = Path.Combine(root, "media-copy.md");
        await File.WriteAllTextAsync(sourcePath, "![image](assets/mv-00000000-0000-4000-8000-000000000001.png)");
        var context = CreateSaveContext(host, sourcePath, destinationPath);
        await WriteChunk(host, context.SaveId, 0, Convert.ToBase64String(Encoding.UTF8.GetBytes("draft")));
        using var metadata = JsonDocument.Parse(JsonSerializer.Serialize(new
        {
            saveId = context.SaveId,
            chunkCount = 1,
            writtenBytes = 5,
            imageReferences = new[] { "mv-00000000-0000-4000-8000-000000000001.png" },
            requiredImageReferences = new[] { "mv-00000000-0000-4000-8000-000000000001.png" }
        }));
        var failed = false;
        try { await InvokeTask(host, "CommitDocumentSaveAsync", metadata.RootElement); }
        catch (IOException) { failed = true; }
        Check(failed, "Save As rejects a missing image required by the current draft");
        Check(!File.Exists(destinationPath), "missing required media leaves no published Markdown destination");
        Check(!File.Exists(context.TemporaryPath), "missing required media removes the staged Markdown");
        CloseAllReadSessions(host);
    }

    private static async Task CheckInlineSmallFileSave(MainWindow host, string root)
    {
        var path = Path.Combine(root, "small-inline-save.md");
        await File.WriteAllBytesAsync(path,
            new byte[] { 0xef, 0xbb, 0xbf }.Concat(Encoding.UTF8.GetBytes("original\r\nline")).ToArray());
        var opened = InvokeResult(host, "OpenDocumentSession", path);
        var documentId = Property<string>(opened, "documentId");
        var document = GetFromDictionary(host, "_openDocuments", documentId);
        SetProperty(document, "EncodingVerified", true);
        SetProperty(document, "Editable", true);
        SetProperty(document, "Bom", true);
        SetProperty(document, "LineEnding", "\r\n");
        using (var closePayload = JsonDocument.Parse(JsonSerializer.Serialize(new
        {
            sessionId = Property<string>(document, "SessionId")
        })))
        {
            InvokeResult(host, "CloseDocumentReadSession", closePayload.RootElement);
        }

        using var beginPayload = JsonDocument.Parse(JsonSerializer.Serialize(new
        {
            documentId,
            saveAs = false,
            labels = new { save = "Save", markdown = "Markdown files", text = "Text files" }
        }));
        var begun = InvokeResult(host, "BeginInlineDocumentSave", beginPayload.RootElement);
        Check(Property<string>(begun, "status") == "ready", "small-file Save begins a streamed write");
        Check(Property<bool>(begun, "bom"), "small-file Save preserves its UTF-8 BOM");
        Check(Property<string>(begun, "lineEnding") == "\r\n", "small-file Save preserves its line ending");

        var markdown = "replacement Ω\nsecond line";
        var expected = new byte[] { 0xef, 0xbb, 0xbf }
            .Concat(Encoding.UTF8.GetBytes(markdown.Replace("\n", "\r\n", StringComparison.Ordinal)))
            .ToArray();
        var saveId = Property<string>(begun, "saveId");
        await WriteChunk(host, saveId, 0, Convert.ToBase64String(expected));
        var committed = await Commit(host, saveId, 1, expected.Length);
        Check(Property<string>(committed, "status") == "saved", "small-file Save commits successfully");
        Check((await File.ReadAllBytesAsync(path)).SequenceEqual(expected),
            "small-file Save writes the exact UTF-8 bytes, including BOM and CRLF");
        CloseAllReadSessions(host);
    }

    private static async Task CheckNewDocumentSaveAs(MainWindow host, string root)
    {
        var destinationPath = Path.Combine(root, "first-save.md");
        var documentId = Guid.NewGuid().ToString("N");
        var saveId = Guid.NewGuid().ToString("N");
        var temporaryPath = Path.Combine(root, $".first-save.md.{saveId}.mvtmp");
        var stream = new FileStream(temporaryPath, FileMode.CreateNew, FileAccess.Write, FileShare.None,
            bufferSize: 64 * 1024, FileOptions.Asynchronous | FileOptions.SequentialScan);
        var saveType = typeof(MainWindow).GetNestedType("StreamSaveSession", BindingFlags.NonPublic)!;
        var save = Activator.CreateInstance(saveType, InstancePrivate | BindingFlags.Public, null,
            [saveId, documentId, destinationPath, Activator.CreateInstance(typeof(MainWindow).GetNestedType("FileSnapshot", BindingFlags.NonPublic)!),
                false, "\n", temporaryPath, stream, destinationPath, null, true, true], null)!;
        AddToDictionary(host, "_streamSaves", saveId, save);

        var expected = Encoding.UTF8.GetBytes("# First save\n\nUTF-8: Δ\n");
        await WriteChunk(host, saveId, 0, Convert.ToBase64String(expected));
        var committed = await Commit(host, saveId, 1, expected.Length);
        Check(Property<string>(committed, "status") == "saved", "new document Save As commits successfully");
        Check(Property<string>(committed, "documentId") == documentId,
            "new document Save As returns a stable document identity");
        Check((await File.ReadAllBytesAsync(destinationPath)).SequenceEqual(expected),
            "new document Save As publishes the exact streamed UTF-8 bytes");
        Check(GetFromDictionary(host, "_openDocuments", documentId) is not null,
            "newly saved document remains registered for subsequent saves");
        CloseAllReadSessions(host);
    }

    private static SaveContext CreateSaveContext(MainWindow host, string sourcePath, string destinationPath)
    {
        var sourceSnapshot = InvokeStatic("ReadFileSnapshot", sourcePath);
        var documentId = Guid.NewGuid().ToString("N");
        var saveId = Guid.NewGuid().ToString("N");
        var sessionId = Guid.NewGuid().ToString("N");
        var documentType = typeof(MainWindow).GetNestedType("OpenDocumentFile", BindingFlags.NonPublic)!;
        var document = Activator.CreateInstance(documentType, InstancePrivate | BindingFlags.Public, null,
            [sourcePath, sourceSnapshot, sessionId], null)!;
        SetProperty(document, "EncodingVerified", true);
        SetProperty(document, "Editable", true);
        SetProperty(document, "Bom", false);
        SetProperty(document, "LineEnding", "\n");
        AddToDictionary(host, "_openDocuments", documentId, document);

        var snapshotReader = typeof(MainWindow).GetMethod("ReadDestinationSnapshot", StaticPrivate)!;
        var destinationSnapshot = snapshotReader.Invoke(null, [destinationPath]);
        var temporaryPath = Path.Combine(Path.GetDirectoryName(destinationPath)!,
            $".{Path.GetFileName(destinationPath)}.{saveId}.mvtmp");
        var stream = new FileStream(temporaryPath, FileMode.CreateNew, FileAccess.Write, FileShare.None,
            bufferSize: 64 * 1024, FileOptions.Asynchronous | FileOptions.SequentialScan);
        var saveType = typeof(MainWindow).GetNestedType("StreamSaveSession", BindingFlags.NonPublic)!;
        var save = Activator.CreateInstance(saveType, InstancePrivate | BindingFlags.Public, null,
            [saveId, documentId, sourcePath, sourceSnapshot, false, "\n", temporaryPath, stream,
                destinationPath, destinationSnapshot, true, false], null)!;
        AddToDictionary(host, "_streamSaves", saveId, save);
        return new(saveId, temporaryPath);
    }

    private static async Task WriteChunk(MainWindow host, string saveId, long sequence, string bytesBase64)
    {
        using var payload = JsonDocument.Parse(JsonSerializer.Serialize(new { saveId, sequence, bytesBase64 }));
        await InvokeTask(host, "WriteDocumentSaveChunkAsync", payload.RootElement);
    }

    private static async Task<object> Commit(MainWindow host, string saveId, long chunkCount, long writtenBytes)
    {
        using var payload = JsonDocument.Parse(JsonSerializer.Serialize(new
        {
            saveId,
            chunkCount,
            writtenBytes,
            imageReferences = Array.Empty<string>(),
            requiredImageReferences = Array.Empty<string>()
        }));
        return await InvokeTask(host, "CommitDocumentSaveAsync", payload.RootElement);
    }

    private static async Task<object> InvokeTask(MainWindow host, string name, object argument)
    {
        var method = typeof(MainWindow).GetMethod(name, InstancePrivate)
            ?? throw new MissingMethodException(typeof(MainWindow).FullName, name);
        var task = (Task)(method.Invoke(host, [argument]) ?? throw new InvalidOperationException($"{name} returned null"));
        await task;
        return task.GetType().GetProperty("Result")?.GetValue(task) ?? true;
    }

    private static object InvokeStatic(string name, object argument)
    {
        var method = typeof(MainWindow).GetMethod(name, StaticPrivate)
            ?? throw new MissingMethodException(typeof(MainWindow).FullName, name);
        return method.Invoke(null, [argument]) ?? throw new InvalidOperationException($"{name} returned null");
    }

    private static void Invoke(MainWindow host, string name)
    {
        var method = typeof(MainWindow).GetMethod(name, InstancePrivate)
            ?? throw new MissingMethodException(typeof(MainWindow).FullName, name);
        method.Invoke(host, null);
    }

    private static void AddToDictionary(MainWindow host, string fieldName, string key, object value)
    {
        var dictionary = typeof(MainWindow).GetField(fieldName, InstancePrivate)?.GetValue(host)
            ?? throw new MissingFieldException(typeof(MainWindow).FullName, fieldName);
        var add = dictionary.GetType().GetMethod("TryAdd")!;
        Check((bool)add.Invoke(dictionary, new object?[] { key, value })!, $"{fieldName} accepts the test session");
    }

    private static object GetFromDictionary(MainWindow host, string fieldName, string key)
    {
        var dictionary = typeof(MainWindow).GetField(fieldName, InstancePrivate)?.GetValue(host)
            ?? throw new MissingFieldException(typeof(MainWindow).FullName, fieldName);
        var tryGetValue = dictionary.GetType().GetMethod("TryGetValue")!;
        var arguments = new object?[] { key, null };
        Check((bool)tryGetValue.Invoke(dictionary, arguments)!, $"{fieldName} contains {key}");
        return arguments[1] ?? throw new InvalidOperationException($"{fieldName} returned a null entry");
    }

    private static object InvokeResult(MainWindow host, string name, object argument)
    {
        var method = typeof(MainWindow).GetMethod(name, InstancePrivate)
            ?? throw new MissingMethodException(typeof(MainWindow).FullName, name);
        return method.Invoke(host, [argument]) ?? throw new InvalidOperationException($"{name} returned null");
    }

    private static void SetProperty(object target, string propertyName, object value) =>
        target.GetType().GetProperty(propertyName, BindingFlags.Instance | BindingFlags.Public)!.SetValue(target, value);

    private static T Property<T>(object target, string propertyName) =>
        (T)(target.GetType().GetProperty(propertyName, BindingFlags.Instance | BindingFlags.Public)?.GetValue(target)
            ?? throw new InvalidOperationException($"Missing property {propertyName}"));

    private static void CloseAllReadSessions(MainWindow host) => Invoke(host, "CloseAllDocumentReadSessions");

    private static void Check(bool condition, string description)
    {
        if (!condition) throw new InvalidOperationException(description);
    }

    private sealed record SaveContext(string SaveId, string TemporaryPath);
}
