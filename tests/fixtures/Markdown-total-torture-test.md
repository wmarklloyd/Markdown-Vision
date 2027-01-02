# Total Markdown Torture Test

This combined test is organized by Markdown feature and editing behavior. The final section ends with an intentionally unclosed code fence, so it must remain last.

## Contents

- [Block structure and nesting](#block-structure-and-nesting)
  - [Headings and block boundaries](#headings-and-block-boundaries)
  - [Lists, interruption, and indentation](#lists-interruption-and-indentation)
  - [Quotations and headings](#quotations-and-headings)
- [Inline syntax, links, and Unicode](#inline-syntax-links-and-unicode)
  - [Emphasis and punctuation](#emphasis-and-punctuation)
  - [Reference links and autolinks](#reference-links)
  - [Escapes, code spans, and entities](#inline-code-and-entities)
  - [Unicode and direction](#unicode-and-direction)
- [Tables and cell editing](#tables-and-cell-editing)
  - [Alignment and basic structure](#alignment-and-basic-structure)
  - [Empty and irregular rows](#empty-and-irregular-rows)
  - [Inline formatting and escaped pipes](#inline-formatting-and-escaped-pipes)
  - [Visual formatting in table cells](#visual-formatting-in-table-cells)
  - [Tables in containers](#block-boundaries-and-containers)
  - [Editing round trips and print pagination](#search-and-editing-round-trips)
- [HTML, footnotes, tasks, and code](#html-footnotes-tasks-and-code)
  - [Disclosure sections and raw HTML](#disclosure-sections)
  - [Footnotes and reference reuse](#footnotes-and-reference-reuse)
  - [Labeled code language examples](#labeled-code-language-examples)
  - [Unlabeled code language examples](#unlabeled-code-language-examples)
  - [Fenced code](#fenced-code)
  - [GitHub alerts and editing checks](#github-alerts-and-editing-checks)
  - [Exact fenced-code editing](#exact-fenced-code-editing)
- [Reader and editor behavior](#search-and-editing-round-trips)
  - [Search, editing, undo, and print](#search-and-editing-round-trips)
  - [Video and local media links](#video-and-local-media-links)
  - [Remembered file dialog location](#remembered-file-dialog-location)
  - [Toolbar layout in edit mode](#toolbar-layout-in-edit-mode)

<!-- Source: torture-source/markdown-table-torture-test.md -->

## Tables and cell editing

### Markdown Table Torture Test

Use this document to exercise reading, Visual editing, Split view, search, and printing. Expected results appear next to each case. The Markdown syntax cases follow the [GitHub Flavored Markdown table specification](https://github.github.com/gfm/#tables-extension-).

#### Alignment and basic structure

The first column uses the default alignment, followed by left, center, and right. The numbers should align with their headers.

| Default | Left | Center | Right |
| --- | :--- | :---: | ---: |
| North | Apple | Medium | 1 |
| South | Banana | Small | 22 |
| West | Citrus | Large | 333 |

The next table omits outer pipes and uses uneven whitespace.

Name|Amount|Status
:---|---:|:---:
 Pencil  |  4|Ready
Paper|125   | Pending

The next table has a header and no body.

| Header only | Other header |
| --- | --- |

The next table has one column.

| Single column |
| --- |
| First row |
| Second row |

#### Empty and irregular rows

There are four columns throughout. The short row has empty trailing cells. The extra field in the long row is ignored in the rendered table but must remain in the Markdown source.

| First | Second | Third | Fourth |
| --- | --- | --- | --- |
| All | four | cells | present |
| Short |
| first | | third | |
| Extra | cells | are | ignored | KEEP THIS EXTRA FIELD |
| | | | |

#### Inline formatting and escaped pipes

Each row has two cells. All visible vertical bars in the second column belong to its content.

| Case | Content |
| --- | --- |
| Plain | alpha \| beta |
| Bold | **bold \| bar** and normal text |
| Italic | *italic \| bar* |
| Code | `left \| right` |
| Code with backticks | ``value `inner` \| end`` |
| Link | [A linked label](https://example.com/path_(table)) |
| Reference | [Reference label][table-reference] |
| Escapes | backslash \\ and literal \*asterisks\* |
| Entity | &copy; &amp; &#x1F680; |
| Nested | **bold and *italic*** plus ~~strike~~ |

[table-reference]: https://example.com/table-reference "Reference title"

#### Visual formatting in table cells

In Visual mode, select the formatted text in each cell and confirm the matching toolbar control is active. Toggle it off and back on. Switch to Markdown and back, then edit one character inside the formatted text. Check that the format returns, each pipe stays in its cell, and neighboring cells are unchanged. Undo and redo the edit.

| Format | Cell text |
| --- | --- |
| Strikethrough | ~~removed words~~ |
| Highlight | <mark>marked text</mark> |
| Underline | <ins>underlined text</ins> |
| Subscript | H<sub>2</sub>O |
| Superscript | x<sup>2</sup> |
| Inline code with a pipe | `left \| right` |
| Inline code with one literal backslash before a pipe | ``left \\| right`` |
| Inline code with two literal backslashes before a pipe | `left \\\| right` |

#### Line breaks within cells

Each cell below is a single Markdown table cell. The HTML break tags create visible lines inside it. In Visual editing, edit a word in the middle line, apply the change, then undo and redo. Confirm the other lines and cells remain intact.

| Item | Notes |
| --- | --- |
| Three lines | First line<br>Middle line has a target word<br>Last line |
| Mixed breaks | Upper<br />Center<br>Lower |
| Literal tag | `<br>` is code<br>Actual second line |
| Empty line | First<br><br>Third |

#### Unicode and layout

Make the Visual pane narrow in Split view. Long text should stay inside the table, and the surrounding document should remain readable. Check the same rows in print preview.

| Category | Sample |
| --- | --- |
| Long word | thisisaverylongunbrokentexttokendesignedtorequirewrappingwhenviewedinasmallwindowwithoutforcingthewholepagetoscroll |
| Long code | `01234567890123456789012345678901234567890123456789012345678901234567890123456789` |
| Mixed scripts | café · café · العربية · עברית · 中文 · 日本語 · 👩‍💻 |
| Numbers | −1,234.56 · 0.000001 · 12345678901234567890 |

This wider table has twelve columns. Check that no data disappears in Reader, Visual, Split, or print.

| C01 | C02 | C03 | C04 | C05 | C06 | C07 | C08 | C09 | C10 | C11 | C12 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| A01 | A02 | A03 | A04 | A05 | A06 | A07 | A08 | A09 | A10 | A11 | A12 |
| B01 | B02 | B03 | B04 | B05 | B06 | B07 | B08 | B09 | B10 | B11 | B12 |
| C01 | C02 | C03 | C04 | C05 | C06 | C07 | C08 | C09 | C10 | C11 | C12 |

#### Block boundaries and containers

The following table ends before the blockquote.

| Key | Value |
| --- | --- |
| End | Here |
> This quote sits outside the table.

> A table inside a blockquote:
>
> | Quoted key | Quoted value |
> | --- | --- |
> | north | south |
> | east | west |

- A list item containing a table:

  | Nested item | Quantity |
  | --- | ---: |
  | Screws | 4 |
  | Nuts | 8 |

- A second list item.

The following three lines have mismatched header and divider cell counts and should remain paragraph text.

| Invalid one | Invalid two | Invalid three |
| --- | --- |
| This | is | plain text |

The next code block contains table syntax as literal code.

```markdown
| Not | a table |
| --- | --- |
| Still | code |
```

#### Search and editing round trips

Search for **tabletarget**. It appears in the header, in two regular cells, across a formatted boundary, in a code span, and in a link destination. Step through the matches in Split view and check the source and Visual highlighting.

| tabletarget header | Search content |
| --- | --- |
| First | tabletarget |
| Second | TABLETARGET |
| Third | table**target** |
| Fourth | `tabletarget` |
| Fifth | [external link](https://example.com/tabletarget) |

For the following table, edit **one word** in the middle cell in Visual, then apply. The surrounding text, the unedited cells, the divider alignment, and the source outside the table should remain intact. Undo and redo the change. Then add and remove a row or column and inspect the result in Markdown.

Before-table sentinel.

| Person | Description | Score |
| :--- | :--- | ---: |
| Ada | Before middleword after | 17 |
| Ben | Keep **bold** and `code` intact | 23 |
| Cy | Keep a \| pipe intact | 31 |

After-table sentinel.

#### Print pagination

Print or use print preview with enough scaling to span pages if needed. Rows should remain legible, long content should not overlap adjacent cells, and the header should repeat when a table continues onto another page.

| Row | Description |
| ---: | --- |
| 01 | A long record with enough text to make pagination and wrapping observable in a narrow print layout. |
| 02 | A long record with enough text to make pagination and wrapping observable in a narrow print layout. |
| 03 | A long record with enough text to make pagination and wrapping observable in a narrow print layout. |
| 04 | A long record with enough text to make pagination and wrapping observable in a narrow print layout. |
| 05 | A long record with enough text to make pagination and wrapping observable in a narrow print layout. |
| 06 | A long record with enough text to make pagination and wrapping observable in a narrow print layout. |
| 07 | A long record with enough text to make pagination and wrapping observable in a narrow print layout. |
| 08 | A long record with enough text to make pagination and wrapping observable in a narrow print layout. |
| 09 | A long record with enough text to make pagination and wrapping observable in a narrow print layout. |
| 10 | A long record with enough text to make pagination and wrapping observable in a narrow print layout. |
| 11 | A long record with enough text to make pagination and wrapping observable in a narrow print layout. |
| 12 | A long record with enough text to make pagination and wrapping observable in a narrow print layout. |
| 13 | A long record with enough text to make pagination and wrapping observable in a narrow print layout. |
| 14 | A long record with enough text to make pagination and wrapping observable in a narrow print layout. |
| 15 | A long record with enough text to make pagination and wrapping observable in a narrow print layout. |
| 16 | A long record with enough text to make pagination and wrapping observable in a narrow print layout. |
| 17 | A long record with enough text to make pagination and wrapping observable in a narrow print layout. |
| 18 | A long record with enough text to make pagination and wrapping observable in a narrow print layout. |
| 19 | A long record with enough text to make pagination and wrapping observable in a narrow print layout. |
| 20 | A long record with enough text to make pagination and wrapping observable in a narrow print layout. |
| 21 | A long record with enough text to make pagination and wrapping observable in a narrow print layout. |
| 22 | A long record with enough text to make pagination and wrapping observable in a narrow print layout. |
| 23 | A long record with enough text to make pagination and wrapping observable in a narrow print layout. |
| 24 | A long record with enough text to make pagination and wrapping observable in a narrow print layout. |

<!-- Source: torture-source/markdown-torture-3-structure.md -->

## Block structure and nesting

### Torture Test 3: Containers and Block Boundaries

This document stresses block nesting, interruption, indentation, and source-preserving edits. Edit the marked sentences and check that the surrounding markers remain unchanged.

#### Nested lists and paragraphs

- Parent item for the container survey.

  This second paragraph belongs to the parent item.

  > Quoted sentence inside the parent item.
  > Continuation of the quoted sentence.
  >
  > Another paragraph in the nested quote.

  1. First ordered child.
  2. Second ordered child.

- A second parent item.

3. Ordered list starts at three.
4. Another numbered item.

#### Tasks and lazy continuation

- [x] Parent task for inspection
  - [ ] First nested task
  - [x] Second nested task
- [ ] Final top-level task

*   This list item has a hanging indent.
    This continuation keeps its four spaces.
    A third line continues the same paragraph.
*   Another hanging list item.

*   This item uses a lazy continuation.
Its next source line has no indentation.

#### Quotations and headings

> The outer quotation has plain text.
>
> > A nested quotation with its own paragraph.
>
> Back in the outer quotation.

Setext heading with **emphasis**
--------------------------------

The following line is a horizontal rule, not a heading underline.

---

#### Code and indentation

    First indented code line.
    Second indented code line.

~~~text
The next shorter marker is code.
~~
~~~

The paragraph after the code block remains outside it.

<!-- Source: torture-source/markdown-torture-4-inline.md -->

## Inline syntax, links, and Unicode

### Torture Test 4: Inline Syntax, References, and Unicode

This document concentrates on inline delimiters, links, source-only reference targets, and Unicode. Edit the visible words without changing destinations or hidden definitions.

#### Emphasis and punctuation

Plain before **bold text**, *italic text*, and ***nested emphasis*** after.

An underscore inside `sample_rate_hz` is literal. Escaped \*asterisks\* remain literal. The word pre**center**post has a styled middle.

The phrase *flows across
two source lines* while this line ends with a hard break.  
The next rendered line starts here.

#### Reference links

[Editable reference label][shared key] and [another reference label][SHARED KEY] have the same destination. An [unknown reference][missing key] remains literal.

[shared key]: <https://example.invalid/a%20path> "A destination title"

An inline [external link](https://example.invalid/path_(part) "Title with spaces") and an <https://example.invalid/auto> autolink share this paragraph.

#### Inline code and entities

Short `code text`, a longer delimiter ``a ` tick``, and literal `&lt;` should remain code. Text entities include &amp;, &lt;, &#65;, and &#x1F680;.

#### Unicode and direction

Precomposed café and decomposed café should not silently become the same bytes. العربية and עברית share a paragraph with English. Emoji include 👩‍💻 and 🇺🇸.

Repeated word: lantern. Later in this same paragraph: lantern. Another paragraph repeats lantern below.

The final lantern is here.

<!-- Source: torture-source/markdown-torture-5-tables.md -->

### Torture Test 5: Tables and Cell Boundaries

This document stresses table recognition and cell editing. Edit existing plain cells, formatted cells, line breaks, escaped pipes, and Unicode while checking that neighboring cells and alignment stay intact.

#### Alignment, uneven rows, and escapes

| Left | Center | Right |
| :--- | :----: | ----: |
| alpha | beta | 123 |
| short only |
| extra | fields | stay | hidden extra source |
| escaped \| pipe | first<br>second | **bold** and *italic* |
| backslash \\ value | café | 😀 |
| entity &amp; word | &#x1F680; | &copy; notice |

#### Empty and single-column tables

| One column |
| :---: |
| first entry |
| |
| last entry |

| A | B | C |
| - | :-: | -: |
| | middle | |

#### Inline content within cells

| Name | Content |
| --- | --- |
| link | [Visible table label](https://example.invalid/table) |
| reference | [Table reference][table-key] |
| code | `pipe\|inside` |
| multiline | first line<br>second line<br>third line |
| long | averylongunbrokenvalue0123456789012345678901234567890123456789 |

[table-key]: https://example.invalid/target "Table link"

#### Non-table lookalikes

| One | Two | Three |
| --- | --- |

An escaped \| pipe in ordinary text should not create a table.

    | Not | a | table |
    | --- | --- | --- |

## Additional Markdown Specification Cases

These cases complement the original files. They use the [CommonMark specification](https://spec.commonmark.org/0.31.2/), the [GitHub Flavored Markdown specification](https://github.github.com/gfm/), and the [markdown-it footnote documentation](https://github.com/markdown-it/markdown-it-footnote) as references. Extensions and sanitization behavior can differ between renderers; examples marked as comparisons are not a claim of full GFM compatibility.

### Headings and block boundaries

The following are a level-three heading and a paragraph beginning with a literal hash, respectively:

### Heading with optional closing marks ###

#Not a heading because there is no space.

The next paragraph is followed by a thematic break. It must not become a Setext heading.

* * *

The next two lines are a level-two Setext heading:

Setext boundary sample
---

Paragraph before a quote.
> A block quote can interrupt a paragraph.
> Its second line remains in the quote.

### Lists, interruption, and indentation

This paragraph is followed by a line beginning with 2; under CommonMark it does not start an ordered list here.
2. A numbered line that follows a paragraph without a blank line.

1. This ordered list starts at one and has a continuation.
   Continuation text within the first item.
2. The second item contains a quoted block:

   > Quote nested inside an ordered item.
   >
   > - A list nested inside the quote.

3. Final item after the nested containers.

- Tight first item
- Tight second item

- Loose first item

- Loose second item

### Links, images, references, and autolinks

The same reference is used in full, collapsed, and shortcut forms: [full label][mixed ref], [mixed ref][], and [mixed ref]. The first definition wins when labels normalize to the same value.

[mixed ref]: https://example.invalid/first "First reference"
[MIXED REF]: https://example.invalid/second "Duplicate reference"

[Balanced destination](https://example.invalid/a_(b_(c)) "Nested parentheses") and [empty destination]() exercise inline link boundaries. An escaped bracket \[ stays literal.

An email autolink: <test@example.invalid>. A bare URL comparison: https://example.invalid/path?q=one&x=two. Angle brackets and trailing punctuation should not become part of the destination accidentally.

GFM also autolinks bare www and email forms: www.example.invalid/path, person@example.invalid. The trailing comma and period are punctuation, not part of either link.

An image with formatted alternative text: ![A **bold** label](https://example.invalid/missing-image.png "Image title"). The unavailable image is intentional; check the alt text and preserve its destination when editing.

The unsafe destination [should not be an executable link](javascript:alert%281%29); inspect the result without clicking it. Raw HTML filtering is application-specific and should be checked independently from CommonMark parsing.

### Inline delimiters, escapes, and line endings

Intraword underscores remain literal in alpha_beta_gamma. Compare **strong with *emphasis inside*** and *emphasis with **strong inside***. Unmatched delimiters stay visible: **open only and close only__.

Escaped punctuation: \[brackets\] \(parentheses\) \# hash \! exclamation \\ backslash. A backslash before an ordinary letter stays literal: \q.

The next line ends with a backslash hard break.\
This is the next visual line. The following source newline is a soft break:
the text continues without a forced HTML break.

An entity outside code becomes text: &#x26; and &amp;. Inside code, `&#x26;` and `&amp;` remain literal. A code span can contain backticks: ``one ` tick``.

### GFM and footnote comparisons

The extension comparison below checks a task marker in a block quote, strikethrough next to punctuation, and a footnote defined after use. Task-list interaction and supported extensions may vary by renderer.

> - [ ] Quoted unchecked task
> - [x] Quoted completed task

Punctuation around ~~removed words~~, followed by ~~two~~ adjacent ~~spans~~.

An inline footnote is here.^[Inline footnote with **emphasis**.] A separate later-defined note appears twice.[^additional-note] Here it is again.[^additional-note]

[^additional-note]: A later-defined note with `code` and a [reference link][mixed ref].

### GitHub alerts and editing checks

These five callouts exercise GitHub's alert syntax. In Reader, confirm each has a distinct alert style and a localized title. In Visual mode, edit words inside the alert, then switch to Markdown and back; the alert marker and quote prefixes must remain intact.

> [!NOTE]
> A note with **bold text**, ~~strikethrough~~, and `inline code`.

> [!TIP]
> A tip with a nested task list:
> - [ ] Unchecked task inside an alert
> - [x] Completed task inside an alert

> [!IMPORTANT]
> An important alert with a table:
>
> | Setting | Value |
> | --- | --- |
> | Preserve | **formatting** |

> [!WARNING]
> A warning with a [link](https://example.invalid/alert).

> [!CAUTION]
> A caution whose text remains editable without removing the alert marker.

The next quoted tasks test checkbox editing separately. Toggle only the middle checkbox, verify the other states and quote indentation stay the same, then undo and redo.

> - [x] Parent task remains checked
>   - [ ] Toggle this nested task
>   - [x] This nested task remains checked
> - [ ] Final task remains unchecked

## Reader and editor behavior

### Video and local media links

In Visual mode, place the caret in a paragraph and use **Insert video** with this YouTube watch URL: `https://www.youtube.com/watch?v=M7lc1UVf-VE&t=90s`. Confirm the inserted player uses the privacy-enhanced YouTube host and includes a separate **Watch on YouTube** link with the same start time. Switch views and reopen the document to confirm the iframe and link are both preserved. Undo and redo the insertion.

A local media file remains a normal relative Markdown link; it should not turn into a remote embed or an absolute file URL: [Open the local video clip](media/clip.mp4).

### Remembered file dialog location

Open or Save As a Markdown document from a non-default folder. Close and restart Markdown Vision, then open the file dialog again; it should start in the last-used folder. Choose a different folder and repeat the restart check to confirm the remembered location updates.

### Toolbar layout in edit mode

Switch to Visual editing and narrow the window until the toolbar is constrained. Both rows of formatting controls should remain visible, grouped controls should stay together, and the Visual-mode button and rightmost actions should remain reachable. Widen the window and confirm the controls return to their roomier layout.

<!-- Source: torture-source/markdown-torture-6-embedded.md -->

## HTML, footnotes, tasks, and code

### Torture Test 6: Embedded HTML, Footnotes, and Fences

This document combines Markdown extensions and embedded HTML. It distinguishes visible text that can be edited safely from generated content or HTML that may need source editing.

#### Disclosure sections

<details open>
<summary>Open disclosure title</summary>

The visible disclosure paragraph contains **bold words** and ordinary surrounding text.

m&#105;rage

[Invisible destination check](https://example.invalid/mirage)

| Setting | Value |
| --- | --- |
| State | Open |

</details>

<details>
<summary>Closed disclosure title</summary>

The hidden paragraph is available after expanding this section.

</details>

#### Footnotes and reference reuse

The first note marker[^note] and the repeated note marker[^note] link to the same note. A different marker[^other] links to another note.

[^note]: This footnote has one paragraph.

    A second paragraph includes **bold** and [a link](https://example.invalid/footnote).

[^other]: Another footnote definition.

#### Raw HTML and sanitization

<div class="survey-container">

This Markdown paragraph is inside a raw HTML container.

</div>

<pre>
*Literal asterisks stay literal in raw preformatted HTML.*
<b>Markup is interpreted as HTML inside this block.</b>
</pre>

Inline HTML has <kbd>Ctrl</kbd> and <mark>marked text</mark> in a sentence.

#### Exact fenced-code editing

In Visual mode, edit `middleword` and verify the blank lines and final newline remain. Copy the code block and confirm that no editor toolbar labels appear in the copied text. Undo and redo the edit, then save and reopen the document.

```text
first line


middleword stays on its own line

last line

```

The next code line is intentionally wider than a narrow Visual pane. Widen the window: the code area should grow only enough to expose the line, while the proportional text around the block keeps its normal reading width.

```text
This intentionally unbroken code line is wider than the normal reading column and should remain available by widening the code block area without stretching the surrounding proportional document text.
```

#### Complex JSON structure

This nested JSON fixture exercises indentation, long property names, escaped strings, mixed arrays, null values, and Unicode inside a fenced code block.

```json
{
  "schema": "https://example.invalid/schemas/workspace-v3.json",
  "workspace": {
    "id": "ws-7f3a91c2",
    "name": "Rendering Lab",
    "createdAt": "2026-11-28T08:30:00-08:00",
    "owner": {
      "displayName": "Mira \"M\" Chen",
      "email": "mira@example.invalid",
      "preferences": {
        "locale": "zh-Hant",
        "timeZone": "America/Los_Angeles",
        "reducedMotion": false,
        "pinnedProjects": ["markdown", "typography", "🧪"]
      }
    },
    "documents": [
      {
        "id": "doc-001",
        "path": "reports/overview.md",
        "title": "Overview & \"next steps\"",
        "labels": ["release", "重要", "review"],
        "metadata": {
          "wordCount": 1842,
          "readingMinutes": 8,
          "lastReviewed": null,
          "checks": {"links": true, "images": true, "tables": false}
        }
      },
      {
        "id": "doc-002",
        "path": "fixtures/nested/example.json.md",
        "title": "Nested data sample",
        "labels": [],
        "metadata": {
          "wordCount": 96,
          "readingMinutes": 1,
          "lastReviewed": "2026-11-27",
          "checks": {"links": true, "images": null, "tables": true}
        }
      }
    ],
    "rendering": {
      "theme": "dark",
      "page": {"width": 920, "margin": {"top": 28, "right": 36, "bottom": 32, "left": 36}},
      "fonts": {
        "proportional": {"family": "Arboryx", "fallbacks": ["Georgia", "serif"]},
        "monospace": {"family": "Arboryx Mono", "fallbacks": ["Consolas", "monospace"]}
      },
      "breakpoints": [
        {"name": "compact", "min": 0, "max": 640},
        {"name": "comfortable", "min": 641, "max": 1100},
        {"name": "wide", "min": 1101, "max": null}
      ]
    },
    "features": [
      {"name": "search", "enabled": true, "options": {"caseSensitive": false, "maxResults": 250}},
      {"name": "autosave", "enabled": false, "options": {"intervalSeconds": 30, "path": null}}
    ]
  },
  "sampleValues": [null, true, false, 0, -17, 3.1415926535, 6.02e23, "line one\nline two\t\u03bb"],
  "integrity": {"algorithm": "sha256", "digest": "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"}
}
```

### Labeled code language examples

These examples specify a language or format on each code fence where applicable. Earth is visited, and Pluto can be included by changing the example's switch.

#### Python

```python
earth = 'Earth'
pluto_is_a_planet = False

def visit_planets(earth, include_pluto):
    planets = ['Mercury', 'Venus', earth, 'Mars', 'Jupiter', 'Saturn', 'Uranus', 'Neptune']
    if include_pluto:
        planets.append('Pluto')
    for planet in planets:
        if planet == earth:
            print('Hello, world!')

visit_planets(earth, pluto_is_a_planet)
```

#### JavaScript

```javascript
const earth = 'Earth';
const plutoIsAPlanet = false;
function visitPlanets(earth, includePluto) {
  const planets = ['Mercury', 'Venus', earth, 'Mars', 'Jupiter', 'Saturn', 'Uranus', 'Neptune'];
  if (includePluto) planets.push('Pluto');
  for (const planet of planets) {
    if (planet === earth) console.log('Hello, world!');
  }
}
visitPlanets(earth, plutoIsAPlanet);
```

#### TypeScript

```typescript
const earth: string = 'Earth';
const plutoIsAPlanet: boolean = false;
function visitPlanets(earth: string, includePluto: boolean): void {
  const planets: string[] = ['Mercury', 'Venus', earth, 'Mars', 'Jupiter', 'Saturn', 'Uranus', 'Neptune'];
  if (includePluto) planets.push('Pluto');
  for (const planet of planets) {
    if (planet === earth) console.log('Hello, world!');
  }
}
visitPlanets(earth, plutoIsAPlanet);
```

#### Java

```java
import java.util.ArrayList;
import java.util.List;

class SolarSystem {
  static void visitPlanets(String earth, boolean includePluto) {
    List<String> planets = new ArrayList<>(List.of(
        "Mercury", "Venus", earth, "Mars", "Jupiter", "Saturn", "Uranus", "Neptune"));
    if (includePluto) planets.add("Pluto");
    for (String planet : planets)
      if (planet.equals(earth)) System.out.println("Hello, world!");
  }
  public static void main(String[] args) {
    String earth = "Earth";
    boolean plutoIsAPlanet = false;
    visitPlanets(earth, plutoIsAPlanet);
  }
}
```

#### C

```c
#include <stdbool.h>
#include <stdio.h>
#include <string.h>

void visit_planets(const char *earth, bool include_pluto) {
    const char *planets[9] = {"Mercury", "Venus", earth, "Mars", "Jupiter", "Saturn", "Uranus", "Neptune"};
    int count = 8;
    if (include_pluto) planets[count++] = "Pluto";
    for (int i = 0; i < count; ++i)
        if (strcmp(planets[i], earth) == 0) puts("Hello, world!");
}
int main(void) {
    const char *earth = "Earth";
    bool pluto_is_a_planet = false;
    visit_planets(earth, pluto_is_a_planet);
    return 0;
}
```

#### C++

```cpp
#include <iostream>
#include <string>
#include <vector>

void visit_planets(const std::string& earth, bool include_pluto) {
    std::vector<std::string> planets = {"Mercury", "Venus", earth, "Mars", "Jupiter", "Saturn", "Uranus", "Neptune"};
    if (include_pluto) planets.push_back("Pluto");
    for (const auto& planet : planets)
        if (planet == earth) std::cout << "Hello, world!\n";
}
int main() {
    const std::string earth = "Earth";
    bool pluto_is_a_planet = false;
    visit_planets(earth, pluto_is_a_planet);
}
```

#### C#

```csharp
using System;
using System.Collections.Generic;

var earth = "Earth";
var plutoIsAPlanet = false;
void VisitPlanets(string earth, bool includePluto) {
    var planets = new List<string> { "Mercury", "Venus", earth, "Mars", "Jupiter", "Saturn", "Uranus", "Neptune" };
    if (includePluto) planets.Add("Pluto");
    foreach (var planet in planets)
        if (planet == earth) Console.WriteLine("Hello, world!");
}
VisitPlanets(earth, plutoIsAPlanet);
```

#### Go

```go
package main

import "fmt"

func visitPlanets(earth string, includePluto bool) {
    planets := []string{"Mercury", "Venus", earth, "Mars", "Jupiter", "Saturn", "Uranus", "Neptune"}
    if includePluto { planets = append(planets, "Pluto") }
    for _, planet := range planets {
        if planet == earth { fmt.Println("Hello, world!") }
    }
}
func main() {
    earth := "Earth"
    plutoIsAPlanet := false
    visitPlanets(earth, plutoIsAPlanet)
}
```

#### Rust

```rust
fn visit_planets(earth: &str, include_pluto: bool) {
    let mut planets = vec!["Mercury", "Venus", earth, "Mars", "Jupiter", "Saturn", "Uranus", "Neptune"];
    if include_pluto { planets.push("Pluto"); }
    for planet in planets {
        if planet == earth { println!("Hello, world!"); }
    }
}
fn main() {
    let earth = "Earth";
    let pluto_is_a_planet = false;
    visit_planets(earth, pluto_is_a_planet);
}
```

#### Ruby

```ruby
earth = 'Earth'
pluto_is_a_planet = false
def visit_planets(earth, include_pluto)
  planets = ['Mercury', 'Venus', earth, 'Mars', 'Jupiter', 'Saturn', 'Uranus', 'Neptune']
  planets << 'Pluto' if include_pluto
  planets.each { |planet| puts 'Hello, world!' if planet == earth }
end
visit_planets(earth, pluto_is_a_planet)
```

#### PHP

```php
<?php
$earth = 'Earth';
$plutoIsAPlanet = false;
function visitPlanets(string $earth, bool $includePluto): void {
    $planets = ['Mercury', 'Venus', $earth, 'Mars', 'Jupiter', 'Saturn', 'Uranus', 'Neptune'];
    if ($includePluto) $planets[] = 'Pluto';
    foreach ($planets as $planet) {
        if ($planet === $earth) echo "Hello, world!\n";
    }
}
visitPlanets($earth, $plutoIsAPlanet);
```

#### Swift

```swift
let earth = "Earth"
let plutoIsAPlanet = false
func visitPlanets(earth: String, includePluto: Bool) {
    var planets = ["Mercury", "Venus", earth, "Mars", "Jupiter", "Saturn", "Uranus", "Neptune"]
    if includePluto { planets.append("Pluto") }
    for planet in planets {
        if planet == earth { print("Hello, world!") }
    }
}
visitPlanets(earth: earth, includePluto: plutoIsAPlanet)
```

#### Kotlin

```kotlin
fun visitPlanets(earth: String, includePluto: Boolean) {
    val planets = mutableListOf("Mercury", "Venus", earth, "Mars", "Jupiter", "Saturn", "Uranus", "Neptune")
    if (includePluto) planets.add("Pluto")
    for (planet in planets) {
        if (planet == earth) println("Hello, world!")
    }
}
fun main() {
    val earth = "Earth"
    val plutoIsAPlanet = false
    visitPlanets(earth, plutoIsAPlanet)
}
```

#### Bash

```bash
#!/usr/bin/env bash
earth=Earth
pluto_is_a_planet=false
visit_planets() {
  local earth="$1" include_pluto="$2" planet
  local -a planets=(Mercury Venus "$earth" Mars Jupiter Saturn Uranus Neptune)
  if "$include_pluto"; then planets+=(Pluto); fi
  for planet in "${planets[@]}"; do
    if [[ "$planet" == "$earth" ]]; then echo 'Hello, world!'; fi
  done
}
visit_planets "$earth" "$pluto_is_a_planet"
```

#### PowerShell

```powershell
$earth = 'Earth'
$plutoIsAPlanet = $false
function Visit-Planets([string]$earth, [bool]$includePluto) {
    $planets = @('Mercury', 'Venus', $earth, 'Mars', 'Jupiter', 'Saturn', 'Uranus', 'Neptune')
    if ($includePluto) { $planets += 'Pluto' }
    foreach ($planet in $planets) {
        if ($planet -eq $earth) { Write-Output 'Hello, world!' }
    }
}
Visit-Planets $earth $plutoIsAPlanet
```

#### Lua

```lua
local earth = 'Earth'
local pluto_is_a_planet = false
local function visit_planets(earth, include_pluto)
  local planets = { 'Mercury', 'Venus', earth, 'Mars', 'Jupiter', 'Saturn', 'Uranus', 'Neptune' }
  if include_pluto then table.insert(planets, 'Pluto') end
  for _, planet in ipairs(planets) do
    if planet == earth then print('Hello, world!') end
  end
end
visit_planets(earth, pluto_is_a_planet)
```

#### Perl

```perl
use strict;
use warnings;
my $earth = 'Earth';
my $pluto_is_a_planet = 0;
sub visit_planets {
    my ($earth, $include_pluto) = @_;
    my @planets = ('Mercury', 'Venus', $earth, 'Mars', 'Jupiter', 'Saturn', 'Uranus', 'Neptune');
    push @planets, 'Pluto' if $include_pluto;
    for my $planet (@planets) {
        print "Hello, world!\n" if $planet eq $earth;
    }
}
visit_planets($earth, $pluto_is_a_planet);
```

#### R

```r
earth <- 'Earth'
pluto_is_a_planet <- FALSE
visit_planets <- function(earth, include_pluto) {
  planets <- c('Mercury', 'Venus', earth, 'Mars', 'Jupiter', 'Saturn', 'Uranus', 'Neptune')
  if (include_pluto) planets <- c(planets, 'Pluto')
  for (planet in planets) {
    if (planet == earth) cat('Hello, world!\n')
  }
}
visit_planets(earth, pluto_is_a_planet)
```

#### Objective-C

```objectivec
#import <Foundation/Foundation.h>

void visitPlanets(NSString *earth, BOOL includePluto) {
    NSMutableArray<NSString *> *planets = [@[@"Mercury", @"Venus", earth, @"Mars", @"Jupiter", @"Saturn", @"Uranus", @"Neptune"] mutableCopy];
    if (includePluto) [planets addObject:@"Pluto"];
    for (NSString *planet in planets)
        if ([planet isEqualToString:earth]) NSLog(@"Hello, world!");
}
int main(void) {
    @autoreleasepool {
        NSString *earth = @"Earth";
        BOOL plutoIsAPlanet = NO;
        visitPlanets(earth, plutoIsAPlanet);
    }
    return 0;
}
```

#### Visual Basic .NET

```vbnet
Imports System
Imports System.Collections.Generic

Module SolarSystem
    Sub VisitPlanets(earth As String, includePluto As Boolean)
        Dim planets As New List(Of String) From {"Mercury", "Venus", earth, "Mars", "Jupiter", "Saturn", "Uranus", "Neptune"}
        If includePluto Then planets.Add("Pluto")
        For Each planet In planets
            If planet = earth Then Console.WriteLine("Hello, world!")
        Next
    End Sub
    Sub Main()
        Dim earth As String = "Earth"
        Dim plutoIsAPlanet As Boolean = False
        VisitPlanets(earth, plutoIsAPlanet)
    End Sub
End Module
```

#### WebAssembly text

WebAssembly relies on a host to display text. This module imports a `hello` function, iterates over planet IDs 0 through 7, conditionally adds Pluto as ID 8, and calls `hello` for Earth, ID 2.

```wasm
(module
  (import "env" "hello" (func $hello)) ;; Host prints: Hello, world!
  (global $earth i32 (i32.const 2))
  (func (export "visit") (param $pluto_is_a_planet i32)
    (local $planet i32) (local $count i32)
    i32.const 8
    local.get $pluto_is_a_planet
    i32.eqz i32.eqz
    i32.add
    local.set $count
    (block $done
      (loop $next
        local.get $planet local.get $count i32.ge_u br_if $done
        local.get $planet global.get $earth i32.eq
        if call $hello end
        local.get $planet i32.const 1 i32.add local.set $planet
        br $next))))
```

#### JSON

```json
{
  "planets": ["Mercury", "Venus", "Earth", "Mars", "Jupiter", "Saturn", "Uranus", "Neptune"],
  "optionalPlanet": { "name": "Pluto", "includeIfPlanet": false },
  "greeting": { "planet": "Earth", "message": "Hello, world!" }
}
```

#### Shell session

```shell
$ earth=Earth
$ pluto_is_a_planet=false
$ visit_planets() { local -a planets=(Mercury Venus "$1" Mars Jupiter Saturn Uranus Neptune); if "$2"; then planets+=(Pluto); fi; for planet in "${planets[@]}"; do if [[ "$planet" == "$1" ]]; then echo 'Hello, world!'; fi; done; }
$ visit_planets "$earth" "$pluto_is_a_planet"
Hello, world!
```

#### HTML / XML

```html
<!doctype html>
<html lang="en">
  <head><meta charset="utf-8"><title>Solar system</title></head>
  <body>
    <h1>Planets</h1>
    <p data-planet="Earth">Hello, world!</p>
    <ul><li>Mercury</li><li>Venus</li><li>Earth</li><li>Mars</li></ul>
  </body>
</html>
```

#### CSS

```css
.solar-system { display: flex; gap: 1rem; }
.planet { color: #5279b5; border-radius: 50%; }
.planet[data-name="Earth"] { color: #238b57; font-weight: 700; }
.planet[data-name="Pluto"] { opacity: 0.6; }
```

#### SCSS

```scss
$earth: #238b57;
.solar-system {
  display: flex;
  .planet { color: #5279b5; &[data-name="Earth"] { color: $earth; } }
}
```

#### Less

```less
@earth: #238b57;
.solar-system {
  display: flex;
  .planet { color: #5279b5; &[data-name="Earth"] { color: @earth; } }
}
```

#### SQL

This query uses a common table expression and a Boolean parameter. PostgreSQL syntax is shown.

```sql
WITH settings AS (
  SELECT 'Earth'::text AS earth, :pluto_is_a_planet::boolean AS pluto_is_a_planet
), planets(name, position) AS (
  VALUES ('Mercury', 1), ('Venus', 2), ((SELECT earth FROM settings), 3), ('Mars', 4),
         ('Jupiter', 5), ('Saturn', 6), ('Uranus', 7), ('Neptune', 8)
), selected AS (
  SELECT name, position FROM planets
  UNION ALL SELECT 'Pluto', 9 WHERE (SELECT pluto_is_a_planet FROM settings)
)
SELECT name, CASE WHEN name = (SELECT earth FROM settings) THEN 'Hello, world!' END AS greeting
FROM selected ORDER BY position;
```

#### YAML

```yaml
solar_system:
  planets: [Mercury, Venus, Earth, Mars, Jupiter, Saturn, Uranus, Neptune]
  optional_planet:
    name: Pluto
    include_if_planet: false
  greeting:
    planet: Earth
    message: "Hello, world!"
```

#### INI / TOML

```ini
[solar_system]
planets = Mercury, Venus, Earth, Mars, Jupiter, Saturn, Uranus, Neptune
pluto_is_a_planet = false

[greeting]
planet = Earth
message = Hello, world!
```

```toml
[solar_system]
planets = ["Mercury", "Venus", "Earth", "Mars", "Jupiter", "Saturn", "Uranus", "Neptune"]
pluto_is_a_planet = false

[greeting]
planet = "Earth"
message = "Hello, world!"
```

#### Markdown source

````markdown
# Solar system

Earth says **Hello, world!**

```python
earth = 'Earth'
pluto_is_a_planet = False

def visit_planets(earth, include_pluto):
    planets = ['Mercury', 'Venus', earth, 'Mars', 'Jupiter', 'Saturn', 'Uranus', 'Neptune']
    if include_pluto:
        planets.append('Pluto')
    for planet in planets:
        if planet == earth:
            print('Hello, world!')

visit_planets(earth, pluto_is_a_planet)
```

- Eight planets orbit the Sun.
- Pluto is a dwarf planet.
````

#### Diff / patch

```diff
diff --git a/planets.txt b/planets.txt
--- a/planets.txt
+++ b/planets.txt
@@ -1,3 +1,4 @@
 Mercury
 Venus
 Earth
+Pluto (optional)
```

#### GraphQL

This is a sample operation against a hypothetical schema that accepts an `includePluto` argument.

```graphql
query SolarSystem($includePluto: Boolean! = false) {
  planets(includePluto: $includePluto) {
    name
    greeting
  }
}
```

#### Makefile

The recipe uses Bash at `/bin/bash`. Recipe lines begin with tabs.

```makefile
SHELL := /bin/bash
EARTH := Earth
PLUTO_IS_A_PLANET := false

.PHONY: hello
hello:
	@visit_planets() { \
	  local -a planets=(Mercury Venus "$$1" Mars Jupiter Saturn Uranus Neptune); \
	  if "$$2"; then planets+=(Pluto); fi; \
	  for planet in "$${planets[@]}"; do \
	    if [[ "$$planet" == "$$1" ]]; then echo 'Hello, world!'; fi; \
	  done; \
	}; visit_planets "$(EARTH)" "$(PLUTO_IS_A_PLANET)"
```

#### PHP template

```php-template
<?php
$earth = 'Earth';
$plutoIsAPlanet = false;
function renderPlanets(string $earth, bool $includePluto): void {
    $planets = ['Mercury', 'Venus', $earth, 'Mars', 'Jupiter', 'Saturn', 'Uranus', 'Neptune'];
    if ($includePluto) $planets[] = 'Pluto';
    foreach ($planets as $planet) {
        $name = htmlspecialchars($planet, ENT_QUOTES, 'UTF-8');
        $greeting = $planet === $earth ? ': Hello, world!' : '';
        echo "<li>$name$greeting</li>\n";
    }
}
?>
<ul>
  <?php renderPlanets($earth, $plutoIsAPlanet); ?>
</ul>
```

#### Python console

```python-repl
>>> earth = 'Earth'
>>> pluto_is_a_planet = False
>>> def visit_planets(earth, include_pluto):
...     planets = ['Mercury', 'Venus', earth, 'Mars', 'Jupiter', 'Saturn', 'Uranus', 'Neptune']
...     if include_pluto: planets.append('Pluto')
...     for planet in planets:
...         if planet == earth: print('Hello, world!')
...
>>> visit_planets(earth, pluto_is_a_planet)
Hello, world!
```

#### Explicitly uncolored text

```plaintext
The Earth is our home. Hello, world!
Pluto is included only if the optional planet switch is enabled.
```

#### Directory tree

A folder takes the color of what it holds. A dashed underline marks a guess, and a folder the tree says nothing about has no color.

```tree
Markdown-Vision/
├── .github/
│   └── workflows/
│       ├── core-engine-check.yml
│       ├── fedora-build.yml
│       ├── gfm-check.yml
│       ├── linux-build.yml
│       ├── localization-check.yml
│       ├── macos-build.yml
│       └── tauri-check.yml
├── build/
│   └── icon.svg
├── checksums/
│   ├── SHA256SUMS-2.8.57.txt
│   ├── SHA256SUMS-2.8.58.txt
│   ├── SHA256SUMS-2.8.59.txt
│   ├── SHA256SUMS-2.8.73.txt
│   ├── SHA256SUMS-2.8.74.txt
│   ├── SHA256SUMS-2.8.76.txt
│   ├── SHA256SUMS-2.8.77.txt
│   ├── SHA256SUMS-2.8.79.txt
│   ├── SHA256SUMS-2.8.81.txt
│   ├── SHA256SUMS-2.8.82.txt
│   ├── SHA256SUMS-2.8.84.txt
│   ├── SHA256SUMS-2.8.85.txt
│   ├── SHA256SUMS-2.8.86.txt
│   ├── SHA256SUMS-2.8.87.txt
│   ├── SHA256SUMS-2.8.88.txt
│   ├── SHA256SUMS-2.8.89.txt
│   ├── SHA256SUMS-2.8.90.txt
│   ├── SHA256SUMS-3.0.0.txt
│   ├── SHA256SUMS-3.0.1.txt
│   ├── SHA256SUMS-3.0.10.txt
│   ├── SHA256SUMS-3.0.2.txt
│   ├── SHA256SUMS-3.0.3.txt
│   ├── SHA256SUMS-3.0.4.txt
│   ├── SHA256SUMS-3.0.5.txt
│   ├── SHA256SUMS-3.0.7.txt
│   ├── SHA256SUMS-3.0.8.txt
│   └── SHA256SUMS-3.0.9.txt
├── docs/
│   ├── project/
│   │   ├── history/
│   │   │   ├── ASTRA_SEMANTIC_ENGINE_HANDOFF.md
│   │   │   ├── CORE_ENGINE_HANDOFF_2026-12-17.md
│   │   │   ├── DEFERRED_REFERENCE_EXPERIMENT.md
│   │   │   ├── DURABLE_SESSION_EXPERIMENT.md
│   │   │   ├── INDEXEDDB_INSERT_EXPERIMENT.md
│   │   │   ├── LARGE_DOCUMENT_BASELINE_2.8.90.md
│   │   │   ├── LARGE_DOCUMENT_PLAN.md
│   │   │   ├── LARGE_DOCUMENT_STORE_QA.md
│   │   │   ├── LARGE_SELECTION_TRANSACTIONS.md
│   │   │   ├── LUNA_LARGE_DOCUMENT_AUDIT.md
│   │   │   ├── MARKDOWN_PAGE_STREAM.md
│   │   │   ├── README.md
│   │   │   ├── SOL_LARGE_DOCUMENT_DESIGN_FROM_SCRATCH.md
│   │   │   ├── SOL_LARGE_EDITING_FOLLOWUP.md
│   │   │   ├── SOL_LUNA_CODE_REVIEW_2026-12-14.md
│   │   │   ├── SOL_LUNA_HANDOFF_2026-12-14_CANCEL.md
│   │   │   ├── SOL_LUNA_HANDOFF_2026-12-15_ACCEPTANCE_REVIEW.md
│   │   │   ├── SOL_LUNA_HANDOFF_2026-12-15_CODE_REVIEW.md
│   │   │   ├── SOL_LUNA_HANDOFF_2026-12-15_GIGABYTE_QC.md
│   │   │   ├── SOL_LUNA_HANDOFF_2026-12-15_OPEN_PATH.md
│   │   │   ├── SOL_LUNA_HANDOFF_2026-12-15_PERFORMANCE_REVIEW.md
│   │   │   ├── SOL_LUNA_HANDOFF_2026-12-15_READER_SCROLL.md
│   │   │   ├── SOL_LUNA_HANDOFF_2026-12-15_REVIEW.md
│   │   │   ├── SOL_LUNA_HANDOFF_2026-12-15_UNIFIED_LOADING_REVIEW.md
│   │   │   ├── SOL_LUNA_HANDOFF_2026-12-15_VIRTUALIZER_SCALING_REVIEW.md
│   │   │   ├── SOL_LUNA_HANDOFF_2026-12-15_WINDOW_REVIEW.md
│   │   │   ├── SOL_LUNA_HANDOFF_2026-12-16_PRINT_CODE_REVIEW.md
│   │   │   ├── SOL_LUNA_MEMORY_TRIAGE.md
│   │   │   ├── SOL_LUNA_OVERNIGHT_CODE_AUDIT_2026-12-16.md
│   │   │   ├── SOL_MIXED_GFM_MEMORY_FOLLOWUP.md
│   │   │   ├── SOL_TERRA_ARCHITECTURE_REVIEW.md
│   │   │   ├── SOL_TERRA_PRODUCTION_HANDOFF.md
│   │   │   └── UNIFIED_DOCUMENT_ARCHITECTURE.md
│   │   ├── CORE_ENGINE_AUDIT_AND_PLAN_2026-12-17.md
│   │   ├── JSON_VISUAL_EDITOR_PLAN.md
│   │   ├── LARGE_DOCUMENT_CAPACITY_REVIEW.md
│   │   ├── LARGE_DOCUMENT_CAPACITY_SOURCE_INDEX.tsv
│   │   ├── MARKDOWN_EDITOR_PLAN.md
│   │   ├── PROJECT_DESCRIPTION.md
│   │   ├── TEST_RUN_HANDOFF.md
│   │   └── WORKFLOW.md
│   ├── cross-platform-build-environment.md
│   ├── cross-platform-inventory.md
│   ├── CROSS_PLATFORM_PLAN.md
│   ├── desktop-bridge-contract.md
│   ├── GFM_COMPATIBILITY.md
│   ├── linux-distribution-strategy.md
│   ├── linux-release-targets.json
│   ├── LOCALIZATION-RELEASE-CHECKLIST.md
│   ├── LOCALIZATION.md
│   ├── luna-macos-linux-handoff.md
│   ├── luna-release-readiness.md
│   ├── markdown-vision-editing.png
│   ├── markdown-vision-reading.png
│   ├── markdown-vision-recursive.png
│   └── terra-release-gate-review.md
├── native-cpp/               # Windows host
│   ├── build-installer.bat
│   ├── build.bat
│   ├── embed-web-assets.ps1
│   ├── installer-localization.nsh
│   ├── installer.nsi
│   ├── LastOpenDirectory.h
│   ├── MarkdownVision.cpp
│   ├── MarkdownVision.ico
│   ├── MarkdownVision.manifest
│   ├── MarkdownVision.rc
│   ├── PdfJoin.h
│   ├── PreviewHandler.cpp
│   ├── README.md
│   ├── StartupTranslations.h
│   └── WebViewHost.cpp
├── native-tauri/             # macOS and Linux host
│   ├── gen/
│   │   └── schemas/
│   │       ├── acl-manifests.json
│   │       ├── capabilities.json
│   │       ├── desktop-schema.json
│   │       └── windows-schema.json
│   ├── icons/
│   │   ├── icon.icns
│   │   └── icon.png
│   ├── macos-localizations/
│   │   ├── ar.lproj/
│   │   │   └── InfoPlist.strings
│   │   ├── cs.lproj/
│   │   │   └── InfoPlist.strings
│   │   ├── de.lproj/
│   │   │   └── InfoPlist.strings
│   │   ├── en.lproj/
│   │   │   └── InfoPlist.strings
│   │   ├── es.lproj/
│   │   │   └── InfoPlist.strings
│   │   ├── fr.lproj/
│   │   │   └── InfoPlist.strings
│   │   ├── hi.lproj/
│   │   │   └── InfoPlist.strings
│   │   ├── id.lproj/
│   │   │   └── InfoPlist.strings
│   │   ├── it.lproj/
│   │   │   └── InfoPlist.strings
│   │   ├── ja.lproj/
│   │   │   └── InfoPlist.strings
│   │   ├── ko.lproj/
│   │   │   └── InfoPlist.strings
│   │   ├── nl.lproj/
│   │   │   └── InfoPlist.strings
│   │   ├── pl.lproj/
│   │   │   └── InfoPlist.strings
│   │   ├── pt-BR.lproj/
│   │   │   └── InfoPlist.strings
│   │   ├── ru.lproj/
│   │   │   └── InfoPlist.strings
│   │   ├── sv.lproj/
│   │   │   └── InfoPlist.strings
│   │   ├── th.lproj/
│   │   │   └── InfoPlist.strings
│   │   ├── tr.lproj/
│   │   │   └── InfoPlist.strings
│   │   ├── uk.lproj/
│   │   │   └── InfoPlist.strings
│   │   ├── vi.lproj/
│   │   │   └── InfoPlist.strings
│   │   ├── zh-Hans.lproj/
│   │   │   └── InfoPlist.strings
│   │   └── zh-Hant.lproj/
│   │       └── InfoPlist.strings
│   ├── src/
│   │   ├── pdf/
│   │   │   ├── join.rs
│   │   │   ├── mod.rs
│   │   │   └── print.rs
│   │   ├── associations.rs
│   │   ├── document.rs
│   │   ├── image_assets.rs
│   │   ├── main.rs
│   │   ├── preferences.rs
│   │   ├── qa.rs
│   │   └── updater.rs
│   ├── webview-reference/
│   │   ├── src/
│   │   │   └── main.rs
│   │   └── Cargo.toml
│   ├── bridge.js
│   ├── build.rs
│   ├── Cargo.lock
│   ├── Cargo.toml
│   ├── launcher.desktop
│   └── tauri.conf.json
├── native-windows/
│   ├── app.manifest
│   ├── App.xaml
│   ├── App.xaml.cs
│   ├── build-self-contained.ps1
│   ├── build.ps1
│   ├── DocumentReadSession.cs
│   ├── MainWindow.xaml
│   ├── MainWindow.xaml.cs
│   ├── MarkdownVision.Native.csproj
│   ├── NuGet.Config
│   ├── README.md
│   ├── StartupCulture.cs
│   └── StartupTranslations.cs
├── src/
│   ├── electron/
│   │   ├── document-edit-journal.cjs
│   │   ├── document-file.cjs
│   │   ├── document-insert-buffer.cjs
│   │   ├── document-owner-client.cjs
│   │   ├── document-owner.cjs
│   │   ├── document-recovery-copy.cjs
│   │   ├── durable-document-session.cjs
│   │   ├── durable-session-registry.cjs
│   │   ├── main.cjs
│   │   ├── preload.cjs
│   │   └── renderer-failure.cjs
│   ├── prototypes/
│   │   ├── editor-fake-host.js
│   │   ├── editor-recovery.js
│   │   └── editor-session.js
│   └── web/                  # the interface every build shares
│       ├── fonts/
│       │   ├── arboryx/
│       │   │   ├── Arboryx-Bold.ttf
│       │   │   ├── Arboryx-BoldItalic.ttf
│       │   │   ├── Arboryx-Italic.ttf
│       │   │   ├── Arboryx-Regular.ttf
│       │   │   ├── ArboryxMono-Bold.ttf
│       │   │   ├── ArboryxMono-BoldItalic.ttf
│       │   │   ├── ArboryxMono-Italic.ttf
│       │   │   ├── ArboryxMono-Regular.ttf
│       │   │   └── OFL.txt
│       │   └── jaspara/
│       │       ├── Jaspara-Bold.ttf
│       │       ├── Jaspara-BoldItalic.ttf
│       │       ├── Jaspara-Italic.ttf
│       │       ├── Jaspara-Regular.ttf
│       │       ├── JasparaMono-Bold.ttf
│       │       ├── JasparaMono-BoldItalic.ttf
│       │       ├── JasparaMono-Italic.ttf
│       │       ├── JasparaMono-Regular.ttf
│       │       └── OFL.txt
│       ├── vendor/
│       │   ├── highlight-powershell.min.js
│       │   ├── highlight.LICENSE.txt
│       │   ├── highlight.min.js
│       │   ├── markdown-it-footnote.js
│       │   ├── markdown-it-footnote.LICENSE.txt
│       │   ├── markdown-it.js
│       │   └── markdown-it.LICENSE.txt
│       ├── app.js
│       ├── code-highlighting.js
│       ├── document-core.js
│       ├── editor-ui.js
│       ├── index.html
│       ├── indexeddb-insert-buffer.js
│       ├── json-stream.js
│       ├── large-markdown-worker.js
│       ├── markdown-context-index.js
│       ├── markdown-page-reconstruction.js
│       ├── markdown-page-stream.js
│       ├── markdown-rendering.js
│       ├── markdown-scan-index.js
│       ├── open-document-store.js
│       ├── paged-source-editor.js
│       ├── reader-page-virtualizer.js
│       ├── remote-document-store.js
│       ├── rendered-search.js
│       ├── streaming-inline-format.js
│       ├── styles.css
│       ├── table-columns.js
│       ├── visual-regions.js
│       └── word-count.js
├── tests/
│   └── fixtures/
│       ├── torture-source/
│       │   ├── markdown-table-torture-test.md
│       │   ├── markdown-torture-3-structure.md
│       │   ├── markdown-torture-4-inline.md
│       │   ├── markdown-torture-5-tables.md
│       │   └── markdown-torture-6-embedded.md
│       ├── code-language-examples.md
│       ├── markdown-torture-test-2.md
│       ├── markdown-torture-test.md
│       └── Markdown-total-torture-test.md
├── tools/
│   ├── managed-startup-tests/
│   │   ├── ManagedSaveTests.csproj
│   │   ├── ManagedStartupTests.csproj
│   │   ├── Program.cs
│   │   └── SaveAsHostTests.cs
│   ├── qa/
│   │   ├── benchmark-document-string-assembly.cjs
│   │   ├── benchmark-experimental-session.cjs
│   │   ├── benchmark-open-document-store.cjs
│   │   ├── check-markdown-semantic-oracle.cjs
│   │   ├── code-language-check.cjs
│   │   ├── drive-tauri.sh
│   │   ├── driver-commands.cjs
│   │   ├── driver-features.cjs
│   │   ├── editor-format-parity-check.cjs
│   │   ├── editor-handoff-check.cjs
│   │   ├── editor-reference-link-check.cjs
│   │   ├── electron-benchmark-indexeddb-inserts.cjs
│   │   ├── electron-edit-journal.cjs
│   │   ├── electron-experimental-external-owner.cjs
│   │   ├── electron-experimental-owner-crash.cjs
│   │   ├── electron-indexeddb-inserts.cjs
│   │   ├── experimental-durable-session.cjs
│   │   ├── experimental-edit-journal.cjs
│   │   ├── experimental-file-inserts.cjs
│   │   ├── experimental-owned-source-editor.cjs
│   │   ├── experimental-owner-client.cjs
│   │   ├── experimental-recovery-copy.cjs
│   │   ├── experimental-session-owner.cjs
│   │   ├── gfm-reader-audit.cjs
│   │   ├── gfm-visual-roundtrip.cjs
│   │   ├── host-tauri.cjs
│   │   ├── large-document-100mb-ui-check.cjs
│   │   ├── long-blocks-check.cjs
│   │   ├── long-visual-check.cjs
│   │   ├── machine-speed.cjs
│   │   ├── markdown-worker.cjs
│   │   ├── native-cpp-large-document.cjs
│   │   ├── native-document-test-preload.cjs
│   │   ├── native-json-check.cjs
│   │   ├── pdf-structure.cjs
│   │   ├── run-annotated.sh
│   │   ├── run-durable-real-app.cjs
│   │   ├── run-electron-experimental-owner-crash.cjs
│   │   ├── run-electron-indexeddb-inserts.cjs
│   │   ├── run-large-document-100mb-ui-check.cjs
│   │   ├── run-tests.cjs
│   │   ├── survey-visual-qa.cjs
│   │   ├── table-columns-check.cjs
│   │   ├── table-visual-qa.cjs
│   │   ├── table-width-check.cjs
│   │   ├── test-code-language-detection.cjs
│   │   ├── test-document-core.cjs
│   │   ├── test-document-owner-process.cjs
│   │   ├── test-durable-real-app.cjs
│   │   ├── test-durable-session-registry.cjs
│   │   ├── test-edit-journal.cjs
│   │   ├── test-electron-renderer-failure.cjs
│   │   ├── test-electron-stream-save.cjs
│   │   ├── test-experimental-durable-session.cjs
│   │   ├── test-experimental-owner.cjs
│   │   ├── test-file-insert-storage.cjs
│   │   ├── test-json-stream.cjs
│   │   ├── test-markdown-context-index.cjs
│   │   ├── test-markdown-page-index.cjs
│   │   ├── test-markdown-page-reconstruction.cjs
│   │   ├── test-markdown-page-stream.cjs
│   │   ├── test-markdown-scan-index.cjs
│   │   ├── test-open-document-session-cleanup.cjs
│   │   ├── test-open-document-store.cjs
│   │   ├── test-packaged-app.cjs
│   │   ├── test-packaged-document-owner.cjs
│   │   ├── test-paged-source-editor.cjs
│   │   ├── test-pdf-join.cjs
│   │   ├── test-real-gigabyte-document-store.cjs
│   │   ├── test-rendered-search.cjs
│   │   ├── test-safe-console.cjs
│   │   ├── test-streaming-inline-format.cjs
│   │   ├── test-table-columns.cjs
│   │   ├── test-word-count.cjs
│   │   ├── test-wpf-inline-save-bridge.cjs
│   │   ├── torture2-visual-qa.cjs
│   │   ├── visual-after-edits-check.cjs
│   │   ├── visual-editing-check.cjs
│   │   └── windows-pdf-pages.ps1
│   ├── audit-gfm-spec.cjs
│   ├── build-installer.ps1
│   ├── capture-readme.cjs
│   ├── check-cross-platform-metadata.cjs
│   ├── check-desktop-bridge-fixture.cjs
│   ├── check-installer-associations.cjs
│   ├── check-linux-appimage-launch.sh
│   ├── check-linux-appimage-metadata.sh
│   ├── check-linux-desktop-duplicates.cjs
│   ├── check-linux-desktop.sh
│   ├── check-linux-lifecycle.sh
│   ├── check-linux-package.sh
│   ├── check-linux-release-map.cjs
│   ├── check-native-dialog-labels.cjs
│   ├── check-native-error-localization.cjs
│   ├── check-tauri-mac.sh
│   ├── check-web-asset-lists.cjs
│   ├── desktop-bridge-fixture.cjs
│   ├── electron-builder.json
│   ├── export-localization.cjs
│   ├── generate-large-document.cjs
│   ├── harness-page-helpers.cjs
│   ├── patch-vendor-markdown-it.cjs
│   ├── renderer-ui-harness.cjs
│   ├── run-gfm-browser-audits.cjs
│   ├── run-renderer-ui-harness.cjs
│   ├── safe-console.cjs
│   ├── stage-tauri.cjs
│   ├── test-document-file.cjs
│   ├── test-gfm-rendering.cjs
│   ├── test-last-open-directory.cpp
│   ├── test-linux-desktop-duplicates.cjs
│   ├── test-localization-generation.cjs
│   ├── test-pdf-join.cpp
│   ├── test-startup-translations.cpp
│   ├── test-tauri-open-queue.cjs
│   ├── update-arboryx-center-joins.py
│   └── windows-tauri-env.ps1
├── .gitignore
├── LICENSE
├── markdown-vision.md
├── package-lock.json
├── package.json
├── README.md
├── release-feed.json
├── RELEASE-NOTES-3.0.4.md
├── RELEASE-NOTES-3.0.5.md
└── THIRD-PARTY-LICENSES.md
```

#### Automatic language detection

This unlabeled code block lets Markdown Vision choose a language. Automatic detection can leave ambiguous examples uncolored; the language menu can always be used to choose one.

```
earth = 'Earth'
pluto_is_a_planet = False

def greet_planets(earth, include_pluto):
    planets = ['Mercury', 'Venus', earth, 'Mars', 'Jupiter', 'Saturn', 'Uranus', 'Neptune']
    if include_pluto:
        planets.append('Pluto')
    for planet in planets:
        if planet == earth:
            print('Hello, world!')

greet_planets(earth, pluto_is_a_planet)
```

### Unlabeled code language examples

These are the same examples without code-fence language labels, for testing automatic detection. Headings identify the intended language or format.

#### Python

```
earth = 'Earth'
pluto_is_a_planet = False

def visit_planets(earth, include_pluto):
    planets = ['Mercury', 'Venus', earth, 'Mars', 'Jupiter', 'Saturn', 'Uranus', 'Neptune']
    if include_pluto:
        planets.append('Pluto')
    for planet in planets:
        if planet == earth:
            print('Hello, world!')

visit_planets(earth, pluto_is_a_planet)
```

#### JavaScript

```
const earth = 'Earth';
const plutoIsAPlanet = false;
function visitPlanets(earth, includePluto) {
  const planets = ['Mercury', 'Venus', earth, 'Mars', 'Jupiter', 'Saturn', 'Uranus', 'Neptune'];
  if (includePluto) planets.push('Pluto');
  for (const planet of planets) {
    if (planet === earth) console.log('Hello, world!');
  }
}
visitPlanets(earth, plutoIsAPlanet);
```

#### TypeScript

```
const earth: string = 'Earth';
const plutoIsAPlanet: boolean = false;
function visitPlanets(earth: string, includePluto: boolean): void {
  const planets: string[] = ['Mercury', 'Venus', earth, 'Mars', 'Jupiter', 'Saturn', 'Uranus', 'Neptune'];
  if (includePluto) planets.push('Pluto');
  for (const planet of planets) {
    if (planet === earth) console.log('Hello, world!');
  }
}
visitPlanets(earth, plutoIsAPlanet);
```

#### Java

```
import java.util.ArrayList;
import java.util.List;

class SolarSystem {
  static void visitPlanets(String earth, boolean includePluto) {
    List<String> planets = new ArrayList<>(List.of(
        "Mercury", "Venus", earth, "Mars", "Jupiter", "Saturn", "Uranus", "Neptune"));
    if (includePluto) planets.add("Pluto");
    for (String planet : planets)
      if (planet.equals(earth)) System.out.println("Hello, world!");
  }
  public static void main(String[] args) {
    String earth = "Earth";
    boolean plutoIsAPlanet = false;
    visitPlanets(earth, plutoIsAPlanet);
  }
}
```

#### C

```
#include <stdbool.h>
#include <stdio.h>
#include <string.h>

void visit_planets(const char *earth, bool include_pluto) {
    const char *planets[9] = {"Mercury", "Venus", earth, "Mars", "Jupiter", "Saturn", "Uranus", "Neptune"};
    int count = 8;
    if (include_pluto) planets[count++] = "Pluto";
    for (int i = 0; i < count; ++i)
        if (strcmp(planets[i], earth) == 0) puts("Hello, world!");
}
int main(void) {
    const char *earth = "Earth";
    bool pluto_is_a_planet = false;
    visit_planets(earth, pluto_is_a_planet);
    return 0;
}
```

#### C++

```
#include <iostream>
#include <string>
#include <vector>

void visit_planets(const std::string& earth, bool include_pluto) {
    std::vector<std::string> planets = {"Mercury", "Venus", earth, "Mars", "Jupiter", "Saturn", "Uranus", "Neptune"};
    if (include_pluto) planets.push_back("Pluto");
    for (const auto& planet : planets)
        if (planet == earth) std::cout << "Hello, world!\n";
}
int main() {
    const std::string earth = "Earth";
    bool pluto_is_a_planet = false;
    visit_planets(earth, pluto_is_a_planet);
}
```

#### C#

```
using System;
using System.Collections.Generic;

var earth = "Earth";
var plutoIsAPlanet = false;
void VisitPlanets(string earth, bool includePluto) {
    var planets = new List<string> { "Mercury", "Venus", earth, "Mars", "Jupiter", "Saturn", "Uranus", "Neptune" };
    if (includePluto) planets.Add("Pluto");
    foreach (var planet in planets)
        if (planet == earth) Console.WriteLine("Hello, world!");
}
VisitPlanets(earth, plutoIsAPlanet);
```

#### Go

```
package main

import "fmt"

func visitPlanets(earth string, includePluto bool) {
    planets := []string{"Mercury", "Venus", earth, "Mars", "Jupiter", "Saturn", "Uranus", "Neptune"}
    if includePluto { planets = append(planets, "Pluto") }
    for _, planet := range planets {
        if planet == earth { fmt.Println("Hello, world!") }
    }
}
func main() {
    earth := "Earth"
    plutoIsAPlanet := false
    visitPlanets(earth, plutoIsAPlanet)
}
```

#### Rust

```
fn visit_planets(earth: &str, include_pluto: bool) {
    let mut planets = vec!["Mercury", "Venus", earth, "Mars", "Jupiter", "Saturn", "Uranus", "Neptune"];
    if include_pluto { planets.push("Pluto"); }
    for planet in planets {
        if planet == earth { println!("Hello, world!"); }
    }
}
fn main() {
    let earth = "Earth";
    let pluto_is_a_planet = false;
    visit_planets(earth, pluto_is_a_planet);
}
```

#### Ruby

```
earth = 'Earth'
pluto_is_a_planet = false
def visit_planets(earth, include_pluto)
  planets = ['Mercury', 'Venus', earth, 'Mars', 'Jupiter', 'Saturn', 'Uranus', 'Neptune']
  planets << 'Pluto' if include_pluto
  planets.each { |planet| puts 'Hello, world!' if planet == earth }
end
visit_planets(earth, pluto_is_a_planet)
```

#### PHP

```
<?php
$earth = 'Earth';
$plutoIsAPlanet = false;
function visitPlanets(string $earth, bool $includePluto): void {
    $planets = ['Mercury', 'Venus', $earth, 'Mars', 'Jupiter', 'Saturn', 'Uranus', 'Neptune'];
    if ($includePluto) $planets[] = 'Pluto';
    foreach ($planets as $planet) {
        if ($planet === $earth) echo "Hello, world!\n";
    }
}
visitPlanets($earth, $plutoIsAPlanet);
```

#### Swift

```
let earth = "Earth"
let plutoIsAPlanet = false
func visitPlanets(earth: String, includePluto: Bool) {
    var planets = ["Mercury", "Venus", earth, "Mars", "Jupiter", "Saturn", "Uranus", "Neptune"]
    if includePluto { planets.append("Pluto") }
    for planet in planets {
        if planet == earth { print("Hello, world!") }
    }
}
visitPlanets(earth: earth, includePluto: plutoIsAPlanet)
```

#### Kotlin

```
fun visitPlanets(earth: String, includePluto: Boolean) {
    val planets = mutableListOf("Mercury", "Venus", earth, "Mars", "Jupiter", "Saturn", "Uranus", "Neptune")
    if (includePluto) planets.add("Pluto")
    for (planet in planets) {
        if (planet == earth) println("Hello, world!")
    }
}
fun main() {
    val earth = "Earth"
    val plutoIsAPlanet = false
    visitPlanets(earth, plutoIsAPlanet)
}
```

#### Bash

```
#!/usr/bin/env bash
earth=Earth
pluto_is_a_planet=false
visit_planets() {
  local earth="$1" include_pluto="$2" planet
  local -a planets=(Mercury Venus "$earth" Mars Jupiter Saturn Uranus Neptune)
  if "$include_pluto"; then planets+=(Pluto); fi
  for planet in "${planets[@]}"; do
    if [[ "$planet" == "$earth" ]]; then echo 'Hello, world!'; fi
  done
}
visit_planets "$earth" "$pluto_is_a_planet"
```

#### PowerShell

```
$earth = 'Earth'
$plutoIsAPlanet = $false
function Visit-Planets([string]$earth, [bool]$includePluto) {
    $planets = @('Mercury', 'Venus', $earth, 'Mars', 'Jupiter', 'Saturn', 'Uranus', 'Neptune')
    if ($includePluto) { $planets += 'Pluto' }
    foreach ($planet in $planets) {
        if ($planet -eq $earth) { Write-Output 'Hello, world!' }
    }
}
Visit-Planets $earth $plutoIsAPlanet
```

#### Lua

```
local earth = 'Earth'
local pluto_is_a_planet = false
local function visit_planets(earth, include_pluto)
  local planets = { 'Mercury', 'Venus', earth, 'Mars', 'Jupiter', 'Saturn', 'Uranus', 'Neptune' }
  if include_pluto then table.insert(planets, 'Pluto') end
  for _, planet in ipairs(planets) do
    if planet == earth then print('Hello, world!') end
  end
end
visit_planets(earth, pluto_is_a_planet)
```

#### Perl

```
use strict;
use warnings;
my $earth = 'Earth';
my $pluto_is_a_planet = 0;
sub visit_planets {
    my ($earth, $include_pluto) = @_;
    my @planets = ('Mercury', 'Venus', $earth, 'Mars', 'Jupiter', 'Saturn', 'Uranus', 'Neptune');
    push @planets, 'Pluto' if $include_pluto;
    for my $planet (@planets) {
        print "Hello, world!\n" if $planet eq $earth;
    }
}
visit_planets($earth, $pluto_is_a_planet);
```

#### R

```
earth <- 'Earth'
pluto_is_a_planet <- FALSE
visit_planets <- function(earth, include_pluto) {
  planets <- c('Mercury', 'Venus', earth, 'Mars', 'Jupiter', 'Saturn', 'Uranus', 'Neptune')
  if (include_pluto) planets <- c(planets, 'Pluto')
  for (planet in planets) {
    if (planet == earth) cat('Hello, world!\n')
  }
}
visit_planets(earth, pluto_is_a_planet)
```

#### Objective-C

```
#import <Foundation/Foundation.h>

void visitPlanets(NSString *earth, BOOL includePluto) {
    NSMutableArray<NSString *> *planets = [@[@"Mercury", @"Venus", earth, @"Mars", @"Jupiter", @"Saturn", @"Uranus", @"Neptune"] mutableCopy];
    if (includePluto) [planets addObject:@"Pluto"];
    for (NSString *planet in planets)
        if ([planet isEqualToString:earth]) NSLog(@"Hello, world!");
}
int main(void) {
    @autoreleasepool {
        NSString *earth = @"Earth";
        BOOL plutoIsAPlanet = NO;
        visitPlanets(earth, plutoIsAPlanet);
    }
    return 0;
}
```

#### Visual Basic .NET

```
Imports System
Imports System.Collections.Generic

Module SolarSystem
    Sub VisitPlanets(earth As String, includePluto As Boolean)
        Dim planets As New List(Of String) From {"Mercury", "Venus", earth, "Mars", "Jupiter", "Saturn", "Uranus", "Neptune"}
        If includePluto Then planets.Add("Pluto")
        For Each planet In planets
            If planet = earth Then Console.WriteLine("Hello, world!")
        Next
    End Sub
    Sub Main()
        Dim earth As String = "Earth"
        Dim plutoIsAPlanet As Boolean = False
        VisitPlanets(earth, plutoIsAPlanet)
    End Sub
End Module
```

#### WebAssembly text

WebAssembly relies on a host to display text. This module imports a `hello` function, iterates over planet IDs 0 through 7, conditionally adds Pluto as ID 8, and calls `hello` for Earth, ID 2.

```
(module
  (import "env" "hello" (func $hello)) ;; Host prints: Hello, world!
  (global $earth i32 (i32.const 2))
  (func (export "visit") (param $pluto_is_a_planet i32)
    (local $planet i32) (local $count i32)
    i32.const 8
    local.get $pluto_is_a_planet
    i32.eqz i32.eqz
    i32.add
    local.set $count
    (block $done
      (loop $next
        local.get $planet local.get $count i32.ge_u br_if $done
        local.get $planet global.get $earth i32.eq
        if call $hello end
        local.get $planet i32.const 1 i32.add local.set $planet
        br $next))))
```

#### JSON

```
{
  "planets": ["Mercury", "Venus", "Earth", "Mars", "Jupiter", "Saturn", "Uranus", "Neptune"],
  "optionalPlanet": { "name": "Pluto", "includeIfPlanet": false },
  "greeting": { "planet": "Earth", "message": "Hello, world!" }
}
```

#### Shell session

```
$ earth=Earth
$ pluto_is_a_planet=false
$ visit_planets() { local -a planets=(Mercury Venus "$1" Mars Jupiter Saturn Uranus Neptune); if "$2"; then planets+=(Pluto); fi; for planet in "${planets[@]}"; do if [[ "$planet" == "$1" ]]; then echo 'Hello, world!'; fi; done; }
$ visit_planets "$earth" "$pluto_is_a_planet"
Hello, world!
```

#### HTML / XML

```
<!doctype html>
<html lang="en">
  <head><meta charset="utf-8"><title>Solar system</title></head>
  <body>
    <h1>Planets</h1>
    <p data-planet="Earth">Hello, world!</p>
    <ul><li>Mercury</li><li>Venus</li><li>Earth</li><li>Mars</li></ul>
  </body>
</html>
```

#### CSS

```
.solar-system { display: flex; gap: 1rem; }
.planet { color: #5279b5; border-radius: 50%; }
.planet[data-name="Earth"] { color: #238b57; font-weight: 700; }
.planet[data-name="Pluto"] { opacity: 0.6; }
```

#### SCSS

```
$earth: #238b57;
.solar-system {
  display: flex;
  .planet { color: #5279b5; &[data-name="Earth"] { color: $earth; } }
}
```

#### Less

```
@earth: #238b57;
.solar-system {
  display: flex;
  .planet { color: #5279b5; &[data-name="Earth"] { color: @earth; } }
}
```

#### SQL

This query uses a common table expression and a Boolean parameter. PostgreSQL syntax is shown.

```
WITH settings AS (
  SELECT 'Earth'::text AS earth, :pluto_is_a_planet::boolean AS pluto_is_a_planet
), planets(name, position) AS (
  VALUES ('Mercury', 1), ('Venus', 2), ((SELECT earth FROM settings), 3), ('Mars', 4),
         ('Jupiter', 5), ('Saturn', 6), ('Uranus', 7), ('Neptune', 8)
), selected AS (
  SELECT name, position FROM planets
  UNION ALL SELECT 'Pluto', 9 WHERE (SELECT pluto_is_a_planet FROM settings)
)
SELECT name, CASE WHEN name = (SELECT earth FROM settings) THEN 'Hello, world!' END AS greeting
FROM selected ORDER BY position;
```

#### YAML

```
solar_system:
  planets: [Mercury, Venus, Earth, Mars, Jupiter, Saturn, Uranus, Neptune]
  optional_planet:
    name: Pluto
    include_if_planet: false
  greeting:
    planet: Earth
    message: "Hello, world!"
```

#### INI / TOML

```
[solar_system]
planets = Mercury, Venus, Earth, Mars, Jupiter, Saturn, Uranus, Neptune
pluto_is_a_planet = false

[greeting]
planet = Earth
message = Hello, world!
```

```
[solar_system]
planets = ["Mercury", "Venus", "Earth", "Mars", "Jupiter", "Saturn", "Uranus", "Neptune"]
pluto_is_a_planet = false

[greeting]
planet = "Earth"
message = "Hello, world!"
```

#### Markdown source

````
# Solar system

Earth says **Hello, world!**

```
earth = 'Earth'
pluto_is_a_planet = False

def visit_planets(earth, include_pluto):
    planets = ['Mercury', 'Venus', earth, 'Mars', 'Jupiter', 'Saturn', 'Uranus', 'Neptune']
    if include_pluto:
        planets.append('Pluto')
    for planet in planets:
        if planet == earth:
            print('Hello, world!')

visit_planets(earth, pluto_is_a_planet)
```

- Eight planets orbit the Sun.
- Pluto is a dwarf planet.
````

#### Diff / patch

```
diff --git a/planets.txt b/planets.txt
--- a/planets.txt
+++ b/planets.txt
@@ -1,3 +1,4 @@
 Mercury
 Venus
 Earth
+Pluto (optional)
```

#### GraphQL

This is a sample operation against a hypothetical schema that accepts an `includePluto` argument.

```
query SolarSystem($includePluto: Boolean! = false) {
  planets(includePluto: $includePluto) {
    name
    greeting
  }
}
```

#### Makefile

The recipe uses Bash at `/bin/bash`. Recipe lines begin with tabs.

```
SHELL := /bin/bash
EARTH := Earth
PLUTO_IS_A_PLANET := false

.PHONY: hello
hello:
	@visit_planets() { \
	  local -a planets=(Mercury Venus "$$1" Mars Jupiter Saturn Uranus Neptune); \
	  if "$$2"; then planets+=(Pluto); fi; \
	  for planet in "$${planets[@]}"; do \
	    if [[ "$$planet" == "$$1" ]]; then echo 'Hello, world!'; fi; \
	  done; \
	}; visit_planets "$(EARTH)" "$(PLUTO_IS_A_PLANET)"
```

#### PHP template

```
<?php
$earth = 'Earth';
$plutoIsAPlanet = false;
function renderPlanets(string $earth, bool $includePluto): void {
    $planets = ['Mercury', 'Venus', $earth, 'Mars', 'Jupiter', 'Saturn', 'Uranus', 'Neptune'];
    if ($includePluto) $planets[] = 'Pluto';
    foreach ($planets as $planet) {
        $name = htmlspecialchars($planet, ENT_QUOTES, 'UTF-8');
        $greeting = $planet === $earth ? ': Hello, world!' : '';
        echo "<li>$name$greeting</li>\n";
    }
}
?>
<ul>
  <?php renderPlanets($earth, $plutoIsAPlanet); ?>
</ul>
```

#### Python console

```
>>> earth = 'Earth'
>>> pluto_is_a_planet = False
>>> def visit_planets(earth, include_pluto):
...     planets = ['Mercury', 'Venus', earth, 'Mars', 'Jupiter', 'Saturn', 'Uranus', 'Neptune']
...     if include_pluto: planets.append('Pluto')
...     for planet in planets:
...         if planet == earth: print('Hello, world!')
...
>>> visit_planets(earth, pluto_is_a_planet)
Hello, world!
```

#### Explicitly uncolored text

```
The Earth is our home. Hello, world!
Pluto is included only if the optional planet switch is enabled.
```

#### Directory tree

```
Markdown-Vision/
├── .github/
│   └── workflows/
│       ├── core-engine-check.yml
│       ├── fedora-build.yml
│       ├── gfm-check.yml
│       ├── linux-build.yml
│       ├── localization-check.yml
│       ├── macos-build.yml
│       └── tauri-check.yml
├── build/
│   └── icon.svg
├── checksums/
│   ├── SHA256SUMS-2.8.57.txt
│   ├── SHA256SUMS-2.8.58.txt
│   ├── SHA256SUMS-2.8.59.txt
│   ├── SHA256SUMS-2.8.73.txt
│   ├── SHA256SUMS-2.8.74.txt
│   ├── SHA256SUMS-2.8.76.txt
│   ├── SHA256SUMS-2.8.77.txt
│   ├── SHA256SUMS-2.8.79.txt
│   ├── SHA256SUMS-2.8.81.txt
│   ├── SHA256SUMS-2.8.82.txt
│   ├── SHA256SUMS-2.8.84.txt
│   ├── SHA256SUMS-2.8.85.txt
│   ├── SHA256SUMS-2.8.86.txt
│   ├── SHA256SUMS-2.8.87.txt
│   ├── SHA256SUMS-2.8.88.txt
│   ├── SHA256SUMS-2.8.89.txt
│   ├── SHA256SUMS-2.8.90.txt
│   ├── SHA256SUMS-3.0.0.txt
│   ├── SHA256SUMS-3.0.1.txt
│   ├── SHA256SUMS-3.0.10.txt
│   ├── SHA256SUMS-3.0.2.txt
│   ├── SHA256SUMS-3.0.3.txt
│   ├── SHA256SUMS-3.0.4.txt
│   ├── SHA256SUMS-3.0.5.txt
│   ├── SHA256SUMS-3.0.7.txt
│   ├── SHA256SUMS-3.0.8.txt
│   └── SHA256SUMS-3.0.9.txt
├── docs/
│   ├── project/
│   │   ├── history/
│   │   │   ├── ASTRA_SEMANTIC_ENGINE_HANDOFF.md
│   │   │   ├── CORE_ENGINE_HANDOFF_2026-12-17.md
│   │   │   ├── DEFERRED_REFERENCE_EXPERIMENT.md
│   │   │   ├── DURABLE_SESSION_EXPERIMENT.md
│   │   │   ├── INDEXEDDB_INSERT_EXPERIMENT.md
│   │   │   ├── LARGE_DOCUMENT_BASELINE_2.8.90.md
│   │   │   ├── LARGE_DOCUMENT_PLAN.md
│   │   │   ├── LARGE_DOCUMENT_STORE_QA.md
│   │   │   ├── LARGE_SELECTION_TRANSACTIONS.md
│   │   │   ├── LUNA_LARGE_DOCUMENT_AUDIT.md
│   │   │   ├── MARKDOWN_PAGE_STREAM.md
│   │   │   ├── README.md
│   │   │   ├── SOL_LARGE_DOCUMENT_DESIGN_FROM_SCRATCH.md
│   │   │   ├── SOL_LARGE_EDITING_FOLLOWUP.md
│   │   │   ├── SOL_LUNA_CODE_REVIEW_2026-12-14.md
│   │   │   ├── SOL_LUNA_HANDOFF_2026-12-14_CANCEL.md
│   │   │   ├── SOL_LUNA_HANDOFF_2026-12-15_ACCEPTANCE_REVIEW.md
│   │   │   ├── SOL_LUNA_HANDOFF_2026-12-15_CODE_REVIEW.md
│   │   │   ├── SOL_LUNA_HANDOFF_2026-12-15_GIGABYTE_QC.md
│   │   │   ├── SOL_LUNA_HANDOFF_2026-12-15_OPEN_PATH.md
│   │   │   ├── SOL_LUNA_HANDOFF_2026-12-15_PERFORMANCE_REVIEW.md
│   │   │   ├── SOL_LUNA_HANDOFF_2026-12-15_READER_SCROLL.md
│   │   │   ├── SOL_LUNA_HANDOFF_2026-12-15_REVIEW.md
│   │   │   ├── SOL_LUNA_HANDOFF_2026-12-15_UNIFIED_LOADING_REVIEW.md
│   │   │   ├── SOL_LUNA_HANDOFF_2026-12-15_VIRTUALIZER_SCALING_REVIEW.md
│   │   │   ├── SOL_LUNA_HANDOFF_2026-12-15_WINDOW_REVIEW.md
│   │   │   ├── SOL_LUNA_HANDOFF_2026-12-16_PRINT_CODE_REVIEW.md
│   │   │   ├── SOL_LUNA_MEMORY_TRIAGE.md
│   │   │   ├── SOL_LUNA_OVERNIGHT_CODE_AUDIT_2026-12-16.md
│   │   │   ├── SOL_MIXED_GFM_MEMORY_FOLLOWUP.md
│   │   │   ├── SOL_TERRA_ARCHITECTURE_REVIEW.md
│   │   │   ├── SOL_TERRA_PRODUCTION_HANDOFF.md
│   │   │   └── UNIFIED_DOCUMENT_ARCHITECTURE.md
│   │   ├── CORE_ENGINE_AUDIT_AND_PLAN_2026-12-17.md
│   │   ├── JSON_VISUAL_EDITOR_PLAN.md
│   │   ├── LARGE_DOCUMENT_CAPACITY_REVIEW.md
│   │   ├── LARGE_DOCUMENT_CAPACITY_SOURCE_INDEX.tsv
│   │   ├── MARKDOWN_EDITOR_PLAN.md
│   │   ├── PROJECT_DESCRIPTION.md
│   │   ├── TEST_RUN_HANDOFF.md
│   │   └── WORKFLOW.md
│   ├── cross-platform-build-environment.md
│   ├── cross-platform-inventory.md
│   ├── CROSS_PLATFORM_PLAN.md
│   ├── desktop-bridge-contract.md
│   ├── GFM_COMPATIBILITY.md
│   ├── linux-distribution-strategy.md
│   ├── linux-release-targets.json
│   ├── LOCALIZATION-RELEASE-CHECKLIST.md
│   ├── LOCALIZATION.md
│   ├── luna-macos-linux-handoff.md
│   ├── luna-release-readiness.md
│   ├── markdown-vision-editing.png
│   ├── markdown-vision-reading.png
│   ├── markdown-vision-recursive.png
│   └── terra-release-gate-review.md
├── native-cpp/               # Windows host
│   ├── build-installer.bat
│   ├── build.bat
│   ├── embed-web-assets.ps1
│   ├── installer-localization.nsh
│   ├── installer.nsi
│   ├── LastOpenDirectory.h
│   ├── MarkdownVision.cpp
│   ├── MarkdownVision.ico
│   ├── MarkdownVision.manifest
│   ├── MarkdownVision.rc
│   ├── PdfJoin.h
│   ├── PreviewHandler.cpp
│   ├── README.md
│   ├── StartupTranslations.h
│   └── WebViewHost.cpp
├── native-tauri/             # macOS and Linux host
│   ├── gen/
│   │   └── schemas/
│   │       ├── acl-manifests.json
│   │       ├── capabilities.json
│   │       ├── desktop-schema.json
│   │       └── windows-schema.json
│   ├── icons/
│   │   ├── icon.icns
│   │   └── icon.png
│   ├── macos-localizations/
│   │   ├── ar.lproj/
│   │   │   └── InfoPlist.strings
│   │   ├── cs.lproj/
│   │   │   └── InfoPlist.strings
│   │   ├── de.lproj/
│   │   │   └── InfoPlist.strings
│   │   ├── en.lproj/
│   │   │   └── InfoPlist.strings
│   │   ├── es.lproj/
│   │   │   └── InfoPlist.strings
│   │   ├── fr.lproj/
│   │   │   └── InfoPlist.strings
│   │   ├── hi.lproj/
│   │   │   └── InfoPlist.strings
│   │   ├── id.lproj/
│   │   │   └── InfoPlist.strings
│   │   ├── it.lproj/
│   │   │   └── InfoPlist.strings
│   │   ├── ja.lproj/
│   │   │   └── InfoPlist.strings
│   │   ├── ko.lproj/
│   │   │   └── InfoPlist.strings
│   │   ├── nl.lproj/
│   │   │   └── InfoPlist.strings
│   │   ├── pl.lproj/
│   │   │   └── InfoPlist.strings
│   │   ├── pt-BR.lproj/
│   │   │   └── InfoPlist.strings
│   │   ├── ru.lproj/
│   │   │   └── InfoPlist.strings
│   │   ├── sv.lproj/
│   │   │   └── InfoPlist.strings
│   │   ├── th.lproj/
│   │   │   └── InfoPlist.strings
│   │   ├── tr.lproj/
│   │   │   └── InfoPlist.strings
│   │   ├── uk.lproj/
│   │   │   └── InfoPlist.strings
│   │   ├── vi.lproj/
│   │   │   └── InfoPlist.strings
│   │   ├── zh-Hans.lproj/
│   │   │   └── InfoPlist.strings
│   │   └── zh-Hant.lproj/
│   │       └── InfoPlist.strings
│   ├── src/
│   │   ├── pdf/
│   │   │   ├── join.rs
│   │   │   ├── mod.rs
│   │   │   └── print.rs
│   │   ├── associations.rs
│   │   ├── document.rs
│   │   ├── image_assets.rs
│   │   ├── main.rs
│   │   ├── preferences.rs
│   │   ├── qa.rs
│   │   └── updater.rs
│   ├── webview-reference/
│   │   ├── src/
│   │   │   └── main.rs
│   │   └── Cargo.toml
│   ├── bridge.js
│   ├── build.rs
│   ├── Cargo.lock
│   ├── Cargo.toml
│   ├── launcher.desktop
│   └── tauri.conf.json
├── native-windows/
│   ├── app.manifest
│   ├── App.xaml
│   ├── App.xaml.cs
│   ├── build-self-contained.ps1
│   ├── build.ps1
│   ├── DocumentReadSession.cs
│   ├── MainWindow.xaml
│   ├── MainWindow.xaml.cs
│   ├── MarkdownVision.Native.csproj
│   ├── NuGet.Config
│   ├── README.md
│   ├── StartupCulture.cs
│   └── StartupTranslations.cs
├── src/
│   ├── electron/
│   │   ├── document-edit-journal.cjs
│   │   ├── document-file.cjs
│   │   ├── document-insert-buffer.cjs
│   │   ├── document-owner-client.cjs
│   │   ├── document-owner.cjs
│   │   ├── document-recovery-copy.cjs
│   │   ├── durable-document-session.cjs
│   │   ├── durable-session-registry.cjs
│   │   ├── main.cjs
│   │   ├── preload.cjs
│   │   └── renderer-failure.cjs
│   ├── prototypes/
│   │   ├── editor-fake-host.js
│   │   ├── editor-recovery.js
│   │   └── editor-session.js
│   └── web/                  # the interface every build shares
│       ├── fonts/
│       │   ├── arboryx/
│       │   │   ├── Arboryx-Bold.ttf
│       │   │   ├── Arboryx-BoldItalic.ttf
│       │   │   ├── Arboryx-Italic.ttf
│       │   │   ├── Arboryx-Regular.ttf
│       │   │   ├── ArboryxMono-Bold.ttf
│       │   │   ├── ArboryxMono-BoldItalic.ttf
│       │   │   ├── ArboryxMono-Italic.ttf
│       │   │   ├── ArboryxMono-Regular.ttf
│       │   │   └── OFL.txt
│       │   └── jaspara/
│       │       ├── Jaspara-Bold.ttf
│       │       ├── Jaspara-BoldItalic.ttf
│       │       ├── Jaspara-Italic.ttf
│       │       ├── Jaspara-Regular.ttf
│       │       ├── JasparaMono-Bold.ttf
│       │       ├── JasparaMono-BoldItalic.ttf
│       │       ├── JasparaMono-Italic.ttf
│       │       ├── JasparaMono-Regular.ttf
│       │       └── OFL.txt
│       ├── vendor/
│       │   ├── highlight-powershell.min.js
│       │   ├── highlight.LICENSE.txt
│       │   ├── highlight.min.js
│       │   ├── markdown-it-footnote.js
│       │   ├── markdown-it-footnote.LICENSE.txt
│       │   ├── markdown-it.js
│       │   └── markdown-it.LICENSE.txt
│       ├── app.js
│       ├── code-highlighting.js
│       ├── document-core.js
│       ├── editor-ui.js
│       ├── index.html
│       ├── indexeddb-insert-buffer.js
│       ├── json-stream.js
│       ├── large-markdown-worker.js
│       ├── markdown-context-index.js
│       ├── markdown-page-reconstruction.js
│       ├── markdown-page-stream.js
│       ├── markdown-rendering.js
│       ├── markdown-scan-index.js
│       ├── open-document-store.js
│       ├── paged-source-editor.js
│       ├── reader-page-virtualizer.js
│       ├── remote-document-store.js
│       ├── rendered-search.js
│       ├── streaming-inline-format.js
│       ├── styles.css
│       ├── table-columns.js
│       ├── visual-regions.js
│       └── word-count.js
├── tests/
│   └── fixtures/
│       ├── torture-source/
│       │   ├── markdown-table-torture-test.md
│       │   ├── markdown-torture-3-structure.md
│       │   ├── markdown-torture-4-inline.md
│       │   ├── markdown-torture-5-tables.md
│       │   └── markdown-torture-6-embedded.md
│       ├── code-language-examples.md
│       ├── markdown-torture-test-2.md
│       ├── markdown-torture-test.md
│       └── Markdown-total-torture-test.md
├── tools/
│   ├── managed-startup-tests/
│   │   ├── ManagedSaveTests.csproj
│   │   ├── ManagedStartupTests.csproj
│   │   ├── Program.cs
│   │   └── SaveAsHostTests.cs
│   ├── qa/
│   │   ├── benchmark-document-string-assembly.cjs
│   │   ├── benchmark-experimental-session.cjs
│   │   ├── benchmark-open-document-store.cjs
│   │   ├── check-markdown-semantic-oracle.cjs
│   │   ├── code-language-check.cjs
│   │   ├── drive-tauri.sh
│   │   ├── driver-commands.cjs
│   │   ├── driver-features.cjs
│   │   ├── editor-format-parity-check.cjs
│   │   ├── editor-handoff-check.cjs
│   │   ├── editor-reference-link-check.cjs
│   │   ├── electron-benchmark-indexeddb-inserts.cjs
│   │   ├── electron-edit-journal.cjs
│   │   ├── electron-experimental-external-owner.cjs
│   │   ├── electron-experimental-owner-crash.cjs
│   │   ├── electron-indexeddb-inserts.cjs
│   │   ├── experimental-durable-session.cjs
│   │   ├── experimental-edit-journal.cjs
│   │   ├── experimental-file-inserts.cjs
│   │   ├── experimental-owned-source-editor.cjs
│   │   ├── experimental-owner-client.cjs
│   │   ├── experimental-recovery-copy.cjs
│   │   ├── experimental-session-owner.cjs
│   │   ├── gfm-reader-audit.cjs
│   │   ├── gfm-visual-roundtrip.cjs
│   │   ├── host-tauri.cjs
│   │   ├── large-document-100mb-ui-check.cjs
│   │   ├── long-blocks-check.cjs
│   │   ├── long-visual-check.cjs
│   │   ├── machine-speed.cjs
│   │   ├── markdown-worker.cjs
│   │   ├── native-cpp-large-document.cjs
│   │   ├── native-document-test-preload.cjs
│   │   ├── native-json-check.cjs
│   │   ├── pdf-structure.cjs
│   │   ├── run-annotated.sh
│   │   ├── run-durable-real-app.cjs
│   │   ├── run-electron-experimental-owner-crash.cjs
│   │   ├── run-electron-indexeddb-inserts.cjs
│   │   ├── run-large-document-100mb-ui-check.cjs
│   │   ├── run-tests.cjs
│   │   ├── survey-visual-qa.cjs
│   │   ├── table-columns-check.cjs
│   │   ├── table-visual-qa.cjs
│   │   ├── table-width-check.cjs
│   │   ├── test-code-language-detection.cjs
│   │   ├── test-document-core.cjs
│   │   ├── test-document-owner-process.cjs
│   │   ├── test-durable-real-app.cjs
│   │   ├── test-durable-session-registry.cjs
│   │   ├── test-edit-journal.cjs
│   │   ├── test-electron-renderer-failure.cjs
│   │   ├── test-electron-stream-save.cjs
│   │   ├── test-experimental-durable-session.cjs
│   │   ├── test-experimental-owner.cjs
│   │   ├── test-file-insert-storage.cjs
│   │   ├── test-json-stream.cjs
│   │   ├── test-markdown-context-index.cjs
│   │   ├── test-markdown-page-index.cjs
│   │   ├── test-markdown-page-reconstruction.cjs
│   │   ├── test-markdown-page-stream.cjs
│   │   ├── test-markdown-scan-index.cjs
│   │   ├── test-open-document-session-cleanup.cjs
│   │   ├── test-open-document-store.cjs
│   │   ├── test-packaged-app.cjs
│   │   ├── test-packaged-document-owner.cjs
│   │   ├── test-paged-source-editor.cjs
│   │   ├── test-pdf-join.cjs
│   │   ├── test-real-gigabyte-document-store.cjs
│   │   ├── test-rendered-search.cjs
│   │   ├── test-safe-console.cjs
│   │   ├── test-streaming-inline-format.cjs
│   │   ├── test-table-columns.cjs
│   │   ├── test-word-count.cjs
│   │   ├── test-wpf-inline-save-bridge.cjs
│   │   ├── torture2-visual-qa.cjs
│   │   ├── visual-after-edits-check.cjs
│   │   ├── visual-editing-check.cjs
│   │   └── windows-pdf-pages.ps1
│   ├── audit-gfm-spec.cjs
│   ├── build-installer.ps1
│   ├── capture-readme.cjs
│   ├── check-cross-platform-metadata.cjs
│   ├── check-desktop-bridge-fixture.cjs
│   ├── check-installer-associations.cjs
│   ├── check-linux-appimage-launch.sh
│   ├── check-linux-appimage-metadata.sh
│   ├── check-linux-desktop-duplicates.cjs
│   ├── check-linux-desktop.sh
│   ├── check-linux-lifecycle.sh
│   ├── check-linux-package.sh
│   ├── check-linux-release-map.cjs
│   ├── check-native-dialog-labels.cjs
│   ├── check-native-error-localization.cjs
│   ├── check-tauri-mac.sh
│   ├── check-web-asset-lists.cjs
│   ├── desktop-bridge-fixture.cjs
│   ├── electron-builder.json
│   ├── export-localization.cjs
│   ├── generate-large-document.cjs
│   ├── harness-page-helpers.cjs
│   ├── patch-vendor-markdown-it.cjs
│   ├── renderer-ui-harness.cjs
│   ├── run-gfm-browser-audits.cjs
│   ├── run-renderer-ui-harness.cjs
│   ├── safe-console.cjs
│   ├── stage-tauri.cjs
│   ├── test-document-file.cjs
│   ├── test-gfm-rendering.cjs
│   ├── test-last-open-directory.cpp
│   ├── test-linux-desktop-duplicates.cjs
│   ├── test-localization-generation.cjs
│   ├── test-pdf-join.cpp
│   ├── test-startup-translations.cpp
│   ├── test-tauri-open-queue.cjs
│   ├── update-arboryx-center-joins.py
│   └── windows-tauri-env.ps1
├── .gitignore
├── LICENSE
├── markdown-vision.md
├── package-lock.json
├── package.json
├── README.md
├── release-feed.json
├── RELEASE-NOTES-3.0.4.md
├── RELEASE-NOTES-3.0.5.md
└── THIRD-PARTY-LICENSES.md
```

#### Automatic language detection

This unlabeled code block lets Markdown Vision choose a language. Automatic detection can leave ambiguous examples uncolored; the language menu can always be used to choose one.

```
earth = 'Earth'
pluto_is_a_planet = False

def greet_planets(earth, include_pluto):
    planets = ['Mercury', 'Venus', earth, 'Mars', 'Jupiter', 'Saturn', 'Uranus', 'Neptune']
    if include_pluto:
        planets.append('Pluto')
    for planet in planets:
        if planet == earth:
            print('Hello, world!')

greet_planets(earth, pluto_is_a_planet)
```


#### Fenced code

````python
print("A nested fence follows")
```
print("The shorter fence is code")
````

~~~powershell
Write-Output "Literal <tag> and | pipe"
~~~

#### Code and box drawing

```
┌───────────────────────────┐
│ int main(void) {          │
│   return 0; // 0O 1lI %   │
│ }                         │
└───────────────────────────┘
╔═══╦═══╗ ├──┼──┤ ░▒▓█ ▀▄
x => y != z && w % @ {[()]}
```

The last fence is intentionally unclosed; all following lines belong to its code body.

~~~~text
An unclosed code block contains **literal asterisks**.
~~~
The shorter fence above is literal.
