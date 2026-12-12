# GFM compatibility checks

The shared Markdown parser is used for normal and large documents. Its GFM checks cover tables, task lists, strikethrough, automatic links, and filtered raw HTML. The reader adds presentation and accessibility markup, and sanitizes raw HTML before displaying it. Trusted YouTube embeds and GitHub's five alert block types are additional supported features. The alert toolbar command converts selected text into an alert, or starts an empty alert in an empty document.

Run the focused checks with `node tools/test-gfm-rendering.cjs`. The renderer UI harness also exercises editing a selection of GFM documents and preserving their source.

For the complete published example set, download [`test/spec.txt` at the pinned cmark-gfm revision](https://github.com/github/cmark-gfm/blob/7fe8904ee31fa24b772ae565c4908b1394850de6/test/spec.txt) and run `node tools/audit-gfm-spec.cjs path/to/spec.txt`. The checked specification is version 0.29, dated 2019-04-06, and is licensed [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). Its SHA-256 is `7d8e5814befec287ac116786d81ff14e0adc9b13295b4494649e995408fd871c`. The GFM compatibility workflow downloads and checks this same file.

The audit compares parser output with all 672 examples. It normalizes equivalent HTML presentation details and applies GFM's HTML tag filtering to expected output, including CommonMark examples that are listed without the filtering extension. It does not replace tests of the app's sanitizer, editing behavior, or native hosts. GitHub also provides website-specific features outside the published GFM specification.
