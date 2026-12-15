using System;
using System.IO;
using System.Security.Cryptography;
using System.Threading;
using System.Threading.Tasks;

namespace MarkdownVision.Native;

internal sealed class DocumentReadSession : IDisposable
{
    public const int ReadBytes = 256 * 1024;
    private const long MaxSafeDocumentOffset = 9_007_199_254_740_991;

    private readonly FileStream _stream;
    private readonly CancellationTokenSource _cancellation = new();
    private readonly SemaphoreSlim _readGate = new(1, 1);
    private readonly object _hashGate = new();
    private byte[] _contentHash = new byte[32];
    private long _nextHashOffset;
    private bool _contentHashVerified;

    public DocumentReadSession(FileStream stream, long byteLength, string id)
    {
        if (byteLength < 0 || byteLength > MaxSafeDocumentOffset)
            throw new ArgumentOutOfRangeException(nameof(byteLength));
        _stream = stream ?? throw new ArgumentNullException(nameof(stream));
        ByteLength = byteLength;
        Id = id;
        if (byteLength == 0) _contentHash = SHA256.HashData(_contentHash);
    }

    public string Id { get; }
    public long ByteLength { get; }

    public async Task<string> ReadRangeAsBase64Async(long offset)
    {
        if (offset < 0 || offset > ByteLength || offset > MaxSafeDocumentOffset)
            throw new IOException("Markdown Vision could not read this file.");
        await _readGate.WaitAsync(_cancellation.Token);
        try
        {
            bool hashVerified;
            lock (_hashGate) hashVerified = _contentHashVerified;
            if (!hashVerified && offset != _nextHashOffset)
                throw new IOException("Markdown Vision could not read this file.");
            var expected = (int)Math.Min(ReadBytes, ByteLength - offset);
            var bytes = GC.AllocateUninitializedArray<byte>(expected);
            var read = 0;
            while (read < expected)
            {
                var count = await RandomAccess.ReadAsync(_stream.SafeFileHandle, bytes.AsMemory(read),
                    offset + read, _cancellation.Token);
                if (count < 1) throw new IOException("Markdown Vision could not read this file.");
                read += count;
            }
            if (!hashVerified && bytes.Length > 0) UpdateContentHash(bytes);
            return Convert.ToBase64String(bytes);
        }
        finally { _readGate.Release(); }
    }

    public bool VerifyContentHash(string expected)
    {
        lock (_hashGate)
        {
            if (_nextHashOffset != ByteLength || !string.Equals(expected,
                    Convert.ToHexString(_contentHash), StringComparison.OrdinalIgnoreCase)) return false;
            _contentHashVerified = true;
            return true;
        }
    }

    private void UpdateContentHash(byte[] bytes)
    {
        lock (_hashGate)
        {
            var input = GC.AllocateUninitializedArray<byte>(_contentHash.Length + bytes.Length);
            _contentHash.CopyTo(input, 0);
            bytes.CopyTo(input, _contentHash.Length);
            _contentHash = SHA256.HashData(input);
            _nextHashOffset += bytes.Length;
        }
    }

    public void Dispose()
    {
        _cancellation.Cancel();
        _stream.Dispose();
        _cancellation.Dispose();
    }
}
