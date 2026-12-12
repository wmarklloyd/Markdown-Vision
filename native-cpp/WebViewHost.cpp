#include <windows.h>
#include <commdlg.h>
#include <dwmapi.h>
#include <shellapi.h>
#include <shlwapi.h>
#include <shlobj.h>
#include <urlmon.h>
#include <bcrypt.h>
#include <wincrypt.h>
#pragma comment(lib, "crypt32.lib")
#include <wrl.h>
#include <WebView2.h>

#include <algorithm>
#include <atomic>
#include <filesystem>
#include <fstream>
#include <initializer_list>
#include <limits>
#include <memory>
#include <optional>
#include <string>
#include <thread>
#include <set>
#include <vector>

#include "EmbeddedWebAssets.h"
#include "StartupTranslations.h"

using Microsoft::WRL::Callback;
using Microsoft::WRL::ComPtr;

namespace {
constexpr wchar_t kClassName[] = L"MarkdownVisionNativeWebView";
constexpr wchar_t kAppName[] = L"Markdown Vision";
constexpr wchar_t kDetachedFlag[] = L"--markdown-vision-detached";
constexpr wchar_t kAppVirtualHost[] = L"markdownvision-app.invalid";
constexpr UINT kPrintShortcut = WM_APP + 1;
constexpr UINT kUpdateDownloaded = WM_APP + 2;
constexpr UINT kCloseDecision = WM_APP + 3;
constexpr UINT_PTR kDocumentOpenTimer = 1;

HWND g_window = nullptr;
ComPtr<ICoreWebView2Controller> g_controller;
ComPtr<ICoreWebView2> g_webView;
ComPtr<ICoreWebView2Environment> g_environment;
std::wstring g_startupPath;
std::wstring ModuleDirectory();
bool g_initialTaken = false;
bool g_saving = false;
bool g_closePending = false;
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

struct OpenDocument {
    std::wstring id;
    std::wstring path;
    std::string bytes;
    LineEnding lineEnding = LineEnding::lf;
    bool bom = false;
    bool validUtf8 = true;
};

struct PendingDocumentOpen {
    std::wstring requestId;
    std::optional<OpenDocument> document;
    std::wstring response;
    std::atomic<bool> ready{false};
};

std::shared_ptr<PendingDocumentOpen> g_pendingDocumentOpen;
std::optional<OpenDocument> g_document;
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

LineEnding DetectLineEnding(const std::string& bytes) {
    bool crlf = false, cr = false, lf = false;
    for (size_t i = 0; i < bytes.size(); ++i) {
        if (bytes[i] == '\r') {
            if (i + 1 < bytes.size() && bytes[i + 1] == '\n') { crlf = true; ++i; }
            else cr = true;
        } else if (bytes[i] == '\n') lf = true;
        if ((crlf && (cr || lf)) || (cr && lf)) return LineEnding::mixed;
    }
    return crlf ? LineEnding::crlf : cr ? LineEnding::cr : LineEnding::lf;
}

std::wstring DecodeText(OpenDocument& document) {
    document.bom = document.bytes.compare(0, 3, "\xef\xbb\xbf") == 0;
    document.lineEnding = DetectLineEnding(document.bytes);
    const size_t skip = document.bom ? 3 : 0;
    if (document.bytes.size() == skip) return {};
    const char* bytes = document.bytes.data() + skip;
    const int length = static_cast<int>(document.bytes.size() - skip);
    int count = MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, bytes, length, nullptr, 0);
    document.validUtf8 = count > 0;
    if (!document.validUtf8) count = MultiByteToWideChar(CP_UTF8, 0, bytes, length, nullptr, 0);
    std::wstring result(count, L'\0');
    if (count) MultiByteToWideChar(CP_UTF8, 0, bytes, length, result.data(), count);
    return result;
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
    if (!ReadFileBytes(document.path, document.bytes) ||
        document.bytes.size() > static_cast<size_t>((std::numeric_limits<int>::max)())) return;
    const auto text = DecodeText(document);
    auto json = L"{\"id\":" + JsonString(pending.requestId) + L",\"result\":{\"name\":" +
        JsonString(std::filesystem::path(document.path).filename().wstring()) +
        L",\"documentId\":" + JsonString(document.id) + L",\"imageBase\":" +
        JsonString(MapDocumentImages(document)) + L",\"content\":";
    json.reserve(json.size() + text.size() + 4);
    AppendJsonString(json, text);
    json += L"}}";
    pending.response = std::move(json);
    pending.document = std::move(document);
}

void SetDocumentTitle(const std::wstring& path) {
    const std::wstring title = path.empty()
        ? kAppName
        : std::filesystem::path(path).filename().wstring();
    SetWindowTextW(g_window, title.c_str());
}

std::wstring PickDocument() {
    static std::wstring lastSelectedDirectory;
#ifndef MARKDOWN_VISION_ISOLATED_TEST
    if (lastSelectedDirectory.empty()) {
        wchar_t stored[32768]{};
        DWORD size = sizeof(stored);
        if (RegGetValueW(HKEY_CURRENT_USER, L"Software\\Markdown Vision", L"LastOpenDirectory",
            RRF_RT_REG_SZ, nullptr, stored, &size) == ERROR_SUCCESS) {
            const DWORD attributes = GetFileAttributesW(stored);
            if (attributes != INVALID_FILE_ATTRIBUTES && (attributes & FILE_ATTRIBUTE_DIRECTORY)) lastSelectedDirectory = stored;
        }
    }
#endif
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
    lastSelectedDirectory = std::filesystem::path(selectedPath).parent_path().wstring();
#ifndef MARKDOWN_VISION_ISOLATED_TEST
    HKEY key = nullptr;
    if (RegCreateKeyExW(HKEY_CURRENT_USER, L"Software\\Markdown Vision", 0, nullptr, 0, KEY_SET_VALUE,
        nullptr, &key, nullptr) == ERROR_SUCCESS) {
        RegSetValueExW(key, L"LastOpenDirectory", 0, REG_SZ,
            reinterpret_cast<const BYTE*>(lastSelectedDirectory.c_str()),
            static_cast<DWORD>((lastSelectedDirectory.size() + 1) * sizeof(wchar_t)));
        RegCloseKey(key);
    }
#endif
    return selectedPath;
}

std::wstring PickSavePath(const OpenDocument* document) {
    wchar_t path[32768]{};
    wcsncpy_s(path, g_fileDialogLabels.untitled.c_str(), _TRUNCATE);
    const std::wstring directory = document ? std::filesystem::path(document->path).parent_path().wstring() : L"";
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

bool EncodeText(const std::wstring& text, LineEnding ending, bool bom, std::string& bytes) {
    std::wstring normalized;
    normalized.reserve(text.size());
    for (size_t i = 0; i < text.size(); ++i) {
        const wchar_t ch = text[i];
        if (ch != L'\r' && ch != L'\n') {
            normalized += ch;
            continue;
        }
        if (ch == L'\r' && i + 1 < text.size() && text[i + 1] == L'\n') ++i;
        if (ending == LineEnding::cr || ending == LineEnding::crlf) normalized += L'\r';
        if (ending != LineEnding::cr) normalized += L'\n';
    }
    bytes = bom ? "\xef\xbb\xbf" : "";
    if (normalized.empty()) return true;
    if (normalized.size() > static_cast<size_t>((std::numeric_limits<int>::max)())) return false;
    const int length = static_cast<int>(normalized.size());
    const int count = WideCharToMultiByte(CP_UTF8, WC_ERR_INVALID_CHARS, normalized.data(), length, nullptr, 0, nullptr, nullptr);
    if (!count) return false;
    const size_t offset = bytes.size();
    bytes.resize(offset + count);
    return WideCharToMultiByte(CP_UTF8, WC_ERR_INVALID_CHARS, normalized.data(), length,
        bytes.data() + offset, count, nullptr, nullptr) == count;
}

enum class FileWriteResult { saved, changed, error, recovery };

FileWriteResult ReplaceDocument(const std::wstring& path, const std::string& bytes, const std::string* previous,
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
    auto result = FileWriteResult::error;
    if (flushed && closed) {
        if (previous) {
            std::string current;
            if (!ReadFileBytes(path, current) || current != *previous) {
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
        } else if (MoveFileExW(temporary.c_str(), path.c_str(), MOVEFILE_WRITE_THROUGH)) {
            result = FileWriteResult::saved;
        }
    }
    if (result != FileWriteResult::saved) DeleteFileW(temporary.c_str());
    return result;
}

std::wstring SaveError(const std::wstring& message) {
    return L"{\"status\":\"error\",\"message\":" + JsonString(message) + L"}";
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
    if (!choosePath && !current->validUtf8) return SaveError(L"Use Save As to create a UTF-8 copy of this file.");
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
    if (!EncodeText(text, next.lineEnding, next.bom, next.bytes)) return SaveError(L"The draft could not be encoded as UTF-8.");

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

    std::string confirmed;
    const std::string* previous = !choosePath ? &current->bytes : nullptr;
    if (choosePath && GetFileAttributesW(next.path.c_str()) != INVALID_FILE_ATTRIBUTES) {
        if (!ReadFileBytes(next.path, confirmed)) {
            RemoveCreatedImages(createdImages);
            return SaveError(L"Windows could not read the selected destination.");
        }
        previous = &confirmed;
    }
    std::wstring recoveryPath;
    switch (ReplaceDocument(next.path, next.bytes, previous, recoveryPath)) {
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
    g_stagedImages.erase(std::remove_if(g_stagedImages.begin(), g_stagedImages.end(), [&](const auto& entry) {
        return managedImages.find(entry.first) != managedImages.end();
    }), g_stagedImages.end());
    next.id = choosePath ? std::to_wstring(++g_documentSequence) : current->id;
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
    g_document = std::move(pending->document);
    g_stagedImages.clear();
    if (g_webView) g_webView->PostWebMessageAsJson(pending->response.c_str());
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
    else if (method == L"document.save" || method == L"document.saveAs") {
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
    case WM_TIMER:
        if (wParam == kDocumentOpenTimer) {
            FinishDocumentOpen();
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
        KillTimer(window, kDocumentOpenTimer);
        g_pendingDocumentOpen.reset();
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
