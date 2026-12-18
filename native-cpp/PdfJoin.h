// Joins the PDF files Chromium writes for successive parts of a document into
// one PDF, streaming each part to disk as it arrives. Whole-document Print
// to a PDF file renders the document in batches (Chromium holds every page
// of a print job in memory, about 0.85 MiB a page), so the host joins them.
//
// It reads what Chromium's PDF writer (Skia) produces: a classic
// cross-reference table, no object streams, no encryption, pages with their
// own resources, and links to named destinations in a /Dests dictionary.
// Anything else is refused rather than joined wrongly.
//
// Every object of a batch is copied with its number shifted into the joined
// file, except the batch's catalog, information and destination
// dictionaries. Link annotations are written inside their page, which keeps
// the object count near two a page: about 2.5 million at 1 GB, well below
// the 8,388,607 objects PDF readers accept. Destinations are merged. Each
// batch names the placeholder targets it added for links leaving it: those
// are dropped, and the links go through an action written once every
// destination is known.
// What is kept in memory per page is one object offset; the destination
// list goes to a file beside the output.
//
// Output past Joiner::partLimit (2 GB) continues in a new file, since common
// PDF readers cannot open 4 GiB or more: the parts are named from the chosen
// file ("Notes (part 2 of 6).pdf"), and a link to a target in another part
// opens that part at the target (a GoToR action).
#pragma once

#include <algorithm>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <filesystem>
#include <memory>
#include <string>
#include <string_view>
#include <system_error>
#include <unordered_map>
#include <unordered_set>
#include <utility>
#include <vector>

namespace pdfjoin {

struct Value {
    enum Kind { Null, Bool, Number, Name, String, Keyword, Array, Dict, Ref } kind = Null;
    std::string text;               // the token as written, for the scalar kinds
    uint32_t number = 0;            // Ref
    std::vector<std::string> keys;  // Dict
    std::vector<Value> items;       // Array items, or Dict values

    const Value* get(std::string_view key) const {
        if (kind != Dict) return nullptr;
        for (size_t i = 0; i < keys.size(); ++i) if (keys[i] == key) return &items[i];
        return nullptr;
    }
    bool isName(std::string_view name) const { return kind == Name && text == name; }
};

class Lexer {
public:
    Lexer(std::string_view data, size_t at) : d(data), p(at) {}
    std::string_view d;
    size_t p;

    static bool White(char c) { return c == 0 || c == 9 || c == 10 || c == 12 || c == 13 || c == 32; }
    static bool Delimiter(char c) { return c && std::strchr("()<>[]{}/%", c) != nullptr; }

    void Skip() {
        while (p < d.size()) {
            if (White(d[p])) ++p;
            else if (d[p] == '%') { while (p < d.size() && d[p] != '\n' && d[p] != '\r') ++p; }
            else break;
        }
    }
    // The next token, or an empty view at the end.
    std::string_view Next() {
        Skip();
        if (p >= d.size()) return {};
        const size_t start = p;
        const char c = d[p];
        if (c == '(') {
            int depth = 0;
            while (p < d.size()) {
                const char ch = d[p++];
                if (ch == '\\') { ++p; continue; }
                if (ch == '(') ++depth;
                else if (ch == ')' && --depth == 0) break;
            }
            if (depth != 0) p = d.size() + 1;  // unterminated
        } else if (c == '<' || c == '>') {
            if (p + 1 < d.size() && d[p + 1] == c) p += 2;
            else if (c == '<') {
                while (p < d.size() && d[p] != '>') ++p;
                ++p;
            } else ++p;
        } else if (c == '[' || c == ']' || c == '{' || c == '}') {
            ++p;
        } else if (c == '/') {
            ++p;
            while (p < d.size() && !White(d[p]) && !Delimiter(d[p])) ++p;
        } else {
            while (p < d.size() && !White(d[p]) && !Delimiter(d[p])) ++p;
        }
        if (p > d.size()) { p = d.size(); return {}; }
        return d.substr(start, p - start);
    }
};

inline bool ParseUnsigned(std::string_view text, uint64_t& value) {
    if (text.empty() || text.size() > 19) return false;
    value = 0;
    for (char c : text) {
        if (c < '0' || c > '9') return false;
        value = value * 10 + static_cast<uint64_t>(c - '0');
    }
    return true;
}

inline bool IsNumberToken(std::string_view token) {
    if (token.empty()) return false;
    for (char c : token) if (!((c >= '0' && c <= '9') || c == '.' || c == '-' || c == '+')) return false;
    return true;
}

// Parses one value at the lexer's position. Depth guards malformed input.
inline bool ParseValue(Lexer& lexer, Value& out, int depth = 0) {
    if (depth > 64) return false;
    const std::string_view token = lexer.Next();
    if (token.empty()) return false;
    out = Value{};
    if (token == "<<") {
        out.kind = Value::Dict;
        for (;;) {
            const size_t mark = lexer.p;
            const std::string_view key = lexer.Next();
            if (key == ">>") return true;
            if (key.empty() || key[0] != '/') { lexer.p = mark; return false; }
            out.keys.emplace_back(key);
            out.items.emplace_back();
            if (!ParseValue(lexer, out.items.back(), depth + 1)) return false;
        }
    }
    if (token == "[") {
        out.kind = Value::Array;
        for (;;) {
            const size_t mark = lexer.p;
            const std::string_view next = lexer.Next();
            if (next == "]") return true;
            if (next.empty()) return false;
            lexer.p = mark;
            out.items.emplace_back();
            if (!ParseValue(lexer, out.items.back(), depth + 1)) return false;
        }
    }
    if (token[0] == '/') { out.kind = Value::Name; out.text = token; return true; }
    if (token[0] == '(' || token[0] == '<') { out.kind = Value::String; out.text = token; return true; }
    if (IsNumberToken(token)) {
        uint64_t number = 0;
        if (ParseUnsigned(token, number) && number <= 0xFFFFFFFFull) {
            const size_t mark = lexer.p;
            uint64_t generation = 0;
            if (ParseUnsigned(lexer.Next(), generation) && lexer.Next() == "R") {
                out.kind = Value::Ref;
                out.number = static_cast<uint32_t>(number);
                return true;
            }
            lexer.p = mark;
        }
        out.kind = Value::Number;
        out.text = token;
        return true;
    }
    if (token == "true" || token == "false") { out.kind = Value::Bool; out.text = token; return true; }
    if (token == "null") { out.kind = Value::Null; return true; }
    if (token == ">>" || token == "]" || token == "{" || token == "}") return false;
    out.kind = Value::Keyword;
    out.text = token;
    return true;
}

// A PDF name's bytes, with #xx escapes decoded and without the slash.
inline std::string DecodeName(std::string_view name) {
    auto hex = [](char c) -> int {
        if (c >= '0' && c <= '9') return c - '0';
        if (c >= 'a' && c <= 'f') return c - 'a' + 10;
        if (c >= 'A' && c <= 'F') return c - 'A' + 10;
        return -1;
    };
    std::string bytes;
    for (size_t i = 1; i < name.size(); ++i) {
        if (name[i] == '#' && i + 2 < name.size()) {
            const int high = hex(name[i + 1]);
            const int low = hex(name[i + 2]);
            if (high >= 0 && low >= 0) {
                bytes.push_back(static_cast<char>(high * 16 + low));
                i += 2;
                continue;
            }
        }
        bytes.push_back(name[i]);
    }
    return bytes;
}

// One parsed object of a batch.
struct Object {
    Value value;
    std::string_view stream;  // the raw stream bytes, when it has one
    bool hasStream = false;
};

class Batch {
public:
    explicit Batch(std::string_view data) : d(data) {}
    std::string_view d;
    std::vector<uint64_t> offsets;  // by object number; 0 when not in use
    uint32_t root = 0;
    uint32_t info = 0;

    bool ReadCrossReference(std::string& error) {
        const size_t marker = d.rfind("startxref");
        if (marker == std::string_view::npos) { error = "no startxref"; return false; }
        Lexer lexer(d, marker + 9);
        uint64_t at = 0;
        if (!ParseUnsigned(lexer.Next(), at) || at >= d.size()) { error = "bad startxref"; return false; }
        lexer.p = static_cast<size_t>(at);
        if (lexer.Next() != "xref") { error = "unsupported cross-reference stream"; return false; }
        for (;;) {
            const size_t mark = lexer.p;
            const std::string_view token = lexer.Next();
            if (token == "trailer") break;
            uint64_t first = 0, count = 0;
            if (!ParseUnsigned(token, first) || !ParseUnsigned(lexer.Next(), count)
                || first + count > 50'000'000) { error = "bad cross-reference table"; return false; }
            if (offsets.size() < first + count) offsets.resize(static_cast<size_t>(first + count), 0);
            for (uint64_t i = 0; i < count; ++i) {
                uint64_t offset = 0, generation = 0;
                if (!ParseUnsigned(lexer.Next(), offset) || !ParseUnsigned(lexer.Next(), generation)) {
                    error = "bad cross-reference entry";
                    return false;
                }
                const std::string_view type = lexer.Next();
                if (type == "n") {
                    if (generation != 0 || offset >= d.size()) { error = "unsupported object generation"; return false; }
                    offsets[static_cast<size_t>(first + i)] = offset;
                } else if (type != "f") { error = "bad cross-reference type"; return false; }
            }
            (void)mark;
        }
        Value trailer;
        if (!ParseValue(lexer, trailer) || trailer.kind != Value::Dict) { error = "bad trailer"; return false; }
        if (trailer.get("/Prev") || trailer.get("/Encrypt")) { error = "unsupported updated or encrypted PDF"; return false; }
        const Value* rootRef = trailer.get("/Root");
        if (!rootRef || rootRef->kind != Value::Ref) { error = "no catalog"; return false; }
        root = rootRef->number;
        if (const Value* infoRef = trailer.get("/Info"); infoRef && infoRef->kind == Value::Ref) info = infoRef->number;
        return true;
    }

    bool InUse(uint32_t number) const { return number < offsets.size() && offsets[number] != 0; }

    bool Load(uint32_t number, Object& object, std::string& error, int depth = 0) const {
        if (!InUse(number)) { error = "missing object " + std::to_string(number); return false; }
        Lexer lexer(d, static_cast<size_t>(offsets[number]));
        uint64_t found = 0, generation = 0;
        if (!ParseUnsigned(lexer.Next(), found) || found != number || !ParseUnsigned(lexer.Next(), generation)
            || lexer.Next() != "obj") { error = "bad object header " + std::to_string(number); return false; }
        object = Object{};
        if (!ParseValue(lexer, object.value)) { error = "bad object " + std::to_string(number); return false; }
        const std::string_view keyword = lexer.Next();
        if (keyword == "endobj") return true;
        if (keyword != "stream" || object.value.kind != Value::Dict) { error = "bad object end " + std::to_string(number); return false; }
        size_t start = lexer.p;
        if (start < d.size() && d[start] == '\r') ++start;
        if (start < d.size() && d[start] == '\n') ++start;
        uint64_t length = 0;
        const Value* lengthValue = object.value.get("/Length");
        if (lengthValue && lengthValue->kind == Value::Number) {
            if (!ParseUnsigned(lengthValue->text, length)) { error = "bad stream length"; return false; }
        } else if (lengthValue && lengthValue->kind == Value::Ref && depth == 0) {
            Object lengthObject;
            if (!Load(lengthValue->number, lengthObject, error, 1) || lengthObject.value.kind != Value::Number
                || !ParseUnsigned(lengthObject.value.text, length)) { error = "bad stream length"; return false; }
        } else { error = "no stream length"; return false; }
        if (start + length > d.size()) { error = "stream past the end"; return false; }
        Lexer end(d, static_cast<size_t>(start + length));
        if (end.Next() != "endstream" || end.Next() != "endobj") { error = "bad stream end " + std::to_string(number); return false; }
        object.stream = d.substr(start, static_cast<size_t>(length));
        object.hasStream = true;
        return true;
    }
};

class Joiner {
public:
    ~Joiner() { Abort(); }

    // For tests: write a cross-reference stream even when a table fits.
    bool forceCrossReferenceStream = false;

    // The most bytes one output file takes before the next batch starts a new
    // part. Windows' own PDF reader refuses a file of 4 GiB or more, and
    // PDFium's file access (Chromium's and Edge's viewer) is 32-bit on
    // Windows, so parts stay below 2 GiB.
    uint64_t partLimit = 2'000'000'000ull;

    // Starts writing beside `target`; Finish moves the result there (or, in
    // parts, to names made from it).
    bool Begin(const std::wstring& target, std::string& error) {
        Abort();
        target_ = target;
        pages_ = 0;
        definedIn_.clear();
        files_.clear();
        if (!StartPart()) { error = "cannot create the PDF file"; Abort(); return false; }
        return true;
    }

    uint64_t Pages() const { return pages_; }
    uint64_t Bytes() const {
        uint64_t total = 0;
        for (const auto& part : parts_) total += part->position;
        return total;
    }
    size_t Objects() const {
        size_t total = 0;
        for (const auto& part : parts_) total += part->offsets.size();
        return total;
    }
    size_t Parts() const { return parts_.size(); }
    // The files written, in order, after Finish.
    const std::vector<std::wstring>& Files() const { return files_; }

    // Appends a batch. Destinations named in `placeholders` (their decoded
    // names) are dropped from it, and links to them go through an action
    // that Finish writes once every destination is known.
    bool AddBatch(std::string_view data, const std::unordered_set<std::string>& placeholders,
        uint32_t& pagesAdded, std::string& error) {
        pagesAdded = 0;
        if (parts_.empty() || !parts_.back()->file) { error = "no PDF file is open"; return false; }
        Batch batch(data);
        if (!batch.ReadCrossReference(error)) return false;
        Object catalog;
        if (!batch.Load(batch.root, catalog, error)) return false;
        if (!catalog.value.get("/Type") || !catalog.value.get("/Type")->isName("/Catalog")) { error = "bad catalog"; return false; }
        if (catalog.value.get("/Names") || catalog.value.get("/Outlines") || catalog.value.get("/StructTreeRoot")
            || catalog.value.get("/AcroForm")) { error = "unsupported catalog entries"; return false; }
        const Value* pagesRef = catalog.value.get("/Pages");
        if (!pagesRef || pagesRef->kind != Value::Ref) { error = "no page tree"; return false; }
        const uint32_t pagesRoot = pagesRef->number;

        // The page tree, in order.
        std::vector<uint32_t> pageNumbers;
        std::unordered_set<uint32_t> visited;
        std::unordered_map<uint32_t, int> annotationUses;
        std::vector<uint32_t> stack{pagesRoot};
        Object rootNode;
        while (!stack.empty()) {
            const uint32_t number = stack.back();
            stack.pop_back();
            if (!visited.insert(number).second) { error = "page tree cycle"; return false; }
            Object node;
            if (!batch.Load(number, node, error)) return false;
            const Value* type = node.value.get("/Type");
            if (type && type->isName("/Pages")) {
                for (const auto& key : node.value.keys) {
                    if (key != "/Type" && key != "/Kids" && key != "/Count" && key != "/Parent") {
                        error = "unsupported page tree entry " + key;
                        return false;
                    }
                }
                const Value* kids = node.value.get("/Kids");
                if (!kids || kids->kind != Value::Array) { error = "bad page tree"; return false; }
                for (auto kid = kids->items.rbegin(); kid != kids->items.rend(); ++kid) {
                    if (kid->kind != Value::Ref) { error = "bad page tree kid"; return false; }
                    stack.push_back(kid->number);
                }
                if (number == pagesRoot) rootNode = std::move(node);
            } else if (type && type->isName("/Page")) {
                if (number == pagesRoot) { error = "bad page tree root"; return false; }
                pageNumbers.push_back(number);
                if (const Value* annotations = node.value.get("/Annots"); annotations && annotations->kind == Value::Array) {
                    for (const auto& item : annotations->items) if (item.kind == Value::Ref) annotationUses[item.number] += 1;
                }
            } else { error = "bad page tree node"; return false; }
        }
        if (pageNumbers.empty()) { error = "no pages"; return false; }
        const Value* count = rootNode.value.get("/Count");
        uint64_t declared = 0;
        if (!count || !ParseUnsigned(count->text, declared) || declared != pageNumbers.size()) {
            error = "page count mismatch";
            return false;
        }

        uint32_t destinationsObject = 0;
        Value destinations;
        if (const Value* dests = catalog.value.get("/Dests")) {
            if (dests->kind == Value::Ref) {
                destinationsObject = dests->number;
                Object object;
                if (!batch.Load(dests->number, object, error)) return false;
                destinations = std::move(object.value);
            } else destinations = *dests;
            if (destinations.kind != Value::Dict) { error = "bad destinations"; return false; }
        }

        // A batch that would take the part past its limit starts the next one.
        if (!parts_.back()->roots.empty() && parts_.back()->position + data.size() > partLimit) {
            CloseForNow(*parts_.back());
            if (!StartPart()) { error = "cannot create the PDF file"; return false; }
        }
        Part& part = *parts_.back();
        const uint32_t partIndex = static_cast<uint32_t>(parts_.size() - 1);

        // Annotations used once, by a page, as plain dictionaries go inside it.
        std::unordered_map<uint32_t, Value> inlineAnnotations;
        for (const auto& [number, uses] : annotationUses) {
            if (uses != 1) continue;
            Object annotation;
            if (!batch.Load(number, annotation, error)) return false;
            if (annotation.hasStream || annotation.value.kind != Value::Dict || annotation.value.get("/P")
                || annotation.value.get("/Popup") || annotation.value.get("/Parent")) continue;
            inlineAnnotations.emplace(number, std::move(annotation.value));
        }

        // New numbers.
        std::unordered_set<uint32_t> skipped{batch.root, pagesRoot};
        if (batch.info) skipped.insert(batch.info);
        if (destinationsObject) skipped.insert(destinationsObject);
        for (const auto& entry : inlineAnnotations) skipped.insert(entry.first);
        std::vector<uint32_t> map(batch.offsets.size(), 0);
        const size_t before = part.offsets.size();
        for (uint32_t number = 1; number < batch.offsets.size(); ++number) {
            if (batch.InUse(number) && !skipped.count(number)) map[number] = Allocate(part);
        }
        map[pagesRoot] = Allocate(part);
        if (part.offsets.size() + destinations.keys.size() + annotationUses.size() > kMaximumObjects) {
            part.offsets.resize(before);
            error = "too many objects for one PDF";
            return false;
        }
        for (auto& entry : inlineAnnotations) Retarget(part, entry.second, placeholders);

        std::unordered_set<uint32_t> pages(pageNumbers.begin(), pageNumbers.end());
        std::string text;
        for (uint32_t number = 1; number < batch.offsets.size(); ++number) {
            if (!map[number] || number == pagesRoot) continue;
            Object object;
            if (!batch.Load(number, object, error)) return false;
            text.clear();
            if (pages.count(number)) {
                // A page: its annotations inside it.
                Value& value = object.value;
                for (size_t i = 0; i < value.keys.size(); ++i) {
                    if (value.keys[i] != "/Annots" || value.items[i].kind != Value::Array) continue;
                    for (auto& item : value.items[i].items) {
                        if (item.kind != Value::Ref) continue;
                        auto found = inlineAnnotations.find(item.number);
                        if (found != inlineAnnotations.end()) item = found->second;
                    }
                }
            } else if (annotationUses.count(number)) Retarget(part, object.value, placeholders);
            Serialize(object.value, map, text);
            BeginObject(part, map[number]);
            Write(part, text);
            if (object.hasStream) {
                Write(part, "\nstream\n");
                Write(part, object.stream);
                Write(part, "\nendstream");
            }
            Write(part, "\nendobj\n");
        }

        Root root;
        root.number = map[pagesRoot];
        root.count = static_cast<uint32_t>(pageNumbers.size());
        for (const auto& kid : rootNode.value.get("/Kids")->items) root.kids.push_back(map[kid.number]);
        part.roots.push_back(std::move(root));

        for (size_t i = 0; i < destinations.keys.size(); ++i) {
            if (placeholders.count(DecodeName(destinations.keys[i]))) continue;
            text.clear();
            Serialize(destinations.items[i], map, text);
            const uint32_t number = Allocate(part);
            BeginObject(part, number);
            Write(part, text);
            Write(part, "\nendobj\n");
            const std::string line = destinations.keys[i] + " " + std::to_string(number) + " 0 R\n";
            std::fwrite(line.data(), 1, line.size(), part.dests);
            part.destinationCount += 1;
            definedIn_.emplace(destinations.keys[i], partIndex);
        }
        if (std::ferror(part.file) || std::ferror(part.dests)) { error = "could not write the PDF file"; return false; }
        part.pages += pageNumbers.size();
        pages_ += pageNumbers.size();
        pagesAdded = static_cast<uint32_t>(pageNumbers.size());
        return true;
    }

    // Writes each part's page tree, destinations, link actions, catalog and
    // cross-reference, and moves the parts into place. The title is UTF-8.
    // With more than one part, each file and title is `partPattern` (UTF-8)
    // with {name}, {part} and {count} filled in.
    bool Finish(const std::string& title, std::string partPattern, std::string& error) {
        if (parts_.empty() || !parts_.back()->file) { error = "no PDF file is open"; return false; }
        if (parts_.back()->roots.empty()) { error = "no pages"; return false; }
        namespace fs = std::filesystem;
        if (partPattern.find("{part}") == std::string::npos) partPattern = "{name} (part {part} of {count})";
        const size_t count = parts_.size();
        const fs::path target(target_);
        std::vector<std::string> names(count);
        std::vector<std::wstring> files(count);
        for (size_t k = 0; k < count; ++k) {
            names[k] = count == 1 ? target.filename().u8string()
                : FileName(Fill(partPattern, target.stem().u8string(), k + 1, count)) + target.extension().u8string();
            files[k] = (target.parent_path() / fs::u8path(names[k])).wstring();
        }
        for (size_t k = 0; k < count; ++k) {
            if (!FinishPart(k, count == 1 ? title : Fill(partPattern, title, k + 1, count), names, error)) { Abort(); return false; }
        }
        for (size_t k = 0; k < count; ++k) {
            std::error_code code;
            fs::rename(fs::path(parts_[k]->path), fs::path(files[k]), code);
            if (code) {
                for (size_t moved = 0; moved < k; ++moved) Remove(files[moved]);
                error = "could not move the PDF file into place";
                Abort();
                return false;
            }
            parts_[k]->path.clear();
        }
        parts_.clear();
        files_ = std::move(files);
        return true;
    }

    // Closes and deletes whatever was written.
    void Abort() {
        for (auto& part : parts_) {
            if (part->file) { std::fclose(part->file); part->file = nullptr; }
            if (part->dests) { std::fclose(part->dests); part->dests = nullptr; }
            if (!part->path.empty()) Remove(part->path);
            Remove(part->destsPath);
        }
        parts_.clear();
    }

private:
    static constexpr size_t kMaximumObjects = 8'388'607;
    static constexpr size_t kTreeKids = 32;
    struct Root { uint32_t number = 0; uint32_t count = 0; std::vector<uint32_t> kids; };
    struct Part {
        std::FILE* file = nullptr;
        std::FILE* dests = nullptr;   // "/name N 0 R" lines
        std::wstring path;
        std::wstring destsPath;
        uint64_t position = 0;
        std::vector<uint64_t> offsets{0};
        std::vector<Root> roots;
        uint64_t pages = 0;
        uint64_t destinationCount = 0;
        std::unordered_map<std::string, uint32_t> actions;  // destination name -> action object
    };

    std::wstring target_;
    std::vector<std::unique_ptr<Part>> parts_;
    std::unordered_map<std::string, uint32_t> definedIn_;  // destination name -> part
    std::vector<std::wstring> files_;
    uint64_t pages_ = 0;

    static std::FILE* Open(const std::wstring& path, const wchar_t* mode = L"w+b") {
#ifdef _WIN32
        std::FILE* file = nullptr;
        return _wfopen_s(&file, path.c_str(), mode) == 0 ? file : nullptr;
#else
        const std::wstring wide(mode);
        return std::fopen(std::string(path.begin(), path.end()).c_str(), std::string(wide.begin(), wide.end()).c_str());
#endif
    }
    static bool SeekEnd(std::FILE* file) {
#ifdef _WIN32
        return _fseeki64(file, 0, SEEK_END) == 0;
#else
        return fseeko(file, 0, SEEK_END) == 0;
#endif
    }
    static void Remove(const std::wstring& path) {
        if (path.empty()) return;
#ifdef _WIN32
        _wremove(path.c_str());
#else
        std::remove(std::string(path.begin(), path.end()).c_str());
#endif
    }

    bool StartPart() {
        auto part = std::make_unique<Part>();
        part->path = parts_.empty() ? target_ + L".partial"
                                    : target_ + L".part" + std::to_wstring(parts_.size() + 1) + L".partial";
        part->destsPath = part->path + L".dests";
        part->file = Open(part->path);
        part->dests = Open(part->destsPath);
        const bool opened = part->file && part->dests;
        parts_.push_back(std::move(part));
        if (!opened) return false;
        std::setvbuf(parts_.back()->file, nullptr, _IOFBF, 4 << 20);
        Write(*parts_.back(), "%PDF-1.7\n%\xE2\xE3\xCF\xD3\n");
        return true;
    }
    // A finished part's files close (and free their buffers) until Finish.
    static void CloseForNow(Part& part) {
        if (part.file) { std::fclose(part.file); part.file = nullptr; }
        if (part.dests) { std::fclose(part.dests); part.dests = nullptr; }
    }
    static uint32_t Allocate(Part& part) {
        part.offsets.push_back(0);
        return static_cast<uint32_t>(part.offsets.size() - 1);
    }
    static void Write(Part& part, std::string_view text) {
        if (text.empty()) return;
        std::fwrite(text.data(), 1, text.size(), part.file);
        part.position += text.size();
    }
    static void BeginObject(Part& part, uint32_t number) {
        part.offsets[number] = part.position;
        Write(part, std::to_string(number) + " 0 obj\n");
    }

    // A link to a placeholder (its target is in another batch) gets an
    // action object of the part, shared by every link to that name.
    static void Retarget(Part& part, Value& annotation, const std::unordered_set<std::string>& placeholders) {
        if (annotation.kind != Value::Dict) return;
        for (size_t i = 0; i < annotation.keys.size(); ++i) {
            if (annotation.keys[i] != "/Dest" || annotation.items[i].kind != Value::Name) continue;
            if (!placeholders.count(DecodeName(annotation.items[i].text))) continue;
            auto [found, added] = part.actions.try_emplace(annotation.items[i].text, 0);
            if (added) found->second = Allocate(part);
            annotation.keys[i] = "/A";
            annotation.items[i] = Value{};
            annotation.items[i].kind = Value::Keyword;
            annotation.items[i].text = std::to_string(found->second) + " 0 R";
        }
    }

    static std::string Fill(const std::string& pattern, const std::string& name, size_t part, size_t count) {
        std::string out;
        for (size_t i = 0; i < pattern.size();) {
            if (pattern.compare(i, 6, "{name}") == 0) { out += name; i += 6; }
            else if (pattern.compare(i, 6, "{part}") == 0) { out += std::to_string(part); i += 6; }
            else if (pattern.compare(i, 7, "{count}") == 0) { out += std::to_string(count); i += 7; }
            else out += pattern[i++];
        }
        return out;
    }
    static std::string FileName(std::string name) {
        name.erase(std::remove_if(name.begin(), name.end(), [](char c) {
            return static_cast<unsigned char>(c) < 32 || std::strchr("<>:\"/\\|?*", c) != nullptr; }), name.end());
        return name;
    }
    static std::string HexBytes(const std::string& bytes) {
        static const char digits[] = "0123456789ABCDEF";
        std::string out = "<";
        for (unsigned char c : bytes) { out.push_back(digits[c >> 4]); out.push_back(digits[c & 15]); }
        return out + ">";
    }

    bool FinishPart(size_t index, const std::string& title, const std::vector<std::string>& names, std::string& error) {
        Part& part = *parts_[index];
        if (!part.file) {
            part.file = Open(part.path, L"r+b");
            part.dests = Open(part.destsPath, L"r+b");
            if (!part.file || !part.dests || !SeekEnd(part.file)) { error = "could not reopen the PDF file"; return false; }
            std::setvbuf(part.file, nullptr, _IOFBF, 4 << 20);
        }
        // Batch roots under a tree of 32-kid nodes.
        struct Node { uint32_t number; uint64_t count; std::vector<uint32_t> kids; uint32_t parent = 0; };
        std::vector<std::vector<Node>> levels(1);
        for (auto& root : part.roots) levels[0].push_back(Node{root.number, root.count, std::move(root.kids)});
        while (levels.back().size() > 1) {
            std::vector<Node> upper;
            auto& lower = levels.back();
            for (size_t i = 0; i < lower.size(); i += kTreeKids) {
                Node node{Allocate(part), 0, {}};
                for (size_t j = i; j < lower.size() && j < i + kTreeKids; ++j) {
                    lower[j].parent = node.number;
                    node.kids.push_back(lower[j].number);
                    node.count += lower[j].count;
                }
                upper.push_back(std::move(node));
            }
            levels.push_back(std::move(upper));
        }
        for (const auto& level : levels) {
            for (const auto& node : level) {
                std::string text = "<</Type /Pages\n/Count " + std::to_string(node.count) + "\n/Kids [";
                for (size_t i = 0; i < node.kids.size(); ++i) {
                    if (i) text += ' ';
                    text += std::to_string(node.kids[i]) + " 0 R";
                }
                text += "]";
                if (node.parent) text += "\n/Parent " + std::to_string(node.parent) + " 0 R";
                text += ">>\nendobj\n";
                BeginObject(part, node.number);
                Write(part, text);
            }
        }
        const uint32_t pagesRoot = levels.back()[0].number;

        // Links that left their batch: within this part, or to the part
        // that has the target.
        for (const auto& [name, number] : part.actions) {
            BeginObject(part, number);
            const auto found = definedIn_.find(name);
            if (found != definedIn_.end() && found->second != index) {
                const std::string& file = names[found->second];
                Write(part, "<</S /GoToR\n/F <</Type /Filespec\n/F " + HexBytes(file) + "\n/UF " + Utf16Hex(file)
                    + ">>\n/D " + name + "\n/NewWindow false>>\nendobj\n");
            } else Write(part, "<</S /GoTo\n/D " + name + ">>\nendobj\n");
        }

        uint32_t destinations = 0;
        if (part.destinationCount) {
            destinations = Allocate(part);
            BeginObject(part, destinations);
            Write(part, "<<\n");
            std::fflush(part.dests);
            std::rewind(part.dests);
            std::vector<char> buffer(1 << 20);
            for (size_t read; (read = std::fread(buffer.data(), 1, buffer.size(), part.dests)) > 0;) {
                Write(part, std::string_view(buffer.data(), read));
            }
            Write(part, ">>\nendobj\n");
        }
        const uint32_t info = Allocate(part);
        BeginObject(part, info);
        Write(part, "<</Producer (Markdown Vision)\n/Title " + Utf16Hex(title) + ">>\nendobj\n");
        const uint32_t catalog = Allocate(part);
        BeginObject(part, catalog);
        std::string text = "<</Type /Catalog\n/Pages " + std::to_string(pagesRoot) + " 0 R";
        if (destinations) text += "\n/Dests " + std::to_string(destinations) + " 0 R";
        text += "\n/ViewerPreferences <</Type /ViewerPreferences\n/DisplayDocTitle true>>>>\nendobj\n";
        Write(part, text);
        if (part.offsets.size() >= kMaximumObjects) { error = "too many objects for one PDF"; return false; }

        const std::string tail = "/Root " + std::to_string(catalog) + " 0 R\n/Info " + std::to_string(info) + " 0 R";
        if (!forceCrossReferenceStream && part.position < 9'000'000'000ull) {
            const uint64_t at = part.position;
            const size_t size = part.offsets.size();
            Write(part, "xref\n0 " + std::to_string(size) + "\n0000000000 65535 f\r\n");
            char entry[32];
            for (size_t i = 1; i < size; ++i) {
                std::snprintf(entry, sizeof(entry), "%010llu 00000 n\r\n", static_cast<unsigned long long>(part.offsets[i]));
                Write(part, std::string_view(entry, 20));
            }
            Write(part, "trailer\n<</Size " + std::to_string(size) + "\n" + tail + ">>\nstartxref\n" + std::to_string(at) + "\n%%EOF\n");
        } else {
            const uint32_t number = Allocate(part);
            const size_t size = part.offsets.size();
            BeginObject(part, number);
            const uint64_t at = part.offsets[number];
            Write(part, "<</Type /XRef\n/Size " + std::to_string(size) + "\n/W [1 5 2]\n" + tail
                + "\n/Length " + std::to_string(static_cast<uint64_t>(size) * 8) + ">>\nstream\n");
            std::string chunk;
            chunk.reserve(1 << 16);
            for (size_t i = 0; i < size; ++i) {
                const uint64_t offset = part.offsets[i];
                if (i == 0) chunk.append("\x00\x00\x00\x00\x00\x00\xFF\xFF", 8);
                else {
                    chunk.push_back('\x01');
                    for (int shift = 32; shift >= 0; shift -= 8) chunk.push_back(static_cast<char>((offset >> shift) & 0xFF));
                    chunk.append("\x00\x00", 2);
                }
                if (chunk.size() >= (1 << 16) - 8) { Write(part, chunk); chunk.clear(); }
            }
            Write(part, chunk);
            Write(part, "\nendstream\nendobj\nstartxref\n" + std::to_string(at) + "\n%%EOF\n");
        }
        const bool failed = std::ferror(part.file) != 0;
        const bool closed = std::fclose(part.file) == 0;
        part.file = nullptr;
        std::fclose(part.dests);
        part.dests = nullptr;
        Remove(part.destsPath);
        part.offsets = {};
        if (failed || !closed) { error = "could not write the PDF file"; return false; }
        return true;
    }

    static void Serialize(const Value& value, const std::vector<uint32_t>& map, std::string& out) {
        switch (value.kind) {
        case Value::Null: out += "null"; break;
        case Value::Ref:
            if (value.number < map.size() && map[value.number]) out += std::to_string(map[value.number]) + " 0 R";
            else out += "null";
            break;
        case Value::Array:
            out += '[';
            for (size_t i = 0; i < value.items.size(); ++i) {
                if (i) out += ' ';
                Serialize(value.items[i], map, out);
            }
            out += ']';
            break;
        case Value::Dict:
            out += "<<";
            for (size_t i = 0; i < value.keys.size(); ++i) {
                if (i) out += '\n';
                out += value.keys[i];
                out += ' ';
                Serialize(value.items[i], map, out);
            }
            out += ">>";
            break;
        default: out += value.text; break;
        }
    }

    static std::string Utf16Hex(const std::string& text) {
        static const char digits[] = "0123456789ABCDEF";
        std::string out = "<FEFF";
        auto unit = [&](uint32_t code) {
            for (int shift = 12; shift >= 0; shift -= 4) out.push_back(digits[(code >> shift) & 0xF]);
        };
        for (size_t i = 0; i < text.size();) {
            const unsigned char c = static_cast<unsigned char>(text[i]);
            uint32_t code = 0xFFFD;
            size_t length = 1;
            if (c < 0x80) code = c;
            else if ((c >> 5) == 6 && i + 1 < text.size()) { code = ((c & 0x1F) << 6) | (text[i + 1] & 0x3F); length = 2; }
            else if ((c >> 4) == 14 && i + 2 < text.size()) {
                code = ((c & 0x0F) << 12) | ((text[i + 1] & 0x3F) << 6) | (text[i + 2] & 0x3F);
                length = 3;
            } else if ((c >> 3) == 30 && i + 3 < text.size()) {
                code = ((c & 0x07) << 18) | ((text[i + 1] & 0x3F) << 12) | ((text[i + 2] & 0x3F) << 6) | (text[i + 3] & 0x3F);
                length = 4;
            }
            i += length;
            if (code >= 0x10000) {
                code -= 0x10000;
                unit(0xD800 + (code >> 10));
                unit(0xDC00 + (code & 0x3FF));
            } else unit(code);
        }
        return out + ">";
    }
};

}  // namespace pdfjoin
