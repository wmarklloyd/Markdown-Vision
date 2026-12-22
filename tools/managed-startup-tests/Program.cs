using System;
using System.Globalization;
using System.IO;
using System.Security.Cryptography;
using System.Threading.Tasks;
using MarkdownVision.Native;

static (string Message, bool RightToLeft) Message(string locale) =>
    StartupTranslations.Format(CultureInfo.GetCultureInfo(locale), "DETAIL");

static void Check(bool condition, string description)
{
    if (!condition) throw new Exception(description);
}

static byte[] AdvanceContentHash(byte[] current, byte[] bytes)
{
    var input = new byte[current.Length + bytes.Length];
    Buffer.BlockCopy(current, 0, input, 0, current.Length);
    Buffer.BlockCopy(bytes, 0, input, current.Length, bytes.Length);
    return SHA256.HashData(input);
}

static async Task CheckDocumentReadSession()
{
    var folder = Path.Combine(Path.GetTempPath(), $"markdown-vision-range-session-{Guid.NewGuid():N}");
    Directory.CreateDirectory(folder);
    try
    {
        var content = new byte[DocumentReadSession.ReadBytes * 36 + 123];
        Check(content.LongLength > 8 * 1024 * 1024, "session fixture exceeds the renderer page cache");
        RandomNumberGenerator.Fill(content);
        var path = Path.Combine(folder, "document.md");
        await File.WriteAllBytesAsync(path, content);
        using (var stream = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.Read,
                   bufferSize: 1, FileOptions.Asynchronous | FileOptions.RandomAccess))
        using (var session = new DocumentReadSession(stream, content.LongLength, "test"))
        {
            var expectedHash = new byte[32];
            for (var offset = 0; offset < content.Length; offset += DocumentReadSession.ReadBytes)
            {
                var end = Math.Min(content.Length, offset + DocumentReadSession.ReadBytes);
                var actual = Convert.FromBase64String(await session.ReadRangeAsBase64Async(offset));
                Check(actual.AsSpan().SequenceEqual(content.AsSpan(offset, end - offset)),
                    $"sequential content hash range at {offset}");
                expectedHash = AdvanceContentHash(expectedHash, actual);
                if (offset == 0)
                {
                    var rejectedOutOfOrderRead = false;
                    try { await session.ReadRangeAsBase64Async(DocumentReadSession.ReadBytes * 2L); }
                    catch (IOException) { rejectedOutOfOrderRead = true; }
                    Check(rejectedOutOfOrderRead, "unverified sessions require sequential ranges");
                }
            }
            Check(!session.VerifyContentHash(new string('0', 64)), "reject an invalid content hash");
            Check(session.VerifyContentHash(Convert.ToHexString(expectedHash)), "accept the complete content hash");
            foreach (var offset in new[] { 0, DocumentReadSession.ReadBytes + 19, content.Length - 17 })
            {
                var actual = Convert.FromBase64String(await session.ReadRangeAsBase64Async(offset));
                var end = Math.Min(content.Length, offset + DocumentReadSession.ReadBytes);
                Check(actual.AsSpan().SequenceEqual(content.AsSpan(offset, end - offset)),
                    $"verified session permits random reread after cache-sized sequential loading at {offset}");
            }
        }

        var emptyPath = Path.Combine(folder, "empty.md");
        await File.WriteAllBytesAsync(emptyPath, Array.Empty<byte>());
        using (var stream = new FileStream(emptyPath, FileMode.Open, FileAccess.Read, FileShare.Read,
                   bufferSize: 1, FileOptions.Asynchronous | FileOptions.RandomAccess))
        using (var session = new DocumentReadSession(stream, 0, "empty"))
        {
            Check(Convert.FromBase64String(await session.ReadRangeAsBase64Async(0)).Length == 0,
                "empty read does not advance the content hash chain");
            Check(session.VerifyContentHash(Convert.ToHexString(SHA256.HashData(new byte[32]))),
                "empty file verifies the zero-state content hash");
            Check(Convert.FromBase64String(await session.ReadRangeAsBase64Async(0)).Length == 0,
                "verified empty session can be reread at offset zero");
        }
    }
    finally
    {
        Directory.Delete(folder, recursive: true);
    }
}

var english = Message("en-US");
foreach (var locale in new[] { "ar", "zh-CN", "zh-TW", "cs", "nl", "fr", "de", "hi", "id",
    "it", "ja", "ko", "pl", "pt-BR", "ru", "es", "sv", "th", "tr", "uk", "vi" })
{
    var result = Message(locale);
    Check(result.Message != english.Message, $"{locale}: missing translation");
    Check(result.Message.Contains("DETAIL"), $"{locale}: missing error detail");
    Check(!result.Message.Contains("{error}"), $"{locale}: unsubstituted error placeholder");
}
Check(Message("ar").RightToLeft && !english.RightToLeft, "Arabic text direction");
Check(Message("ar").Message.Contains("\u2068DETAIL\u2069"), "Arabic error detail isolation");
Check(Message("zh-HK").Message == Message("zh-TW").Message, "Traditional Chinese region");
Check(Message("zh-CN").Message != Message("zh-TW").Message, "Chinese script selection");
Check(Message("zh-Hans-TW").Message == Message("zh-CN").Message, "Explicit Simplified script");
Check(Message("zh-Hant-CN").Message == Message("zh-TW").Message, "Explicit Traditional script");
Check(Message("pt-PT").Message == Message("pt-BR").Message, "Portuguese fallback");
Check(Message("is").Message == english.Message, "Unsupported language fallback");
var systemCulture = CultureInfo.GetCultureInfo("fr-FR");
Check(StartupCulture.FromLanguage("system", systemCulture) == systemCulture, "System language override");
Check(StartupCulture.FromLanguage("ar", systemCulture).TwoLetterISOLanguageName == "ar", "External Arabic override");
Check(StartupCulture.FromLanguage("zh-hant", systemCulture).Name == "zh-TW", "External Traditional Chinese override");
Check(StartupCulture.FromLanguage("pt-br", systemCulture).Name == "pt-BR", "External Brazilian Portuguese override");
Check(StartupCulture.FromLanguage("unsupported", systemCulture) == systemCulture, "Unsupported override fallback");
await CheckDocumentReadSession();
Console.WriteLine("Managed startup and document session tests passed.");
