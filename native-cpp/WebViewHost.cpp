#include <windows.h>
#include <commdlg.h>
#include <dwmapi.h>
#include <shellapi.h>
#include <shlwapi.h>
#include <shlobj.h>
#include <urlmon.h>
#include <bcrypt.h>
#include <psapi.h>
#include <wincrypt.h>
#pragma comment(lib, "crypt32.lib")
#include <wrl.h>
#include <WebView2.h>

#include <algorithm>
#include <atomic>
#include <cstdint>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <initializer_list>
#include <limits>
#include <map>
#include <memory>
#include <optional>
#include <string>
#include <thread>
#include <set>
#include <vector>

#include "EmbeddedWebAssets.h"
#include "StartupTranslations.h"
#include "LastOpenDirectory.h"
#include "PdfJoin.h"

using Microsoft::WRL::Callback;
using Microsoft::WRL::ComPtr;

namespace {
// Defined with the other JSON helpers below; save responses use it earlier.
std::wstring JsonString(const std::wstring& value);
constexpr wchar_t kClassName[] = L"MarkdownVisionNativeWebView";
constexpr wchar_t kAppName[] = L"Markdown Vision";
constexpr wchar_t kDetachedFlag[] = L"--markdown-vision-detached";
constexpr wchar_t kAppVirtualHost[] = L"markdownvision-app.invalid";
constexpr UINT kPrintShortcut = WM_APP + 1;
constexpr UINT kUpdateDownloaded = WM_APP + 2;
constexpr UINT kCloseDecision = WM_APP + 3;
constexpr UINT kRendererOutOfMemory = WM_APP + 4;
// The renderer exited for another reason (killed or crashed): reload it so
// the page can offer to recover unsaved edits from its journal.
constexpr UINT kRendererExited = WM_APP + 40;
// Posted by a document read thread when its range is ready, so each 256 KiB
// read returns at once instead of at the next timer tick.
constexpr UINT kDocumentReadReady = WM_APP + 5;
// Posted when a PDF export thread has joined a batch or finished the file.
constexpr UINT kPdfStepDone = WM_APP + 6;
constexpr UINT_PTR kDocumentOpenTimer = 1;
constexpr UINT_PTR kDocumentReadTimer = 2;
constexpr UINT_PTR kDocumentSaveTimer = 3;
constexpr size_t kMaximumSaveChunkBytes = 256 * 1024;
// A batched read returns up to 4 MiB of raw bytes through a WebView2 shared
// buffer, instead of one base64 JSON message per 256 KiB.
constexpr size_t kDocumentReadChunkBytes = 256 * 1024;
// A save writes through one shared buffer of this size, reused for every
// chunk, instead of base64 messages of 256 KiB.
constexpr size_t kSaveTransferBufferBytes = 4 * 1024 * 1024;
// The most one save copy request moves from the open file, so the UI thread
// is never held long by one.
constexpr size_t kMaximumSaveCopyBytes = 16 * 1024 * 1024;
constexpr size_t kMaximumDocumentReadBatchBytes = 16 * kDocumentReadChunkBytes;

HWND g_window = nullptr;
ComPtr<ICoreWebView2Controller> g_controller;
ComPtr<ICoreWebView2> g_webView;
ComPtr<ICoreWebView2Environment> g_environment;
std::wstring g_startupPath;
std::wstring ModuleDirectory();
bool g_initialTaken = false;
bool g_saving = false;
bool g_closePending = false;
bool g_rendererRecoveryPromptShown = false;
// Set after the user accepts a clean reload; a second OOM before document.initial closes the dead view.
bool g_rendererRecoveryReloadPending = false;
unsigned long long g_documentSequence = 0;
std::wstring g_webContentDirectory;
struct FileDialogLabels {
    std::wstring open = L"Open Markdown file";
    std::wstring save = L"Save Markdown file";
    std::wstring markdown = L"Markdown files";
    std::wstring text = L"Text files";
    std::wstring all = L"All files";
    std::wstring readError = L"Markdown Vision could not read this file.";
    std::wstring untitled = L"Untitled.md";
    bool rightToLeft = false;
};
FileDialogLabels g_fileDialogLabels;

enum class LineEnding { lf, crlf, cr, mixed };

struct DocumentFileSnapshot {
    BY_HANDLE_FILE_INFORMATION identity{};
    FILE_BASIC_INFO basic{};
};

struct OpenDocument {
    std::wstring id;
    std::wstring path;
    DocumentFileSnapshot snapshot{};
    bool snapshotValid = false;
    LineEnding lineEnding = LineEnding::lf;
    bool bom = false;
    bool validUtf8 = true;
    bool encodingVerified = false;
    std::wstring verifiedContentHash;
};

struct DocumentReadSession {
    std::wstring id;
    std::wstring path;
    DocumentFileSnapshot snapshot{};
    uint64_t byteLength = 0;
    std::atomic<bool> cancelled{false};
};

struct PendingDocumentRead {
    std::wstring requestId;
    std::shared_ptr<DocumentReadSession> session;
    std::wstring response;
    // A batched read keeps raw bytes; the UI thread posts them as a shared buffer.
    bool batch = false;
    std::string bytes;
    std::atomic<bool> succeeded{false};
    std::atomic<bool> ready{false};
};

struct StagedDocumentSave {
    std::wstring id;
    std::wstring documentId;
    std::wstring path;
    std::wstring sourcePath;
    DocumentFileSnapshot sourceSnapshot{};
    bool sourceSnapshotValid = false;
    std::wstring sourceHash;
    DocumentFileSnapshot expectedSnapshot{};
    std::wstring expectedHash;
    bool expectedExists = true;
    bool saveAs = false;
    bool bom = false;
    LineEnding lineEnding = LineEnding::lf;
    std::vector<std::wstring> imageReferences;
    std::vector<std::wstring> requiredImageReferences;
    std::filesystem::path temporary;
    HANDLE file = INVALID_HANDLE_VALUE;
    HANDLE commitFile = INVALID_HANDLE_VALUE;
    uint64_t bytesWritten = 0;
    uint64_t nextSequence = 0;
    bool failed = false;
    std::atomic<bool> cancelled{false};
};

struct PendingDocumentSave {
    std::wstring requestId;
    std::shared_ptr<StagedDocumentSave> session;
    std::wstring contentHash;
    DocumentFileSnapshot savedSnapshot{};
    bool savedSnapshotAvailable = false;
    uint64_t savedByteLength = 0;
    std::wstring readSessionId;
    std::vector<std::filesystem::path> createdImages;
    std::wstring response;
    std::atomic<bool> fileCommitted{false};
    std::atomic<bool> succeeded{false};
    std::atomic<bool> ready{false};
};

struct PendingDocumentOpen {
    std::wstring requestId;
    std::optional<OpenDocument> document;
    std::shared_ptr<DocumentReadSession> readSession;
    std::wstring response;
    std::atomic<bool> ready{false};
};

std::shared_ptr<PendingDocumentOpen> g_pendingDocumentOpen;
std::shared_ptr<PendingDocumentRead> g_pendingDocumentRead;
std::shared_ptr<StagedDocumentSave> g_documentSaveSession;
// The page fills this buffer and names the byte count; it belongs to one
// save session and is closed when that session ends.
Microsoft::WRL::ComPtr<ICoreWebView2SharedBuffer> g_saveTransferBuffer;
BYTE* g_saveTransferBytes = nullptr;
std::wstring g_saveTransferSaveId;
std::shared_ptr<PendingDocumentSave> g_pendingDocumentSave;
std::optional<OpenDocument> g_document;
std::map<std::wstring, std::shared_ptr<DocumentReadSession>> g_documentReadSessions;
std::vector<std::pair<std::wstring, std::string>> g_stagedImages;
std::wstring Lower(std::wstring value);
bool ReadFileBytes(const std::wstring& path, std::string& bytes);

bool IsManagedImageName(const std::wstring& name) {
    const auto dot = name.rfind(L'.');
    if (dot == std::wstring::npos || name.size() < 43 || name.substr(0, 3) != L"mv-") return false;
    const auto extension = name.substr(dot + 1);
    if (extension != L"png" && extension != L"jpg" && extension != L"gif" && extension != L"webp" && extension != L"bmp") return false;
    if (dot != 39) return false;
    for (size_t index = 0; index < 36; ++index) {
        const wchar_t ch = name[index + 3];
        if (index == 8 || index == 13 || index == 18 || index == 23) {
            if (ch != L'-') return false;
        } else if (!((ch >= L'0' && ch <= L'9') || (ch >= L'a' && ch <= L'f') || (ch >= L'A' && ch <= L'F'))) {
            return false;
        }
    }
    return true;
}

bool HasBytes(const std::string& bytes, std::initializer_list<unsigned char> signature) {
    return bytes.size() >= signature.size() && std::equal(signature.begin(), signature.end(), bytes.begin(),
        [](unsigned char expected, char actual) { return expected == static_cast<unsigned char>(actual); });
}

bool IsValidStagedImage(const std::wstring& name, const std::string& bytes) {
    if (!IsManagedImageName(name) || bytes.empty() || bytes.size() > 25 * 1024 * 1024) return false;
    const auto extension = name.substr(name.rfind(L'.') + 1);
    if (extension == L"png") return HasBytes(bytes, {0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a});
    if (extension == L"jpg") return HasBytes(bytes, {0xff, 0xd8, 0xff});
    if (extension == L"gif") return HasBytes(bytes, {'G', 'I', 'F', '8'}) && bytes.size() >= 6 && (bytes[4] == '7' || bytes[4] == '9') && bytes[5] == 'a';
    if (extension == L"webp") return bytes.size() >= 12 && bytes.compare(0, 4, "RIFF") == 0 && bytes.compare(8, 4, "WEBP") == 0;
    return extension == L"bmp" && HasBytes(bytes, {'B', 'M'});
}

std::set<std::wstring> ReferencedManagedImages(const std::wstring& text) {
    std::set<std::wstring> names;
    size_t position = 0;
    while ((position = text.find(L"assets/mv-", position)) != std::wstring::npos) {
        const size_t start = position + 7;
        size_t end = start;
        while (end < text.size()) {
            const wchar_t ch = text[end];
            if (!((ch >= L'a' && ch <= L'z') || (ch >= L'A' && ch <= L'Z') ||
                (ch >= L'0' && ch <= L'9') || ch == L'-' || ch == L'.')) break;
            ++end;
        }
        const auto name = text.substr(start, end - start);
        if (IsManagedImageName(name)) names.insert(name);
        position = end > position ? end : position + 1;
    }
    return names;
}

bool ParseManagedImageReferences(const std::wstring& text, std::vector<std::wstring>& names) {
    names.clear();
    if (text.empty()) return true;
    if (text.size() > 512 * 1024) return false;
    std::set<std::wstring> seen;
    size_t start = 0;
    while (start <= text.size()) {
        const size_t end = text.find(L',', start);
        const auto name = text.substr(start, end == std::wstring::npos ? end : end - start);
        if (!IsManagedImageName(name)) return false;
        if (seen.insert(name).second) names.push_back(name);
        if (names.size() > 10000) return false;
        if (end == std::wstring::npos) break;
        start = end + 1;
    }
    return true;
}

bool IsPathWithin(const std::filesystem::path& child, const std::filesystem::path& root) {
    const auto relative = child.lexically_relative(root);
    return !relative.empty() && !relative.is_absolute() && *relative.begin() != L"..";
}

std::optional<std::string> ReadManagedImage(const std::wstring& documentPath, const std::wstring& name) {
    if (!IsManagedImageName(name)) return std::nullopt;
    std::error_code error;
    const auto root = std::filesystem::canonical(std::filesystem::path(documentPath).parent_path(), error);
    if (error) return std::nullopt;
    const auto assetDirectory = root / L"assets";
    const auto assetDirectoryStatus = std::filesystem::symlink_status(assetDirectory, error);
    if (error || std::filesystem::is_symlink(assetDirectoryStatus)) return std::nullopt;
    const auto assets = std::filesystem::canonical(assetDirectory, error);
    if (error || !IsPathWithin(assets, root)) return std::nullopt;
    const auto candidate = assets / name;
    const auto status = std::filesystem::symlink_status(candidate, error);
    if (error || std::filesystem::is_symlink(status) || !std::filesystem::is_regular_file(status)) return std::nullopt;
    const auto file = std::filesystem::canonical(candidate, error);
    if (error || !IsPathWithin(file, assets)) return std::nullopt;
    const auto size = std::filesystem::file_size(file, error);
    if (error || size > 25 * 1024 * 1024) return std::nullopt;
    std::string bytes;
    if (!ReadFileBytes(file.wstring(), bytes) || !IsValidStagedImage(name, bytes)) return std::nullopt;
    return bytes;
}

std::set<std::wstring> ManagedImagesInDocument(const std::wstring& documentPath) {
    std::set<std::wstring> names;
    std::error_code error;
    const auto root = std::filesystem::canonical(std::filesystem::path(documentPath).parent_path(), error);
    if (error) return names;
    const auto unverifiedAssets = root / L"assets";
    const auto status = std::filesystem::symlink_status(unverifiedAssets, error);
    if (error || std::filesystem::is_symlink(status) || !std::filesystem::is_directory(status)) return names;
    const auto assets = std::filesystem::canonical(unverifiedAssets, error);
    if (error || !IsPathWithin(assets, root)) return names;
    std::filesystem::directory_iterator entry(assets, error), end;
    while (!error && entry != end) {
        const auto itemStatus = entry->symlink_status(error);
        if (!error && !std::filesystem::is_symlink(itemStatus) && std::filesystem::is_regular_file(itemStatus)) {
            const auto name = entry->path().filename().wstring();
            if (IsManagedImageName(name)) names.insert(name);
        }
        entry.increment(error);
    }
    return names;
}

std::wstring MapDocumentImages(const OpenDocument& document) {
    return L"https://markdownvision-images.invalid/" + document.id + L"/";
}

void ServeDocumentImage(ICoreWebView2WebResourceRequestedEventArgs* args) {
    ComPtr<ICoreWebView2WebResourceRequest> request;
    LPWSTR rawUri = nullptr;
    if (FAILED(args->get_Request(&request)) || FAILED(request->get_Uri(&rawUri)) || !rawUri) return;
    std::wstring uri(rawUri);
    CoTaskMemFree(rawUri);
    const std::wstring prefix = L"https://markdownvision-images.invalid/";
    ComPtr<IStream> stream;
    std::wstring mime;
    if (g_document && uri.rfind(prefix + g_document->id + L"/", 0) == 0) {
        std::wstring path = uri.substr(prefix.size() + g_document->id.size() + 1);
        const auto query = path.find_first_of(L"?#");
        if (query != std::wstring::npos) path.resize(query);
        std::vector<wchar_t> decoded(path.size() + 1);
        DWORD size = static_cast<DWORD>(decoded.size());
        if (SUCCEEDED(UrlUnescapeW(path.data(), decoded.data(), &size, URL_UNESCAPE_AS_UTF8))) {
            std::error_code error;
            const auto root = std::filesystem::weakly_canonical(
                std::filesystem::path(g_document->path).parent_path(), error);
            const auto file = std::filesystem::weakly_canonical(root / decoded.data(), error);
            const auto relative = file.lexically_relative(root);
            if (!error && !relative.empty() && !relative.is_absolute() && *relative.begin() != L"..") {
                const auto extension = Lower(file.extension().wstring());
                if (extension == L".png") mime = L"image/png";
                else if (extension == L".jpg" || extension == L".jpeg") mime = L"image/jpeg";
                else if (extension == L".gif") mime = L"image/gif";
                else if (extension == L".webp") mime = L"image/webp";
                else if (extension == L".bmp") mime = L"image/bmp";
                else if (extension == L".svg") mime = L"image/svg+xml";
                if (!mime.empty()) SHCreateStreamOnFileEx(file.c_str(), STGM_READ | STGM_SHARE_DENY_NONE,
                    FILE_ATTRIBUTE_NORMAL, FALSE, nullptr, &stream);
            }
        }
    }
    ComPtr<ICoreWebView2WebResourceResponse> response;
    const std::wstring headers = L"Content-Type: " + mime + L"\r\nCache-Control: no-store\r\n";
    if (SUCCEEDED(g_environment->CreateWebResourceResponse(stream.Get(), stream ? 200 : 404,
        stream ? L"OK" : L"Not Found", headers.c_str(), &response))) args->put_Response(response.Get());
}

bool SystemUsesDarkMode() {
    DWORD lightTheme = 1;
    DWORD size = sizeof(lightTheme);
    RegGetValueW(HKEY_CURRENT_USER,
        L"Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize",
        L"AppsUseLightTheme", RRF_RT_REG_DWORD, nullptr, &lightTheme, &size);
    return lightTheme == 0;
}

void ApplySystemWindowFrame(HWND window) {
    const BOOL dark = SystemUsesDarkMode();
    constexpr DWORD useImmersiveDarkMode = 20;
    DwmSetWindowAttribute(window, useImmersiveDarkMode, &dark, sizeof(dark));
}

std::wstring Lower(std::wstring value) {
    std::transform(value.begin(), value.end(), value.begin(),
        [](wchar_t ch) { return static_cast<wchar_t>(towlower(ch)); });
    return value;
}

bool ReadFileBytes(const std::wstring& path, std::string& bytes) {
    std::ifstream stream(std::filesystem::path(path), std::ios::binary);
    if (!stream) return false;
    bytes.clear();
    char buffer[16384];
    while (stream.read(buffer, sizeof(buffer)) || stream.gcount()) {
        bytes.append(buffer, static_cast<size_t>(stream.gcount()));
    }
    return stream.eof() && !stream.bad();
}

uint64_t FileSnapshotSize(const DocumentFileSnapshot& snapshot) {
    return (static_cast<uint64_t>(snapshot.identity.nFileSizeHigh) << 32) | snapshot.identity.nFileSizeLow;
}

bool SameFileSnapshot(const DocumentFileSnapshot& left, const DocumentFileSnapshot& right) {
    return left.identity.dwVolumeSerialNumber == right.identity.dwVolumeSerialNumber
        && left.identity.nFileIndexHigh == right.identity.nFileIndexHigh
        && left.identity.nFileIndexLow == right.identity.nFileIndexLow
        && left.identity.nFileSizeHigh == right.identity.nFileSizeHigh
        && left.identity.nFileSizeLow == right.identity.nFileSizeLow
        && left.basic.ChangeTime.QuadPart == right.basic.ChangeTime.QuadPart
        && left.basic.LastWriteTime.QuadPart == right.basic.LastWriteTime.QuadPart;
}

bool GetFileSnapshot(const std::wstring& path, DocumentFileSnapshot& snapshot) {
    const HANDLE file = CreateFileW(path.c_str(), FILE_READ_ATTRIBUTES,
        FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, nullptr, OPEN_EXISTING,
        FILE_ATTRIBUTE_NORMAL, nullptr);
    if (file == INVALID_HANDLE_VALUE) return false;
    const bool ok = GetFileInformationByHandle(file, &snapshot.identity) != FALSE
        && GetFileInformationByHandleEx(file, FileBasicInfo, &snapshot.basic, sizeof(snapshot.basic)) != FALSE;
    CloseHandle(file);
    return ok;
}

bool AdvanceContentHash(BCRYPT_ALG_HANDLE algorithm, unsigned char digest[32], const char* bytes, ULONG length) {
    unsigned char previous[32]{};
    std::memcpy(previous, digest, sizeof(previous));
    BCRYPT_HASH_HANDLE hash = nullptr;
    bool ok = BCryptCreateHash(algorithm, &hash, nullptr, 0, nullptr, 0, 0) == 0
        && BCryptHashData(hash, previous, sizeof(previous), 0) == 0;
    if (ok && length) ok = BCryptHashData(hash, reinterpret_cast<PUCHAR>(const_cast<char*>(bytes)), length, 0) == 0;
    ok = ok && BCryptFinishHash(hash, digest, 32, 0) == 0;
    if (hash) BCryptDestroyHash(hash);
    return ok;
}

bool HashBytesChain(const char* bytes, size_t length, std::wstring& hex) {
    BCRYPT_ALG_HANDLE algorithm = nullptr;
    if (BCryptOpenAlgorithmProvider(&algorithm, BCRYPT_SHA256_ALGORITHM, nullptr, 0) != 0) return false;
    unsigned char digest[32]{};
    bool ok = true;
    if (!length) ok = AdvanceContentHash(algorithm, digest, nullptr, 0);
    for (size_t offset = 0; ok && offset < length;) {
        const ULONG count = static_cast<ULONG>(std::min<size_t>(length - offset, 256 * 1024));
        ok = AdvanceContentHash(algorithm, digest, bytes + offset, count);
        offset += count;
    }
    BCryptCloseAlgorithmProvider(algorithm, 0);
    if (!ok) return false;
    constexpr wchar_t digits[] = L"0123456789abcdef";
    hex.clear();
    hex.reserve(64);
    for (unsigned char byte : digest) {
        hex.push_back(digits[byte >> 4]);
        hex.push_back(digits[byte & 0x0f]);
    }
    return true;
}

bool HashFileChain(const std::wstring& path, std::wstring& hex,
    const std::atomic<bool>* cancelled = nullptr) {
    const HANDLE file = CreateFileW(path.c_str(), GENERIC_READ,
        FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, nullptr, OPEN_EXISTING,
        FILE_ATTRIBUTE_NORMAL, nullptr);
    if (file == INVALID_HANDLE_VALUE) return false;
    DocumentFileSnapshot before{};
    bool ok = GetFileInformationByHandle(file, &before.identity)
        && GetFileInformationByHandleEx(file, FileBasicInfo, &before.basic, sizeof(before.basic));
    const uint64_t size = ok ? FileSnapshotSize(before) : 0;
    BCRYPT_ALG_HANDLE algorithm = nullptr;
    if (ok) ok = BCryptOpenAlgorithmProvider(&algorithm, BCRYPT_SHA256_ALGORITHM, nullptr, 0) == 0;
    unsigned char digest[32]{};
    if (ok && !size) ok = AdvanceContentHash(algorithm, digest, nullptr, 0);
    char buffer[256 * 1024];
    uint64_t offset = 0;
    while (ok && offset < size) {
        if (cancelled && cancelled->load(std::memory_order_acquire)) { ok = false; break; }
        const DWORD request = static_cast<DWORD>(std::min<uint64_t>(sizeof(buffer), size - offset));
        DWORD received = 0;
        ok = ReadFile(file, buffer, request, &received, nullptr) && received == request
            && AdvanceContentHash(algorithm, digest, buffer, received);
        offset += received;
    }
    DocumentFileSnapshot after{};
    ok = ok && GetFileInformationByHandle(file, &after.identity)
        && GetFileInformationByHandleEx(file, FileBasicInfo, &after.basic, sizeof(after.basic))
        && SameFileSnapshot(before, after)
        && !(cancelled && cancelled->load(std::memory_order_acquire));
    if (algorithm) BCryptCloseAlgorithmProvider(algorithm, 0);
    CloseHandle(file);
    if (!ok) return false;
    constexpr wchar_t digits[] = L"0123456789abcdef";
    hex.clear();
    hex.reserve(64);
    for (unsigned char byte : digest) {
        hex.push_back(digits[byte >> 4]);
        hex.push_back(digits[byte & 0x0f]);
    }
    return true;
}

bool ValidateSaveAsSourceSnapshot(StagedDocumentSave& session, DocumentFileSnapshot& snapshot,
    const std::atomic<bool>* cancelled = nullptr) {
    if (session.sourceSnapshotValid) {
        return GetFileSnapshot(session.sourcePath, snapshot)
            && SameFileSnapshot(snapshot, session.sourceSnapshot);
    }

    // A previous Save As can commit successfully while the follow-up metadata
    // lookup fails. In that state, the remembered snapshot belongs to the old
    // path, so it cannot safely authenticate this source. Re-establish the
    // baseline from the committed content hash, bracketed by file snapshots.
    if (session.sourceHash.size() != 64
        || session.sourceHash.find_first_not_of(L"0123456789abcdef") != std::wstring::npos
        || (cancelled && cancelled->load(std::memory_order_acquire))) return false;
    DocumentFileSnapshot before{};
    DocumentFileSnapshot after{};
    std::wstring currentHash;
    if (!GetFileSnapshot(session.sourcePath, before)
        || !HashFileChain(session.sourcePath, currentHash, cancelled)
        || currentHash != session.sourceHash
        || !GetFileSnapshot(session.sourcePath, after)
        || !SameFileSnapshot(before, after)
        || (cancelled && cancelled->load(std::memory_order_acquire))) return false;
    session.sourceSnapshot = after;
    session.sourceSnapshotValid = true;
    snapshot = after;
    return true;
}

std::wstring NewDocumentReadSessionId() {
    GUID id{};
    wchar_t value[40]{};
    if (FAILED(CoCreateGuid(&id)) || !StringFromGUID2(id, value, static_cast<int>(std::size(value)))) return {};
    return value;
}

bool ReadFileSpan(const DocumentReadSession& session, uint64_t offset, size_t maximum, std::string& bytes) {
    if (session.cancelled.load(std::memory_order_acquire) || offset > session.byteLength
        || offset > 9007199254740991ULL) return false;
    const HANDLE file = CreateFileW(session.path.c_str(), GENERIC_READ,
        FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, nullptr, OPEN_EXISTING,
        FILE_ATTRIBUTE_NORMAL, nullptr);
    if (file == INVALID_HANDLE_VALUE) return false;
    DocumentFileSnapshot before{};
    bool ok = GetFileInformationByHandle(file, &before.identity)
        && GetFileInformationByHandleEx(file, FileBasicInfo, &before.basic, sizeof(before.basic))
        && SameFileSnapshot(session.snapshot, before);
    const size_t length = static_cast<size_t>(std::min<uint64_t>(session.byteLength - offset, maximum));
    bytes.assign(length, '\0');
    LARGE_INTEGER position{};
    position.QuadPart = static_cast<LONGLONG>(offset);
    ok = ok && SetFilePointerEx(file, position, nullptr, FILE_BEGIN);
    size_t readTotal = 0;
    while (ok && readTotal < length) {
        if (session.cancelled.load(std::memory_order_acquire)) { ok = false; break; }
        const DWORD request = static_cast<DWORD>(std::min<size_t>(length - readTotal, 65536));
        DWORD read = 0;
        ok = ReadFile(file, bytes.data() + readTotal, request, &read, nullptr) && read > 0;
        readTotal += read;
    }
    DocumentFileSnapshot after{};
    ok = ok && GetFileInformationByHandle(file, &after.identity)
        && GetFileInformationByHandleEx(file, FileBasicInfo, &after.basic, sizeof(after.basic))
        && SameFileSnapshot(session.snapshot, after)
        && !session.cancelled.load(std::memory_order_acquire);
    CloseHandle(file);
    if (!ok) bytes.clear();
    return ok;
}

bool ReadFileRange(const DocumentReadSession& session, uint64_t offset, std::string& bytes) {
    return ReadFileSpan(session, offset, kDocumentReadChunkBytes, bytes);
}

enum class FileWriteResult { saved, changed, error, recovery };
void Resolve(const std::wstring& id, const std::wstring& result);
void ReleaseSaveTransferBuffer();
std::filesystem::path NewStagedDocumentPath(const std::wstring& path);
void DeleteStagedSave(const std::shared_ptr<StagedDocumentSave>& session);
FileWriteResult ReplaceDocument(const std::wstring& path, const std::string& bytes,
    const DocumentFileSnapshot* previous, const std::wstring& previousHash,
    std::wstring& recoveryPath);
FileWriteResult CommitStagedDocument(const std::wstring& path, const std::filesystem::path& temporary,
    const DocumentFileSnapshot* previous, const std::wstring& previousHash,
    std::wstring& recoveryPath, const std::atomic<bool>* cancelled = nullptr);
bool WriteEncodedTextToStaging(const std::wstring& path, const std::wstring& text,
    LineEnding ending, bool bom, std::filesystem::path& temporary, bool& encodingFailed);
bool AppendDocumentSaveChunk(const std::wstring& saveId, const std::wstring& sequenceText,
    const std::wstring& encoded);
void ProcessDocumentSave(const std::shared_ptr<PendingDocumentSave>& pending);
void RemoveCreatedImages(const std::vector<std::filesystem::path>& paths);
std::wstring SaveError(const std::wstring& message);
bool CanBeginDocumentSave(const OpenDocument& document, const std::wstring& bom, const std::wstring& ending);

void RecordCommittedDocumentSave(const std::shared_ptr<PendingDocumentSave>& pending,
    std::vector<std::filesystem::path>& createdImages, bool snapshotAvailable) {
    pending->createdImages = std::move(createdImages);
    pending->fileCommitted.store(true, std::memory_order_relaxed);
    pending->savedSnapshotAvailable = snapshotAvailable;
    if (!snapshotAvailable) return;
    pending->savedByteLength = FileSnapshotSize(pending->savedSnapshot);
    pending->readSessionId = NewDocumentReadSessionId();
    pending->succeeded.store(!pending->readSessionId.empty(), std::memory_order_relaxed);
}

std::wstring RecoveryTicket(const std::wstring& path);

std::wstring CommittedDocumentSaveResponse(const PendingDocumentSave& pending, bool sessionAttached,
    const OpenDocument* document) {
    std::wstring response = L"{\"status\":\"saved\",\"documentId\":" + JsonString(pending.session->documentId)
        + L",\"contentHash\":" + JsonString(pending.contentHash);
    if (pending.session->saveAs && document) {
        response += L",\"name\":" + JsonString(std::filesystem::path(document->path).filename().wstring())
            + L",\"imageBase\":" + JsonString(MapDocumentImages(*document));
    }
    if (sessionAttached) {
        response += L",\"fileSession\":{\"id\":" + JsonString(pending.readSessionId)
            + L",\"byteLength\":" + std::to_wstring(pending.savedByteLength)
            + L",\"chunkBytes\":262144,\"contentHashAlgorithm\":\"sha256-chain-v1\""
            // The host hashed the file it committed, which holds exactly the
            // bytes the page wrote, so the page's index of them is valid.
            + L",\"committedIndexEligible\":true,\"contentHash\":" + JsonString(pending.contentHash)
            + L",\"recoveryTicket\":" + JsonString(RecoveryTicket(pending.session->path)) + L"}}";
    } else {
        response += L",\"fileSession\":null,\"rebindRequired\":true}";
    }
    return response;
}

void ApplyDocumentCommitResult(FileWriteResult result, const std::shared_ptr<PendingDocumentSave>& pending,
    std::vector<std::filesystem::path>& createdImages, const std::wstring& recoveryPath,
    bool snapshotAvailable) {
    if (result == FileWriteResult::saved) {
        RecordCommittedDocumentSave(pending, createdImages, snapshotAvailable);
    } else if (result == FileWriteResult::changed) {
        RemoveCreatedImages(createdImages);
        pending->response = SaveError(L"The file changed on disk or is unavailable. Use Save As to keep your edits in a separate copy.");
    } else if (result == FileWriteResult::recovery) {
        RemoveCreatedImages(createdImages);
        pending->response = SaveError(L"Windows could not restore the original file during the save. The original is at " + recoveryPath);
    } else {
        RemoveCreatedImages(createdImages);
        pending->response = SaveError(L"Windows could not save the file. Check that the file is writable, or use Save As.");
    }
}

#ifdef MARKDOWN_VISION_ISOLATED_TEST
int RunDocumentReadSessionTests() {
    OpenDocument saveGuard;
    saveGuard.encodingVerified = true;
    saveGuard.validUtf8 = true;
    if (CanBeginDocumentSave(saveGuard, L"0", L"0")) return 62;
    saveGuard.snapshotValid = true;
    if (!CanBeginDocumentSave(saveGuard, L"0", L"0")) return 63;

    wchar_t directory[MAX_PATH]{};
    wchar_t path[MAX_PATH]{};
    if (!GetTempPathW(MAX_PATH, directory) || !GetTempFileNameW(directory, L"mvr", 0, path)) return 1;
    auto writeBytes = [&](const char* bytes, DWORD length, bool truncate) {
        const HANDLE file = CreateFileW(path, GENERIC_WRITE, FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
            nullptr, truncate ? CREATE_ALWAYS : OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, nullptr);
        if (file == INVALID_HANDLE_VALUE) return false;
        DWORD written = 0;
        const bool ok = (!length || WriteFile(file, bytes, length, &written, nullptr))
            && written == length && FlushFileBuffers(file);
        CloseHandle(file);
        return ok;
    };
    if (!writeBytes("abc", 3, true)) { DeleteFileW(path); return 2; }
    DocumentFileSnapshot original{};
    if (!GetFileSnapshot(path, original)) { DeleteFileW(path); return 3; }
    std::wstring originalHash, actualHash;
    if (!HashBytesChain("abc", 3, originalHash) || !HashFileChain(path, actualHash) || originalHash != actualHash) {
        DeleteFileW(path);
        return 17;
    }
    DocumentReadSession session;
    session.path = path;
    session.snapshot = original;
    session.byteLength = 3;
    std::string bytes;
    if (!ReadFileRange(session, 0, bytes) || bytes != "abc") { DeleteFileW(path); return 4; }
    if (!ReadFileRange(session, 3, bytes) || !bytes.empty()) { DeleteFileW(path); return 5; }
    if (ReadFileRange(session, 4, bytes)) { DeleteFileW(path); return 6; }
    // A batched read stops at the end of the file.
    if (!ReadFileSpan(session, 1, kMaximumDocumentReadBatchBytes, bytes) || bytes != "bc") { DeleteFileW(path); return 64; }

    const HANDLE changedFile = CreateFileW(path, GENERIC_WRITE, FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
        nullptr, OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, nullptr);
    if (changedFile == INVALID_HANDLE_VALUE) { DeleteFileW(path); return 7; }
    DWORD written = 0;
    const FILETIME restoredLastWrite = original.identity.ftLastWriteTime;
    const bool changed = WriteFile(changedFile, "xyz", 3, &written, nullptr) && written == 3
        && SetFileTime(changedFile, nullptr, nullptr, &restoredLastWrite) && FlushFileBuffers(changedFile);
    CloseHandle(changedFile);
    DocumentFileSnapshot edited{};
    if (!changed) { DeleteFileW(path); return 8; }
    if (!GetFileSnapshot(path, edited)) { DeleteFileW(path); return 13; }
    std::wstring editedHash, recoveryPath;
    if (!HashFileChain(path, editedHash)) { DeleteFileW(path); return 14; }
    if (editedHash == originalHash) { DeleteFileW(path); return 15; }
    if (ReplaceDocument(path, "draft", &original, originalHash, recoveryPath) != FileWriteResult::changed) {
        DeleteFileW(path);
        return 16;
    }

    wchar_t stagedPath[MAX_PATH]{};
    if (!GetTempFileNameW(directory, L"mvs", 0, stagedPath)) { DeleteFileW(path); return 20; }
    const HANDLE stagedFile = CreateFileW(stagedPath, GENERIC_WRITE, 0, nullptr, CREATE_ALWAYS, FILE_ATTRIBUTE_NORMAL, nullptr);
    if (stagedFile == INVALID_HANDLE_VALUE) { DeleteFileW(stagedPath); DeleteFileW(path); return 21; }
    constexpr char stagedContent[] = "streamed draft";
    DWORD stagedWritten = 0;
    const bool stagedWriteOk = WriteFile(stagedFile, stagedContent, sizeof(stagedContent) - 1, &stagedWritten, nullptr)
        && stagedWritten == sizeof(stagedContent) - 1 && FlushFileBuffers(stagedFile);
    const bool stagedClosed = CloseHandle(stagedFile);
    if (!stagedWriteOk || !stagedClosed) { DeleteFileW(stagedPath); DeleteFileW(path); return 22; }
    if (CommitStagedDocument(path, stagedPath, &edited, editedHash, recoveryPath) != FileWriteResult::saved) {
        DeleteFileW(stagedPath); DeleteFileW(path); return 23;
    }
    std::wstring stagedExpectedHash, stagedActualHash;
    if (!HashBytesChain(stagedContent, sizeof(stagedContent) - 1, stagedExpectedHash)
        || !HashFileChain(path, stagedActualHash) || stagedExpectedHash != stagedActualHash) {
        DeleteFileW(path); return 24;
    }
    std::wstring encodingSample(32 * 1024 - 1, L'x');
    encodingSample += L"\U0001F600\r\nend\n";
    std::filesystem::path encodedStaging;
    bool encodingFailed = false;
    if (!WriteEncodedTextToStaging(path, encodingSample, LineEnding::crlf, true, encodedStaging, encodingFailed)) {
        DeleteFileW(path); return 25;
    }
    std::string encodedActual;
    std::string encodedExpected = "\xef\xbb\xbf";
    encodedExpected.append(32 * 1024 - 1, 'x');
    encodedExpected += "\xf0\x9f\x98\x80\r\nend\r\n";
    const bool encodingMatches = ReadFileBytes(encodedStaging.wstring(), encodedActual)
        && encodedActual == encodedExpected;
    DeleteFileW(encodedStaging.c_str());
    if (!encodingMatches) { DeleteFileW(path); return 26; }

    wchar_t streamPath[MAX_PATH]{};
    if (!GetTempFileNameW(directory, L"mvs", 0, streamPath)) { DeleteFileW(path); return 27; }
    auto streamSession = std::make_shared<StagedDocumentSave>();
    streamSession->id = L"isolated-save";
    streamSession->temporary = streamPath;
    streamSession->file = CreateFileW(streamPath, GENERIC_WRITE, 0, nullptr, CREATE_ALWAYS, FILE_ATTRIBUTE_NORMAL, nullptr);
    if (streamSession->file == INVALID_HANDLE_VALUE) { DeleteFileW(streamPath); DeleteFileW(path); return 28; }
    g_documentSaveSession = streamSession;
    if (!AppendDocumentSaveChunk(streamSession->id, L"0", L"Y2h1bms=")) {
        CloseHandle(streamSession->file); DeleteFileW(streamPath); DeleteFileW(path); return 29;
    }
    if (!AppendDocumentSaveChunk(streamSession->id, L"1", L"IQ==") || streamSession->bytesWritten != 6) {
        CloseHandle(streamSession->file); DeleteFileW(streamPath); DeleteFileW(path); return 30;
    }
    FlushFileBuffers(streamSession->file);
    CloseHandle(streamSession->file);
    streamSession->file = INVALID_HANDLE_VALUE;
    std::string streamedActual;
    if (!ReadFileBytes(streamPath, streamedActual) || streamedActual != "chunk!") {
        DeleteFileW(streamPath); DeleteFileW(path); return 31;
    }
    DeleteFileW(streamPath);
    g_documentSaveSession.reset();
    wchar_t rejectedPath[MAX_PATH]{};
    if (!GetTempFileNameW(directory, L"mvs", 0, rejectedPath)) { DeleteFileW(path); return 32; }
    auto rejectedSession = std::make_shared<StagedDocumentSave>();
    rejectedSession->id = L"out-of-order-save";
    rejectedSession->temporary = rejectedPath;
    rejectedSession->file = CreateFileW(rejectedPath, GENERIC_WRITE, 0, nullptr, CREATE_ALWAYS, FILE_ATTRIBUTE_NORMAL, nullptr);
    if (rejectedSession->file == INVALID_HANDLE_VALUE) { DeleteFileW(rejectedPath); DeleteFileW(path); return 33; }
    g_documentSaveSession = rejectedSession;
    const bool rejectedOutOfOrder = !AppendDocumentSaveChunk(rejectedSession->id, L"1", L"YQ==")
        && rejectedSession->failed && rejectedSession->bytesWritten == 0;
    CloseHandle(rejectedSession->file);
    rejectedSession->file = INVALID_HANDLE_VALUE;
    DeleteFileW(rejectedPath);
    g_documentSaveSession.reset();
    if (!rejectedOutOfOrder) { DeleteFileW(path); return 34; }

    DocumentFileSnapshot saveOriginal{};
    std::wstring saveOriginalHash;
    if (!GetFileSnapshot(path, saveOriginal) || !HashFileChain(path, saveOriginalHash)) { DeleteFileW(path); return 35; }
    wchar_t streamedTarget[MAX_PATH]{};
    if (!GetTempFileNameW(directory, L"mvs", 0, streamedTarget)) { DeleteFileW(path); return 36; }
    auto streamedSession = std::make_shared<StagedDocumentSave>();
    streamedSession->id = L"streamed-commit";
    streamedSession->documentId = L"isolated-document";
    streamedSession->path = path;
    streamedSession->expectedSnapshot = saveOriginal;
    streamedSession->expectedHash = saveOriginalHash;
    streamedSession->temporary = streamedTarget;
    streamedSession->file = CreateFileW(streamedTarget, GENERIC_WRITE, 0, nullptr, CREATE_ALWAYS, FILE_ATTRIBUTE_NORMAL, nullptr);
    if (streamedSession->file == INVALID_HANDLE_VALUE) { DeleteFileW(streamedTarget); DeleteFileW(path); return 37; }
    g_documentSaveSession = streamedSession;
    if (!AppendDocumentSaveChunk(streamedSession->id, L"0", L"aGVsbG8g")
        || !AppendDocumentSaveChunk(streamedSession->id, L"1", L"d29ybGQ=")) {
        CloseHandle(streamedSession->file); DeleteFileW(streamedTarget); DeleteFileW(path); return 38;
    }
    streamedSession->commitFile = streamedSession->file;
    streamedSession->file = INVALID_HANDLE_VALUE;
    auto streamedPending = std::make_shared<PendingDocumentSave>();
    streamedPending->session = streamedSession;
    ProcessDocumentSave(streamedPending);
    std::wstring savedStreamHash, expectedStreamHash;
    if (!streamedPending->fileCommitted.load(std::memory_order_relaxed)
        || !streamedPending->succeeded.load(std::memory_order_relaxed)
        || streamedPending->savedByteLength != 11
        || !HashBytesChain("hello world", 11, expectedStreamHash)
        || !HashFileChain(path, savedStreamHash) || savedStreamHash != expectedStreamHash) {
        DeleteFileW(path); return 40;
    }
    g_documentSaveSession.reset();

    DocumentFileSnapshot conflictSnapshot{};
    std::wstring conflictHash;
    if (!GetFileSnapshot(path, conflictSnapshot) || !HashFileChain(path, conflictHash)) { DeleteFileW(path); return 41; }
    wchar_t conflictStagePath[MAX_PATH]{};
    if (!GetTempFileNameW(directory, L"mvs", 0, conflictStagePath)) { DeleteFileW(path); return 42; }
    auto conflictSession = std::make_shared<StagedDocumentSave>();
    conflictSession->id = L"conflict-commit";
    conflictSession->documentId = L"isolated-document";
    conflictSession->path = path;
    conflictSession->expectedSnapshot = conflictSnapshot;
    conflictSession->expectedHash = conflictHash;
    conflictSession->temporary = conflictStagePath;
    conflictSession->file = CreateFileW(conflictStagePath, GENERIC_WRITE, 0, nullptr, CREATE_ALWAYS, FILE_ATTRIBUTE_NORMAL, nullptr);
    if (conflictSession->file == INVALID_HANDLE_VALUE) { DeleteFileW(conflictStagePath); DeleteFileW(path); return 43; }
    g_documentSaveSession = conflictSession;
    if (!AppendDocumentSaveChunk(conflictSession->id, L"0", L"bWluZQ==")) {
        CloseHandle(conflictSession->file); DeleteFileW(conflictStagePath); DeleteFileW(path); return 44;
    }
    conflictSession->commitFile = conflictSession->file;
    conflictSession->file = INVALID_HANDLE_VALUE;
    if (!writeBytes("outside", 7, true)) { DeleteFileW(conflictStagePath); DeleteFileW(path); return 45; }
    auto conflictPending = std::make_shared<PendingDocumentSave>();
    conflictPending->session = conflictSession;
    ProcessDocumentSave(conflictPending);
    std::string externalContents;
    const bool externalPreserved = !conflictPending->fileCommitted.load(std::memory_order_relaxed)
        && conflictPending->response.find(L"changed on disk") != std::wstring::npos
        && ReadFileBytes(path, externalContents) && externalContents == "outside";
    g_documentSaveSession.reset();
    DeleteFileW(conflictStagePath);
    if (!externalPreserved) { DeleteFileW(path); return 46; }

    DocumentFileSnapshot saveAsSourceSnapshot{};
    if (!GetFileSnapshot(path, saveAsSourceSnapshot)) { DeleteFileW(path); return 47; }
    wchar_t saveAsTarget[MAX_PATH]{};
    if (!GetTempFileNameW(directory, L"mvs", 0, saveAsTarget)) { DeleteFileW(path); return 48; }
    DeleteFileW(saveAsTarget);
    auto saveAsSession = std::make_shared<StagedDocumentSave>();
    saveAsSession->id = L"streamed-save-as";
    saveAsSession->documentId = L"isolated-document";
    saveAsSession->sourcePath = path;
    saveAsSession->sourceSnapshot = saveAsSourceSnapshot;
    saveAsSession->sourceSnapshotValid = true;
    saveAsSession->path = saveAsTarget;
    saveAsSession->expectedExists = false;
    saveAsSession->saveAs = true;
    saveAsSession->temporary = NewStagedDocumentPath(saveAsTarget);
    saveAsSession->file = CreateFileW(saveAsSession->temporary.c_str(), GENERIC_WRITE, 0, nullptr, CREATE_NEW,
        FILE_ATTRIBUTE_NORMAL, nullptr);
    if (saveAsSession->file == INVALID_HANDLE_VALUE) {
        DeleteFileW(saveAsTarget); DeleteFileW(path); return 49;
    }
    g_documentSaveSession = saveAsSession;
    if (!AppendDocumentSaveChunk(saveAsSession->id, L"0", L"c2F2ZWQgYXM=")) {
        DeleteStagedSave(saveAsSession); DeleteFileW(saveAsTarget); DeleteFileW(path); return 50;
    }
    saveAsSession->commitFile = saveAsSession->file;
    saveAsSession->file = INVALID_HANDLE_VALUE;
    auto saveAsPending = std::make_shared<PendingDocumentSave>();
    saveAsPending->session = saveAsSession;
    ProcessDocumentSave(saveAsPending);
    std::string saveAsActual, unchangedSource;
    if (!saveAsPending->fileCommitted.load(std::memory_order_relaxed)
        || saveAsPending->savedByteLength != 8
        || !ReadFileBytes(saveAsTarget, saveAsActual) || saveAsActual != "saved as"
        || !ReadFileBytes(path, unchangedSource) || unchangedSource != "outside") {
        DeleteFileW(saveAsTarget); DeleteFileW(path); return 51;
    }
    g_documentSaveSession.reset();
    DeleteFileW(saveAsTarget);

    wchar_t committedPath[MAX_PATH]{};
    wchar_t committedStagePath[MAX_PATH]{};
    wchar_t committedSidecarPath[MAX_PATH]{};
    if (!GetTempFileNameW(directory, L"mvc", 0, committedPath)
        || !GetTempFileNameW(directory, L"mvs", 0, committedStagePath)
        || !GetTempFileNameW(directory, L"mvi", 0, committedSidecarPath)) {
        DeleteFileW(committedPath); DeleteFileW(committedStagePath); DeleteFileW(committedSidecarPath);
        DeleteFileW(path); return 52;
    }
    DeleteFileW(committedPath);
    const HANDLE committedStage = CreateFileW(committedStagePath, GENERIC_WRITE, 0, nullptr, CREATE_ALWAYS,
        FILE_ATTRIBUTE_NORMAL, nullptr);
    constexpr char committedText[] = "committed despite metadata lookup failure";
    DWORD committedWritten = 0;
    const bool wroteCommittedStage = committedStage != INVALID_HANDLE_VALUE
        && WriteFile(committedStage, committedText, sizeof(committedText) - 1, &committedWritten, nullptr)
        && committedWritten == sizeof(committedText) - 1 && FlushFileBuffers(committedStage);
    if (committedStage != INVALID_HANDLE_VALUE) CloseHandle(committedStage);
    std::wstring committedRecovery;
    const auto committedResult = wroteCommittedStage
        ? CommitStagedDocument(committedPath, committedStagePath, nullptr, L"", committedRecovery)
        : FileWriteResult::error;
    auto committedWithoutSnapshot = std::make_shared<PendingDocumentSave>();
    committedWithoutSnapshot->session = std::make_shared<StagedDocumentSave>();
    committedWithoutSnapshot->session->id = L"committed-without-snapshot";
    committedWithoutSnapshot->session->saveAs = true;
    committedWithoutSnapshot->session->documentId = L"isolated-document";
    if (!HashFileChain(committedPath, committedWithoutSnapshot->contentHash)) {
        DeleteFileW(committedPath); DeleteFileW(committedStagePath); DeleteFileW(committedSidecarPath);
        DeleteFileW(path); return 52;
    }
    std::vector<std::filesystem::path> committedSidecars{std::filesystem::path(committedSidecarPath)};
    ApplyDocumentCommitResult(committedResult, committedWithoutSnapshot, committedSidecars, committedRecovery, false);
    const DWORD sidecarAttributes = GetFileAttributesW(committedSidecarPath);
    std::string committedActual;
    const auto unavailableSnapshotResponse = CommittedDocumentSaveResponse(*committedWithoutSnapshot, false, nullptr);
    const bool savedDespiteSnapshotFailure = committedWithoutSnapshot->fileCommitted.load(std::memory_order_relaxed)
        && committedResult == FileWriteResult::saved
        && ReadFileBytes(committedPath, committedActual)
        && committedActual == committedText
        && !committedWithoutSnapshot->savedSnapshotAvailable
        && !committedWithoutSnapshot->succeeded.load(std::memory_order_relaxed)
        && committedWithoutSnapshot->createdImages.size() == 1
        && committedSidecars.empty()
        && sidecarAttributes != INVALID_FILE_ATTRIBUTES
        && unavailableSnapshotResponse.find(L"\"status\":\"saved\"") != std::wstring::npos
        && unavailableSnapshotResponse.find(L"\"fileSession\":null,\"rebindRequired\":true") != std::wstring::npos;
    wchar_t retryTarget[MAX_PATH]{};
    if (!savedDespiteSnapshotFailure || !GetTempFileNameW(directory, L"mvr", 0, retryTarget)) {
        DeleteFileW(committedPath); DeleteFileW(committedStagePath); DeleteFileW(committedSidecarPath);
        DeleteFileW(path); return 54;
    }
    DeleteFileW(retryTarget);
    auto retrySession = std::make_shared<StagedDocumentSave>();
    retrySession->id = L"save-as-retry-after-missing-snapshot";
    retrySession->documentId = L"isolated-document";
    retrySession->sourcePath = committedPath;
    retrySession->sourceSnapshot = saveOriginal; // Stale identity from the prior source.
    retrySession->sourceSnapshotValid = false;
    retrySession->sourceHash = committedWithoutSnapshot->contentHash;
    retrySession->path = retryTarget;
    retrySession->expectedExists = false;
    retrySession->saveAs = true;
    retrySession->temporary = NewStagedDocumentPath(retryTarget);
    retrySession->file = CreateFileW(retrySession->temporary.c_str(), GENERIC_WRITE, 0, nullptr, CREATE_NEW,
        FILE_ATTRIBUTE_NORMAL, nullptr);
    if (retrySession->file == INVALID_HANDLE_VALUE) {
        DeleteFileW(retryTarget); DeleteFileW(committedPath); DeleteFileW(committedStagePath);
        DeleteFileW(committedSidecarPath); DeleteFileW(path); return 55;
    }
    g_documentSaveSession = retrySession;
    if (!AppendDocumentSaveChunk(retrySession->id, L"0", L"cmV0cnk=")) {
        DeleteStagedSave(retrySession); DeleteFileW(retryTarget); DeleteFileW(committedPath);
        DeleteFileW(committedStagePath); DeleteFileW(committedSidecarPath); DeleteFileW(path); return 56;
    }
    retrySession->commitFile = retrySession->file;
    retrySession->file = INVALID_HANDLE_VALUE;
    auto retryPending = std::make_shared<PendingDocumentSave>();
    retryPending->session = retrySession;
    ProcessDocumentSave(retryPending);
    std::string retryActual;
    const bool retriedSaveAs = retryPending->fileCommitted.load(std::memory_order_relaxed)
        && retryPending->savedSnapshotAvailable && retryPending->succeeded.load(std::memory_order_relaxed)
        && ReadFileBytes(retryTarget, retryActual) && retryActual == "retry"
        && retrySession->sourceSnapshotValid;
    g_documentSaveSession.reset();
    if (!retriedSaveAs) {
        DeleteFileW(retryTarget); DeleteFileW(committedPath); DeleteFileW(committedStagePath);
        DeleteFileW(committedSidecarPath); DeleteFileW(path); return 57;
    }

    // A fresh snapshot is only trusted after verifying the committed hash.
    // A later external edit must still prevent another Save As from using the
    // old committed content as its source baseline.
    const HANDLE externalSource = CreateFileW(committedPath, GENERIC_WRITE, FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
        nullptr, CREATE_ALWAYS, FILE_ATTRIBUTE_NORMAL, nullptr);
    constexpr char externalCommittedSource[] = "externally changed after commit";
    DWORD externalWritten = 0;
    const bool wroteExternalSource = externalSource != INVALID_HANDLE_VALUE
        && WriteFile(externalSource, externalCommittedSource, sizeof(externalCommittedSource) - 1,
            &externalWritten, nullptr)
        && externalWritten == sizeof(externalCommittedSource) - 1 && FlushFileBuffers(externalSource);
    if (externalSource != INVALID_HANDLE_VALUE) CloseHandle(externalSource);
    wchar_t conflictRetryTarget[MAX_PATH]{};
    if (!wroteExternalSource || !GetTempFileNameW(directory, L"mvc", 0, conflictRetryTarget)) {
        DeleteFileW(retryTarget); DeleteFileW(committedPath); DeleteFileW(committedStagePath);
        DeleteFileW(committedSidecarPath); DeleteFileW(path); return 58;
    }
    DeleteFileW(conflictRetryTarget);
    auto conflictRetrySession = std::make_shared<StagedDocumentSave>();
    conflictRetrySession->id = L"save-as-retry-rejects-source-conflict";
    conflictRetrySession->documentId = L"isolated-document";
    conflictRetrySession->sourcePath = committedPath;
    conflictRetrySession->sourceSnapshot = saveOriginal;
    conflictRetrySession->sourceSnapshotValid = false;
    conflictRetrySession->sourceHash = committedWithoutSnapshot->contentHash;
    conflictRetrySession->path = conflictRetryTarget;
    conflictRetrySession->expectedExists = false;
    conflictRetrySession->saveAs = true;
    conflictRetrySession->temporary = NewStagedDocumentPath(conflictRetryTarget);
    conflictRetrySession->file = CreateFileW(conflictRetrySession->temporary.c_str(), GENERIC_WRITE, 0, nullptr, CREATE_NEW,
        FILE_ATTRIBUTE_NORMAL, nullptr);
    if (conflictRetrySession->file == INVALID_HANDLE_VALUE) {
        DeleteFileW(conflictRetryTarget); DeleteFileW(retryTarget); DeleteFileW(committedPath);
        DeleteFileW(committedStagePath); DeleteFileW(committedSidecarPath); DeleteFileW(path); return 59;
    }
    g_documentSaveSession = conflictRetrySession;
    if (!AppendDocumentSaveChunk(conflictRetrySession->id, L"0", L"bmV3")) {
        DeleteStagedSave(conflictRetrySession); DeleteFileW(conflictRetryTarget); DeleteFileW(retryTarget);
        DeleteFileW(committedPath); DeleteFileW(committedStagePath); DeleteFileW(committedSidecarPath);
        DeleteFileW(path); return 60;
    }
    conflictRetrySession->commitFile = conflictRetrySession->file;
    conflictRetrySession->file = INVALID_HANDLE_VALUE;
    auto conflictRetryPending = std::make_shared<PendingDocumentSave>();
    conflictRetryPending->session = conflictRetrySession;
    ProcessDocumentSave(conflictRetryPending);
    std::string externalSourceContents;
    const bool rejectedExternalSource = !conflictRetryPending->fileCommitted.load(std::memory_order_relaxed)
        && conflictRetryPending->response.find(L"The save request could not be completed.") != std::wstring::npos
        && GetFileAttributesW(conflictRetryTarget) == INVALID_FILE_ATTRIBUTES
        && ReadFileBytes(committedPath, externalSourceContents)
        && externalSourceContents == externalCommittedSource;
    g_documentSaveSession.reset();
    DeleteFileW(retryTarget);
    DeleteFileW(conflictRetryTarget);
    DeleteFileW(committedPath);
    DeleteFileW(committedStagePath);
    DeleteFileW(committedSidecarPath);
    if (!rejectedExternalSource) { DeleteFileW(path); return 61; }

    if (!writeBytes(nullptr, 0, true)) { DeleteFileW(path); return 9; }
    std::wstring emptyBytesHash, emptyFileHash;
    if (!HashBytesChain(nullptr, 0, emptyBytesHash) || !HashFileChain(path, emptyFileHash)
        || emptyBytesHash != emptyFileHash) { DeleteFileW(path); return 18; }
    DocumentFileSnapshot emptySnapshot{};
    if (!GetFileSnapshot(path, emptySnapshot)) { DeleteFileW(path); return 10; }
    DocumentReadSession empty;
    empty.path = path;
    empty.snapshot = emptySnapshot;
    if (!ReadFileRange(empty, 0, bytes) || !bytes.empty()) { DeleteFileW(path); return 11; }
    empty.cancelled.store(true, std::memory_order_release);
    if (ReadFileRange(empty, 0, bytes)) { DeleteFileW(path); return 12; }
    std::string multiChunk(256 * 1024 + 17, 'x');
    if (!writeBytes(multiChunk.data(), static_cast<DWORD>(multiChunk.size()), true)) { DeleteFileW(path); return 19; }
    std::wstring multiBytesHash, multiFileHash;
    if (!HashBytesChain(multiChunk.data(), multiChunk.size(), multiBytesHash)
        || !HashFileChain(path, multiFileHash) || multiBytesHash != multiFileHash) {
        DeleteFileW(path);
        return 20;
    }
    DeleteFileW(path);
    return 0;
}
#endif

std::wstring Base64String(const std::string& bytes) {
    if (bytes.empty()) return {};
    DWORD length = 0;
    if (!CryptBinaryToStringA(reinterpret_cast<const BYTE*>(bytes.data()), static_cast<DWORD>(bytes.size()),
        CRYPT_STRING_BASE64 | CRYPT_STRING_NOCRLF, nullptr, &length) || !length) return {};
    std::string encoded(length, '\0');
    if (!CryptBinaryToStringA(reinterpret_cast<const BYTE*>(bytes.data()), static_cast<DWORD>(bytes.size()),
        CRYPT_STRING_BASE64 | CRYPT_STRING_NOCRLF, encoded.data(), &length)) return {};
    if (!encoded.empty() && encoded.back() == '\0') encoded.pop_back();
    return std::wstring(encoded.begin(), encoded.end());
}

// A document path sealed for the page's edit journal. Only this Windows user
// can unseal it, and the page cannot make one for a path it was not given,
// so document.openRecovery reopens only files the user opened.
const char kRecoveryTicketEntropy[] = "Markdown Vision recovery ticket v1";

std::wstring RecoveryTicket(const std::wstring& path) {
    if (path.empty()) return {};
    DATA_BLOB input{ static_cast<DWORD>(path.size() * sizeof(wchar_t)),
        reinterpret_cast<BYTE*>(const_cast<wchar_t*>(path.data())) };
    DATA_BLOB entropy{ sizeof(kRecoveryTicketEntropy), reinterpret_cast<BYTE*>(const_cast<char*>(kRecoveryTicketEntropy)) };
    DATA_BLOB output{};
    if (!CryptProtectData(&input, nullptr, &entropy, nullptr, nullptr, CRYPTPROTECT_UI_FORBIDDEN, &output)) return {};
    std::string bytes(reinterpret_cast<const char*>(output.pbData), output.cbData);
    LocalFree(output.pbData);
    return Base64String(bytes);
}

bool OpenRecoveryTicket(const std::wstring& ticket, std::wstring& path) {
    if (ticket.empty() || ticket.size() > 16384) return false;
    DWORD size = 0;
    if (!CryptStringToBinaryW(ticket.c_str(), static_cast<DWORD>(ticket.size()), CRYPT_STRING_BASE64,
        nullptr, &size, nullptr, nullptr) || !size) return false;
    std::string sealed(size, '\0');
    if (!CryptStringToBinaryW(ticket.c_str(), static_cast<DWORD>(ticket.size()), CRYPT_STRING_BASE64,
        reinterpret_cast<BYTE*>(sealed.data()), &size, nullptr, nullptr)) return false;
    DATA_BLOB input{ size, reinterpret_cast<BYTE*>(sealed.data()) };
    DATA_BLOB entropy{ sizeof(kRecoveryTicketEntropy), reinterpret_cast<BYTE*>(const_cast<char*>(kRecoveryTicketEntropy)) };
    DATA_BLOB output{};
    if (!CryptUnprotectData(&input, nullptr, &entropy, nullptr, nullptr, CRYPTPROTECT_UI_FORBIDDEN, &output)) return false;
    const bool valid = output.cbData > 0 && output.cbData % sizeof(wchar_t) == 0;
    if (valid) path.assign(reinterpret_cast<const wchar_t*>(output.pbData), output.cbData / sizeof(wchar_t));
    LocalFree(output.pbData);
    return valid && path.find(L'\0') == std::wstring::npos;
}

bool WriteEmbeddedWebAssets(const std::filesystem::path& webDirectory) {
    try {
        for (const auto& asset : kEmbeddedWebAssets) {
            const auto destination = webDirectory / asset.path;
            std::filesystem::create_directories(destination.parent_path());

            std::string existing;
            const std::string expected(reinterpret_cast<const char*>(asset.data), asset.size);
            if (ReadFileBytes(destination.wstring(), existing) && existing == expected) continue;

            const auto temporary = destination.wstring() + L".tmp." + std::to_wstring(GetCurrentProcessId());
            {
                std::ofstream output(temporary, std::ios::binary | std::ios::trunc);
                if (!output) return false;
                output.write(reinterpret_cast<const char*>(asset.data), static_cast<std::streamsize>(asset.size));
                output.close();
                if (!output) {
                    DeleteFileW(temporary.c_str());
                    return false;
                }
            }
            if (!MoveFileExW(temporary.c_str(), destination.c_str(), MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH)) {
                DeleteFileW(temporary.c_str());
                return false;
            }
        }
    } catch (...) {
        return false;
    }
    return true;
}

bool PrepareEmbeddedWebAssets() {
    const auto adjacentWeb = std::filesystem::path(ModuleDirectory()) / L"web";
    if (std::filesystem::exists(adjacentWeb / L"index.html") && WriteEmbeddedWebAssets(adjacentWeb)) {
        g_webContentDirectory = adjacentWeb.wstring();
        return true;
    }

#ifdef MARKDOWN_VISION_ISOLATED_TEST
    // An isolated test build must never fall back to the installed app cache.
    return false;
#else
    PWSTR localAppData = nullptr;
    if (FAILED(SHGetKnownFolderPath(FOLDERID_LocalAppData, 0, nullptr, &localAppData)) || !localAppData) return false;
    const auto cacheDirectory = std::filesystem::path(localAppData) / L"Markdown Vision Native" / L"web";
    CoTaskMemFree(localAppData);
    if (!WriteEmbeddedWebAssets(cacheDirectory)) return false;
    g_webContentDirectory = cacheDirectory.wstring();
    return true;
#endif
}

void AppendJsonString(std::wstring& output, const std::wstring& value) {
    output.push_back(L'"');
    for (wchar_t ch : value) {
        switch (ch) {
        case L'\\': output += L"\\\\"; break;
        case L'"': output += L"\\\""; break;
        case L'\r': output += L"\\r"; break;
        case L'\n': output += L"\\n"; break;
        case L'\t': output += L"\\t"; break;
        default:
            if (ch < 32) {
                wchar_t escaped[7]{};
                swprintf_s(escaped, L"\\u%04x", ch);
                output += escaped;
            } else output += ch;
        }
    }
    output.push_back(L'"');
}

std::wstring JsonString(const std::wstring& value) {
    std::wstring output;
    output.reserve(value.size() + 2);
    AppendJsonString(output, value);
    return output;
}

void ReadDocumentForOpen(PendingDocumentOpen& pending, OpenDocument document) {
    if (!GetFileSnapshot(document.path, document.snapshot)
        || (document.snapshot.identity.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) != 0) return;
    document.snapshotValid = true;
    auto session = std::make_shared<DocumentReadSession>();
    session->id = NewDocumentReadSessionId();
    if (session->id.empty()) return;
    session->path = document.path;
    session->snapshot = document.snapshot;
    session->byteLength = FileSnapshotSize(document.snapshot);
    if (session->byteLength > 9007199254740991ULL) return;
    auto json = L"{\"id\":" + JsonString(pending.requestId) + L",\"result\":{\"name\":" +
        JsonString(std::filesystem::path(document.path).filename().wstring()) +
        L",\"documentId\":" + JsonString(document.id) + L",\"imageBase\":" +
        JsonString(MapDocumentImages(document)) + L",\"fileSession\":{\"id\":" + JsonString(session->id) +
        L",\"byteLength\":" + std::to_wstring(session->byteLength)
        + L",\"chunkBytes\":262144,\"contentHashAlgorithm\":\"sha256-chain-v1\",\"recoveryTicket\":"
        + JsonString(RecoveryTicket(document.path)) + L"}}}";
    pending.response = std::move(json);
    pending.readSession = std::move(session);
    pending.document = std::move(document);
}

void SetDocumentTitle(const std::wstring& path) {
    const std::wstring title = path.empty()
        ? kAppName
        : std::filesystem::path(path).filename().wstring();
    SetWindowTextW(g_window, title.c_str());
}

std::wstring& LastSelectedDirectory() {
    static std::wstring directory;
#ifndef MARKDOWN_VISION_ISOLATED_TEST
    if (directory.empty()) directory = ReadLastOpenDirectory(HKEY_CURRENT_USER, L"Software\\Markdown Vision");
#endif
    return directory;
}

void RememberLastSelectedDirectory(const std::wstring& selectedPath) {
    const auto directory = std::filesystem::path(selectedPath).parent_path().wstring();
    if (directory.empty()) return;
    LastSelectedDirectory() = directory;
#ifndef MARKDOWN_VISION_ISOLATED_TEST
    WriteLastOpenDirectory(HKEY_CURRENT_USER, L"Software\\Markdown Vision", directory);
#endif
}

#ifdef MARKDOWN_VISION_ISOLATED_TEST
// In the isolated test build only, the driver chooses the Open and Save As
// paths through the environment instead of a dialog.
std::wstring TestDialogPath(const wchar_t* name) {
    std::wstring value(32768, L'\0');
    const DWORD length = GetEnvironmentVariableW(name, value.data(), static_cast<DWORD>(value.size()));
    if (!length || length >= value.size()) return {};
    value.resize(length);
    return value;
}
#endif

std::wstring PickDocument() {
#ifdef MARKDOWN_VISION_ISOLATED_TEST
    if (auto test = TestDialogPath(L"MARKDOWN_VISION_TEST_OPEN_PATH"); !test.empty()) return test;
#endif
    auto& lastSelectedDirectory = LastSelectedDirectory();
    ComPtr<IFileOpenDialog> dialog;
    if (FAILED(CoCreateInstance(CLSID_FileOpenDialog, nullptr, CLSCTX_INPROC_SERVER,
        IID_PPV_ARGS(&dialog)))) return {};
    // The shell can persist a search-results location even in our own bucket.
    // Clear it before each open; otherwise a previous *.md search can recur.
    constexpr GUID kMarkdownOpenDialogClientGuid = {
        0x6f35b868, 0xc793, 0x4e72, { 0x90, 0xc6, 0xa6, 0xbd, 0x1e, 0xf5, 0xa4, 0x2e }
    };
    if (FAILED(dialog->SetClientGuid(kMarkdownOpenDialogClientGuid))) return {};
    // A fresh client can return E_FAIL when it has no saved state yet.
    // Still open the dialog, using an explicit normal folder below.
    dialog->ClearClientData();
    ComPtr<IShellItem> folder;
    if (!lastSelectedDirectory.empty()) {
        SHCreateItemFromParsingName(lastSelectedDirectory.c_str(), nullptr, IID_PPV_ARGS(&folder));
    }
    if (!folder) {
        SHGetKnownFolderItem(FOLDERID_Documents, KF_FLAG_DEFAULT, nullptr, IID_PPV_ARGS(&folder));
    }
    if (folder) dialog->SetFolder(folder.Get());

    const std::wstring markdownPattern = L"*.md;*.markdown;*.mdown;*.mkd";
    const std::wstring textPattern = L"*.txt";
    const COMDLG_FILTERSPEC filters[] = {
        {g_fileDialogLabels.markdown.c_str(), markdownPattern.c_str()},
        {L"JSON (*.json)", L"*.json"},
        {g_fileDialogLabels.text.c_str(), textPattern.c_str()},
    };
    // Apply the file-type filter without seeding a filename or search query.
    if (FAILED(dialog->SetFileTypes(static_cast<UINT>(std::size(filters)), filters))) return {};
    if (FAILED(dialog->SetFileTypeIndex(1)) || FAILED(dialog->SetTitle(g_fileDialogLabels.open.c_str()))) return {};

    FILEOPENDIALOGOPTIONS options{};
    if (FAILED(dialog->GetOptions(&options))) return {};
    options |= FOS_FILEMUSTEXIST | FOS_PATHMUSTEXIST | FOS_FORCEFILESYSTEM;
    if (FAILED(dialog->SetOptions(options))) return {};
    if (dialog->Show(g_window) != S_OK) return {};

    ComPtr<IShellItem> result;
    if (FAILED(dialog->GetResult(&result))) return {};
    PWSTR path = nullptr;
    const HRESULT pathResult = result->GetDisplayName(SIGDN_FILESYSPATH, &path);
    if (FAILED(pathResult) || !path) {
        CoTaskMemFree(path);
        return {};
    }
    std::wstring selectedPath(path);
    CoTaskMemFree(path);
    RememberLastSelectedDirectory(selectedPath);
    return selectedPath;
}

std::wstring PickSavePath(const OpenDocument* document) {
#ifdef MARKDOWN_VISION_ISOLATED_TEST
    if (auto test = TestDialogPath(L"MARKDOWN_VISION_TEST_SAVE_AS_PATH"); !test.empty()) return test;
#endif
    wchar_t path[32768]{};
    wcsncpy_s(path, g_fileDialogLabels.untitled.c_str(), _TRUNCATE);
    std::wstring directory = document ? std::filesystem::path(document->path).parent_path().wstring() : L"";
    if (directory.empty()) directory = LastSelectedDirectory();
    const bool isJson = document && _wcsicmp(std::filesystem::path(document->path).extension().c_str(), L".json") == 0;
    if (document) wcsncpy_s(path, document->path.c_str(), _TRUNCATE);
    OPENFILENAMEW dialog{sizeof(dialog)};
    dialog.hwndOwner = g_window;
    dialog.lpstrFile = path;
    dialog.nMaxFile = static_cast<DWORD>(std::size(path));
    std::wstring filter;
    const auto addFilter = [&](const std::wstring& label, const wchar_t* extensions) {
        filter += label + L" (";
        if (g_fileDialogLabels.rightToLeft) filter.push_back(L'\x2066');
        filter += extensions;
        if (g_fileDialogLabels.rightToLeft) filter.push_back(L'\x2069');
        filter += L")";
        filter.push_back(L'\0');
        filter += extensions;
        filter.push_back(L'\0');
    };
    addFilter(g_fileDialogLabels.markdown, L"*.md;*.markdown;*.mdown;*.mkd");
    addFilter(L"JSON", L"*.json");
    addFilter(g_fileDialogLabels.text, L"*.txt");
    addFilter(g_fileDialogLabels.all, L"*.*");
    filter.push_back(L'\0');
    dialog.lpstrFilter = filter.c_str();
    dialog.lpstrTitle = g_fileDialogLabels.save.c_str();
    dialog.lpstrInitialDir = directory.empty() ? nullptr : directory.c_str();
    dialog.nFilterIndex = isJson ? 2 : 1;
    dialog.lpstrDefExt = isJson ? L"json" : L"md";
    dialog.Flags = OFN_OVERWRITEPROMPT | OFN_PATHMUSTEXIST | OFN_NOCHANGEDIR;
    return GetSaveFileNameW(&dialog) ? std::wstring(path) : L"";
}

bool SameDocumentPath(const std::wstring& left, const std::wstring& right) {
    try {
        const auto leftFull = std::filesystem::absolute(std::filesystem::path(left)).lexically_normal().wstring();
        const auto rightFull = std::filesystem::absolute(std::filesystem::path(right)).lexically_normal().wstring();
        return _wcsicmp(leftFull.c_str(), rightFull.c_str()) == 0;
    } catch (...) {
        return false;
    }
}

std::filesystem::path NewStagedDocumentPath(const std::wstring& path) {
    GUID id{};
    wchar_t suffix[40]{};
    if (FAILED(CoCreateGuid(&id)) || !StringFromGUID2(id, suffix, static_cast<int>(std::size(suffix)))) return {};
    return std::filesystem::path(path).parent_path() /
        (std::wstring(L".markdown-vision-") + suffix + L".tmp");
}

bool WriteAll(HANDLE file, const char* bytes, size_t length) {
    size_t offset = 0;
    while (offset < length) {
        const DWORD request = static_cast<DWORD>(std::min<size_t>(length - offset, 1024 * 1024));
        DWORD written = 0;
        if (!WriteFile(file, bytes + offset, request, &written, nullptr) || !written) return false;
        offset += written;
    }
    return true;
}

bool WriteEncodedText(HANDLE file, const std::wstring& text, LineEnding ending, bool bom, bool& encodingFailed) {
    if (bom && !WriteAll(file, "\xef\xbb\xbf", 3)) return false;
    std::wstring normalized;
    normalized.reserve(32 * 1024);
    const auto flush = [&]() {
        if (normalized.empty()) return true;
        if (normalized.size() > static_cast<size_t>((std::numeric_limits<int>::max)())) return false;
        const int wideLength = static_cast<int>(normalized.size());
        const int byteLength = WideCharToMultiByte(CP_UTF8, WC_ERR_INVALID_CHARS,
            normalized.data(), wideLength, nullptr, 0, nullptr, nullptr);
        if (byteLength <= 0) { encodingFailed = true; return false; }
        std::string encoded(static_cast<size_t>(byteLength), '\0');
        if (WideCharToMultiByte(CP_UTF8, WC_ERR_INVALID_CHARS, normalized.data(), wideLength,
            encoded.data(), byteLength, nullptr, nullptr) != byteLength) { encodingFailed = true; return false; }
        if (!WriteAll(file, encoded.data(), encoded.size())) return false;
        normalized.clear();
        return true;
    };
    const auto appendEnding = [&]() {
        if (ending == LineEnding::cr || ending == LineEnding::crlf) normalized.push_back(L'\r');
        if (ending != LineEnding::cr) normalized.push_back(L'\n');
    };
    for (size_t index = 0; index < text.size(); ++index) {
        const wchar_t ch = text[index];
        if (ch == L'\r' || ch == L'\n') {
            if (ch == L'\r' && index + 1 < text.size() && text[index + 1] == L'\n') ++index;
            appendEnding();
        } else {
            normalized.push_back(ch);
        }
        if (normalized.size() >= 32 * 1024) {
            // Keep a UTF-16 surrogate pair together for strict UTF-8 conversion.
            if (!normalized.empty() && normalized.back() >= 0xd800 && normalized.back() <= 0xdbff
                && index + 1 < text.size() && text[index + 1] >= 0xdc00 && text[index + 1] <= 0xdfff) {
                normalized.pop_back();
                if (!flush()) return false;
                normalized.push_back(text[index]);
            } else if (!flush()) return false;
        }
    }
    return flush() && FlushFileBuffers(file);
}

bool WriteEncodedTextToStaging(const std::wstring& path, const std::wstring& text,
    LineEnding ending, bool bom, std::filesystem::path& temporary, bool& encodingFailed) {
    encodingFailed = false;
    temporary = NewStagedDocumentPath(path);
    if (temporary.empty()) return false;
    const HANDLE file = CreateFileW(temporary.c_str(), GENERIC_WRITE, 0, nullptr, CREATE_NEW,
        FILE_ATTRIBUTE_NORMAL, nullptr);
    if (file == INVALID_HANDLE_VALUE) return false;
    bool ok = false;
    try { ok = WriteEncodedText(file, text, ending, bom, encodingFailed); }
    catch (...) { ok = false; }
    const bool closed = CloseHandle(file) != FALSE;
    if (!ok || !closed) {
        DeleteFileW(temporary.c_str());
        temporary.clear();
        return false;
    }
    return true;
}

FileWriteResult CommitStagedDocument(const std::wstring& path, const std::filesystem::path& temporary,
    const DocumentFileSnapshot* previous, const std::wstring& previousHash,
    std::wstring& recoveryPath, const std::atomic<bool>* cancelled) {
    // A streamed save writes and flushes this same-directory staging file before
    // calling here. Recheck the destination at commit time so a long save does
    // not overwrite an external edit that happened while chunks were arriving.
    auto result = FileWriteResult::error;
    if (previous) {
        DocumentFileSnapshot current{};
        std::wstring currentHash;
        if ((cancelled && cancelled->load(std::memory_order_acquire))
            || !GetFileSnapshot(path, current) || !SameFileSnapshot(current, *previous)
            || (!previousHash.empty() && (!HashFileChain(path, currentHash, cancelled) || currentHash != previousHash))
            || (cancelled && cancelled->load(std::memory_order_acquire))) {
            result = FileWriteResult::changed;
        } else {
            const std::wstring backup = temporary.wstring() + L".bak";
            if (ReplaceFileW(path.c_str(), temporary.c_str(), backup.c_str(), 0, nullptr, nullptr)) {
                DeleteFileW(backup.c_str());
                result = FileWriteResult::saved;
            } else if (GetLastError() == ERROR_UNABLE_TO_MOVE_REPLACEMENT_2
                && !MoveFileExW(backup.c_str(), path.c_str(), MOVEFILE_WRITE_THROUGH)) {
                recoveryPath = backup;
                result = FileWriteResult::recovery;
            }
        }
    } else if (!(cancelled && cancelled->load(std::memory_order_acquire))
        && MoveFileExW(temporary.c_str(), path.c_str(), MOVEFILE_WRITE_THROUGH)) {
        result = FileWriteResult::saved;
    }
    if (result != FileWriteResult::saved) DeleteFileW(temporary.c_str());
    return result;
}

FileWriteResult ReplaceDocument(const std::wstring& path, const std::string& bytes,
    const DocumentFileSnapshot* previous,
    const std::wstring& previousHash,
    std::wstring& recoveryPath) {
    GUID id{};
    wchar_t suffix[40]{};
    if (FAILED(CoCreateGuid(&id)) || !StringFromGUID2(id, suffix, static_cast<int>(std::size(suffix)))) return FileWriteResult::error;
    const auto temporary = std::filesystem::path(path).parent_path() /
        (std::wstring(L".markdown-vision-") + suffix + L".tmp");
    const HANDLE file = CreateFileW(temporary.c_str(), GENERIC_WRITE, 0, nullptr, CREATE_NEW, FILE_ATTRIBUTE_NORMAL, nullptr);
    if (file == INVALID_HANDLE_VALUE) return FileWriteResult::error;
    size_t offset = 0;
    while (offset < bytes.size()) {
        const DWORD count = static_cast<DWORD>(std::min<size_t>(bytes.size() - offset, 1048576));
        DWORD written = 0;
        if (!WriteFile(file, bytes.data() + offset, count, &written, nullptr) || !written) break;
        offset += written;
    }
    const bool flushed = offset == bytes.size() && FlushFileBuffers(file);
    const bool closed = CloseHandle(file);
    if (!flushed || !closed) {
        DeleteFileW(temporary.c_str());
        return FileWriteResult::error;
    }
    return CommitStagedDocument(path, temporary, previous, previousHash, recoveryPath);
}

std::wstring SaveError(const std::wstring& message) {
    return L"{\"status\":\"error\",\"message\":" + JsonString(message) + L"}";
}

void RemoveCreatedImages(const std::vector<std::filesystem::path>& paths);
bool WriteManagedImage(const std::wstring& documentPath, const std::wstring& name, const std::string& bytes,
    std::vector<std::filesystem::path>& created);

void DeleteStagedSave(const std::shared_ptr<StagedDocumentSave>& session) {
    if (!session) return;
    if (session->file != INVALID_HANDLE_VALUE) {
        CloseHandle(session->file);
        session->file = INVALID_HANDLE_VALUE;
    }
    if (!session->temporary.empty()) DeleteFileW(session->temporary.c_str());
}

void CancelStagedSave() {
    ReleaseSaveTransferBuffer();
    if (!g_documentSaveSession) return;
    g_documentSaveSession->cancelled.store(true, std::memory_order_release);
    DeleteStagedSave(g_documentSaveSession);
    g_documentSaveSession.reset();
    g_saving = false;
}

bool CanBeginDocumentSave(const OpenDocument& document, const std::wstring& bom, const std::wstring& ending) {
    return document.snapshotValid && document.encodingVerified && document.validUtf8
        && document.lineEnding != LineEnding::mixed
        && (bom == L"0" || bom == L"1")
        && (ending == L"0" || ending == L"1" || ending == L"2")
        && (bom == L"1") == document.bom
        && !(ending == L"0" && document.lineEnding != LineEnding::lf)
        && !(ending == L"1" && document.lineEnding != LineEnding::crlf)
        && !(ending == L"2" && document.lineEnding != LineEnding::cr);
}

void BeginDocumentSaveStream(const std::wstring& requestId, const std::wstring& documentId,
    const std::wstring& bom, const std::wstring& ending) {
    const OpenDocument* document = g_document && g_document->id == documentId ? &*g_document : nullptr;
    if (document && !document->snapshotValid) {
        Resolve(requestId, SaveError(L"The file changed on disk or is unavailable. Use Save As to keep your edits in a separate copy."));
        return;
    }
    if (g_saving || g_pendingDocumentOpen || !document || !CanBeginDocumentSave(*document, bom, ending)) {
        Resolve(requestId, SaveError(L"The save request could not be completed."));
        return;
    }
    std::shared_ptr<StagedDocumentSave> session;
    try {
        session = std::make_shared<StagedDocumentSave>();
        session->id = NewDocumentReadSessionId();
        if (session->id.empty()) { Resolve(requestId, SaveError(L"The save request could not be completed.")); return; }
        session->documentId = document->id;
        session->path = document->path;
        session->sourcePath = document->path;
        session->sourceSnapshot = document->snapshot;
        session->sourceSnapshotValid = document->snapshotValid;
        session->sourceHash = document->verifiedContentHash;
        session->expectedSnapshot = document->snapshot;
        session->expectedHash = document->verifiedContentHash;
        session->expectedExists = true;
        session->bom = document->bom;
        session->lineEnding = document->lineEnding;
        session->temporary = NewStagedDocumentPath(document->path);
        if (session->temporary.empty()) { Resolve(requestId, SaveError(L"The save request could not be completed.")); return; }
        session->file = CreateFileW(session->temporary.c_str(), GENERIC_WRITE, 0, nullptr, CREATE_NEW,
            FILE_ATTRIBUTE_NORMAL, nullptr);
        if (session->file == INVALID_HANDLE_VALUE) {
            Resolve(requestId, SaveError(L"Windows could not save the file. Check that the file is writable, or use Save As."));
            return;
        }
        g_documentSaveSession = session;
        g_saving = true;
        Resolve(requestId, L"{\"status\":\"ready\",\"saveId\":" + JsonString(session->id) + L"}");
    } catch (...) {
        if (g_documentSaveSession == session) {
            g_documentSaveSession.reset();
            g_saving = false;
        }
        DeleteStagedSave(session);
        Resolve(requestId, SaveError(L"The save request could not be completed."));
    }
}

void BeginDocumentSaveAsStream(const std::wstring& requestId, const std::wstring& documentId,
    const std::wstring& bom, const std::wstring& ending) {
    const OpenDocument* document = g_document && g_document->id == documentId ? &*g_document : nullptr;
    if (g_saving || g_pendingDocumentOpen || !document || !document->encodingVerified
        || (bom != L"0" && bom != L"1") || (ending != L"0" && ending != L"1" && ending != L"2")) {
        Resolve(requestId, SaveError(L"The save request could not be completed."));
        return;
    }

    const std::wstring destination = PickSavePath(document);
    if (destination.empty()) {
        Resolve(requestId, CommDlgExtendedError()
            ? SaveError(L"Windows could not open the Save As dialog.") : L"{\"status\":\"canceled\"}");
        return;
    }
    const DWORD attributes = GetFileAttributesW(destination.c_str());
    const bool destinationExists = attributes != INVALID_FILE_ATTRIBUTES;
    if (destinationExists && (attributes & FILE_ATTRIBUTE_DIRECTORY)) {
        Resolve(requestId, SaveError(L"Windows could not read the selected destination."));
        return;
    }
    if (!destinationExists) {
        const DWORD error = GetLastError();
        if (error != ERROR_FILE_NOT_FOUND && error != ERROR_PATH_NOT_FOUND) {
            Resolve(requestId, SaveError(L"Windows could not read the selected destination."));
            return;
        }
    }

    std::shared_ptr<StagedDocumentSave> session;
    try {
        session = std::make_shared<StagedDocumentSave>();
        session->id = NewDocumentReadSessionId();
        if (session->id.empty()) { Resolve(requestId, SaveError(L"The save request could not be completed.")); return; }
        session->documentId = document->id;
        session->sourcePath = document->path;
        session->sourceSnapshot = document->snapshot;
        session->sourceSnapshotValid = document->snapshotValid;
        session->sourceHash = document->verifiedContentHash;
        session->path = destination;
        session->expectedExists = destinationExists;
        if (destinationExists) {
            if (!GetFileSnapshot(destination, session->expectedSnapshot)) {
                Resolve(requestId, SaveError(L"Windows could not read the selected destination."));
                return;
            }
            if (SameDocumentPath(destination, document->path) && document->snapshotValid
                && !SameFileSnapshot(session->expectedSnapshot, document->snapshot)) {
                Resolve(requestId, SaveError(L"The destination changed on disk. Use Save As to preserve your edits."));
                return;
            }
            if (SameDocumentPath(destination, document->path)) {
                if (document->verifiedContentHash.size() != 64) {
                    Resolve(requestId, SaveError(L"The destination changed on disk. Use Save As to preserve your edits."));
                    return;
                }
                session->expectedHash = document->verifiedContentHash;
            }
        }
        session->saveAs = true;
        session->bom = bom == L"1";
        session->lineEnding = ending == L"0" ? LineEnding::lf : ending == L"1" ? LineEnding::crlf : LineEnding::cr;
        session->temporary = NewStagedDocumentPath(destination);
        if (session->temporary.empty()) { Resolve(requestId, SaveError(L"The save request could not be completed.")); return; }
        session->file = CreateFileW(session->temporary.c_str(), GENERIC_WRITE, 0, nullptr, CREATE_NEW,
            FILE_ATTRIBUTE_NORMAL, nullptr);
        if (session->file == INVALID_HANDLE_VALUE) {
            Resolve(requestId, SaveError(L"Windows could not save the file. Check that the file is writable, or use Save As."));
            return;
        }
        g_documentSaveSession = session;
        g_saving = true;
        Resolve(requestId, L"{\"status\":\"ready\",\"saveId\":" + JsonString(session->id) + L"}");
    } catch (...) {
        if (g_documentSaveSession == session) {
            g_documentSaveSession.reset();
            g_saving = false;
        }
        DeleteStagedSave(session);
        Resolve(requestId, SaveError(L"The save request could not be completed."));
    }
}

bool DecodeSaveChunk(const std::wstring& encoded, std::string& bytes) {
    if (encoded.empty() || encoded.size() > (kMaximumSaveChunkBytes * 4 / 3) + 8) return false;
    DWORD size = 0;
    if (!CryptStringToBinaryW(encoded.c_str(), static_cast<DWORD>(encoded.size()), CRYPT_STRING_BASE64,
        nullptr, &size, nullptr, nullptr) || size == 0 || size > kMaximumSaveChunkBytes) return false;
    bytes.resize(size);
    if (!CryptStringToBinaryW(encoded.c_str(), static_cast<DWORD>(encoded.size()), CRYPT_STRING_BASE64,
        reinterpret_cast<BYTE*>(bytes.data()), &size, nullptr, nullptr) || size != bytes.size()) {
        bytes.clear();
        return false;
    }
    return true;
}

// Checks the session and the chunk's sequence number; a bad one fails the save.
StagedDocumentSave* SaveSessionForChunk(const std::wstring& saveId, const std::wstring& sequenceText) {
    const auto& session = g_documentSaveSession;
    if (!session || session->id != saveId || session->file == INVALID_HANDLE_VALUE || session->failed
        || session->cancelled.load(std::memory_order_acquire)
        || sequenceText.empty() || sequenceText.find_first_not_of(L"0123456789") != std::wstring::npos) return nullptr;
    uint64_t sequence = 0;
    try { sequence = std::stoull(sequenceText); } catch (...) { session->failed = true; return nullptr; }
    if (sequence != session->nextSequence) { session->failed = true; return nullptr; }
    return session.get();
}

bool WriteDocumentSaveBytes(StagedDocumentSave& session, const void* data, size_t size) {
    bool accepted = false;
    try {
        accepted = size > 0 && session.bytesWritten <= 9007199254740991ULL - size
            && WriteAll(session.file, static_cast<const char*>(data), size);
    } catch (...) {
        accepted = false;
    }
    if (!accepted) {
        session.failed = true;
        return false;
    }
    session.bytesWritten += size;
    ++session.nextSequence;
    return true;
}

bool AppendDocumentSaveChunk(const std::wstring& saveId, const std::wstring& sequenceText,
    const std::wstring& encoded) {
    StagedDocumentSave* session = SaveSessionForChunk(saveId, sequenceText);
    if (!session) return false;
    std::string bytes;
    bool decoded = false;
    try { decoded = DecodeSaveChunk(encoded, bytes); } catch (...) { decoded = false; }
    if (!decoded) {
        session->failed = true;
        return false;
    }
    return WriteDocumentSaveBytes(*session, bytes.data(), bytes.size());
}

void ReleaseSaveTransferBuffer() {
    if (g_saveTransferBuffer) g_saveTransferBuffer->Close();
    g_saveTransferBuffer.Reset();
    g_saveTransferBytes = nullptr;
    g_saveTransferSaveId.clear();
}

// Gives the page a writable buffer for this save. The answer is the buffer
// itself (named by the request), or false when shared buffers are missing.
void PostSaveTransferBuffer(const std::wstring& requestId, const std::wstring& saveId) {
    ReleaseSaveTransferBuffer();
    const auto& session = g_documentSaveSession;
    ComPtr<ICoreWebView2Environment12> environment;
    ComPtr<ICoreWebView2_17> view;
    ComPtr<ICoreWebView2SharedBuffer> buffer;
    BYTE* target = nullptr;
    bool posted = session && session->id == saveId && !session->failed
        && g_environment && g_webView && SUCCEEDED(g_environment.As(&environment)) && environment
        && SUCCEEDED(g_webView.As(&view)) && view
        && SUCCEEDED(environment->CreateSharedBuffer(kSaveTransferBufferBytes, &buffer)) && buffer
        && SUCCEEDED(buffer->get_Buffer(&target)) && target;
    if (posted) {
        const std::wstring data = L"{\"mvSaveBuffer\":" + JsonString(requestId) + L"}";
        posted = SUCCEEDED(view->PostSharedBufferToScript(buffer.Get(), COREWEBVIEW2_SHARED_BUFFER_ACCESS_READ_WRITE,
            data.c_str()));
    }
    if (!posted) {
        if (buffer) buffer->Close();
        Resolve(requestId, L"false");
        return;
    }
    g_saveTransferBuffer = buffer;
    g_saveTransferBytes = target;
    g_saveTransferSaveId = saveId;
}

bool AppendSharedDocumentSaveChunk(const std::wstring& saveId, const std::wstring& sequenceText,
    const std::wstring& lengthText) {
    if (!g_saveTransferBytes || g_saveTransferSaveId != saveId) return false;
    StagedDocumentSave* session = SaveSessionForChunk(saveId, sequenceText);
    if (!session) return false;
    uint64_t length = 0;
    if (lengthText.empty() || lengthText.find_first_not_of(L"0123456789") != std::wstring::npos
        || lengthText.size() > 9) {
        session->failed = true;
        return false;
    }
    length = std::stoull(lengthText);
    if (length < 1 || length > kSaveTransferBufferBytes) {
        session->failed = true;
        return false;
    }
    return WriteDocumentSaveBytes(*session, g_saveTransferBytes, static_cast<size_t>(length));
}

// Writes a range of an open file's bytes into the save, for pages the
// document still holds unchanged. The read checks that the file has not
// changed since it was opened; any failure fails the save.
bool CopyDocumentSaveRange(const std::wstring& saveId, const std::wstring& sequenceText,
    const std::wstring& readSessionId, const std::wstring& offsetText, const std::wstring& lengthText) {
    StagedDocumentSave* session = SaveSessionForChunk(saveId, sequenceText);
    if (!session) return false;
    const auto number = [](const std::wstring& text, uint64_t& value) {
        if (text.empty() || text.size() > 16 || text.find_first_not_of(L"0123456789") != std::wstring::npos) return false;
        value = std::stoull(text);
        return value <= 9007199254740991ULL;
    };
    uint64_t offset = 0;
    uint64_t length = 0;
    const auto found = g_documentReadSessions.find(readSessionId);
    if (!number(offsetText, offset) || !number(lengthText, length) || length < 1 || length > kMaximumSaveCopyBytes
        || found == g_documentReadSessions.end() || offset > found->second->byteLength
        || length > found->second->byteLength - offset) {
        session->failed = true;
        return false;
    }
    std::string bytes;
    if (!ReadFileSpan(*found->second, offset, static_cast<size_t>(length), bytes) || bytes.size() != length) {
        session->failed = true;
        return false;
    }
    return WriteDocumentSaveBytes(*session, bytes.data(), bytes.size());
}

bool ParseSaveCounter(const std::wstring& value, uint64_t& parsed) {
    if (value.empty() || value.find_first_not_of(L"0123456789") != std::wstring::npos) return false;
    try { parsed = std::stoull(value); } catch (...) { return false; }
    return parsed <= 9007199254740991ULL;
}

void BeginCommitDocumentSave(const std::wstring& requestId, const std::wstring& saveId,
    const std::optional<uint64_t>& chunkCount = std::nullopt,
    const std::optional<uint64_t>& writtenBytes = std::nullopt,
    std::vector<std::wstring> imageReferences = {},
    std::vector<std::wstring> requiredImageReferences = {}) {
    ReleaseSaveTransferBuffer();
    const auto session = g_documentSaveSession;
    if (!session || session->id != saveId || session->file == INVALID_HANDLE_VALUE || session->failed
        || session->cancelled.load(std::memory_order_acquire)
        || (chunkCount && *chunkCount != session->nextSequence)
        || (writtenBytes && *writtenBytes != session->bytesWritten)
        || (session->saveAs && (!chunkCount || !writtenBytes))) {
        Resolve(requestId, SaveError(L"The save request could not be completed."));
        CancelStagedSave();
        return;
    }
    if (chunkCount && writtenBytes) {
        const auto containsReference = [&](const std::wstring& name) {
            return std::any_of(imageReferences.begin(), imageReferences.end(), [&](const auto& reference) {
                return _wcsicmp(reference.c_str(), name.c_str()) == 0;
            });
        };
        if (std::any_of(requiredImageReferences.begin(), requiredImageReferences.end(),
            [&](const auto& name) { return !containsReference(name); })) {
            Resolve(requestId, SaveError(L"The save request could not be completed."));
            CancelStagedSave();
            return;
        }
        session->imageReferences = std::move(imageReferences);
        session->requiredImageReferences = std::move(requiredImageReferences);
    }
    if (!SetTimer(g_window, kDocumentSaveTimer, 20, nullptr)) {
        Resolve(requestId, SaveError(L"Windows could not save the file. Check that the file is writable, or use Save As."));
        CancelStagedSave();
        return;
    }
    try {
        auto pending = std::make_shared<PendingDocumentSave>();
        pending->requestId = requestId;
        pending->session = session;
        session->commitFile = session->file;
        session->file = INVALID_HANDLE_VALUE;
        g_pendingDocumentSave = pending;
        std::thread([pending]() { ProcessDocumentSave(pending); }).detach();
    } catch (...) {
        KillTimer(g_window, kDocumentSaveTimer);
        g_pendingDocumentSave.reset();
        if (session->commitFile != INVALID_HANDLE_VALUE) {
            CloseHandle(session->commitFile);
            session->commitFile = INVALID_HANDLE_VALUE;
        }
        Resolve(requestId, SaveError(L"The save request could not be completed."));
        CancelStagedSave();
    }
}

void ProcessDocumentSave(const std::shared_ptr<PendingDocumentSave>& pending) {
    try {
        auto& session = *pending->session;
        const bool cancelledBeforeFlush = session.cancelled.load(std::memory_order_acquire);
        bool flushed = cancelledBeforeFlush;
        if (session.commitFile != INVALID_HANDLE_VALUE) {
            flushed = !cancelledBeforeFlush && FlushFileBuffers(session.commitFile) != FALSE;
            const bool closed = CloseHandle(session.commitFile) != FALSE;
            session.commitFile = INVALID_HANDLE_VALUE;
            flushed = flushed && closed;
        }
        if (cancelledBeforeFlush) {
            pending->response = L"{\"status\":\"canceled\"}";
        } else if (!flushed) {
            pending->response = SaveError(L"Windows could not save the file. Check that the file is writable, or use Save As.");
        } else if (session.cancelled.load(std::memory_order_acquire)
            || !HashFileChain(session.temporary.wstring(), pending->contentHash, &session.cancelled)) {
            pending->response = session.cancelled.load(std::memory_order_acquire)
                ? L"{\"status\":\"canceled\"}"
                : SaveError(L"Windows could not save the file. Check that the file is writable, or use Save As.");
        } else {
            std::vector<std::filesystem::path> createdImages;
            bool imagesReady = true;
            if (session.saveAs) {
                DocumentFileSnapshot sourceNow{};
                imagesReady = !session.cancelled.load(std::memory_order_acquire)
                    && ValidateSaveAsSourceSnapshot(session, sourceNow, &session.cancelled);
                const auto isRequired = [&](const std::wstring& name) {
                    return std::any_of(session.requiredImageReferences.begin(), session.requiredImageReferences.end(),
                        [&](const auto& required) { return _wcsicmp(required.c_str(), name.c_str()) == 0; });
                };
                for (const auto& name : session.imageReferences) {
                    if (!imagesReady || session.cancelled.load(std::memory_order_acquire)) { imagesReady = false; break; }
                    const auto staged = std::find_if(g_stagedImages.begin(), g_stagedImages.end(),
                        [&](const auto& entry) { return _wcsicmp(entry.first.c_str(), name.c_str()) == 0; });
                    std::optional<std::string> copied;
                    const std::string* bytes = staged == g_stagedImages.end() ? nullptr : &staged->second;
                    if (!bytes) {
                        copied = ReadManagedImage(session.sourcePath, name);
                        if (copied) bytes = &*copied;
                    }
                    if (!bytes) {
                        if (isRequired(name)) imagesReady = false;
                        continue;
                    }
                    if (!WriteManagedImage(session.path, name, *bytes, createdImages) && isRequired(name)) {
                        imagesReady = false;
                    }
                }
                if (imagesReady) {
                    DocumentFileSnapshot sourceAfterImages{};
                    imagesReady = !session.cancelled.load(std::memory_order_acquire)
                        && ValidateSaveAsSourceSnapshot(session, sourceAfterImages, &session.cancelled);
                }
            }
            if (!imagesReady) {
                RemoveCreatedImages(createdImages);
                pending->response = session.cancelled.load(std::memory_order_acquire)
                    ? L"{\"status\":\"canceled\"}"
                    : SaveError(L"The save request could not be completed.");
                pending->ready.store(true, std::memory_order_release);
                return;
            }
            std::wstring recoveryPath;
            const DocumentFileSnapshot* expected = session.expectedExists ? &session.expectedSnapshot : nullptr;
            const auto result = CommitStagedDocument(session.path, session.temporary,
                expected, session.expectedHash, recoveryPath, &session.cancelled);
            const bool snapshotAvailable = result == FileWriteResult::saved
                && GetFileSnapshot(session.path, pending->savedSnapshot);
            ApplyDocumentCommitResult(result, pending, createdImages, recoveryPath, snapshotAvailable);
        }
    } catch (...) {
        pending->response = SaveError(L"The save request could not be completed.");
    }
    pending->ready.store(true, std::memory_order_release);
}

void FinishDocumentSave() {
    if (!g_pendingDocumentSave || !g_pendingDocumentSave->ready.load(std::memory_order_acquire)) return;
    KillTimer(g_window, kDocumentSaveTimer);
    auto pending = std::move(g_pendingDocumentSave);
    std::wstring response = pending->response;
    bool sessionAttached = false;
    if (pending->fileCommitted.load(std::memory_order_relaxed) && g_document
        && g_document->id == pending->session->documentId) {
        if (pending->session->saveAs) {
            g_document->path = pending->session->path;
            g_document->bom = pending->session->bom;
            g_document->lineEnding = pending->session->lineEnding;
            g_document->validUtf8 = true;
            g_document->encodingVerified = true;
            RememberLastSelectedDirectory(g_document->path);
            const auto& savedImages = pending->session->imageReferences;
            g_stagedImages.erase(std::remove_if(g_stagedImages.begin(), g_stagedImages.end(), [&](const auto& entry) {
                return std::any_of(savedImages.begin(), savedImages.end(), [&](const auto& name) {
                    return _wcsicmp(entry.first.c_str(), name.c_str()) == 0;
                });
            }), g_stagedImages.end());
        }
        if (pending->savedSnapshotAvailable) {
            g_document->snapshot = pending->savedSnapshot;
            g_document->snapshotValid = true;
        } else {
            g_document->snapshotValid = false;
        }
        g_document->verifiedContentHash = pending->contentHash;
        for (auto& entry : g_documentReadSessions) entry.second->cancelled.store(true, std::memory_order_release);
        g_documentReadSessions.clear();
        if (pending->succeeded.load(std::memory_order_relaxed)) {
            try {
                auto readSession = std::make_shared<DocumentReadSession>();
                readSession->id = pending->readSessionId;
                readSession->path = pending->session->path;
                readSession->snapshot = pending->savedSnapshot;
                readSession->byteLength = pending->savedByteLength;
                g_documentReadSessions.emplace(readSession->id, std::move(readSession));
                sessionAttached = true;
            } catch (...) {
                sessionAttached = false;
            }
        }
    }
    if (pending->fileCommitted.load(std::memory_order_relaxed)) {
        const OpenDocument* savedDocument = g_document && g_document->id == pending->session->documentId
            ? &*g_document : nullptr;
        response = CommittedDocumentSaveResponse(*pending, sessionAttached, savedDocument);
    }
    DeleteStagedSave(pending->session);
    g_documentSaveSession.reset();
    g_saving = false;
    Resolve(pending->requestId, response);
}

void RemoveCreatedImages(const std::vector<std::filesystem::path>& paths) {
    for (const auto& path : paths) DeleteFileW(path.c_str());
}

bool WriteManagedImage(const std::wstring& documentPath, const std::wstring& name, const std::string& bytes,
    std::vector<std::filesystem::path>& created) {
    if (!IsValidStagedImage(name, bytes)) return false;
    std::error_code error;
    const auto parent = std::filesystem::canonical(std::filesystem::path(documentPath).parent_path(), error);
    if (error) return false;
    const auto unverifiedFolder = parent / L"assets";
    std::filesystem::create_directories(unverifiedFolder, error);
    if (error) return false;
    const auto folderStatus = std::filesystem::symlink_status(unverifiedFolder, error);
    if (error || std::filesystem::is_symlink(folderStatus)) return false;
    const auto folder = std::filesystem::canonical(unverifiedFolder, error);
    if (error || !IsPathWithin(folder, parent)) return false;
    const auto imagePath = folder / name;
    HANDLE file = CreateFileW(imagePath.c_str(), GENERIC_WRITE, 0, nullptr, CREATE_NEW, FILE_ATTRIBUTE_NORMAL, nullptr);
    if (file == INVALID_HANDLE_VALUE) {
        const auto status = std::filesystem::symlink_status(imagePath, error);
        if (error || std::filesystem::is_symlink(status) || !std::filesystem::is_regular_file(status)) return false;
        const auto existingPath = std::filesystem::canonical(imagePath, error);
        if (error || !IsPathWithin(existingPath, folder)) return false;
        const auto size = std::filesystem::file_size(existingPath, error);
        if (error || size > 25 * 1024 * 1024) return false;
        std::ifstream existingFile(existingPath, std::ios::binary);
        if (!existingFile) return false;
        std::string existing;
        char buffer[16384];
        while (existingFile.read(buffer, sizeof(buffer)) || existingFile.gcount()) {
            existing.append(buffer, static_cast<size_t>(existingFile.gcount()));
            if (existing.size() > 25 * 1024 * 1024) return false;
        }
        return existingFile.eof() && !existingFile.bad() && existing == bytes;
    }
    DWORD written = 0;
    const bool ok = WriteFile(file, bytes.data(), static_cast<DWORD>(bytes.size()), &written, nullptr)
        && written == bytes.size() && FlushFileBuffers(file);
    CloseHandle(file);
    if (!ok) {
        DeleteFileW(imagePath.c_str());
        return false;
    }
    created.push_back(imagePath);
    return true;
}

std::wstring SaveDocument(const std::wstring& id, const std::wstring& text, bool saveAs,
    const std::vector<std::wstring>& imageReferences) {
    const OpenDocument* current = g_document && g_document->id == id ? &*g_document : nullptr;
    if (!id.empty() && !current && !saveAs) return SaveError(L"This document is no longer open. Reopen the file or use Save As.");
    const bool choosePath = saveAs || !current;
    if (!choosePath && (!current->encodingVerified || !current->validUtf8)) {
        return SaveError(L"Use Save As to create a UTF-8 copy of this file.");
    }
    if (!choosePath && current->lineEnding == LineEnding::mixed) {
        return SaveError(L"This file uses mixed line endings. Use Save As to create a copy with consistent line endings.");
    }

    OpenDocument next;
    next.path = choosePath ? PickSavePath(current) : current->path;
    if (next.path.empty()) {
        if (CommDlgExtendedError()) return SaveError(L"Windows could not open the Save As dialog.");
        return L"{\"status\":\"canceled\"}";
    }
    if (current && current->validUtf8 && current->lineEnding != LineEnding::mixed) {
        next.lineEnding = current->lineEnding;
        next.bom = current->bom;
    }
    const auto managedImages = ReferencedManagedImages(text);
    std::vector<std::wstring> imagesToCopy;
    std::set<std::wstring> seenImages;
    for (const auto& name : managedImages) {
        imagesToCopy.push_back(name);
        seenImages.insert(name);
    }
    if (choosePath) {
        for (const auto& name : imageReferences) {
            if (seenImages.insert(name).second) imagesToCopy.push_back(name);
        }
        for (const auto& entry : g_stagedImages) {
            if (seenImages.insert(entry.first).second) imagesToCopy.push_back(entry.first);
        }
        if (current) {
            const auto existingImages = ManagedImagesInDocument(current->path);
            for (const auto& name : existingImages) {
                if (seenImages.insert(name).second) imagesToCopy.push_back(name);
            }
        }
    }
    std::vector<std::filesystem::path> createdImages;
    size_t preservedImageBytes = 0;
    for (const auto& name : imagesToCopy) {
        const bool required = managedImages.find(name) != managedImages.end();
        const auto staged = std::find_if(g_stagedImages.begin(), g_stagedImages.end(),
            [&](const auto& entry) { return entry.first == name; });
        std::optional<std::string> copied;
        const std::string* image = staged == g_stagedImages.end() ? nullptr : &staged->second;
        if (!image && choosePath && current) {
            copied = ReadManagedImage(current->path, name);
            if (copied) image = &*copied;
        }
        if (!image) {
            if (choosePath && managedImages.find(name) != managedImages.end()) {
                RemoveCreatedImages(createdImages);
                return SaveError(L"The save request could not be completed.");
            }
            continue;
        }
        if (!required) {
            if (preservedImageBytes + image->size() > 100 * 1024 * 1024) continue;
            preservedImageBytes += image->size();
        }
        if (!WriteManagedImage(next.path, name, *image, createdImages)) {
            if (required) {
                RemoveCreatedImages(createdImages);
                return SaveError(L"The save request could not be completed.");
            }
        }
    }

    DocumentFileSnapshot confirmed{};
    const DocumentFileSnapshot* previous = !choosePath ? &current->snapshot : nullptr;
    std::wstring previousHash = !choosePath ? current->verifiedContentHash : L"";
    if (choosePath && GetFileAttributesW(next.path.c_str()) != INVALID_FILE_ATTRIBUTES) {
        if (!GetFileSnapshot(next.path, confirmed)) {
            RemoveCreatedImages(createdImages);
            return SaveError(L"Windows could not read the selected destination.");
        }
        if (!HashFileChain(next.path, previousHash)) {
            RemoveCreatedImages(createdImages);
            return SaveError(L"Windows could not read the selected destination.");
        }
        previous = &confirmed;
    }
    std::filesystem::path temporary;
    bool encodingFailed = false;
    if (!WriteEncodedTextToStaging(next.path, text, next.lineEnding, next.bom, temporary, encodingFailed)) {
        RemoveCreatedImages(createdImages);
        if (encodingFailed) return SaveError(L"The draft could not be encoded as UTF-8.");
        return SaveError(L"Windows could not save the file. Check that the file is writable, or use Save As.");
    }
    if (!HashFileChain(temporary.wstring(), next.verifiedContentHash)) {
        DeleteFileW(temporary.c_str());
        RemoveCreatedImages(createdImages);
        return SaveError(L"Windows could not save the file. Check that the file is writable, or use Save As.");
    }
    std::wstring recoveryPath;
    switch (CommitStagedDocument(next.path, temporary, previous, previousHash, recoveryPath)) {
    case FileWriteResult::changed:
        RemoveCreatedImages(createdImages);
        return SaveError(L"The file changed on disk or is unavailable. Use Save As to keep your edits in a separate copy.");
    case FileWriteResult::error:
        RemoveCreatedImages(createdImages);
        return SaveError(L"Windows could not save the file. Check that the file is writable, or use Save As.");
    case FileWriteResult::recovery:
        RemoveCreatedImages(createdImages);
        return SaveError(L"Windows could not restore the original file during the save. The original is at " + recoveryPath);
    case FileWriteResult::saved:
        break;
    }
    if (choosePath) RememberLastSelectedDirectory(next.path);
    g_stagedImages.erase(std::remove_if(g_stagedImages.begin(), g_stagedImages.end(), [&](const auto& entry) {
        return managedImages.find(entry.first) != managedImages.end();
    }), g_stagedImages.end());
    next.id = choosePath ? std::to_wstring(++g_documentSequence) : current->id;
    next.encodingVerified = true;
    if (!GetFileSnapshot(next.path, next.snapshot)) {
        return SaveError(L"Windows could not save the file. Check that the file is writable, or use Save As.");
    }
    next.snapshotValid = true;
    const auto json = L"{\"status\":\"saved\",\"documentId\":" + JsonString(next.id) + L",\"name\":" +
        JsonString(std::filesystem::path(next.path).filename().wstring()) + L",\"imageBase\":" +
        JsonString(MapDocumentImages(next)) + L"}";
    g_document = std::move(next);
    return json;
}

std::wstring DecodeSavePayload(const std::wstring& text) {
    std::wstring output;
    output.reserve(text.size());
    for (size_t i = 0; i < text.size(); ++i) {
        if (text[i] == L'%' && i + 2 < text.size()) {
            if (text.compare(i, 3, L"%00") == 0) { output += L'\0'; i += 2; continue; }
            if (text.compare(i, 3, L"%25") == 0) { output += L'%'; i += 2; continue; }
        }
        output += text[i];
    }
    return output;
}

bool IsLocalAppMessage(ICoreWebView2WebMessageReceivedEventArgs* args) {
    LPWSTR url = nullptr;
    if (FAILED(args->get_Source(&url)) || !url) return false;
    constexpr wchar_t appUrl[] = L"https://markdownvision-app.invalid/index.html";
    constexpr size_t appUrlLength = std::size(appUrl) - 1;
    if (_wcsnicmp(url, appUrl, appUrlLength) == 0 &&
        (url[appUrlLength] == L'\0' || url[appUrlLength] == L'#' || url[appUrlLength] == L'?')) {
        CoTaskMemFree(url);
        return true;
    }
    wchar_t path[32768]{};
    DWORD length = static_cast<DWORD>(std::size(path));
    const HRESULT parsed = PathCreateFromUrlW(url, path, &length, 0);
    CoTaskMemFree(url);
    const auto expected = std::filesystem::path(g_webContentDirectory) / L"index.html";
    return SUCCEEDED(parsed) && _wcsicmp(path, expected.c_str()) == 0;
}

int CALLBACK CollectFont(const LOGFONTW* font, const TEXTMETRICW*, DWORD, LPARAM value) {
    auto* fonts = reinterpret_cast<std::vector<std::wstring>*>(value);
    if (font->lfFaceName[0] != L'@') fonts->push_back(font->lfFaceName);
    return 1;
}

std::wstring FontJson() {
    std::vector<std::wstring> fonts;
    HDC dc = GetDC(g_window);
    LOGFONTW query{};
    query.lfCharSet = DEFAULT_CHARSET;
    EnumFontFamiliesExW(dc, &query, CollectFont, reinterpret_cast<LPARAM>(&fonts), 0);
    ReleaseDC(g_window, dc);
    std::sort(fonts.begin(), fonts.end());
    fonts.erase(std::unique(fonts.begin(), fonts.end()), fonts.end());
    std::wstring json = L"[";
    for (size_t i = 0; i < fonts.size(); ++i) {
        if (i) json += L",";
        json += JsonString(fonts[i]);
    }
    return json + L"]";
}

void Resolve(const std::wstring& id, const std::wstring& result) {
    if (!g_webView) return;
    auto message = L"{\"id\":" + JsonString(id) + L",\"result\":";
    message.reserve(message.size() + result.size() + 1);
    message.append(result);
    message.push_back(L'}');
    g_webView->PostWebMessageAsJson(message.c_str());
}

// Private memory of the largest renderer process, or 0 if it can't be read.
uint64_t RendererPrivateBytes() {
    ComPtr<ICoreWebView2Environment8> environment;
    ComPtr<ICoreWebView2ProcessInfoCollection> processes;
    UINT32 count = 0;
    if (!g_environment || FAILED(g_environment.As(&environment)) || !environment
        || FAILED(environment->GetProcessInfos(&processes)) || !processes || FAILED(processes->get_Count(&count))) return 0;
    uint64_t largest = 0;
    for (UINT32 index = 0; index < count; ++index) {
        ComPtr<ICoreWebView2ProcessInfo> info;
        COREWEBVIEW2_PROCESS_KIND kind{};
        INT32 processId = 0;
        if (FAILED(processes->GetValueAtIndex(index, &info)) || FAILED(info->get_Kind(&kind))
            || kind != COREWEBVIEW2_PROCESS_KIND_RENDERER || FAILED(info->get_ProcessId(&processId))) continue;
        const HANDLE process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, FALSE, static_cast<DWORD>(processId));
        if (!process) continue;
        PROCESS_MEMORY_COUNTERS_EX counters{sizeof(counters)};
        if (GetProcessMemoryInfo(process, reinterpret_cast<PROCESS_MEMORY_COUNTERS*>(&counters), sizeof(counters))) {
            largest = std::max<uint64_t>(largest, counters.PrivateUsage);
        }
        CloseHandle(process);
    }
    return largest;
}

// With a large document's JavaScript heap the renderer lets 700 MiB and more
// of garbage build up in Blink's heap before collecting: every PDF batch, each
// Print and each rebuilt Reader leaves some. The app asks for a collection
// where the user is waiting anyway (the Reader has loaded, Find has ended,
// Print, between PDF batches), and it runs once the renderer holds this much
// more than after the last one. It takes about 0.1 s at 100 MB, 0.3 s at 1 GB.
uint64_t g_collectGrowth = uint64_t{256} << 20;
// Held after the last collection, or the least seen since. The first value is
// the app's with a small document.
uint64_t g_collectedBytes = uint64_t{256} << 20;

// Returns whether `next` will be called, after a collection.
template <typename Next>
bool CollectGarbageIfGrown(Next next) {
    const uint64_t held = g_collectGrowth && g_webView ? RendererPrivateBytes() : 0;
    if (!held) return false;
    g_collectedBytes = std::min(g_collectedBytes, held);
    if (held <= g_collectedBytes + g_collectGrowth) return false;
    return SUCCEEDED(g_webView->CallDevToolsProtocolMethod(L"HeapProfiler.collectGarbage", L"{}",
        Callback<ICoreWebView2CallDevToolsProtocolMethodCompletedHandler>(
            [next](HRESULT, LPCWSTR) -> HRESULT {
                if (const uint64_t left = RendererPrivateBytes()) g_collectedBytes = left;
                next();
                return S_OK;
            }).Get()));
}

// Whole document to a PDF file. The page renders the document a batch at a
// time into its print document; for each batch Chromium writes a PDF
// (Page.printToPDF, read back in 8 MiB pieces), which a worker thread joins
// into the output file (PdfJoin.h). The file is written beside the chosen
// path and moved there when complete, then opened in the PDF viewer. Past
// 2 GB the joiner continues in numbered part files, and the first opens.
struct PdfExport {
    pdfjoin::Joiner joiner;
    std::wstring target;
    std::wstring requestId;
    std::string batch;
    std::unordered_set<std::string> placeholders;
    std::wstring stream;
    bool busy = false;
    bool cancelled = false;
};
std::unique_ptr<PdfExport> g_pdf;

struct PdfStepResult {
    std::wstring id;
    bool ok = false;
    bool finished = false;
    uint32_t pages = 0;
    std::string error;
};

constexpr size_t kMaximumPdfBatchBytes = size_t{1} << 30;

std::wstring PickPdfPath(const std::wstring& suggested) {
#ifdef MARKDOWN_VISION_ISOLATED_TEST
    if (auto test = TestDialogPath(L"MARKDOWN_VISION_TEST_PDF_PATH"); !test.empty()) return test;
#endif
    wchar_t path[32768]{};
    std::wstring name = suggested;
    name.erase(std::remove_if(name.begin(), name.end(), [](wchar_t c) {
        return c < 32 || std::wcschr(L"<>:\"/\\|?*", c) != nullptr; }), name.end());
    if (name.empty()) name = L"document.pdf";
    wcsncpy_s(path, name.c_str(), _TRUNCATE);
    std::wstring directory = g_document ? std::filesystem::path(g_document->path).parent_path().wstring() : L"";
    if (directory.empty()) directory = LastSelectedDirectory();
    OPENFILENAMEW dialog{sizeof(dialog)};
    dialog.hwndOwner = g_window;
    dialog.lpstrFile = path;
    dialog.nMaxFile = static_cast<DWORD>(std::size(path));
    static const wchar_t filter[] = L"PDF (*.pdf)\0*.pdf\0";
    dialog.lpstrFilter = filter;
    dialog.lpstrTitle = g_fileDialogLabels.save.c_str();
    dialog.lpstrInitialDir = directory.empty() ? nullptr : directory.c_str();
    dialog.lpstrDefExt = L"pdf";
    dialog.Flags = OFN_OVERWRITEPROMPT | OFN_PATHMUSTEXIST | OFN_NOCHANGEDIR;
    return GetSaveFileNameW(&dialog) ? std::wstring(path) : L"";
}

std::string Utf8(const std::wstring& text) {
    if (text.empty()) return {};
    const int size = WideCharToMultiByte(CP_UTF8, 0, text.data(), static_cast<int>(text.size()), nullptr, 0, nullptr, nullptr);
    std::string bytes(size > 0 ? size : 0, '\0');
    if (size > 0) WideCharToMultiByte(CP_UTF8, 0, text.data(), static_cast<int>(text.size()), bytes.data(), size, nullptr, nullptr);
    return bytes;
}

// The raw text of a string field in a DevTools result (handles and base64
// carry no escapes).
std::wstring_view JsonStringField(std::wstring_view json, std::wstring_view key) {
    const std::wstring pattern = L"\"" + std::wstring(key) + L"\":\"";
    const size_t start = json.find(pattern);
    if (start == std::wstring_view::npos) return {};
    const size_t from = start + pattern.size();
    const size_t end = json.find(L'"', from);
    return end == std::wstring_view::npos ? std::wstring_view{} : json.substr(from, end - from);
}

void EndPdfExport() {
    if (!g_pdf) return;
    g_pdf->joiner.Abort();
    g_pdf.reset();
}

// A batch could not be written: the request answers null and the export ends.
void FailPdfBatch(const std::wstring& id) {
    EndPdfExport();
    Resolve(id, L"null");
}

// The paper of the user's region: A4, or US Letter (also Legal and A3).
std::wstring PdfPaperJson() {
    DWORD paper = 0;
    GetLocaleInfoEx(LOCALE_NAME_USER_DEFAULT, LOCALE_IPAPERSIZE | LOCALE_RETURN_NUMBER,
        reinterpret_cast<LPWSTR>(&paper), sizeof(paper) / sizeof(wchar_t));
    switch (paper) {
    case 5: return L"\"paperWidth\":8.5,\"paperHeight\":14";
    case 8: return L"\"paperWidth\":11.69,\"paperHeight\":16.54";
    case 9: return L"\"paperWidth\":8.27,\"paperHeight\":11.69";
    default: return L"\"paperWidth\":8.5,\"paperHeight\":11";
    }
}

void ReadPdfBatch(const std::wstring& id);

void JoinPdfBatch(const std::wstring& id) {
    g_webView->CallDevToolsProtocolMethod(L"IO.close", (L"{\"handle\":\"" + g_pdf->stream + L"\"}").c_str(),
        Callback<ICoreWebView2CallDevToolsProtocolMethodCompletedHandler>([](HRESULT, LPCWSTR) -> HRESULT { return S_OK; }).Get());
    g_pdf->stream.clear();
    PdfExport* pdf = g_pdf.get();
    std::thread([pdf, id, window = g_window] {
        auto result = std::make_unique<PdfStepResult>();
        result->id = id;
        result->ok = pdf->joiner.AddBatch(pdf->batch, pdf->placeholders, result->pages, result->error);
        if (!PostMessageW(window, kPdfStepDone, 0, reinterpret_cast<LPARAM>(result.get()))) return;
        result.release();
    }).detach();
}

void ReadPdfBatch(const std::wstring& id) {
    const std::wstring parameters = L"{\"handle\":\"" + g_pdf->stream + L"\",\"size\":8388608}";
    const HRESULT started = g_webView->CallDevToolsProtocolMethod(L"IO.read", parameters.c_str(),
        Callback<ICoreWebView2CallDevToolsProtocolMethodCompletedHandler>(
            [id](HRESULT result, LPCWSTR json) -> HRESULT {
                if (!g_pdf || g_pdf->requestId != id) return S_OK;
                if (g_pdf->cancelled || FAILED(result) || !json) { FailPdfBatch(id); return S_OK; }
                const std::wstring_view text(json);
                const std::wstring_view data = JsonStringField(text, L"data");
                if (!data.empty()) {
                    DWORD size = 0;
                    if (!CryptStringToBinaryW(data.data(), static_cast<DWORD>(data.size()), CRYPT_STRING_BASE64,
                            nullptr, &size, nullptr, nullptr)
                        || g_pdf->batch.size() + size > kMaximumPdfBatchBytes) { FailPdfBatch(id); return S_OK; }
                    const size_t at = g_pdf->batch.size();
                    g_pdf->batch.resize(at + size);
                    if (!CryptStringToBinaryW(data.data(), static_cast<DWORD>(data.size()), CRYPT_STRING_BASE64,
                            reinterpret_cast<BYTE*>(g_pdf->batch.data() + at), &size, nullptr, nullptr)) {
                        FailPdfBatch(id);
                        return S_OK;
                    }
                    g_pdf->batch.resize(at + size);
                }
                if (text.find(L"\"eof\":true") != std::wstring_view::npos) JoinPdfBatch(id);
                else ReadPdfBatch(id);
                return S_OK;
            }).Get());
    if (FAILED(started)) FailPdfBatch(id);
}

void PrintPdfBatch(const std::wstring& id);

void BeginPdfBatch(const std::wstring& id, const std::wstring& placeholders) {
    g_pdf->busy = true;
    g_pdf->requestId = id;
    g_pdf->batch.clear();
    g_pdf->placeholders.clear();
    size_t start = 0;
    while (start <= placeholders.size()) {
        const size_t end = std::min(placeholders.find(L'\n', start), placeholders.size());
        if (end > start) g_pdf->placeholders.insert(Utf8(placeholders.substr(start, end - start)));
        start = end + 1;
    }
    if (CollectGarbageIfGrown([id] {
            if (!g_pdf || g_pdf->requestId != id) return;
            if (g_pdf->cancelled) FailPdfBatch(id);
            else PrintPdfBatch(id);
        })) return;
    PrintPdfBatch(id);
}

void PrintPdfBatch(const std::wstring& id) {
    const std::wstring parameters = L"{\"printBackground\":true,\"preferCSSPageSize\":true,"
        L"\"generateTaggedPDF\":false,\"transferMode\":\"ReturnAsStream\"," + PdfPaperJson() + L"}";
    const HRESULT started = g_webView->CallDevToolsProtocolMethod(L"Page.printToPDF", parameters.c_str(),
        Callback<ICoreWebView2CallDevToolsProtocolMethodCompletedHandler>(
            [id](HRESULT result, LPCWSTR json) -> HRESULT {
                if (!g_pdf || g_pdf->requestId != id) return S_OK;
                const std::wstring_view stream = SUCCEEDED(result) && json ? JsonStringField(json, L"stream") : std::wstring_view{};
                if (g_pdf->cancelled || stream.empty()) { FailPdfBatch(id); return S_OK; }
                g_pdf->stream = std::wstring(stream);
                ReadPdfBatch(id);
                return S_OK;
            }).Get());
    if (FAILED(started)) FailPdfBatch(id);
}

void FinishPdfStep(std::unique_ptr<PdfStepResult> result) {
    if (!g_pdf) { Resolve(result->id, L"null"); return; }
    g_pdf->busy = false;
    g_pdf->batch.clear();
    g_pdf->batch.shrink_to_fit();
    if (g_pdf->cancelled || !result->ok) {
        if (!result->ok) OutputDebugStringA(("Markdown Vision PDF: " + result->error + "\n").c_str());
        FailPdfBatch(result->id);
        return;
    }
    if (!result->finished) {
        Resolve(result->id, L"{\"pages\":" + std::to_wstring(result->pages) + L",\"totalPages\":"
            + std::to_wstring(g_pdf->joiner.Pages()) + L"}");
        return;
    }
    const std::vector<std::wstring> files = g_pdf->joiner.Files();
    const uint64_t pages = g_pdf->joiner.Pages();
    g_pdf.reset();
    bool open = !files.empty();
#ifdef MARKDOWN_VISION_ISOLATED_TEST
    open = open && TestDialogPath(L"MARKDOWN_VISION_TEST_PDF_PATH").empty();
#endif
    if (open) ShellExecuteW(g_window, L"open", files.front().c_str(), nullptr, nullptr, SW_SHOWNORMAL);
    Resolve(result->id, L"{\"pages\":" + std::to_wstring(pages) + L",\"parts\":" + std::to_wstring(files.size()) + L"}");
}

void ReportDocumentReadFailure(const std::wstring& requestId) {
    MessageBoxW(g_window, g_fileDialogLabels.readError.c_str(), kAppName, MB_OK | MB_ICONERROR |
        (g_fileDialogLabels.rightToLeft ? MB_RTLREADING | MB_RIGHT : 0));
    Resolve(requestId, L"null");
}

void BeginDocumentOpen(const std::wstring& requestId, std::wstring path) {
    if (path.empty() || g_pendingDocumentOpen) {
        Resolve(requestId, L"null");
        return;
    }
    // The open dialog can remain active while the user browses. Start the
    // loading indicator only after a path is selected and file reading starts.
    if (g_webView) {
        g_webView->ExecuteScript(L"window.__markdownVisionStartDocumentLoading?.()", nullptr);
    }
    try {
        auto pending = std::make_shared<PendingDocumentOpen>();
        pending->requestId = requestId;
        OpenDocument document;
        document.path = std::move(path);
        document.id = std::to_wstring(++g_documentSequence);
        if (!SetTimer(g_window, kDocumentOpenTimer, 20, nullptr)) {
            ReportDocumentReadFailure(requestId);
            return;
        }
        g_pendingDocumentOpen = pending;
        std::thread([pending, document = std::move(document)]() mutable {
            try {
                ReadDocumentForOpen(*pending, std::move(document));
            } catch (...) {
                // A failed read or allocation leaves the current document intact.
            }
            pending->ready.store(true, std::memory_order_release);
        }).detach();
    } catch (...) {
        KillTimer(g_window, kDocumentOpenTimer);
        g_pendingDocumentOpen.reset();
        ReportDocumentReadFailure(requestId);
    }
}

void FinishDocumentOpen() {
    if (!g_pendingDocumentOpen || !g_pendingDocumentOpen->ready.load(std::memory_order_acquire)) return;
    KillTimer(g_window, kDocumentOpenTimer);
    auto pending = std::move(g_pendingDocumentOpen);
    if (!pending->document) {
        ReportDocumentReadFailure(pending->requestId);
        return;
    }
    for (auto& entry : g_documentReadSessions) entry.second->cancelled.store(true, std::memory_order_release);
    g_documentReadSessions.clear();
    if (pending->readSession) g_documentReadSessions.emplace(pending->readSession->id, pending->readSession);
    g_document = std::move(pending->document);
    g_stagedImages.clear();
    if (g_webView) g_webView->PostWebMessageAsJson(pending->response.c_str());
}

// batchBytes 0 reads one 256 KiB range and answers with base64 JSON. A
// batch reads up to batchBytes and posts them as a shared buffer.
void BeginDocumentRead(const std::wstring& requestId, const std::wstring& sessionId, const std::wstring& offsetText,
    size_t batchBytes = 0) {
    if (g_pendingDocumentRead || offsetText.empty()
        || offsetText.find_first_not_of(L"0123456789") != std::wstring::npos) {
        Resolve(requestId, L"null");
        return;
    }
    uint64_t offset = 0;
    try { offset = std::stoull(offsetText); }
    catch (...) { Resolve(requestId, L"null"); return; }
    const auto found = g_documentReadSessions.find(sessionId);
    if (found == g_documentReadSessions.end() || offset > 9007199254740991ULL) {
        Resolve(requestId, L"null");
        return;
    }
    try {
        auto pending = std::make_shared<PendingDocumentRead>();
        pending->requestId = requestId;
        pending->session = found->second;
        pending->batch = batchBytes > 0;
        if (!SetTimer(g_window, kDocumentReadTimer, 20, nullptr)) {
            Resolve(requestId, L"null");
            return;
        }
        g_pendingDocumentRead = pending;
        const HWND window = g_window;
        std::thread([pending, offset, window, batchBytes]() {
            if (pending->batch) {
                if (ReadFileSpan(*pending->session, offset, batchBytes, pending->bytes) && !pending->bytes.empty()) {
                    pending->succeeded.store(true, std::memory_order_relaxed);
                }
            } else {
                std::string bytes;
                if (ReadFileRange(*pending->session, offset, bytes)) {
                    pending->response = JsonString(Base64String(bytes));
                    pending->succeeded.store(true, std::memory_order_relaxed);
                }
            }
            pending->ready.store(true, std::memory_order_release);
            // The timer set above remains as a backstop if this post fails.
            PostMessageW(window, kDocumentReadReady, 0, 0);
        }).detach();
    } catch (...) {
        KillTimer(g_window, kDocumentReadTimer);
        g_pendingDocumentRead.reset();
        Resolve(requestId, L"null");
    }
}

// Shared buffers need WebView2 runtime support. Without it the bridge falls
// back to single base64 reads.
bool SharedBufferReadsSupported() {
    ComPtr<ICoreWebView2Environment12> environment;
    ComPtr<ICoreWebView2_17> view;
    return g_environment && g_webView && SUCCEEDED(g_environment.As(&environment)) && environment
        && SUCCEEDED(g_webView.As(&view)) && view;
}

// The page resolves the request when the buffer arrives; a failure answers
// through the ordinary message so the request never hangs.
void PostDocumentReadBatch(const PendingDocumentRead& pending) {
    ComPtr<ICoreWebView2Environment12> environment;
    ComPtr<ICoreWebView2_17> view;
    ComPtr<ICoreWebView2SharedBuffer> buffer;
    BYTE* target = nullptr;
    bool posted = g_environment && g_webView && SUCCEEDED(g_environment.As(&environment)) && environment
        && SUCCEEDED(g_webView.As(&view)) && view
        && SUCCEEDED(environment->CreateSharedBuffer(pending.bytes.size(), &buffer)) && buffer
        && SUCCEEDED(buffer->get_Buffer(&target)) && target;
    if (posted) {
        std::memcpy(target, pending.bytes.data(), pending.bytes.size());
        const std::wstring data = L"{\"mvReadBatch\":" + JsonString(pending.requestId) + L"}";
        posted = SUCCEEDED(view->PostSharedBufferToScript(buffer.Get(), COREWEBVIEW2_SHARED_BUFFER_ACCESS_READ_ONLY,
            data.c_str()));
    }
    // The page keeps its own mapping until it releases the buffer.
    if (buffer) buffer->Close();
    if (!posted) Resolve(pending.requestId, L"null");
}

void FinishDocumentRead() {
    if (!g_pendingDocumentRead || !g_pendingDocumentRead->ready.load(std::memory_order_acquire)) return;
    KillTimer(g_window, kDocumentReadTimer);
    auto pending = std::move(g_pendingDocumentRead);
    if (pending->batch) {
        if (pending->succeeded.load(std::memory_order_relaxed)) PostDocumentReadBatch(*pending);
        else Resolve(pending->requestId, L"null");
        return;
    }
    Resolve(pending->requestId,
        pending->succeeded.load(std::memory_order_relaxed) ? pending->response : L"null");
}

void CloseDocumentReadSession(const std::wstring& id) {
    const auto found = g_documentReadSessions.find(id);
    if (found == g_documentReadSessions.end()) return;
    found->second->cancelled.store(true, std::memory_order_release);
    g_documentReadSessions.erase(found);
}

bool SetDocumentEncoding(const std::wstring& documentId, const std::wstring& bom,
    const std::wstring& ending, const std::wstring& validUtf8, const std::wstring& mixed,
    const std::wstring& contentHash) {
    if (!g_document || g_document->id != documentId
        || (bom != L"0" && bom != L"1") || (validUtf8 != L"0" && validUtf8 != L"1")
        || (mixed != L"0" && mixed != L"1") || contentHash.size() != 64
        || contentHash.find_first_not_of(L"0123456789abcdef") != std::wstring::npos) return false;
    if (ending == L"0") g_document->lineEnding = LineEnding::lf;
    else if (ending == L"1") g_document->lineEnding = LineEnding::crlf;
    else if (ending == L"2") g_document->lineEnding = LineEnding::cr;
    else return false;
    g_document->bom = bom == L"1";
    g_document->validUtf8 = validUtf8 == L"1";
    g_document->encodingVerified = true;
    g_document->verifiedContentHash = contentHash;
    if (mixed == L"1") g_document->lineEnding = LineEnding::mixed;
    return true;
}

struct UpdateResult {
    std::wstring id;
    std::wstring path;
    bool verified = false;
};

bool VerifyUpdate(const std::wstring& path, const std::wstring& expected) {
    std::ifstream file(std::filesystem::path(path), std::ios::binary);
    if (!file) return false;
    BCRYPT_ALG_HANDLE algorithm = nullptr;
    BCRYPT_HASH_HANDLE hash = nullptr;
    bool ok = BCryptOpenAlgorithmProvider(&algorithm, BCRYPT_SHA256_ALGORITHM, nullptr, 0) == 0
        && BCryptCreateHash(algorithm, &hash, nullptr, 0, nullptr, 0, 0) == 0;
    char buffer[65536];
    while (ok && (file.read(buffer, sizeof(buffer)) || file.gcount())) {
        ok = BCryptHashData(hash, reinterpret_cast<PUCHAR>(buffer), static_cast<ULONG>(file.gcount()), 0) == 0;
    }
    unsigned char digest[32]{};
    ok = ok && !file.bad() && BCryptFinishHash(hash, digest, sizeof(digest), 0) == 0;
    if (hash) BCryptDestroyHash(hash);
    if (algorithm) BCryptCloseAlgorithmProvider(algorithm, 0);
    const wchar_t hex[] = L"0123456789abcdef";
    std::wstring actual;
    for (const auto byte : digest) { actual += hex[byte >> 4]; actual += hex[byte & 15]; }
    return ok && actual == expected;
}

std::wstring UpdateArchitecture() {
    using IsWow64Process2Fn = BOOL (WINAPI*)(HANDLE, USHORT*, USHORT*);
    const auto query = reinterpret_cast<IsWow64Process2Fn>(
        GetProcAddress(GetModuleHandleW(L"kernel32.dll"), "IsWow64Process2"));
    USHORT processMachine = 0;
    USHORT nativeMachine = 0;
    if (query && query(GetCurrentProcess(), &processMachine, &nativeMachine)) {
        if (nativeMachine == IMAGE_FILE_MACHINE_ARM64) return L"arm64";
        if (nativeMachine == IMAGE_FILE_MACHINE_AMD64) return L"x64";
        return L"unsupported";
    }
#if defined(_M_ARM64)
    return L"arm64";
#else
    SYSTEM_INFO info{};
    GetNativeSystemInfo(&info);
    if (info.wProcessorArchitecture == PROCESSOR_ARCHITECTURE_AMD64) return L"x64";
    return L"unsupported";
#endif
}

void DownloadUpdate(std::wstring id, std::wstring version, std::wstring digest, std::wstring architecture, HWND window) {
    const HRESULT com = CoInitializeEx(nullptr, COINIT_MULTITHREADED);
    auto result = std::make_unique<UpdateResult>();
    result->id = std::move(id);
    wchar_t directory[MAX_PATH]{};
    wchar_t temporary[MAX_PATH]{};
    if (GetTempPathW(MAX_PATH, directory) && GetTempFileNameW(directory, L"mdv", 0, temporary)) {
        result->path = std::wstring(temporary) + L".exe";
        DeleteFileW(temporary);
        const std::wstring suffix = architecture == L"arm64" ? L"-Windows-ARM64" : L"-Intel-AMD-x64";
        const std::wstring url = L"https://github.com/wmarklloyd/Markdown-Vision/releases/download/v"
            + version + L"/Markdown-Vision-Native-Setup-" + version + suffix + L".exe";
        result->verified = SUCCEEDED(URLDownloadToFileW(nullptr, url.c_str(), result->path.c_str(), 0, nullptr))
            && VerifyUpdate(result->path, digest);
    }
    if (!result->verified && !result->path.empty()) DeleteFileW(result->path.c_str());
    if (SUCCEEDED(com)) CoUninitialize();
    if (PostMessageW(window, kUpdateDownloaded, 0, reinterpret_cast<LPARAM>(result.get()))) result.release();
}

void ResizeWebView();

bool FitReadingWindow(const std::wstring& width) {
    if (width.empty() || width.size() > 4 || width.find_first_not_of(L"0123456789") != std::wstring::npos ||
        IsZoomed(g_window) || IsIconic(g_window)) return false;
    const int targetClientWidth = std::stoi(width);
    RECT frame{}, client{};
    MONITORINFO monitor{sizeof(monitor)};
    if (!GetWindowRect(g_window, &frame) || !GetClientRect(g_window, &client) ||
        !GetMonitorInfoW(MonitorFromWindow(g_window, MONITOR_DEFAULTTONEAREST), &monitor)) return false;
    const auto& work = monitor.rcWork;
    const LONG currentWidth = frame.right - frame.left;
    const LONG targetWidth = std::min(currentWidth + targetClientWidth - client.right, work.right - work.left);
    if (targetClientWidth < 200 || targetWidth == currentWidth || targetWidth <= currentWidth - client.right) return false;
    const LONG left = std::clamp(frame.left + (currentWidth - targetWidth) / 2, work.left, work.right - targetWidth);
    if (!SetWindowPos(g_window, nullptr, left, frame.top, targetWidth, frame.bottom - frame.top,
        SWP_NOACTIVATE | SWP_NOZORDER)) return false;
    ResizeWebView();
    return true;
}

void HandleMessage(ICoreWebView2WebMessageReceivedEventArgs* args) {
    LPWSTR raw = nullptr;
    if (FAILED(args->TryGetWebMessageAsString(&raw)) || !raw) return;
    std::wstring message(raw);
    CoTaskMemFree(raw);
    const size_t separator = message.find(L'|');
    if (separator == std::wstring::npos) return;
    const auto id = message.substr(0, separator);
    const size_t argument = message.find(L'|', separator + 1);
    const auto method = message.substr(separator + 1, argument == std::wstring::npos ? argument : argument - separator - 1);
    if (method == L"window.fitReadingWidth") {
        const bool fitted = argument != std::wstring::npos && IsLocalAppMessage(args)
            && FitReadingWindow(message.substr(argument + 1));
        Resolve(id, fitted ? L"true" : L"false");
    } else if (method == L"document.initial") {
        if (g_rendererRecoveryReloadPending) {
            g_rendererRecoveryReloadPending = false;
            g_rendererRecoveryPromptShown = false;
        }
        const bool alreadyTaken = g_initialTaken;
        g_initialTaken = true;
        BeginDocumentOpen(id, alreadyTaken ? L"" : g_startupPath);
    } else if (method == L"document.labels") {
        if (argument == std::wstring::npos || !IsLocalAppMessage(args)) { Resolve(id, L"false"); return; }
        std::vector<std::wstring> labels;
        size_t start = argument + 1;
        while (start <= message.size()) {
            const auto end = message.find(L'|', start);
            labels.push_back(message.substr(start, end == std::wstring::npos ? end : end - start));
            if (end == std::wstring::npos) break;
            start = end + 1;
        }
        const bool valid = labels.size() == 8 && (labels[7] == L"rtl" || labels[7] == L"ltr") &&
            std::all_of(labels.begin(), labels.end(), [](const std::wstring& label) {
            return !label.empty() && label.size() <= 256
                && std::none_of(label.begin(), label.end(), [](wchar_t ch) { return ch < 32 || (ch >= 127 && ch <= 159); });
        }) && labels[6].size() > 3 && labels[6].substr(labels[6].size() - 3) == L".md"
            && labels[6].front() != L'.' && labels[6].find_first_of(L"<>:\"/\\|?*") == std::wstring::npos;
        if (valid) g_fileDialogLabels = { labels[0], labels[1], labels[2], labels[3], labels[4], labels[5], labels[6], labels[7] == L"rtl" };
        Resolve(id, valid ? L"true" : L"false");
    } else if (method == L"document.open") BeginDocumentOpen(id, g_saving || g_pendingDocumentOpen ? L"" : PickDocument());
    else if (method == L"document.openRecovery") {
        // document.openRecovery|ticket: reopens a file the page was given, to
        // replay its edit journal.
        std::wstring path;
        const bool valid = argument != std::wstring::npos && IsLocalAppMessage(args) && !g_saving && !g_pendingDocumentOpen
            && OpenRecoveryTicket(message.substr(argument + 1), path);
        BeginDocumentOpen(id, valid ? path : L"");
    }
    else if (method == L"document.readRange") {
        const size_t split = argument == std::wstring::npos ? argument : message.find(L'|', argument + 1);
        if (split == std::wstring::npos || !IsLocalAppMessage(args)) { Resolve(id, L"null"); return; }
        BeginDocumentRead(id, message.substr(argument + 1, split - argument - 1), message.substr(split + 1));
    } else if (method == L"document.readBatch") {
        // document.readBatch|session|offset|bytes. false: use readRange instead.
        const size_t split = argument == std::wstring::npos ? argument : message.find(L'|', argument + 1);
        const size_t lengthSplit = split == std::wstring::npos ? split : message.find(L'|', split + 1);
        if (lengthSplit == std::wstring::npos || !IsLocalAppMessage(args)) { Resolve(id, L"null"); return; }
        if (!SharedBufferReadsSupported()) { Resolve(id, L"false"); return; }
        const std::wstring lengthText = message.substr(lengthSplit + 1);
        size_t length = 0;
        if (!lengthText.empty() && lengthText.size() <= 9 && lengthText.find_first_not_of(L"0123456789") == std::wstring::npos) {
            length = static_cast<size_t>(std::stoull(lengthText));
        }
        if (length < 1 || length > kMaximumDocumentReadBatchBytes) { Resolve(id, L"null"); return; }
        BeginDocumentRead(id, message.substr(argument + 1, split - argument - 1),
            message.substr(split + 1, lengthSplit - split - 1), length);
    } else if (method == L"document.closeReadSession") {
        if (argument != std::wstring::npos && IsLocalAppMessage(args)) CloseDocumentReadSession(message.substr(argument + 1));
        Resolve(id, L"true");
    } else if (method == L"document.setEncoding") {
        std::vector<std::wstring> values;
        size_t start = argument == std::wstring::npos ? message.size() : argument + 1;
        while (start <= message.size()) {
            const auto end = message.find(L'|', start);
            values.push_back(message.substr(start, end == std::wstring::npos ? end : end - start));
            if (end == std::wstring::npos) break;
            start = end + 1;
        }
        const bool valid = values.size() == 6 && IsLocalAppMessage(args)
            && SetDocumentEncoding(values[0], values[1], values[2], values[3], values[4], values[5]);
        Resolve(id, valid ? L"true" : L"false");
    } else if (method == L"document.saveStreamBegin") {
        const size_t documentIdEnd = argument == std::wstring::npos ? argument : message.find(L'|', argument + 1);
        const size_t bomEnd = documentIdEnd == std::wstring::npos ? documentIdEnd : message.find(L'|', documentIdEnd + 1);
        if (documentIdEnd == std::wstring::npos || bomEnd == std::wstring::npos || !IsLocalAppMessage(args)) {
            Resolve(id, SaveError(L"The save request could not be completed."));
            return;
        }
        BeginDocumentSaveStream(id, message.substr(argument + 1, documentIdEnd - argument - 1),
            message.substr(documentIdEnd + 1, bomEnd - documentIdEnd - 1), message.substr(bomEnd + 1));
    } else if (method == L"document.saveStreamBeginAs") {
        const size_t documentIdEnd = argument == std::wstring::npos ? argument : message.find(L'|', argument + 1);
        const size_t bomEnd = documentIdEnd == std::wstring::npos ? documentIdEnd : message.find(L'|', documentIdEnd + 1);
        if (documentIdEnd == std::wstring::npos || bomEnd == std::wstring::npos || !IsLocalAppMessage(args)) {
            Resolve(id, SaveError(L"The save request could not be completed."));
            return;
        }
        BeginDocumentSaveAsStream(id, message.substr(argument + 1, documentIdEnd - argument - 1),
            message.substr(documentIdEnd + 1, bomEnd - documentIdEnd - 1), message.substr(bomEnd + 1));
    } else if (method == L"document.saveStreamBuffer") {
        if (argument == std::wstring::npos || !IsLocalAppMessage(args)) { Resolve(id, L"false"); return; }
        PostSaveTransferBuffer(id, message.substr(argument + 1));
    } else if (method == L"document.saveStreamCopy") {
        // document.saveStreamCopy|saveId|sequence|readSession|offset|length
        std::vector<std::wstring> fields;
        size_t start = argument == std::wstring::npos ? message.size() : argument + 1;
        while (argument != std::wstring::npos && start <= message.size()) {
            const auto end = message.find(L'|', start);
            fields.push_back(message.substr(start, end == std::wstring::npos ? end : end - start));
            if (end == std::wstring::npos) break;
            start = end + 1;
        }
        const bool accepted = fields.size() == 5 && IsLocalAppMessage(args)
            && CopyDocumentSaveRange(fields[0], fields[1], fields[2], fields[3], fields[4]);
        Resolve(id, accepted ? L"true" : L"false");
    } else if (method == L"document.saveStreamChunkShared") {
        const size_t saveIdEnd = argument == std::wstring::npos ? argument : message.find(L'|', argument + 1);
        const size_t sequenceEnd = saveIdEnd == std::wstring::npos ? saveIdEnd : message.find(L'|', saveIdEnd + 1);
        if (saveIdEnd == std::wstring::npos || sequenceEnd == std::wstring::npos || !IsLocalAppMessage(args)) {
            Resolve(id, L"false");
            return;
        }
        const bool accepted = AppendSharedDocumentSaveChunk(message.substr(argument + 1, saveIdEnd - argument - 1),
            message.substr(saveIdEnd + 1, sequenceEnd - saveIdEnd - 1), message.substr(sequenceEnd + 1));
        Resolve(id, accepted ? L"true" : L"false");
    } else if (method == L"document.saveStreamChunk") {
        const size_t saveIdEnd = argument == std::wstring::npos ? argument : message.find(L'|', argument + 1);
        const size_t sequenceEnd = saveIdEnd == std::wstring::npos ? saveIdEnd : message.find(L'|', saveIdEnd + 1);
        if (saveIdEnd == std::wstring::npos || sequenceEnd == std::wstring::npos || !IsLocalAppMessage(args)) {
            Resolve(id, L"false");
            return;
        }
        const bool accepted = AppendDocumentSaveChunk(message.substr(argument + 1, saveIdEnd - argument - 1),
            message.substr(saveIdEnd + 1, sequenceEnd - saveIdEnd - 1), message.substr(sequenceEnd + 1));
        Resolve(id, accepted ? L"true" : L"false");
    } else if (method == L"document.saveStreamCommit") {
        if (argument == std::wstring::npos || !IsLocalAppMessage(args)) {
            Resolve(id, SaveError(L"The save request could not be completed."));
            return;
        }
        std::vector<std::wstring> fields;
        size_t start = argument + 1;
        while (start <= message.size()) {
            const size_t end = message.find(L'|', start);
            fields.push_back(message.substr(start, end == std::wstring::npos ? end : end - start));
            if (end == std::wstring::npos) break;
            start = end + 1;
        }
        if (fields.size() == 1) {
            BeginCommitDocumentSave(id, fields[0]);
        } else if (fields.size() == 5) {
            uint64_t chunkCount = 0, writtenBytes = 0;
            std::vector<std::wstring> imageReferences, requiredImageReferences;
            if (!ParseSaveCounter(fields[1], chunkCount) || !ParseSaveCounter(fields[2], writtenBytes)
                || !ParseManagedImageReferences(fields[3], imageReferences)
                || !ParseManagedImageReferences(fields[4], requiredImageReferences)) {
                Resolve(id, SaveError(L"The save request could not be completed."));
                CancelStagedSave();
                return;
            }
            BeginCommitDocumentSave(id, fields[0], chunkCount, writtenBytes,
                std::move(imageReferences), std::move(requiredImageReferences));
        } else {
            Resolve(id, SaveError(L"The save request could not be completed."));
            CancelStagedSave();
        }
    } else if (method == L"document.saveStreamCancel") {
        const auto saveId = argument == std::wstring::npos ? std::wstring() : message.substr(argument + 1);
        const bool valid = IsLocalAppMessage(args) && g_documentSaveSession && g_documentSaveSession->id == saveId
            && !g_pendingDocumentSave;
        if (valid) CancelStagedSave();
        Resolve(id, valid ? L"true" : L"false");
    } else if (method == L"document.save" || method == L"document.saveAs") {
        const size_t references = argument == std::wstring::npos ? argument : message.find(L'|', argument + 1);
        const size_t body = references == std::wstring::npos ? references : message.find(L'|', references + 1);
        std::vector<std::wstring> imageReferences;
        if (g_saving || g_pendingDocumentOpen || body == std::wstring::npos || !IsLocalAppMessage(args)
            || !ParseManagedImageReferences(message.substr(references + 1, body - references - 1), imageReferences)) {
            Resolve(id, SaveError(L"The save request could not be completed."));
            return;
        }
        g_saving = true;
        const auto result = SaveDocument(message.substr(argument + 1, references - argument - 1),
            DecodeSavePayload(message.substr(body + 1)), method == L"document.saveAs", imageReferences);
        g_saving = false;
        Resolve(id, result);
    } else if (method == L"image.clear") {
        if (!IsLocalAppMessage(args) || g_saving) { Resolve(id, L"false"); return; }
        g_stagedImages.clear();
        Resolve(id, L"true");
    } else if (method == L"image.discard") {
        const std::wstring name = argument == std::wstring::npos ? std::wstring() : message.substr(argument + 1);
        if (!IsLocalAppMessage(args) || g_saving || !IsManagedImageName(name)) { Resolve(id, L"false"); return; }
        g_stagedImages.erase(std::remove_if(g_stagedImages.begin(), g_stagedImages.end(), [&](const auto& entry) {
            return entry.first == name;
        }), g_stagedImages.end());
        Resolve(id, L"true");
    } else if (method == L"image.stage") {
        const auto split = argument == std::wstring::npos ? argument : message.find(L'|', argument + 1);
        if (!IsLocalAppMessage(args) || g_saving || split == std::wstring::npos) { Resolve(id, L"false"); return; }
        const auto name = message.substr(argument + 1, split - argument - 1);
        if (!IsManagedImageName(name)) { Resolve(id, L"false"); return; }
        const auto encoded = message.substr(split + 1);
        DWORD size = 0;
        if (encoded.size() > 35000000 || !CryptStringToBinaryW(encoded.c_str(), 0, CRYPT_STRING_BASE64, nullptr, &size, nullptr, nullptr) || !size || size > 25 * 1024 * 1024) { Resolve(id, L"false"); return; }
        std::string bytes(size, '\0');
        if (!CryptStringToBinaryW(encoded.c_str(), 0, CRYPT_STRING_BASE64, reinterpret_cast<BYTE*>(bytes.data()), &size, nullptr, nullptr)
            || !IsValidStagedImage(name, bytes)) { Resolve(id, L"false"); return; }
        auto found = std::find_if(g_stagedImages.begin(), g_stagedImages.end(), [&](const auto& item) { return item.first == name; });
        if (found != g_stagedImages.end()) { Resolve(id, found->second == bytes ? L"true" : L"false"); return; }
        size_t stagedBytes = 0;
        for (const auto& entry : g_stagedImages) stagedBytes += entry.second.size();
        if (stagedBytes + bytes.size() > 100 * 1024 * 1024) { Resolve(id, L"false"); return; }
        g_stagedImages.emplace_back(name, std::move(bytes));
        Resolve(id, L"true");
    } else if (method == L"update.architecture") {
        Resolve(id, IsLocalAppMessage(args) ? JsonString(UpdateArchitecture()) : L"null");
    } else if (method == L"update.install") {
        const size_t split = argument == std::wstring::npos ? argument : message.find(L'|', argument + 1);
        const auto version = split == std::wstring::npos ? L"" : message.substr(argument + 1, split - argument - 1);
        const auto digest = split == std::wstring::npos ? L"" : message.substr(split + 1);
        const bool validVersion = !version.empty() && version.size() <= 32
            && std::count(version.begin(), version.end(), L'.') == 2
            && version.find_first_not_of(L"0123456789.") == std::wstring::npos;
        const bool validDigest = digest.size() == 64 && digest.find_first_not_of(L"0123456789abcdef") == std::wstring::npos;
        const auto architecture = UpdateArchitecture();
        if (!IsLocalAppMessage(args) || !validVersion || !validDigest || architecture == L"unsupported") { Resolve(id, L"false"); return; }
        std::thread(DownloadUpdate, id, version, digest, architecture, g_window).detach();
    } else if (method == L"document.print") {
        ComPtr<ICoreWebView2_16> printView;
        bool opened = false;
        if (!g_saving && IsLocalAppMessage(args)
            && SUCCEEDED(g_webView.As(&printView)) && printView) {
            HRESULT printResult = printView->ShowPrintUI(COREWEBVIEW2_PRINT_DIALOG_KIND_BROWSER);
            if (FAILED(printResult)) {
                printResult = printView->ShowPrintUI(COREWEBVIEW2_PRINT_DIALOG_KIND_SYSTEM);
            }
            opened = SUCCEEDED(printResult);
        }
        Resolve(id, opened ? L"true" : L"false");
    } else if (method == L"memory.release") {
        if (!IsLocalAppMessage(args)) { Resolve(id, L"false"); return; }
#ifdef MARKDOWN_VISION_ISOLATED_TEST
        // Tests compare how much garbage may build up (0: never collect).
        if (wchar_t growth[16]{}; GetEnvironmentVariableW(L"MARKDOWN_VISION_TEST_COLLECT_MIB", growth, 16) > 0) {
            g_collectGrowth = std::wcstoull(growth, nullptr, 10) << 20;
        }
#endif
        if (!CollectGarbageIfGrown([id] { Resolve(id, L"true"); })) Resolve(id, L"false");
    } else if (method == L"pdf.begin") {
        if (!IsLocalAppMessage(args) || g_saving || (g_pdf && g_pdf->busy)) { Resolve(id, L"false"); return; }
        EndPdfExport();
        const auto path = PickPdfPath(argument == std::wstring::npos ? L"" : message.substr(argument + 1));
        if (path.empty()) { Resolve(id, L"false"); return; }
        auto pdf = std::make_unique<PdfExport>();
        pdf->target = path;
#ifdef MARKDOWN_VISION_ISOLATED_TEST
        // Tests make parts at a small size.
        if (wchar_t bytes[32]{}; GetEnvironmentVariableW(L"MARKDOWN_VISION_TEST_PDF_PART_BYTES", bytes, 32) > 0) {
            pdf->joiner.partLimit = std::wcstoull(bytes, nullptr, 10);
        }
#endif
        std::string error;
        if (!pdf->joiner.Begin(path, error)) { Resolve(id, L"false"); return; }
        g_pdf = std::move(pdf);
        // What came before (editing, Find, Print) goes first: at 1 GB it and
        // the garbage of reading the document's links peaked past 2 GB.
        if (!CollectGarbageIfGrown([id] { Resolve(id, L"true"); })) Resolve(id, L"true");
    } else if (method == L"pdf.batch") {
        if (!IsLocalAppMessage(args) || !g_pdf || g_pdf->busy || g_pdf->cancelled) { Resolve(id, L"null"); return; }
        BeginPdfBatch(id, argument == std::wstring::npos ? L"" : message.substr(argument + 1));
    } else if (method == L"pdf.finish") {
        if (!IsLocalAppMessage(args) || !g_pdf || g_pdf->busy || g_pdf->cancelled) { Resolve(id, L"null"); return; }
        g_pdf->busy = true;
        g_pdf->requestId = id;
        PdfExport* pdf = g_pdf.get();
        // The title, then the pattern for part names, on separate lines.
        const std::string text = Utf8(argument == std::wstring::npos ? L"" : message.substr(argument + 1));
        const size_t line = text.find('\n');
        const std::string title = text.substr(0, line);
        const std::string pattern = line == std::string::npos ? "" : text.substr(line + 1);
        std::thread([pdf, id, title, pattern, window = g_window] {
            auto result = std::make_unique<PdfStepResult>();
            result->id = id;
            result->finished = true;
            result->ok = pdf->joiner.Finish(title, pattern, result->error);
            if (!PostMessageW(window, kPdfStepDone, 0, reinterpret_cast<LPARAM>(result.get()))) return;
            result.release();
        }).detach();
    } else if (method == L"pdf.cancel") {
        if (g_pdf && g_pdf->busy) g_pdf->cancelled = true;
        else EndPdfExport();
        Resolve(id, L"true");
    } else if (method == L"window.close.resolve") {
        if (argument == std::wstring::npos || !IsLocalAppMessage(args)) {
            g_closePending = false;
            Resolve(id, L"false");
            return;
        }
        const bool allowClose = message.substr(argument + 1) == L"true";
        Resolve(id, allowClose ? L"true" : L"false");
        if (allowClose) {
            if (!PostMessageW(g_window, kCloseDecision, TRUE, 0)) g_closePending = false;
        } else {
            g_closePending = false;
        }
    } else if (method == L"fonts.list") Resolve(id, FontJson());
    else Resolve(id, L"null");
}

std::wstring ModuleDirectory() {
    wchar_t path[MAX_PATH]{};
    GetModuleFileNameW(nullptr, path, MAX_PATH);
    return std::filesystem::path(path).parent_path().wstring();
}

std::wstring StartupDocument() {
    int count = 0;
    LPWSTR* arguments = CommandLineToArgvW(GetCommandLineW(), &count);
    std::wstring result;
    for (int i = 1; i < count; ++i) {
        const std::wstring argument = arguments[i];
        if (_wcsicmp(argument.c_str(), kDetachedFlag) == 0) continue;
        const auto extension = Lower(std::filesystem::path(argument).extension().wstring());
        if ((extension == L".md" || extension == L".markdown" || extension == L".mdown" ||
            extension == L".mkd" || extension == L".txt" || extension == L".json") && std::filesystem::exists(argument)) {
            result = std::filesystem::absolute(argument).wstring();
            break;
        }
    }
    LocalFree(arguments);
    return result;
}

void LaunchDetached(const std::wstring& path) {
    wchar_t executable[MAX_PATH]{};
    GetModuleFileNameW(nullptr, executable, MAX_PATH);
    std::wstring command = L"\"" + std::wstring(executable) + L"\" " + kDetachedFlag + L" \"" + path + L"\"";
    STARTUPINFOW startup{sizeof(startup)};
    PROCESS_INFORMATION process{};
    if (CreateProcessW(executable, command.data(), nullptr, nullptr, FALSE,
        DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP, nullptr, nullptr, &startup, &process)) {
        CloseHandle(process.hThread);
        CloseHandle(process.hProcess);
    }
}

void ResizeWebView() {
    if (!g_controller) return;
    RECT bounds{};
    GetClientRect(g_window, &bounds);
    g_controller->put_Bounds(bounds);
}

void InitializeWebView() {
    const auto startupErrors = StartupErrorsForLanguage(GetUserDefaultUILanguage());
    const UINT errorFlags = MB_OK | MB_ICONERROR | (startupErrors.rtl ? MB_RTLREADING | MB_RIGHT : 0);
    if (!PrepareEmbeddedWebAssets()) {
        MessageBoxW(g_window, startupErrors.assets, kAppName, errorFlags);
        return;
    }
#ifdef MARKDOWN_VISION_ISOLATED_TEST
    const auto userData = std::filesystem::path(ModuleDirectory()) / L"test-profile";
#else
    PWSTR localAppData = nullptr;
    SHGetKnownFolderPath(FOLDERID_LocalAppData, 0, nullptr, &localAppData);
    const auto userData = std::filesystem::path(localAppData) / L"Markdown Vision Native" / L"WebView2";
    CoTaskMemFree(localAppData);
#endif

    CreateCoreWebView2EnvironmentWithOptions(nullptr, userData.c_str(), nullptr,
        Callback<ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler>(
            [](HRESULT result, ICoreWebView2Environment* environment) -> HRESULT {
                if (FAILED(result) || !environment) {
                    const auto errors = StartupErrorsForLanguage(GetUserDefaultUILanguage());
                    MessageBoxW(g_window, errors.webview, kAppName,
                        MB_OK | MB_ICONERROR | (errors.rtl ? MB_RTLREADING | MB_RIGHT : 0));
                    return result;
                }
                g_environment = environment;
                return environment->CreateCoreWebView2Controller(g_window,
                    Callback<ICoreWebView2CreateCoreWebView2ControllerCompletedHandler>(
                        [](HRESULT result2, ICoreWebView2Controller* controller) -> HRESULT {
                            if (FAILED(result2) || !controller) return result2;
                            g_controller = controller;
                            controller->get_CoreWebView2(&g_webView);
                            g_webView->AddWebResourceRequestedFilter(L"https://markdownvision-images.invalid/*",
                                COREWEBVIEW2_WEB_RESOURCE_CONTEXT_IMAGE);
                            ComPtr<ICoreWebView2_22> frameResources;
                            if (SUCCEEDED(g_webView.As(&frameResources))) {
                                frameResources->AddWebResourceRequestedFilterWithRequestSourceKinds(
                                    L"https://www.youtube-nocookie.com/embed/*", COREWEBVIEW2_WEB_RESOURCE_CONTEXT_DOCUMENT,
                                    COREWEBVIEW2_WEB_RESOURCE_REQUEST_SOURCE_KINDS_DOCUMENT);
                            }
                            EventRegistrationToken imageToken{};
                            g_webView->add_WebResourceRequested(
                                Callback<ICoreWebView2WebResourceRequestedEventHandler>(
                                    [](ICoreWebView2*, ICoreWebView2WebResourceRequestedEventArgs* args) -> HRESULT {
                                        COREWEBVIEW2_WEB_RESOURCE_CONTEXT context{};
                                        args->get_ResourceContext(&context);
                                        if (context == COREWEBVIEW2_WEB_RESOURCE_CONTEXT_IMAGE) {
                                            ServeDocumentImage(args);
                                        } else if (context == COREWEBVIEW2_WEB_RESOURCE_CONTEXT_DOCUMENT) {
                                            ComPtr<ICoreWebView2WebResourceRequest> request;
                                            ComPtr<ICoreWebView2HttpRequestHeaders> headers;
                                            if (SUCCEEDED(args->get_Request(&request)) && request
                                                && SUCCEEDED(request->get_Headers(&headers)) && headers) {
                                                headers->SetHeader(L"Referer", L"https://com.markdownvision.desktop/");
                                            }
                                        }
                                        return S_OK;
                                    }).Get(), &imageToken);
                            ResizeWebView();

                            ComPtr<ICoreWebView2Controller2> controller2;
                            if (SUCCEEDED(controller->QueryInterface(IID_PPV_ARGS(&controller2))) && controller2) {
                                COREWEBVIEW2_COLOR background{255, 28, 28, 27};
                                controller2->put_DefaultBackgroundColor(background);
                            }

                            ComPtr<ICoreWebView2Settings> settings;
                            g_webView->get_Settings(&settings);
                            settings->put_AreDevToolsEnabled(FALSE);
                            settings->put_AreDefaultContextMenusEnabled(TRUE);

                            const wchar_t* bridge = LR"JS(
(() => {
  if (window.top !== window) return;
  let nextId = 1;
  const pending = new Map();
  chrome.webview.addEventListener('message', ({ data }) => {
    if (!data) return;
    const { id, result } = data;
    const resolve = pending.get(id);
    if (resolve) { pending.delete(id); resolve(result); }
  });
  const request = (method, payload = '') => new Promise((resolve) => {
    const id = String(nextId++);
    pending.set(id, resolve);
    chrome.webview.postMessage(id + '|' + method + payload);
  });
  // A batched read arrives as a shared buffer named by its request.
  chrome.webview.addEventListener('sharedbufferreceived', (event) => {
    const saveId = event.additionalData?.mvSaveBuffer;
    if (saveId !== undefined) {
      // A save's transfer buffer stays mapped until the save ends.
      const buffer = event.getBuffer();
      const resolve = pending.get(saveId);
      if (resolve) { pending.delete(saveId); resolve(buffer); }
      else chrome.webview.releaseBuffer(buffer);
      return;
    }
    // A read batch stays mapped while its slices are served; each slice
    // is copied out, so no slice keeps the whole batch alive.
    const id = event.additionalData?.mvReadBatch;
    const buffer = event.getBuffer();
    const resolve = pending.get(id);
    if (resolve) { pending.delete(id); resolve(buffer); }
    else chrome.webview.releaseBuffer(buffer);
  });
  const SAVE_BUFFER_BYTES = 4 * 1024 * 1024;
  let saveTransfer = null;
  const releaseSaveTransfer = () => {
    if (saveTransfer?.buffer) { try { chrome.webview.releaseBuffer(saveTransfer.buffer); } catch {} }
    saveTransfer = null;
  };
  const saveTransferFor = (saveId) => {
    if (saveTransfer?.saveId !== saveId) {
      releaseSaveTransfer();
      saveTransfer = { saveId, hostSequence: 0, buffer: undefined };
    }
    return saveTransfer;
  };
  // The store reads 256 KiB ranges (its hash unit). While reads are
  // sequential the bridge fetches up to 16 of them at once and serves the
  // rest from memory; a jump fetches one.
  const READ_SLICE = 256 * 1024;
  const READ_BATCH_SLICES = 16;
  const readAhead = new Map();
  let batchedReads = true;
  const readSingleRange = async (sessionId, offset) => {
    const encoded = await request('document.readRange', '|' + sessionId + '|' + offset);
    if (typeof encoded !== 'string') return null;
    if (typeof Uint8Array.fromBase64 === 'function') return Uint8Array.fromBase64(encoded);
    const binary = atob(encoded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  };
  const releaseReadAhead = (state) => {
    if (state?.buffer) { try { chrome.webview.releaseBuffer(state.buffer); } catch {} }
    if (state) { state.buffer = null; state.bytes = null; }
  };
  const readDocumentRange = async (sessionId, offset) => {
    let state = readAhead.get(sessionId);
    if (!state) {
      state = { start: 0, buffer: null, bytes: null, atEnd: false, next: -1, slices: 1 };
      readAhead.set(sessionId, state);
    }
    if (state.bytes && offset >= state.start) {
      const end = state.start + state.bytes.length;
      if (offset < end && (offset + READ_SLICE <= end || state.atEnd)) {
        state.next = Math.min(end, offset + READ_SLICE);
        const slice = state.bytes.slice(offset - state.start, state.next - state.start);
        if (state.next === end) releaseReadAhead(state);
        return slice;
      }
    }
    if (!batchedReads) return readSingleRange(sessionId, offset);
    state.slices = offset === state.next ? Math.min(READ_BATCH_SLICES, state.slices * 2) : 1;
    const wanted = state.slices * READ_SLICE;
    const buffer = await request('document.readBatch', '|' + sessionId + '|' + offset + '|' + wanted);
    if (buffer === false) { batchedReads = false; return readSingleRange(sessionId, offset); }
    if (readAhead.get(sessionId) !== state) {
      if (buffer instanceof ArrayBuffer) chrome.webview.releaseBuffer(buffer);
      return null;
    }
    releaseReadAhead(state);
    if (!(buffer instanceof ArrayBuffer) || !buffer.byteLength) {
      if (buffer instanceof ArrayBuffer) chrome.webview.releaseBuffer(buffer);
      readAhead.delete(sessionId);
      return null;
    }
    state.start = offset;
    state.buffer = buffer;
    state.bytes = new Uint8Array(buffer);
    state.atEnd = buffer.byteLength < wanted;
    state.next = offset + Math.min(READ_SLICE, buffer.byteLength);
    const slice = state.bytes.slice(0, state.next - offset);
    if (state.next === offset + buffer.byteLength) releaseReadAhead(state);
    return slice;
  };
  const updateFileDialogLabels = () => {
    const translate = window.markdownVisionReader?.interfaceText;
    if (!translate) return Promise.resolve();
    const values = ['Open Markdown file', 'Save Markdown file', 'Markdown files', 'Text files', 'All files',
      'Markdown Vision could not read this file.', 'Untitled.md']
      .map((source) => translate(source));
    if (values.some((value) => !value || value.length > 256 || /[|\x00-\x1f\x7f-\x9f]/.test(value))) return Promise.resolve();
    values.push(window.markdownVisionReader.interfaceDirection === 'rtl' ? 'rtl' : 'ltr');
    return request('document.labels', '|' + values.join('|'));
  };
  window.desktop = {
    deferOpenStatus: true,
    fitReadingWidth: (width) => request('window.fitReadingWidth', '|' + width),
    getInitialDocument: async () => {
      await updateFileDialogLabels();
      return request('document.initial');
    },
    openMarkdownFile: async () => {
      await updateFileDialogLabels();
      return request('document.open');
    },
    // Reopens a file from its recovery ticket (fileSession.recoveryTicket).
    openRecoveryDocument: (ticket) => request('document.openRecovery', '|' + ticket),
    readDocumentRange,
    closeDocumentReadSession: (sessionId) => {
      releaseReadAhead(readAhead.get(sessionId));
      readAhead.delete(sessionId);
      return request('document.closeReadSession', '|' + sessionId);
    },
    setDocumentEncoding: (documentId, encoding) => {
      const ending = encoding.lineEnding === '\r\n' ? '1' : encoding.lineEnding === '\r' ? '2' : '0';
      return request('document.setEncoding', '|' + documentId + '|' + (encoding.bom ? '1' : '0')
        + '|' + ending + '|' + (encoding.validUtf8 ? '1' : '0') + '|' + (encoding.mixedLineEndings ? '1' : '0')
        + '|' + encoding.contentHash);
    },
    beginSave: ({ documentId, bom, lineEnding }) => {
      const ending = lineEnding === '\r\n' ? '1' : lineEnding === '\r' ? '2' : '0';
      return request('document.saveStreamBegin', '|' + documentId + '|' + (bom ? '1' : '0') + '|' + ending);
    },
    beginSaveAs: async ({ documentId, bom, lineEnding }) => {
      await updateFileDialogLabels();
      const ending = lineEnding === '\r\n' ? '1' : lineEnding === '\r' ? '2' : '0';
      return request('document.saveStreamBeginAs', '|' + documentId + '|' + (bom ? '1' : '0') + '|' + ending);
    },
    // Chunks of up to 4 MiB go through one shared buffer. Without shared
    // buffers they go as base64 messages of 256 KiB; the bridge numbers the
    // host's chunks itself either way.
    saveChunkBytes: SAVE_BUFFER_BYTES,
    supportsSavedIndex: true,
    // Copies a range of the open file into the save (pages the document
    // holds unchanged), numbered with the written chunks.
    copySaveRange: async (saveId, sequence, readSessionId, byteStart, byteLength) => {
      const state = saveTransferFor(saveId);
      const accepted = await request('document.saveStreamCopy', '|' + saveId + '|' + state.hostSequence + '|'
        + readSessionId + '|' + byteStart + '|' + byteLength);
      if (accepted !== true) return false;
      state.hostSequence += 1;
      return true;
    },
    writeSaveChunk: async (saveId, sequence, bytes) => {
      if (!(bytes instanceof Uint8Array) || bytes.length < 1 || bytes.length > SAVE_BUFFER_BYTES) return false;
      const state = saveTransferFor(saveId);
      if (state.buffer === undefined) {
        const buffer = await request('document.saveStreamBuffer', '|' + saveId);
        state.buffer = buffer instanceof ArrayBuffer && buffer.byteLength >= SAVE_BUFFER_BYTES ? buffer : null;
        if (!state.buffer && buffer instanceof ArrayBuffer) chrome.webview.releaseBuffer(buffer);
      }
      if (state.buffer) {
        new Uint8Array(state.buffer).set(bytes);
        const accepted = await request('document.saveStreamChunkShared', '|' + saveId + '|' + state.hostSequence
          + '|' + bytes.length);
        if (accepted !== true) return false;
        state.hostSequence += 1;
        return true;
      }
      for (let at = 0; at < bytes.length; at += 262144) {
        const piece = bytes.subarray(at, Math.min(bytes.length, at + 262144));
        let binary = '';
        for (let i = 0; i < piece.length; i += 32768) binary += String.fromCharCode(...piece.subarray(i, i + 32768));
        const accepted = await request('document.saveStreamChunk', '|' + saveId + '|' + state.hostSequence + '|' + btoa(binary));
        if (accepted !== true) return false;
        state.hostSequence += 1;
      }
      return true;
    },
    commitSave: (saveId, metadata = {}) => {
      const chunkCount = saveTransfer?.saveId === saveId ? saveTransfer.hostSequence : metadata.chunkCount;
      releaseSaveTransfer();
      return request('document.saveStreamCommit', '|' + saveId + '|'
        + (chunkCount ?? '') + '|' + (metadata.writtenBytes ?? '') + '|'
        + (Array.isArray(metadata.imageReferences) ? metadata.imageReferences.join(',') : '') + '|'
        + (Array.isArray(metadata.requiredImageReferences) ? metadata.requiredImageReferences.join(',') : ''));
    },
    cancelSave: (saveId) => {
      if (saveTransfer?.saveId === saveId) releaseSaveTransfer();
      return request('document.saveStreamCancel', '|' + saveId);
    },
    stageImage: async (name, bytes) => {
      let binary = '';
      for (let i = 0; i < bytes.length; i += 32768) binary += String.fromCharCode(...bytes.subarray(i, i + 32768));
      return request('image.stage', '|' + name + '|' + btoa(binary));
    },
    clearStagedImages: () => request('image.clear'),
    discardStagedImage: (name) => request('image.discard', '|' + name),
    saveMarkdownFile: async (documentId, content, saveAs, imageReferences = []) => {
      await updateFileDialogLabels();
      const managedReferences = Array.isArray(imageReferences)
        ? imageReferences.filter((name) => /^mv-[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}\.(?:png|jpg|gif|webp|bmp)$/i.test(name))
        : [];
      return request(saveAs ? 'document.saveAs' : 'document.save',
        '|' + (documentId || '') + '|' + managedReferences.join(',') + '|'
          + content.replaceAll('%', '%25').replaceAll('\0', '%00'));
    },
    installUpdate: (version, digest) => request('update.install', '|' + version + '|' + digest),
    updateArchitecture: () => request('update.architecture'),
    printMarkdown: () => request('document.print'),
    // Whole document to a PDF file, a batch at a time (see PdfExport).
    releaseMemory: () => request('memory.release'),
    savePdfBegin: (name) => request('pdf.begin', '|' + String(name || '')),
    savePdfBatch: (placeholders = []) => request('pdf.batch', '|' + placeholders.join('\n')),
    savePdfFinish: (title, partPattern = '') => request('pdf.finish', '|' + String(title || '').replace(/[\r\n]/g, ' ') + '\n' + String(partPattern || '')),
    savePdfCancel: () => request('pdf.cancel'),
    requestWindowClose: async () => {
      let allowClose = true;
      try {
        const confirmClose = window.markdownVisionReader?.requestCloseConfirmation;
        if (typeof confirmClose === 'function') allowClose = await confirmClose();
      } catch { allowClose = false; }
      return request('window.close.resolve', '|' + (allowClose ? 'true' : 'false'));
    },
    listSystemFonts: () => request('fonts.list'),
    onOpenDocument: () => {},
    onFullscreenChange: () => {}
  };
})();
)JS";
                            wchar_t language[64]{};
                            const auto length = GetEnvironmentVariableW(L"MARKDOWN_VISION_LANGUAGE", language, ARRAYSIZE(language));
                            std::wstring script(bridge);
                            if (length > 0 && length < ARRAYSIZE(language)) {
                                script += L"window.__markdownVisionLanguageOverride = " + JsonString(language) + L";";
                            }
                            g_webView->AddScriptToExecuteOnDocumentCreated(script.c_str(), nullptr);

                            EventRegistrationToken token{};
                            controller->add_AcceleratorKeyPressed(
                                Callback<ICoreWebView2AcceleratorKeyPressedEventHandler>(
                                    [](ICoreWebView2Controller*, ICoreWebView2AcceleratorKeyPressedEventArgs* args) -> HRESULT {
                                        UINT key = 0;
                                        COREWEBVIEW2_KEY_EVENT_KIND kind{};
                                        args->get_VirtualKey(&key);
                                        args->get_KeyEventKind(&kind);
                                        if (key == 'P' && kind == COREWEBVIEW2_KEY_EVENT_KIND_KEY_DOWN
                                            && GetKeyState(VK_CONTROL) < 0 && GetKeyState(VK_MENU) >= 0
                                            && GetKeyState(VK_SHIFT) >= 0) {
                                            args->put_Handled(TRUE);
                                            COREWEBVIEW2_PHYSICAL_KEY_STATUS status{};
                                            args->get_PhysicalKeyStatus(&status);
                                            if (!status.WasKeyDown) PostMessageW(g_window, kPrintShortcut, 0, 0);
                                        }
                                        return S_OK;
                                    }).Get(), &token);
                            g_webView->add_WebMessageReceived(
                                Callback<ICoreWebView2WebMessageReceivedEventHandler>(
                                    [](ICoreWebView2*, ICoreWebView2WebMessageReceivedEventArgs* args) -> HRESULT {
                                        HandleMessage(args);
                                        return S_OK;
                                    }).Get(), &token);
                            g_webView->add_ProcessFailed(
                                Callback<ICoreWebView2ProcessFailedEventHandler>(
                                    [](ICoreWebView2*, ICoreWebView2ProcessFailedEventArgs* args) -> HRESULT {
                                        COREWEBVIEW2_PROCESS_FAILED_KIND kind{};
                                        if (FAILED(args->get_ProcessFailedKind(&kind)) ||
                                            kind != COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED) return S_OK;
                                        ComPtr<ICoreWebView2ProcessFailedEventArgs2> extendedArgs;
                                        if (FAILED(args->QueryInterface(IID_PPV_ARGS(&extendedArgs))) || !extendedArgs) return S_OK;
                                        COREWEBVIEW2_PROCESS_FAILED_REASON reason{};
                                        if (FAILED(extendedArgs->get_Reason(&reason))) return S_OK;
                                        const bool outOfMemory = reason == COREWEBVIEW2_PROCESS_FAILED_REASON_OUT_OF_MEMORY;
                                        if (!outOfMemory && reason != COREWEBVIEW2_PROCESS_FAILED_REASON_TERMINATED
                                            && reason != COREWEBVIEW2_PROCESS_FAILED_REASON_CRASHED
                                            && reason != COREWEBVIEW2_PROCESS_FAILED_REASON_UNEXPECTED) return S_OK;

                                        if (g_rendererRecoveryReloadPending) {
                                            // The recovery reload failed too; do not leave a blank window open or reload in a loop.
                                            PostMessageW(g_window, kRendererOutOfMemory, 1, 0);
                                            return S_OK;
                                        }
                                        if (g_rendererRecoveryPromptShown) return S_OK;

                                        g_rendererRecoveryPromptShown = true;
                                        if (g_pendingDocumentOpen) {
                                            if (g_pendingDocumentOpen->readSession)
                                                g_pendingDocumentOpen->readSession->cancelled.store(true, std::memory_order_release);
                                            g_pendingDocumentOpen.reset();
                                            KillTimer(g_window, kDocumentOpenTimer);
                                        }
                                        if (g_pendingDocumentRead) {
                                            g_pendingDocumentRead->session->cancelled.store(true, std::memory_order_release);
                                            g_pendingDocumentRead.reset();
                                            KillTimer(g_window, kDocumentReadTimer);
                                        }
                                        for (auto& entry : g_documentReadSessions)
                                            entry.second->cancelled.store(true, std::memory_order_release);
                                        g_documentReadSessions.clear();
                                        PostMessageW(g_window, outOfMemory ? kRendererOutOfMemory : kRendererExited, 0, 0);
                                        return S_OK;
                                    }).Get(), &token);
                            g_webView->add_DocumentTitleChanged(
                                Callback<ICoreWebView2DocumentTitleChangedEventHandler>(
                                    [](ICoreWebView2* sender, IUnknown*) -> HRESULT {
                                        LPWSTR title = nullptr;
                                        if (SUCCEEDED(sender->get_DocumentTitle(&title)) && title) {
                                            SetWindowTextW(g_window, title);
                                            CoTaskMemFree(title);
                                        }
                                        return S_OK;
                                    }).Get(), &token);
                            g_webView->add_NewWindowRequested(
                                Callback<ICoreWebView2NewWindowRequestedEventHandler>(
                                    [](ICoreWebView2*, ICoreWebView2NewWindowRequestedEventArgs* args) -> HRESULT {
                                        LPWSTR uri = nullptr;
                                        if (SUCCEEDED(args->get_Uri(&uri)) && uri) {
                                            ShellExecuteW(nullptr, L"open", uri, nullptr, nullptr, SW_SHOWNORMAL);
                                            CoTaskMemFree(uri);
                                        }
                                        args->put_Handled(TRUE);
                                        return S_OK;
                                    }).Get(), &token);

                            ComPtr<ICoreWebView2_3> mappedView;
                            if (SUCCEEDED(g_webView.As(&mappedView)) && mappedView &&
                                SUCCEEDED(mappedView->SetVirtualHostNameToFolderMapping(
                                    kAppVirtualHost, g_webContentDirectory.c_str(),
                                    COREWEBVIEW2_HOST_RESOURCE_ACCESS_KIND_DENY_CORS))) {
                                g_webView->Navigate(L"https://markdownvision-app.invalid/index.html");
                            } else {
                                const auto index = std::filesystem::path(g_webContentDirectory) / L"index.html";
                                std::wstring indexUrl = L"file:///" + index.wstring();
                                std::replace(indexUrl.begin(), indexUrl.end(), L'\\', L'/');
                                g_webView->Navigate(indexUrl.c_str());
                            }
                            return S_OK;
                        }).Get());
            }).Get());
}

LRESULT CALLBACK WindowProcedure(HWND window, UINT message, WPARAM wParam, LPARAM lParam) {
    switch (message) {
    case WM_CREATE:
        g_window = window;
        SetDocumentTitle(g_startupPath);
        ApplySystemWindowFrame(window);
        InitializeWebView();
        return 0;
    case WM_SETTINGCHANGE:
        ApplySystemWindowFrame(window);
        return 0;
    case WM_SIZE:
        ResizeWebView();
        return 0;
    case kDocumentReadReady:
        FinishDocumentRead();
        return 0;
    case kPdfStepDone:
        FinishPdfStep(std::unique_ptr<PdfStepResult>(reinterpret_cast<PdfStepResult*>(lParam)));
        return 0;
    case WM_TIMER:
        if (wParam == kDocumentOpenTimer) {
            FinishDocumentOpen();
            return 0;
        }
        if (wParam == kDocumentReadTimer) {
            FinishDocumentRead();
            return 0;
        }
        if (wParam == kDocumentSaveTimer) {
            FinishDocumentSave();
            return 0;
        }
        break;
    case WM_CLOSE:
        if (g_closePending) return 0;
        if (!g_webView) {
            DestroyWindow(window);
            return 0;
        }
        g_closePending = true;
        if (FAILED(g_webView->ExecuteScript(L"window.desktop?.requestWindowClose?.()", nullptr))) {
            g_closePending = false;
        }
        return 0;
    case kCloseDecision:
        g_closePending = false;
        if (wParam) DestroyWindow(window);
        return 0;
    case kRendererOutOfMemory:
        g_closePending = false;
        CancelStagedSave();
        if (wParam) { // Second OOM during the clean reload.
            DestroyWindow(window);
            return 0;
        }
        if (MessageBoxW(window,
            L"Markdown Vision ran out of memory while displaying this document. Your file remains on disk. Any edits not saved before the crash may be lost. Reopen Markdown Vision without this document, then try again after closing other apps or opening a smaller file?",
            kAppName, MB_YESNO | MB_ICONWARNING | MB_DEFBUTTON1) == IDYES) {
            // Do not reopen a startup file that just exhausted renderer memory.
            g_initialTaken = true;
            g_rendererRecoveryReloadPending = true;
            if (g_webView && SUCCEEDED(g_webView->Reload())) return 0;
            DestroyWindow(window);
        } else {
            DestroyWindow(window);
        }
        return 0;
    case kRendererExited:
        // Reload without reopening the startup file; the page offers to
        // recover unsaved edits from its journal.
        g_closePending = false;
        CancelStagedSave();
        g_initialTaken = true;
        g_rendererRecoveryReloadPending = true;
        if (!g_webView || FAILED(g_webView->Reload())) DestroyWindow(window);
        return 0;
    case kPrintShortcut:
        if (g_webView) g_webView->ExecuteScript(L"window.markdownVisionReader?.printDocument()", nullptr);
        return 0;
    case kUpdateDownloaded: {
        std::unique_ptr<UpdateResult> result(reinterpret_cast<UpdateResult*>(lParam));
        bool started = false;
        if (result->verified) {
            started = reinterpret_cast<INT_PTR>(ShellExecuteW(window, L"open", result->path.c_str(), nullptr, nullptr, SW_SHOWNORMAL)) > 32;
            if (!started) DeleteFileW(result->path.c_str());
        }
        Resolve(result->id, started ? L"true" : L"false");
        return 0;
    }
    case WM_GETMINMAXINFO:
        reinterpret_cast<MINMAXINFO*>(lParam)->ptMinTrackSize = {680, 520};
        return 0;
    case WM_DESTROY:
        // A PDF export thread may still hold its joiner; leave it to exit.
        if (g_pdf && g_pdf->busy) (void)g_pdf.release();
        else EndPdfExport();
        KillTimer(window, kDocumentOpenTimer);
        KillTimer(window, kDocumentReadTimer);
        KillTimer(window, kDocumentSaveTimer);
        g_pendingDocumentOpen.reset();
        if (g_pendingDocumentRead) g_pendingDocumentRead->session->cancelled.store(true, std::memory_order_release);
        CancelStagedSave();
        if (g_pendingDocumentSave) {
            g_pendingDocumentSave->session->cancelled.store(true, std::memory_order_release);
            DeleteStagedSave(g_pendingDocumentSave->session);
            g_pendingDocumentSave.reset();
        }
        for (auto& entry : g_documentReadSessions) entry.second->cancelled.store(true, std::memory_order_release);
        g_documentReadSessions.clear();
        g_webView.Reset();
        g_controller.Reset();
        PostQuitMessage(0);
        return 0;
    }
    return DefWindowProcW(window, message, wParam, lParam);
}
} // namespace

int StartupShowCommand(int showCommand) {
    if (showCommand == SW_SHOWDEFAULT) {
        STARTUPINFOW startup{sizeof(startup)};
        GetStartupInfoW(&startup);
        if (startup.dwFlags & STARTF_USESHOWWINDOW) showCommand = startup.wShowWindow;
    }
    switch (showCommand) {
    case SW_SHOWMINIMIZED:
    case SW_MINIMIZE:
    case SW_SHOWMINNOACTIVE:
    case SW_FORCEMINIMIZE:
    case SW_SHOWNOACTIVATE:
    case SW_SHOWNA:
        return SW_RESTORE;
    default:
        return showCommand;
    }
}

int APIENTRY wWinMain(HINSTANCE instance, HINSTANCE, LPWSTR, int showCommand) {
#ifdef MARKDOWN_VISION_ISOLATED_TEST
    if (std::wstring(GetCommandLineW()).find(L"--markdown-vision-test-document-sessions") != std::wstring::npos) {
        return RunDocumentReadSessionTests();
    }
#endif
    CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED);
    g_startupPath = StartupDocument();
    if (!g_startupPath.empty() && std::wstring(GetCommandLineW()).find(kDetachedFlag) == std::wstring::npos) {
        LaunchDetached(g_startupPath);
        CoUninitialize();
        return 0;
    }

    WNDCLASSEXW windowClass{sizeof(windowClass)};
    windowClass.lpfnWndProc = WindowProcedure;
    windowClass.hInstance = instance;
    windowClass.hCursor = LoadCursorW(nullptr, IDC_ARROW);
    windowClass.hIcon = LoadIconW(instance, MAKEINTRESOURCEW(101));
    windowClass.hIconSm = static_cast<HICON>(LoadImageW(
        instance, MAKEINTRESOURCEW(101), IMAGE_ICON,
        GetSystemMetrics(SM_CXSMICON), GetSystemMetrics(SM_CYSMICON), LR_DEFAULTCOLOR));
    static HBRUSH startupBrush = CreateSolidBrush(RGB(28, 28, 27));
    windowClass.hbrBackground = startupBrush;
    windowClass.lpszClassName = kClassName;
    RegisterClassExW(&windowClass);

    HWND window = CreateWindowExW(0, kClassName, kAppName, WS_OVERLAPPEDWINDOW,
        CW_USEDEFAULT, CW_USEDEFAULT, 1180, 820, nullptr, nullptr, instance, nullptr);
    if (!window) return 1;
    ShowWindow(window, StartupShowCommand(showCommand));
    UpdateWindow(window);

    MSG message{};
    while (GetMessageW(&message, nullptr, 0, 0) > 0) {
        TranslateMessage(&message);
        DispatchMessageW(&message);
    }
    CoUninitialize();
    return static_cast<int>(message.wParam);
}
