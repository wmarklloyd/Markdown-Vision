#pragma once
#include <windows.h>
#include <string>

inline std::wstring ReadLastOpenDirectory(HKEY root, const wchar_t* keyName) {
    wchar_t stored[32768]{};
    DWORD size = sizeof(stored);
    if (RegGetValueW(root, keyName, L"LastOpenDirectory", RRF_RT_REG_SZ, nullptr, stored, &size) != ERROR_SUCCESS) return {};
    const DWORD attributes = GetFileAttributesW(stored);
    return attributes != INVALID_FILE_ATTRIBUTES && (attributes & FILE_ATTRIBUTE_DIRECTORY) ? stored : L"";
}

inline bool WriteLastOpenDirectory(HKEY root, const wchar_t* keyName, const std::wstring& directory) {
    HKEY key = nullptr;
    if (RegCreateKeyExW(root, keyName, 0, nullptr, 0, KEY_SET_VALUE, nullptr, &key, nullptr) != ERROR_SUCCESS) return false;
    const auto result = RegSetValueExW(key, L"LastOpenDirectory", 0, REG_SZ,
        reinterpret_cast<const BYTE*>(directory.c_str()), static_cast<DWORD>((directory.size() + 1) * sizeof(wchar_t)));
    RegCloseKey(key);
    return result == ERROR_SUCCESS;
}
