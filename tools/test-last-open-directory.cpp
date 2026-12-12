#include "../native-cpp/LastOpenDirectory.h"
#include <cwchar>

int wmain(int argc, wchar_t** argv) {
    if (argc < 3) return 1;
    if (std::wcscmp(argv[1], L"cleanup") == 0) return RegDeleteKeyW(HKEY_CURRENT_USER, argv[2]) == ERROR_SUCCESS ? 0 : 1;
    if (argc != 4) return 1;
    if (std::wcscmp(argv[1], L"write") == 0) return WriteLastOpenDirectory(HKEY_CURRENT_USER, argv[2], argv[3]) ? 0 : 1;
    if (std::wcscmp(argv[1], L"read") == 0) return ReadLastOpenDirectory(HKEY_CURRENT_USER, argv[2]) == argv[3] ? 0 : 1;
    if (std::wcscmp(argv[1], L"missing") == 0) return ReadLastOpenDirectory(HKEY_CURRENT_USER, argv[2]).empty() ? 0 : 1;
    return 1;
}
