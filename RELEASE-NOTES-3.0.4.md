# Markdown Vision 3.0.4

This release repairs bugs in versions 3.0.0 to 3.0.3 that could replace, lose or duplicate text while you edited a long document. They mainly affect documents longer than about 260,000 characters. If you edit long documents, please update.

## Text-loss bugs repaired

- **Find:** in Markdown and split view, text typed in the search box could go into the document. Changing or closing Find while it was moving to a distant match could overwrite text.
- **Select All:** clicking or pressing Escape after Ctrl+A and then typing could replace a large part of the document.
- **Select All in Visual view:** with a code block in view, typing, deleting or pasting did nothing, and a second copy of the section shown could be added later.
- **Split view:** typing after scrolling the Markdown side could overwrite text elsewhere (3.0.3 only).
- **Fast typing after Ctrl+A:** letters could be lost or come out in the wrong order.
- **Line endings:** after pasting over everything in a file with Windows line endings, saving could double the line endings.

If you edited a long document in one of these versions, check it for missing, repeated or stray text.

## Also improved

- The Markdown editor's scrollbar now covers the whole document, and Ctrl+Home and Ctrl+End (Command+Up and Command+Down on a Mac) go to its ends.
- Selecting everything in a file with many lines no longer stops the app for several seconds.
- The Arboryx and Arboryx Mono fonts are updated to version 3.101.

## Known issue

- After Ctrl+A, shortening the selection with Shift and an arrow key can still stop the app for several seconds in a file with many lines. In a long document, typing after that replaces only the part that is loaded. Ctrl+Z restores the text.
