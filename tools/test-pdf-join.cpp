// Joins PDF files with the host's joiner, for tools/qa/test-pdf-join.cjs.
//   test-pdf-join <output.pdf> [--xref-stream] [--part-bytes N] <input.pdf>[|placeholder,placeholder...] ...
// Prints {"pages":N,"objects":N,"bytes":N,"parts":N} or {"error":"..."}.
#include <fstream>
#include <iostream>
#include <iterator>
#include <sstream>

#include "../native-cpp/PdfJoin.h"

int wmain(int argc, wchar_t** argv) {
    if (argc < 3) { std::cout << "{\"error\":\"usage\"}\n"; return 2; }
    pdfjoin::Joiner joiner;
    std::string error;
    int first = 2;
    for (; first < argc; ++first) {
        const std::wstring option = argv[first];
        if (option == L"--xref-stream") joiner.forceCrossReferenceStream = true;
        else if (option == L"--part-bytes" && first + 1 < argc) joiner.partLimit = std::stoull(argv[++first]);
        else break;
    }
    if (!joiner.Begin(argv[1], error)) { std::cout << "{\"error\":\"" << error << "\"}\n"; return 1; }
    for (int i = first; i < argc; ++i) {
        std::wstring argument = argv[i];
        std::unordered_set<std::string> placeholders;
        const size_t bar = argument.find(L'|');
        if (bar != std::wstring::npos) {
            std::wstring list = argument.substr(bar + 1);
            argument.resize(bar);
            std::wstringstream stream(list);
            for (std::wstring item; std::getline(stream, item, L',');) {
                if (item.empty()) continue;
                std::string name;
                for (wchar_t c : item) name.push_back(static_cast<char>(c));  // test names are ASCII
                placeholders.insert(name);
            }
        }
        std::ifstream input(argument, std::ios::binary);
        const std::string data((std::istreambuf_iterator<char>(input)), std::istreambuf_iterator<char>());
        uint32_t pages = 0;
        if (data.empty() || !joiner.AddBatch(data, placeholders, pages, error)) {
            std::cout << "{\"error\":\"batch " << (i - first) << ": " << error << "\"}\n";
            return 1;
        }
    }
    const uint64_t objects = joiner.Objects(), bytes = joiner.Bytes();
    if (!joiner.Finish("Joined \xC3\xA9 test", "{name} (part {part} of {count})", error)) {
        std::cout << "{\"error\":\"" << error << "\"}\n";
        return 1;
    }
    std::cout << "{\"pages\":" << joiner.Pages() << ",\"objects\":" << objects << ",\"bytes\":" << bytes
              << ",\"parts\":" << joiner.Files().size() << "}\n";
    return 0;
}
