# JSON editing in Visual mode

## Scope

Provide JSON assistance for fenced Markdown code blocks whose first info-string token is `json` (case insensitive). Keep the existing code editor available for all other fences. The contents remain ordinary Markdown source; saving, copying, printing, switching views, and undo must preserve the fence and its contents.

## Interaction

- Show JSON status below the Visual pane when a JSON block is selected. Check the first syntax error after a short pause and show its line and column relative to the code block. Announce changes through an accessible status region.
- Use **Go to JSON issue** to move to the reported location. Press Alt+Enter (Option+Enter on macOS) inside the code block to reach the JSON controls. Checking syntax leaves the caret and scroll position alone.
- Offer an explicit Format action only for valid JSON. Preserve indentation style and line endings where possible, and make formatting one undoable operation. Never format automatically or discard duplicate keys; ordinary parse-and-stringify loses duplicate properties and may change large numbers.
- Retain text on invalid input and on switching between Visual, Split, and Markdown modes. Do not treat validation errors as a reason to block saving.
- Keep controls usable at narrow widths and in light and dark themes. Provide translations for labels, errors, status messages, and accessible names.

## Validation

The bundled parser checks strict JSON offline and reports the position of the first syntax error or duplicate key. Duplicate keys produce a warning. Formatting changes whitespace between tokens, preserving values including scalar roots, escaped Unicode, and the original spelling of numbers. Comments and trailing commas are syntax errors.

Schema validation is a separate feature: allow explicit local schema selection or a configured mapping, rather than inserting `$schema` into the document or fetching remote resources without the user's request. Show schema failures separately from syntax errors. Completion and schema-aware descriptions can follow after the source mapping and validation are reliable.

## Integration and verification

The editor uses the existing code block source mapping and undo history. The JSON controls sit outside the editable content so validation can update without changing the document or its undo snapshots. Live checking is limited to 512,000 UTF-16 code units per block. Format also limits indentation depth to 128 and output length to 512,000 code units. Larger blocks remain editable.

Verify valid and invalid JSON, nested objects, arrays, scalar roots, duplicate keys, large numbers, Unicode and escapes, long lines, empty blocks, malformed and unclosed fences, undo/redo, copy, save/reopen, mode switching, keyboard navigation, accessibility, and large files on Windows, Linux, and macOS. Test format and validation independently; verify neither alters source unexpectedly.

## References

- [Visual Studio Code: Editing JSON](https://code.visualstudio.com/docs/languages/json) describes syntax and schema validation, completions, and schema mappings.
- [Visual Studio Code: Custom editor API](https://code.visualstudio.com/api/extension-guides/custom-editors) discusses preserving formatting, handling invalid intermediate states, and synchronizing source with an editor.
