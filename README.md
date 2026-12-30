# Markdown Vision

Markdown Vision is a high performance Markdown reader and editor for Windows, Linux, and macOS. Starting with a simple reading view, Markdown can then be edited in Visual, Split, and Markdown views. It supports GitHub Flavored Markdown, including tables, task lists, strikethrough, and automatic links, plus GitHub alert blocks, images, links, search, customizable fonts, and syntax highlighting for many programming languages and data formats.

## Download for Windows

**Current Windows version: v3.1.2**

**[Windows installer — Intel/AMD x64 (.exe)](https://github.com/wmarklloyd/Markdown-Vision/releases/download/v3.1.2/Markdown-Vision-Native-Setup-3.1.2-Intel-AMD-x64.exe)** · **[Windows installer — ARM64 (.exe)](https://github.com/wmarklloyd/Markdown-Vision/releases/download/v3.1.2/Markdown-Vision-Native-Setup-3.1.2-Windows-ARM64.exe)**

Portable ZIPs: [Windows x64](https://github.com/wmarklloyd/Markdown-Vision/releases/download/v3.1.2/MarkdownVision-Native-Editor-3.1.2-win-x64.zip) · [Windows ARM64](https://github.com/wmarklloyd/Markdown-Vision/releases/download/v3.1.2/MarkdownVision-Native-Editor-3.1.2-win-arm64.zip)

## Linux downloads (v3.1.2)

Choose the DEB or RPM for a package-manager install, or use an AppImage built and checked on Ubuntu or Fedora 44. AppImages are available for x86_64 and ARM64.

- Debian/Ubuntu/Mint x86_64: [DEB package](https://github.com/wmarklloyd/Markdown-Vision/releases/download/v3.1.2/Markdown-Vision-3.1.2-ubuntu-x86_64.deb) · [AppImage](https://github.com/wmarklloyd/Markdown-Vision/releases/download/v3.1.2/Markdown-Vision-3.1.2-ubuntu-x86_64.AppImage)
- Debian/Ubuntu ARM64: [DEB package](https://github.com/wmarklloyd/Markdown-Vision/releases/download/v3.1.2/Markdown-Vision-3.1.2-ubuntu-aarch64.deb) · [AppImage](https://github.com/wmarklloyd/Markdown-Vision/releases/download/v3.1.2/Markdown-Vision-3.1.2-ubuntu-aarch64.AppImage)
- Fedora x86_64: [RPM package](https://github.com/wmarklloyd/Markdown-Vision/releases/download/v3.1.2/Markdown-Vision-3.1.2-fedora-x86_64.rpm) · [AppImage](https://github.com/wmarklloyd/Markdown-Vision/releases/download/v3.1.2/Markdown-Vision-3.1.2-fedora-x86_64.AppImage)
- Fedora ARM64: [RPM package](https://github.com/wmarklloyd/Markdown-Vision/releases/download/v3.1.2/Markdown-Vision-3.1.2-fedora-aarch64.rpm) · [AppImage](https://github.com/wmarklloyd/Markdown-Vision/releases/download/v3.1.2/Markdown-Vision-3.1.2-fedora-aarch64.AppImage)
- Arch Linux x86_64 (Intel and AMD): [pacman package](https://github.com/wmarklloyd/Markdown-Vision/releases/download/v3.1.2/Markdown-Vision-3.1.2-arch-x86_64.pkg.tar.zst)

The DEB packages are for Debian, Ubuntu and Linux Mint. They have been tested on Ubuntu 24.04, Debian 12 and 13, Linux Mint 21.3 and 22.3, and LMDE 6 and 7; Linux Mint and LMDE are for Intel and AMD only. The v3.1.2 ARM64 DEB needs Debian 13 or newer on Debian. The AppImages in these two rows have been checked on Ubuntu only, so on Debian and Mint use the DEB.

The links download the packages directly from the GitHub release. Choose a package that matches your processor architecture. To install the x86_64 DEB, run `sudo apt install ./Markdown-Vision-3.1.2-ubuntu-x86_64.deb`. To install the Arch package, run `sudo pacman -U Markdown-Vision-3.1.2-arch-x86_64.pkg.tar.zst`. Fedora systems may need FUSE 2 support for AppImages: `sudo dnf install fuse fuse-libs`.

## macOS download (v3.1.2)

Download the universal macOS disk image. This build is unsigned, so macOS may ask you to approve opening it in Privacy & Security settings:

- [macOS universal DMG](https://github.com/wmarklloyd/Markdown-Vision/releases/download/v3.1.2/Markdown-Vision-3.1.2-macos-universal.dmg)

SHA-256 checksums for the v3.1.2 release packages: [SHA256SUMS-3.1.2.txt](https://github.com/wmarklloyd/Markdown-Vision/releases/download/v3.1.2/SHA256SUMS-3.1.2.txt).

## Reading and editing

### Reading mode

![Markdown Vision in Reading mode with Arboryx and automatic text size and page width settings](docs/markdown-vision-reading.png)

### Editing mode

![Markdown Vision in Split editing mode, with Markdown source on the left and formatted text on the right](docs/markdown-vision-editing.png)

Run setup to install `Markdown-Vision.exe`, add Markdown file associations, and register the Explorer Preview Pane handler. The standalone ZIP build contains a single `Markdown-Vision.exe`; extract it and run it directly. When no adjacent `web` folder is present, the app prepares its embedded web assets in your local app data folder. You can pass a Markdown file path as a command-line argument.

Both editions require the Microsoft Edge WebView2 Runtime.

## Build from source

```powershell
.\native-cpp\build.bat
.\native-cpp\build-installer.bat
```

The ZIP and setup executable are written to `dist\`.

See [the project description](docs/project/PROJECT_DESCRIPTION.md) for architecture and verification status, [the editor implementation plan](docs/project/MARKDOWN_EDITOR_PLAN.md), and [the native build notes](native-cpp/README.md) for prerequisites.

## Markdown renderer test document

[Markdown-total-torture-test.md](tests/fixtures/Markdown-total-torture-test.md) exercises the renderer with a broad range of Markdown syntax and embedded content.

To try JSON editing, open the test document in Markdown Vision, enter Visual mode, and click inside the **Complex JSON structure** code block. Use **Format JSON** to reindent the block or make a syntax error to try **Go to JSON issue**.
