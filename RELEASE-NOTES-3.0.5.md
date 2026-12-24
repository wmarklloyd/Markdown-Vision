# Markdown Vision 3.0.5

This release repairs two bugs in versions 3.0.0 to 3.0.4 that could replace text when you typed after Undo. The first can happen in a document of any size, so please update.

## Text-loss bugs repaired

- **Undo in Visual view:** after Undo at the end of a sentence, the full stop could be left selected, and the next letter you typed replaced it.
- **Undo in a long document:** a letter typed immediately after Ctrl+Z (Command+Z on a Mac), while Undo was moving to a distant part of the document, could replace a large part of the text.

If you used Undo in one of these versions, check the document for missing punctuation or text.

## Also improved

- An edit is now stored only in the part of the document it was made in.
- What you type while Undo or Redo is working is kept and goes in when it finishes. Saving, printing and closing wait for it.

## Known issue

- After Ctrl+A, shortening the selection with Shift and an arrow key can still stop the app for several seconds in a file with many lines. In a long document, typing after that replaces only the part that is loaded. Ctrl+Z restores the text.
