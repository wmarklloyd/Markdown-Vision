const root = document.documentElement;
const $ = (selector) => document.querySelector(selector);
const QA_RENDERER_CHUNK_SIZES = new Set([128 * 1024, 256 * 1024]);
const requestedQaRendererChunkSize = window.markdownVisionNativeCheck?.largeDocumentQaHarness === true
  ? Number(new URLSearchParams(window.location.search).get('mvQaRendererChunkChars')) : 0;
const LARGE_MARKDOWN_STREAM_CHARS = QA_RENDERER_CHUNK_SIZES.has(requestedQaRendererChunkSize)
  ? requestedQaRendererChunkSize : 256 * 1024;
if (window.markdownVisionNativeCheck?.largeDocumentQaHarness === true) {
  window.__nativeSectionMetricProfile = { calls: 0, selfMs: 0, computedStyleCalls: 0,
    computedStyleMs: 0, widthReads: 0, widthReadMs: 0, nodesVisited: 0 };
}
const BROWSER_FILE_CHUNK_BYTES = 256 * 1024;
// Source characters per Reader page when the scan index cuts pages. A page is
// the unit the Reader mounts, rebuilds and drops while scrolling, so it is
// sized to a few screens rather than to the transport chunk.
const READER_PAGE_CHARS = 64 * 1024;
const BROWSER_SAVE_FALLBACK_LIMIT_BYTES = 32 * 1024 * 1024;
const MAX_LEGACY_MARKDOWN_FALLBACK_CHARS = 16 * 1024 * 1024;

function applyShortcutLabels(platform = navigator.platform, userAgent = navigator.userAgent) {
  const mac = /Mac|iPhone|iPad/i.test(`${platform} ${userAgent}`);
  const modifier = mac ? '⌘' : 'Ctrl';
  document.querySelectorAll('[title]').forEach((element) => {
    element.title = element.title.replace(/(?:Ctrl|⌘)\+/g, `${modifier}+`)
      .replace(/(?:Alt|⌥)\+Enter/g, `${mac ? '⌥' : 'Alt'}+Enter`);
  });
  return modifier;
}
const elements = {
  openButton: $('#openButton'),
  fileInput: $('#fileInput'),
  printButton: $('#printButton'),
  printStatus: $('#printStatus'),
  printStatusLabel: $('#printStatusLabel'),
  printProgress: $('#printProgress'),
  cancelPrint: $('#cancelPrint'),
  documentOpenStatus: $('#documentOpenStatus'),
  documentOpenLabel: $('#documentOpenLabel'),
  documentOpenProgress: $('#documentOpenProgress'),
  printDocument: $('#printDocument'),
  searchButton: $('#searchButton'),
  searchPanel: $('#searchPanel'),
  searchInput: $('#searchInput'),
  searchCount: $('#searchCount'),
  previousSearchMatch: $('#previousSearchMatch'),
  nextSearchMatch: $('#nextSearchMatch'),
  closeSearch: $('#closeSearch'),
  settingsButton: $('#settingsButton'),
  settingsPanel: $('#settingsPanel'),
  closeSettings: $('#closeSettings'),
  themeButton: $('#themeButton'),
  fontInput: $('#fontInput'),
  fontSuggestions: $('#fontSuggestions'),
  fontStatus: $('#fontStatus'),
  monoFontInput: $('#monoFontInput'),
  monoFontSuggestions: $('#monoFontSuggestions'),
  monoFontStatus: $('#monoFontStatus'),
  fontSize: $('#fontSize'),
  autoFontSize: $('#autoFontSize'),
  fontSizeOutput: $('#fontSizeOutput'),
  lineHeight: $('#lineHeight'),
  lineHeightOutput: $('#lineHeightOutput'),
  readingWidth: $('#readingWidth'),
  autoReadingWidth: $('#autoReadingWidth'),
  readingWidthOutput: $('#readingWidthOutput'),
  readerShell: $('#readerShell'),
  markdownOutput: $('#markdownOutput'),
  fileName: $('#fileName')
};

// Marks when the Reader first shows content after startup, measured from the
// page's own start so host process launch time is reported separately.
if (typeof MutationObserver === 'function' && elements.markdownOutput) {
  new MutationObserver((_records, observer) => {
    if (!elements.markdownOutput.firstChild || !elements.markdownOutput.textContent.trim()) return;
    observer.disconnect();
    performance.mark('markdownvision:first-content');
  }).observe(elements.markdownOutput, { childList: true });
}

// The query parameter lets the renderer harness exercise each translation.
const counterPreview = new URLSearchParams(window.location.search).get('previewLocale');
// BEGIN GENERATED LOCALE PREVIEW
const previewMessages = {
  "ar": {"searchText":"بحث في النص","searchPanel":"البحث في النص","words":"عدد الكلمات: {count}","search":"عدد نتائج البحث: {count}","sourceOnly":"في Markdown فقط","visualOnly":"في المحرر المرئي فقط","previousMatch":"نتيجة البحث السابقة","nextMatch":"نتيجة البحث التالية","closeSearch":"إغلاق البحث","fixedFonts":"عدد الخطوط المتاحة ذات العرض الثابت: {count}","proportionalFonts":"عدد الخطوط المتاحة ذات العرض المتغير: {count}","fontMatches":"عرض نتائج البحث عن «{query}»: {count}","noFixedFonts":"لا توجد خطوط ذات عرض ثابت تتطابق مع «{query}».","noProportionalFonts":"لا توجد خطوط ذات عرض متغير تتطابق مع «{query}».","fontLoading":"جارٍ تحميل الخطوط المثبتة…","fontName":"أدخل اسم أي خط مثبت.","position":"{current} من {total}","scopedPosition":"{current} من {total} · {scope}","settings":"الإعدادات","closeSettings":"إغلاق الإعدادات","proportionalFont":"الخط ذو العرض المتغير","fixedFont":"الخط ذو العرض الثابت","proportionalHint":"اكتب اسم الخط أو اختر خطًا مثبتًا.","fixedHint":"يُستخدم للشيفرة والنصوص الأخرى ذات العرض الثابت.","textSize":"حجم النص","automaticTextSize":"حجم النص التلقائي","automatic":"تلقائي","lineSpacing":"تباعد الأسطر","pageWidth":"حد عرض الصفحة","automaticPageWidth":"عرض الصفحة التلقائي","cursor":"السطر {line}، العمود {column}","saving":"جارٍ الحفظ…","unsaved":"غير محفوظ","saved":"تم الحفظ","sizePx":"{size} بكسل","ui":{"The isolated Print renderer stopped unexpectedly. Your document remains open.":"توقّف عارض الطباعة المعزول على نحو غير متوقع. لا يزال المستند مفتوحًا.","Markdown formatting":"تنسيق Markdown","Undo":"تراجع","Redo":"إعادة","Bold (Ctrl+B)":"غامق (Ctrl+B)","Bold":"غامق","Italic (Ctrl+I)":"مائل (Ctrl+I)","Italic":"مائل","Strikethrough":"يتوسطه خط","Cycle heading level (H1–H6, then normal text)":"تغيير مستوى العنوان بالتتابع (H1–H6، ثم النص العادي)","Cycle heading level":"تغيير مستوى العنوان بالتتابع","Bulleted list":"قائمة نقطية","Task list":"قائمة المهام","Numbered list":"قائمة مرقمة","Quote":"اقتباس","Inline code":"تعليمات برمجية مضمنة","Code block":"كتلة التعليمات البرمجية","Link":"رابط","Insert table":"إدراج جدول","Insert picture":"إدراج صورة","Superscript":"مرتفع","Subscript":"منخفض","Underline":"تسطير","Spoiler":"نص مخفي","Insert video":"إدراج فيديو","Highlight":"تمييز","Horizontal rule":"خط أفقي","Note":"ملاحظة","Tip":"نصيحة","Important":"مهم","Warning":"تحذير","Caution":"تنبيه","Insert alert":"إدراج تنبيه","Edit Markdown":"تحرير Markdown","Return to reader":"العودة إلى وضع القراءة","New Markdown file (Ctrl+N)":"ملف Markdown جديد (Ctrl+N)","New Markdown file":"ملف Markdown جديد","Open Markdown file":"افتح ملف Markdown","Print (Ctrl+P)":"طباعة (Ctrl+P)","Print document":"طباعة الوثيقة","Switch to dark mode":"التبديل إلى الوضع المظلم","Switch to light mode":"التبديل إلى المظهر الفاتح","About Markdown Vision":"حول Markdown Vision","Markdown editor":"محرر Markdown","Editor view":"عرض المحرر","Markdown":"Markdown","Markdown left, Visual right":"Markdown على اليسار، والمحرر المرئي على اليمين","Split ↔":"تقسيم ↔","Visual above Markdown":"المحرر المرئي أعلى Markdown","Split ↕":"تقسيم ↕","Visual":"المحرر المرئي","Save (Ctrl+S)":"حفظ (Ctrl+S)","Save":"حفظ","Save As (Ctrl+Shift+S)":"حفظ باسم (Ctrl+Shift+S)","Save As…":"حفظ باسم…","Markdown source":"مصدر Markdown","Visual editor":"المحرر المرئي","Visual editing restriction":"تقييد التحرير المرئي","Edit in Markdown":"تحرير في Markdown","Dismiss":"إغلاق الإشعار","Markdown pane width":"عرض لوحة Markdown","Visual pane height":"ارتفاع لوحة المحرر المرئي","{percent}% Markdown":"{percent}% Markdown","{percent}% Visual":"{percent}% المحرر المرئي","Save your changes?":"هل تريد حفظ تغييراتك؟","Save your current document before creating a new file.":"احفظ المستند الحالي قبل إنشاء ملف جديد.","Cancel":"إلغاء","Discard changes":"تجاهل التغييرات","Could not save the draft. Your edits are still open.":"تعذر حفظ المسودة. لا تزال تغييراتك في المحرر.","Copy code":"نسخ التعليمات البرمجية","Code copied":"تم نسخ التعليمات البرمجية","Could not copy code":"تعذر نسخ التعليمات البرمجية","Code language":"لغة الشيفرة","No language":"بلا لغة","Automatic":"تلقائي","Could not open the print dialog.":"لا يمكن فتح مربع حوار الطباعة.","{name} (part {part} of {count})":"{name} (الجزء {part} من {count})","Whole document as a PDF file":"المستند بأكمله كملف PDF","Save as PDF":"حفظ بتنسيق PDF","Could not save the PDF file.":"تعذّر حفظ ملف PDF.","Longer than {count} pages. Choose a shorter part, or save the whole document as a PDF file.":"أطول من {count} صفحة. اختر جزءًا أقصر، أو احفظ المستند بأكمله كملف PDF.","Print":"طباعة","What to print":"ما الذي تريد طباعته","Whole document":"المستند بأكمله","Current section":"القسم الحالي","From the current section through":"من القسم الحالي حتى","Estimated pages: {count}":"عدد الصفحات المقدّر: {count}","Finding sections…":"جارٍ البحث عن الأقسام…","Longer than {count} pages. Choose a shorter part.":"أطول من {count} صفحة. اختر جزءًا أقصر.","From the current position":"من الموضع الحالي","As much as fits in {count} pages":"ما يتسع في {count} صفحة","Back to footnote reference":"العودة إلى موضع الحاشية","Loading document…":"جارٍ تحميل المستند…","Formatting is disabled because Markdown structure is uncertain in this source range.":"تم تعطيل التنسيق لأن بنية Markdown غير مؤكدة في هذا النطاق من المصدر.","Loading stopped. This preview is incomplete.":"توقف التحميل. هذه المعاينة غير مكتملة.","Search could not be completed.":"تعذر إكمال البحث.","© 2026 Mark Lloyd":"© 2026 Mark Lloyd","GNU GPLv3 license":"رخصة GNU GPLv3","Version {version}":"الإصدار {version}","Latest version: checking…":"أحدث إصدار: جاري التحقق…","Latest version: {version}":"أحدث إصدار: {version}","Latest compatible version: {version}":"أحدث إصدار متوافق: {version}","Update":"تحديث","Check for updates":"التحقق من وجود تحديثات","Restart Markdown Vision":"أعد تشغيل Markdown Vision","Unsupported architecture":"بنية غير مدعومة","Unsupported platform":"منصة غير مدعومة","Installer verification is unavailable":"يتعذر التحقق من سلامة حزمة التثبيت.","Upgrade Markdown Vision":"ترقية Markdown Vision","Download macOS update":"تنزيل تحديث macOS","Download Linux update":"تنزيل تحديث Linux","Release check failed":"تعذر التحقق من الإصدار","Downloading and verifying the update. You may be asked to authenticate.":"جارٍ تنزيل التحديث والتحقق منه. قد يُطلب منك تأكيد هويتك.","Update installed. Restart to use the new version.":"تم تثبيت التحديث. أعد التشغيل لاستخدام الإصدار الجديد.","Update failed: {error}":"فشل التحديث: {error}","Would you like Markdown Vision to open Markdown files by default?":"هل تريد أن يفتح Markdown Vision ملفات Markdown افتراضيًا؟","Could not set Markdown Vision as the default Markdown app.":"تعذر تعيين Markdown Vision كتطبيق Markdown الافتراضي.","Download and run the Markdown Vision installer? Save any open documents first. Setup may ask to close Markdown Vision.":"هل تريد تنزيل برنامج التثبيت Markdown Vision وتشغيله؟ احفظ أي مستندات مفتوحة أولاً. قد يطلب برنامج الإعداد إغلاق Markdown Vision.","Downloading and verifying update…":"جارٍ التنزيل والتحقق من التحديث…","Installer started.":"بدأ برنامج التثبيت.","Could not download, verify, or start the installer. Please try again.":"تعذر تنزيل برنامج التثبيت أو التحقق منه أو بدء تشغيله. يرجى المحاولة مرة أخرى.","Text":"نص","Discard unsaved changes and restart?":"هل تريد تجاهل التغييرات غير المحفوظة وإعادة التشغيل؟","Could not restart: {error}":"تعذر إعادة التشغيل: {error}","Discard your unsaved changes and open another document?":"هل تريد تجاهل التغييرات غير المحفوظة وفتح مستند آخر؟","Recover unsaved changes?":"هل تريد استرداد التغييرات غير المحفوظة؟","Markdown Vision closed before your changes to {name} were saved.":"أُغلق Markdown Vision قبل حفظ تغييراتك على {name}.","Recover":"استرداد","The unsaved changes could not be recovered.":"تعذّر استرداد التغييرات غير المحفوظة.","The unsaved changes could not be recovered because the file changed after they were made.":"تعذّر استرداد التغييرات غير المحفوظة لأن الملف تغيّر بعد إجرائها.","The unsaved changes could not be recovered because the file could not be opened.":"تعذّر استرداد التغييرات غير المحفوظة لأنه تعذّر فتح الملف.","Go to JSON issue":"انتقل إلى موضع المشكلة في JSON","Format JSON":"نسّق JSON","Valid JSON":"JSON صالح","Invalid JSON at line {line}, column {column}.":"JSON غير صالح عند السطر {line}، العمود {column}.","Duplicate JSON key at line {line}, column {column}.":"مفتاح JSON مكرر عند السطر {line}، العمود {column}.","JSON block is too large to check.":"كتلة JSON كبيرة جدًا للتحقق منها.","JSON block is too large to format.":"كتلة JSON كبيرة جدًا لتنسيقها.","Update text":"تحديث النص","Keep unchanged":"إبقاء دون تغيير","Previous section":"القسم السابق","Next section":"القسم التالي","{count} word":"عدد الكلمات: {count}","{count} words":"عدد الكلمات: {count}","Approximate word count: {count}":"عدد الكلمات التقريبي: {count}","Line {line}, column {column}":"السطر {line}، العمود {column}","Untitled.md":"بلا عنوان.md","Double-click or press Alt+Enter to edit this item":"انقر نقرًا مزدوجًا أو اضغط على Alt+Enter لتحرير هذا العنصر","Saving…":"جارٍ الحفظ…","Unsaved":"غير محفوظ","Saved":"تم الحفظ","Embedded content":"المحتوى المضمن","Edit table source":"تحرير مصدر الجدول","Select a cell to edit it or change the table. Press Alt+Enter while typing.":"حدد خلية لتحريرها أو تغيير الجدول. اضغط على Alt+Enter أثناء الكتابة.","This block contains formatting that needs to be edited in Markdown.":"تحتوي هذه الكتلة على التنسيق الذي يجب تحريره في Markdown.","Code contents":"محتويات الكود","Type directly to edit this indented code block.":"اكتب مباشرةً في كتلة التعليمات البرمجية ذات المسافة البادئة هذه لتحريرها.","Type directly in the code block to edit its contents. Use Markdown to edit the lines that mark where it starts and ends.":"اكتب مباشرة في مقطع التعليمات البرمجية لتحرير محتوياته. استخدم Markdown لتحرير الأسطر التي تحدد مكان البداية والنهاية.","Use Edit item to change the text. To change the nesting, edit the list in Markdown.":"استخدم «تحرير عنصر القائمة» لتغيير النص. لتغيير تداخل العناصر، حرّر القائمة في Markdown.","Use Edit item or the checkboxes to change this list.":"لتغيير القائمة، استخدم «تحرير عنصر القائمة» أو مربعات الاختيار.","Edit list item text":"تحرير نص عنصر القائمة","Edit item text directly. Edit the list structure in Markdown.":"تحرير نص العنصر مباشرة. قم بتحرير بنية القائمة في Markdown.","Task":"المهمة","Edit item":"تحرير عنصر القائمة","List options":"خيارات القائمة","This table needs to be edited in Markdown.":"يحتاج هذا الجدول إلى التحرير في Markdown.","Add text to this empty cell":"أضف نصًا إلى هذه الخلية الفارغة","Edit this cell in Markdown":"قم بتحرير هذه الخلية في Markdown","Edit table cell":"تحرير خلية الجدول","Select a cell to edit it. You can edit the underlying table in Markdown.":"حدد خلية لتحريرها. يمكنك تحرير الجدول الأساسي في Markdown.","This cell contains HTML. Edit this cell in Markdown.":"تحتوي هذه الخلية على HTML. قم بتحرير هذه الخلية في Markdown.","This cell uses Markdown references. Edit this cell in Markdown.":"تستخدم هذه الخلية مراجع Markdown. قم بتحرير هذه الخلية في Markdown.","Type to edit this cell. Press Alt+Enter for table options.":"اكتب لتحرير هذه الخلية. اضغط على Alt+Enter للحصول على خيارات الجدول.","Type directly in plain cells. Use table options or edit the Markdown for more complex content.":"اكتب مباشرة في الخلايا التي تحتوي على نص عادي فقط. للمحتوى الأكثر تعقيدًا، استخدم خيارات الجدول أو حرّر Markdown.","Table options":"خيارات الجدول","Edit note":"تحرير الملاحظة","Use Edit note to change supported footnote text.":"استخدم «تحرير الملاحظة» لتغيير نص الحاشية السفلية القابل للتحرير.","This layout uses HTML. Edit it in Markdown.":"يستخدم هذا التخطيط HTML. حرّره في Markdown.","Edit inline code":"تحرير التعليمات البرمجية المضمنة","Edit list structure in Markdown":"تحرير بنية القائمة في Markdown","Edit the plain list text directly. Edit the list structure in Markdown.":"تحرير نص القائمة العادي مباشرة. قم بتحرير بنية القائمة في Markdown.","Edit code in table cell":"تحرير التعليمات البرمجية في خلية الجدول","Edit table cell text":"تحرير نص خلية الجدول","Edit preformatted text":"تحرير النص المنسق مسبقا","Edit disclosure title":"تعديل عنوان القسم القابل للتوسيع","Edit text":"تحرير النص","Type in the cell text. Press Alt+Enter for cell options.":"اكتب نص الخلية. اضغط على Alt+Enter للحصول على خيارات الخلية.","Edit the text directly. Edit the surrounding structure in Markdown.":"تحرير النص مباشرة. قم بتحرير البنية المحيطة في Markdown.","Edit structure in Markdown":"تحرير الهيكل في Markdown","Edit quoted text":"تحرير النص المقتبس","Edit the plain text directly. Edit the quote structure in Markdown.":"عدّل النص العادي مباشرةً. عدّل بنية الاقتباس في Markdown.","Edit heading text":"تحرير نص العنوان","Edit the heading text directly. Edit the heading style in Markdown.":"تحرير نص العنوان مباشرة. قم بتحرير نمط العنوان في Markdown.","Heading style":"أسلوب العنوان","Edit this item in Markdown":"قم بتحرير هذا العنصر في Markdown","Markdown only":"في Markdown فقط","Visual only":"في المحرر المرئي فقط","Action":"الإجراء","Apply":"تطبيق","The Markdown changed. Reopen this editor to try again.":"تم تغيير Markdown. أعد فتح هذا المحرر للمحاولة مرة أخرى.","Edit list item":"تحرير عنصر القائمة","Item text (Markdown)":"نص العنصر (Markdown)","New item":"عنصر قائمة جديد","Enter item text or choose Remove item.":"أدخل نص عنصر القائمة أو اختر «حذف العنصر».","Enter item text.":"أدخل نص العنصر.","Add item below":"أضف العنصر أدناه","Remove item":"حذف العنصر","Remove image":"إزالة الصورة","Indent under previous item":"مسافة بادئة تحت العنصر السابق","Outdent item":"تقليل المسافة البادئة للعنصر","This item has no parent to outdent from.":"لا يوجد عنصر أعلى لهذا العنصر، لذا لا يمكن تقليل المسافة البادئة.","Heading":"عنوان","Edit footnote":"تحرير الحاشية السفلية","Note text":"نص الحاشية","Enter the note text on one line.":"أدخل نص الملاحظة على سطر واحد.","Cell text":"نص الخلية","Add row below":"إضافة صف أدناه","Add column after":"إضافة عمود بعد العمود الحالي","New column":"عمود جديد","Remove row":"إزالة الصف","Remove column":"إزالة العمود","Align column left":"محاذاة العمود إلى اليسار","Center column":"توسيط محتوى العمود","Align column right":"محاذاة العمود إلى اليمين","Cell text (Markdown)":"نص الخلية (Markdown)","Close inline code before adding a line break.":"أغلق التعليمات البرمجية المضمنة قبل إضافة فاصل أسطر.","This cell text would change the table structure. Add a space before the separator in Markdown.":"سيؤدي نص الخلية هذا إلى تغيير بنية الجدول. أضف مسافة قبل الفاصل في Markdown.","Alt text":"نص بديل","Link text (Markdown)":"نص الارتباط (Markdown)","Image URL":"عنوان URL للصورة","Link URL":"عنوان URL للرابط","URL":"عنوان URL","Edit linked image":"تحرير الصورة المرتبطة","Edit image":"تحرير الصورة","Video URL":"عنوان URL للفيديو","Invalid video URL.":"عنوان URL للفيديو غير صالح.","Watch on YouTube":"المشاهدة على YouTube","Edit link":"تعديل الرابط","Enter text without a closing bracket.":"أدخل نصًا بدون قوس إغلاق.","Enter an HTTP or HTTPS URL without spaces or parentheses.":"أدخل عنوان URL HTTP أو HTTPS بدون مسافات أو أقواس.","Number of columns (2–8)":"عدد الأعمدة (2-8)","Header {number}":"رأس العمود {number}","Cell":"خلية","Open…":"فتح…","New":"جديد","Print…":"طباعة…","Close":"إغلاق","File":"ملف","About Markdown Vision…":"حول Markdown Vision…","Quit Markdown Vision":"قم بإنهاء Markdown Vision","Quit":"إنهاء","Help":"مساعدة","Could not enumerate system fonts":"تعذر الحصول على قائمة خطوط النظام","No system fonts found":"لم يتم العثور على خطوط النظام","Could not open document":"لا يمكن فتح المستند","The document could not be opened. Your current changes are still available. {message}":"لا يمكن فتح المستند. التغييرات الحالية لا تزال متاحة. {message}","Discard your unsaved changes and close Markdown Vision?":"هل تريد تجاهل التغييرات غير المحفوظة وإغلاق Markdown Vision؟","Discard your unsaved changes and quit Markdown Vision?":"هل تريد تجاهل التغييرات غير المحفوظة والخروج من Markdown Vision؟","Unknown confirmation request":"طلب تأكيد غير معروف","Keep editing":"استمر في التحرير","Discard":"تجاهل","Unsaved changes":"التغييرات غير المحفوظة","The document is no longer open. Use Save As.":"المستند لم يعد مفتوحاً. استخدم حفظ باسم.","This file has mixed line endings or invalid UTF-8. Use Save As.":"يحتوي هذا الملف على نهايات أسطر مختلطة أو ترميز UTF-8 غير صالح. استخدم «حفظ باسم».","Saving through a symbolic link is not supported. Use Save As.":"الحفظ من خلال رابط رمزي غير مدعوم. استخدم حفظ باسم.","Invalid destination":"وجهة غير صالحة","The destination changed on disk. Use Save As to preserve your edits.":"تغير الملف المستهدف على القرص. استخدم «حفظ باسم» للحفاظ على تعديلاتك.","The update process failed.":"فشلت عملية التحديث.","Could not restore the open document.":"لا يمكن استعادة المستند المفتوح.","Could not restart Markdown Vision.":"تعذر إعادة تشغيل Markdown Vision.","Restart is not available on this platform.":"إعادة التشغيل غير متوفرة على هذا النظام الأساسي.","The update information is invalid.":"معلومات التحديث غير صالحة.","Automatic updates require an installed DEB or RPM package.":"تتطلب التحديثات التلقائية تثبيت حزمة DEB أو RPM.","This architecture is not supported.":"هذه البنية غير مدعومة.","Could not identify the Linux distribution.":"تعذر التعرف على توزيع Linux.","The RPM package manager is unavailable.":"مدير حزمة RPM غير متوفر.","Markdown Vision is not installed as a compatible RPM package.":"لم يتم تثبيت Markdown Vision كحزمة RPM متوافقة.","This update is not newer than the installed package.":"هذا التحديث ليس أحدث من الحزمة المثبتة.","The Debian package manager is unavailable.":"مدير حزم دبيان غير متوفر.","Markdown Vision is not installed as a DEB package.":"لم يتم تثبيت Markdown Vision كحزمة DEB.","Could not determine the installed version.":"لا يمكن تحديد الإصدار المثبت.","Could not compare package versions.":"لا يمكن مقارنة إصدارات الحزمة.","Could not create a temporary download folder.":"لا يمكن إنشاء مجلد تنزيل مؤقت.","Could not start the download.":"تعذر بدء التنزيل.","The update could not be downloaded.":"لا يمكن تنزيل التحديث.","Could not verify the update.":"تعذر التحقق من التحديث.","The downloaded update failed verification.":"فشل التحقق من التحديث الذي تم تنزيله.","Could not inspect the update package.":"لا يمكن فحص حزمة التحديث.","The downloaded package has unexpected metadata.":"تحتوي الحزمة التي تم تنزيلها على بيانات تعريف غير متوقعة.","Version":"الإصدار","Could not start the system installer.":"تعذر بدء تشغيل مثبت النظام.","Installation was cancelled or failed. Please try again.":"أُلغيت عملية التثبيت أو فشلت. يرجى المحاولة مرة أخرى.","Could not verify the installed update.":"تعذر التحقق من التحديث المثبت.","The installer did not update Markdown Vision to the expected version.":"لم يقم المثبت بتحديث Markdown Vision إلى الإصدار المتوقع.","Automatic DEB updates are only available on Linux.":"تتوفر تحديثات DEB التلقائية فقط على Linux.","Markdown Vision Native":"Markdown Vision Native","Markdown Vision could not read this file.":"Markdown Vision لم يتمكن من قراءة هذا الملف.","Markdown files":"ملفات Markdown","Text files":"ملفات نصية","All files":"جميع الملفات","Save Markdown file":"احفظ ملف Markdown","This document is no longer open. Reopen the file or use Save As.":"هذه الوثيقة لم تعد مفتوحة. أعد فتح الملف أو استخدم حفظ باسم.","Use Save As to create a UTF-8 copy of this file.":"استخدم \"حفظ باسم\" لإنشاء نسخة UTF-8 من هذا الملف.","This file uses mixed line endings. Use Save As to create a copy with consistent line endings.":"يستخدم هذا الملف نهايات أسطر مختلفة. استخدم «حفظ باسم» لإنشاء نسخة ذات نهايات أسطر موحّدة.","Windows could not open the Save As dialog.":"تعذر على Windows فتح مربع الحوار \"حفظ باسم\".","The draft could not be encoded as UTF-8.":"لا يمكن ترميز المسودة كـ UTF-8.","Windows could not read the selected destination.":"Windows لم يتمكن من قراءة الوجهة المحددة.","The file changed on disk or is unavailable. Use Save As to keep your edits in a separate copy.":"تم تغيير الملف على القرص أو أنه غير متوفر. استخدم \"حفظ باسم\" للاحتفاظ بتعديلاتك في نسخة منفصلة.","Windows could not save the file. Check that the file is writable, or use Save As.":"تعذر على Windows حفظ الملف. تأكد من أن الملف قابل للكتابة، أو استخدم حفظ باسم.","Windows could not restore the original file during the save. The original is at {path}.":"تعذر على Windows استعادة الملف الأصلي أثناء الحفظ. الأصل موجود في {path}.","The save request could not be completed.":"لا يمكن إكمال طلب الحفظ.","Markdown Vision could not prepare its application files in your local app data folder.":"تعذر على Markdown Vision إعداد ملفات التطبيق الخاصة به في مجلد بيانات التطبيق المحلي لديك.","Microsoft Edge WebView2 Runtime is required.":"مطلوب مكوّن Microsoft Edge WebView2 Runtime.","Markdown Vision could not start. {error}":"تعذر بدء تشغيل Markdown Vision. {error}","Unknown native method: {method}":"طريقة أصلية غير معروفة: {method}","Heading {level}":"عنوان {level}","Remove link":"إزالة الرابط","link text":"نص الرابط"}},
  "zh-hans": {"searchText":"搜索文本","searchPanel":"文本搜索","words":"{count} 个词","search":"{count}个搜索结果","sourceOnly":"仅 Markdown","visualOnly":"仅可视化编辑器","previousMatch":"上一个搜索结果","nextMatch":"下一个搜索结果","closeSearch":"关闭搜索","fixedFonts":"可用的等宽字体：{count}","proportionalFonts":"可用的比例字体：{count}","fontMatches":"“{query}”的搜索结果：{count}","noFixedFonts":"没有与“{query}”匹配的等宽字体。","noProportionalFonts":"没有与“{query}”匹配的比例字体。","fontLoading":"正在加载已安装的字体…","fontName":"输入任何已安装字体的名称。","position":"第 {current} 个，共 {total} 个","scopedPosition":"第 {current} 个，共 {total} 个 · {scope}","settings":"设置","closeSettings":"关闭设置","proportionalFont":"比例字体","fixedFont":"等宽字体","proportionalHint":"输入字体名称或选择已安装的字体。","fixedHint":"用于代码和其他等宽文本。","textSize":"文字大小","automaticTextSize":"自动文字大小","automatic":"自动","lineSpacing":"行距","pageWidth":"页面宽度限制","automaticPageWidth":"自动页面宽度","cursor":"行{line}，列{column}","saving":"正在保存…","unsaved":"未保存","saved":"已保存","sizePx":"{size} 像素","ui":{"The isolated Print renderer stopped unexpectedly. Your document remains open.":"隔离打印渲染器意外停止。文档仍处于打开状态。","Markdown formatting":"Markdown 格式化","Undo":"撤销","Redo":"重做","Bold (Ctrl+B)":"加粗 (Ctrl+B)","Bold":"加粗","Italic (Ctrl+I)":"斜体 (Ctrl+I)","Italic":"斜体","Strikethrough":"删除线","Cycle heading level (H1–H6, then normal text)":"循环切换标题级别 （H1–H6，然后切换到正文）","Cycle heading level":"循环切换标题级别","Bulleted list":"项目符号列表","Task list":"任务清单","Numbered list":"编号列表","Quote":"引用","Inline code":"内联代码","Code block":"代码块","Link":"链接","Insert table":"插入表格","Insert picture":"插入图片","Superscript":"上标","Subscript":"下标","Underline":"下划线","Spoiler":"隐藏文本","Insert video":"插入视频","Highlight":"高亮","Horizontal rule":"水平分隔线","Note":"注意","Tip":"提示","Important":"重要","Warning":"警告","Caution":"小心","Insert alert":"插入提示框","Edit Markdown":"编辑Markdown","Return to reader":"返回阅读视图","New Markdown file (Ctrl+N)":"新 Markdown 文件 (Ctrl+N)","New Markdown file":"新 Markdown 文件","Open Markdown file":"打开 Markdown 文件","Print (Ctrl+P)":"打印（Ctrl+P）","Print document":"打印文件","Switch to dark mode":"切换到深色模式","Switch to light mode":"切换到浅色模式","About Markdown Vision":"关于Markdown Vision","Markdown editor":"Markdown编辑器","Editor view":"编辑器视图","Markdown":"Markdown","Markdown left, Visual right":"左侧 Markdown，右侧可视化编辑器","Split ↔":"左右分屏 ↔","Visual above Markdown":"可视化编辑器在上，Markdown 在下","Split ↕":"上下分屏 ↕","Visual":"可视化","Save (Ctrl+S)":"保存（Ctrl+S）","Save":"保存","Save As (Ctrl+Shift+S)":"另存为 (Ctrl+Shift+S)","Save As…":"另存为…","Markdown source":"Markdown源码","Visual editor":"可视化编辑器","Visual editing restriction":"可视化编辑限制","Edit in Markdown":"编辑于Markdown","Dismiss":"关闭提示","Markdown pane width":"Markdown 窗格宽度","Visual pane height":"可视化窗格高度","{percent}% Markdown":"{percent}% Markdown","{percent}% Visual":"{percent}%视觉","Save your changes?":"保存您的更改吗？","Save your current document before creating a new file.":"创建新文件之前保存当前文档。","Cancel":"取消","Discard changes":"放弃更改","Could not save the draft. Your edits are still open.":"无法保存草稿。您的更改仍在编辑器中。","Copy code":"复制代码","Code copied":"代码已复制","Could not copy code":"无法复制代码","Code language":"代码语言","No language":"无语言","Automatic":"自动","Could not open the print dialog.":"无法打开打印对话框。","{name} (part {part} of {count})":"{name}（第 {part} 部分，共 {count} 部分）","Whole document as a PDF file":"整个文档存为 PDF 文件","Save as PDF":"另存为 PDF","Could not save the PDF file.":"无法保存 PDF 文件。","Longer than {count} pages. Choose a shorter part, or save the whole document as a PDF file.":"超过 {count} 页。请选择较短的部分，或将整个文档存为 PDF 文件。","Print":"打印","What to print":"打印内容","Whole document":"整个文档","Current section":"当前章节","From the current section through":"从当前章节到","Estimated pages: {count}":"预计页数：{count}","Finding sections…":"正在查找章节…","Longer than {count} pages. Choose a shorter part.":"超过 {count} 页。请选择较短的部分。","From the current position":"从当前位置开始","As much as fits in {count} pages":"{count} 页内能容纳的内容","Back to footnote reference":"返回脚注引用处","Loading document…":"正在加载文档…","Formatting is disabled because Markdown structure is uncertain in this source range.":"此源范围的 Markdown 结构尚不确定，格式设置已禁用。","Loading stopped. This preview is incomplete.":"加载已停止。此预览不完整。","Search could not be completed.":"无法完成搜索。","© 2026 Mark Lloyd":"© 2026 Mark Lloyd","GNU GPLv3 license":"GNU GPLv3许可证","Version {version}":"版本{version}","Latest version: checking…":"最新版本：正在检查…","Latest version: {version}":"最新版本：{version}","Latest compatible version: {version}":"最新兼容版本：{version}","Update":"更新","Check for updates":"检查更新","Restart Markdown Vision":"重启Markdown Vision","Unsupported architecture":"不支持的架构","Unsupported platform":"不支持的平台","Installer verification is unavailable":"安装程序验证不可用","Upgrade Markdown Vision":"更新 Markdown Vision","Download macOS update":"下载 macOS 更新","Download Linux update":"下载 Linux 更新","Release check failed":"版本检查失败","Downloading and verifying the update. You may be asked to authenticate.":"正在下载并验证更新。可能会要求您进行身份验证。","Update installed. Restart to use the new version.":"已安装更新。重新启动即可使用新版本。","Update failed: {error}":"更新失败：{error}","Would you like Markdown Vision to open Markdown files by default?":"要将 Markdown Vision 设为默认的 Markdown 文件打开应用吗？","Could not set Markdown Vision as the default Markdown app.":"无法将 Markdown Vision 设为默认的 Markdown 应用。","Download and run the Markdown Vision installer? Save any open documents first. Setup may ask to close Markdown Vision.":"下载并运行 Markdown Vision 安装程序？首先保存所有打开的文档。安装程序可能会要求关闭 Markdown Vision。","Downloading and verifying update…":"正在下载并验证更新…","Installer started.":"安装程序开始。","Could not download, verify, or start the installer. Please try again.":"无法下载、验证或启动安装程序。请再试一次。","Text":"文字","Discard unsaved changes and restart?":"放弃未保存的更改并重新启动？","Could not restart: {error}":"无法重新启动：{error}","Discard your unsaved changes and open another document?":"放弃未保存的更改并打开另一个文档？","Recover unsaved changes?":"恢复未保存的更改吗？","Markdown Vision closed before your changes to {name} were saved.":"Markdown Vision 在保存您对 {name} 的更改之前已关闭。","Recover":"恢复","The unsaved changes could not be recovered.":"无法恢复未保存的更改。","The unsaved changes could not be recovered because the file changed after they were made.":"无法恢复未保存的更改，因为文件在进行这些更改后已被修改。","The unsaved changes could not be recovered because the file could not be opened.":"无法恢复未保存的更改，因为无法打开该文件。","Go to JSON issue":"转到 JSON 问题","Format JSON":"格式化 JSON","Valid JSON":"JSON 有效","Invalid JSON at line {line}, column {column}.":"JSON 在第 {line} 行、第 {column} 列无效。","Duplicate JSON key at line {line}, column {column}.":"第 {line} 行、第 {column} 列有重复的 JSON 键。","JSON block is too large to check.":"JSON 代码块过大，无法检查。","JSON block is too large to format.":"JSON 代码块过大，无法格式化。","Update text":"更新文本","Keep unchanged":"保持不变","Previous section":"上一节","Next section":"下一节","{count} word":"{count}字","{count} words":"{count}字","Approximate word count: {count}":"估计词数：{count}","Line {line}, column {column}":"行{line}，列{column}","Untitled.md":"未命名.md","Double-click or press Alt+Enter to edit this item":"双击或按 Alt+Enter 编辑此项","Saving…":"正在保存…","Unsaved":"未保存","Saved":"已保存","Embedded content":"嵌入内容","Edit table source":"编辑表格源码","Select a cell to edit it or change the table. Press Alt+Enter while typing.":"选择一个单元格进行编辑或更改表格。打字时按 Alt+Enter。","This block contains formatting that needs to be edited in Markdown.":"该块包含需要在 Markdown 中编辑的格式。","Code contents":"代码内容","Type directly to edit this indented code block.":"直接在此缩进代码块中输入即可编辑。","Type directly in the code block to edit its contents. Use Markdown to edit the lines that mark where it starts and ends.":"直接在代码块中键入以编辑其内容。使用 Markdown 编辑标记其开始和结束位置的行。","Use Edit item to change the text. To change the nesting, edit the list in Markdown.":"使用“编辑列表项”更改文本。要更改嵌套层级，请在 Markdown 中编辑列表。","Use Edit item or the checkboxes to change this list.":"使用“编辑列表项”或复选框更改此列表。","Edit list item text":"编辑列表项文本","Edit item text directly. Edit the list structure in Markdown.":"直接编辑列表项文本。在 Markdown 中编辑列表结构。","Task":"任务","Edit item":"编辑列表项","List options":"列表选项","This table needs to be edited in Markdown.":"该表需要在Markdown中编辑。","Add text to this empty cell":"将文本添加到此空单元格","Edit this cell in Markdown":"在 Markdown 中编辑此单元格","Edit table cell":"编辑表格单元格","Select a cell to edit it. You can edit the underlying table in Markdown.":"选择一个单元格进行编辑。您可以在 Markdown 中编辑原始表格。","This cell contains HTML. Edit this cell in Markdown.":"该单元格包含 HTML。在 Markdown 中编辑此单元格。","This cell uses Markdown references. Edit this cell in Markdown.":"该单元格使用 Markdown 引用。在 Markdown 中编辑此单元格。","Type to edit this cell. Press Alt+Enter for table options.":"键入以编辑此单元格。按 Alt+Enter 查看表格选项。","Type directly in plain cells. Use table options or edit the Markdown for more complex content.":"可直接在纯文本单元格中输入。若内容较复杂，请使用表格选项或编辑 Markdown。","Table options":"表格选项","Edit note":"编辑脚注","Use Edit note to change supported footnote text.":"使用“编辑脚注”更改支持编辑的脚注文本。","This layout uses HTML. Edit it in Markdown.":"此布局使用 HTML。在 Markdown 中编辑。","Edit inline code":"编辑内联代码","Edit list structure in Markdown":"编辑Markdown中的列表结构","Edit the plain list text directly. Edit the list structure in Markdown.":"直接编辑纯列表文本。编辑Markdown中的列表结构。","Edit code in table cell":"在表格单元格中编辑代码","Edit table cell text":"编辑表格单元格文本","Edit preformatted text":"编辑预格式化文本","Edit disclosure title":"编辑展开区域的标题","Edit text":"编辑文字","Type in the cell text. Press Alt+Enter for cell options.":"输入单元格文本。按 Alt+Enter 查看单元格选项。","Edit the text directly. Edit the surrounding structure in Markdown.":"直接编辑文本。编辑Markdown中的周围结构。","Edit structure in Markdown":"在Markdown中编辑结构","Edit quoted text":"编辑引用的文本","Edit the plain text directly. Edit the quote structure in Markdown.":"直接编辑纯文本。在 Markdown 中编辑块引用结构。","Edit heading text":"编辑标题文本","Edit the heading text directly. Edit the heading style in Markdown.":"直接编辑标题文本。编辑Markdown中的标题样式。","Heading style":"标题样式","Edit this item in Markdown":"在 Markdown 中编辑此列表项","Markdown only":"仅 Markdown","Visual only":"仅可视化编辑器","Action":"操作","Apply":"应用","The Markdown changed. Reopen this editor to try again.":"Markdown发生了变化。重新打开此编辑器再试一次。","Edit list item":"编辑列表项","Item text (Markdown)":"列表项文本 (Markdown)","New item":"新建列表项","Enter item text or choose Remove item.":"输入列表项文本，或选择“移除列表项”。","Enter item text.":"输入列表项文本。","Add item below":"在下方添加列表项","Remove item":"移除列表项","Remove image":"删除图片","Indent under previous item":"在上一项下缩进","Outdent item":"减少列表项缩进","This item has no parent to outdent from.":"此列表项没有上级列表项，无法减少缩进。","Heading":"标题","Edit footnote":"编辑脚注","Note text":"脚注文本","Enter the note text on one line.":"在一行中输入注释文本。","Cell text":"单元格文本","Add row below":"在下方添加一行","Add column after":"在当前列之后添加一列","New column":"新列","Remove row":"删除行","Remove column":"删除列","Align column left":"左对齐列","Center column":"将列内容居中","Align column right":"右对齐列","Cell text (Markdown)":"单元格文本 (Markdown)","Close inline code before adding a line break.":"添加换行符之前关闭内联代码。","This cell text would change the table structure. Add a space before the separator in Markdown.":"该单元格文本将更改表格结构。在 Markdown 中的分隔符之前添加一个空格。","Alt text":"替代文本","Link text (Markdown)":"链接文字（Markdown）","Image URL":"图片网址","Link URL":"链接网址","URL":"网址","Edit linked image":"编辑链接图像","Edit image":"编辑图像","Video URL":"视频 URL","Invalid video URL.":"视频 URL 无效。","Watch on YouTube":"在 YouTube 上观看","Edit link":"编辑链接","Enter text without a closing bracket.":"输入不带右括号的文本。","Enter an HTTP or HTTPS URL without spaces or parentheses.":"输入不带空格或括号的 HTTP 或 HTTPS URL。","Number of columns (2–8)":"列数 (2–8)","Header {number}":"列标题 {number}","Cell":"单元格","Open…":"打开…","New":"新","Print…":"打印…","Close":"关闭","File":"文件","About Markdown Vision…":"关于Markdown Vision…","Quit Markdown Vision":"退出 Markdown Vision","Quit":"退出","Help":"帮助","Could not enumerate system fonts":"无法枚举系统字体","No system fonts found":"没有找到系统字体","Could not open document":"无法打开文档","The document could not be opened. Your current changes are still available. {message}":"无法打开该文档。您当前的更改仍然可用。 {message}","Discard your unsaved changes and close Markdown Vision?":"放弃未保存的更改并关闭 Markdown Vision？","Discard your unsaved changes and quit Markdown Vision?":"放弃未保存的更改并退出 Markdown Vision？","Unknown confirmation request":"未知的确认请求","Keep editing":"继续编辑","Discard":"丢弃","Unsaved changes":"未保存的更改","The document is no longer open. Use Save As.":"此文档已关闭。请使用“另存为”。","This file has mixed line endings or invalid UTF-8. Use Save As.":"此文件混用了不同的换行符，或包含无效的 UTF-8 编码。请使用“另存为”。","Saving through a symbolic link is not supported. Use Save As.":"不支持通过符号链接保存。请使用“另存为”。","Invalid destination":"目的地无效","The destination changed on disk. Use Save As to preserve your edits.":"磁盘上的目标文件已更改。请使用“另存为”保留您的修改。","The update process failed.":"更新过程失败。","Could not restore the open document.":"无法恢复打开的文档。","Could not restart Markdown Vision.":"无法重新启动 Markdown Vision。","Restart is not available on this platform.":"在此平台上无法重新启动。","The update information is invalid.":"更新信息无效。","Automatic updates require an installed DEB or RPM package.":"自动更新需要安装 DEB 或 RPM 软件包。","This architecture is not supported.":"不支持此架构。","Could not identify the Linux distribution.":"无法识别 Linux 发行版。","The RPM package manager is unavailable.":"RPM 包管理器不可用。","Markdown Vision is not installed as a compatible RPM package.":"Markdown Vision 未作为兼容的 RPM 软件包安装。","This update is not newer than the installed package.":"此更新并不比已安装的软件包新。","The Debian package manager is unavailable.":"Debian 软件包管理器不可用。","Markdown Vision is not installed as a DEB package.":"Markdown Vision 未作为 DEB 软件包安装。","Could not determine the installed version.":"无法确定安装的版本。","Could not compare package versions.":"无法比较软件包版本。","Could not create a temporary download folder.":"无法创建临时下载文件夹。","Could not start the download.":"无法开始下载。","The update could not be downloaded.":"无法下载更新。","Could not verify the update.":"无法验证更新。","The downloaded update failed verification.":"下载的更新验证失败。","Could not inspect the update package.":"无法检查更新包。","The downloaded package has unexpected metadata.":"下载的包包含意外的元数据。","Version":"版本","Could not start the system installer.":"无法启动系统安装程序。","Installation was cancelled or failed. Please try again.":"安装被取消或失败。请再试一次。","Could not verify the installed update.":"无法验证已安装的更新。","The installer did not update Markdown Vision to the expected version.":"安装程序未将 Markdown Vision 更新到预期版本。","Automatic DEB updates are only available on Linux.":"自动 DEB 更新仅适用于 Linux。","Markdown Vision Native":"Markdown Vision Native","Markdown Vision could not read this file.":"Markdown Vision 无法读取该文件。","Markdown files":"Markdown 文件","Text files":"文本文件","All files":"所有文件","Save Markdown file":"保存 Markdown 文件","This document is no longer open. Reopen the file or use Save As.":"此文档已关闭。请重新打开文件或使用“另存为”。","Use Save As to create a UTF-8 copy of this file.":"使用“另存为”创建此文件的 UTF-8 副本。","This file uses mixed line endings. Use Save As to create a copy with consistent line endings.":"该文件使用混合行结尾。使用“另存为”创建行结尾一致的副本。","Windows could not open the Save As dialog.":"Windows 无法打开“另存为”对话框。","The draft could not be encoded as UTF-8.":"草稿无法编码为 UTF-8。","Windows could not read the selected destination.":"Windows 无法读取所选目的地。","The file changed on disk or is unavailable. Use Save As to keep your edits in a separate copy.":"文件在磁盘上已更改或不可用。使用“另存为”将您的编辑保存在单独的副本中。","Windows could not save the file. Check that the file is writable, or use Save As.":"Windows 无法保存文件。检查文件是否可写，或使用“另存为”。","Windows could not restore the original file during the save. The original is at {path}.":"Windows 保存过程中无法恢复原始文件。原件位于{path}。","The save request could not be completed.":"无法完成保存请求。","Markdown Vision could not prepare its application files in your local app data folder.":"Markdown Vision 无法在本地应用程序数据文件夹中准备其应用程序文件。","Microsoft Edge WebView2 Runtime is required.":"需要 Microsoft Edge WebView2 运行时。","Markdown Vision could not start. {error}":"Markdown Vision无法启动。 {error}","Unknown native method: {method}":"未知的本机方法：{method}","Heading {level}":"{level} 级标题","Remove link":"删除链接","link text":"链接文本"}},
  "zh-hant": {"searchText":"搜尋文字","searchPanel":"文字搜尋","words":"{count} 個詞","search":"{count}筆搜尋結果","sourceOnly":"僅 Markdown","visualOnly":"僅視覺化編輯器","previousMatch":"上一筆搜尋結果","nextMatch":"下一筆搜尋結果","closeSearch":"關閉搜尋","fixedFonts":"可用的等寬字型：{count}","proportionalFonts":"可用的比例字型：{count}","fontMatches":"「{query}」的搜尋結果：{count}","noFixedFonts":"沒有符合「{query}」的等寬字型。","noProportionalFonts":"沒有符合「{query}」的比例字型。","fontLoading":"正在載入已安裝的字型…","fontName":"輸入任何已安裝字型的名稱。","position":"第 {current} 筆，共 {total} 筆","scopedPosition":"第 {current} 筆，共 {total} 筆 · {scope}","settings":"設定","closeSettings":"關閉設定","proportionalFont":"比例字型","fixedFont":"等寬字型","proportionalHint":"輸入字型名稱或選擇已安裝的字型。","fixedHint":"用於程式碼和其他等寬文字。","textSize":"文字大小","automaticTextSize":"自動文字大小","automatic":"自動","lineSpacing":"行距","pageWidth":"頁面寬度限制","automaticPageWidth":"自動頁面寬度","cursor":"行{line}，列{column}","saving":"正在儲存…","unsaved":"未儲存","saved":"已儲存","sizePx":"{size} 像素","ui":{"The isolated Print renderer stopped unexpectedly. Your document remains open.":"隔離列印算繪程序意外停止。文件仍保持開啟。","Markdown formatting":"Markdown 格式化","Undo":"復原","Redo":"重做","Bold (Ctrl+B)":"粗體 (Ctrl+B)","Bold":"粗體","Italic (Ctrl+I)":"斜體 (Ctrl+I)","Italic":"斜體","Strikethrough":"刪除線","Cycle heading level (H1–H6, then normal text)":"循環切換標題層級 （H1–H6，接著切換至正文）","Cycle heading level":"循環切換標題層級","Bulleted list":"項目符號清單","Task list":"任務清單","Numbered list":"編號清單","Quote":"引文","Inline code":"內聯程式碼","Code block":"程式碼區塊","Link":"連結","Insert table":"插入表格","Insert picture":"插入圖片","Superscript":"上標","Subscript":"下標","Underline":"底線","Spoiler":"隱藏文字","Insert video":"插入影片","Highlight":"醒目提示","Horizontal rule":"水平分隔線","Note":"注意","Tip":"提示","Important":"重要","Warning":"警告","Caution":"小心","Insert alert":"插入提示框","Edit Markdown":"編輯Markdown","Return to reader":"返回閱讀檢視","New Markdown file (Ctrl+N)":"新 Markdown 檔案 (Ctrl+N)","New Markdown file":"新 Markdown 檔案","Open Markdown file":"開啟 Markdown 檔案","Print (Ctrl+P)":"列印（Ctrl+P）","Print document":"列印文件","Switch to dark mode":"切換到深色模式","Switch to light mode":"切換至淺色模式","About Markdown Vision":"關於Markdown Vision","Markdown editor":"Markdown編輯器","Editor view":"編輯器檢視","Markdown":"Markdown","Markdown left, Visual right":"左側 Markdown，右側視覺化編輯器","Split ↔":"左右分割 ↔","Visual above Markdown":"視覺化編輯器在上，Markdown 在下","Split ↕":"上下分割 ↕","Visual":"視覺","Save (Ctrl+S)":"儲存（Ctrl+S）","Save":"儲存","Save As (Ctrl+Shift+S)":"另存新檔 (Ctrl+Shift+S)","Save As…":"另存新檔…","Markdown source":"Markdown原始碼","Visual editor":"視覺化編輯器","Visual editing restriction":"視覺化編輯限制","Edit in Markdown":"在 Markdown 中編輯","Dismiss":"關閉通知","Markdown pane width":"Markdown 窗格寬度","Visual pane height":"視覺化窗格高度","{percent}% Markdown":"{percent}% Markdown","{percent}% Visual":"{percent}%視覺","Save your changes?":"儲存您的變更嗎？","Save your current document before creating a new file.":"在建立新檔案之前儲存目前檔案。","Cancel":"取消","Discard changes":"放棄變更","Could not save the draft. Your edits are still open.":"無法儲存草稿。您的變更仍在編輯器中。","Copy code":"複製程式碼","Code copied":"程式碼已複製","Could not copy code":"無法複製程式碼","Code language":"程式碼語言","No language":"無語言","Automatic":"自動","Could not open the print dialog.":"無法開啟列印對話方塊。","{name} (part {part} of {count})":"{name}（第 {part} 部分，共 {count} 部分）","Whole document as a PDF file":"整份文件存為 PDF 檔案","Save as PDF":"另存為 PDF","Could not save the PDF file.":"無法儲存 PDF 檔案。","Longer than {count} pages. Choose a shorter part, or save the whole document as a PDF file.":"超過 {count} 頁。請選擇較短的部分，或將整份文件存為 PDF 檔案。","Print":"列印","What to print":"列印內容","Whole document":"整份文件","Current section":"目前章節","From the current section through":"從目前章節到","Estimated pages: {count}":"預估頁數：{count}","Finding sections…":"正在尋找章節…","Longer than {count} pages. Choose a shorter part.":"超過 {count} 頁。請選擇較短的部分。","From the current position":"從目前位置開始","As much as fits in {count} pages":"{count} 頁內可容納的內容","Back to footnote reference":"返回註腳引用處","Loading document…":"正在載入文件…","Formatting is disabled because Markdown structure is uncertain in this source range.":"此來源範圍的 Markdown 結構尚不確定，格式設定已停用。","Loading stopped. This preview is incomplete.":"載入已停止。此預覽尚未完成。","Search could not be completed.":"無法完成搜尋。","© 2026 Mark Lloyd":"© 2026 Mark Lloyd","GNU GPLv3 license":"GNU GPLv3許可證","Version {version}":"版本{version}","Latest version: checking…":"最新版本：正在檢查…","Latest version: {version}":"最新版本：{version}","Latest compatible version: {version}":"最新相容版本：{version}","Update":"更新","Check for updates":"檢查更新","Restart Markdown Vision":"重啟Markdown Vision","Unsupported architecture":"不支援的架構","Unsupported platform":"不支援的平台","Installer verification is unavailable":"無法驗證安裝程式的完整性","Upgrade Markdown Vision":"更新 Markdown Vision","Download macOS update":"下載 macOS 更新","Download Linux update":"下載 Linux 更新","Release check failed":"版本檢查失敗","Downloading and verifying the update. You may be asked to authenticate.":"正在下載並驗證更新。系統可能會要求您驗證身分。","Update installed. Restart to use the new version.":"已安裝更新。重新啟動即可使用新版本。","Update failed: {error}":"更新失敗：{error}","Would you like Markdown Vision to open Markdown files by default?":"要將 Markdown Vision 設為預設的 Markdown 檔案開啟應用程式嗎？","Could not set Markdown Vision as the default Markdown app.":"無法將 Markdown Vision 設為預設的 Markdown 應用程式。","Download and run the Markdown Vision installer? Save any open documents first. Setup may ask to close Markdown Vision.":"下載並執行 Markdown Vision 安裝程式？首先儲存所有開啟的檔案。安裝程式可能會要求關閉 Markdown Vision。","Downloading and verifying update…":"正在下載並驗證更新…","Installer started.":"安裝程式開始。","Could not download, verify, or start the installer. Please try again.":"無法下載、驗證或啟動安裝程式。請再試一次。","Text":"文字","Discard unsaved changes and restart?":"放棄未儲存的變更並重新啟動？","Could not restart: {error}":"無法重新啟動：{error}","Discard your unsaved changes and open another document?":"放棄未儲存的變更並開啟另一份文件？","Recover unsaved changes?":"要復原未儲存的變更嗎？","Markdown Vision closed before your changes to {name} were saved.":"Markdown Vision 在儲存您對 {name} 的變更之前已關閉。","Recover":"復原","The unsaved changes could not be recovered.":"無法復原未儲存的變更。","The unsaved changes could not be recovered because the file changed after they were made.":"無法復原未儲存的變更，因為檔案在進行這些變更後已被修改。","The unsaved changes could not be recovered because the file could not be opened.":"無法復原未儲存的變更，因為無法開啟該檔案。","Go to JSON issue":"移至 JSON 問題","Format JSON":"格式化 JSON","Valid JSON":"JSON 有效","Invalid JSON at line {line}, column {column}.":"JSON 在第 {line} 行、第 {column} 欄無效。","Duplicate JSON key at line {line}, column {column}.":"第 {line} 行、第 {column} 欄有重複的 JSON 鍵。","JSON block is too large to check.":"JSON 程式碼區塊過大，無法檢查。","JSON block is too large to format.":"JSON 程式碼區塊過大，無法格式化。","Update text":"更新文字","Keep unchanged":"保持不變","Previous section":"上一節","Next section":"下一節","{count} word":"{count}字","{count} words":"{count}字","Approximate word count: {count}":"估計字詞數：{count}","Line {line}, column {column}":"行{line}，列{column}","Untitled.md":"未命名.md","Double-click or press Alt+Enter to edit this item":"雙擊或按 Alt+Enter 編輯此項","Saving…":"正在儲存…","Unsaved":"未儲存","Saved":"已儲存","Embedded content":"嵌入內容","Edit table source":"編輯表格原始碼","Select a cell to edit it or change the table. Press Alt+Enter while typing.":"選擇一個儲存格進行編輯或變更表格。打字時按 Alt+Enter。","This block contains formatting that needs to be edited in Markdown.":"此區塊包含需要在 Markdown 中編輯的格式。","Code contents":"程式碼內容","Type directly to edit this indented code block.":"直接在此縮排程式碼區塊中輸入即可編輯。","Type directly in the code block to edit its contents. Use Markdown to edit the lines that mark where it starts and ends.":"直接在程式碼區塊中鍵入以編輯其內容。使用 Markdown 編輯標記其開始和結束位置的行。","Use Edit item to change the text. To change the nesting, edit the list in Markdown.":"使用「編輯清單項目」變更文字。若要變更巢狀層級，請在 Markdown 中編輯清單。","Use Edit item or the checkboxes to change this list.":"使用「編輯清單項目」或核取方塊變更此清單。","Edit list item text":"編輯清單項目文字","Edit item text directly. Edit the list structure in Markdown.":"直接編輯清單項目的文字。在 Markdown 中編輯清單結構。","Task":"任務","Edit item":"編輯清單項目","List options":"清單選項","This table needs to be edited in Markdown.":"表格需要在Markdown中編輯。","Add text to this empty cell":"將文字新增至此空白儲存格","Edit this cell in Markdown":"在 Markdown 中編輯此儲存格","Edit table cell":"編輯表格儲存格","Select a cell to edit it. You can edit the underlying table in Markdown.":"選擇一個儲存格進行編輯。您可以在 Markdown 中編輯原始表格。","This cell contains HTML. Edit this cell in Markdown.":"該儲存格包含 HTML。在 Markdown 中編輯此儲存格。","This cell uses Markdown references. Edit this cell in Markdown.":"此儲存格使用 Markdown 引用。在 Markdown 中編輯此儲存格。","Type to edit this cell. Press Alt+Enter for table options.":"鍵入以編輯此儲存格。按 Alt+Enter 查看表格選項。","Type directly in plain cells. Use table options or edit the Markdown for more complex content.":"可直接在純文字儲存格中輸入。若內容較複雜，請使用表格選項或編輯 Markdown。","Table options":"表格選項","Edit note":"編輯註腳","Use Edit note to change supported footnote text.":"使用「編輯註腳」變更支援編輯的註腳文字。","This layout uses HTML. Edit it in Markdown.":"此版面配置使用 HTML。在 Markdown 中編輯。","Edit inline code":"編輯內聯程式碼","Edit list structure in Markdown":"在 Markdown 中編輯清單結構","Edit the plain list text directly. Edit the list structure in Markdown.":"直接編輯清單的純文字。在 Markdown 中編輯清單結構。","Edit code in table cell":"在表格儲存格中編輯程式碼","Edit table cell text":"編輯表格儲存格文字","Edit preformatted text":"編輯預先格式化的文字","Edit disclosure title":"編輯展開區域的標題","Edit text":"編輯文字","Type in the cell text. Press Alt+Enter for cell options.":"輸入儲存格文字。按 Alt+Enter 查看儲存格選項。","Edit the text directly. Edit the surrounding structure in Markdown.":"直接編輯文字。編輯Markdown中的周圍結構。","Edit structure in Markdown":"在Markdown中編輯結構","Edit quoted text":"編輯引用的文字","Edit the plain text directly. Edit the quote structure in Markdown.":"直接編輯純文字。在 Markdown 中編輯區塊引文結構。","Edit heading text":"編輯標題文字","Edit the heading text directly. Edit the heading style in Markdown.":"直接編輯標題文字。編輯Markdown中的標題樣式。","Heading style":"標題樣式","Edit this item in Markdown":"在 Markdown 中編輯此清單項目","Markdown only":"僅 Markdown","Visual only":"僅視覺化編輯器","Action":"操作","Apply":"套用","The Markdown changed. Reopen this editor to try again.":"Markdown發生了變化。重新開啟此編輯器再試一次。","Edit list item":"編輯清單項目","Item text (Markdown)":"清單項目文字 (Markdown)","New item":"新增清單項目","Enter item text or choose Remove item.":"輸入清單項目文字，或選擇「移除清單項目」。","Enter item text.":"輸入清單項目文字。","Add item below":"在下方新增清單項目","Remove item":"移除清單項目","Remove image":"移除圖片","Indent under previous item":"在上一項下縮排","Outdent item":"減少清單項目縮排","This item has no parent to outdent from.":"此清單項目沒有上層項目，因此無法減少縮排。","Heading":"標題","Edit footnote":"編輯註腳","Note text":"註腳文字","Enter the note text on one line.":"在一行中輸入註釋文字。","Cell text":"儲存格文字","Add row below":"在下方新增一列","Add column after":"在目前的欄之後新增一欄","New column":"新欄","Remove row":"刪除列","Remove column":"刪除欄","Align column left":"將欄內容靠左對齊","Center column":"將欄內容置中","Align column right":"將欄內容靠右對齊","Cell text (Markdown)":"儲存格文字 (Markdown)","Close inline code before adding a line break.":"新增換行符之前關閉內聯代碼。","This cell text would change the table structure. Add a space before the separator in Markdown.":"此儲存格文字會變更表格結構。請在 Markdown 的分隔符號前新增一個空格。","Alt text":"替代文字","Link text (Markdown)":"連結文字（Markdown）","Image URL":"圖片網址","Link URL":"連結網址","URL":"網址","Edit linked image":"編輯連結圖像","Edit image":"編輯影像","Video URL":"影片 URL","Invalid video URL.":"影片 URL 無效。","Watch on YouTube":"在 YouTube 上觀看","Edit link":"編輯連結","Enter text without a closing bracket.":"輸入不帶右括號的文字。","Enter an HTTP or HTTPS URL without spaces or parentheses.":"輸入不含空格或括號的 HTTP 或 HTTPS URL。","Number of columns (2–8)":"欄數 (2–8)","Header {number}":"欄標題 {number}","Cell":"儲存格","Open…":"開啟…","New":"新","Print…":"列印…","Close":"關閉","File":"檔案","About Markdown Vision…":"關於Markdown Vision…","Quit Markdown Vision":"退出 Markdown Vision","Quit":"結束","Help":"說明","Could not enumerate system fonts":"無法列舉系統字型","No system fonts found":"沒有找到系統字型","Could not open document":"無法開啟文件","The document could not be opened. Your current changes are still available. {message}":"無法開啟此文件。您目前的變更仍然可用。 {message}","Discard your unsaved changes and close Markdown Vision?":"放棄未儲存的變更並關閉 Markdown Vision？","Discard your unsaved changes and quit Markdown Vision?":"放棄未儲存的變更並退出 Markdown Vision？","Unknown confirmation request":"未知的確認請求","Keep editing":"繼續編輯","Discard":"丟棄","Unsaved changes":"未儲存的變更","The document is no longer open. Use Save As.":"這份文件已關閉。請使用「另存新檔」。","This file has mixed line endings or invalid UTF-8. Use Save As.":"此檔案混用了不同的換行字元，或包含無效的 UTF-8 編碼。請使用「另存新檔」。","Saving through a symbolic link is not supported. Use Save As.":"不支援透過符號連結儲存。請使用「另存新檔」。","Invalid destination":"目的地無效","The destination changed on disk. Use Save As to preserve your edits.":"磁碟上的目標檔案已變更。請使用「另存新檔」保留您的修改。","The update process failed.":"更新過程失敗。","Could not restore the open document.":"無法還原已開啟的文件。","Could not restart Markdown Vision.":"無法重新啟動 Markdown Vision。","Restart is not available on this platform.":"在此平臺上無法重新啟動。","The update information is invalid.":"更新資訊無效。","Automatic updates require an installed DEB or RPM package.":"自動更新需要安裝 DEB 或 RPM 套件。","This architecture is not supported.":"不支援此架構。","Could not identify the Linux distribution.":"無法識別 Linux 發行版本。","The RPM package manager is unavailable.":"RPM 套件管理器不可用。","Markdown Vision is not installed as a compatible RPM package.":"Markdown Vision 未安裝為相容的 RPM 套件。","This update is not newer than the installed package.":"此更新並不比已安裝的套件新。","The Debian package manager is unavailable.":"Debian 軟體套件管理器不可用。","Markdown Vision is not installed as a DEB package.":"Markdown Vision 並非以 DEB 套件安裝。","Could not determine the installed version.":"無法確定安裝的版本。","Could not compare package versions.":"無法比較套件版本。","Could not create a temporary download folder.":"無法建立臨時下載資料夾。","Could not start the download.":"無法開始下載。","The update could not be downloaded.":"無法下載更新。","Could not verify the update.":"無法驗證更新。","The downloaded update failed verification.":"下載的更新驗證失敗。","Could not inspect the update package.":"無法檢查更新包。","The downloaded package has unexpected metadata.":"下載的套件包含意外的元資料。","Version":"版本","Could not start the system installer.":"無法啟動系統安裝程式。","Installation was cancelled or failed. Please try again.":"安裝被取消或失敗。請再試一次。","Could not verify the installed update.":"無法驗證已安裝的更新。","The installer did not update Markdown Vision to the expected version.":"安裝程式未將 Markdown Vision 更新到預期版本。","Automatic DEB updates are only available on Linux.":"自動 DEB 更新僅適用於 Linux。","Markdown Vision Native":"Markdown Vision Native","Markdown Vision could not read this file.":"Markdown Vision 無法讀取該檔案。","Markdown files":"Markdown 檔案","Text files":"文字檔案","All files":"所有檔案","Save Markdown file":"儲存 Markdown 檔案","This document is no longer open. Reopen the file or use Save As.":"這份文件已關閉。請重新開啟檔案或使用「另存新檔」。","Use Save As to create a UTF-8 copy of this file.":"請使用「另存新檔」建立此檔案的 UTF-8 副本。","This file uses mixed line endings. Use Save As to create a copy with consistent line endings.":"此檔案混用了不同的換行字元。請使用「另存新檔」建立換行格式一致的副本。","Windows could not open the Save As dialog.":"Windows 無法開啟「另存新檔」對話方塊。","The draft could not be encoded as UTF-8.":"草稿無法編碼為 UTF-8。","Windows could not read the selected destination.":"Windows 無法讀取所選目的地。","The file changed on disk or is unavailable. Use Save As to keep your edits in a separate copy.":"磁碟上的檔案已變更或無法使用。請使用「另存新檔」將變更儲存在另一份副本中。","Windows could not save the file. Check that the file is writable, or use Save As.":"Windows 無法儲存檔案。請確認檔案是否可寫入，或使用「另存新檔」。","Windows could not restore the original file during the save. The original is at {path}.":"Windows 儲存過程中無法恢復原始檔案。原件位於{path}。","The save request could not be completed.":"無法完成儲存請求。","Markdown Vision could not prepare its application files in your local app data folder.":"Markdown Vision 無法在本機應用程式資料夾中準備應用程式檔案。","Microsoft Edge WebView2 Runtime is required.":"需要 Microsoft Edge WebView2 執行階段。","Markdown Vision could not start. {error}":"Markdown Vision無法啟動。 {error}","Unknown native method: {method}":"未知的本機方法：{method}","Heading {level}":"{level} 級標題","Remove link":"移除連結","link text":"連結文字"}},
  "cs": {"searchText":"Hledat v textu","searchPanel":"Vyhledávání v textu","words":{"one":"{count} slovo","few":"{count} slova","other":"{count} slov"},"search":{"one":"{count} výsledek hledání","other":"{count} výsledků hledání","few":"{count} výsledky hledání"},"sourceOnly":"Pouze Markdown","visualOnly":"Pouze vizuální editor","previousMatch":"Předchozí výsledek hledání","nextMatch":"Další výsledek hledání","closeSearch":"Zavřít vyhledávání","fixedFonts":"Dostupná neproporcionální písma: {count}","proportionalFonts":"Dostupná proporcionální písma: {count}","fontMatches":"Výsledky hledání pro „{query}“: {count}","noFixedFonts":"Žádné neproporcionální písmo neodpovídá výrazu „{query}“.","noProportionalFonts":"Žádné proporcionální písmo neodpovídá výrazu „{query}“.","fontLoading":"Načítání nainstalovaných písem…","fontName":"Zadejte název libovolného nainstalovaného písma.","position":"{current} z {total}","scopedPosition":"{current} z {total} · {scope}","settings":"Nastavení","closeSettings":"Zavřít nastavení","proportionalFont":"Proporcionální písmo","fixedFont":"Písmo s pevnou šířkou","proportionalHint":"Zadejte název písma nebo vyberte nainstalované písmo.","fixedHint":"Používá se pro kód a další text s pevnou šířkou znaků.","textSize":"Velikost textu","automaticTextSize":"Automatická velikost textu","automatic":"Automaticky","lineSpacing":"Řádkování","pageWidth":"Limit šířky stránky","automaticPageWidth":"Automatická šířka stránky","cursor":"Řádek {line}, sloupec {column}","saving":"Ukládání…","unsaved":"Neuloženo","saved":"Uloženo","sizePx":"{size} px","ui":{"The isolated Print renderer stopped unexpectedly. Your document remains open.":"Samostatný vykreslovač tisku se neočekávaně zastavil. Dokument zůstává otevřený.","Markdown formatting":"Formátování Markdown","Undo":"Vrátit zpět","Redo":"Znovu","Bold (Ctrl+B)":"Tučné (Ctrl+B)","Bold":"Tučné","Italic (Ctrl+I)":"Kurzíva (Ctrl+I)","Italic":"Kurzíva","Strikethrough":"Přeškrtnutí","Cycle heading level (H1–H6, then normal text)":"Střídat úrovně nadpisu (H1–H6, poté běžný text)","Cycle heading level":"Střídat úrovně nadpisu","Bulleted list":"Seznam s odrážkami","Task list":"Seznam úkolů","Numbered list":"Číslovaný seznam","Quote":"Citace","Inline code":"Vložený kód","Code block":"Blok kódu","Link":"Odkaz","Insert table":"Vložit tabulku","Insert picture":"Vložit obrázek","Superscript":"Horní index","Subscript":"Dolní index","Underline":"Podtržení","Spoiler":"Skrytý text","Insert video":"Vložit video","Highlight":"Zvýraznění","Horizontal rule":"Vodorovná čára","Note":"Poznámka","Tip":"Tip pro čtenáře","Important":"Důležité","Warning":"Varování","Caution":"Upozornění","Insert alert":"Vložit upozornění","Edit Markdown":"Upravit Markdown","Return to reader":"Zpět do režimu čtení","New Markdown file (Ctrl+N)":"Nový soubor Markdown (Ctrl+N)","New Markdown file":"Nový soubor Markdown","Open Markdown file":"Otevřít soubor Markdown","Print (Ctrl+P)":"Tisk (Ctrl+P)","Print document":"Tisk dokumentu","Switch to dark mode":"Přepnout do tmavého režimu","Switch to light mode":"Přepnout na světlý režim","About Markdown Vision":"O Markdown Vision","Markdown editor":"Editor Markdown","Editor view":"Zobrazení editoru","Markdown":"Markdown","Markdown left, Visual right":"Markdown vlevo, vizuální editor vpravo","Split ↔":"Rozdělit ↔","Visual above Markdown":"Vizuální editor nad Markdownem","Split ↕":"Rozdělit ↕","Visual":"Vizuální","Save (Ctrl+S)":"Uložit (Ctrl+S)","Save":"Uložit","Save As (Ctrl+Shift+S)":"Uložit jako (Ctrl+Shift+S)","Save As…":"Uložit jako…","Markdown source":"Zdroj Markdown","Visual editor":"Vizuální editor","Visual editing restriction":"Omezení vizuální úpravy","Edit in Markdown":"Upravit v Markdown","Dismiss":"Zavřít oznámení","Markdown pane width":"Šířka panelu Markdown","Visual pane height":"Výška panelu vizuálního editoru","{percent}% Markdown":"{percent}% Markdown","{percent}% Visual":"{percent}% Vizuální","Save your changes?":"Uložit změny?","Save your current document before creating a new file.":"Před vytvořením nového souboru uložte aktuální dokument.","Cancel":"Zrušit","Discard changes":"Zahodit změny","Could not save the draft. Your edits are still open.":"Koncept se nepodařilo uložit. Vaše změny zůstaly v editoru.","Copy code":"Kopírovat kód","Code copied":"Kód zkopírován","Could not copy code":"Kód se nepodařilo zkopírovat","Code language":"Jazyk kódu","No language":"Bez jazyka","Automatic":"Automaticky","Could not open the print dialog.":"Nelze otevřít dialogové okno tisku.","{name} (part {part} of {count})":"{name} (část {part} z {count})","Whole document as a PDF file":"Celý dokument jako soubor PDF","Save as PDF":"Uložit jako PDF","Could not save the PDF file.":"Soubor PDF nelze uložit.","Longer than {count} pages. Choose a shorter part, or save the whole document as a PDF file.":"Delší než {count} stran. Vyberte kratší část nebo uložte celý dokument jako soubor PDF.","Print":"Tisk","What to print":"Co vytisknout","Whole document":"Celý dokument","Current section":"Aktuální oddíl","From the current section through":"Od aktuálního oddílu po","Estimated pages: {count}":"Odhadovaný počet stran: {count}","Finding sections…":"Hledání oddílů…","Longer than {count} pages. Choose a shorter part.":"Delší než {count} stran. Vyberte kratší část.","From the current position":"Od aktuální pozice","As much as fits in {count} pages":"Tolik, kolik se vejde na {count} stran","Back to footnote reference":"Zpět na odkaz na poznámku","Loading document…":"Načítání dokumentu…","Formatting is disabled because Markdown structure is uncertain in this source range.":"Formátování je vypnuto, protože struktura Markdownu v tomto rozsahu zdroje není jistá.","Loading stopped. This preview is incomplete.":"Načítání se zastavilo. Tento náhled není úplný.","Search could not be completed.":"Hledání se nepodařilo dokončit.","© 2026 Mark Lloyd":"© 2026 Mark Lloyd","GNU GPLv3 license":"Licence GNU GPLv3","Version {version}":"Verze {version}","Latest version: checking…":"Nejnovější verze: kontrola…","Latest version: {version}":"Nejnovější verze: {version}","Latest compatible version: {version}":"Poslední kompatibilní verze: {version}","Update":"Aktualizovat","Check for updates":"Zkontrolovat aktualizace","Restart Markdown Vision":"Restartovat Markdown Vision","Unsupported architecture":"Nepodporovaná architektura","Unsupported platform":"Nepodporovaná platforma","Installer verification is unavailable":"Ověření instalátoru není k dispozici","Upgrade Markdown Vision":"Aktualizovat Markdown Vision","Download macOS update":"Stáhnout aktualizaci pro macOS","Download Linux update":"Stáhnout aktualizaci pro Linux","Release check failed":"Kontrola verze se nezdařila","Downloading and verifying the update. You may be asked to authenticate.":"Probíhá stahování a ověřování aktualizace. Můžete být požádáni o ověření totožnosti.","Update installed. Restart to use the new version.":"Aktualizace nainstalována. Chcete-li používat novou verzi, restartujte.","Update failed: {error}":"Aktualizace se nezdařila: {error}","Would you like Markdown Vision to open Markdown files by default?":"Chcete nastavit Markdown Vision jako výchozí aplikaci pro otevírání souborů Markdown?","Could not set Markdown Vision as the default Markdown app.":"Markdown Vision se nepodařilo nastavit jako výchozí aplikaci pro Markdown.","Download and run the Markdown Vision installer? Save any open documents first. Setup may ask to close Markdown Vision.":"Stáhnout a spustit instalační program Markdown Vision? Všechny otevřené dokumenty nejprve uložte. Instalační program může požádat o ukončení Markdown Vision.","Downloading and verifying update…":"Stahování a ověřování aktualizace…","Installer started.":"Instalační program byl spuštěn.","Could not download, verify, or start the installer. Please try again.":"Nelze stáhnout, ověřit nebo spustit instalační program. Zkuste to prosím znovu.","Text":"Text","Discard unsaved changes and restart?":"Zahodit neuložené změny a restartovat?","Could not restart: {error}":"Nelze restartovat: {error}","Discard your unsaved changes and open another document?":"Zahodit neuložené změny a otevřít jiný dokument?","Recover unsaved changes?":"Obnovit neuložené změny?","Markdown Vision closed before your changes to {name} were saved.":"Markdown Vision se zavřel dříve, než se uložily vaše změny v souboru {name}.","Recover":"Obnovit","The unsaved changes could not be recovered.":"Neuložené změny se nepodařilo obnovit.","The unsaved changes could not be recovered because the file changed after they were made.":"Neuložené změny se nepodařilo obnovit, protože se soubor po jejich provedení změnil.","The unsaved changes could not be recovered because the file could not be opened.":"Neuložené změny se nepodařilo obnovit, protože soubor nelze otevřít.","Go to JSON issue":"Přejít na problém v JSON","Format JSON":"Formátovat JSON","Valid JSON":"Platný JSON","Invalid JSON at line {line}, column {column}.":"Neplatný JSON na řádku {line}, ve sloupci {column}.","Duplicate JSON key at line {line}, column {column}.":"Duplicitní klíč JSON na řádku {line}, ve sloupci {column}.","JSON block is too large to check.":"Blok JSON je pro kontrolu příliš velký.","JSON block is too large to format.":"Blok JSON je pro formátování příliš velký.","Update text":"Aktualizovat text","Keep unchanged":"Ponechat beze změny","Previous section":"Předchozí oddíl","Next section":"Další oddíl","{count} word":"Slovo {count}","{count} words":"Slova {count}","Approximate word count: {count}":"Přibližný počet slov: {count}","Line {line}, column {column}":"Řádek {line}, sloupec {column}","Untitled.md":"Bez názvu.md","Double-click or press Alt+Enter to edit this item":"Položku upravíte dvojitým kliknutím nebo stisknutím Alt+Enter","Saving…":"Ukládání…","Unsaved":"Neuloženo","Saved":"Uloženo","Embedded content":"Vložený obsah","Edit table source":"Upravit zdroj tabulky","Select a cell to edit it or change the table. Press Alt+Enter while typing.":"Vyberte buňku a upravte ji nebo změňte tabulku. Během psaní stiskněte Alt+Enter.","This block contains formatting that needs to be edited in Markdown.":"Tento blok obsahuje formátování, které je třeba upravit v Markdownu.","Code contents":"Obsah kódu","Type directly to edit this indented code block.":"Obsah tohoto odsazeného bloku kódu upravíte přímým psaním.","Type directly in the code block to edit its contents. Use Markdown to edit the lines that mark where it starts and ends.":"Obsah upravte psaním přímo do bloku kódu. Řádky označující jeho začátek a konec upravte v Markdownu.","Use Edit item to change the text. To change the nesting, edit the list in Markdown.":"Text změníte volbou „Upravit položku seznamu“. Vnoření upravte přímo v seznamu v Markdownu.","Use Edit item or the checkboxes to change this list.":"Seznam změníte volbou „Upravit položku seznamu“ nebo pomocí zaškrtávacích políček.","Edit list item text":"Upravit text položky seznamu","Edit item text directly. Edit the list structure in Markdown.":"Text položky upravte přímo. Strukturu seznamu upravte v Markdownu.","Task":"Úkol","Edit item":"Upravit položku seznamu","List options":"Možnosti seznamu","This table needs to be edited in Markdown.":"Tuto tabulku je třeba upravit v Markdown.","Add text to this empty cell":"Přidejte text do této prázdné buňky","Edit this cell in Markdown":"Upravte tuto buňku v Markdown","Edit table cell":"Upravit buňku tabulky","Select a cell to edit it. You can edit the underlying table in Markdown.":"Vyberte buňku, kterou chcete upravit. Podkladovou tabulku můžete upravit v Markdownu.","This cell contains HTML. Edit this cell in Markdown.":"Tato buňka obsahuje HTML. Upravte ji v Markdownu.","This cell uses Markdown references. Edit this cell in Markdown.":"Tato buňka používá odkazy Markdownu. Upravte ji v Markdownu.","Type to edit this cell. Press Alt+Enter for table options.":"Pište přímo do této buňky. Možnosti tabulky zobrazíte stisknutím Alt+Enter.","Type directly in plain cells. Use table options or edit the Markdown for more complex content.":"Do buněk obsahujících pouze prostý text pište přímo. U složitějšího obsahu použijte možnosti tabulky nebo upravte Markdown.","Table options":"Možnosti tabulky","Edit note":"Upravit poznámku","Use Edit note to change supported footnote text.":"Pomocí Upravit poznámku můžete změnit podporovaný text poznámky pod čarou.","This layout uses HTML. Edit it in Markdown.":"Toto rozložení používá HTML. Upravte jej v Markdown.","Edit inline code":"Upravit vložený kód","Edit list structure in Markdown":"Upravit strukturu seznamu v Markdownu","Edit the plain list text directly. Edit the list structure in Markdown.":"Přímo upravte prostý text seznamu. Strukturu seznamu upravte v Markdownu.","Edit code in table cell":"Upravte kód v buňce tabulky","Edit table cell text":"Upravit text buňky tabulky","Edit preformatted text":"Upravit předformátovaný text","Edit disclosure title":"Upravit název rozbalovací části","Edit text":"Upravit text","Type in the cell text. Press Alt+Enter for cell options.":"Zadejte text buňky. Stisknutím Alt+Enter zobrazíte možnosti buňky.","Edit the text directly. Edit the surrounding structure in Markdown.":"Upravte text přímo. Upravte okolní strukturu v Markdown.","Edit structure in Markdown":"Upravte strukturu v Markdown","Edit quoted text":"Upravit citovaný text","Edit the plain text directly. Edit the quote structure in Markdown.":"Prostý text upravte přímo. Strukturu blokové citace upravte v Markdownu.","Edit heading text":"Upravit text nadpisu","Edit the heading text directly. Edit the heading style in Markdown.":"Přímo upravte text nadpisu. Upravte styl nadpisu v Markdown.","Heading style":"Styl nadpisu","Edit this item in Markdown":"Upravit tuto položku v Markdownu","Markdown only":"Pouze Markdown","Visual only":"Pouze vizuální editor","Action":"Akce","Apply":"Použít","The Markdown changed. Reopen this editor to try again.":"Markdown se změnil. Znovu otevřete tento editor a zkuste to znovu.","Edit list item":"Upravit položku seznamu","Item text (Markdown)":"Text položky (Markdown)","New item":"Nová položka seznamu","Enter item text or choose Remove item.":"Zadejte text položky nebo zvolte Odebrat položku.","Enter item text.":"Zadejte text položky.","Add item below":"Přidat položku níže","Remove item":"Odebrat položku","Remove image":"Odebrat obrázek","Indent under previous item":"Odsadit pod předchozí položku","Outdent item":"Zmenšit odsazení položky","This item has no parent to outdent from.":"Tato položka nemá nadřazenou položku, takže nelze zmenšit její odsazení.","Heading":"Nadpis","Edit footnote":"Upravit poznámku pod čarou","Note text":"Text poznámky pod čarou","Enter the note text on one line.":"Zadejte text poznámky na jeden řádek.","Cell text":"Text buňky","Add row below":"Přidejte řádek níže","Add column after":"Přidat sloupec za","New column":"Nový sloupec","Remove row":"Odebrat řádek","Remove column":"Odebrat sloupec","Align column left":"Zarovnat sloupec doleva","Center column":"Zarovnat obsah sloupce na střed","Align column right":"Zarovnat sloupec doprava","Cell text (Markdown)":"Text buňky (Markdown)","Close inline code before adding a line break.":"Před přidáním konce řádku zavřete vložený kód.","This cell text would change the table structure. Add a space before the separator in Markdown.":"Tento text buňky by změnil strukturu tabulky. Přidejte mezeru před oddělovač v Markdown.","Alt text":"Alternativní text","Link text (Markdown)":"Text odkazu (Markdown)","Image URL":"Adresa URL obrázku","Link URL":"URL odkazu","URL":"URL","Edit linked image":"Upravit propojený obrázek","Edit image":"Upravit obrázek","Video URL":"Adresa URL videa","Invalid video URL.":"Neplatná adresa URL videa.","Watch on YouTube":"Přehrát na YouTube","Edit link":"Upravit odkaz","Enter text without a closing bracket.":"Zadejte text bez uzavírací závorky.","Enter an HTTP or HTTPS URL without spaces or parentheses.":"Zadejte adresu URL HTTP nebo HTTPS bez mezer nebo závorek.","Number of columns (2–8)":"Počet sloupců (2–8)","Header {number}":"Záhlaví sloupce {number}","Cell":"Buňka","Open…":"Otevřít…","New":"Nové","Print…":"Tisk…","Close":"Zavřít","File":"Soubor","About Markdown Vision…":"O Markdown Vision…","Quit Markdown Vision":"Ukončete Markdown Vision","Quit":"Ukončit","Help":"Nápověda","Could not enumerate system fonts":"Nelze načíst seznam systémových písem","No system fonts found":"Nebyla nalezena žádná systémová písma","Could not open document":"Dokument nelze otevřít","The document could not be opened. Your current changes are still available. {message}":"Dokument nelze otevřít. Vaše aktuální změny jsou stále k dispozici. {message}","Discard your unsaved changes and close Markdown Vision?":"Zahodit neuložené změny a zavřít Markdown Vision?","Discard your unsaved changes and quit Markdown Vision?":"Zahodit neuložené změny a ukončit Markdown Vision?","Unknown confirmation request":"Neznámý požadavek na potvrzení","Keep editing":"Pokračovat v úpravách","Discard":"Zahodit","Unsaved changes":"Neuložené změny","The document is no longer open. Use Save As.":"Dokument již není otevřen. Použijte Uložit jako.","This file has mixed line endings or invalid UTF-8. Use Save As.":"Tento soubor má smíšené konce řádků nebo neplatné kódování UTF-8. Použijte „Uložit jako“.","Saving through a symbolic link is not supported. Use Save As.":"Ukládání prostřednictvím symbolického odkazu není podporováno. Použijte Uložit jako.","Invalid destination":"Neplatný cíl","The destination changed on disk. Use Save As to preserve your edits.":"Cílový soubor na disku se změnil. Chcete-li zachovat své úpravy, použijte „Uložit jako“.","The update process failed.":"Proces aktualizace se nezdařil.","Could not restore the open document.":"Otevřený dokument nelze obnovit.","Could not restart Markdown Vision.":"Nelze restartovat Markdown Vision.","Restart is not available on this platform.":"Restart není na této platformě k dispozici.","The update information is invalid.":"Informace o aktualizaci jsou neplatné.","Automatic updates require an installed DEB or RPM package.":"Automatické aktualizace vyžadují nainstalovaný balíček DEB nebo RPM.","This architecture is not supported.":"Tato architektura není podporována.","Could not identify the Linux distribution.":"Nelze identifikovat distribuci Linux.","The RPM package manager is unavailable.":"Správce balíčků RPM není k dispozici.","Markdown Vision is not installed as a compatible RPM package.":"Markdown Vision není nainstalován jako kompatibilní balíček RPM.","This update is not newer than the installed package.":"Tato aktualizace není novější než nainstalovaný balíček.","The Debian package manager is unavailable.":"Správce balíčků Debian je nedostupný.","Markdown Vision is not installed as a DEB package.":"Markdown Vision není nainstalován jako balíček DEB.","Could not determine the installed version.":"Nelze určit nainstalovanou verzi.","Could not compare package versions.":"Verze balíčků nelze porovnat.","Could not create a temporary download folder.":"Nelze vytvořit dočasnou složku pro stahování.","Could not start the download.":"Stahování nelze spustit.","The update could not be downloaded.":"Aktualizaci nelze stáhnout.","Could not verify the update.":"Aktualizaci nelze ověřit.","The downloaded update failed verification.":"Ověření stažené aktualizace se nezdařilo.","Could not inspect the update package.":"Aktualizační balíček nelze zkontrolovat.","The downloaded package has unexpected metadata.":"Stažený balíček obsahuje neočekávaná metadata.","Version":"Verze","Could not start the system installer.":"Nelze spustit instalační program systému.","Installation was cancelled or failed. Please try again.":"Instalace byla zrušena nebo selhala. Zkuste to prosím znovu.","Could not verify the installed update.":"Nelze ověřit nainstalovanou aktualizaci.","The installer did not update Markdown Vision to the expected version.":"Instalační program neaktualizoval Markdown Vision na očekávanou verzi.","Automatic DEB updates are only available on Linux.":"Automatické aktualizace DEB jsou dostupné pouze u Linux.","Markdown Vision Native":"Markdown Vision Native","Markdown Vision could not read this file.":"Markdown Vision nemohl přečíst tento soubor.","Markdown files":"Soubory Markdown","Text files":"Textové soubory","All files":"Všechny soubory","Save Markdown file":"Uložte soubor Markdown","This document is no longer open. Reopen the file or use Save As.":"Tento dokument již není otevřen. Znovu otevřete soubor nebo použijte Uložit jako.","Use Save As to create a UTF-8 copy of this file.":"Pomocí „Uložit jako“ vytvořte kopii tohoto souboru v kódování UTF-8.","This file uses mixed line endings. Use Save As to create a copy with consistent line endings.":"Tento soubor používá různé typy konců řádků. Pomocí „Uložit jako“ vytvořte kopii s jednotnými konci řádků.","Windows could not open the Save As dialog.":"Windows nemohl otevřít dialogové okno Uložit jako.","The draft could not be encoded as UTF-8.":"Návrh nelze zakódovat jako UTF-8.","Windows could not read the selected destination.":"Windows nemohl přečíst vybraný cíl.","The file changed on disk or is unavailable. Use Save As to keep your edits in a separate copy.":"Soubor se na disku změnil nebo je nedostupný. Chcete-li uložit své úpravy v samostatné kopii, použijte Uložit jako.","Windows could not save the file. Check that the file is writable, or use Save As.":"Windows nemohl uložit soubor. Zkontrolujte, zda je soubor zapisovatelný, nebo použijte Uložit jako.","Windows could not restore the original file during the save. The original is at {path}.":"Windows nemohl během ukládání obnovit původní soubor. Původní soubor najdete zde: {path}.","The save request could not be completed.":"Požadavek na uložení nebylo možné dokončit.","Markdown Vision could not prepare its application files in your local app data folder.":"Markdown Vision nemohl připravit své aplikační soubory ve vaší místní datové složce aplikace.","Microsoft Edge WebView2 Runtime is required.":"Je vyžadován běhový modul Microsoft Edge WebView2.","Markdown Vision could not start. {error}":"Markdown Vision nelze spustit. {error}","Unknown native method: {method}":"Neznámá nativní metoda: {method}","Heading {level}":"Nadpis {level}","Remove link":"Odebrat odkaz","link text":"text odkazu"}},
  "nl": {"searchText":"Zoeken in tekst","searchPanel":"Zoeken in tekst","words":{"one":"{count} woord","other":"{count} woorden"},"search":{"one":"{count} zoekresultaat","other":"{count} zoekresultaten"},"sourceOnly":"Alleen Markdown","visualOnly":"Alleen visuele editor","previousMatch":"Vorig zoekresultaat","nextMatch":"Volgend zoekresultaat","closeSearch":"Zoekopdracht sluiten","fixedFonts":"Beschikbare lettertypen met vaste breedte: {count}","proportionalFonts":"Beschikbare lettertypen met variabele breedte: {count}","fontMatches":"Zoekresultaten voor ‘{query}’: {count}","noFixedFonts":"Er zijn geen lettertypen met een vaste breedte die overeenkomen met ‘{query}’.","noProportionalFonts":"Er zijn geen lettertypen met variabele breedte die overeenkomen met ‘{query}’.","fontLoading":"Geïnstalleerde lettertypen laden…","fontName":"Voer de naam van een geïnstalleerd lettertype in.","position":"{current} van {total}","scopedPosition":"{current} van {total} · {scope}","settings":"Instellingen","closeSettings":"Instellingen sluiten","proportionalFont":"Lettertype met variabele breedte","fixedFont":"Lettertype met vaste breedte","proportionalHint":"Typ een lettertypenaam of kies een geïnstalleerd lettertype.","fixedHint":"Gebruikt voor code en andere tekst met vaste tekenbreedte.","textSize":"Tekstgrootte","automaticTextSize":"Automatische tekstgrootte","automatic":"Automatisch","lineSpacing":"Regelafstand","pageWidth":"Limiet voor paginabreedte","automaticPageWidth":"Automatische paginabreedte","cursor":"Regel {line}, kolom {column}","saving":"Opslaan…","unsaved":"Niet opgeslagen","saved":"Opgeslagen","sizePx":"{size} px","ui":{"The isolated Print renderer stopped unexpectedly. Your document remains open.":"De geïsoleerde Print-renderer is onverwacht gestopt. Je document blijft open.","Markdown formatting":"Markdown-opmaak","Undo":"Ongedaan maken","Redo":"Opnieuw uitvoeren","Bold (Ctrl+B)":"Vet (Ctrl+B)","Bold":"Vet","Italic (Ctrl+I)":"Cursief (Ctrl+I)","Italic":"Cursief","Strikethrough":"Doorhalen","Cycle heading level (H1–H6, then normal text)":"Kopniveau doorlopen (H1–H6, daarna gewone tekst)","Cycle heading level":"Kopniveau doorlopen","Bulleted list":"Lijst met opsommingstekens","Task list":"Takenlijst","Numbered list":"Genummerde lijst","Quote":"Citaat","Inline code":"Inline-code","Code block":"Codeblok","Link":"Koppeling","Insert table":"Tabel invoegen","Insert picture":"Afbeelding invoegen","Superscript":"Superschrift","Subscript":"Onderindex","Underline":"Onderstrepen","Spoiler":"Verborgen tekst","Insert video":"Video invoegen","Highlight":"Markeren","Horizontal rule":"Horizontale lijn","Note":"Opmerking","Tip":"Advies","Important":"Belangrijk","Warning":"Waarschuwing","Caution":"Let op","Insert alert":"Melding invoegen","Edit Markdown":"Bewerk Markdown","Return to reader":"Terug naar leesweergave","New Markdown file (Ctrl+N)":"Nieuw Markdown-bestand (Ctrl+N)","New Markdown file":"Nieuw Markdown-bestand","Open Markdown file":"Open het Markdown-bestand","Print (Ctrl+P)":"Afdrukken (Ctrl+P)","Print document":"Document afdrukken","Switch to dark mode":"Schakel over naar de donkere modus","Switch to light mode":"Overschakelen naar lichte modus","About Markdown Vision":"Over Markdown Vision","Markdown editor":"Markdown-editor","Editor view":"Editorweergave","Markdown":"Markdown","Markdown left, Visual right":"Markdown links, visuele editor rechts","Split ↔":"Splitsen ↔","Visual above Markdown":"Visuele editor boven Markdown","Split ↕":"Splitsen ↕","Visual":"Visueel","Save (Ctrl+S)":"Opslaan (Ctrl+S)","Save":"Opslaan","Save As (Ctrl+Shift+S)":"Opslaan als (Ctrl+Shift+S)","Save As…":"Opslaan als…","Markdown source":"Markdown-bron","Visual editor":"Visuele editor","Visual editing restriction":"Beperking voor visuele bewerking","Edit in Markdown":"Bewerken in Markdown","Dismiss":"Melding sluiten","Markdown pane width":"Breedte van het Markdown-paneel","Visual pane height":"Hoogte van het visuele paneel","{percent}% Markdown":"{percent}% Markdown","{percent}% Visual":"{percent}% Visueel","Save your changes?":"Uw wijzigingen opslaan?","Save your current document before creating a new file.":"Sla uw huidige document op voordat u een nieuw bestand maakt.","Cancel":"Annuleer","Discard changes":"Wijzigingen verwerpen","Could not save the draft. Your edits are still open.":"Het concept kon niet worden opgeslagen. Uw wijzigingen staan nog in de editor.","Copy code":"Kopieer code","Code copied":"Code gekopieerd","Could not copy code":"Kon de code niet kopiëren","Code language":"Codetaal","No language":"Geen taal","Automatic":"Automatisch","Could not open the print dialog.":"Kon het afdrukdialoogvenster niet openen.","{name} (part {part} of {count})":"{name} (deel {part} van {count})","Whole document as a PDF file":"Het hele document als pdf-bestand","Save as PDF":"Opslaan als pdf","Could not save the PDF file.":"Kan het pdf-bestand niet opslaan.","Longer than {count} pages. Choose a shorter part, or save the whole document as a PDF file.":"Langer dan {count} pagina’s. Kies een korter deel of sla het hele document op als pdf-bestand.","Print":"Afdrukken","What to print":"Wat afdrukken","Whole document":"Het hele document","Current section":"Huidige sectie","From the current section through":"Van de huidige sectie tot en met","Estimated pages: {count}":"Geschat aantal pagina’s: {count}","Finding sections…":"Secties zoeken…","Longer than {count} pages. Choose a shorter part.":"Langer dan {count} pagina’s. Kies een korter deel.","From the current position":"Vanaf de huidige positie","As much as fits in {count} pages":"Zoveel als past op {count} pagina’s","Back to footnote reference":"Terug naar de voetnootverwijzing","Loading document…":"Document laden…","Formatting is disabled because Markdown structure is uncertain in this source range.":"Opmaak is uitgeschakeld omdat de Markdown-structuur voor dit bronbereik onzeker is.","Loading stopped. This preview is incomplete.":"Het laden is gestopt. Dit voorbeeld is onvolledig.","Search could not be completed.":"Zoeken kon niet worden voltooid.","© 2026 Mark Lloyd":"© 2026 Mark Lloyd","GNU GPLv3 license":"GNU GPLv3-licentie","Version {version}":"Versie {version}","Latest version: checking…":"Nieuwste versie: controleren…","Latest version: {version}":"Nieuwste versie: {version}","Latest compatible version: {version}":"Nieuwste compatibele versie: {version}","Update":"Bijwerken","Check for updates":"Controleer op updates","Restart Markdown Vision":"Start Markdown Vision opnieuw","Unsupported architecture":"Niet-ondersteunde architectuur","Unsupported platform":"Niet-ondersteund platform","Installer verification is unavailable":"Verificatie van het installatiebestand is niet beschikbaar","Upgrade Markdown Vision":"Markdown Vision bijwerken","Download macOS update":"macOS-update downloaden","Download Linux update":"Linux-update downloaden","Release check failed":"Versiecontrole mislukt","Downloading and verifying the update. You may be asked to authenticate.":"De update wordt gedownload en gecontroleerd. Mogelijk wordt u gevraagd uw identiteit te bevestigen.","Update installed. Restart to use the new version.":"Update geïnstalleerd. Start opnieuw op om de nieuwe versie te gebruiken.","Update failed: {error}":"Update mislukt: {error}","Would you like Markdown Vision to open Markdown files by default?":"Wilt u Markdown Vision instellen als standaardapp voor het openen van Markdown-bestanden?","Could not set Markdown Vision as the default Markdown app.":"Markdown Vision kan niet worden ingesteld als de standaardapp voor Markdown.","Download and run the Markdown Vision installer? Save any open documents first. Setup may ask to close Markdown Vision.":"Wilt u het Markdown Vision-installatieprogramma downloaden en uitvoeren? Sla eventuele geopende documenten eerst op. Het installatieprogramma vraagt mogelijk om Markdown Vision te sluiten.","Downloading and verifying update…":"Update downloaden en verifiëren…","Installer started.":"Het installatieprogramma is gestart.","Could not download, verify, or start the installer. Please try again.":"Kan het installatieprogramma niet downloaden, verifiëren of starten. Probeer het opnieuw.","Text":"Tekst","Discard unsaved changes and restart?":"Niet-opgeslagen wijzigingen verwerpen en opnieuw opstarten?","Could not restart: {error}":"Kan niet opnieuw opstarten: {error}","Discard your unsaved changes and open another document?":"Uw niet-opgeslagen wijzigingen verwerpen en een ander document openen?","Recover unsaved changes?":"Niet-opgeslagen wijzigingen herstellen?","Markdown Vision closed before your changes to {name} were saved.":"Markdown Vision is gesloten voordat uw wijzigingen in {name} waren opgeslagen.","Recover":"Herstellen","The unsaved changes could not be recovered.":"De niet-opgeslagen wijzigingen konden niet worden hersteld.","The unsaved changes could not be recovered because the file changed after they were made.":"De niet-opgeslagen wijzigingen konden niet worden hersteld omdat het bestand daarna is gewijzigd.","The unsaved changes could not be recovered because the file could not be opened.":"De niet-opgeslagen wijzigingen konden niet worden hersteld omdat het bestand niet kon worden geopend.","Go to JSON issue":"Naar JSON-probleem","Format JSON":"JSON opmaken","Valid JSON":"Geldige JSON","Invalid JSON at line {line}, column {column}.":"Ongeldige JSON op regel {line}, kolom {column}.","Duplicate JSON key at line {line}, column {column}.":"Dubbele JSON-sleutel op regel {line}, kolom {column}.","JSON block is too large to check.":"JSON-blok is te groot om te controleren.","JSON block is too large to format.":"JSON-blok is te groot om op te maken.","Update text":"Tekst bijwerken","Keep unchanged":"Ongewijzigd laten","Previous section":"Vorige sectie","Next section":"Volgende sectie","{count} word":"{count}-woord","{count} words":"{count}-woorden","Approximate word count: {count}":"Geschat aantal woorden: {count}","Line {line}, column {column}":"Regel {line}, kolom {column}","Untitled.md":"Naamloos.md","Double-click or press Alt+Enter to edit this item":"Dubbelklik of druk op Alt+Enter om dit item te bewerken","Saving…":"Opslaan…","Unsaved":"Niet opgeslagen","Saved":"Opgeslagen","Embedded content":"Ingesloten inhoud","Edit table source":"Tabelbron bewerken","Select a cell to edit it or change the table. Press Alt+Enter while typing.":"Selecteer een cel om deze te bewerken of de tabel te wijzigen. Druk tijdens het typen op Alt+Enter.","This block contains formatting that needs to be edited in Markdown.":"Dit blok bevat opmaak die moet worden bewerkt in Markdown.","Code contents":"Code-inhoud","Type directly to edit this indented code block.":"Typ rechtstreeks in dit ingesprongen codeblok om het te bewerken.","Type directly in the code block to edit its contents. Use Markdown to edit the lines that mark where it starts and ends.":"Typ rechtstreeks in het codeblok om de inhoud te bewerken. Bewerk de regels die het begin en einde markeren in Markdown.","Use Edit item to change the text. To change the nesting, edit the list in Markdown.":"Gebruik ‘Lijstitem bewerken’ om de tekst te wijzigen. Bewerk de lijst in Markdown om de inspringniveaus te wijzigen.","Use Edit item or the checkboxes to change this list.":"Gebruik ‘Lijstitem bewerken’ of de selectievakjes om de lijst te wijzigen.","Edit list item text":"Tekst van lijstitem bewerken","Edit item text directly. Edit the list structure in Markdown.":"Bewerk de itemtekst rechtstreeks. Bewerk de lijststructuur in Markdown.","Task":"Taak","Edit item":"Lijstitem bewerken","List options":"Lijstopties","This table needs to be edited in Markdown.":"Deze tabel moet worden bewerkt in Markdown.","Add text to this empty cell":"Voeg tekst toe aan deze lege cel","Edit this cell in Markdown":"Bewerk deze cel in Markdown","Edit table cell":"Tabelcel bewerken","Select a cell to edit it. You can edit the underlying table in Markdown.":"Selecteer een cel om deze te bewerken. U kunt de onderliggende tabel bewerken in Markdown.","This cell contains HTML. Edit this cell in Markdown.":"Deze cel bevat HTML. Bewerk deze cel in Markdown.","This cell uses Markdown references. Edit this cell in Markdown.":"Deze cel gebruikt Markdown-referenties. Bewerk deze cel in Markdown.","Type to edit this cell. Press Alt+Enter for table options.":"Typ om deze cel te bewerken. Druk op Alt+Enter voor tabelopties.","Type directly in plain cells. Use table options or edit the Markdown for more complex content.":"Typ rechtstreeks in cellen met alleen platte tekst. Gebruik tabelopties of bewerk de Markdown voor complexere inhoud.","Table options":"Tabelopties","Edit note":"Voetnoot bewerken","Use Edit note to change supported footnote text.":"Gebruik ‘Voetnoot bewerken’ om de bewerkbare tekst van de voetnoot te wijzigen.","This layout uses HTML. Edit it in Markdown.":"Deze lay-out maakt gebruik van HTML. Bewerk het in Markdown.","Edit inline code":"Inlinecode bewerken","Edit list structure in Markdown":"Bewerk de lijststructuur in Markdown","Edit the plain list text directly. Edit the list structure in Markdown.":"Bewerk de gewone lijsttekst rechtstreeks. Bewerk de lijststructuur in Markdown.","Edit code in table cell":"Bewerk code in tabelcel","Edit table cell text":"Tabelceltekst bewerken","Edit preformatted text":"Bewerk vooraf opgemaakte tekst","Edit disclosure title":"Titel van uitklapbare sectie bewerken","Edit text":"Tekst bewerken","Type in the cell text. Press Alt+Enter for cell options.":"Typ de celtekst. Druk op Alt+Enter voor celopties.","Edit the text directly. Edit the surrounding structure in Markdown.":"Bewerk de tekst direct. Bewerk de omringende structuur in Markdown.","Edit structure in Markdown":"Structuur bewerken in Markdown","Edit quoted text":"Bewerk de geciteerde tekst","Edit the plain text directly. Edit the quote structure in Markdown.":"Bewerk de platte tekst rechtstreeks. Bewerk de structuur van het citaatblok in Markdown.","Edit heading text":"Koptekst bewerken","Edit the heading text directly. Edit the heading style in Markdown.":"Bewerk de koptekst rechtstreeks. Bewerk de kopstijl in Markdown.","Heading style":"Kopstijl","Edit this item in Markdown":"Bewerk dit item in Markdown","Markdown only":"Alleen Markdown","Visual only":"Alleen visuele editor","Action":"Actie","Apply":"Toepassen","The Markdown changed. Reopen this editor to try again.":"De Markdown is gewijzigd. Open deze editor opnieuw om het nogmaals te proberen.","Edit list item":"Lijstitem bewerken","Item text (Markdown)":"Tekst van het lijstitem (Markdown)","New item":"Nieuw lijstitem","Enter item text or choose Remove item.":"Voer de tekst van het lijstitem in of kies ‘Lijstitem verwijderen’.","Enter item text.":"Voer de tekst van het lijstitem in.","Add item below":"Voeg hieronder een item toe","Remove item":"Lijstitem verwijderen","Remove image":"Afbeelding verwijderen","Indent under previous item":"Inspringen onder vorig item","Outdent item":"Lijstitem minder inspringen","This item has no parent to outdent from.":"Dit lijstitem heeft geen bovenliggend item en kan niet minder worden ingesprongen.","Heading":"Kop","Edit footnote":"Voetnoot bewerken","Note text":"Voetnoottekst","Enter the note text on one line.":"Voer de voetnoottekst op één regel in.","Cell text":"Celtekst","Add row below":"Voeg hieronder een rij toe","Add column after":"Kolom erna toevoegen","New column":"Nieuwe kolom","Remove row":"Rij verwijderen","Remove column":"Kolom verwijderen","Align column left":"Kolom links uitlijnen","Center column":"Kolominhoud centreren","Align column right":"Kolom rechts uitlijnen","Cell text (Markdown)":"Celtekst (Markdown)","Close inline code before adding a line break.":"Sluit de inlinecode voordat u een regeleinde toevoegt.","This cell text would change the table structure. Add a space before the separator in Markdown.":"Deze celtekst zou de tabelstructuur veranderen. Voeg een spatie toe vóór het scheidingsteken in Markdown.","Alt text":"Alt-tekst","Link text (Markdown)":"Linktekst (Markdown)","Image URL":"Afbeeldings-URL","Link URL":"Link-URL","URL":"URL","Edit linked image":"Gekoppelde afbeelding bewerken","Edit image":"Afbeelding bewerken","Video URL":"Video-URL","Invalid video URL.":"Ongeldige video-URL.","Watch on YouTube":"Bekijken op YouTube","Edit link":"Link bewerken","Enter text without a closing bracket.":"Voer tekst in zonder haakje sluiten.","Enter an HTTP or HTTPS URL without spaces or parentheses.":"Voer een HTTP- of HTTPS-URL in zonder spaties of haakjes.","Number of columns (2–8)":"Aantal kolommen (2–8)","Header {number}":"Kolomkop {number}","Cell":"Cel","Open…":"Openen…","New":"Nieuw","Print…":"Afdrukken…","Close":"Sluiten","File":"Bestand","About Markdown Vision…":"Over Markdown Vision…","Quit Markdown Vision":"Sluit Markdown Vision af","Quit":"Afsluiten","Help":"Help","Could not enumerate system fonts":"Kan de lijst met systeemlettertypen niet ophalen","No system fonts found":"Geen systeemlettertypen gevonden","Could not open document":"Kan document niet openen","The document could not be opened. Your current changes are still available. {message}":"Het document kon niet worden geopend. Uw huidige wijzigingen zijn nog steeds beschikbaar. {message}","Discard your unsaved changes and close Markdown Vision?":"Uw niet-opgeslagen wijzigingen verwerpen en Markdown Vision sluiten?","Discard your unsaved changes and quit Markdown Vision?":"Uw niet-opgeslagen wijzigingen verwerpen en Markdown Vision afsluiten?","Unknown confirmation request":"Onbekend bevestigingsverzoek","Keep editing":"Blijf bewerken","Discard":"Verwerpen","Unsaved changes":"Niet-opgeslagen wijzigingen","The document is no longer open. Use Save As.":"Het document is niet langer geopend. Gebruik Opslaan als.","This file has mixed line endings or invalid UTF-8. Use Save As.":"Dit bestand heeft verschillende regeleinden of ongeldige UTF-8-codering. Gebruik ‘Opslaan als’.","Saving through a symbolic link is not supported. Use Save As.":"Opslaan via een symbolische link wordt niet ondersteund. Gebruik Opslaan als.","Invalid destination":"Ongeldige bestemming","The destination changed on disk. Use Save As to preserve your edits.":"Het doelbestand op schijf is gewijzigd. Gebruik ‘Opslaan als’ om uw wijzigingen te bewaren.","The update process failed.":"Het updateproces is mislukt.","Could not restore the open document.":"Kan het geopende document niet herstellen.","Could not restart Markdown Vision.":"Kan Markdown Vision niet opnieuw opstarten.","Restart is not available on this platform.":"Opnieuw opstarten is niet beschikbaar op dit platform.","The update information is invalid.":"De update-informatie is ongeldig.","Automatic updates require an installed DEB or RPM package.":"Voor automatische updates is een geïnstalleerd DEB- of RPM-pakket vereist.","This architecture is not supported.":"Deze architectuur wordt niet ondersteund.","Could not identify the Linux distribution.":"Kan de Linux-distributie niet identificeren.","The RPM package manager is unavailable.":"De RPM-pakketbeheerder is niet beschikbaar.","Markdown Vision is not installed as a compatible RPM package.":"Markdown Vision is niet geïnstalleerd als een compatibel RPM-pakket.","This update is not newer than the installed package.":"Deze update is niet nieuwer dan het geïnstalleerde pakket.","The Debian package manager is unavailable.":"De pakketbeheerder van Debian is niet beschikbaar.","Markdown Vision is not installed as a DEB package.":"Markdown Vision is niet geïnstalleerd als DEB-pakket.","Could not determine the installed version.":"Kan de geïnstalleerde versie niet bepalen.","Could not compare package versions.":"Kan pakketversies niet vergelijken.","Could not create a temporary download folder.":"Kan geen tijdelijke downloadmap maken.","Could not start the download.":"Kan het downloaden niet starten.","The update could not be downloaded.":"De update kon niet worden gedownload.","Could not verify the update.":"Kan de update niet verifiëren.","The downloaded update failed verification.":"De verificatie van de gedownloade update is mislukt.","Could not inspect the update package.":"Kan het updatepakket niet inspecteren.","The downloaded package has unexpected metadata.":"Het gedownloade pakket bevat onverwachte metagegevens.","Version":"Versie","Could not start the system installer.":"Kan het systeeminstallatieprogramma niet starten.","Installation was cancelled or failed. Please try again.":"De installatie is geannuleerd of mislukt. Probeer het opnieuw.","Could not verify the installed update.":"Kan de geïnstalleerde update niet verifiëren.","The installer did not update Markdown Vision to the expected version.":"Het installatieprogramma heeft Markdown Vision niet bijgewerkt naar de verwachte versie.","Automatic DEB updates are only available on Linux.":"Automatische DEB-updates zijn alleen beschikbaar op Linux.","Markdown Vision Native":"Markdown Vision Native","Markdown Vision could not read this file.":"Markdown Vision kan dit bestand niet lezen.","Markdown files":"Markdown-bestanden","Text files":"Tekstbestanden","All files":"Alle bestanden","Save Markdown file":"Markdown-bestand opslaan","This document is no longer open. Reopen the file or use Save As.":"Dit document is niet langer geopend. Open het bestand opnieuw of gebruik Opslaan als.","Use Save As to create a UTF-8 copy of this file.":"Gebruik Opslaan als om een UTF-8-kopie van dit bestand te maken.","This file uses mixed line endings. Use Save As to create a copy with consistent line endings.":"Dit bestand gebruikt gemengde regeleinden. Gebruik Opslaan als om een kopie met consistente regeleinden te maken.","Windows could not open the Save As dialog.":"Windows kan het dialoogvenster Opslaan als niet openen.","The draft could not be encoded as UTF-8.":"Het concept kan niet worden gecodeerd als UTF-8.","Windows could not read the selected destination.":"Windows kan de geselecteerde bestemming niet lezen.","The file changed on disk or is unavailable. Use Save As to keep your edits in a separate copy.":"Het bestand is gewijzigd op schijf of is niet beschikbaar. Gebruik Opslaan als om uw bewerkingen in een aparte kopie te bewaren.","Windows could not save the file. Check that the file is writable, or use Save As.":"Windows kan het bestand niet opslaan. Controleer of het bestand beschrijfbaar is, of gebruik Opslaan als.","Windows could not restore the original file during the save. The original is at {path}.":"Windows kon het originele bestand niet herstellen tijdens het opslaan. Het origineel staat op {path}.","The save request could not be completed.":"Het opslagverzoek kon niet worden voltooid.","Markdown Vision could not prepare its application files in your local app data folder.":"Markdown Vision kan de applicatiebestanden in uw lokale app-gegevensmap niet voorbereiden.","Microsoft Edge WebView2 Runtime is required.":"Microsoft Edge WebView2 Runtime is vereist.","Markdown Vision could not start. {error}":"Markdown Vision kon niet starten. {error}","Unknown native method: {method}":"Onbekende native methode: {method}","Heading {level}":"Kop {level}","Remove link":"Link verwijderen","link text":"linktekst"}},
  "fr": {"searchText":"Rechercher dans le texte","searchPanel":"Recherche dans le texte","words":{"one":"{count} mot","other":"{count} mots"},"search":{"one":"{count} résultat de recherche","other":"{count} résultats de recherche"},"sourceOnly":"Markdown uniquement","visualOnly":"Éditeur visuel uniquement","previousMatch":"Résultat précédent","nextMatch":"Résultat suivant","closeSearch":"Fermer la recherche","fixedFonts":"Nombre de polices à chasse fixe disponibles : {count}","proportionalFonts":"Nombre de polices proportionnelles disponibles : {count}","fontMatches":"Résultats pour « {query} » : {count}","noFixedFonts":"Aucune police à chasse fixe ne correspond à « {query} ».","noProportionalFonts":"Aucune police proportionnelle ne correspond à « {query} ».","fontLoading":"Chargement des polices installées…","fontName":"Entrez le nom de n’importe quelle police installée.","position":"{current} sur {total}","scopedPosition":"{current} sur {total} · {scope}","settings":"Paramètres","closeSettings":"Fermer les paramètres","proportionalFont":"Police proportionnelle","fixedFont":"Police à chasse fixe","proportionalHint":"Tapez un nom de police ou choisissez une police installée.","fixedHint":"Utilisée pour le code et tout autre texte à espacement fixe.","textSize":"Taille du texte","automaticTextSize":"Taille du texte automatique","automatic":"Automatique","lineSpacing":"Espacement des lignes","pageWidth":"Limite de largeur de page","automaticPageWidth":"Largeur de page automatique","cursor":"Ligne {line}, colonne {column}","saving":"Enregistrement…","unsaved":"Non enregistré","saved":"Enregistré","sizePx":"{size} px","ui":{"The isolated Print renderer stopped unexpectedly. Your document remains open.":"Le moteur de rendu d’impression isolé s’est arrêté de façon inattendue. Votre document reste ouvert.","Markdown formatting":"Formatage Markdown","Undo":"Annuler","Redo":"Refaire","Bold (Ctrl+B)":"Gras (Ctrl+B)","Bold":"Gras","Italic (Ctrl+I)":"Italique (Ctrl+I)","Italic":"Italique","Strikethrough":"Barré","Cycle heading level (H1–H6, then normal text)":"Parcourir les niveaux de titre (H1–H6, puis texte normal)","Cycle heading level":"Parcourir les niveaux de titre","Bulleted list":"Liste à puces","Task list":"Liste des tâches","Numbered list":"Liste numérotée","Quote":"Citation","Inline code":"Code en ligne","Code block":"Bloc de code","Link":"Lien","Insert table":"Insérer un tableau","Insert picture":"Insérer une image","Superscript":"Exposant","Subscript":"Indice","Underline":"Souligner","Spoiler":"Texte masqué","Insert video":"Insérer une vidéo","Highlight":"Surligner","Horizontal rule":"Ligne horizontale","Note":"Remarque","Tip":"Conseil","Important":"Important à savoir","Warning":"Avertissement","Caution":"Prudence","Insert alert":"Insérer une alerte","Edit Markdown":"Modifier Markdown","Return to reader":"Revenir au mode lecture","New Markdown file (Ctrl+N)":"Nouveau fichier Markdown (Ctrl+N)","New Markdown file":"Nouveau fichier Markdown","Open Markdown file":"Ouvrir le fichier Markdown","Print (Ctrl+P)":"Imprimer (Ctrl+P)","Print document":"Imprimer le document","Switch to dark mode":"Passer en mode sombre","Switch to light mode":"Passer au mode clair","About Markdown Vision":"À propos de Markdown Vision","Markdown editor":"Éditeur Markdown","Editor view":"Vue d’édition","Markdown":"Markdown","Markdown left, Visual right":"Markdown à gauche, éditeur visuel à droite","Split ↔":"Scinder ↔","Visual above Markdown":"Éditeur visuel au-dessus de Markdown","Split ↕":"Scinder ↕","Visual":"Visuel","Save (Ctrl+S)":"Enregistrer (Ctrl+S)","Save":"Enregistrer","Save As (Ctrl+Shift+S)":"Enregistrer sous (Ctrl+Shift+S)","Save As…":"Enregistrer sous…","Markdown source":"Source Markdown","Visual editor":"Éditeur visuel","Visual editing restriction":"Restriction d’édition visuelle","Edit in Markdown":"Modifier dans Markdown","Dismiss":"Fermer la notification","Markdown pane width":"Largeur du volet Markdown","Visual pane height":"Hauteur du volet visuel","{percent}% Markdown":"{percent}% Markdown","{percent}% Visual":"{percent}% Visuel","Save your changes?":"Enregistrer vos modifications ?","Save your current document before creating a new file.":"Enregistrez votre document actuel avant de créer un nouveau fichier.","Cancel":"Annuler","Discard changes":"Abandonner les modifications","Could not save the draft. Your edits are still open.":"Impossible d’enregistrer le brouillon. Vos modifications sont toujours dans l’éditeur.","Copy code":"Copier le code","Code copied":"Code copié","Could not copy code":"Impossible de copier le code","Code language":"Langage du code","No language":"Aucun langage","Automatic":"Automatique","Could not open the print dialog.":"Impossible d’ouvrir la boîte de dialogue d’impression.","{name} (part {part} of {count})":"{name} (partie {part} sur {count})","Whole document as a PDF file":"Tout le document dans un fichier PDF","Save as PDF":"Enregistrer en PDF","Could not save the PDF file.":"Impossible d’enregistrer le fichier PDF.","Longer than {count} pages. Choose a shorter part, or save the whole document as a PDF file.":"Plus de {count} pages. Choisissez une partie plus courte ou enregistrez tout le document dans un fichier PDF.","Print":"Imprimer","What to print":"Que faut-il imprimer","Whole document":"Tout le document","Current section":"Section actuelle","From the current section through":"De la section actuelle jusqu’à","Estimated pages: {count}":"Nombre de pages estimé : {count}","Finding sections…":"Recherche des sections…","Longer than {count} pages. Choose a shorter part.":"Plus de {count} pages. Choisissez une partie plus courte.","From the current position":"À partir de la position actuelle","As much as fits in {count} pages":"Autant que possible sur {count} pages","Back to footnote reference":"Retour à l’appel de note","Loading document…":"Chargement du document…","Formatting is disabled because Markdown structure is uncertain in this source range.":"La mise en forme est désactivée, car la structure Markdown de cette plage source est incertaine.","Loading stopped. This preview is incomplete.":"Le chargement est arrêté. Cet aperçu est incomplet.","Search could not be completed.":"La recherche n'a pas pu aboutir.","© 2026 Mark Lloyd":"© 2026 Mark Lloyd","GNU GPLv3 license":"Licence GNU GPLv3","Version {version}":"Version {version}","Latest version: checking…":"Dernière version : vérification…","Latest version: {version}":"Dernière version : {version}","Latest compatible version: {version}":"Dernière version compatible : {version}","Update":"Mettre à jour","Check for updates":"Vérifier les mises à jour","Restart Markdown Vision":"Redémarrer Markdown Vision","Unsupported architecture":"Architecture non prise en charge","Unsupported platform":"Plateforme non prise en charge","Installer verification is unavailable":"La vérification du fichier d’installation n’est pas disponible.","Upgrade Markdown Vision":"Mettre à jour Markdown Vision","Download macOS update":"Télécharger la mise à jour macOS","Download Linux update":"Télécharger la mise à jour Linux","Release check failed":"La vérification de la version a échoué","Downloading and verifying the update. You may be asked to authenticate.":"Téléchargement et vérification de la mise à jour. Il vous sera peut-être demandé de vous authentifier.","Update installed. Restart to use the new version.":"Mise à jour installée. Redémarrez pour utiliser la nouvelle version.","Update failed: {error}":"Échec de la mise à jour : {error}","Would you like Markdown Vision to open Markdown files by default?":"Voulez-vous définir Markdown Vision comme application par défaut pour ouvrir les fichiers Markdown ?","Could not set Markdown Vision as the default Markdown app.":"Impossible de définir Markdown Vision comme application Markdown par défaut.","Download and run the Markdown Vision installer? Save any open documents first. Setup may ask to close Markdown Vision.":"Télécharger et exécuter le programme d’installation de Markdown Vision ? Enregistrez d’abord tous les documents ouverts. Le programme d’installation peut demander de fermer Markdown Vision.","Downloading and verifying update…":"Téléchargement et vérification de la mise à jour…","Installer started.":"Le programme d’installation a démarré.","Could not download, verify, or start the installer. Please try again.":"Impossible de télécharger, vérifier ou démarrer le programme d’installation. Veuillez réessayer.","Text":"Texte","Discard unsaved changes and restart?":"Supprimer les modifications non enregistrées et redémarrer ?","Could not restart: {error}":"Impossible de redémarrer : {error}","Discard your unsaved changes and open another document?":"Abandonner vos modifications non enregistrées et ouvrir un autre document ?","Recover unsaved changes?":"Récupérer les modifications non enregistrées ?","Markdown Vision closed before your changes to {name} were saved.":"Markdown Vision s’est fermé avant l’enregistrement de vos modifications de {name}.","Recover":"Récupérer","The unsaved changes could not be recovered.":"Les modifications non enregistrées n’ont pas pu être récupérées.","The unsaved changes could not be recovered because the file changed after they were made.":"Les modifications non enregistrées n’ont pas pu être récupérées, car le fichier a changé depuis.","The unsaved changes could not be recovered because the file could not be opened.":"Les modifications non enregistrées n’ont pas pu être récupérées, car le fichier n’a pas pu être ouvert.","Go to JSON issue":"Aller au problème JSON","Format JSON":"Formater le JSON","Valid JSON":"JSON valide","Invalid JSON at line {line}, column {column}.":"JSON non valide à la ligne {line}, colonne {column}.","Duplicate JSON key at line {line}, column {column}.":"Clé JSON en double à la ligne {line}, colonne {column}.","JSON block is too large to check.":"Le bloc JSON est trop volumineux pour être vérifié.","JSON block is too large to format.":"Le bloc JSON est trop volumineux pour être formaté.","Update text":"Mettre à jour le texte","Keep unchanged":"Ne rien modifier","Previous section":"Section précédente","Next section":"Section suivante","{count} word":"{count} mot","{count} words":"{count} mots","Approximate word count: {count}":"Nombre approximatif de mots : {count}","Line {line}, column {column}":"Ligne {line}, colonne {column}","Untitled.md":"Sans titre.md","Double-click or press Alt+Enter to edit this item":"Double-cliquez ou appuyez sur Alt+Enter pour modifier cet élément","Saving…":"Enregistrement…","Unsaved":"Non enregistré","Saved":"Enregistré","Embedded content":"Contenu intégré","Edit table source":"Modifier la source du tableau","Select a cell to edit it or change the table. Press Alt+Enter while typing.":"Sélectionnez une cellule pour la modifier ou modifier le tableau. Appuyez sur Alt+Enter pendant la saisie.","This block contains formatting that needs to be edited in Markdown.":"Ce bloc contient un formatage qui doit être modifié dans Markdown.","Code contents":"Contenu du code","Type directly to edit this indented code block.":"Tapez directement dans ce bloc de code en retrait pour le modifier.","Type directly in the code block to edit its contents. Use Markdown to edit the lines that mark where it starts and ends.":"Tapez directement dans le bloc de code pour modifier son contenu. Utilisez Markdown pour modifier les lignes qui marquent le début et la fin.","Use Edit item to change the text. To change the nesting, edit the list in Markdown.":"Pour modifier le texte, choisissez « Modifier l’élément de liste ». Pour modifier l’imbrication, modifiez la liste en Markdown.","Use Edit item or the checkboxes to change this list.":"Pour modifier cette liste, choisissez « Modifier l’élément de liste » ou utilisez les cases à cocher.","Edit list item text":"Modifier le texte d’un élément de liste","Edit item text directly. Edit the list structure in Markdown.":"Modifiez directement le texte de l’élément. Modifiez la structure de la liste dans Markdown.","Task":"Tâche","Edit item":"Modifier l’élément de liste","List options":"Options de la liste","This table needs to be edited in Markdown.":"Ce tableau doit être modifié dans Markdown.","Add text to this empty cell":"Ajouter du texte à cette cellule vide","Edit this cell in Markdown":"Modifier cette cellule dans Markdown","Edit table cell":"Modifier une cellule du tableau","Select a cell to edit it. You can edit the underlying table in Markdown.":"Sélectionnez une cellule pour la modifier. Vous pouvez modifier le tableau sous-jacent dans Markdown.","This cell contains HTML. Edit this cell in Markdown.":"Cette cellule contient du HTML. Modifiez cette cellule dans Markdown.","This cell uses Markdown references. Edit this cell in Markdown.":"Cette cellule utilise les références Markdown. Modifiez cette cellule dans Markdown.","Type to edit this cell. Press Alt+Enter for table options.":"Tapez pour modifier cette cellule. Appuyez sur Alt+Enter pour les options du tableau.","Type directly in plain cells. Use table options or edit the Markdown for more complex content.":"Saisissez directement dans les cellules qui ne contiennent que du texte. Pour un contenu plus complexe, utilisez les options du tableau ou modifiez le Markdown.","Table options":"Options du tableau","Edit note":"Modifier la note","Use Edit note to change supported footnote text.":"Utilisez « Modifier la note » pour modifier le texte modifiable de la note de bas de page.","This layout uses HTML. Edit it in Markdown.":"Cette mise en page utilise du HTML. Modifiez-la en Markdown.","Edit inline code":"Modifier le code en ligne","Edit list structure in Markdown":"Modifier la structure de la liste dans Markdown","Edit the plain list text directly. Edit the list structure in Markdown.":"Modifiez directement le texte brut de la liste. Modifiez la structure de la liste dans Markdown.","Edit code in table cell":"Modifier le code dans la cellule du tableau","Edit table cell text":"Modifier le texte de la cellule du tableau","Edit preformatted text":"Modifier le texte préformaté","Edit disclosure title":"Modifier le titre de la section dépliable","Edit text":"Modifier le texte","Type in the cell text. Press Alt+Enter for cell options.":"Tapez le texte de la cellule. Appuyez sur Alt+Enter pour les options de cellule.","Edit the text directly. Edit the surrounding structure in Markdown.":"Modifiez le texte directement. Modifiez la structure environnante dans Markdown.","Edit structure in Markdown":"Modifier la structure dans Markdown","Edit quoted text":"Modifier le texte cité","Edit the plain text directly. Edit the quote structure in Markdown.":"Modifiez directement le texte brut. Modifiez la structure du bloc de citation en Markdown.","Edit heading text":"Modifier le texte du titre","Edit the heading text directly. Edit the heading style in Markdown.":"Modifiez directement le texte du titre. Modifiez le style de titre dans Markdown.","Heading style":"Style de titre","Edit this item in Markdown":"Modifier cet élément dans Markdown","Markdown only":"Markdown uniquement","Visual only":"Éditeur visuel uniquement","Action":"Action","Apply":"Appliquer","The Markdown changed. Reopen this editor to try again.":"Le Markdown a changé. Rouvrez cet éditeur pour réessayer.","Edit list item":"Modifier l’élément de liste","Item text (Markdown)":"Texte de l’élément (Markdown)","New item":"Nouvel élément de liste","Enter item text or choose Remove item.":"Saisissez le texte de l’élément ou choisissez « Supprimer l’élément ».","Enter item text.":"Saisissez le texte de l’élément.","Add item below":"Ajouter un élément en dessous","Remove item":"Supprimer l’élément","Remove image":"Supprimer l’image","Indent under previous item":"Mettre en retrait sous l’élément précédent","Outdent item":"Réduire le retrait de l’élément","This item has no parent to outdent from.":"Cet élément n’a pas d’élément parent ; son retrait ne peut pas être réduit.","Heading":"Titre","Edit footnote":"Modifier la note de bas de page","Note text":"Texte de la note de bas de page","Enter the note text on one line.":"Saisissez le texte de la note sur une seule ligne.","Cell text":"Texte de cellule","Add row below":"Ajouter une ligne ci-dessous","Add column after":"Ajouter une colonne après","New column":"Nouvelle colonne","Remove row":"Supprimer la ligne","Remove column":"Supprimer la colonne","Align column left":"Aligner la colonne à gauche","Center column":"Centrer le contenu de la colonne","Align column right":"Aligner la colonne à droite","Cell text (Markdown)":"Texte de cellule (Markdown)","Close inline code before adding a line break.":"Fermez le code en ligne avant d’ajouter un saut de ligne.","This cell text would change the table structure. Add a space before the separator in Markdown.":"Ce texte de cellule modifierait la structure du tableau. Ajoutez un espace avant le séparateur dans Markdown.","Alt text":"Texte alternatif","Link text (Markdown)":"Texte du lien (Markdown)","Image URL":"URL de l’image","Link URL":"URL du lien","URL":"URL","Edit linked image":"Modifier l’image liée","Edit image":"Modifier l’image","Video URL":"URL de la vidéo","Invalid video URL.":"URL de vidéo non valide.","Watch on YouTube":"Regarder sur YouTube","Edit link":"Modifier le lien","Enter text without a closing bracket.":"Saisissez le texte sans crochet fermant.","Enter an HTTP or HTTPS URL without spaces or parentheses.":"Saisissez une URL HTTP ou HTTPS sans espaces ni parenthèses.","Number of columns (2–8)":"Nombre de colonnes (2 à 8)","Header {number}":"En-tête de colonne {number}","Cell":"Cellule","Open…":"Ouvrir…","New":"Nouveau","Print…":"Imprimer…","Close":"Fermer","File":"Fichier","About Markdown Vision…":"À propos du Markdown Vision…","Quit Markdown Vision":"Quitter Markdown Vision","Quit":"Quitter","Help":"Aide","Could not enumerate system fonts":"Impossible d’énumérer les polices système","No system fonts found":"Aucune police système trouvée","Could not open document":"Impossible d’ouvrir le document","The document could not be opened. Your current changes are still available. {message}":"Le document n’a pas pu être ouvert. Vos modifications actuelles sont toujours disponibles. {message}","Discard your unsaved changes and close Markdown Vision?":"Abandonner vos modifications non enregistrées et fermer Markdown Vision ?","Discard your unsaved changes and quit Markdown Vision?":"Abandonner vos modifications non enregistrées et quitter Markdown Vision ?","Unknown confirmation request":"Demande de confirmation inconnue","Keep editing":"Continuer à modifier","Discard":"Abandonner","Unsaved changes":"Modifications non enregistrées","The document is no longer open. Use Save As.":"Le document n’est plus ouvert. Utilisez « Enregistrer sous ».","This file has mixed line endings or invalid UTF-8. Use Save As.":"Ce fichier comporte des fins de ligne différentes ou un encodage UTF-8 non valide. Utilisez « Enregistrer sous ».","Saving through a symbolic link is not supported. Use Save As.":"L’enregistrement via un lien symbolique n’est pas pris en charge. Utilisez « Enregistrer sous ».","Invalid destination":"Destination invalide","The destination changed on disk. Use Save As to preserve your edits.":"Le fichier de destination a changé sur le disque. Utilisez « Enregistrer sous » pour conserver vos modifications.","The update process failed.":"Le processus de mise à jour a échoué.","Could not restore the open document.":"Impossible de restaurer le document ouvert.","Could not restart Markdown Vision.":"Impossible de redémarrer Markdown Vision.","Restart is not available on this platform.":"Le redémarrage n’est pas disponible sur cette plateforme.","The update information is invalid.":"Les informations de mise à jour ne sont pas valides.","Automatic updates require an installed DEB or RPM package.":"Les mises à jour automatiques nécessitent un package DEB ou RPM installé.","This architecture is not supported.":"Cette architecture n’est pas prise en charge.","Could not identify the Linux distribution.":"Impossible d’identifier la distribution Linux.","The RPM package manager is unavailable.":"Le gestionnaire de packages RPM n’est pas disponible.","Markdown Vision is not installed as a compatible RPM package.":"Markdown Vision n’est pas installé en tant que package RPM compatible.","This update is not newer than the installed package.":"Cette mise à jour n’est pas plus récente que le package installé.","The Debian package manager is unavailable.":"Le gestionnaire de paquets Debian n’est pas disponible.","Markdown Vision is not installed as a DEB package.":"Markdown Vision n’est pas installé en tant que package DEB.","Could not determine the installed version.":"Impossible de déterminer la version installée.","Could not compare package versions.":"Impossible de comparer les versions des packages.","Could not create a temporary download folder.":"Impossible de créer un dossier de téléchargement temporaire.","Could not start the download.":"Impossible de démarrer le téléchargement.","The update could not be downloaded.":"La mise à jour n’a pas pu être téléchargée.","Could not verify the update.":"Impossible de vérifier la mise à jour.","The downloaded update failed verification.":"La vérification de la mise à jour téléchargée a échoué.","Could not inspect the update package.":"Impossible d’inspecter le package de mise à jour.","The downloaded package has unexpected metadata.":"Le package téléchargé contient des métadonnées inattendues.","Version":"Version","Could not start the system installer.":"Impossible de démarrer le programme d’installation du système.","Installation was cancelled or failed. Please try again.":"L’installation a été annulée ou a échoué. Veuillez réessayer.","Could not verify the installed update.":"Impossible de vérifier la mise à jour installée.","The installer did not update Markdown Vision to the expected version.":"Le programme d’installation n’a pas mis à jour Markdown Vision vers la version attendue.","Automatic DEB updates are only available on Linux.":"Les mises à jour automatiques DEB ne sont disponibles que sur Linux.","Markdown Vision Native":"Markdown Vision Native","Markdown Vision could not read this file.":"Markdown Vision n’a pas pu lire ce fichier.","Markdown files":"Fichiers Markdown","Text files":"Fichiers texte","All files":"Tous les fichiers","Save Markdown file":"Enregistrer le fichier Markdown","This document is no longer open. Reopen the file or use Save As.":"Ce document n’est plus ouvert. Rouvrez le fichier ou utilisez « Enregistrer sous ».","Use Save As to create a UTF-8 copy of this file.":"Utilisez « Enregistrer sous » pour créer une copie UTF-8 de ce fichier.","This file uses mixed line endings. Use Save As to create a copy with consistent line endings.":"Ce fichier utilise différentes fins de ligne. Utilisez « Enregistrer sous » pour créer une copie avec des fins de ligne uniformes.","Windows could not open the Save As dialog.":"Windows n’a pas pu ouvrir la boîte de dialogue « Enregistrer sous ».","The draft could not be encoded as UTF-8.":"Le brouillon n’a pas pu être codé sous la forme UTF-8.","Windows could not read the selected destination.":"Windows n’a pas pu lire la destination sélectionnée.","The file changed on disk or is unavailable. Use Save As to keep your edits in a separate copy.":"Le fichier a changé sur le disque ou n’est pas disponible. Utilisez « Enregistrer sous » pour conserver vos modifications dans une copie distincte.","Windows could not save the file. Check that the file is writable, or use Save As.":"Windows n’a pas pu enregistrer le fichier. Vérifiez qu’il est accessible en écriture ou utilisez « Enregistrer sous ».","Windows could not restore the original file during the save. The original is at {path}.":"Windows n’a pas pu restaurer le fichier d’origine lors de l’enregistrement. L’original se trouve à {path}.","The save request could not be completed.":"La demande de sauvegarde n’a pas pu être complétée.","Markdown Vision could not prepare its application files in your local app data folder.":"Markdown Vision n’a pas pu préparer ses fichiers dans votre dossier local de données d’application.","Microsoft Edge WebView2 Runtime is required.":"Le runtime Microsoft Edge WebView2 est requis.","Markdown Vision could not start. {error}":"Markdown Vision n’a pas pu démarrer. {error}","Unknown native method: {method}":"Méthode native inconnue : {method}","Heading {level}":"Titre {level}","Remove link":"Supprimer le lien","link text":"texte du lien"}},
  "de": {"searchText":"Im Text suchen","searchPanel":"Textsuche","words":{"one":"{count} Wort","other":"{count} Wörter"},"search":"{count} Suchtreffer","sourceOnly":"Nur Markdown","visualOnly":"Nur visueller Editor","previousMatch":"Vorheriger Suchtreffer","nextMatch":"Nächster Suchtreffer","closeSearch":"Suche schließen","fixedFonts":"Anzahl verfügbarer Schriftarten mit fester Breite: {count}","proportionalFonts":"Anzahl verfügbarer Schriftarten mit variabler Breite: {count}","fontMatches":"Suchtreffer für „{query}“: {count}","noFixedFonts":"Keine Schriftart mit fester Breite passt zu „{query}“.","noProportionalFonts":"Keine Schriftart mit variabler Breite passt zu „{query}“.","fontLoading":"Installierte Schriftarten werden geladen…","fontName":"Geben Sie den Namen einer beliebigen installierten Schriftart ein.","position":"{current} von {total}","scopedPosition":"{current} von {total} · {scope}","settings":"Einstellungen","closeSettings":"Einstellungen schließen","proportionalFont":"Schriftart mit variabler Breite","fixedFont":"Schriftart mit fester Breite","proportionalHint":"Geben Sie einen Schriftartnamen ein oder wählen Sie eine installierte Schriftart aus.","fixedHint":"Wird für Code und andere Texte mit fester Zeichenbreite verwendet.","textSize":"Textgröße","automaticTextSize":"Automatische Textgröße","automatic":"Automatisch","lineSpacing":"Zeilenabstand","pageWidth":"Begrenzung der Seitenbreite","automaticPageWidth":"Automatische Seitenbreite","cursor":"Zeile {line}, Spalte {column}","saving":"Wird gespeichert…","unsaved":"Nicht gespeichert","saved":"Gespeichert","sizePx":"{size} px","ui":{"The isolated Print renderer stopped unexpectedly. Your document remains open.":"Der isolierte Druck-Renderer wurde unerwartet beendet. Ihr Dokument bleibt geöffnet.","Markdown formatting":"Markdown-Formatierung","Undo":"Rückgängig machen","Redo":"Wiederholen","Bold (Ctrl+B)":"Fett (Ctrl+B)","Bold":"Fett","Italic (Ctrl+I)":"Kursiv (Ctrl+I)","Italic":"Kursiv","Strikethrough":"Durchgestrichen","Cycle heading level (H1–H6, then normal text)":"Überschriftenebenen durchschalten (H1–H6, danach normaler Text)","Cycle heading level":"Überschriftenebenen durchschalten","Bulleted list":"Liste mit Aufzählungszeichen","Task list":"Aufgabenliste","Numbered list":"Nummerierte Liste","Quote":"Zitat","Inline code":"Inline-Code","Code block":"Codeblock","Link":"Link","Insert table":"Tabelle einfügen","Insert picture":"Bild einfügen","Superscript":"Hochgestellt","Subscript":"Tiefgestellt","Underline":"Unterstreichen","Spoiler":"Verborgener Text","Insert video":"Video einfügen","Highlight":"Hervorheben","Horizontal rule":"Horizontale Linie","Note":"Hinweis","Tip":"Empfehlung","Important":"Wichtig","Warning":"Warnung","Caution":"Vorsicht","Insert alert":"Hinweis einfügen","Edit Markdown":"Markdown bearbeiten","Return to reader":"Zurück zur Leseansicht","New Markdown file (Ctrl+N)":"Neue Markdown-Datei (Ctrl+N)","New Markdown file":"Neue Markdown-Datei","Open Markdown file":"Markdown-Datei öffnen","Print (Ctrl+P)":"Drucken (Ctrl+P)","Print document":"Dokument drucken","Switch to dark mode":"Wechseln Sie in den Dunkelmodus","Switch to light mode":"Zum hellen Modus wechseln","About Markdown Vision":"Über Markdown Vision","Markdown editor":"Markdown-Editor","Editor view":"Editoransicht","Markdown":"Markdown","Markdown left, Visual right":"Markdown links, visueller Editor rechts","Split ↔":"Teilen ↔","Visual above Markdown":"Visueller Editor über Markdown","Split ↕":"Teilen ↕","Visual":"Visuell","Save (Ctrl+S)":"Speichern (Ctrl+S)","Save":"Speichern","Save As (Ctrl+Shift+S)":"Speichern unter (Ctrl+Shift+S)","Save As…":"Speichern unter…","Markdown source":"Markdown-Quelle","Visual editor":"Visueller Editor","Visual editing restriction":"Einschränkung der visuellen Bearbeitung","Edit in Markdown":"Bearbeiten in Markdown","Dismiss":"Hinweis schließen","Markdown pane width":"Breite des Markdown-Bereichs","Visual pane height":"Höhe des visuellen Bereichs","{percent}% Markdown":"{percent}% Markdown","{percent}% Visual":"{percent}% Visuell","Save your changes?":"Änderungen speichern?","Save your current document before creating a new file.":"Speichern Sie Ihr aktuelles Dokument, bevor Sie eine neue Datei erstellen.","Cancel":"Abbrechen","Discard changes":"Änderungen verwerfen","Could not save the draft. Your edits are still open.":"Der Entwurf konnte nicht gespeichert werden. Ihre Änderungen sind noch im Editor.","Copy code":"Code kopieren","Code copied":"Code kopiert","Could not copy code":"Code konnte nicht kopiert werden","Code language":"Codesprache","No language":"Keine Sprache","Automatic":"Automatisch","Could not open the print dialog.":"Der Druckdialog konnte nicht geöffnet werden.","{name} (part {part} of {count})":"{name} (Teil {part} von {count})","Whole document as a PDF file":"Gesamtes Dokument als PDF-Datei","Save as PDF":"Als PDF speichern","Could not save the PDF file.":"Die PDF-Datei konnte nicht gespeichert werden.","Longer than {count} pages. Choose a shorter part, or save the whole document as a PDF file.":"Länger als {count} Seiten. Wählen Sie einen kürzeren Teil, oder speichern Sie das gesamte Dokument als PDF-Datei.","Print":"Drucken","What to print":"Was drucken","Whole document":"Gesamtes Dokument","Current section":"Aktueller Abschnitt","From the current section through":"Vom aktuellen Abschnitt bis einschließlich","Estimated pages: {count}":"Geschätzte Seitenzahl: {count}","Finding sections…":"Abschnitte werden gesucht…","Longer than {count} pages. Choose a shorter part.":"Länger als {count} Seiten. Wählen Sie einen kürzeren Teil.","From the current position":"Ab der aktuellen Position","As much as fits in {count} pages":"So viel, wie auf {count} Seiten passt","Back to footnote reference":"Zurück zum Fußnotenverweis","Loading document…":"Dokument wird geladen…","Formatting is disabled because Markdown structure is uncertain in this source range.":"Die Formatierung ist deaktiviert, weil die Markdown-Struktur für diesen Quellbereich ungewiss ist.","Loading stopped. This preview is incomplete.":"Das Laden wurde angehalten. Diese Vorschau ist unvollständig.","Search could not be completed.":"Die Suche konnte nicht abgeschlossen werden.","© 2026 Mark Lloyd":"© 2026 Mark Lloyd","GNU GPLv3 license":"GNU GPLv3-Lizenz","Version {version}":"Version {version}","Latest version: checking…":"Neueste Version: Überprüfung…","Latest version: {version}":"Neueste Version: {version}","Latest compatible version: {version}":"Neueste kompatible Version: {version}","Update":"Aktualisieren","Check for updates":"Nach Updates suchen","Restart Markdown Vision":"Markdown Vision neu starten","Unsupported architecture":"Nicht unterstützte Architektur","Unsupported platform":"Nicht unterstützte Plattform","Installer verification is unavailable":"Die Überprüfung des Installationsprogramms ist nicht verfügbar","Upgrade Markdown Vision":"Markdown Vision aktualisieren","Download macOS update":"macOS-Update herunterladen","Download Linux update":"Linux-Update herunterladen","Release check failed":"Versionsprüfung fehlgeschlagen","Downloading and verifying the update. You may be asked to authenticate.":"Herunterladen und Überprüfen des Updates. Möglicherweise werden Sie zur Authentifizierung aufgefordert.","Update installed. Restart to use the new version.":"Update installiert. Starten Sie neu, um die neue Version zu verwenden.","Update failed: {error}":"Aktualisierung fehlgeschlagen: {error}","Would you like Markdown Vision to open Markdown files by default?":"Möchten Sie Markdown Vision als Standard-App zum Öffnen von Markdown-Dateien festlegen?","Could not set Markdown Vision as the default Markdown app.":"Markdown Vision konnte nicht als Standard-App für Markdown festgelegt werden.","Download and run the Markdown Vision installer? Save any open documents first. Setup may ask to close Markdown Vision.":"Das Markdown Vision-Installationsprogramm herunterladen und ausführen? Speichern Sie zunächst alle geöffneten Dokumente. Das Installationsprogramm fordert möglicherweise dazu auf, Markdown Vision zu schließen.","Downloading and verifying update…":"Update wird heruntergeladen und überprüft…","Installer started.":"Das Installationsprogramm wurde gestartet.","Could not download, verify, or start the installer. Please try again.":"Das Installationsprogramm konnte nicht heruntergeladen, überprüft oder gestartet werden. Bitte versuchen Sie es erneut.","Text":"Text","Discard unsaved changes and restart?":"Nicht gespeicherte Änderungen verwerfen und neu starten?","Could not restart: {error}":"Konnte nicht neu gestartet werden: {error}","Discard your unsaved changes and open another document?":"Ihre nicht gespeicherten Änderungen verwerfen und ein anderes Dokument öffnen?","Recover unsaved changes?":"Nicht gespeicherte Änderungen wiederherstellen?","Markdown Vision closed before your changes to {name} were saved.":"Markdown Vision wurde beendet, bevor Ihre Änderungen an {name} gespeichert wurden.","Recover":"Wiederherstellen","The unsaved changes could not be recovered.":"Die nicht gespeicherten Änderungen konnten nicht wiederhergestellt werden.","The unsaved changes could not be recovered because the file changed after they were made.":"Die nicht gespeicherten Änderungen konnten nicht wiederhergestellt werden, weil sich die Datei danach geändert hat.","The unsaved changes could not be recovered because the file could not be opened.":"Die nicht gespeicherten Änderungen konnten nicht wiederhergestellt werden, weil die Datei nicht geöffnet werden konnte.","Go to JSON issue":"Zum JSON-Problem springen","Format JSON":"JSON formatieren","Valid JSON":"Gültiges JSON","Invalid JSON at line {line}, column {column}.":"Ungültiges JSON in Zeile {line}, Spalte {column}.","Duplicate JSON key at line {line}, column {column}.":"Doppelter JSON-Schlüssel in Zeile {line}, Spalte {column}.","JSON block is too large to check.":"Der JSON-Block ist zu groß für die Prüfung.","JSON block is too large to format.":"Der JSON-Block ist zu groß für die Formatierung.","Update text":"Text aktualisieren","Keep unchanged":"Unverändert lassen","Previous section":"Vorheriger Abschnitt","Next section":"Nächster Abschnitt","{count} word":"{count} Wort","{count} words":"{count} Wörter","Approximate word count: {count}":"Ungefähre Wortzahl: {count}","Line {line}, column {column}":"Zeile {line}, Spalte {column}","Untitled.md":"Unbenannt.md","Double-click or press Alt+Enter to edit this item":"Doppelklicken oder drücken Sie Alt+Enter, um dieses Element zu bearbeiten","Saving…":"Wird gespeichert…","Unsaved":"Nicht gespeichert","Saved":"Gespeichert","Embedded content":"Eingebetteter Inhalt","Edit table source":"Tabellenquelle bearbeiten","Select a cell to edit it or change the table. Press Alt+Enter while typing.":"Wählen Sie eine Zelle aus, um sie zu bearbeiten oder die Tabelle zu ändern. Drücken Sie während der Eingabe Alt+Enter.","This block contains formatting that needs to be edited in Markdown.":"Dieser Block enthält Formatierungen, die in Markdown bearbeitet werden müssen.","Code contents":"Codeinhalte","Type directly to edit this indented code block.":"Schreiben Sie direkt in diesen eingerückten Codeblock, um ihn zu bearbeiten.","Type directly in the code block to edit its contents. Use Markdown to edit the lines that mark where it starts and ends.":"Geben Sie direkt im Codeblock Text ein, um seinen Inhalt zu bearbeiten. Bearbeiten Sie die Zeilen, die Anfang und Ende markieren, in Markdown.","Use Edit item to change the text. To change the nesting, edit the list in Markdown.":"Wählen Sie „Listeneintrag bearbeiten“, um den Text zu ändern. Bearbeiten Sie die Liste in Markdown, um die Verschachtelung zu ändern.","Use Edit item or the checkboxes to change this list.":"Ändern Sie die Liste über „Listeneintrag bearbeiten“ oder die Kontrollkästchen.","Edit list item text":"Text des Listeneintrags bearbeiten","Edit item text directly. Edit the list structure in Markdown.":"Bearbeiten Sie den Text des Listeneintrags direkt. Bearbeiten Sie die Listenstruktur in Markdown.","Task":"Aufgabe","Edit item":"Listeneintrag bearbeiten","List options":"Listenoptionen","This table needs to be edited in Markdown.":"Diese Tabelle muss in Markdown bearbeitet werden.","Add text to this empty cell":"Text zu dieser leeren Zelle hinzufügen","Edit this cell in Markdown":"Diese Zelle in Markdown bearbeiten","Edit table cell":"Tabellenzelle bearbeiten","Select a cell to edit it. You can edit the underlying table in Markdown.":"Wählen Sie eine Zelle aus, um sie zu bearbeiten. Sie können die zugrunde liegende Tabelle in Markdown bearbeiten.","This cell contains HTML. Edit this cell in Markdown.":"Diese Zelle enthält HTML. Bearbeiten Sie diese Zelle in Markdown.","This cell uses Markdown references. Edit this cell in Markdown.":"Diese Zelle verwendet Markdown-Referenzen. Bearbeiten Sie diese Zelle in Markdown.","Type to edit this cell. Press Alt+Enter for table options.":"Schreiben Sie direkt in diese Zelle. Drücken Sie Alt+Enter, um die Tabellenoptionen anzuzeigen.","Type directly in plain cells. Use table options or edit the Markdown for more complex content.":"Geben Sie Text direkt in Zellen ein, die nur einfachen Text enthalten. Für komplexere Inhalte verwenden Sie die Tabellenoptionen oder bearbeiten Sie Markdown.","Table options":"Tabellenoptionen","Edit note":"Fußnote bearbeiten","Use Edit note to change supported footnote text.":"Verwenden Sie „Fußnote bearbeiten“, um den bearbeitbaren Text der Fußnote zu ändern.","This layout uses HTML. Edit it in Markdown.":"Dieses Layout verwendet HTML. Bearbeiten Sie es in Markdown.","Edit inline code":"Inline-Code bearbeiten","Edit list structure in Markdown":"Listenstruktur in Markdown bearbeiten","Edit the plain list text directly. Edit the list structure in Markdown.":"Bearbeiten Sie den einfachen Listentext direkt. Bearbeiten Sie die Listenstruktur in Markdown.","Edit code in table cell":"Code in der Tabellenzelle bearbeiten","Edit table cell text":"Tabellenzellentext bearbeiten","Edit preformatted text":"Vorformatierten Text bearbeiten","Edit disclosure title":"Titel des aufklappbaren Abschnitts bearbeiten","Edit text":"Text bearbeiten","Type in the cell text. Press Alt+Enter for cell options.":"Geben Sie den Zellentext ein. Drücken Sie Alt+Enter für Zellenoptionen.","Edit the text directly. Edit the surrounding structure in Markdown.":"Bearbeiten Sie den Text direkt. Bearbeiten Sie die umgebende Struktur in Markdown.","Edit structure in Markdown":"Struktur in Markdown bearbeiten","Edit quoted text":"Zitierten Text bearbeiten","Edit the plain text directly. Edit the quote structure in Markdown.":"Bearbeiten Sie den einfachen Text direkt. Bearbeiten Sie die Struktur des Blockzitats in Markdown.","Edit heading text":"Überschriftentext bearbeiten","Edit the heading text directly. Edit the heading style in Markdown.":"Bearbeiten Sie den Überschriftentext direkt. Bearbeiten Sie den Überschriftenstil in Markdown.","Heading style":"Überschriftenstil","Edit this item in Markdown":"Diesen Eintrag in Markdown bearbeiten","Markdown only":"Nur Markdown","Visual only":"Nur visueller Editor","Action":"Aktion","Apply":"Anwenden","The Markdown changed. Reopen this editor to try again.":"Der Markdown hat sich geändert. Öffnen Sie diesen Editor erneut, um es erneut zu versuchen.","Edit list item":"Listeneintrag bearbeiten","Item text (Markdown)":"Text des Listeneintrags (Markdown)","New item":"Neuer Listeneintrag","Enter item text or choose Remove item.":"Geben Sie den Text des Listeneintrags ein oder wählen Sie „Listeneintrag entfernen“.","Enter item text.":"Geben Sie den Text des Listeneintrags ein.","Add item below":"Listeneintrag darunter hinzufügen","Remove item":"Listeneintrag entfernen","Remove image":"Bild entfernen","Indent under previous item":"Unter dem vorherigen Punkt einrücken","Outdent item":"Einzug des Listeneintrags verringern","This item has no parent to outdent from.":"Dieser Listeneintrag hat keinen übergeordneten Eintrag, daher kann sein Einzug nicht verringert werden.","Heading":"Überschrift","Edit footnote":"Fußnote bearbeiten","Note text":"Fußnotentext","Enter the note text on one line.":"Geben Sie den Notiztext in einer Zeile ein.","Cell text":"Zellentext","Add row below":"Zeile unten hinzufügen","Add column after":"Spalte danach hinzufügen","New column":"Neue Spalte","Remove row":"Zeile entfernen","Remove column":"Spalte entfernen","Align column left":"Spalte links ausrichten","Center column":"Spalteninhalt zentrieren","Align column right":"Spalte rechts ausrichten","Cell text (Markdown)":"Zellentext (Markdown)","Close inline code before adding a line break.":"Schließen Sie den Inline-Code, bevor Sie einen Zeilenumbruch hinzufügen.","This cell text would change the table structure. Add a space before the separator in Markdown.":"Dieser Zellentext würde die Tabellenstruktur verändern. Fügen Sie vor dem Trennzeichen in Markdown ein Leerzeichen ein.","Alt text":"Alt-Text","Link text (Markdown)":"Linktext (Markdown)","Image URL":"Bild-URL","Link URL":"Link-URL","URL":"URL","Edit linked image":"Verlinktes Bild bearbeiten","Edit image":"Bild bearbeiten","Video URL":"Video-URL","Invalid video URL.":"Ungültige Video-URL.","Watch on YouTube":"Auf YouTube ansehen","Edit link":"Link bearbeiten","Enter text without a closing bracket.":"Geben Sie Text ohne schließende Klammer ein.","Enter an HTTP or HTTPS URL without spaces or parentheses.":"Geben Sie eine HTTP- oder HTTPS-URL ohne Leerzeichen oder Klammern ein.","Number of columns (2–8)":"Anzahl der Spalten (2–8)","Header {number}":"Spaltenüberschrift {number}","Cell":"Zelle","Open…":"Öffnen…","New":"Neu","Print…":"Drucken…","Close":"Schließen","File":"Datei","About Markdown Vision…":"Über Markdown Vision…","Quit Markdown Vision":"Markdown Vision beenden","Quit":"Beenden","Help":"Hilfe","Could not enumerate system fonts":"Systemschriftarten konnten nicht aufgelistet werden","No system fonts found":"Keine Systemschriftarten gefunden","Could not open document":"Dokument konnte nicht geöffnet werden","The document could not be opened. Your current changes are still available. {message}":"Das Dokument konnte nicht geöffnet werden. Ihre aktuellen Änderungen sind weiterhin verfügbar. {message}","Discard your unsaved changes and close Markdown Vision?":"Ihre nicht gespeicherten Änderungen verwerfen und Markdown Vision schließen?","Discard your unsaved changes and quit Markdown Vision?":"Ihre nicht gespeicherten Änderungen verwerfen und Markdown Vision beenden?","Unknown confirmation request":"Unbekannte Bestätigungsanfrage","Keep editing":"Weiter bearbeiten","Discard":"Verwerfen","Unsaved changes":"Nicht gespeicherte Änderungen","The document is no longer open. Use Save As.":"Das Dokument ist nicht mehr geöffnet. Verwenden Sie „Speichern unter“.","This file has mixed line endings or invalid UTF-8. Use Save As.":"Diese Datei enthält unterschiedliche Zeilenenden oder ungültig kodierten UTF-8-Text. Verwenden Sie „Speichern unter“.","Saving through a symbolic link is not supported. Use Save As.":"Das Speichern über einen symbolischen Link wird nicht unterstützt. Verwenden Sie „Speichern unter“.","Invalid destination":"Ungültiges Ziel","The destination changed on disk. Use Save As to preserve your edits.":"Die Zieldatei wurde auf dem Datenträger geändert. Verwenden Sie „Speichern unter“, um Ihre Änderungen zu erhalten.","The update process failed.":"Der Aktualisierungsvorgang ist fehlgeschlagen.","Could not restore the open document.":"Das geöffnete Dokument konnte nicht wiederhergestellt werden.","Could not restart Markdown Vision.":"Markdown Vision konnte nicht neu gestartet werden.","Restart is not available on this platform.":"Neustart ist auf dieser Plattform nicht verfügbar.","The update information is invalid.":"Die Update-Informationen sind ungültig.","Automatic updates require an installed DEB or RPM package.":"Für automatische Updates ist ein installiertes DEB- oder RPM-Paket erforderlich.","This architecture is not supported.":"Diese Architektur wird nicht unterstützt.","Could not identify the Linux distribution.":"Die Linux-Distribution konnte nicht identifiziert werden.","The RPM package manager is unavailable.":"Der RPM-Paketmanager ist nicht verfügbar.","Markdown Vision is not installed as a compatible RPM package.":"Markdown Vision ist nicht als kompatibles RPM-Paket installiert.","This update is not newer than the installed package.":"Dieses Update ist nicht neuer als das installierte Paket.","The Debian package manager is unavailable.":"Der Debian-Paketmanager ist nicht verfügbar.","Markdown Vision is not installed as a DEB package.":"Markdown Vision ist nicht als DEB-Paket installiert.","Could not determine the installed version.":"Die installierte Version konnte nicht ermittelt werden.","Could not compare package versions.":"Paketversionen konnten nicht verglichen werden.","Could not create a temporary download folder.":"Es konnte kein temporärer Download-Ordner erstellt werden.","Could not start the download.":"Der Download konnte nicht gestartet werden.","The update could not be downloaded.":"Das Update konnte nicht heruntergeladen werden.","Could not verify the update.":"Das Update konnte nicht überprüft werden.","The downloaded update failed verification.":"Die Überprüfung des heruntergeladenen Updates ist fehlgeschlagen.","Could not inspect the update package.":"Das Update-Paket konnte nicht überprüft werden.","The downloaded package has unexpected metadata.":"Das heruntergeladene Paket enthält unerwartete Metadaten.","Version":"Version","Could not start the system installer.":"Das Systeminstallationsprogramm konnte nicht gestartet werden.","Installation was cancelled or failed. Please try again.":"Die Installation wurde abgebrochen oder ist fehlgeschlagen. Bitte versuchen Sie es erneut.","Could not verify the installed update.":"Das installierte Update konnte nicht überprüft werden.","The installer did not update Markdown Vision to the expected version.":"Das Installationsprogramm hat Markdown Vision nicht auf die erwartete Version aktualisiert.","Automatic DEB updates are only available on Linux.":"Automatische DEB-Updates sind nur auf Linux verfügbar.","Markdown Vision Native":"Markdown Vision Native","Markdown Vision could not read this file.":"Markdown Vision konnte diese Datei nicht lesen.","Markdown files":"Markdown-Dateien","Text files":"Textdateien","All files":"Alle Dateien","Save Markdown file":"Markdown-Datei speichern","This document is no longer open. Reopen the file or use Save As.":"Dieses Dokument ist nicht mehr geöffnet. Öffnen Sie die Datei erneut oder verwenden Sie „Speichern unter“.","Use Save As to create a UTF-8 copy of this file.":"Verwenden Sie „Speichern unter“, um eine UTF-8-Kopie dieser Datei zu erstellen.","This file uses mixed line endings. Use Save As to create a copy with consistent line endings.":"Diese Datei verwendet gemischte Zeilenenden. Verwenden Sie „Speichern unter“, um eine Kopie mit konsistenten Zeilenenden zu erstellen.","Windows could not open the Save As dialog.":"Windows konnte das Dialogfeld „Speichern unter“ nicht öffnen.","The draft could not be encoded as UTF-8.":"Der Entwurf konnte nicht als UTF-8 codiert werden.","Windows could not read the selected destination.":"Windows konnte das ausgewählte Ziel nicht lesen.","The file changed on disk or is unavailable. Use Save As to keep your edits in a separate copy.":"Die Datei wurde auf der Festplatte geändert oder ist nicht verfügbar. Verwenden Sie „Speichern unter“, um Ihre Änderungen in einer separaten Kopie zu speichern.","Windows could not save the file. Check that the file is writable, or use Save As.":"Windows konnte die Datei nicht speichern. Überprüfen Sie, ob die Datei beschreibbar ist, oder verwenden Sie „Speichern unter“.","Windows could not restore the original file during the save. The original is at {path}.":"Windows konnte die Originaldatei während des Speicherns nicht wiederherstellen. Das Original befindet sich unter {path}.","The save request could not be completed.":"Die Speicheranforderung konnte nicht abgeschlossen werden.","Markdown Vision could not prepare its application files in your local app data folder.":"Markdown Vision konnte seine Anwendungsdateien in Ihrem lokalen App-Datenordner nicht vorbereiten.","Microsoft Edge WebView2 Runtime is required.":"Microsoft Edge WebView2 Runtime ist erforderlich.","Markdown Vision could not start. {error}":"Markdown Vision konnte nicht gestartet werden. {error}","Unknown native method: {method}":"Unbekannte native Methode: {method}","Heading {level}":"Überschrift {level}","Remove link":"Link entfernen","link text":"Linktext"}},
  "hi": {"searchText":"पाठ में खोजें","searchPanel":"पाठ में खोज","words":"{count} शब्द","search":"{count} खोज परिणाम","sourceOnly":"केवल Markdown","visualOnly":"केवल विज़ुअल संपादक","previousMatch":"पिछला खोज परिणाम","nextMatch":"अगला खोज परिणाम","closeSearch":"खोज बंद करें","fixedFonts":"उपलब्ध समान-चौड़ाई वाले फ़ॉन्ट: {count}","proportionalFonts":"उपलब्ध अनुपाती फ़ॉन्ट: {count}","fontMatches":"“{query}” के खोज परिणाम: {count}","noFixedFonts":"कोई समान-चौड़ाई वाला फ़ॉन्ट “{query}” से मेल नहीं खाता।","noProportionalFonts":"कोई अनुपाती फ़ॉन्ट “{query}” से मेल नहीं खाता।","fontLoading":"इंस्टॉल किए गए फ़ॉन्ट लोड हो रहे हैं…","fontName":"किसी भी स्थापित फ़ॉन्ट का नाम दर्ज करें।","position":"{total} में से {current}","scopedPosition":"{total} में से {current} · {scope}","settings":"सेटिंग्स","closeSettings":"सेटिंग्स बंद करें","proportionalFont":"अनुपाती फ़ॉन्ट","fixedFont":"समान-चौड़ाई वाला फ़ॉन्ट","proportionalHint":"एक फ़ॉन्ट नाम टाइप करें या एक स्थापित फ़ॉन्ट चुनें।","fixedHint":"कोड और अन्य मोनोस्पेस्ड टेक्स्ट के लिए उपयोग किया जाता है।","textSize":"पाठ का आकार","automaticTextSize":"स्वचालित पाठ आकार","automatic":"स्वचालित","lineSpacing":"पंक्ति रिक्ति","pageWidth":"पृष्ठ चौड़ाई सीमा","automaticPageWidth":"स्वचालित पृष्ठ चौड़ाई","cursor":"लाइन {line}, कॉलम {column}","saving":"सहेजा जा रहा है…","unsaved":"सहेजा नहीं गया","saved":"सहेजा गया","sizePx":"{size} px","ui":{"The isolated Print renderer stopped unexpectedly. Your document remains open.":"अलग प्रिंट रेंडरर अप्रत्याशित रूप से बंद हो गया। आपका दस्तावेज़ खुला है।","Markdown formatting":"Markdown स्वरूपण","Undo":"पूर्ववत करें","Redo":"पुनः करें","Bold (Ctrl+B)":"बोल्ड (Ctrl+B)","Bold":"बोल्ड","Italic (Ctrl+I)":"इटैलिक (Ctrl+I)","Italic":"इटैलिक","Strikethrough":"स्ट्राइकथ्रू","Cycle heading level (H1–H6, then normal text)":"शीर्षक के स्तर क्रम से बदलें (H1–H6, फिर सामान्य पाठ)","Cycle heading level":"शीर्षक के स्तर क्रम से बदलें","Bulleted list":"बुलेटेड सूची","Task list":"कार्य सूची","Numbered list":"क्रमांकित सूची","Quote":"उद्धरण","Inline code":"इनलाइन कोड","Code block":"कोड ब्लॉक","Link":"लिंक","Insert table":"तालिका सम्मिलित करें","Insert picture":"चित्र सम्मिलित करें","Superscript":"अधिलेख","Subscript":"अधोलिपि","Underline":"रेखांकित","Spoiler":"छिपा पाठ","Insert video":"वीडियो डालें","Highlight":"हाइलाइट","Horizontal rule":"क्षैतिज रेखा","Note":"टिप्पणी","Tip":"सुझाव","Important":"महत्वपूर्ण","Warning":"चेतावनी","Caution":"सावधानी","Insert alert":"अलर्ट डालें","Edit Markdown":"Markdown संपादित करें","Return to reader":"पठन दृश्य पर लौटें","New Markdown file (Ctrl+N)":"नई Markdown फ़ाइल (Ctrl+N)","New Markdown file":"नई Markdown फ़ाइल","Open Markdown file":"Markdown फ़ाइल खोलें","Print (Ctrl+P)":"प्रिंट करें (Ctrl+P)","Print document":"दस्तावेज़ प्रिंट करें","Switch to dark mode":"डार्क मोड पर स्विच करें","Switch to light mode":"हल्के मोड पर जाएँ","About Markdown Vision":"Markdown Vision के बारे में","Markdown editor":"Markdown संपादक","Editor view":"संपादक दृश्य","Markdown":"Markdown","Markdown left, Visual right":"बाएँ Markdown, दाएँ विज़ुअल संपादक","Split ↔":"विभाजित ↔","Visual above Markdown":"ऊपर विज़ुअल संपादक, नीचे Markdown","Split ↕":"विभाजित ↕","Visual":"दृश्य","Save (Ctrl+S)":"सहेजें (Ctrl+S)","Save":"सहेजें","Save As (Ctrl+Shift+S)":"इस रूप में सहेजें (Ctrl+Shift+S)","Save As…":"इस रूप में सहेजें…","Markdown source":"Markdown स्रोत","Visual editor":"विज़ुअल संपादक","Visual editing restriction":"दृश्य संपादन प्रतिबंध","Edit in Markdown":"Markdown में संपादित करें","Dismiss":"सूचना बंद करें","Markdown pane width":"Markdown पैनल की चौड़ाई","Visual pane height":"विज़ुअल पैनल की ऊँचाई","{percent}% Markdown":"{percent}% Markdown","{percent}% Visual":"{percent}% दृश्य","Save your changes?":"अपने परिवर्तन सहेजें?","Save your current document before creating a new file.":"नई फ़ाइल बनाने से पहले अपना वर्तमान दस्तावेज़ सहेजें।","Cancel":"रद्द करें","Discard changes":"परिवर्तन त्यागें","Could not save the draft. Your edits are still open.":"ड्राफ़्ट सहेजा नहीं जा सका। आपके बदलाव अभी भी संपादक में हैं।","Copy code":"कोड कॉपी करें","Code copied":"कोड कॉपी किया गया","Could not copy code":"कोड कॉपी नहीं किया जा सका","Code language":"कोड की भाषा","No language":"कोई भाषा नहीं","Automatic":"स्वचालित","Could not open the print dialog.":"प्रिंट संवाद नहीं खुल सका.","{name} (part {part} of {count})":"{name} ({count} में से भाग {part})","Whole document as a PDF file":"पूरा दस्तावेज़ PDF फ़ाइल के रूप में","Save as PDF":"PDF के रूप में सहेजें","Could not save the PDF file.":"PDF फ़ाइल सहेजी नहीं जा सकी।","Longer than {count} pages. Choose a shorter part, or save the whole document as a PDF file.":"{count} पृष्ठों से लंबा। छोटा भाग चुनें, या पूरे दस्तावेज़ को PDF फ़ाइल के रूप में सहेजें।","Print":"प्रिंट करें","What to print":"क्या प्रिंट करना है","Whole document":"पूरा दस्तावेज़","Current section":"वर्तमान अनुभाग","From the current section through":"वर्तमान अनुभाग से इस तक","Estimated pages: {count}":"अनुमानित पृष्ठ: {count}","Finding sections…":"अनुभाग खोजे जा रहे हैं…","Longer than {count} pages. Choose a shorter part.":"{count} पृष्ठों से लंबा। छोटा भाग चुनें।","From the current position":"वर्तमान स्थान से","As much as fits in {count} pages":"{count} पृष्ठों में जितना आ सके","Back to footnote reference":"पाद-टिप्पणी के संदर्भ पर वापस जाएँ","Loading document…":"दस्तावेज़ लोड हो रहा है…","Formatting is disabled because Markdown structure is uncertain in this source range.":"फ़ॉर्मैटिंग बंद है क्योंकि इस स्रोत सीमा की Markdown संरचना अनिश्चित है।","Loading stopped. This preview is incomplete.":"लोडिंग रुक गई है। यह पूर्वावलोकन अधूरा है।","Search could not be completed.":"खोज पूरी नहीं की जा सकी।","© 2026 Mark Lloyd":"© 2026 Mark Lloyd","GNU GPLv3 license":"GNU GPLv3 लाइसेंस","Version {version}":"संस्करण {version}","Latest version: checking…":"नवीनतम संस्करण: जाँच हो रही है…","Latest version: {version}":"नवीनतम संस्करण: {version}","Latest compatible version: {version}":"नवीनतम संगत संस्करण: {version}","Update":"अपडेट करें","Check for updates":"अपडेट के लिए जांचें","Restart Markdown Vision":"Markdown Vision को पुनरारंभ करें","Unsupported architecture":"असमर्थित वास्तुकला","Unsupported platform":"असमर्थित प्लेटफ़ॉर्म","Installer verification is unavailable":"इंस्टॉलर सत्यापन उपलब्ध नहीं है","Upgrade Markdown Vision":"Markdown Vision अपडेट करें","Download macOS update":"macOS के लिए अपडेट डाउनलोड करें","Download Linux update":"Linux के लिए अपडेट डाउनलोड करें","Release check failed":"संस्करण जाँच विफल रही","Downloading and verifying the update. You may be asked to authenticate.":"अपडेट डाउनलोड और सत्यापित किया जा रहा है। आपसे अपनी पहचान की पुष्टि करने के लिए कहा जा सकता है।","Update installed. Restart to use the new version.":"अद्यतन स्थापित किया गया. नए संस्करण का उपयोग करने के लिए पुनः प्रारंभ करें.","Update failed: {error}":"अद्यतन विफल: {error}","Would you like Markdown Vision to open Markdown files by default?":"क्या आप Markdown फ़ाइलें खोलने के लिए Markdown Vision को डिफ़ॉल्ट ऐप बनाना चाहते हैं?","Could not set Markdown Vision as the default Markdown app.":"Markdown Vision को डिफ़ॉल्ट Markdown ऐप के रूप में सेट नहीं किया जा सका।","Download and run the Markdown Vision installer? Save any open documents first. Setup may ask to close Markdown Vision.":"Markdown Vision इंस्टॉलर डाउनलोड करें और चलाएं? किसी भी खुले दस्तावेज़ को पहले सहेजें। सेटअप Markdown Vision को बंद करने के लिए कह सकता है।","Downloading and verifying update…":"अपडेट डाउनलोड और सत्यापित किया जा रहा है…","Installer started.":"इंस्टॉलर प्रारंभ हुआ.","Could not download, verify, or start the installer. Please try again.":"इंस्टॉलर को डाउनलोड, सत्यापित या प्रारंभ नहीं किया जा सका. कृपया पुन: प्रयास करें।","Text":"पाठ","Discard unsaved changes and restart?":"सहेजे न गए परिवर्तन त्यागें और पुनः प्रारंभ करें?","Could not restart: {error}":"पुनः आरंभ नहीं किया जा सका: {error}","Discard your unsaved changes and open another document?":"अपने सहेजे न गए परिवर्तन त्यागें और दूसरा दस्तावेज़ खोलें?","Recover unsaved changes?":"सहेजे न गए परिवर्तन पुनर्प्राप्त करें?","Markdown Vision closed before your changes to {name} were saved.":"{name} में आपके परिवर्तन सहेजे जाने से पहले Markdown Vision बंद हो गया।","Recover":"पुनर्प्राप्त करें","The unsaved changes could not be recovered.":"सहेजे न गए परिवर्तन पुनर्प्राप्त नहीं किए जा सके।","The unsaved changes could not be recovered because the file changed after they were made.":"सहेजे न गए परिवर्तन पुनर्प्राप्त नहीं किए जा सके, क्योंकि उनके बाद फ़ाइल बदल गई।","The unsaved changes could not be recovered because the file could not be opened.":"सहेजे न गए परिवर्तन पुनर्प्राप्त नहीं किए जा सके, क्योंकि फ़ाइल खोली नहीं जा सकी।","Go to JSON issue":"JSON समस्या पर जाएँ","Format JSON":"JSON फ़ॉर्मैट करें","Valid JSON":"मान्य JSON","Invalid JSON at line {line}, column {column}.":"पंक्ति {line}, स्तंभ {column} पर अमान्य JSON।","Duplicate JSON key at line {line}, column {column}.":"पंक्ति {line}, स्तंभ {column} पर डुप्लिकेट JSON कुंजी।","JSON block is too large to check.":"JSON ब्लॉक जाँचने के लिए बहुत बड़ा है।","JSON block is too large to format.":"JSON ब्लॉक फ़ॉर्मैट करने के लिए बहुत बड़ा है।","Update text":"पाठ अपडेट करें","Keep unchanged":"अपरिवर्तित रखें","Previous section":"पिछला अनुभाग","Next section":"अगला अनुभाग","{count} word":"{count} शब्द","{count} words":"{count} शब्द","Approximate word count: {count}":"अनुमानित शब्द संख्या: {count}","Line {line}, column {column}":"लाइन {line}, कॉलम {column}","Untitled.md":"शीर्षक रहित.md","Double-click or press Alt+Enter to edit this item":"इस आइटम को संपादित करने के लिए डबल-क्लिक करें या Alt+Enter दबाएँ","Saving…":"सहेजा जा रहा है…","Unsaved":"सहेजा नहीं गया","Saved":"सहेजा गया","Embedded content":"एंबेडेड सामग्री","Edit table source":"तालिका स्रोत संपादित करें","Select a cell to edit it or change the table. Press Alt+Enter while typing.":"किसी सेल को संपादित करने या तालिका बदलने के लिए उसका चयन करें। टाइप करते समय Alt+Enter दबाएँ।","This block contains formatting that needs to be edited in Markdown.":"इस ब्लॉक में फ़ॉर्मेटिंग शामिल है जिसे Markdown में संपादित करने की आवश्यकता है।","Code contents":"कोड सामग्री","Type directly to edit this indented code block.":"इस इंडेंटेड कोड ब्लॉक में सीधे टाइप करके इसे संपादित करें।","Type directly in the code block to edit its contents. Use Markdown to edit the lines that mark where it starts and ends.":"सामग्री संपादित करने के लिए सीधे कोड ब्लॉक में टाइप करें। ब्लॉक की शुरुआत और अंत दर्शाने वाली पंक्तियों को Markdown में संपादित करें।","Use Edit item to change the text. To change the nesting, edit the list in Markdown.":"पाठ बदलने के लिए “सूची आइटम संपादित करें” चुनें। सूची का नेस्टिंग स्तर बदलने के लिए सूची को Markdown में संपादित करें।","Use Edit item or the checkboxes to change this list.":"सूची बदलने के लिए “सूची आइटम संपादित करें” या चेकबॉक्स का उपयोग करें।","Edit list item text":"सूची आइटम टेक्स्ट संपादित करें","Edit item text directly. Edit the list structure in Markdown.":"सूची आइटम का पाठ सीधे संपादित करें। सूची की संरचना Markdown में संपादित करें।","Task":"कार्य","Edit item":"सूची आइटम संपादित करें","List options":"सूची के विकल्प","This table needs to be edited in Markdown.":"इस तालिका को Markdown में संपादित करने की आवश्यकता है।","Add text to this empty cell":"इस खाली सेल में टेक्स्ट जोड़ें","Edit this cell in Markdown":"इस सेल को Markdown में संपादित करें","Edit table cell":"तालिका सेल संपादित करें","Select a cell to edit it. You can edit the underlying table in Markdown.":"इसे संपादित करने के लिए एक सेल का चयन करें। आप Markdown में अंतर्निहित तालिका को संपादित कर सकते हैं।","This cell contains HTML. Edit this cell in Markdown.":"इस सेल में HTML है. इस सेल को Markdown में संपादित करें।","This cell uses Markdown references. Edit this cell in Markdown.":"यह सेल Markdown संदर्भों का उपयोग करता है। इस सेल को Markdown में संपादित करें।","Type to edit this cell. Press Alt+Enter for table options.":"इस सेल को संपादित करने के लिए टाइप करें। तालिका विकल्पों के लिए Alt+Enter दबाएँ।","Type directly in plain cells. Use table options or edit the Markdown for more complex content.":"केवल सादा पाठ वाली सेल में सीधे टाइप करें। अधिक जटिल सामग्री के लिए तालिका विकल्पों का उपयोग करें या Markdown संपादित करें।","Table options":"तालिका के विकल्प","Edit note":"पाद-टिप्पणी संपादित करें","Use Edit note to change supported footnote text.":"जिस पाद-टिप्पणी का पाठ संपादित किया जा सकता है, उसके लिए “पाद-टिप्पणी संपादित करें” का उपयोग करें।","This layout uses HTML. Edit it in Markdown.":"यह लेआउट HTML का उपयोग करता है. इसे Markdown में संपादित करें।","Edit inline code":"इनलाइन कोड संपादित करें","Edit list structure in Markdown":"Markdown में सूची संरचना संपादित करें","Edit the plain list text directly. Edit the list structure in Markdown.":"सादे सूची पाठ को सीधे संपादित करें। Markdown में सूची संरचना संपादित करें।","Edit code in table cell":"तालिका सेल में कोड संपादित करें","Edit table cell text":"तालिका सेल टेक्स्ट संपादित करें","Edit preformatted text":"पूर्व स्वरूपित पाठ संपादित करें","Edit disclosure title":"विस्तार योग्य अनुभाग का शीर्षक संपादित करें","Edit text":"पाठ संपादित करें","Type in the cell text. Press Alt+Enter for cell options.":"सेल टेक्स्ट टाइप करें. सेल विकल्पों के लिए Alt+Enter दबाएँ।","Edit the text directly. Edit the surrounding structure in Markdown.":"पाठ को सीधे संपादित करें. Markdown में आसपास की संरचना संपादित करें।","Edit structure in Markdown":"Markdown में संरचना संपादित करें","Edit quoted text":"उद्धृत पाठ संपादित करें","Edit the plain text directly. Edit the quote structure in Markdown.":"सादा पाठ सीधे संपादित करें। Markdown में ब्लॉक उद्धरण की संरचना संपादित करें।","Edit heading text":"शीर्षक पाठ संपादित करें","Edit the heading text directly. Edit the heading style in Markdown.":"शीर्षक पाठ को सीधे संपादित करें. Markdown में शीर्षक शैली संपादित करें।","Heading style":"शीर्षक शैली","Edit this item in Markdown":"इस आइटम को Markdown में संपादित करें","Markdown only":"केवल Markdown","Visual only":"केवल विज़ुअल संपादक","Action":"कार्रवाई","Apply":"लागू करें","The Markdown changed. Reopen this editor to try again.":"Markdown बदल गया। पुनः प्रयास करने के लिए इस संपादक को पुनः खोलें।","Edit list item":"सूची आइटम संपादित करें","Item text (Markdown)":"आइटम टेक्स्ट (Markdown)","New item":"नया सूची आइटम","Enter item text or choose Remove item.":"सूची आइटम का पाठ दर्ज करें या “सूची आइटम हटाएँ” चुनें।","Enter item text.":"आइटम टेक्स्ट दर्ज करें.","Add item below":"नीचे आइटम जोड़ें","Remove item":"सूची आइटम हटाएँ","Remove image":"छवि हटाएँ","Indent under previous item":"पिछले आइटम के अंतर्गत इंडेंट","Outdent item":"सूची आइटम का इंडेंट घटाएँ","This item has no parent to outdent from.":"इस सूची आइटम का कोई उच्च-स्तरीय आइटम नहीं है, इसलिए इसका इंडेंट कम नहीं किया जा सकता।","Heading":"शीर्षक","Edit footnote":"पाद-टिप्पणी संपादित करें","Note text":"पाद-टिप्पणी का पाठ","Enter the note text on one line.":"नोट टेक्स्ट को एक पंक्ति में दर्ज करें.","Cell text":"सेल टेक्स्ट","Add row below":"नीचे पंक्ति जोड़ें","Add column after":"बाद में कॉलम जोड़ें","New column":"नया स्तंभ","Remove row":"पंक्ति हटाएँ","Remove column":"कॉलम हटाएँ","Align column left":"स्तंभ को बाईं ओर संरेखित करें","Center column":"कॉलम की सामग्री केंद्र में करें","Align column right":"कॉलम को दाईं ओर संरेखित करें","Cell text (Markdown)":"सेल टेक्स्ट (Markdown)","Close inline code before adding a line break.":"लाइन ब्रेक जोड़ने से पहले इनलाइन कोड बंद करें।","This cell text would change the table structure. Add a space before the separator in Markdown.":"यह सेल टेक्स्ट तालिका संरचना को बदल देगा। Markdown में विभाजक से पहले एक स्थान जोड़ें।","Alt text":"वैकल्पिक पाठ","Link text (Markdown)":"लिंक टेक्स्ट (Markdown)","Image URL":"छवि यूआरएल","Link URL":"लिंक यूआरएल","URL":"यूआरएल","Edit linked image":"लिंक की गई छवि संपादित करें","Edit image":"छवि संपादित करें","Video URL":"वीडियो का URL","Invalid video URL.":"वीडियो का URL अमान्य है।","Watch on YouTube":"YouTube पर देखें","Edit link":"लिंक संपादित करें","Enter text without a closing bracket.":"समापन कोष्ठक के बिना पाठ दर्ज करें।","Enter an HTTP or HTTPS URL without spaces or parentheses.":"रिक्त स्थान या कोष्ठक के बिना HTTP या HTTPS URL दर्ज करें।","Number of columns (2–8)":"स्तंभों की संख्या (2-8)","Header {number}":"कॉलम शीर्षलेख {number}","Cell":"सेल","Open…":"खोलें…","New":"नया","Print…":"प्रिंट करें…","Close":"बंद करें","File":"फ़ाइल","About Markdown Vision…":"Markdown Vision के बारे में…","Quit Markdown Vision":"Markdown Vision से बाहर निकलें","Quit":"ऐप बंद करें","Help":"सहायता","Could not enumerate system fonts":"सिस्टम फ़ॉन्ट की सूची प्राप्त नहीं की जा सकी","No system fonts found":"कोई सिस्टम फ़ॉन्ट नहीं मिला","Could not open document":"दस्तावेज़ नहीं खोला जा सका","The document could not be opened. Your current changes are still available. {message}":"दस्तावेज़ खोला नहीं जा सका. आपके वर्तमान परिवर्तन अभी भी उपलब्ध हैं. {message}","Discard your unsaved changes and close Markdown Vision?":"अपने सहेजे न गए परिवर्तन त्यागें और Markdown Vision बंद करें?","Discard your unsaved changes and quit Markdown Vision?":"अपने सहेजे न गए परिवर्तन त्यागें और Markdown Vision छोड़ें?","Unknown confirmation request":"अज्ञात पुष्टिकरण अनुरोध","Keep editing":"संपादन करते रहें","Discard":"त्यागें","Unsaved changes":"सहेजे न गए परिवर्तन","The document is no longer open. Use Save As.":"दस्तावेज़ अब खुला नहीं है. इस रूप में सहेजें का उपयोग करें.","This file has mixed line endings or invalid UTF-8. Use Save As.":"इस फ़ाइल में अलग-अलग लाइन एंडिंग हैं या यह मान्य UTF-8 में नहीं है। “इस रूप में सहेजें” का उपयोग करें।","Saving through a symbolic link is not supported. Use Save As.":"प्रतीकात्मक लिंक के माध्यम से सहेजना समर्थित नहीं है। “इस रूप में सहेजें” का उपयोग करें।","Invalid destination":"अमान्य गंतव्य","The destination changed on disk. Use Save As to preserve your edits.":"डिस्क पर लक्ष्य फ़ाइल बदल गई है। अपने बदलाव सुरक्षित रखने के लिए “इस रूप में सहेजें” का उपयोग करें।","The update process failed.":"अद्यतन प्रक्रिया विफल रही.","Could not restore the open document.":"खुले दस्तावेज़ को पुनर्स्थापित नहीं किया जा सका.","Could not restart Markdown Vision.":"Markdown Vision पुनः प्रारंभ नहीं किया जा सका.","Restart is not available on this platform.":"इस प्लेटफ़ॉर्म पर पुनरारंभ उपलब्ध नहीं है.","The update information is invalid.":"अद्यतन जानकारी अमान्य है.","Automatic updates require an installed DEB or RPM package.":"स्वचालित अपडेट के लिए एक स्थापित DEB या RPM पैकेज की आवश्यकता होती है।","This architecture is not supported.":"यह आर्किटेक्चर समर्थित नहीं है.","Could not identify the Linux distribution.":"Linux वितरण की पहचान नहीं कर सका।","The RPM package manager is unavailable.":"RPM पैकेज प्रबंधक अनुपलब्ध है.","Markdown Vision is not installed as a compatible RPM package.":"Markdown Vision संगत RPM पैकेज के रूप में स्थापित नहीं है।","This update is not newer than the installed package.":"यह अद्यतन स्थापित पैकेज से नया नहीं है.","The Debian package manager is unavailable.":"डेबियन पैकेज मैनेजर अनुपलब्ध है।","Markdown Vision is not installed as a DEB package.":"Markdown Vision DEB पैकेज के रूप में स्थापित नहीं है।","Could not determine the installed version.":"स्थापित संस्करण निर्धारित नहीं किया जा सका.","Could not compare package versions.":"पैकेज संस्करणों की तुलना नहीं की जा सकी.","Could not create a temporary download folder.":"अस्थायी डाउनलोड फ़ोल्डर नहीं बनाया जा सका.","Could not start the download.":"डाउनलोड प्रारंभ नहीं हो सका.","The update could not be downloaded.":"अपडेट डाउनलोड नहीं किया जा सका.","Could not verify the update.":"अद्यतन सत्यापित नहीं किया जा सका.","The downloaded update failed verification.":"डाउनलोड किए गए अपडेट का सत्यापन विफल रहा।","Could not inspect the update package.":"अद्यतन पैकेज़ का निरीक्षण नहीं किया जा सका.","The downloaded package has unexpected metadata.":"डाउनलोड किए गए पैकेज में अप्रत्याशित मेटाडेटा है।","Version":"संस्करण","Could not start the system installer.":"सिस्टम इंस्टॉलर प्रारंभ नहीं हो सका.","Installation was cancelled or failed. Please try again.":"इंस्टॉल करने की प्रक्रिया रद्द हो गई या विफल रही। कृपया फिर से प्रयास करें।","Could not verify the installed update.":"स्थापित अद्यतन को सत्यापित नहीं किया जा सका.","The installer did not update Markdown Vision to the expected version.":"इंस्टॉलर ने Markdown Vision को अपेक्षित संस्करण में अपडेट नहीं किया।","Automatic DEB updates are only available on Linux.":"स्वचालित DEB अपडेट केवल Linux पर उपलब्ध हैं।","Markdown Vision Native":"Markdown Vision Native","Markdown Vision could not read this file.":"Markdown Vision इस फ़ाइल को नहीं पढ़ सका।","Markdown files":"Markdown फ़ाइलें","Text files":"पाठ फ़ाइलें","All files":"सभी फ़ाइलें","Save Markdown file":"Markdown फ़ाइल सहेजें","This document is no longer open. Reopen the file or use Save As.":"यह दस्तावेज़ अब खुला नहीं है. फ़ाइल को दोबारा खोलें या इस रूप में सहेजें का उपयोग करें।","Use Save As to create a UTF-8 copy of this file.":"इस फ़ाइल की UTF-8 प्रतिलिपि बनाने के लिए “इस रूप में सहेजें” का उपयोग करें।","This file uses mixed line endings. Use Save As to create a copy with consistent line endings.":"इस फ़ाइल में पंक्तियों के अंत के अलग-अलग प्रारूप हैं। एक समान प्रारूप वाली प्रति बनाने के लिए “इस रूप में सहेजें” का उपयोग करें।","Windows could not open the Save As dialog.":"Windows इस रूप में सहेजें संवाद नहीं खोल सका।","The draft could not be encoded as UTF-8.":"ड्राफ्ट को UTF-8 के रूप में एन्कोड नहीं किया जा सका।","Windows could not read the selected destination.":"Windows चयनित गंतव्य को नहीं पढ़ सका।","The file changed on disk or is unavailable. Use Save As to keep your edits in a separate copy.":"फ़ाइल डिस्क पर बदल गई है या अनुपलब्ध है. अपने संपादनों को एक अलग प्रतिलिपि में रखने के लिए इस रूप में सहेजें का उपयोग करें।","Windows could not save the file. Check that the file is writable, or use Save As.":"Windows फ़ाइल सहेज नहीं सका. जांचें कि फ़ाइल लिखने योग्य है, या इस रूप में सहेजें का उपयोग करें।","Windows could not restore the original file during the save. The original is at {path}.":"Windows सेव के दौरान मूल फ़ाइल को पुनर्स्थापित नहीं कर सका। मूल {path} पर है।","The save request could not be completed.":"सहेजने का अनुरोध पूरा नहीं किया जा सका.","Markdown Vision could not prepare its application files in your local app data folder.":"Markdown Vision आपके स्थानीय ऐप डेटा फ़ोल्डर में अपनी एप्लिकेशन फ़ाइलें तैयार नहीं कर सका।","Microsoft Edge WebView2 Runtime is required.":"Microsoft Edge WebView2 रनटाइम आवश्यक है।","Markdown Vision could not start. {error}":"Markdown Vision प्रारंभ नहीं हो सका. {error}","Unknown native method: {method}":"अज्ञात मूल विधि: {method}","Heading {level}":"स्तर {level} का शीर्षक","Remove link":"लिंक हटाएँ","link text":"लिंक का पाठ"}},
  "id": {"searchText":"Cari dalam teks","searchPanel":"Pencarian teks","words":"{count} kata","search":"{count} hasil pencarian","sourceOnly":"Hanya Markdown","visualOnly":"Hanya editor visual","previousMatch":"Hasil pencarian sebelumnya","nextMatch":"Hasil pencarian berikutnya","closeSearch":"Tutup pencarian","fixedFonts":"Font lebar tetap yang tersedia: {count}","proportionalFonts":"Font lebar variabel yang tersedia: {count}","fontMatches":"Hasil pencarian untuk “{query}”: {count}","noFixedFonts":"Tidak ada font dengan lebar tetap yang cocok dengan “{query}”.","noProportionalFonts":"Tidak ada font dengan lebar variabel yang cocok dengan “{query}”.","fontLoading":"Memuat font yang diinstal…","fontName":"Masukkan nama font apa pun yang diinstal.","position":"{current} dari {total}","scopedPosition":"{current} dari {total} · {scope}","settings":"Pengaturan","closeSettings":"Tutup pengaturan","proportionalFont":"Font dengan lebar variabel","fixedFont":"Font dengan lebar tetap","proportionalHint":"Ketikkan nama font atau pilih font yang diinstal.","fixedHint":"Digunakan untuk kode dan teks lain dengan lebar karakter tetap.","textSize":"Ukuran teks","automaticTextSize":"Ukuran teks otomatis","automatic":"Otomatis","lineSpacing":"Spasi baris","pageWidth":"Batas lebar halaman","automaticPageWidth":"Lebar halaman otomatis","cursor":"Baris {line}, kolom {column}","saving":"Menyimpan…","unsaved":"Belum disimpan","saved":"Disimpan","sizePx":"{size} piksel","ui":{"The isolated Print renderer stopped unexpectedly. Your document remains open.":"Perender Print terisolasi berhenti secara tak terduga. Dokumen Anda tetap terbuka.","Markdown formatting":"Pemformatan Markdown","Undo":"Urungkan","Redo":"Ulangi","Bold (Ctrl+B)":"Tebal (Ctrl+B)","Bold":"Tebal","Italic (Ctrl+I)":"Miring (Ctrl+I)","Italic":"Miring","Strikethrough":"Dicoret","Cycle heading level (H1–H6, then normal text)":"Ganti tingkat judul secara bergiliran (H1–H6, lalu teks biasa)","Cycle heading level":"Ganti tingkat judul secara bergiliran","Bulleted list":"Daftar berpoin","Task list":"Daftar tugas","Numbered list":"Daftar bernomor","Quote":"Kutipan","Inline code":"Kode sebaris","Code block":"Blok kode","Link":"Tautan","Insert table":"Sisipkan tabel","Insert picture":"Sisipkan gambar","Superscript":"Teks pangkat","Subscript":"Subskrip","Underline":"Garis bawah","Spoiler":"Teks tersembunyi","Insert video":"Sisipkan video","Highlight":"Sorot","Horizontal rule":"Garis horizontal","Note":"Catatan","Tip":"Saran","Important":"Penting","Warning":"Peringatan","Caution":"Perhatian","Insert alert":"Sisipkan peringatan","Edit Markdown":"Sunting Markdown","Return to reader":"Kembali ke tampilan baca","New Markdown file (Ctrl+N)":"Berkas Markdown baru (Ctrl+N)","New Markdown file":"Berkas Markdown baru","Open Markdown file":"Buka berkas Markdown","Print (Ctrl+P)":"Cetak (Ctrl+P)","Print document":"Cetak dokumen","Switch to dark mode":"Beralih ke mode gelap","Switch to light mode":"Beralih ke mode terang","About Markdown Vision":"Tentang Markdown Vision","Markdown editor":"Penyunting Markdown","Editor view":"Tampilan editor","Markdown":"Markdown","Markdown left, Visual right":"Markdown di kiri, editor visual di kanan","Split ↔":"Bagi ↔","Visual above Markdown":"Editor visual di atas Markdown","Split ↕":"Bagi ↕","Visual":"Visual","Save (Ctrl+S)":"Simpan (Ctrl+S)","Save":"Simpan","Save As (Ctrl+Shift+S)":"Simpan sebagai (Ctrl+Shift+S)","Save As…":"Simpan sebagai…","Markdown source":"Sumber Markdown","Visual editor":"Editor visual","Visual editing restriction":"Pembatasan pengeditan visual","Edit in Markdown":"Sunting di Markdown","Dismiss":"Tutup pemberitahuan","Markdown pane width":"Lebar panel Markdown","Visual pane height":"Tinggi panel visual","{percent}% Markdown":"{percent}% Markdown","{percent}% Visual":"{percent}% Visual","Save your changes?":"Simpan perubahan Anda?","Save your current document before creating a new file.":"Simpan dokumen Anda saat ini sebelum membuat file baru.","Cancel":"Batalkan","Discard changes":"Buang perubahan","Could not save the draft. Your edits are still open.":"Draf tidak dapat disimpan. Perubahan Anda masih ada di editor.","Copy code":"Salin kode","Code copied":"Kode disalin","Could not copy code":"Tidak dapat menyalin kode","Code language":"Bahasa kode","No language":"Tanpa bahasa","Automatic":"Otomatis","Could not open the print dialog.":"Tidak dapat membuka dialog pencetakan.","{name} (part {part} of {count})":"{name} (bagian {part} dari {count})","Whole document as a PDF file":"Seluruh dokumen sebagai file PDF","Save as PDF":"Simpan sebagai PDF","Could not save the PDF file.":"Tidak dapat menyimpan file PDF.","Longer than {count} pages. Choose a shorter part, or save the whole document as a PDF file.":"Lebih dari {count} halaman. Pilih bagian yang lebih pendek, atau simpan seluruh dokumen sebagai file PDF.","Print":"Cetak","What to print":"Yang akan dicetak","Whole document":"Seluruh dokumen","Current section":"Bagian saat ini","From the current section through":"Dari bagian saat ini sampai","Estimated pages: {count}":"Perkiraan jumlah halaman: {count}","Finding sections…":"Mencari bagian…","Longer than {count} pages. Choose a shorter part.":"Lebih dari {count} halaman. Pilih bagian yang lebih pendek.","From the current position":"Dari posisi saat ini","As much as fits in {count} pages":"Sebanyak yang muat dalam {count} halaman","Back to footnote reference":"Kembali ke rujukan catatan kaki","Loading document…":"Memuat dokumen…","Formatting is disabled because Markdown structure is uncertain in this source range.":"Pemformatan dinonaktifkan karena struktur Markdown untuk rentang sumber ini tidak pasti.","Loading stopped. This preview is incomplete.":"Pemuatan dihentikan. Pratinjau ini belum lengkap.","Search could not be completed.":"Pencarian tidak dapat diselesaikan.","© 2026 Mark Lloyd":"© 2026 Mark Lloyd","GNU GPLv3 license":"Lisensi GNU GPLv3","Version {version}":"Versi {version}","Latest version: checking…":"Versi terbaru: memeriksa…","Latest version: {version}":"Versi terbaru: {version}","Latest compatible version: {version}":"Versi terbaru yang kompatibel: {version}","Update":"Perbarui","Check for updates":"Periksa pembaruan","Restart Markdown Vision":"Mulai ulang Markdown Vision","Unsupported architecture":"Arsitektur tidak didukung","Unsupported platform":"Platform tidak didukung","Installer verification is unavailable":"Verifikasi integritas paket pemasangan tidak tersedia.","Upgrade Markdown Vision":"Perbarui Markdown Vision","Download macOS update":"Unduh pembaruan untuk macOS","Download Linux update":"Unduh pembaruan untuk Linux","Release check failed":"Pemeriksaan versi gagal","Downloading and verifying the update. You may be asked to authenticate.":"Mengunduh dan memverifikasi pembaruan. Anda mungkin diminta untuk mengautentikasi.","Update installed. Restart to use the new version.":"Pembaruan diinstal. Mulai ulang untuk menggunakan versi baru.","Update failed: {error}":"Pembaruan gagal: {error}","Would you like Markdown Vision to open Markdown files by default?":"Jadikan Markdown Vision aplikasi default untuk membuka file Markdown?","Could not set Markdown Vision as the default Markdown app.":"Markdown Vision tidak dapat dijadikan aplikasi default untuk Markdown.","Download and run the Markdown Vision installer? Save any open documents first. Setup may ask to close Markdown Vision.":"Unduh dan jalankan penginstal Markdown Vision? Simpan semua dokumen yang terbuka terlebih dahulu. Penyiapan mungkin meminta untuk menutup Markdown Vision.","Downloading and verifying update…":"Mengunduh dan memverifikasi pembaruan…","Installer started.":"Penginstal dimulai.","Could not download, verify, or start the installer. Please try again.":"Tidak dapat mengunduh, memverifikasi, atau memulai penginstal. Silakan coba lagi.","Text":"Teks","Discard unsaved changes and restart?":"Buang perubahan yang belum disimpan dan mulai ulang?","Could not restart: {error}":"Tidak dapat memulai ulang: {error}","Discard your unsaved changes and open another document?":"Buang perubahan yang belum disimpan dan buka dokumen lain?","Recover unsaved changes?":"Pulihkan perubahan yang belum disimpan?","Markdown Vision closed before your changes to {name} were saved.":"Markdown Vision tertutup sebelum perubahan Anda pada {name} disimpan.","Recover":"Pulihkan","The unsaved changes could not be recovered.":"Perubahan yang belum disimpan tidak dapat dipulihkan.","The unsaved changes could not be recovered because the file changed after they were made.":"Perubahan yang belum disimpan tidak dapat dipulihkan karena file telah berubah setelahnya.","The unsaved changes could not be recovered because the file could not be opened.":"Perubahan yang belum disimpan tidak dapat dipulihkan karena file tidak dapat dibuka.","Go to JSON issue":"Buka lokasi masalah JSON","Format JSON":"Rapikan JSON","Valid JSON":"JSON valid","Invalid JSON at line {line}, column {column}.":"JSON tidak valid pada baris {line}, kolom {column}.","Duplicate JSON key at line {line}, column {column}.":"Kunci JSON duplikat pada baris {line}, kolom {column}.","JSON block is too large to check.":"Blok JSON terlalu besar untuk diperiksa.","JSON block is too large to format.":"Blok JSON terlalu besar untuk diformat.","Update text":"Perbarui teks","Keep unchanged":"Biarkan tanpa perubahan","Previous section":"Bagian sebelumnya","Next section":"Bagian berikutnya","{count} word":"kata {count}","{count} words":"kata-kata {count}","Approximate word count: {count}":"Perkiraan jumlah kata: {count}","Line {line}, column {column}":"Baris {line}, kolom {column}","Untitled.md":"Tanpa judul.md","Double-click or press Alt+Enter to edit this item":"Klik dua kali atau tekan Alt+Enter untuk mengedit item ini","Saving…":"Menyimpan…","Unsaved":"Belum disimpan","Saved":"Disimpan","Embedded content":"Konten yang disematkan","Edit table source":"Sunting sumber tabel","Select a cell to edit it or change the table. Press Alt+Enter while typing.":"Pilih sel untuk mengeditnya atau mengubah tabel. Tekan Alt+Enter saat mengetik.","This block contains formatting that needs to be edited in Markdown.":"Blok ini berisi format yang perlu diedit di Markdown.","Code contents":"Isi kode","Type directly to edit this indented code block.":"Ketik langsung di dalam blok kode berindentasi ini untuk mengeditnya.","Type directly in the code block to edit its contents. Use Markdown to edit the lines that mark where it starts and ends.":"Ketik langsung di dalam blok kode untuk mengedit isinya. Gunakan Markdown untuk mengedit baris yang menandai awal dan akhir blok.","Use Edit item to change the text. To change the nesting, edit the list in Markdown.":"Gunakan “Sunting item daftar” untuk mengubah teks. Untuk mengubah tingkat inden, sunting daftar dalam Markdown.","Use Edit item or the checkboxes to change this list.":"Gunakan “Sunting item daftar” atau kotak centang untuk mengubah daftar.","Edit list item text":"Sunting teks item daftar","Edit item text directly. Edit the list structure in Markdown.":"Sunting teks item secara langsung. Sunting struktur daftar di Markdown.","Task":"Tugas","Edit item":"Sunting item daftar","List options":"Opsi daftar","This table needs to be edited in Markdown.":"Tabel ini perlu diedit di Markdown.","Add text to this empty cell":"Tambahkan teks ke sel kosong ini","Edit this cell in Markdown":"Sunting sel ini di Markdown","Edit table cell":"Sunting sel tabel","Select a cell to edit it. You can edit the underlying table in Markdown.":"Pilih sel untuk mengeditnya. Anda dapat mengedit tabel sumber di Markdown.","This cell contains HTML. Edit this cell in Markdown.":"Sel ini berisi HTML. Sunting sel ini di Markdown.","This cell uses Markdown references. Edit this cell in Markdown.":"Sel ini menggunakan referensi Markdown. Sunting sel ini di Markdown.","Type to edit this cell. Press Alt+Enter for table options.":"Ketik untuk mengedit sel ini. Tekan Alt+Enter untuk opsi tabel.","Type directly in plain cells. Use table options or edit the Markdown for more complex content.":"Ketik langsung di sel yang hanya berisi teks biasa. Gunakan opsi tabel atau edit Markdown untuk konten yang lebih kompleks.","Table options":"Opsi tabel","Edit note":"Sunting catatan","Use Edit note to change supported footnote text.":"Gunakan “Sunting catatan” untuk mengubah teks catatan kaki yang dapat diedit.","This layout uses HTML. Edit it in Markdown.":"Tata letak ini menggunakan HTML. Sunting di Markdown.","Edit inline code":"Sunting kode sebaris","Edit list structure in Markdown":"Sunting struktur daftar di Markdown","Edit the plain list text directly. Edit the list structure in Markdown.":"Sunting teks daftar biasa secara langsung. Sunting struktur daftar di Markdown.","Edit code in table cell":"Sunting kode di sel tabel","Edit table cell text":"Sunting teks sel tabel","Edit preformatted text":"Sunting teks yang telah diformat sebelumnya","Edit disclosure title":"Sunting judul bagian yang dapat diperluas","Edit text":"Sunting teks","Type in the cell text. Press Alt+Enter for cell options.":"Ketikkan teks sel. Tekan Alt+Enter untuk opsi sel.","Edit the text directly. Edit the surrounding structure in Markdown.":"Sunting teks secara langsung. Sunting struktur sekitarnya di Markdown.","Edit structure in Markdown":"Sunting struktur di Markdown","Edit quoted text":"Sunting teks yang dikutip","Edit the plain text directly. Edit the quote structure in Markdown.":"Sunting teks biasa secara langsung. Sunting struktur kutipan blok di Markdown.","Edit heading text":"Sunting teks judul","Edit the heading text directly. Edit the heading style in Markdown.":"Sunting teks judul secara langsung. Sunting gaya judul di Markdown.","Heading style":"Gaya judul","Edit this item in Markdown":"Sunting item ini di Markdown","Markdown only":"Hanya Markdown","Visual only":"Hanya editor visual","Action":"Tindakan","Apply":"Terapkan","The Markdown changed. Reopen this editor to try again.":"Markdown berubah. Buka kembali editor ini untuk mencoba lagi.","Edit list item":"Sunting item daftar","Item text (Markdown)":"Teks item (Markdown)","New item":"Item daftar baru","Enter item text or choose Remove item.":"Masukkan teks item daftar atau pilih “Hapus item daftar”.","Enter item text.":"Masukkan teks item.","Add item below":"Tambahkan item di bawah","Remove item":"Hapus item daftar","Remove image":"Hapus gambar","Indent under previous item":"Indentasi di bawah item sebelumnya","Outdent item":"Kurangi inden item daftar","This item has no parent to outdent from.":"Item ini tidak memiliki item induk, sehingga indentasinya tidak dapat dikurangi.","Heading":"Judul","Edit footnote":"Sunting catatan kaki","Note text":"Teks catatan kaki","Enter the note text on one line.":"Masukkan teks catatan dalam satu baris.","Cell text":"Teks sel","Add row below":"Tambahkan baris di bawah","Add column after":"Tambahkan kolom setelahnya","New column":"Kolom baru","Remove row":"Hapus baris","Remove column":"Hapus kolom","Align column left":"Sejajarkan kolom ke kiri","Center column":"Ratakan isi kolom ke tengah","Align column right":"Sejajarkan kolom ke kanan","Cell text (Markdown)":"Teks sel (Markdown)","Close inline code before adding a line break.":"Tutup kode sebaris sebelum menambahkan jeda baris.","This cell text would change the table structure. Add a space before the separator in Markdown.":"Teks sel ini akan mengubah struktur tabel. Tambahkan spasi sebelum pemisah di Markdown.","Alt text":"Teks alternatif","Link text (Markdown)":"Teks tautan (Markdown)","Image URL":"URL gambar","Link URL":"URL tautan","URL":"URL","Edit linked image":"Sunting gambar tertaut","Edit image":"Sunting gambar","Video URL":"URL video","Invalid video URL.":"URL video tidak valid.","Watch on YouTube":"Tonton di YouTube","Edit link":"Sunting tautan","Enter text without a closing bracket.":"Masukkan teks tanpa tanda kurung tutup.","Enter an HTTP or HTTPS URL without spaces or parentheses.":"Masukkan URL HTTP atau HTTPS tanpa spasi atau tanda kurung.","Number of columns (2–8)":"Jumlah kolom (2–8)","Header {number}":"Judul kolom {number}","Cell":"Sel","Open…":"Buka…","New":"Baru","Print…":"Cetak…","Close":"Tutup","File":"Berkas","About Markdown Vision…":"Tentang Markdown Vision…","Quit Markdown Vision":"Keluar dari Markdown Vision","Quit":"Keluar","Help":"Bantuan","Could not enumerate system fonts":"Tidak dapat memperoleh daftar font sistem","No system fonts found":"Tidak ada font sistem yang ditemukan","Could not open document":"Tidak dapat membuka dokumen","The document could not be opened. Your current changes are still available. {message}":"Dokumen itu tidak dapat dibuka. Perubahan Anda saat ini masih tersedia. {message}","Discard your unsaved changes and close Markdown Vision?":"Buang perubahan Anda yang belum disimpan dan tutup Markdown Vision?","Discard your unsaved changes and quit Markdown Vision?":"Buang perubahan Anda yang belum disimpan dan keluar dari Markdown Vision?","Unknown confirmation request":"Permintaan konfirmasi tidak diketahui","Keep editing":"Lanjutkan pengeditan","Discard":"Buang","Unsaved changes":"Perubahan yang belum disimpan","The document is no longer open. Use Save As.":"Dokumen tidak lagi terbuka. Gunakan “Simpan sebagai”.","This file has mixed line endings or invalid UTF-8. Use Save As.":"Berkas ini memiliki akhiran baris yang berbeda-beda atau pengodean UTF-8 yang tidak valid. Gunakan “Simpan sebagai”.","Saving through a symbolic link is not supported. Use Save As.":"Menyimpan melalui tautan simbolis tidak didukung. Gunakan “Simpan sebagai”.","Invalid destination":"Tujuan tidak valid","The destination changed on disk. Use Save As to preserve your edits.":"Berkas tujuan telah berubah di disk. Gunakan “Simpan sebagai” untuk mempertahankan perubahan Anda.","The update process failed.":"Proses pembaruan gagal.","Could not restore the open document.":"Tidak dapat memulihkan dokumen yang terbuka.","Could not restart Markdown Vision.":"Tidak dapat memulai ulang Markdown Vision.","Restart is not available on this platform.":"Mulai ulang tidak tersedia di platform ini.","The update information is invalid.":"Informasi pembaruan tidak valid.","Automatic updates require an installed DEB or RPM package.":"Pembaruan otomatis memerlukan paket DEB atau RPM yang diinstal.","This architecture is not supported.":"Arsitektur ini tidak didukung.","Could not identify the Linux distribution.":"Tidak dapat mengidentifikasi distribusi Linux.","The RPM package manager is unavailable.":"Manajer paket RPM tidak tersedia.","Markdown Vision is not installed as a compatible RPM package.":"Markdown Vision tidak diinstal sebagai paket RPM yang kompatibel.","This update is not newer than the installed package.":"Pembaruan ini tidak lebih baru dari paket yang diinstal.","The Debian package manager is unavailable.":"Manajer paket Debian tidak tersedia.","Markdown Vision is not installed as a DEB package.":"Markdown Vision tidak diinstal sebagai paket DEB.","Could not determine the installed version.":"Tidak dapat menentukan versi yang diinstal.","Could not compare package versions.":"Tidak dapat membandingkan versi paket.","Could not create a temporary download folder.":"Tidak dapat membuat folder unduhan sementara.","Could not start the download.":"Tidak dapat memulai pengunduhan.","The update could not be downloaded.":"Pembaruan tidak dapat diunduh.","Could not verify the update.":"Tidak dapat memverifikasi pembaruan.","The downloaded update failed verification.":"Pembaruan yang diunduh gagal verifikasi.","Could not inspect the update package.":"Tidak dapat memeriksa paket pembaruan.","The downloaded package has unexpected metadata.":"Paket yang diunduh memiliki metadata yang tidak terduga.","Version":"Versi","Could not start the system installer.":"Tidak dapat memulai penginstal sistem.","Installation was cancelled or failed. Please try again.":"Instalasi dibatalkan atau gagal. Silakan coba lagi.","Could not verify the installed update.":"Tidak dapat memverifikasi pembaruan yang diinstal.","The installer did not update Markdown Vision to the expected version.":"Penginstal tidak memperbarui Markdown Vision ke versi yang diharapkan.","Automatic DEB updates are only available on Linux.":"Pembaruan DEB otomatis hanya tersedia di Linux.","Markdown Vision Native":"Markdown Vision Native","Markdown Vision could not read this file.":"Markdown Vision tidak dapat membaca file ini.","Markdown files":"Berkas Markdown","Text files":"File teks","All files":"Semua file","Save Markdown file":"Simpan berkas Markdown","This document is no longer open. Reopen the file or use Save As.":"Dokumen ini tidak lagi terbuka. Buka kembali file atau gunakan Simpan Sebagai.","Use Save As to create a UTF-8 copy of this file.":"Gunakan “Simpan sebagai” untuk membuat salinan UTF-8 dari berkas ini.","This file uses mixed line endings. Use Save As to create a copy with consistent line endings.":"Berkas ini menggunakan akhiran baris yang berbeda-beda. Gunakan “Simpan sebagai” untuk membuat salinan dengan akhiran baris yang konsisten.","Windows could not open the Save As dialog.":"Windows tidak dapat membuka dialog Simpan Sebagai.","The draft could not be encoded as UTF-8.":"Draf tidak dapat dikodekan sebagai UTF-8.","Windows could not read the selected destination.":"Windows tidak dapat membaca tujuan yang dipilih.","The file changed on disk or is unavailable. Use Save As to keep your edits in a separate copy.":"File diubah pada disk atau tidak tersedia. Gunakan Simpan Sebagai untuk menyimpan hasil edit Anda dalam salinan terpisah.","Windows could not save the file. Check that the file is writable, or use Save As.":"Windows tidak dapat menyimpan berkas. Periksa apakah berkas dapat ditulis, atau gunakan “Simpan sebagai”.","Windows could not restore the original file during the save. The original is at {path}.":"Windows tidak dapat mengembalikan file asli selama penyimpanan. Yang asli ada di {path}.","The save request could not be completed.":"Permintaan penyimpanan tidak dapat diselesaikan.","Markdown Vision could not prepare its application files in your local app data folder.":"Markdown Vision tidak dapat menyiapkan file aplikasinya di folder data aplikasi lokal Anda.","Microsoft Edge WebView2 Runtime is required.":"Microsoft Edge WebView2 Runtime diperlukan.","Markdown Vision could not start. {error}":"Markdown Vision tidak dapat memulai. {error}","Unknown native method: {method}":"Metode asli tidak diketahui: {method}","Heading {level}":"Judul {level}","Remove link":"Hapus tautan","link text":"teks tautan"}},
  "it": {"searchText":"Cerca nel testo","searchPanel":"Ricerca nel testo","words":{"one":"{count} parola","other":"{count} parole"},"search":{"one":"{count} risultato della ricerca","other":"{count} risultati della ricerca"},"sourceOnly":"Solo Markdown","visualOnly":"Solo editor visuale","previousMatch":"Risultato precedente","nextMatch":"Risultato successivo","closeSearch":"Chiudi la ricerca","fixedFonts":"Font a larghezza fissa disponibili: {count}","proportionalFonts":"Font proporzionali disponibili: {count}","fontMatches":"Risultati per «{query}»: {count}","noFixedFonts":"Nessun font a larghezza fissa corrisponde a «{query}».","noProportionalFonts":"Nessun font proporzionale corrisponde a «{query}».","fontLoading":"Caricamento dei font installati…","fontName":"Digita il nome di un font installato.","position":"{current} di {total}","scopedPosition":"{current} di {total} · {scope}","settings":"Impostazioni","closeSettings":"Chiudi le impostazioni","proportionalFont":"Font proporzionale","fixedFont":"Font a larghezza fissa","proportionalHint":"Digita il nome di un font o scegli un font installato.","fixedHint":"Utilizzato per il codice e altro testo a larghezza fissa.","textSize":"Dimensione del testo","automaticTextSize":"Dimensione automatica del testo","automatic":"Automatico","lineSpacing":"Interlinea","pageWidth":"Limite di larghezza della pagina","automaticPageWidth":"Larghezza pagina automatica","cursor":"Riga {line}, colonna {column}","saving":"Salvataggio in corso…","unsaved":"Non salvato","saved":"Salvato","sizePx":"{size}px","ui":{"The isolated Print renderer stopped unexpectedly. Your document remains open.":"Il renderer di stampa isolato si è arrestato in modo imprevisto. Il documento resta aperto.","Markdown formatting":"Formattazione Markdown","Undo":"Annulla","Redo":"Ripeti","Bold (Ctrl+B)":"Grassetto (Ctrl+B)","Bold":"Grassetto","Italic (Ctrl+I)":"Corsivo (Ctrl+I)","Italic":"Corsivo","Strikethrough":"Barrato","Cycle heading level (H1–H6, then normal text)":"Scorri i livelli di intestazione (H1–H6, poi testo normale)","Cycle heading level":"Scorri i livelli di intestazione","Bulleted list":"Elenco puntato","Task list":"Elenco attività","Numbered list":"Elenco numerato","Quote":"Citazione","Inline code":"Codice in linea","Code block":"Blocco di codice","Link":"Collegamento","Insert table":"Inserisci tabella","Insert picture":"Inserisci immagine","Superscript":"Apice","Subscript":"Pedice","Underline":"Sottolineato","Spoiler":"Testo nascosto","Insert video":"Inserisci video","Highlight":"Evidenzia","Horizontal rule":"Linea orizzontale","Note":"Nota","Tip":"Suggerimento","Important":"Importante","Warning":"Avviso","Caution":"Attenzione","Insert alert":"Inserisci avviso","Edit Markdown":"Modifica Markdown","Return to reader":"Torna alla vista di lettura","New Markdown file (Ctrl+N)":"Nuovo file Markdown (Ctrl+N)","New Markdown file":"Nuovo file Markdown","Open Markdown file":"Apri il file Markdown","Print (Ctrl+P)":"Stampa (Ctrl+P)","Print document":"Stampa documento","Switch to dark mode":"Passa alla modalità oscura","Switch to light mode":"Passa alla modalità chiara","About Markdown Vision":"Informazioni su Markdown Vision","Markdown editor":"Editor Markdown","Editor view":"Vista di modifica","Markdown":"Markdown","Markdown left, Visual right":"Markdown a sinistra, editor visuale a destra","Split ↔":"Dividi ↔","Visual above Markdown":"Editor visuale sopra Markdown","Split ↕":"Dividi ↕","Visual":"Visuale","Save (Ctrl+S)":"Salva (Ctrl+S)","Save":"Salva","Save As (Ctrl+Shift+S)":"Salva con nome (Ctrl+Shift+S)","Save As…":"Salva con nome…","Markdown source":"Sorgente Markdown","Visual editor":"Editor visuale","Visual editing restriction":"Restrizione alla modifica visiva","Edit in Markdown":"Modifica in Markdown","Dismiss":"Chiudi avviso","Markdown pane width":"Larghezza del riquadro Markdown","Visual pane height":"Altezza del riquadro visuale","{percent}% Markdown":"{percent}% Markdown","{percent}% Visual":"{percent}% visuale","Save your changes?":"Vuoi salvare le modifiche?","Save your current document before creating a new file.":"Salva il documento corrente prima di creare un nuovo file.","Cancel":"Annulla","Discard changes":"Scarta modifiche","Could not save the draft. Your edits are still open.":"Impossibile salvare la bozza. Le modifiche sono ancora nell’editor.","Copy code":"Copia il codice","Code copied":"Codice copiato","Could not copy code":"Impossibile copiare il codice","Code language":"Linguaggio del codice","No language":"Nessun linguaggio","Automatic":"Automatico","Could not open the print dialog.":"Impossibile aprire la finestra di dialogo di stampa.","{name} (part {part} of {count})":"{name} (parte {part} di {count})","Whole document as a PDF file":"Intero documento come file PDF","Save as PDF":"Salva come PDF","Could not save the PDF file.":"Impossibile salvare il file PDF.","Longer than {count} pages. Choose a shorter part, or save the whole document as a PDF file.":"Più di {count} pagine. Scegli una parte più breve o salva l’intero documento come file PDF.","Print":"Stampa","What to print":"Cosa stampare","Whole document":"Intero documento","Current section":"Sezione corrente","From the current section through":"Dalla sezione corrente fino a","Estimated pages: {count}":"Pagine stimate: {count}","Finding sections…":"Ricerca delle sezioni…","Longer than {count} pages. Choose a shorter part.":"Più di {count} pagine. Scegli una parte più breve.","From the current position":"Dalla posizione corrente","As much as fits in {count} pages":"Quanto entra in {count} pagine","Back to footnote reference":"Torna al riferimento della nota","Loading document…":"Caricamento del documento…","Formatting is disabled because Markdown structure is uncertain in this source range.":"La formattazione è disattivata perché la struttura Markdown per questo intervallo sorgente è incerta.","Loading stopped. This preview is incomplete.":"Caricamento interrotto. Questa anteprima è incompleta.","Search could not be completed.":"Impossibile completare la ricerca.","© 2026 Mark Lloyd":"© 2026 Mark Lloyd","GNU GPLv3 license":"Licenza GNU GPLv3","Version {version}":"Versione {version}","Latest version: checking…":"Ultima versione: controllo…","Latest version: {version}":"Ultima versione: {version}","Latest compatible version: {version}":"Ultima versione compatibile: {version}","Update":"Aggiorna","Check for updates":"Controlla gli aggiornamenti","Restart Markdown Vision":"Riavvia Markdown Vision","Unsupported architecture":"Architettura non supportata","Unsupported platform":"Piattaforma non supportata","Installer verification is unavailable":"Non è possibile verificare l'integrità del programma di installazione.","Upgrade Markdown Vision":"Aggiorna Markdown Vision","Download macOS update":"Scarica l'aggiornamento macOS","Download Linux update":"Scarica l'aggiornamento Linux","Release check failed":"Controllo della versione non riuscito","Downloading and verifying the update. You may be asked to authenticate.":"Download e verifica dell'aggiornamento. Potrebbe esserti chiesto di autenticarti.","Update installed. Restart to use the new version.":"Aggiornamento installato. Riavvia per utilizzare la nuova versione.","Update failed: {error}":"Aggiornamento non riuscito: {error}","Would you like Markdown Vision to open Markdown files by default?":"Vuoi impostare Markdown Vision come app predefinita per aprire i file Markdown?","Could not set Markdown Vision as the default Markdown app.":"Impossibile impostare Markdown Vision come app predefinita per Markdown.","Download and run the Markdown Vision installer? Save any open documents first. Setup may ask to close Markdown Vision.":"Scaricare ed eseguire il programma di installazione Markdown Vision? Salvare prima tutti i documenti aperti. Il programma di installazione potrebbe chiedere di chiudere Markdown Vision.","Downloading and verifying update…":"Download e verifica dell'aggiornamento…","Installer started.":"Avviato il programma di installazione.","Could not download, verify, or start the installer. Please try again.":"Impossibile scaricare, verificare o avviare il programma di installazione. Per favore riprova.","Text":"Testo","Discard unsaved changes and restart?":"Eliminare le modifiche non salvate e riavviare?","Could not restart: {error}":"Impossibile riavviare: {error}","Discard your unsaved changes and open another document?":"Eliminare le modifiche non salvate e aprire un altro documento?","Recover unsaved changes?":"Vuoi recuperare le modifiche non salvate?","Markdown Vision closed before your changes to {name} were saved.":"Markdown Vision si è chiuso prima che le modifiche a {name} fossero salvate.","Recover":"Recupera","The unsaved changes could not be recovered.":"Non è stato possibile recuperare le modifiche non salvate.","The unsaved changes could not be recovered because the file changed after they were made.":"Non è stato possibile recuperare le modifiche non salvate perché il file è cambiato in seguito.","The unsaved changes could not be recovered because the file could not be opened.":"Non è stato possibile recuperare le modifiche non salvate perché non è stato possibile aprire il file.","Go to JSON issue":"Vai al problema JSON","Format JSON":"Formatta JSON","Valid JSON":"JSON valido","Invalid JSON at line {line}, column {column}.":"JSON non valido alla riga {line}, colonna {column}.","Duplicate JSON key at line {line}, column {column}.":"Chiave JSON duplicata alla riga {line}, colonna {column}.","JSON block is too large to check.":"Il blocco JSON è troppo grande per la verifica.","JSON block is too large to format.":"Il blocco JSON è troppo grande per la formattazione.","Update text":"Aggiorna testo","Keep unchanged":"Lascia invariato","Previous section":"Sezione precedente","Next section":"Sezione successiva","{count} word":"Parola {count}","{count} words":"Parole {count}","Approximate word count: {count}":"Numero approssimativo di parole: {count}","Line {line}, column {column}":"Riga {line}, colonna {column}","Untitled.md":"Senza titolo.md","Double-click or press Alt+Enter to edit this item":"Fai doppio clic o premi Alt+Enter per modificare questa voce","Saving…":"Salvataggio in corso…","Unsaved":"Non salvato","Saved":"Salvato","Embedded content":"Contenuto incorporato","Edit table source":"Modifica origine tabella","Select a cell to edit it or change the table. Press Alt+Enter while typing.":"Seleziona una cella per modificarla o cambiare la tabella. Premi Alt+Enter durante la digitazione.","This block contains formatting that needs to be edited in Markdown.":"Questo blocco contiene la formattazione che deve essere modificata in Markdown.","Code contents":"Contenuto del codice","Type directly to edit this indented code block.":"Digita direttamente in questo blocco di codice rientrato per modificarlo.","Type directly in the code block to edit its contents. Use Markdown to edit the lines that mark where it starts and ends.":"Digita direttamente nel blocco di codice per modificarne il contenuto. Usa Markdown per modificare le righe che ne segnano l'inizio e la fine.","Use Edit item to change the text. To change the nesting, edit the list in Markdown.":"Usa «Modifica la voce di elenco» per cambiare il testo. Per cambiare il livello di annidamento, modifica l’elenco in Markdown.","Use Edit item or the checkboxes to change this list.":"Usa «Modifica la voce di elenco» o le caselle di spunta per cambiare l’elenco.","Edit list item text":"Modifica il testo della voce di elenco","Edit item text directly. Edit the list structure in Markdown.":"Modifica direttamente il testo della voce. Modifica la struttura dell'elenco in Markdown.","Task":"Compito","Edit item":"Modifica la voce di elenco","List options":"Opzioni dell’elenco","This table needs to be edited in Markdown.":"Questa tabella deve essere modificata in Markdown.","Add text to this empty cell":"Aggiungi testo a questa cella vuota","Edit this cell in Markdown":"Modifica questa cella in Markdown","Edit table cell":"Modifica la cella della tabella","Select a cell to edit it. You can edit the underlying table in Markdown.":"Seleziona una cella per modificarla. È possibile modificare la tabella sottostante in Markdown.","This cell contains HTML. Edit this cell in Markdown.":"Questa cella contiene HTML. Modifica questa cella in Markdown.","This cell uses Markdown references. Edit this cell in Markdown.":"Questa cella utilizza i riferimenti Markdown. Modifica questa cella in Markdown.","Type to edit this cell. Press Alt+Enter for table options.":"Digita per modificare questa cella. Premi Alt+Enter per visualizzare le opzioni della tabella.","Type directly in plain cells. Use table options or edit the Markdown for more complex content.":"Digita direttamente nelle celle che contengono solo testo semplice. Per contenuti più complessi, utilizza le opzioni della tabella o modifica Markdown.","Table options":"Opzioni della tabella","Edit note":"Modifica nota","Use Edit note to change supported footnote text.":"Usa «Modifica nota» per cambiare il testo modificabile della nota a piè di pagina.","This layout uses HTML. Edit it in Markdown.":"Questo layout utilizza HTML. Modificalo in Markdown.","Edit inline code":"Modifica il codice in linea","Edit list structure in Markdown":"Modifica la struttura dell'elenco in Markdown","Edit the plain list text directly. Edit the list structure in Markdown.":"Modifica direttamente il testo dell'elenco semplice. Modifica la struttura dell'elenco in Markdown.","Edit code in table cell":"Modifica il codice nella cella della tabella","Edit table cell text":"Modifica il testo della cella della tabella","Edit preformatted text":"Modifica testo preformattato","Edit disclosure title":"Modifica il titolo della sezione espandibile","Edit text":"Modifica testo","Type in the cell text. Press Alt+Enter for cell options.":"Digita il testo della cella. Premi Alt+Enter per le opzioni della cella.","Edit the text directly. Edit the surrounding structure in Markdown.":"Modifica direttamente il testo. Modifica la struttura circostante in Markdown.","Edit structure in Markdown":"Modifica la struttura in Markdown","Edit quoted text":"Modifica il testo citato","Edit the plain text directly. Edit the quote structure in Markdown.":"Modifica direttamente il testo semplice. Modifica la struttura della citazione a blocco in Markdown.","Edit heading text":"Modifica il testo dell'intestazione","Edit the heading text directly. Edit the heading style in Markdown.":"Modifica direttamente il testo dell'intestazione. Modifica lo stile dell'intestazione in Markdown.","Heading style":"Stile di intestazione","Edit this item in Markdown":"Modifica questa voce in Markdown","Markdown only":"Solo Markdown","Visual only":"Solo editor visuale","Action":"Azione","Apply":"Applica","The Markdown changed. Reopen this editor to try again.":"Il testo Markdown è cambiato. Riapri questo editor per riprovare.","Edit list item":"Modifica la voce di elenco","Item text (Markdown)":"Testo della voce (Markdown)","New item":"Nuova voce di elenco","Enter item text or choose Remove item.":"Inserisci il testo della voce o scegli “Rimuovi voce”.","Enter item text.":"Inserisci il testo della voce.","Add item below":"Aggiungi una voce sotto","Remove item":"Rimuovi voce","Remove image":"Rimuovi immagine","Indent under previous item":"Rientra sotto la voce precedente","Outdent item":"Riduci il rientro della voce","This item has no parent to outdent from.":"Questa voce non ha una voce superiore, quindi non è possibile ridurne il rientro.","Heading":"Intestazione","Edit footnote":"Modifica nota a piè di pagina","Note text":"Testo della nota a piè di pagina","Enter the note text on one line.":"Inserisci il testo della nota su una riga.","Cell text":"Testo della cella","Add row below":"Aggiungi la riga qui sotto","Add column after":"Aggiungi colonna dopo","New column":"Nuova colonna","Remove row":"Rimuovi riga","Remove column":"Rimuovi colonna","Align column left":"Allinea la colonna a sinistra","Center column":"Centra il contenuto della colonna","Align column right":"Allinea la colonna a destra","Cell text (Markdown)":"Testo cella (Markdown)","Close inline code before adding a line break.":"Chiudi il codice in linea prima di aggiungere un'interruzione di riga.","This cell text would change the table structure. Add a space before the separator in Markdown.":"Questo testo della cella cambierebbe la struttura della tabella. Aggiungi uno spazio prima del separatore in Markdown.","Alt text":"Testo alternativo","Link text (Markdown)":"Testo del collegamento (Markdown)","Image URL":"URL dell'immagine","Link URL":"URL di collegamento","URL":"URL","Edit linked image":"Modifica l'immagine collegata","Edit image":"Modifica immagine","Video URL":"URL del video","Invalid video URL.":"URL del video non valido.","Watch on YouTube":"Guarda su YouTube","Edit link":"Modifica collegamento","Enter text without a closing bracket.":"Inserisci il testo senza parentesi di chiusura.","Enter an HTTP or HTTPS URL without spaces or parentheses.":"Inserisci un URL HTTP o HTTPS senza spazi o parentesi.","Number of columns (2–8)":"Numero di colonne (2–8)","Header {number}":"Intestazione della colonna {number}","Cell":"Cella","Open…":"Apri…","New":"Nuovo","Print…":"Stampa…","Close":"Chiudi","File":"File","About Markdown Vision…":"Informazioni su Markdown Vision…","Quit Markdown Vision":"Esci da Markdown Vision","Quit":"Esci","Help":"Aiuto","Could not enumerate system fonts":"Impossibile elencare i font di sistema","No system fonts found":"Nessun font di sistema trovato","Could not open document":"Impossibile aprire il documento","The document could not be opened. Your current changes are still available. {message}":"Impossibile aprire il documento. Le modifiche attuali sono ancora disponibili. {message}","Discard your unsaved changes and close Markdown Vision?":"Eliminare le modifiche non salvate e chiudere Markdown Vision?","Discard your unsaved changes and quit Markdown Vision?":"Eliminare le modifiche non salvate ed uscire da Markdown Vision?","Unknown confirmation request":"Richiesta di conferma sconosciuta","Keep editing":"Continua a modificare","Discard":"Scarta","Unsaved changes":"Modifiche non salvate","The document is no longer open. Use Save As.":"Il documento non è più aperto. Utilizza «Salva con nome».","This file has mixed line endings or invalid UTF-8. Use Save As.":"Questo file contiene terminazioni di riga diverse o una codifica UTF-8 non valida. Utilizza «Salva con nome».","Saving through a symbolic link is not supported. Use Save As.":"Il salvataggio tramite un collegamento simbolico non è supportato. Utilizza «Salva con nome».","Invalid destination":"Destinazione non valida","The destination changed on disk. Use Save As to preserve your edits.":"Il file di destinazione è cambiato sul disco. Usa «Salva con nome» per conservare le modifiche.","The update process failed.":"Il processo di aggiornamento non è riuscito.","Could not restore the open document.":"Impossibile ripristinare il documento aperto.","Could not restart Markdown Vision.":"Impossibile riavviare Markdown Vision.","Restart is not available on this platform.":"Il riavvio non è disponibile su questa piattaforma.","The update information is invalid.":"Le informazioni sull'aggiornamento non sono valide.","Automatic updates require an installed DEB or RPM package.":"Gli aggiornamenti automatici richiedono un pacchetto DEB o RPM installato.","This architecture is not supported.":"Questa architettura non è supportata.","Could not identify the Linux distribution.":"Impossibile identificare la distribuzione Linux.","The RPM package manager is unavailable.":"Il gestore pacchetti RPM non è disponibile.","Markdown Vision is not installed as a compatible RPM package.":"Markdown Vision non è installato come pacchetto RPM compatibile.","This update is not newer than the installed package.":"Questo aggiornamento non è più recente del pacchetto installato.","The Debian package manager is unavailable.":"Il gestore pacchetti Debian non è disponibile.","Markdown Vision is not installed as a DEB package.":"Markdown Vision non è installato come pacchetto DEB.","Could not determine the installed version.":"Impossibile determinare la versione installata.","Could not compare package versions.":"Impossibile confrontare le versioni del pacchetto.","Could not create a temporary download folder.":"Impossibile creare una cartella di download temporanea.","Could not start the download.":"Impossibile avviare il download.","The update could not be downloaded.":"Impossibile scaricare l'aggiornamento.","Could not verify the update.":"Impossibile verificare l'aggiornamento.","The downloaded update failed verification.":"L'aggiornamento scaricato non ha superato la verifica.","Could not inspect the update package.":"Impossibile controllare il pacchetto di aggiornamento.","The downloaded package has unexpected metadata.":"Il pacchetto scaricato contiene metadati imprevisti.","Version":"Versione","Could not start the system installer.":"Impossibile avviare il programma di installazione del sistema.","Installation was cancelled or failed. Please try again.":"L'installazione è stata annullata o non è riuscita. Per favore riprova.","Could not verify the installed update.":"Impossibile verificare l'aggiornamento installato.","The installer did not update Markdown Vision to the expected version.":"Il programma di installazione non ha aggiornato Markdown Vision alla versione prevista.","Automatic DEB updates are only available on Linux.":"Gli aggiornamenti DEB automatici sono disponibili solo su Linux.","Markdown Vision Native":"Markdown Vision Native","Markdown Vision could not read this file.":"Markdown Vision non è riuscito a leggere questo file.","Markdown files":"File Markdown","Text files":"File di testo","All files":"Tutti i file","Save Markdown file":"Salva il file Markdown","This document is no longer open. Reopen the file or use Save As.":"Questo documento non è più aperto. Riapri il file o utilizza «Salva con nome».","Use Save As to create a UTF-8 copy of this file.":"Utilizza «Salva con nome» per creare una copia UTF-8 di questo file.","This file uses mixed line endings. Use Save As to create a copy with consistent line endings.":"Questo file utilizza terminazioni di riga miste. Utilizza «Salva con nome» per creare una copia con terminazioni di riga coerenti.","Windows could not open the Save As dialog.":"Windows non è riuscito ad aprire la finestra di dialogo «Salva con nome».","The draft could not be encoded as UTF-8.":"Non è stato possibile codificare la bozza come UTF-8.","Windows could not read the selected destination.":"Windows non è riuscito a leggere la destinazione selezionata.","The file changed on disk or is unavailable. Use Save As to keep your edits in a separate copy.":"Il file è stato modificato sul disco o non è disponibile. Utilizza «Salva con nome» per mantenere le modifiche in una copia separata.","Windows could not save the file. Check that the file is writable, or use Save As.":"Windows non è riuscito a salvare il file. Verifica che il file sia scrivibile o utilizza «Salva con nome».","Windows could not restore the original file during the save. The original is at {path}.":"Windows non è riuscito a ripristinare il file originale durante il salvataggio. L'originale è a {path}.","The save request could not be completed.":"Impossibile completare la richiesta di salvataggio.","Markdown Vision could not prepare its application files in your local app data folder.":"Markdown Vision non è riuscito a preparare i file dell'applicazione nella cartella locale dei dati dell'app.","Microsoft Edge WebView2 Runtime is required.":"È richiesto il runtime di Microsoft Edge WebView2.","Markdown Vision could not start. {error}":"Impossibile avviare Markdown Vision. {error}","Unknown native method: {method}":"Metodo nativo sconosciuto: {method}","Heading {level}":"Intestazione {level}","Remove link":"Rimuovi link","link text":"testo del link"}},
  "ja": {"searchText":"テキストを検索","searchPanel":"テキスト検索","words":"{count} 語","search":"{count}件の検索結果","sourceOnly":"Markdown のみ","visualOnly":"ビジュアルエディターのみ","previousMatch":"前の検索結果","nextMatch":"次の検索結果","closeSearch":"検索を閉じる","fixedFonts":"利用できる等幅フォント: {count}","proportionalFonts":"利用できるプロポーショナルフォント: {count}","fontMatches":"「{query}」の検索結果: {count}","noFixedFonts":"「{query}」に一致する等幅フォントはありません。","noProportionalFonts":"「{query}」に一致するプロポーショナルフォントはありません。","fontLoading":"インストールされているフォントを読み込んでいます…","fontName":"インストールされているフォントの名前を入力します。","position":"{total} 件中 {current} 件目","scopedPosition":"{total} 件中 {current} 件目 · {scope}","settings":"設定","closeSettings":"設定を閉じる","proportionalFont":"プロポーショナルフォント","fixedFont":"等幅フォント","proportionalHint":"フォント名を入力するか、インストールされているフォントを選択します。","fixedHint":"コードやその他の等幅テキストに使用されます。","textSize":"文字サイズ","automaticTextSize":"自動文字サイズ","automatic":"自動","lineSpacing":"行間","pageWidth":"ページ幅制限","automaticPageWidth":"自動ページ幅","cursor":"行 {line}、列 {column}","saving":"保存中…","unsaved":"未保存","saved":"保存されました","sizePx":"{size} ピクセル","ui":{"The isolated Print renderer stopped unexpectedly. Your document remains open.":"分離された印刷レンダラーが予期せず停止しました。ドキュメントは開いたままです。","Markdown formatting":"Markdownのフォーマット","Undo":"元に戻す","Redo":"やり直し","Bold (Ctrl+B)":"太字 (Ctrl+B)","Bold":"太字","Italic (Ctrl+I)":"斜体 (Ctrl+I)","Italic":"斜体","Strikethrough":"取り消し線","Cycle heading level (H1–H6, then normal text)":"見出しレベルを順に切り替え (H1–H6, その後は標準テキスト)","Cycle heading level":"見出しレベルを順に切り替え","Bulleted list":"箇条書きリスト","Task list":"タスクリスト","Numbered list":"番号付きリスト","Quote":"引用","Inline code":"インラインコード","Code block":"コードブロック","Link":"リンク","Insert table":"表を挿入","Insert picture":"画像を挿入","Superscript":"上付き文字","Subscript":"下付き文字","Underline":"下線","Spoiler":"隠しテキスト","Insert video":"動画を挿入","Highlight":"ハイライト","Horizontal rule":"水平線","Note":"注記","Tip":"ヒント","Important":"重要","Warning":"警告","Caution":"注意","Insert alert":"アラートを挿入","Edit Markdown":"Markdownを編集","Return to reader":"閲覧ビューに戻る","New Markdown file (Ctrl+N)":"新しい Markdown ファイル (Ctrl+N)","New Markdown file":"新しい Markdown ファイル","Open Markdown file":"Markdownファイルを開く","Print (Ctrl+P)":"印刷 (Ctrl+P)","Print document":"文書を印刷する","Switch to dark mode":"ダークモードに切り替える","Switch to light mode":"ライトモードに切り替え","About Markdown Vision":"Markdown Visionについて","Markdown editor":"Markdownエディター","Editor view":"編集ビュー","Markdown":"Markdown","Markdown left, Visual right":"左に Markdown、右にビジュアルエディター","Split ↔":"分割 ↔","Visual above Markdown":"上にビジュアルエディター、下に Markdown","Split ↕":"分割 ↕","Visual":"ビジュアル","Save (Ctrl+S)":"保存 (Ctrl+S)","Save":"保存","Save As (Ctrl+Shift+S)":"名前を付けて保存 (Ctrl+Shift+S)","Save As…":"名前を付けて保存…","Markdown source":"Markdownソース","Visual editor":"ビジュアルエディター","Visual editing restriction":"ビジュアル編集の制限","Edit in Markdown":"Markdownで編集","Dismiss":"通知を閉じる","Markdown pane width":"Markdown ペインの幅","Visual pane height":"ビジュアルペインの高さ","{percent}% Markdown":"{percent}% Markdown","{percent}% Visual":"{percent}% ビジュアル","Save your changes?":"変更を保存しますか?","Save your current document before creating a new file.":"新しいファイルを作成する前に、現在のドキュメントを保存してください。","Cancel":"キャンセル","Discard changes":"変更を破棄する","Could not save the draft. Your edits are still open.":"下書きを保存できませんでした。変更内容はエディターに残っています。","Copy code":"コードをコピーする","Code copied":"コードをコピーしました","Could not copy code":"コードをコピーできませんでした","Code language":"コードの言語","No language":"言語なし","Automatic":"自動","Could not open the print dialog.":"印刷ダイアログを開けませんでした。","{name} (part {part} of {count})":"{name}（パート {part}/{count}）","Whole document as a PDF file":"文書全体を PDF ファイルに","Save as PDF":"PDF として保存","Could not save the PDF file.":"PDF ファイルを保存できませんでした。","Longer than {count} pages. Choose a shorter part, or save the whole document as a PDF file.":"{count} ページを超えています。短い範囲を選ぶか、文書全体を PDF ファイルに保存してください。","Print":"印刷","What to print":"印刷する範囲","Whole document":"文書全体","Current section":"現在のセクション","From the current section through":"現在のセクションから選択した見出しまで","Estimated pages: {count}":"推定ページ数: {count}","Finding sections…":"セクションを検索しています…","Longer than {count} pages. Choose a shorter part.":"{count} ページを超えています。短い範囲を選んでください。","From the current position":"現在の位置から","As much as fits in {count} pages":"{count} ページに収まる分","Back to footnote reference":"脚注の参照元に戻る","Loading document…":"文書を読み込み中…","Formatting is disabled because Markdown structure is uncertain in this source range.":"このソース範囲の Markdown 構造が不確かなため、書式設定は無効です。","Loading stopped. This preview is incomplete.":"読み込みを停止しました。このプレビューは未完了です。","Search could not be completed.":"検索を完了できませんでした。","© 2026 Mark Lloyd":"© 2026 Mark Lloyd","GNU GPLv3 license":"GNU GPLv3ライセンス","Version {version}":"バージョン {version}","Latest version: checking…":"最新バージョン: チェック中…","Latest version: {version}":"最新バージョン: {version}","Latest compatible version: {version}":"最新の互換バージョン：{version}","Update":"更新","Check for updates":"アップデートをチェックする","Restart Markdown Vision":"Markdown Visionを再起動","Unsupported architecture":"サポートされていないアーキテクチャ","Unsupported platform":"サポートされていないプラットフォーム","Installer verification is unavailable":"インストーラの検証は利用できません","Upgrade Markdown Vision":"Markdown Visionをアップグレード","Download macOS update":"macOS アップデートをダウンロード","Download Linux update":"Linux アップデートをダウンロード","Release check failed":"バージョンの確認に失敗しました","Downloading and verifying the update. You may be asked to authenticate.":"アップデートをダウンロードして確認しています。認証を求められる場合があります。","Update installed. Restart to use the new version.":"アップデートがインストールされました。新しいバージョンを使用するには再起動してください。","Update failed: {error}":"アップデートに失敗しました: {error}","Would you like Markdown Vision to open Markdown files by default?":"Markdown ファイルを開くデフォルトのアプリとして Markdown Vision を設定しますか？","Could not set Markdown Vision as the default Markdown app.":"Markdown Vision を Markdown のデフォルトアプリとして設定できませんでした。","Download and run the Markdown Vision installer? Save any open documents first. Setup may ask to close Markdown Vision.":"Markdown Vision インストーラーをダウンロードして実行しますか？先に開いているドキュメントを保存してください。セットアップ中に Markdown Vision を閉じるよう求められる場合があります。","Downloading and verifying update…":"アップデートをダウンロードして確認しています…","Installer started.":"インストーラーが起動しました。","Could not download, verify, or start the installer. Please try again.":"インストーラーをダウンロード、検証、または起動できませんでした。もう一度試してください。","Text":"テキスト","Discard unsaved changes and restart?":"保存されていない変更を破棄して再起動しますか?","Could not restart: {error}":"再起動できませんでした: {error}","Discard your unsaved changes and open another document?":"未保存の変更を破棄して別のドキュメントを開きますか?","Recover unsaved changes?":"未保存の変更を復元しますか?","Markdown Vision closed before your changes to {name} were saved.":"{name} への変更が保存される前に Markdown Vision が終了しました。","Recover":"復元する","The unsaved changes could not be recovered.":"未保存の変更を復元できませんでした。","The unsaved changes could not be recovered because the file changed after they were made.":"変更後にファイルが更新されたため、未保存の変更を復元できませんでした。","The unsaved changes could not be recovered because the file could not be opened.":"ファイルを開けなかったため、未保存の変更を復元できませんでした。","Go to JSON issue":"JSON の問題箇所へ移動","Format JSON":"JSON を整形","Valid JSON":"有効な JSON","Invalid JSON at line {line}, column {column}.":"{line} 行 {column} 列の JSON が無効です。","Duplicate JSON key at line {line}, column {column}.":"{line} 行 {column} 列に重複した JSON キーがあります。","JSON block is too large to check.":"検証するには JSON ブロックが大きすぎます。","JSON block is too large to format.":"整形するには JSON ブロックが大きすぎます。","Update text":"テキストを更新","Keep unchanged":"変更しない","Previous section":"前のセクション","Next section":"次のセクション","{count} word":"{count}語","{count} words":"{count}語","Approximate word count: {count}":"単語数 (概算): {count}","Line {line}, column {column}":"行 {line}、列 {column}","Untitled.md":"無題.md","Double-click or press Alt+Enter to edit this item":"この項目を編集するには、ダブルクリックするか、Alt+Enter を押してください。","Saving…":"保存中…","Unsaved":"未保存","Saved":"保存されました","Embedded content":"埋め込みコンテンツ","Edit table source":"表のソースを編集","Select a cell to edit it or change the table. Press Alt+Enter while typing.":"セルを選択して編集するか、テーブルを変更します。入力中に Alt+Enter を押します。","This block contains formatting that needs to be edited in Markdown.":"このブロックには、Markdown で編集する必要がある書式設定が含まれています。","Code contents":"コードの内容","Type directly to edit this indented code block.":"このインデントされたコードブロック内に直接入力して編集します。","Type directly in the code block to edit its contents. Use Markdown to edit the lines that mark where it starts and ends.":"コードブロック内に直接入力して内容を編集できます。開始と終了を示す行は Markdown で編集してください。","Use Edit item to change the text. To change the nesting, edit the list in Markdown.":"テキストを変更するには「リスト項目を編集」を使います。階層を変更するにはリストを Markdown で編集してください。","Use Edit item or the checkboxes to change this list.":"リストを変更するには「リスト項目を編集」またはチェックボックスを使います。","Edit list item text":"リスト項目のテキストを編集する","Edit item text directly. Edit the list structure in Markdown.":"リスト項目のテキストは直接編集できます。リストの構造は Markdown で編集してください。","Task":"タスク","Edit item":"リスト項目を編集","List options":"リストのオプション","This table needs to be edited in Markdown.":"このテーブルは Markdown で編集する必要があります。","Add text to this empty cell":"この空のセルにテキストを追加します","Edit this cell in Markdown":"このセルを Markdown で編集","Edit table cell":"表のセルを編集する","Select a cell to edit it. You can edit the underlying table in Markdown.":"セルを選択して編集します。元の表は Markdown で編集できます。","This cell contains HTML. Edit this cell in Markdown.":"このセルには HTML が含まれています。このセルは Markdown で編集してください。","This cell uses Markdown references. Edit this cell in Markdown.":"このセルは Markdown 参照を使用しています。このセルは Markdown で編集してください。","Type to edit this cell. Press Alt+Enter for table options.":"セルに入力して編集します。表のオプションを開くには Alt+Enter を押してください。","Type directly in plain cells. Use table options or edit the Markdown for more complex content.":"テキストだけのセルなら直接入力できます。複雑な内容は、表のオプションを使うか Markdown を編集してください。","Table options":"表のオプション","Edit note":"脚注を編集","Use Edit note to change supported footnote text.":"対応している脚注のテキストは「脚注を編集」で変更できます。","This layout uses HTML. Edit it in Markdown.":"このレイアウトには HTML が使われています。Markdown で編集してください。","Edit inline code":"インラインコードを編集する","Edit list structure in Markdown":"Markdown のリスト構造を編集する","Edit the plain list text directly. Edit the list structure in Markdown.":"リストの通常のテキストは直接編集できます。リストの構造は Markdown で編集してください。","Edit code in table cell":"表のセル内のコードを編集する","Edit table cell text":"表のセルのテキストを編集する","Edit preformatted text":"書式設定済みのテキストを編集する","Edit disclosure title":"展開可能なセクションのタイトルを編集","Edit text":"テキストを編集する","Type in the cell text. Press Alt+Enter for cell options.":"セルのテキストを入力します。セルのオプションについては、Alt+Enter を押してください。","Edit the text directly. Edit the surrounding structure in Markdown.":"テキストを直接編集します。 Markdownで周囲の構造を編集します。","Edit structure in Markdown":"Markdown で構造を編集する","Edit quoted text":"引用されたテキストを編集する","Edit the plain text directly. Edit the quote structure in Markdown.":"プレーンテキストは直接編集できます。ブロック引用の構造は Markdown で編集してください。","Edit heading text":"見出しテキストを編集する","Edit the heading text directly. Edit the heading style in Markdown.":"見出しテキストを直接編集します。 Markdown で見出しスタイルを編集します。","Heading style":"見出しスタイル","Edit this item in Markdown":"この項目を Markdown で編集します","Markdown only":"Markdown のみ","Visual only":"ビジュアルエディターのみ","Action":"アクション","Apply":"適用","The Markdown changed. Reopen this editor to try again.":"Markdownが変わりました。このエディタを再度開いて、もう一度試してください。","Edit list item":"リスト項目を編集","Item text (Markdown)":"リスト項目のテキスト (Markdown)","New item":"新しいリスト項目","Enter item text or choose Remove item.":"項目のテキストを入力するか、「リスト項目を削除」を選びます。","Enter item text.":"リスト項目のテキストを入力してください。","Add item below":"以下に項目を追加","Remove item":"リスト項目を削除","Remove image":"画像を削除","Indent under previous item":"前の項目の下にインデントします","Outdent item":"リスト項目のインデントを減らす","This item has no parent to outdent from.":"この項目にはインデントを解除する親がありません。","Heading":"見出し","Edit footnote":"脚注を編集する","Note text":"脚注のテキスト","Enter the note text on one line.":"注記のテキストを 1 行に入力します。","Cell text":"セルのテキスト","Add row below":"下に行を追加","Add column after":"後に列を追加","New column":"新しい列","Remove row":"行を削除","Remove column":"列を削除","Align column left":"列を左揃えにする","Center column":"列の内容を中央揃え","Align column right":"列を右揃えにする","Cell text (Markdown)":"セルのテキスト (Markdown)","Close inline code before adding a line break.":"改行を追加する前にインライン コードを閉じてください。","This cell text would change the table structure. Add a space before the separator in Markdown.":"このセルのテキストにより、テーブルの構造が変更されます。 Markdown の区切り文字の前にスペースを追加します。","Alt text":"代替テキスト","Link text (Markdown)":"リンクテキスト (Markdown)","Image URL":"画像URL","Link URL":"リンクURL","URL":"URL","Edit linked image":"リンクされた画像を編集する","Edit image":"画像の編集","Video URL":"動画の URL","Invalid video URL.":"動画の URL が無効です。","Watch on YouTube":"YouTube で見る","Edit link":"リンクを編集","Enter text without a closing bracket.":"右括弧を付けずにテキストを入力します。","Enter an HTTP or HTTPS URL without spaces or parentheses.":"HTTP または HTTPS URL をスペースや括弧なしで入力します。","Number of columns (2–8)":"列数 (2 ～ 8)","Header {number}":"列見出し {number}","Cell":"セル","Open…":"開く…","New":"新しい","Print…":"印刷…","Close":"閉じる","File":"ファイル","About Markdown Vision…":"Markdown Visionについて…","Quit Markdown Vision":"Markdown Visionを終了する","Quit":"終了","Help":"ヘルプ","Could not enumerate system fonts":"システムフォントを列挙できませんでした","No system fonts found":"システムフォントが見つかりません","Could not open document":"ドキュメントを開けませんでした","The document could not be opened. Your current changes are still available. {message}":"ドキュメントを開けませんでした。現在の変更は引き続き利用できます。 {message}","Discard your unsaved changes and close Markdown Vision?":"未保存の変更を破棄して、Markdown Vision を閉じますか?","Discard your unsaved changes and quit Markdown Vision?":"未保存の変更を破棄して、Markdown Vision を終了しますか?","Unknown confirmation request":"不明な確認リクエスト","Keep editing":"編集を続ける","Discard":"破棄する","Unsaved changes":"未保存の変更","The document is no longer open. Use Save As.":"ドキュメントはすでに閉じられています。「名前を付けて保存」を使用してください。","This file has mixed line endings or invalid UTF-8. Use Save As.":"このファイルには複数の改行コードが混在しているか、無効な UTF-8 が含まれています。「名前を付けて保存」を使用してください。","Saving through a symbolic link is not supported. Use Save As.":"シンボリックリンクを介した保存には対応していません。「名前を付けて保存」を使用してください。","Invalid destination":"無効な宛先です","The destination changed on disk. Use Save As to preserve your edits.":"ディスク上の保存先ファイルが変更されました。編集内容を保持するには、「名前を付けて保存」を使用してください。","The update process failed.":"更新処理に失敗しました。","Could not restore the open document.":"開いているドキュメントを復元できませんでした。","Could not restart Markdown Vision.":"Markdown Visionを再起動できませんでした。","Restart is not available on this platform.":"このプラットフォームでは再起動は利用できません。","The update information is invalid.":"更新情報が不正です。","Automatic updates require an installed DEB or RPM package.":"自動更新には、DEB または RPM パッケージがインストールされている必要があります。","This architecture is not supported.":"このアーキテクチャはサポートされていません。","Could not identify the Linux distribution.":"Linux ディストリビューションを識別できませんでした。","The RPM package manager is unavailable.":"RPM パッケージ マネージャーは使用できません。","Markdown Vision is not installed as a compatible RPM package.":"Markdown Vision は互換性のある RPM パッケージとしてインストールされていません。","This update is not newer than the installed package.":"このアップデートは、インストールされているパッケージよりも新しいものではありません。","The Debian package manager is unavailable.":"Debian パッケージ マネージャーは使用できません。","Markdown Vision is not installed as a DEB package.":"Markdown Vision は DEB パッケージとしてインストールされていません。","Could not determine the installed version.":"インストールされているバージョンを特定できませんでした。","Could not compare package versions.":"パッケージのバージョンを比較できませんでした。","Could not create a temporary download folder.":"一時ダウンロードフォルダーを作成できませんでした。","Could not start the download.":"ダウンロードを開始できませんでした。","The update could not be downloaded.":"アップデートをダウンロードできませんでした。","Could not verify the update.":"アップデートを確認できませんでした。","The downloaded update failed verification.":"ダウンロードしたアップデートの検証に失敗しました。","Could not inspect the update package.":"更新パッケージを検査できませんでした。","The downloaded package has unexpected metadata.":"ダウンロードしたパッケージには予期しないメタデータが含まれています。","Version":"バージョン","Could not start the system installer.":"システムインストーラーを起動できませんでした。","Installation was cancelled or failed. Please try again.":"インストールがキャンセルされたか、失敗しました。もう一度試してください。","Could not verify the installed update.":"インストールされたアップデートを確認できませんでした。","The installer did not update Markdown Vision to the expected version.":"インストーラーは Markdown Vision を予定されたバージョンに更新できませんでした。","Automatic DEB updates are only available on Linux.":"自動 DEB アップデートは、Linux でのみ利用可能です。","Markdown Vision Native":"Markdown Vision Native","Markdown Vision could not read this file.":"Markdown Vision はこのファイルを読み取れませんでした。","Markdown files":"Markdown ファイル","Text files":"テキストファイル","All files":"すべてのファイル","Save Markdown file":"Markdown ファイルを保存","This document is no longer open. Reopen the file or use Save As.":"この文書はすでに閉じられています。ファイルを開き直すか、「名前を付けて保存」を使用してください。","Use Save As to create a UTF-8 copy of this file.":"「名前を付けて保存」を使用して、このファイルの UTF-8 形式のコピーを作成してください。","This file uses mixed line endings. Use Save As to create a copy with consistent line endings.":"このファイルには複数の改行コードが混在しています。「名前を付けて保存」を使用して、改行コードを統一したコピーを作成してください。","Windows could not open the Save As dialog.":"Windows は [名前を付けて保存] ダイアログを開けませんでした。","The draft could not be encoded as UTF-8.":"ドラフトを UTF-8 としてエンコードできませんでした。","Windows could not read the selected destination.":"Windows は選択された宛先を読み取ることができませんでした。","The file changed on disk or is unavailable. Use Save As to keep your edits in a separate copy.":"ファイルがディスク上で変更されたか、使用できません。編集内容を別のファイルに保存するには、「名前を付けて保存」を使用してください。","Windows could not save the file. Check that the file is writable, or use Save As.":"Windows はファイルを保存できませんでした。ファイルに書き込めることを確認するか、「名前を付けて保存」を使用してください。","Windows could not restore the original file during the save. The original is at {path}.":"Windows は保存中に元のファイルを復元できませんでした。オリジナルは{path}にあります。","The save request could not be completed.":"保存リクエストを完了できませんでした。","Markdown Vision could not prepare its application files in your local app data folder.":"Markdown Vision は、ローカル アプリ データ フォルダーにアプリケーション ファイルを準備できませんでした。","Microsoft Edge WebView2 Runtime is required.":"Microsoft Edge WebView2 ランタイムが必要です。","Markdown Vision could not start. {error}":"Markdown Vision を起動できませんでした。 {error}","Unknown native method: {method}":"不明なネイティブ メソッド: {method}","Heading {level}":"見出し {level}","Remove link":"リンクを削除","link text":"リンクテキスト"}},
  "ko": {"searchText":"텍스트 검색","searchPanel":"텍스트 검색","words":"단어 {count}개","search":"{count}개의 검색 결과","sourceOnly":"Markdown에서만","visualOnly":"시각 편집기에서만","previousMatch":"이전 검색 결과","nextMatch":"다음 검색 결과","closeSearch":"검색 닫기","fixedFonts":"사용 가능한 고정 너비 글꼴: {count}","proportionalFonts":"사용 가능한 가변 너비 글꼴: {count}","fontMatches":"‘{query}’ 검색 결과: {count}","noFixedFonts":"‘{query}’와 일치하는 고정 너비 글꼴이 없습니다.","noProportionalFonts":"‘{query}’와 일치하는 가변 너비 글꼴이 없습니다.","fontLoading":"설치된 글꼴 로드 중…","fontName":"설치된 글꼴의 이름을 입력합니다.","position":"{total}개 중 {current}번째","scopedPosition":"{total}개 중 {current}번째 · {scope}","settings":"설정","closeSettings":"설정 닫기","proportionalFont":"가변 너비 글꼴","fixedFont":"고정 너비 글꼴","proportionalHint":"글꼴 이름을 입력하거나 설치된 글꼴을 선택합니다.","fixedHint":"코드 및 기타 고정 폭 텍스트에 사용됩니다.","textSize":"텍스트 크기","automaticTextSize":"자동 텍스트 크기","automatic":"자동","lineSpacing":"줄 간격","pageWidth":"페이지 너비 제한","automaticPageWidth":"자동 페이지 너비","cursor":"라인 {line}, 열 {column}","saving":"저장 중…","unsaved":"저장되지 않음","saved":"저장됨","sizePx":"{size} px","ui":{"The isolated Print renderer stopped unexpectedly. Your document remains open.":"격리된 인쇄 렌더러가 예기치 않게 중지되었습니다. 문서는 계속 열려 있습니다.","Markdown formatting":"Markdown 형식","Undo":"실행 취소","Redo":"다시 실행","Bold (Ctrl+B)":"굵게 (Ctrl+B)","Bold":"굵게","Italic (Ctrl+I)":"기울임꼴 (Ctrl+I)","Italic":"기울임꼴","Strikethrough":"취소선","Cycle heading level (H1–H6, then normal text)":"제목 수준을 순서대로 전환 (H1–H6, 그다음 일반 텍스트)","Cycle heading level":"제목 수준을 순서대로 전환","Bulleted list":"글머리 기호 목록","Task list":"작업 목록","Numbered list":"번호가 매겨진 목록","Quote":"인용","Inline code":"인라인 코드","Code block":"코드 블록","Link":"링크","Insert table":"표 삽입","Insert picture":"그림 삽입","Superscript":"위 첨자","Subscript":"아래 첨자","Underline":"밑줄","Spoiler":"숨긴 텍스트","Insert video":"동영상 삽입","Highlight":"강조 표시","Horizontal rule":"가로선","Note":"참고","Tip":"도움말","Important":"중요","Warning":"경고","Caution":"주의","Insert alert":"알림 삽입","Edit Markdown":"Markdown 편집","Return to reader":"읽기 보기로 돌아가기","New Markdown file (Ctrl+N)":"새 Markdown 파일(Ctrl+N)","New Markdown file":"새 Markdown 파일","Open Markdown file":"Markdown 파일 열기","Print (Ctrl+P)":"인쇄(Ctrl+P)","Print document":"문서 인쇄","Switch to dark mode":"어두운 모드로 전환","Switch to light mode":"라이트 모드로 전환","About Markdown Vision":"Markdown Vision 소개","Markdown editor":"Markdown 편집기","Editor view":"편집기 보기","Markdown":"Markdown","Markdown left, Visual right":"왼쪽에 Markdown, 오른쪽에 시각 편집기","Split ↔":"분할 ↔","Visual above Markdown":"위에 시각 편집기, 아래에 Markdown","Split ↕":"분할 ↕","Visual":"시각 편집","Save (Ctrl+S)":"저장(Ctrl+S)","Save":"저장","Save As (Ctrl+Shift+S)":"다른 이름으로 저장 (Ctrl+Shift+S)","Save As…":"다른 이름으로 저장…","Markdown source":"Markdown 소스","Visual editor":"시각 편집기","Visual editing restriction":"시각적 편집 제한","Edit in Markdown":"Markdown에서 편집","Dismiss":"알림 닫기","Markdown pane width":"Markdown 창 너비","Visual pane height":"시각 편집 창 높이","{percent}% Markdown":"{percent}% Markdown","{percent}% Visual":"{percent}% 시각 편집","Save your changes?":"변경 사항을 저장하시겠습니까?","Save your current document before creating a new file.":"새 파일을 만들기 전에 현재 문서를 저장하세요.","Cancel":"취소","Discard changes":"변경 사항 버리기","Could not save the draft. Your edits are still open.":"초안을 저장하지 못했습니다. 변경 내용은 편집기에 남아 있습니다.","Copy code":"코드 복사","Code copied":"코드가 복사되었습니다","Could not copy code":"코드를 복사할 수 없습니다","Code language":"코드 언어","No language":"언어 없음","Automatic":"자동","Could not open the print dialog.":"인쇄 대화 상자를 열 수 없습니다.","{name} (part {part} of {count})":"{name} (파트 {part}/{count})","Whole document as a PDF file":"문서 전체를 PDF 파일로","Save as PDF":"PDF로 저장","Could not save the PDF file.":"PDF 파일을 저장할 수 없습니다.","Longer than {count} pages. Choose a shorter part, or save the whole document as a PDF file.":"{count}페이지를 넘습니다. 더 짧은 부분을 선택하거나 문서 전체를 PDF 파일로 저장하세요.","Print":"인쇄","What to print":"인쇄할 범위","Whole document":"문서 전체","Current section":"현재 섹션","From the current section through":"현재 섹션부터 다음까지","Estimated pages: {count}":"예상 페이지 수: {count}","Finding sections…":"섹션을 찾는 중…","Longer than {count} pages. Choose a shorter part.":"{count}페이지를 넘습니다. 더 짧은 부분을 선택하세요.","From the current position":"현재 위치부터","As much as fits in {count} pages":"{count}페이지에 들어가는 만큼","Back to footnote reference":"각주 참조로 돌아가기","Loading document…":"문서를 불러오는 중…","Formatting is disabled because Markdown structure is uncertain in this source range.":"이 소스 범위의 Markdown 구조가 불확실하여 서식이 비활성화되었습니다.","Loading stopped. This preview is incomplete.":"로드를 중지했습니다. 이 미리보기는 불완전합니다.","Search could not be completed.":"검색을 완료하지 못했습니다.","© 2026 Mark Lloyd":"© 2026 Mark Lloyd","GNU GPLv3 license":"GNU GPLv3 라이선스","Version {version}":"버전 {version}","Latest version: checking…":"최신 버전: 확인 중…","Latest version: {version}":"최신 버전: {version}","Latest compatible version: {version}":"최신 호환 버전: {version}","Update":"업데이트","Check for updates":"업데이트 확인","Restart Markdown Vision":"Markdown Vision 다시 시작","Unsupported architecture":"지원되지 않는 아키텍처","Unsupported platform":"지원되지 않는 플랫폼","Installer verification is unavailable":"설치 프로그램 확인을 사용할 수 없습니다","Upgrade Markdown Vision":"Markdown Vision 업그레이드","Download macOS update":"macOS 업데이트 다운로드","Download Linux update":"Linux 업데이트 다운로드","Release check failed":"버전 확인 실패","Downloading and verifying the update. You may be asked to authenticate.":"업데이트를 다운로드하고 확인하는 중입니다. 인증하라는 메시지가 표시될 수 있습니다.","Update installed. Restart to use the new version.":"업데이트가 설치되었습니다. 새 버전을 사용하려면 다시 시작하세요.","Update failed: {error}":"업데이트 실패: {error}","Would you like Markdown Vision to open Markdown files by default?":"Markdown 파일을 여는 기본 앱으로 Markdown Vision을 설정할까요?","Could not set Markdown Vision as the default Markdown app.":"Markdown Vision을 Markdown 기본 앱으로 설정하지 못했습니다.","Download and run the Markdown Vision installer? Save any open documents first. Setup may ask to close Markdown Vision.":"Markdown Vision 설치 프로그램을 다운로드하고 실행하시겠습니까? 열려 있는 문서를 먼저 저장하세요. 설치 프로그램에서 Markdown Vision을 닫도록 요청할 수 있습니다.","Downloading and verifying update…":"업데이트 다운로드 및 확인 중…","Installer started.":"설치 프로그램이 시작되었습니다.","Could not download, verify, or start the installer. Please try again.":"설치 프로그램을 다운로드, 확인 또는 시작할 수 없습니다. 다시 시도해 주세요.","Text":"텍스트","Discard unsaved changes and restart?":"저장되지 않은 변경 사항을 버리고 다시 시작하시겠습니까?","Could not restart: {error}":"다시 시작할 수 없습니다: {error}","Discard your unsaved changes and open another document?":"저장되지 않은 변경 사항을 버리고 다른 문서를 여시겠습니까?","Recover unsaved changes?":"저장하지 않은 변경 사항을 복구하시겠습니까?","Markdown Vision closed before your changes to {name} were saved.":"{name}의 변경 사항이 저장되기 전에 Markdown Vision이 종료되었습니다.","Recover":"복구","The unsaved changes could not be recovered.":"저장하지 않은 변경 사항을 복구할 수 없습니다.","The unsaved changes could not be recovered because the file changed after they were made.":"변경 후 파일이 바뀌어 저장하지 않은 변경 사항을 복구할 수 없습니다.","The unsaved changes could not be recovered because the file could not be opened.":"파일을 열 수 없어 저장하지 않은 변경 사항을 복구할 수 없습니다.","Go to JSON issue":"JSON 문제 위치로 이동","Format JSON":"JSON 서식 지정","Valid JSON":"유효한 JSON","Invalid JSON at line {line}, column {column}.":"{line}행 {column}열의 JSON이 유효하지 않습니다.","Duplicate JSON key at line {line}, column {column}.":"{line}행 {column}열에 중복 JSON 키가 있습니다.","JSON block is too large to check.":"JSON 블록이 너무 커서 검사할 수 없습니다.","JSON block is too large to format.":"JSON 블록이 너무 커서 서식을 지정할 수 없습니다.","Update text":"텍스트 업데이트","Keep unchanged":"변경하지 않음","Previous section":"이전 섹션","Next section":"다음 섹션","{count} word":"{count} 워드","{count} words":"{count} 단어","Approximate word count: {count}":"대략적인 단어 수: {count}","Line {line}, column {column}":"라인 {line}, 열 {column}","Untitled.md":"제목 없음.md","Double-click or press Alt+Enter to edit this item":"이 항목을 편집하려면 두 번 클릭하거나 Alt+Enter를 누르세요","Saving…":"저장 중…","Unsaved":"저장되지 않음","Saved":"저장됨","Embedded content":"삽입된 콘텐츠","Edit table source":"표 원본 편집","Select a cell to edit it or change the table. Press Alt+Enter while typing.":"셀을 편집하거나 표를 변경하려면 셀을 선택하세요. 입력하는 동안 Alt+Enter를 누르세요.","This block contains formatting that needs to be edited in Markdown.":"이 블록에는 Markdown에서 편집해야 하는 형식이 포함되어 있습니다.","Code contents":"코드 내용","Type directly to edit this indented code block.":"이 들여쓰기된 코드 블록에 직접 입력하여 편집하세요.","Type directly in the code block to edit its contents. Use Markdown to edit the lines that mark where it starts and ends.":"내용을 편집하려면 코드 블록에 직접 입력하세요. Markdown을 사용하여 시작과 끝을 표시하는 줄을 편집합니다.","Use Edit item to change the text. To change the nesting, edit the list in Markdown.":"텍스트를 바꾸려면 ‘목록 항목 편집’을 선택하세요. 중첩 단계를 바꾸려면 Markdown에서 목록을 편집하세요.","Use Edit item or the checkboxes to change this list.":"이 목록을 바꾸려면 ‘목록 항목 편집’ 또는 확인란을 사용하세요.","Edit list item text":"목록 항목 텍스트 편집","Edit item text directly. Edit the list structure in Markdown.":"항목 텍스트를 직접 편집합니다. Markdown에서 목록 구조를 편집합니다.","Task":"작업","Edit item":"목록 항목 편집","List options":"목록 옵션","This table needs to be edited in Markdown.":"이 표는 Markdown에서 편집해야 합니다.","Add text to this empty cell":"이 빈 셀에 텍스트를 추가하세요","Edit this cell in Markdown":"Markdown에서 이 셀을 편집하세요","Edit table cell":"표 셀 편집","Select a cell to edit it. You can edit the underlying table in Markdown.":"편집할 셀을 선택하세요. 원본 표는 Markdown에서 편집할 수 있습니다.","This cell contains HTML. Edit this cell in Markdown.":"이 셀에는 HTML이 포함되어 있습니다. Markdown에서 이 셀을 편집합니다.","This cell uses Markdown references. Edit this cell in Markdown.":"이 셀은 Markdown 참조를 사용합니다. Markdown에서 이 셀을 편집합니다.","Type to edit this cell. Press Alt+Enter for table options.":"이 셀을 편집하려면 입력하세요. 표 옵션을 보려면 Alt+Enter를 누르세요.","Type directly in plain cells. Use table options or edit the Markdown for more complex content.":"텍스트만 있는 셀에 직접 입력하세요. 더 복잡한 내용은 표 옵션을 사용하거나 Markdown을 편집하세요.","Table options":"표 옵션","Edit note":"각주 편집","Use Edit note to change supported footnote text.":"편집할 수 있는 각주 텍스트를 변경하려면 “각주 편집”을 사용하세요.","This layout uses HTML. Edit it in Markdown.":"이 레이아웃은 HTML을 사용합니다. Markdown에서 편집하세요.","Edit inline code":"인라인 코드 편집","Edit list structure in Markdown":"Markdown의 목록 구조 편집","Edit the plain list text directly. Edit the list structure in Markdown.":"일반 목록 텍스트를 직접 편집합니다. Markdown에서 목록 구조를 편집합니다.","Edit code in table cell":"표 셀의 코드 편집","Edit table cell text":"표 셀 텍스트 편집","Edit preformatted text":"미리 서식이 지정된 텍스트 편집","Edit disclosure title":"펼칠 수 있는 섹션의 제목 편집","Edit text":"텍스트 편집","Type in the cell text. Press Alt+Enter for cell options.":"셀 텍스트를 입력합니다. 셀 옵션을 보려면 Alt+Enter를 누르세요.","Edit the text directly. Edit the surrounding structure in Markdown.":"텍스트를 직접 편집하세요. Markdown에서 주변 구조를 편집합니다.","Edit structure in Markdown":"Markdown의 구조 편집","Edit quoted text":"인용된 텍스트 편집","Edit the plain text directly. Edit the quote structure in Markdown.":"일반 텍스트를 직접 편집하세요. 인용 블록의 구조는 Markdown에서 편집하세요.","Edit heading text":"제목 텍스트 수정","Edit the heading text directly. Edit the heading style in Markdown.":"제목 텍스트를 직접 편집하세요. Markdown에서 제목 스타일을 편집합니다.","Heading style":"제목 스타일","Edit this item in Markdown":"Markdown에서 이 항목을 편집하세요","Markdown only":"Markdown에서만","Visual only":"시각 편집기에서만","Action":"액션","Apply":"적용","The Markdown changed. Reopen this editor to try again.":"Markdown이 변경되었습니다. 다시 시도하려면 이 편집기를 다시 여세요.","Edit list item":"목록 항목 편집","Item text (Markdown)":"아이템 텍스트(Markdown)","New item":"새 목록 항목","Enter item text or choose Remove item.":"목록 항목의 텍스트를 입력하거나 “목록 항목 제거”를 선택하세요.","Enter item text.":"항목 텍스트를 입력하세요.","Add item below":"아래 항목 추가","Remove item":"목록 항목 제거","Remove image":"이미지 제거","Indent under previous item":"이전 항목 아래에 들여쓰기","Outdent item":"목록 항목 내어쓰기","This item has no parent to outdent from.":"이 항목에는 내어쓰기할 상위 항목이 없습니다.","Heading":"제목","Edit footnote":"각주 편집","Note text":"각주 텍스트","Enter the note text on one line.":"한 줄에 메모 텍스트를 입력합니다.","Cell text":"셀 텍스트","Add row below":"아래에 행 추가","Add column after":"현재 열 뒤에 열 추가","New column":"새 열","Remove row":"행 제거","Remove column":"열 제거","Align column left":"열을 왼쪽으로 정렬","Center column":"열 내용 가운데 정렬","Align column right":"열을 오른쪽으로 정렬","Cell text (Markdown)":"셀 텍스트(Markdown)","Close inline code before adding a line break.":"줄바꿈을 추가하기 전에 인라인 코드를 닫으세요.","This cell text would change the table structure. Add a space before the separator in Markdown.":"이 셀 텍스트는 표 구조를 변경합니다. Markdown에서 구분 기호 앞에 공백을 추가합니다.","Alt text":"대체 텍스트","Link text (Markdown)":"링크 텍스트(Markdown)","Image URL":"이미지 URL","Link URL":"링크 URL","URL":"URL","Edit linked image":"연결된 이미지 편집","Edit image":"이미지 편집","Video URL":"동영상 URL","Invalid video URL.":"잘못된 동영상 URL입니다.","Watch on YouTube":"YouTube에서 보기","Edit link":"링크 수정","Enter text without a closing bracket.":"닫는 괄호 없이 텍스트를 입력하세요.","Enter an HTTP or HTTPS URL without spaces or parentheses.":"공백이나 괄호 없이 HTTP 또는 HTTPS URL을 입력하세요.","Number of columns (2–8)":"열 수(2~8)","Header {number}":"열 머리글 {number}","Cell":"셀","Open…":"열기…","New":"새로운","Print…":"인쇄…","Close":"닫기","File":"파일","About Markdown Vision…":"Markdown Vision 소개…","Quit Markdown Vision":"Markdown Vision 종료","Quit":"종료","Help":"도움말","Could not enumerate system fonts":"시스템 글꼴을 열거할 수 없습니다","No system fonts found":"시스템 글꼴을 찾을 수 없습니다","Could not open document":"문서를 열 수 없습니다","The document could not be opened. Your current changes are still available. {message}":"문서를 열 수 없습니다. 현재 변경 사항을 계속 사용할 수 있습니다. {message}","Discard your unsaved changes and close Markdown Vision?":"저장되지 않은 변경 사항을 버리고 Markdown Vision을 닫으시겠습니까?","Discard your unsaved changes and quit Markdown Vision?":"저장되지 않은 변경 사항을 버리고 Markdown Vision을 종료하시겠습니까?","Unknown confirmation request":"알 수 없는 확인 요청","Keep editing":"계속 편집","Discard":"변경 사항 버리기","Unsaved changes":"저장되지 않은 변경 사항","The document is no longer open. Use Save As.":"문서가 더 이상 열려 있지 않습니다. ‘다른 이름으로 저장’을 사용하세요.","This file has mixed line endings or invalid UTF-8. Use Save As.":"이 파일에는 서로 다른 줄바꿈 형식이 섞여 있거나 잘못된 UTF-8 인코딩이 포함되어 있습니다. ‘다른 이름으로 저장’을 사용하세요.","Saving through a symbolic link is not supported. Use Save As.":"심볼릭 링크를 통한 저장은 지원되지 않습니다. ‘다른 이름으로 저장’을 사용하세요.","Invalid destination":"잘못된 목적지","The destination changed on disk. Use Save As to preserve your edits.":"디스크의 대상 파일이 변경되었습니다. 편집 내용을 보존하려면 ‘다른 이름으로 저장’을 사용하세요.","The update process failed.":"업데이트 프로세스가 실패했습니다.","Could not restore the open document.":"열려 있는 문서를 복원할 수 없습니다.","Could not restart Markdown Vision.":"Markdown Vision을 다시 시작할 수 없습니다.","Restart is not available on this platform.":"이 플랫폼에서는 다시 시작할 수 없습니다.","The update information is invalid.":"업데이트 정보가 올바르지 않습니다.","Automatic updates require an installed DEB or RPM package.":"자동 업데이트를 위해서는 DEB 또는 RPM 패키지가 설치되어 있어야 합니다.","This architecture is not supported.":"이 아키텍처는 지원되지 않습니다.","Could not identify the Linux distribution.":"Linux 배포판을 식별할 수 없습니다.","The RPM package manager is unavailable.":"RPM 패키지 관리자를 사용할 수 없습니다.","Markdown Vision is not installed as a compatible RPM package.":"Markdown Vision은 호환되는 RPM 패키지로 설치되어 있지 않습니다.","This update is not newer than the installed package.":"이 업데이트는 설치된 패키지보다 최신이 아닙니다.","The Debian package manager is unavailable.":"데비안 패키지 관리자를 사용할 수 없습니다.","Markdown Vision is not installed as a DEB package.":"Markdown Vision은 DEB 패키지로 설치되어 있지 않습니다.","Could not determine the installed version.":"설치된 버전을 확인할 수 없습니다.","Could not compare package versions.":"패키지 버전을 비교할 수 없습니다.","Could not create a temporary download folder.":"임시 다운로드 폴더를 생성할 수 없습니다.","Could not start the download.":"다운로드를 시작할 수 없습니다.","The update could not be downloaded.":"업데이트를 다운로드할 수 없습니다.","Could not verify the update.":"업데이트를 확인할 수 없습니다.","The downloaded update failed verification.":"다운로드한 업데이트의 검증에 실패했습니다.","Could not inspect the update package.":"업데이트 패키지를 검사할 수 없습니다.","The downloaded package has unexpected metadata.":"다운로드한 패키지에 예상치 못한 메타데이터가 있습니다.","Version":"버전","Could not start the system installer.":"시스템 설치 프로그램을 시작할 수 없습니다.","Installation was cancelled or failed. Please try again.":"설치가 취소되었거나 실패했습니다. 다시 시도해 주세요.","Could not verify the installed update.":"설치된 업데이트를 확인할 수 없습니다.","The installer did not update Markdown Vision to the expected version.":"설치 프로그램이 Markdown Vision을 예상 버전으로 업데이트하지 않았습니다.","Automatic DEB updates are only available on Linux.":"자동 DEB 업데이트는 Linux에서만 사용할 수 있습니다.","Markdown Vision Native":"Markdown Vision Native","Markdown Vision could not read this file.":"Markdown Vision이 이 파일을 읽을 수 없습니다.","Markdown files":"Markdown 파일","Text files":"텍스트 파일","All files":"모든 파일","Save Markdown file":"Markdown 파일 저장","This document is no longer open. Reopen the file or use Save As.":"이 문서는 더 이상 열려 있지 않습니다. 파일을 다시 열거나 ‘다른 이름으로 저장’을 사용하세요.","Use Save As to create a UTF-8 copy of this file.":"‘다른 이름으로 저장’을 사용하여 이 파일의 UTF-8 복사본을 만드세요.","This file uses mixed line endings. Use Save As to create a copy with consistent line endings.":"이 파일에는 서로 다른 줄바꿈 형식이 섞여 있습니다. 줄바꿈 형식이 통일된 복사본을 만들려면 ‘다른 이름으로 저장’을 사용하세요.","Windows could not open the Save As dialog.":"Windows가 ‘다른 이름으로 저장’ 대화 상자를 열 수 없습니다.","The draft could not be encoded as UTF-8.":"초안을 UTF-8로 인코딩할 수 없습니다.","Windows could not read the selected destination.":"Windows가 선택한 대상을 읽을 수 없습니다.","The file changed on disk or is unavailable. Use Save As to keep your edits in a separate copy.":"파일이 디스크에서 변경되었거나 사용할 수 없습니다. 별도의 복사본에 편집 내용을 보관하려면 ‘다른 이름으로 저장’을 사용하세요.","Windows could not save the file. Check that the file is writable, or use Save As.":"Windows가 파일을 저장할 수 없습니다. 파일에 쓸 수 있는지 확인하거나 ‘다른 이름으로 저장’을 사용하세요.","Windows could not restore the original file during the save. The original is at {path}.":"Windows는 저장 중에 원본 파일을 복원할 수 없습니다. 원본은 {path}에 있습니다.","The save request could not be completed.":"저장 요청을 완료할 수 없습니다.","Markdown Vision could not prepare its application files in your local app data folder.":"Markdown Vision은 로컬 앱 데이터 폴더에서 해당 애플리케이션 파일을 준비할 수 없습니다.","Microsoft Edge WebView2 Runtime is required.":"Microsoft Edge WebView2 런타임이 필요합니다.","Markdown Vision could not start. {error}":"Markdown Vision을 시작할 수 없습니다. {error}","Unknown native method: {method}":"알 수 없는 기본 메소드: {method}","Heading {level}":"제목 {level}","Remove link":"링크 제거","link text":"링크 텍스트"}},
  "pl": {"searchText":"Szukaj w tekście","searchPanel":"Wyszukiwanie w tekście","words":{"one":"{count} słowo","few":"{count} słowa","many":"{count} słów","other":"{count} słowa"},"search":{"one":"{count} wynik wyszukiwania","other":"{count} wyniku wyszukiwania","few":"{count} wyniki wyszukiwania","many":"{count} wyników wyszukiwania"},"sourceOnly":"Tylko Markdown","visualOnly":"Tylko edytor wizualny","previousMatch":"Poprzedni wynik wyszukiwania","nextMatch":"Następny wynik wyszukiwania","closeSearch":"Zamknij wyszukiwanie","fixedFonts":"Dostępne czcionki o stałej szerokości: {count}","proportionalFonts":"Dostępne czcionki o zmiennej szerokości: {count}","fontMatches":"Wyniki wyszukiwania dla „{query}”: {count}","noFixedFonts":"Żadna czcionka o stałej szerokości nie pasuje do „{query}”.","noProportionalFonts":"Żadna czcionka o zmiennej szerokości nie pasuje do „{query}”.","fontLoading":"Ładowanie zainstalowanych czcionek…","fontName":"Wprowadź nazwę dowolnej zainstalowanej czcionki.","position":"{current} z {total}","scopedPosition":"{current} z {total} · {scope}","settings":"Ustawienia","closeSettings":"Zamknij ustawienia","proportionalFont":"Czcionka o zmiennej szerokości","fixedFont":"Czcionka o stałej szerokości","proportionalHint":"Wpisz nazwę czcionki lub wybierz zainstalowaną czcionkę.","fixedHint":"Używana do kodu i innego tekstu o stałej szerokości.","textSize":"Rozmiar tekstu","automaticTextSize":"Automatyczny rozmiar tekstu","automatic":"Automatyczny","lineSpacing":"Odstępy między wierszami","pageWidth":"Limit szerokości strony","automaticPageWidth":"Automatyczna szerokość strony","cursor":"Linia {line}, kolumna {column}","saving":"Zapisywanie…","unsaved":"Niezapisane","saved":"Zapisano","sizePx":"{size} pikseli","ui":{"The isolated Print renderer stopped unexpectedly. Your document remains open.":"Odizolowany renderer drukowania nieoczekiwanie się zatrzymał. Dokument pozostaje otwarty.","Markdown formatting":"Formatowanie Markdown","Undo":"Cofnij","Redo":"Powtórz","Bold (Ctrl+B)":"Pogrubienie (Ctrl+B)","Bold":"Pogrubienie","Italic (Ctrl+I)":"Kursywa (Ctrl+I)","Italic":"Kursywa","Strikethrough":"Przekreślenie","Cycle heading level (H1–H6, then normal text)":"Przełączaj poziomy nagłówka (H1–H6, następnie zwykły tekst)","Cycle heading level":"Przełączaj poziomy nagłówka","Bulleted list":"Lista punktowana","Task list":"Lista zadań","Numbered list":"Lista numerowana","Quote":"Cytat","Inline code":"Kod w tekście","Code block":"Blok kodu","Link":"Link","Insert table":"Wstaw tabelę","Insert picture":"Wstaw obraz","Superscript":"Indeks górny","Subscript":"Indeks dolny","Underline":"Podkreślenie","Spoiler":"Ukryty tekst","Insert video":"Wstaw film","Highlight":"Wyróżnienie","Horizontal rule":"Linia pozioma","Note":"Uwaga","Tip":"Wskazówka","Important":"Ważne","Warning":"Ostrzeżenie","Caution":"Przestroga","Insert alert":"Wstaw alert","Edit Markdown":"Edytuj Markdown","Return to reader":"Wróć do widoku czytania","New Markdown file (Ctrl+N)":"Nowy plik Markdown (Ctrl+N)","New Markdown file":"Nowy plik Markdown","Open Markdown file":"Otwórz plik Markdown","Print (Ctrl+P)":"Drukuj (Ctrl+P)","Print document":"Wydrukuj dokument","Switch to dark mode":"Przełącz na tryb ciemny","Switch to light mode":"Przełącz na tryb jasny","About Markdown Vision":"Informacje o Markdown Vision","Markdown editor":"Edytor Markdown","Editor view":"Widok edytora","Markdown":"Markdown","Markdown left, Visual right":"Markdown po lewej, edytor wizualny po prawej","Split ↔":"Podziel ↔","Visual above Markdown":"Edytor wizualny nad Markdownem","Split ↕":"Podziel ↕","Visual":"Wizualny","Save (Ctrl+S)":"Zapisz (Ctrl+S)","Save":"Zapisz","Save As (Ctrl+Shift+S)":"Zapisz jako (Ctrl+Shift+S)","Save As…":"Zapisz jako…","Markdown source":"Źródło Markdown","Visual editor":"Edytor wizualny","Visual editing restriction":"Ograniczenia edycji wizualnej","Edit in Markdown":"Edytuj w Markdown","Dismiss":"Zamknij powiadomienie","Markdown pane width":"Szerokość panelu Markdown","Visual pane height":"Wysokość panelu wizualnego","{percent}% Markdown":"{percent}% Markdown","{percent}% Visual":"{percent}% widoku wizualnego","Save your changes?":"Zapisać zmiany?","Save your current document before creating a new file.":"Zapisz bieżący dokument przed utworzeniem nowego pliku.","Cancel":"Anuluj","Discard changes":"Odrzuć zmiany","Could not save the draft. Your edits are still open.":"Nie udało się zapisać wersji roboczej. Twoje zmiany nadal są w edytorze.","Copy code":"Skopiuj kod","Code copied":"Kod skopiowany","Could not copy code":"Nie udało się skopiować kodu","Code language":"Język kodu","No language":"Bez języka","Automatic":"Automatyczny","Could not open the print dialog.":"Nie można otworzyć okna drukowania.","{name} (part {part} of {count})":"{name} (część {part} z {count})","Whole document as a PDF file":"Cały dokument jako plik PDF","Save as PDF":"Zapisz jako PDF","Could not save the PDF file.":"Nie można zapisać pliku PDF.","Longer than {count} pages. Choose a shorter part, or save the whole document as a PDF file.":"Ponad {count} stron. Wybierz krótszą część albo zapisz cały dokument jako plik PDF.","Print":"Drukuj","What to print":"Co wydrukować","Whole document":"Cały dokument","Current section":"Bieżąca sekcja","From the current section through":"Od bieżącej sekcji do","Estimated pages: {count}":"Szacowana liczba stron: {count}","Finding sections…":"Wyszukiwanie sekcji…","Longer than {count} pages. Choose a shorter part.":"Ponad {count} stron. Wybierz krótszą część.","From the current position":"Od bieżącej pozycji","As much as fits in {count} pages":"Tyle, ile zmieści się na {count} stronach","Back to footnote reference":"Wróć do odwołania do przypisu","Loading document…":"Wczytywanie dokumentu…","Formatting is disabled because Markdown structure is uncertain in this source range.":"Formatowanie jest wyłączone, ponieważ struktura Markdown w tym zakresie źródła jest niepewna.","Loading stopped. This preview is incomplete.":"Wczytywanie zostało zatrzymane. Ten podgląd jest niekompletny.","Search could not be completed.":"Nie udało się ukończyć wyszukiwania.","© 2026 Mark Lloyd":"© 2026 Mark Lloyd","GNU GPLv3 license":"Licencja GNU GPLv3","Version {version}":"Wersja {version}","Latest version: checking…":"Najnowsza wersja: sprawdzanie…","Latest version: {version}":"Najnowsza wersja: {version}","Latest compatible version: {version}":"Najnowsza kompatybilna wersja: {version}","Update":"Aktualizuj","Check for updates":"Sprawdź aktualizacje","Restart Markdown Vision":"Uruchom ponownie Markdown Vision","Unsupported architecture":"Nieobsługiwana architektura","Unsupported platform":"Nieobsługiwana platforma","Installer verification is unavailable":"Weryfikacja instalatora jest niedostępna","Upgrade Markdown Vision":"Uaktualnij Markdown Vision","Download macOS update":"Pobierz aktualizację macOS","Download Linux update":"Pobierz aktualizację dla systemu Linux","Release check failed":"Sprawdzanie wersji nie powiodło się","Downloading and verifying the update. You may be asked to authenticate.":"Pobieranie i weryfikacja aktualizacji. Możesz zostać poproszony o uwierzytelnienie.","Update installed. Restart to use the new version.":"Aktualizacja zainstalowana. Uruchom ponownie, aby korzystać z nowej wersji.","Update failed: {error}":"Aktualizacja nie powiodła się: {error}","Would you like Markdown Vision to open Markdown files by default?":"Czy ustawić Markdown Vision jako domyślną aplikację do otwierania plików Markdown?","Could not set Markdown Vision as the default Markdown app.":"Nie udało się ustawić Markdown Vision jako domyślnej aplikacji Markdown.","Download and run the Markdown Vision installer? Save any open documents first. Setup may ask to close Markdown Vision.":"Pobrać i uruchomić instalator Markdown Vision? Najpierw zapisz wszystkie otwarte dokumenty. Instalator może poprosić o zamknięcie Markdown Vision.","Downloading and verifying update…":"Pobieram i weryfikuję aktualizację…","Installer started.":"Instalator został uruchomiony.","Could not download, verify, or start the installer. Please try again.":"Nie można pobrać, zweryfikować ani uruchomić instalatora. Spróbuj ponownie.","Text":"Tekst","Discard unsaved changes and restart?":"Odrzucić niezapisane zmiany i uruchomić ponownie?","Could not restart: {error}":"Nie można uruchomić ponownie: {error}","Discard your unsaved changes and open another document?":"Odrzucić niezapisane zmiany i otworzyć inny dokument?","Recover unsaved changes?":"Odzyskać niezapisane zmiany?","Markdown Vision closed before your changes to {name} were saved.":"Markdown Vision został zamknięty przed zapisaniem zmian w pliku {name}.","Recover":"Odzyskaj","The unsaved changes could not be recovered.":"Nie można było odzyskać niezapisanych zmian.","The unsaved changes could not be recovered because the file changed after they were made.":"Nie można było odzyskać niezapisanych zmian, ponieważ plik zmienił się później.","The unsaved changes could not be recovered because the file could not be opened.":"Nie można było odzyskać niezapisanych zmian, ponieważ nie udało się otworzyć pliku.","Go to JSON issue":"Przejdź do problemu w JSON","Format JSON":"Formatuj JSON","Valid JSON":"Poprawny JSON","Invalid JSON at line {line}, column {column}.":"Nieprawidłowy JSON w wierszu {line}, kolumnie {column}.","Duplicate JSON key at line {line}, column {column}.":"Powtórzony klucz JSON w wierszu {line}, kolumnie {column}.","JSON block is too large to check.":"Blok JSON jest za duży do sprawdzenia.","JSON block is too large to format.":"Blok JSON jest za duży do sformatowania.","Update text":"Zaktualizuj tekst","Keep unchanged":"Pozostaw bez zmian","Previous section":"Poprzednia sekcja","Next section":"Następna sekcja","{count} word":"Słowo {count}","{count} words":"{count} słowa","Approximate word count: {count}":"Przybliżona liczba słów: {count}","Line {line}, column {column}":"Linia {line}, kolumna {column}","Untitled.md":"Bez tytułu.md","Double-click or press Alt+Enter to edit this item":"Kliknij dwukrotnie lub naciśnij Alt+Enter, aby edytować ten element","Saving…":"Zapisywanie…","Unsaved":"Niezapisane","Saved":"Zapisano","Embedded content":"Osadzone treści","Edit table source":"Edytuj źródło tabeli","Select a cell to edit it or change the table. Press Alt+Enter while typing.":"Wybierz komórkę, aby ją edytować lub zmienić tabelę. Naciśnij Alt+Enter podczas pisania.","This block contains formatting that needs to be edited in Markdown.":"Ten blok zawiera formatowanie, które należy edytować w Markdown.","Code contents":"Zawartość kodu","Type directly to edit this indented code block.":"Pisz bezpośrednio w tym bloku kodu z wcięciem, aby go edytować.","Type directly in the code block to edit its contents. Use Markdown to edit the lines that mark where it starts and ends.":"Wpisz bezpośrednio w bloku kodu, aby edytować jego zawartość. Użyj Markdown, aby edytować linie oznaczające początek i koniec.","Use Edit item to change the text. To change the nesting, edit the list in Markdown.":"Aby zmienić tekst, wybierz „Edytuj element listy”. Aby zmienić poziom zagnieżdżenia, edytuj listę w Markdown.","Use Edit item or the checkboxes to change this list.":"Aby zmienić tę listę, wybierz „Edytuj element listy” lub użyj pól wyboru.","Edit list item text":"Edytuj tekst elementu listy","Edit item text directly. Edit the list structure in Markdown.":"Edytuj bezpośrednio tekst elementu listy. Strukturę listy edytuj w Markdown.","Task":"Zadanie","Edit item":"Edytuj element listy","List options":"Opcje listy","This table needs to be edited in Markdown.":"Ta tabela wymaga edycji w Markdown.","Add text to this empty cell":"Dodaj tekst do tej pustej komórki","Edit this cell in Markdown":"Edytuj tę komórkę w Markdown","Edit table cell":"Edytuj komórkę tabeli","Select a cell to edit it. You can edit the underlying table in Markdown.":"Wybierz komórkę, aby ją edytować. Możesz edytować tabelę bazową w Markdown.","This cell contains HTML. Edit this cell in Markdown.":"Ta komórka zawiera kod HTML. Edytuj tę komórkę w Markdown.","This cell uses Markdown references. Edit this cell in Markdown.":"Ta komórka wykorzystuje odniesienia Markdown. Edytuj tę komórkę w Markdown.","Type to edit this cell. Press Alt+Enter for table options.":"Wpisz, aby edytować tę komórkę. Naciśnij Alt+Enter, aby wyświetlić opcje tabeli.","Type directly in plain cells. Use table options or edit the Markdown for more complex content.":"Pisz bezpośrednio w komórkach zawierających tylko zwykły tekst. W przypadku bardziej złożonej treści użyj opcji tabeli lub edytuj Markdown.","Table options":"Opcje tabeli","Edit note":"Edytuj notatkę","Use Edit note to change supported footnote text.":"Użyj opcji „Edytuj notatkę”, aby zmienić edytowalny tekst przypisu.","This layout uses HTML. Edit it in Markdown.":"Ten układ wykorzystuje HTML. Edytuj go w Markdown.","Edit inline code":"Edytuj kod w tekście","Edit list structure in Markdown":"Edytuj strukturę listy w Markdown","Edit the plain list text directly. Edit the list structure in Markdown.":"Edytuj bezpośrednio zwykły tekst listy. Edytuj strukturę listy w Markdown.","Edit code in table cell":"Edytuj kod w komórce tabeli","Edit table cell text":"Edytuj tekst komórki tabeli","Edit preformatted text":"Edytuj wstępnie sformatowany tekst","Edit disclosure title":"Edytuj tytuł rozwijanej sekcji","Edit text":"Edytuj tekst","Type in the cell text. Press Alt+Enter for cell options.":"Wpisz tekst komórki. Naciśnij Alt+Enter, aby wyświetlić opcje komórki.","Edit the text directly. Edit the surrounding structure in Markdown.":"Edytuj tekst bezpośrednio. Edytuj otaczającą konstrukcję w Markdown.","Edit structure in Markdown":"Edytuj strukturę w Markdown","Edit quoted text":"Edytuj cytowany tekst","Edit the plain text directly. Edit the quote structure in Markdown.":"Edytuj zwykły tekst bezpośrednio. Edytuj strukturę cytatu blokowego w Markdown.","Edit heading text":"Edytuj tekst nagłówka","Edit the heading text directly. Edit the heading style in Markdown.":"Edytuj bezpośrednio tekst nagłówka. Edytuj styl nagłówka w Markdown.","Heading style":"Styl nagłówka","Edit this item in Markdown":"Edytuj ten element w Markdown","Markdown only":"Tylko Markdown","Visual only":"Tylko edytor wizualny","Action":"Akcja","Apply":"Zastosuj","The Markdown changed. Reopen this editor to try again.":"Markdown uległ zmianie. Otwórz ponownie ten edytor, aby spróbować jeszcze raz.","Edit list item":"Edytuj element listy","Item text (Markdown)":"Tekst elementu listy (Markdown)","New item":"Nowy element listy","Enter item text or choose Remove item.":"Wprowadź tekst elementu lub wybierz opcję „Usuń element listy”.","Enter item text.":"Wprowadź tekst elementu.","Add item below":"Dodaj element poniżej","Remove item":"Usuń element listy","Remove image":"Usuń obraz","Indent under previous item":"Zwiększ wcięcie pod poprzednim elementem","Outdent item":"Zmniejsz wcięcie elementu","This item has no parent to outdent from.":"Ten element nie ma elementu nadrzędnego, więc nie można zmniejszyć jego wcięcia.","Heading":"Nagłówek","Edit footnote":"Edytuj przypis","Note text":"Tekst przypisu","Enter the note text on one line.":"Wprowadź tekst notatki w jednym wierszu.","Cell text":"Tekst komórki","Add row below":"Dodaj wiersz poniżej","Add column after":"Dodaj kolumnę po","New column":"Nowa kolumna","Remove row":"Usuń wiersz","Remove column":"Usuń kolumnę","Align column left":"Wyrównaj kolumnę do lewej","Center column":"Wyśrodkuj zawartość kolumny","Align column right":"Wyrównaj kolumnę do prawej","Cell text (Markdown)":"Tekst w komórce (Markdown)","Close inline code before adding a line break.":"Zamknij kod wbudowany przed dodaniem podziału wiersza.","This cell text would change the table structure. Add a space before the separator in Markdown.":"Ten tekst komórki zmieniłby strukturę tabeli. Dodaj spację przed separatorem w Markdown.","Alt text":"Tekst alternatywny","Link text (Markdown)":"Tekst łącza (Markdown)","Image URL":"Adres URL obrazu","Link URL":"Adres URL linku","URL":"Adres URL","Edit linked image":"Edytuj połączony obraz","Edit image":"Edytuj obraz","Video URL":"Adres URL filmu","Invalid video URL.":"Nieprawidłowy adres URL filmu.","Watch on YouTube":"Obejrzyj w YouTube","Edit link":"Edytuj link","Enter text without a closing bracket.":"Wprowadź tekst bez nawiasu zamykającego.","Enter an HTTP or HTTPS URL without spaces or parentheses.":"Wprowadź adres URL HTTP lub HTTPS bez spacji i nawiasów.","Number of columns (2–8)":"Liczba kolumn (2–8)","Header {number}":"Nagłówek kolumny {number}","Cell":"Komórka","Open…":"Otwórz…","New":"Nowy","Print…":"Drukuj…","Close":"Zamknij","File":"Plik","About Markdown Vision…":"O Markdown Vision…","Quit Markdown Vision":"Wyjdź z Markdown Vision","Quit":"Zakończ","Help":"Pomoc","Could not enumerate system fonts":"Nie można pobrać listy czcionek systemowych","No system fonts found":"Nie znaleziono czcionek systemowych","Could not open document":"Nie można otworzyć dokumentu","The document could not be opened. Your current changes are still available. {message}":"Nie można otworzyć dokumentu. Bieżące zmiany są nadal dostępne. {message}","Discard your unsaved changes and close Markdown Vision?":"Odrzucić niezapisane zmiany i zamknąć Markdown Vision?","Discard your unsaved changes and quit Markdown Vision?":"Odrzucić niezapisane zmiany i zamknąć Markdown Vision?","Unknown confirmation request":"Nieznana prośba o potwierdzenie","Keep editing":"Edytuj dalej","Discard":"Odrzuć","Unsaved changes":"Niezapisane zmiany","The document is no longer open. Use Save As.":"Dokument nie jest już otwarty. Użyj opcji „Zapisz jako”.","This file has mixed line endings or invalid UTF-8. Use Save As.":"Ten plik zawiera różne zakończenia linii lub nieprawidłowe kodowanie UTF-8. Użyj opcji „Zapisz jako”.","Saving through a symbolic link is not supported. Use Save As.":"Zapisywanie poprzez dowiązanie symboliczne nie jest obsługiwane. Użyj opcji „Zapisz jako”.","Invalid destination":"Nieprawidłowy cel","The destination changed on disk. Use Save As to preserve your edits.":"Plik docelowy został zmieniony na dysku. Użyj opcji „Zapisz jako”, aby zachować zmiany.","The update process failed.":"Proces aktualizacji nie powiódł się.","Could not restore the open document.":"Nie można przywrócić otwartego dokumentu.","Could not restart Markdown Vision.":"Nie można ponownie uruchomić Markdown Vision.","Restart is not available on this platform.":"Ponowne uruchomienie nie jest dostępne na tej platformie.","The update information is invalid.":"Informacje o aktualizacji są nieprawidłowe.","Automatic updates require an installed DEB or RPM package.":"Aktualizacje automatyczne wymagają zainstalowanego pakietu DEB lub RPM.","This architecture is not supported.":"Ta architektura nie jest obsługiwana.","Could not identify the Linux distribution.":"Nie udało się rozpoznać dystrybucji Linuksa.","The RPM package manager is unavailable.":"Menedżer pakietów RPM jest niedostępny.","Markdown Vision is not installed as a compatible RPM package.":"Markdown Vision nie jest zainstalowany jako zgodny pakiet RPM.","This update is not newer than the installed package.":"Ta aktualizacja nie jest nowsza niż zainstalowany pakiet.","The Debian package manager is unavailable.":"Menedżer pakietów Debiana jest niedostępny.","Markdown Vision is not installed as a DEB package.":"Markdown Vision nie jest zainstalowany jako pakiet DEB.","Could not determine the installed version.":"Nie można określić zainstalowanej wersji.","Could not compare package versions.":"Nie można porównać wersji pakietów.","Could not create a temporary download folder.":"Nie można utworzyć tymczasowego folderu pobierania.","Could not start the download.":"Nie można rozpocząć pobierania.","The update could not be downloaded.":"Nie można pobrać aktualizacji.","Could not verify the update.":"Nie można zweryfikować aktualizacji.","The downloaded update failed verification.":"Pobrana aktualizacja nie przeszła weryfikacji.","Could not inspect the update package.":"Nie można sprawdzić pakietu aktualizacji.","The downloaded package has unexpected metadata.":"Pobrany pakiet zawiera nieoczekiwane metadane.","Version":"Wersja","Could not start the system installer.":"Nie można uruchomić instalatora systemu.","Installation was cancelled or failed. Please try again.":"Instalacja została anulowana lub nie powiodła się. Spróbuj ponownie.","Could not verify the installed update.":"Nie można zweryfikować zainstalowanej aktualizacji.","The installer did not update Markdown Vision to the expected version.":"Instalator nie zaktualizował Markdown Vision do oczekiwanej wersji.","Automatic DEB updates are only available on Linux.":"Automatyczne aktualizacje DEB są dostępne tylko w systemie Linux.","Markdown Vision Native":"Markdown Vision Native","Markdown Vision could not read this file.":"Markdown Vision nie mógł odczytać tego pliku.","Markdown files":"Pliki Markdown","Text files":"Pliki tekstowe","All files":"Wszystkie pliki","Save Markdown file":"Zapisz plik Markdown","This document is no longer open. Reopen the file or use Save As.":"Ten dokument nie jest już otwarty. Otwórz ponownie plik lub użyj opcji Zapisz jako.","Use Save As to create a UTF-8 copy of this file.":"Użyj opcji „Zapisz jako”, aby utworzyć kopię tego pliku w kodowaniu UTF-8.","This file uses mixed line endings. Use Save As to create a copy with consistent line endings.":"W tym pliku zastosowano mieszane zakończenia linii. Użyj opcji „Zapisz jako”, aby utworzyć kopię ze spójnymi zakończeniami linii.","Windows could not open the Save As dialog.":"Windows nie mógł otworzyć okna dialogowego „Zapisz jako”.","The draft could not be encoded as UTF-8.":"Wersja robocza nie mogła zostać zakodowana jako UTF-8.","Windows could not read the selected destination.":"Windows nie mógł odczytać wybranego miejsca docelowego.","The file changed on disk or is unavailable. Use Save As to keep your edits in a separate copy.":"Plik został zmieniony na dysku lub jest niedostępny. Użyj opcji „Zapisz jako”, aby zachować zmiany w osobnej kopii.","Windows could not save the file. Check that the file is writable, or use Save As.":"Windows nie mógł zapisać pliku. Sprawdź, czy plik nadaje się do zapisu lub użyj opcji Zapisz jako.","Windows could not restore the original file during the save. The original is at {path}.":"Windows nie mógł przywrócić oryginalnego pliku podczas zapisywania. Oryginał znajduje się pod adresem {path}.","The save request could not be completed.":"Nie można ukończyć żądania zapisania.","Markdown Vision could not prepare its application files in your local app data folder.":"Markdown Vision nie mógł przygotować plików aplikacji w lokalnym folderze danych aplikacji.","Microsoft Edge WebView2 Runtime is required.":"Wymagane jest środowisko wykonawcze Microsoft Edge WebView2.","Markdown Vision could not start. {error}":"Nie można uruchomić Markdown Vision. {error}","Unknown native method: {method}":"Nieznana metoda natywna: {method}","Heading {level}":"Nagłówek {level}","Remove link":"Usuń link","link text":"tekst linku"}},
  "pt-br": {"searchText":"Buscar no texto","searchPanel":"Busca no texto","words":{"one":"{count} palavra","other":"{count} palavras"},"search":{"one":"{count} resultado da busca","other":"{count} resultados da busca"},"sourceOnly":"Somente Markdown","visualOnly":"Somente editor visual","previousMatch":"Resultado anterior","nextMatch":"Próximo resultado","closeSearch":"Fechar busca","fixedFonts":"Fontes de largura fixa disponíveis: {count}","proportionalFonts":"Fontes de largura variável disponíveis: {count}","fontMatches":"Resultados da busca por “{query}”: {count}","noFixedFonts":"Nenhuma fonte de largura fixa corresponde a “{query}”.","noProportionalFonts":"Nenhuma fonte de largura variável corresponde a “{query}”.","fontLoading":"Carregando fontes instaladas…","fontName":"Digite o nome de qualquer fonte instalada.","position":"{current} de {total}","scopedPosition":"{current} de {total} · {scope}","settings":"Configurações","closeSettings":"Fechar configurações","proportionalFont":"Fonte de largura variável","fixedFont":"Fonte de largura fixa","proportionalHint":"Digite um nome de fonte ou escolha uma fonte instalada.","fixedHint":"Usado para código e outros textos monoespaçados.","textSize":"Tamanho do texto","automaticTextSize":"Tamanho de texto automático","automatic":"Automático","lineSpacing":"Espaçamento entre linhas","pageWidth":"Limite de largura da página","automaticPageWidth":"Largura de página automática","cursor":"Linha {line}, coluna {column}","saving":"Salvando…","unsaved":"Não salvo","saved":"Salvo","sizePx":"{size}px","ui":{"The isolated Print renderer stopped unexpectedly. Your document remains open.":"O renderizador de impressão isolado parou inesperadamente. Seu documento continua aberto.","Markdown formatting":"Formatação Markdown","Undo":"Desfazer","Redo":"Refazer","Bold (Ctrl+B)":"Negrito (Ctrl+B)","Bold":"Negrito","Italic (Ctrl+I)":"Itálico (Ctrl+I)","Italic":"Itálico","Strikethrough":"Tachado","Cycle heading level (H1–H6, then normal text)":"Alternar entre níveis de título (H1–H6, depois, texto normal)","Cycle heading level":"Alternar entre níveis de título","Bulleted list":"Lista com marcadores","Task list":"Lista de tarefas","Numbered list":"Lista numerada","Quote":"Citação","Inline code":"Código embutido","Code block":"Bloco de código","Link":"Link","Insert table":"Inserir tabela","Insert picture":"Inserir imagem","Superscript":"Sobrescrito","Subscript":"Subscrito","Underline":"Sublinhado","Spoiler":"Texto oculto","Insert video":"Inserir vídeo","Highlight":"Realçar","Horizontal rule":"Linha horizontal","Note":"Observação","Tip":"Dica","Important":"Importante","Warning":"Aviso","Caution":"Cuidado","Insert alert":"Inserir alerta","Edit Markdown":"Editar Markdown","Return to reader":"Voltar à visualização de leitura","New Markdown file (Ctrl+N)":"Novo arquivo Markdown (Ctrl+N)","New Markdown file":"Novo arquivo Markdown","Open Markdown file":"Abrir arquivo Markdown","Print (Ctrl+P)":"Imprimir (Ctrl+P)","Print document":"Imprimir documento","Switch to dark mode":"Mudar para o modo escuro","Switch to light mode":"Mudar para o modo claro","About Markdown Vision":"Sobre Markdown Vision","Markdown editor":"Editor Markdown","Editor view":"Visualização do editor","Markdown":"Markdown","Markdown left, Visual right":"Markdown à esquerda, editor visual à direita","Split ↔":"Dividir ↔","Visual above Markdown":"Editor visual acima do Markdown","Split ↕":"Dividir ↕","Visual":"Visual","Save (Ctrl+S)":"Salvar (Ctrl+S)","Save":"Salvar","Save As (Ctrl+Shift+S)":"Salvar como (Ctrl+Shift+S)","Save As…":"Salvar como…","Markdown source":"Código-fonte Markdown","Visual editor":"Editor visual","Visual editing restriction":"Restrição de edição visual","Edit in Markdown":"Editar em Markdown","Dismiss":"Fechar aviso","Markdown pane width":"Largura do painel de Markdown","Visual pane height":"Altura do painel visual","{percent}% Markdown":"{percent}% Markdown","{percent}% Visual":"{percent}% Visual","Save your changes?":"Salvar suas alterações?","Save your current document before creating a new file.":"Salve seu documento atual antes de criar um novo arquivo.","Cancel":"Cancelar","Discard changes":"Descartar alterações","Could not save the draft. Your edits are still open.":"Não foi possível salvar o rascunho. Suas alterações continuam no editor.","Copy code":"Copiar código","Code copied":"Código copiado","Could not copy code":"Não foi possível copiar o código","Code language":"Linguagem do código","No language":"Sem linguagem","Automatic":"Automático","Could not open the print dialog.":"Não foi possível abrir a caixa de diálogo de impressão.","{name} (part {part} of {count})":"{name} (parte {part} de {count})","Whole document as a PDF file":"Documento inteiro como arquivo PDF","Save as PDF":"Salvar como PDF","Could not save the PDF file.":"Não foi possível salvar o arquivo PDF.","Longer than {count} pages. Choose a shorter part, or save the whole document as a PDF file.":"Mais de {count} páginas. Escolha uma parte menor ou salve o documento inteiro como arquivo PDF.","Print":"Imprimir","What to print":"O que imprimir","Whole document":"Documento inteiro","Current section":"Seção atual","From the current section through":"Da seção atual até","Estimated pages: {count}":"Páginas estimadas: {count}","Finding sections…":"Procurando seções…","Longer than {count} pages. Choose a shorter part.":"Mais de {count} páginas. Escolha uma parte menor.","From the current position":"A partir da posição atual","As much as fits in {count} pages":"O que couber em {count} páginas","Back to footnote reference":"Voltar à referência da nota de rodapé","Loading document…":"Carregando documento…","Formatting is disabled because Markdown structure is uncertain in this source range.":"A formatação está desativada porque a estrutura Markdown deste intervalo de origem é incerta.","Loading stopped. This preview is incomplete.":"O carregamento foi interrompido. Esta prévia está incompleta.","Search could not be completed.":"Não foi possível concluir a pesquisa.","© 2026 Mark Lloyd":"© 2026 Mark Lloyd","GNU GPLv3 license":"Licença GNU GPLv3","Version {version}":"Versão {version}","Latest version: checking…":"Versão mais recente: verificando…","Latest version: {version}":"Versão mais recente: {version}","Latest compatible version: {version}":"Última versão compatível: {version}","Update":"Atualizar","Check for updates":"Verificar atualizações","Restart Markdown Vision":"Reiniciar Markdown Vision","Unsupported architecture":"Arquitetura não suportada","Unsupported platform":"Plataforma não suportada","Installer verification is unavailable":"A verificação do instalador não está disponível","Upgrade Markdown Vision":"Atualizar Markdown Vision","Download macOS update":"Baixar atualização para macOS","Download Linux update":"Baixar atualização para Linux","Release check failed":"Falha ao verificar a versão","Downloading and verifying the update. You may be asked to authenticate.":"Baixando e verificando a atualização. Você pode ser solicitado a se autenticar.","Update installed. Restart to use the new version.":"Atualização instalada. Reinicie para usar a nova versão.","Update failed: {error}":"Falha na atualização: {error}","Would you like Markdown Vision to open Markdown files by default?":"Deseja definir o Markdown Vision como aplicativo padrão para abrir arquivos Markdown?","Could not set Markdown Vision as the default Markdown app.":"Não foi possível definir o Markdown Vision como aplicativo padrão para Markdown.","Download and run the Markdown Vision installer? Save any open documents first. Setup may ask to close Markdown Vision.":"Baixar e executar o instalador do Markdown Vision? Salve os documentos abertos primeiro. O instalador pode pedir para fechar o Markdown Vision.","Downloading and verifying update…":"Baixando e verificando a atualização…","Installer started.":"O instalador foi iniciado.","Could not download, verify, or start the installer. Please try again.":"Não foi possível baixar, verificar ou iniciar o instalador. Por favor, tente novamente.","Text":"Texto","Discard unsaved changes and restart?":"Descartar alterações não salvas e reiniciar?","Could not restart: {error}":"Não foi possível reiniciar: {error}","Discard your unsaved changes and open another document?":"Descartar suas alterações não salvas e abrir outro documento?","Recover unsaved changes?":"Recuperar alterações não salvas?","Markdown Vision closed before your changes to {name} were saved.":"O Markdown Vision foi fechado antes que suas alterações em {name} fossem salvas.","Recover":"Recuperar","The unsaved changes could not be recovered.":"Não foi possível recuperar as alterações não salvas.","The unsaved changes could not be recovered because the file changed after they were made.":"Não foi possível recuperar as alterações não salvas porque o arquivo mudou depois delas.","The unsaved changes could not be recovered because the file could not be opened.":"Não foi possível recuperar as alterações não salvas porque o arquivo não pôde ser aberto.","Go to JSON issue":"Ir para o problema no JSON","Format JSON":"Formatar JSON","Valid JSON":"JSON válido","Invalid JSON at line {line}, column {column}.":"JSON inválido na linha {line}, coluna {column}.","Duplicate JSON key at line {line}, column {column}.":"Chave JSON duplicada na linha {line}, coluna {column}.","JSON block is too large to check.":"O bloco JSON é grande demais para ser verificado.","JSON block is too large to format.":"O bloco JSON é grande demais para ser formatado.","Update text":"Atualizar texto","Keep unchanged":"Manter sem alterações","Previous section":"Seção anterior","Next section":"Próxima seção","{count} word":"Palavra {count}","{count} words":"Palavras {count}","Approximate word count: {count}":"Contagem aproximada de palavras: {count}","Line {line}, column {column}":"Linha {line}, coluna {column}","Untitled.md":"Sem título.md","Double-click or press Alt+Enter to edit this item":"Clique duas vezes ou pressione Alt+Enter para editar este item","Saving…":"Salvando…","Unsaved":"Não salvo","Saved":"Salvo","Embedded content":"Conteúdo incorporado","Edit table source":"Editar código-fonte da tabela","Select a cell to edit it or change the table. Press Alt+Enter while typing.":"Selecione uma célula para editá-la ou alterar a tabela. Pressione Alt+Enter enquanto digita.","This block contains formatting that needs to be edited in Markdown.":"Este bloco contém formatação que precisa ser editada em Markdown.","Code contents":"Conteúdo do código","Type directly to edit this indented code block.":"Digite diretamente neste bloco de código recuado para editá-lo.","Type directly in the code block to edit its contents. Use Markdown to edit the lines that mark where it starts and ends.":"Digite diretamente no bloco de código para editar seu conteúdo. Use Markdown para editar as linhas que marcam o início e o fim do bloco.","Use Edit item to change the text. To change the nesting, edit the list in Markdown.":"Use “Editar item da lista” para alterar o texto. Para alterar o nível de aninhamento, edite a lista em Markdown.","Use Edit item or the checkboxes to change this list.":"Use “Editar item da lista” ou as caixas de seleção para alterar esta lista.","Edit list item text":"Editar texto do item da lista","Edit item text directly. Edit the list structure in Markdown.":"Edite o texto do item diretamente. Edite a estrutura da lista em Markdown.","Task":"Tarefa","Edit item":"Editar item da lista","List options":"Opções da lista","This table needs to be edited in Markdown.":"Esta tabela precisa ser editada em Markdown.","Add text to this empty cell":"Adicione texto a esta célula vazia","Edit this cell in Markdown":"Editar esta célula em Markdown","Edit table cell":"Editar célula da tabela","Select a cell to edit it. You can edit the underlying table in Markdown.":"Selecione uma célula para editá-la. Você pode editar a tabela subjacente em Markdown.","This cell contains HTML. Edit this cell in Markdown.":"Esta célula contém HTML. Edite esta célula em Markdown.","This cell uses Markdown references. Edit this cell in Markdown.":"Esta célula usa referências Markdown. Edite esta célula em Markdown.","Type to edit this cell. Press Alt+Enter for table options.":"Digite para editar esta célula. Pressione Alt+Enter para ver as opções da tabela.","Type directly in plain cells. Use table options or edit the Markdown for more complex content.":"Digite diretamente nas células que contêm apenas texto simples. Para conteúdo mais complexo, use as opções da tabela ou edite o Markdown.","Table options":"Opções da tabela","Edit note":"Editar nota","Use Edit note to change supported footnote text.":"Use “Editar nota” para alterar o texto editável da nota de rodapé.","This layout uses HTML. Edit it in Markdown.":"Este layout usa HTML. Edite-o em Markdown.","Edit inline code":"Editar código embutido","Edit list structure in Markdown":"Editar estrutura de lista em Markdown","Edit the plain list text directly. Edit the list structure in Markdown.":"Edite o texto simples da lista diretamente. Edite a estrutura da lista em Markdown.","Edit code in table cell":"Editar código na célula da tabela","Edit table cell text":"Editar o texto da célula da tabela","Edit preformatted text":"Editar texto pré-formatado","Edit disclosure title":"Editar o título da seção expansível","Edit text":"Editar texto","Type in the cell text. Press Alt+Enter for cell options.":"Digite o texto da célula. Pressione Alt+Enter para opções de células.","Edit the text directly. Edit the surrounding structure in Markdown.":"Edite o texto diretamente. Edite a estrutura circundante em Markdown.","Edit structure in Markdown":"Editar estrutura em Markdown","Edit quoted text":"Editar texto citado","Edit the plain text directly. Edit the quote structure in Markdown.":"Edite o texto simples diretamente. Edite a estrutura do bloco de citação em Markdown.","Edit heading text":"Editar texto do título","Edit the heading text directly. Edit the heading style in Markdown.":"Edite o texto do título diretamente. Edite o estilo do título em Markdown.","Heading style":"Estilo de título","Edit this item in Markdown":"Editar este item em Markdown","Markdown only":"Somente Markdown","Visual only":"Somente editor visual","Action":"Ação","Apply":"Aplicar","The Markdown changed. Reopen this editor to try again.":"O Markdown mudou. Reabra este editor para tentar novamente.","Edit list item":"Editar item da lista","Item text (Markdown)":"Texto do item (Markdown)","New item":"Novo item da lista","Enter item text or choose Remove item.":"Insira o texto do item ou escolha Remover item.","Enter item text.":"Insira o texto do item.","Add item below":"Adicione o item abaixo","Remove item":"Remover item","Remove image":"Remover imagem","Indent under previous item":"Aumentar o recuo sob o item anterior","Outdent item":"Diminuir o recuo do item","This item has no parent to outdent from.":"Este item não tem um item superior do qual possa ser removido o recuo.","Heading":"Título","Edit footnote":"Editar nota de rodapé","Note text":"Texto da nota de rodapé","Enter the note text on one line.":"Insira o texto da nota em uma linha.","Cell text":"Texto da célula","Add row below":"Adicionar linha abaixo","Add column after":"Adicionar coluna depois","New column":"Nova coluna","Remove row":"Remover linha","Remove column":"Remover coluna","Align column left":"Alinhar coluna à esquerda","Center column":"Centralizar o conteúdo da coluna","Align column right":"Alinhar coluna à direita","Cell text (Markdown)":"Texto da célula (Markdown)","Close inline code before adding a line break.":"Feche o código embutido antes de adicionar uma quebra de linha.","This cell text would change the table structure. Add a space before the separator in Markdown.":"Este texto de célula mudaria a estrutura da tabela. Adicione um espaço antes do separador em Markdown.","Alt text":"Texto alternativo","Link text (Markdown)":"Texto do link (Markdown)","Image URL":"URL da imagem","Link URL":"URL do link","URL":"URL","Edit linked image":"Editar imagem vinculada","Edit image":"Editar imagem","Video URL":"URL do vídeo","Invalid video URL.":"URL do vídeo inválido.","Watch on YouTube":"Assistir no YouTube","Edit link":"Editar link","Enter text without a closing bracket.":"Insira o texto sem colchete de fechamento.","Enter an HTTP or HTTPS URL without spaces or parentheses.":"Insira um URL HTTP ou HTTPS sem espaços ou parênteses.","Number of columns (2–8)":"Número de colunas (2–8)","Header {number}":"Cabeçalho da coluna {number}","Cell":"Célula","Open…":"Abrir…","New":"Novo","Print…":"Imprimir…","Close":"Fechar","File":"Arquivo","About Markdown Vision…":"Sobre Markdown Vision…","Quit Markdown Vision":"Sair do Markdown Vision","Quit":"Sair","Help":"Ajuda","Could not enumerate system fonts":"Não foi possível obter a lista de fontes do sistema","No system fonts found":"Nenhuma fonte do sistema encontrada","Could not open document":"Não foi possível abrir o documento","The document could not be opened. Your current changes are still available. {message}":"Não foi possível abrir o documento. Suas alterações atuais ainda estão disponíveis. {message}","Discard your unsaved changes and close Markdown Vision?":"Descartar suas alterações não salvas e fechar Markdown Vision?","Discard your unsaved changes and quit Markdown Vision?":"Descartar suas alterações não salvas e sair do Markdown Vision?","Unknown confirmation request":"Solicitação de confirmação desconhecida","Keep editing":"Continue editando","Discard":"Descartar","Unsaved changes":"Alterações não salvas","The document is no longer open. Use Save As.":"O documento não está mais aberto. Use “Salvar como”.","This file has mixed line endings or invalid UTF-8. Use Save As.":"Este arquivo contém finais de linha diferentes ou codificação UTF-8 inválida. Use “Salvar como”.","Saving through a symbolic link is not supported. Use Save As.":"Não há suporte para salvar por meio de um link simbólico. Use “Salvar como”.","Invalid destination":"Destino inválido","The destination changed on disk. Use Save As to preserve your edits.":"O arquivo de destino foi alterado no disco. Use “Salvar como” para preservar suas edições.","The update process failed.":"O processo de atualização falhou.","Could not restore the open document.":"Não foi possível restaurar o documento aberto.","Could not restart Markdown Vision.":"Não foi possível reiniciar Markdown Vision.","Restart is not available on this platform.":"A reinicialização não está disponível nesta plataforma.","The update information is invalid.":"As informações de atualização são inválidas.","Automatic updates require an installed DEB or RPM package.":"As atualizações automáticas requerem um pacote DEB ou RPM instalado.","This architecture is not supported.":"Esta arquitetura não é suportada.","Could not identify the Linux distribution.":"Não foi possível identificar a distribuição Linux.","The RPM package manager is unavailable.":"O gerenciador de pacotes RPM não está disponível.","Markdown Vision is not installed as a compatible RPM package.":"Markdown Vision não está instalado como um pacote RPM compatível.","This update is not newer than the installed package.":"Esta atualização não é mais recente que o pacote instalado.","The Debian package manager is unavailable.":"O gerenciador de pacotes Debian não está disponível.","Markdown Vision is not installed as a DEB package.":"Markdown Vision não está instalado como um pacote DEB.","Could not determine the installed version.":"Não foi possível determinar a versão instalada.","Could not compare package versions.":"Não foi possível comparar as versões do pacote.","Could not create a temporary download folder.":"Não foi possível criar uma pasta de download temporária.","Could not start the download.":"Não foi possível iniciar o download.","The update could not be downloaded.":"Não foi possível baixar a atualização.","Could not verify the update.":"Não foi possível verificar a atualização.","The downloaded update failed verification.":"A atualização baixada falhou na verificação.","Could not inspect the update package.":"Não foi possível inspecionar o pacote de atualização.","The downloaded package has unexpected metadata.":"O pacote baixado contém metadados inesperados.","Version":"Versão","Could not start the system installer.":"Não foi possível iniciar o instalador do sistema.","Installation was cancelled or failed. Please try again.":"A instalação foi cancelada ou falhou. Por favor, tente novamente.","Could not verify the installed update.":"Não foi possível verificar a atualização instalada.","The installer did not update Markdown Vision to the expected version.":"O instalador não atualizou Markdown Vision para a versão esperada.","Automatic DEB updates are only available on Linux.":"As atualizações automáticas de DEB estão disponíveis apenas em Linux.","Markdown Vision Native":"Markdown Vision Native","Markdown Vision could not read this file.":"Markdown Vision não pôde ler este arquivo.","Markdown files":"Arquivos Markdown","Text files":"Arquivos de texto","All files":"Todos os arquivos","Save Markdown file":"Salvar arquivo Markdown","This document is no longer open. Reopen the file or use Save As.":"Este documento não está mais aberto. Abra novamente o arquivo ou use “Salvar como”.","Use Save As to create a UTF-8 copy of this file.":"Use “Salvar como” para criar uma cópia deste arquivo com codificação UTF-8.","This file uses mixed line endings. Use Save As to create a copy with consistent line endings.":"Este arquivo usa finais de linha diferentes. Use “Salvar como” para criar uma cópia com finais de linha uniformes.","Windows could not open the Save As dialog.":"Windows não pôde abrir a caixa de diálogo “Salvar como”.","The draft could not be encoded as UTF-8.":"O rascunho não pôde ser codificado como UTF-8.","Windows could not read the selected destination.":"Windows não conseguiu ler o destino selecionado.","The file changed on disk or is unavailable. Use Save As to keep your edits in a separate copy.":"O arquivo foi alterado no disco ou está indisponível. Use “Salvar como” para manter suas edições em uma cópia separada.","Windows could not save the file. Check that the file is writable, or use Save As.":"O Windows não conseguiu salvar o arquivo. Verifique se é possível gravar no arquivo ou use “Salvar como”.","Windows could not restore the original file during the save. The original is at {path}.":"Windows não pôde restaurar o arquivo original durante o salvamento. O original está em {path}.","The save request could not be completed.":"A solicitação de salvamento não pôde ser concluída.","Markdown Vision could not prepare its application files in your local app data folder.":"O Markdown Vision não conseguiu preparar seus arquivos na pasta local de dados do aplicativo.","Microsoft Edge WebView2 Runtime is required.":"O tempo de execução do Microsoft Edge WebView2 é necessário.","Markdown Vision could not start. {error}":"Markdown Vision não pôde ser iniciado. {error}","Unknown native method: {method}":"Método nativo desconhecido: {method}","Heading {level}":"Título {level}","Remove link":"Remover link","link text":"texto do link"}},
  "ru": {"searchText":"Найти в тексте","searchPanel":"Поиск в тексте","words":{"one":"{count} слово","few":"{count} слова","many":"{count} слов","other":"{count} слова"},"search":{"one":"{count} результат поиска","other":"{count} результатов поиска","few":"{count} результата поиска"},"sourceOnly":"Только в Markdown","visualOnly":"Только в визуальном редакторе","previousMatch":"Предыдущий результат поиска","nextMatch":"Следующий результат поиска","closeSearch":"Закрыть поиск","fixedFonts":"Доступные моноширинные шрифты: {count}","proportionalFonts":"Доступные пропорциональные шрифты: {count}","fontMatches":"Результаты поиска по запросу «{query}»: {count}","noFixedFonts":"Нет моноширинных шрифтов, соответствующих «{query}».","noProportionalFonts":"Нет пропорциональных шрифтов, соответствующих «{query}».","fontLoading":"Загрузка установленных шрифтов…","fontName":"Введите имя любого установленного шрифта.","position":"{current} из {total}","scopedPosition":"{current} из {total} · {scope}","settings":"Настройки","closeSettings":"Закрыть настройки","proportionalFont":"Пропорциональный шрифт","fixedFont":"Моноширинный шрифт","proportionalHint":"Введите имя шрифта или выберите установленный шрифт.","fixedHint":"Используется для кода и другого моноширинного текста.","textSize":"Размер текста","automaticTextSize":"Автоматический размер текста","automatic":"Автоматический","lineSpacing":"Межстрочный интервал","pageWidth":"Ограничение ширины страницы","automaticPageWidth":"Автоматическая ширина страницы","cursor":"Строка {line}, столбец {column}","saving":"Сохранение…","unsaved":"Не сохранено","saved":"Сохранено","sizePx":"{size} px","ui":{"The isolated Print renderer stopped unexpectedly. Your document remains open.":"Изолированный процесс подготовки печати неожиданно остановился. Документ остаётся открытым.","Markdown formatting":"Форматирование Markdown","Undo":"Отменить","Redo":"Повторить","Bold (Ctrl+B)":"Полужирный (Ctrl+B)","Bold":"Полужирный","Italic (Ctrl+I)":"Курсив (Ctrl+I)","Italic":"Курсив","Strikethrough":"Зачеркивание","Cycle heading level (H1–H6, then normal text)":"Поочерёдно менять уровень заголовка (H1–H6, затем обычный текст)","Cycle heading level":"Поочерёдно менять уровень заголовка","Bulleted list":"Маркированный список","Task list":"Список задач","Numbered list":"Нумерованный список","Quote":"Цитата","Inline code":"Встроенный код","Code block":"Кодовый блок","Link":"Ссылка","Insert table":"Вставить таблицу","Insert picture":"Вставить изображение","Superscript":"Надстрочный текст","Subscript":"Нижний индекс","Underline":"Подчёркивание","Spoiler":"Скрытый текст","Insert video":"Вставить видео","Highlight":"Выделить","Horizontal rule":"Горизонтальная линия","Note":"Примечание","Tip":"Совет","Important":"Важно","Warning":"Предупреждение","Caution":"Осторожно","Insert alert":"Вставить блок уведомления","Edit Markdown":"Редактировать Markdown","Return to reader":"Вернуться в режим чтения","New Markdown file (Ctrl+N)":"Новый файл Markdown (Ctrl+N)","New Markdown file":"Новый файл Markdown","Open Markdown file":"Открыть файл Markdown","Print (Ctrl+P)":"Распечатать (Ctrl+P)","Print document":"Распечатать документ","Switch to dark mode":"Переключиться в темный режим","Switch to light mode":"Переключиться на светлую тему","About Markdown Vision":"О Markdown Vision","Markdown editor":"Редактор Markdown","Editor view":"Вид редактора","Markdown":"Markdown","Markdown left, Visual right":"Markdown слева, визуальный редактор справа","Split ↔":"Разделить ↔","Visual above Markdown":"Визуальный редактор над Markdown","Split ↕":"Разделить ↕","Visual":"Визуальный","Save (Ctrl+S)":"Сохранить (Ctrl+S)","Save":"Сохранить","Save As (Ctrl+Shift+S)":"Сохранить как (Ctrl+Shift+S)","Save As…":"Сохранить как…","Markdown source":"Источник Markdown","Visual editor":"Визуальный редактор","Visual editing restriction":"Ограничение визуального редактирования","Edit in Markdown":"Редактировать в Markdown","Dismiss":"Закрыть уведомление","Markdown pane width":"Ширина панели Markdown","Visual pane height":"Высота визуальной панели","{percent}% Markdown":"{percent}% Markdown","{percent}% Visual":"{percent}% Визуальный","Save your changes?":"Сохранить изменения?","Save your current document before creating a new file.":"Сохраните текущий документ перед созданием нового файла.","Cancel":"Отмена","Discard changes":"Отбросить изменения","Could not save the draft. Your edits are still open.":"Не удалось сохранить черновик. Ваши изменения остались в редакторе.","Copy code":"Скопировать код","Code copied":"Код скопирован","Could not copy code":"Не удалось скопировать код","Code language":"Язык кода","No language":"Без языка","Automatic":"Автоматический","Could not open the print dialog.":"Не удалось открыть диалоговое окно печати.","{name} (part {part} of {count})":"{name} (часть {part} из {count})","Whole document as a PDF file":"Весь документ в файл PDF","Save as PDF":"Сохранить как PDF","Could not save the PDF file.":"Не удалось сохранить файл PDF.","Longer than {count} pages. Choose a shorter part, or save the whole document as a PDF file.":"Больше {count} страниц. Выберите часть покороче или сохраните весь документ в файл PDF.","Print":"Печать","What to print":"Что печатать","Whole document":"Весь документ","Current section":"Текущий раздел","From the current section through":"От текущего раздела до","Estimated pages: {count}":"Примерное число страниц: {count}","Finding sections…":"Поиск разделов…","Longer than {count} pages. Choose a shorter part.":"Больше {count} страниц. Выберите часть покороче.","From the current position":"С текущего места","As much as fits in {count} pages":"Сколько поместится на {count} страницах","Back to footnote reference":"Вернуться к ссылке на сноску","Loading document…":"Загрузка документа…","Formatting is disabled because Markdown structure is uncertain in this source range.":"Форматирование отключено, поскольку структура Markdown для этого диапазона исходного текста не определена.","Loading stopped. This preview is incomplete.":"Загрузка остановлена. Этот предварительный просмотр неполный.","Search could not be completed.":"Не удалось завершить поиск.","© 2026 Mark Lloyd":"© 2026 Mark Lloyd","GNU GPLv3 license":"Лицензия GNU GPLv3","Version {version}":"Версия {version}","Latest version: checking…":"Последняя версия: проверка…","Latest version: {version}":"Последняя версия: {version}","Latest compatible version: {version}":"Последняя совместимая версия: {version}","Update":"Обновить","Check for updates":"Проверьте наличие обновлений","Restart Markdown Vision":"Перезапустить Markdown Vision","Unsupported architecture":"Неподдерживаемая архитектура","Unsupported platform":"Неподдерживаемая платформа","Installer verification is unavailable":"Проверка установщика недоступна","Upgrade Markdown Vision":"Обновить Markdown Vision","Download macOS update":"Скачать обновление для macOS","Download Linux update":"Скачать обновление для Linux","Release check failed":"Не удалось проверить версию","Downloading and verifying the update. You may be asked to authenticate.":"Загрузка и проверка обновления. Вас могут попросить пройти аутентификацию.","Update installed. Restart to use the new version.":"Обновление установлено. Перезапустите приложение, чтобы использовать новую версию.","Update failed: {error}":"Обновление не выполнено: {error}","Would you like Markdown Vision to open Markdown files by default?":"Назначить Markdown Vision приложением по умолчанию для открытия файлов Markdown?","Could not set Markdown Vision as the default Markdown app.":"Не удалось назначить Markdown Vision приложением по умолчанию для Markdown.","Download and run the Markdown Vision installer? Save any open documents first. Setup may ask to close Markdown Vision.":"Скачать и запустить установщик Markdown Vision? Сначала сохраните все открытые документы. Программа установки может попросить закрыть Markdown Vision.","Downloading and verifying update…":"Загрузка и проверка обновления…","Installer started.":"Установщик запустился.","Could not download, verify, or start the installer. Please try again.":"Не удалось загрузить, проверить или запустить установщик. Пожалуйста, попробуйте еще раз.","Text":"Текст","Discard unsaved changes and restart?":"Отбросить несохранённые изменения и перезапустить?","Could not restart: {error}":"Не удалось перезапустить: {error}","Discard your unsaved changes and open another document?":"Отбросить несохранённые изменения и открыть другой документ?","Recover unsaved changes?":"Восстановить несохранённые изменения?","Markdown Vision closed before your changes to {name} were saved.":"Markdown Vision закрылся до сохранения ваших изменений в {name}.","Recover":"Восстановить","The unsaved changes could not be recovered.":"Не удалось восстановить несохранённые изменения.","The unsaved changes could not be recovered because the file changed after they were made.":"Не удалось восстановить несохранённые изменения, так как файл после них изменился.","The unsaved changes could not be recovered because the file could not be opened.":"Не удалось восстановить несохранённые изменения, так как файл не удалось открыть.","Go to JSON issue":"Перейти к проблеме в JSON","Format JSON":"Форматировать JSON","Valid JSON":"Корректный JSON","Invalid JSON at line {line}, column {column}.":"Некорректный JSON в строке {line}, столбце {column}.","Duplicate JSON key at line {line}, column {column}.":"Повторяющийся ключ JSON в строке {line}, столбце {column}.","JSON block is too large to check.":"Блок JSON слишком велик для проверки.","JSON block is too large to format.":"Блок JSON слишком велик для форматирования.","Update text":"Обновить текст","Keep unchanged":"Оставить без изменений","Previous section":"Предыдущий раздел","Next section":"Следующий раздел","{count} word":"слово {count}","{count} words":"Слова {count}","Approximate word count: {count}":"Примерное число слов: {count}","Line {line}, column {column}":"Строка {line}, столбец {column}","Untitled.md":"Без названия.md","Double-click or press Alt+Enter to edit this item":"Дважды щелкните или нажмите Alt+Enter, чтобы отредактировать этот элемент","Saving…":"Сохранение…","Unsaved":"Не сохранено","Saved":"Сохранено","Embedded content":"Встроенный контент","Edit table source":"Изменить источник таблицы","Select a cell to edit it or change the table. Press Alt+Enter while typing.":"Выберите ячейку, чтобы отредактировать ее или изменить таблицу. Нажмите Alt+Enter во время набора текста.","This block contains formatting that needs to be edited in Markdown.":"Этот блок содержит форматирование, которое необходимо отредактировать в Markdown.","Code contents":"Содержимое кода","Type directly to edit this indented code block.":"Вводите текст прямо в этом блоке кода с отступом, чтобы изменить его содержимое.","Type directly in the code block to edit its contents. Use Markdown to edit the lines that mark where it starts and ends.":"Вводите текст прямо в блоке кода, чтобы изменить его содержимое. Строки, обозначающие начало и конец блока, редактируйте в Markdown.","Use Edit item to change the text. To change the nesting, edit the list in Markdown.":"Чтобы изменить текст, выберите «Изменить элемент списка». Для изменения вложенности отредактируйте список в Markdown.","Use Edit item or the checkboxes to change this list.":"Чтобы изменить список, выберите «Изменить элемент списка» или воспользуйтесь флажками.","Edit list item text":"Редактировать текст элемента списка","Edit item text directly. Edit the list structure in Markdown.":"Редактируйте текст элемента напрямую. Отредактируйте структуру списка в Markdown.","Task":"Задача","Edit item":"Изменить элемент списка","List options":"Параметры списка","This table needs to be edited in Markdown.":"Эту таблицу необходимо отредактировать в Markdown.","Add text to this empty cell":"Добавьте текст в эту пустую ячейку","Edit this cell in Markdown":"Отредактируйте эту ячейку в Markdown","Edit table cell":"Редактировать ячейку таблицы","Select a cell to edit it. You can edit the underlying table in Markdown.":"Выберите ячейку, чтобы отредактировать ее. Вы можете редактировать базовую таблицу в Markdown.","This cell contains HTML. Edit this cell in Markdown.":"Эта ячейка содержит HTML. Отредактируйте эту ячейку в Markdown.","This cell uses Markdown references. Edit this cell in Markdown.":"В этой ячейке используются ссылки Markdown. Отредактируйте эту ячейку в Markdown.","Type to edit this cell. Press Alt+Enter for table options.":"Вводите текст, чтобы изменить эту ячейку. Нажмите Alt+Enter, чтобы просмотреть параметры таблицы.","Type directly in plain cells. Use table options or edit the Markdown for more complex content.":"Вводите текст прямо в ячейки, содержащие только обычный текст. Для более сложного содержимого используйте параметры таблицы или редактируйте Markdown.","Table options":"Параметры таблицы","Edit note":"Изменить сноску","Use Edit note to change supported footnote text.":"Чтобы изменить редактируемый текст сноски, выберите «Изменить сноску».","This layout uses HTML. Edit it in Markdown.":"В этом макете используется HTML. Отредактируйте его в Markdown.","Edit inline code":"Редактировать встроенный код","Edit list structure in Markdown":"Редактировать структуру списка в Markdown","Edit the plain list text directly. Edit the list structure in Markdown.":"Отредактируйте простой текст списка напрямую. Отредактируйте структуру списка в Markdown.","Edit code in table cell":"Изменить код в ячейке таблицы","Edit table cell text":"Редактировать текст ячейки таблицы","Edit preformatted text":"Редактировать предварительно отформатированный текст","Edit disclosure title":"Изменить заголовок раскрываемого раздела","Edit text":"Редактировать текст","Type in the cell text. Press Alt+Enter for cell options.":"Введите текст ячейки. Нажмите Alt+Enter, чтобы просмотреть параметры ячейки.","Edit the text directly. Edit the surrounding structure in Markdown.":"Отредактируйте текст напрямую. Отредактируйте окружающую структуру в Markdown.","Edit structure in Markdown":"Редактировать структуру в Markdown","Edit quoted text":"Редактировать цитируемый текст","Edit the plain text directly. Edit the quote structure in Markdown.":"Редактируйте обычный текст напрямую. Изменяйте структуру блока цитаты в Markdown.","Edit heading text":"Редактировать текст заголовка","Edit the heading text directly. Edit the heading style in Markdown.":"Отредактируйте текст заголовка напрямую. Отредактируйте стиль заголовка в Markdown.","Heading style":"Стиль заголовка","Edit this item in Markdown":"Отредактируйте этот элемент в Markdown","Markdown only":"Только в Markdown","Visual only":"Только в визуальном редакторе","Action":"Действие","Apply":"Применить","The Markdown changed. Reopen this editor to try again.":"Код Markdown изменился. Откройте этот редактор заново и повторите попытку.","Edit list item":"Изменить элемент списка","Item text (Markdown)":"Текст элемента (Markdown)","New item":"Новый элемент списка","Enter item text or choose Remove item.":"Введите текст или выберите «Удалить элемент списка».","Enter item text.":"Введите текст элемента.","Add item below":"Добавить элемент ниже","Remove item":"Удалить элемент списка","Remove image":"Удалить изображение","Indent under previous item":"Вложить в предыдущий пункт","Outdent item":"Уменьшить отступ элемента","This item has no parent to outdent from.":"У элемента нет родительского элемента, поэтому уменьшить отступ нельзя.","Heading":"Заголовок","Edit footnote":"Изменить сноску","Note text":"Текст сноски","Enter the note text on one line.":"Введите текст заметки в одну строку.","Cell text":"Текст ячейки","Add row below":"Добавить строку ниже","Add column after":"Добавить столбец после","New column":"Новый столбец","Remove row":"Удалить строку","Remove column":"Удалить столбец","Align column left":"Выровнять столбец по левому краю","Center column":"Выровнять содержимое столбца по центру","Align column right":"Выровнять столбец по правому краю","Cell text (Markdown)":"Текст ячейки (Markdown)","Close inline code before adding a line break.":"Закройте встроенный код перед добавлением разрыва строки.","This cell text would change the table structure. Add a space before the separator in Markdown.":"Этот текст ячейки изменит структуру таблицы. Добавьте пробел перед разделителем в Markdown.","Alt text":"Альтернативный текст","Link text (Markdown)":"Текст ссылки (Markdown)","Image URL":"URL-адрес изображения","Link URL":"URL-адрес ссылки","URL":"URL-адрес","Edit linked image":"Изменить связанное изображение","Edit image":"Редактировать изображение","Video URL":"URL видео","Invalid video URL.":"Недопустимый URL видео.","Watch on YouTube":"Смотреть на YouTube","Edit link":"Изменить ссылку","Enter text without a closing bracket.":"Введите текст без закрывающей скобки.","Enter an HTTP or HTTPS URL without spaces or parentheses.":"Введите URL-адрес HTTP или HTTPS без пробелов и круглых скобок.","Number of columns (2–8)":"Количество столбцов (2–8)","Header {number}":"Заголовок столбца {number}","Cell":"Ячейка","Open…":"Открыть…","New":"Новый","Print…":"Распечатать…","Close":"Закрыть","File":"Файл","About Markdown Vision…":"О Markdown Vision…","Quit Markdown Vision":"Выйти из Markdown Vision","Quit":"Выход","Help":"Справка","Could not enumerate system fonts":"Не удалось перечислить системные шрифты","No system fonts found":"Системные шрифты не найдены","Could not open document":"Не удалось открыть документ","The document could not be opened. Your current changes are still available. {message}":"Документ не удалось открыть. Текущие изменения все еще доступны. {message}","Discard your unsaved changes and close Markdown Vision?":"Отбросить несохранённые изменения и закрыть Markdown Vision?","Discard your unsaved changes and quit Markdown Vision?":"Отбросить несохранённые изменения и выйти из Markdown Vision?","Unknown confirmation request":"Неизвестный запрос подтверждения","Keep editing":"Продолжить редактирование","Discard":"Отбросить","Unsaved changes":"Несохранённые изменения","The document is no longer open. Use Save As.":"Документ больше не открыт. Используйте «Сохранить как».","This file has mixed line endings or invalid UTF-8. Use Save As.":"Этот файл имеет смешанные окончания строк или неверный UTF-8. Используйте «Сохранить как».","Saving through a symbolic link is not supported. Use Save As.":"Сохранение через символическую ссылку не поддерживается. Используйте «Сохранить как».","Invalid destination":"Неверный пункт назначения","The destination changed on disk. Use Save As to preserve your edits.":"Файл назначения изменился на диске. Используйте «Сохранить как», чтобы сохранить изменения.","The update process failed.":"Процесс обновления не удался.","Could not restore the open document.":"Не удалось восстановить открытый документ.","Could not restart Markdown Vision.":"Не удалось перезапустить Markdown Vision.","Restart is not available on this platform.":"Перезапуск недоступен на этой платформе.","The update information is invalid.":"Информация об обновлении недействительна.","Automatic updates require an installed DEB or RPM package.":"Для автоматических обновлений требуется установленный пакет DEB или RPM.","This architecture is not supported.":"Эта архитектура не поддерживается.","Could not identify the Linux distribution.":"Не удалось идентифицировать дистрибутив Linux.","The RPM package manager is unavailable.":"Менеджер пакетов RPM недоступен.","Markdown Vision is not installed as a compatible RPM package.":"Markdown Vision не установлен как совместимый пакет RPM.","This update is not newer than the installed package.":"Это обновление не новее установленного пакета.","The Debian package manager is unavailable.":"Менеджер пакетов Debian недоступен.","Markdown Vision is not installed as a DEB package.":"Markdown Vision не установлен как пакет DEB.","Could not determine the installed version.":"Не удалось определить установленную версию.","Could not compare package versions.":"Не удалось сравнить версии пакетов.","Could not create a temporary download folder.":"Не удалось создать временную папку загрузки.","Could not start the download.":"Не удалось начать загрузку.","The update could not be downloaded.":"Обновление не удалось загрузить.","Could not verify the update.":"Не удалось проверить обновление.","The downloaded update failed verification.":"Загруженное обновление не прошло проверку.","Could not inspect the update package.":"Не удалось проверить пакет обновления.","The downloaded package has unexpected metadata.":"Загруженный пакет содержит неожиданные метаданные.","Version":"Версия","Could not start the system installer.":"Не удалось запустить установщик системы.","Installation was cancelled or failed. Please try again.":"Установка была отменена или не удалась. Пожалуйста, попробуйте еще раз.","Could not verify the installed update.":"Не удалось проверить установленное обновление.","The installer did not update Markdown Vision to the expected version.":"Установщик не обновил Markdown Vision до ожидаемой версии.","Automatic DEB updates are only available on Linux.":"Автоматические обновления DEB доступны только на Linux.","Markdown Vision Native":"Markdown Vision Native","Markdown Vision could not read this file.":"Markdown Vision не смог прочитать этот файл.","Markdown files":"Файлы Markdown","Text files":"Текстовые файлы","All files":"Все файлы","Save Markdown file":"Сохранить файл Markdown","This document is no longer open. Reopen the file or use Save As.":"Этот документ больше не открыт. Откройте файл повторно или используйте «Сохранить как».","Use Save As to create a UTF-8 copy of this file.":"Используйте «Сохранить как», чтобы создать копию этого файла в кодировке UTF-8.","This file uses mixed line endings. Use Save As to create a copy with consistent line endings.":"В этом файле используются смешанные окончания строк. Используйте «Сохранить как», чтобы создать копию с одинаковыми окончаниями строк.","Windows could not open the Save As dialog.":"Windows не удалось открыть диалоговое окно «Сохранить как».","The draft could not be encoded as UTF-8.":"Черновик не удалось закодировать как UTF-8.","Windows could not read the selected destination.":"Windows не удалось прочитать выбранное место назначения.","The file changed on disk or is unavailable. Use Save As to keep your edits in a separate copy.":"Файл изменён на диске или недоступен. Используйте «Сохранить как», чтобы сохранить изменения в отдельной копии.","Windows could not save the file. Check that the file is writable, or use Save As.":"Windows не удалось сохранить файл. Убедитесь, что файл доступен для записи, или используйте «Сохранить как».","Windows could not restore the original file during the save. The original is at {path}.":"Windows не смог восстановить исходный файл во время сохранения. Оригинал находится по адресу {path}.","The save request could not be completed.":"Запрос на сохранение не удалось выполнить.","Markdown Vision could not prepare its application files in your local app data folder.":"Markdown Vision не удалось подготовить файлы приложения в локальной папке данных приложения.","Microsoft Edge WebView2 Runtime is required.":"Требуется среда выполнения Microsoft Edge WebView2.","Markdown Vision could not start. {error}":"Markdown Vision не удалось запустить. {error}","Unknown native method: {method}":"Неизвестный собственный метод: {method}","Heading {level}":"Заголовок {level}","Remove link":"Удалить ссылку","link text":"текст ссылки"}},
  "es": {"searchText":"Buscar en el texto","searchPanel":"Búsqueda en el texto","words":{"one":"{count} palabra","other":"{count} palabras"},"search":{"one":"{count} resultado de búsqueda","other":"{count} resultados de búsqueda"},"sourceOnly":"Solo en Markdown","visualOnly":"Solo en el editor visual","previousMatch":"Resultado anterior","nextMatch":"Resultado siguiente","closeSearch":"Cerrar búsqueda","fixedFonts":"Fuentes monoespaciadas disponibles: {count}","proportionalFonts":"Fuentes proporcionales disponibles: {count}","fontMatches":"Resultados de búsqueda para «{query}»: {count}","noFixedFonts":"Ninguna fuente monoespaciada coincide con «{query}».","noProportionalFonts":"Ninguna fuente proporcional coincide con «{query}».","fontLoading":"Cargando fuentes instaladas…","fontName":"Escriba el nombre de cualquier fuente instalada.","position":"{current} de {total}","scopedPosition":"{current} de {total} · {scope}","settings":"Configuración","closeSettings":"Cerrar configuración","proportionalFont":"Fuente proporcional","fixedFont":"Fuente monoespaciada","proportionalHint":"Escriba un nombre de fuente o elija una fuente instalada.","fixedHint":"Se utiliza para código y otro texto monoespaciado.","textSize":"Tamaño del texto","automaticTextSize":"Tamaño de texto automático","automatic":"Automático","lineSpacing":"Interlineado","pageWidth":"Límite de ancho de página","automaticPageWidth":"Ancho de página automático","cursor":"Línea {line}, columna {column}","saving":"Guardando…","unsaved":"No guardado","saved":"Guardado","sizePx":"{size} píxeles","ui":{"The isolated Print renderer stopped unexpectedly. Your document remains open.":"El renderizador de impresión aislado se detuvo inesperadamente. El documento sigue abierto.","Markdown formatting":"Formato Markdown","Undo":"Deshacer","Redo":"Rehacer","Bold (Ctrl+B)":"Negrita (Ctrl+B)","Bold":"Negrita","Italic (Ctrl+I)":"Cursiva (Ctrl+I)","Italic":"Cursiva","Strikethrough":"Tachado","Cycle heading level (H1–H6, then normal text)":"Recorrer los niveles de encabezado (H1–H6 y, después, texto normal)","Cycle heading level":"Recorrer los niveles de encabezado","Bulleted list":"Lista con viñetas","Task list":"Lista de tareas","Numbered list":"Lista numerada","Quote":"Cita","Inline code":"Código en línea","Code block":"Bloque de código","Link":"Enlace","Insert table":"Insertar tabla","Insert picture":"Insertar imagen","Superscript":"Superíndice","Subscript":"Subíndice","Underline":"Subrayado","Spoiler":"Texto oculto","Insert video":"Insertar vídeo","Highlight":"Resaltar","Horizontal rule":"Línea horizontal","Note":"Nota","Tip":"Consejo","Important":"Importante","Warning":"Advertencia","Caution":"Precaución","Insert alert":"Insertar aviso","Edit Markdown":"Editar Markdown","Return to reader":"Volver a la vista de lectura","New Markdown file (Ctrl+N)":"Nuevo archivo Markdown (Ctrl+N)","New Markdown file":"Nuevo archivo Markdown","Open Markdown file":"Abrir archivo Markdown","Print (Ctrl+P)":"Imprimir (Ctrl+P)","Print document":"Imprimir documento","Switch to dark mode":"Cambiar al modo oscuro","Switch to light mode":"Cambiar al modo claro","About Markdown Vision":"Acerca de Markdown Vision","Markdown editor":"Editor Markdown","Editor view":"Vista del editor","Markdown":"Markdown","Markdown left, Visual right":"Markdown a la izquierda, editor visual a la derecha","Split ↔":"Dividir ↔","Visual above Markdown":"Editor visual encima de Markdown","Split ↕":"Dividir ↕","Visual":"Visual","Save (Ctrl+S)":"Guardar (Ctrl+S)","Save":"Guardar","Save As (Ctrl+Shift+S)":"Guardar como (Ctrl+Shift+S)","Save As…":"Guardar como…","Markdown source":"Código Markdown","Visual editor":"Editor visual","Visual editing restriction":"Restricción de edición visual","Edit in Markdown":"Editar en Markdown","Dismiss":"Cerrar aviso","Markdown pane width":"Ancho del panel de Markdown","Visual pane height":"Altura del panel visual","{percent}% Markdown":"{percent}% Markdown","{percent}% Visual":"{percent}% visual","Save your changes?":"¿Guardar los cambios?","Save your current document before creating a new file.":"Guarde su documento actual antes de crear un nuevo archivo.","Cancel":"Cancelar","Discard changes":"Descartar cambios","Could not save the draft. Your edits are still open.":"No se pudo guardar el borrador. Sus cambios siguen en el editor.","Copy code":"Copiar código","Code copied":"Código copiado","Could not copy code":"No se pudo copiar el código","Code language":"Lenguaje del código","No language":"Sin lenguaje","Automatic":"Automático","Could not open the print dialog.":"No se pudo abrir el cuadro de diálogo de impresión.","{name} (part {part} of {count})":"{name} (parte {part} de {count})","Whole document as a PDF file":"Todo el documento como archivo PDF","Save as PDF":"Guardar como PDF","Could not save the PDF file.":"No se pudo guardar el archivo PDF.","Longer than {count} pages. Choose a shorter part, or save the whole document as a PDF file.":"Más de {count} páginas. Elija una parte más corta o guarde todo el documento como archivo PDF.","Print":"Imprimir","What to print":"Qué imprimir","Whole document":"Todo el documento","Current section":"Sección actual","From the current section through":"Desde la sección actual hasta","Estimated pages: {count}":"Páginas estimadas: {count}","Finding sections…":"Buscando secciones…","Longer than {count} pages. Choose a shorter part.":"Más de {count} páginas. Elija una parte más corta.","From the current position":"Desde la posición actual","As much as fits in {count} pages":"Lo que quepa en {count} páginas","Back to footnote reference":"Volver a la referencia de la nota al pie","Loading document…":"Cargando documento…","Formatting is disabled because Markdown structure is uncertain in this source range.":"El formato está desactivado porque la estructura Markdown de este intervalo de origen es incierta.","Loading stopped. This preview is incomplete.":"La carga se detuvo. Esta vista previa está incompleta.","Search could not be completed.":"No se pudo completar la búsqueda.","© 2026 Mark Lloyd":"© 2026 Mark Lloyd","GNU GPLv3 license":"Licencia GNU GPLv3","Version {version}":"Versión {version}","Latest version: checking…":"Última versión: comprobando…","Latest version: {version}":"Última versión: {version}","Latest compatible version: {version}":"Última versión compatible: {version}","Update":"Actualizar","Check for updates":"Buscar actualizaciones","Restart Markdown Vision":"Reiniciar Markdown Vision","Unsupported architecture":"Arquitectura no compatible","Unsupported platform":"Plataforma no compatible","Installer verification is unavailable":"La verificación del instalador no está disponible","Upgrade Markdown Vision":"Actualizar Markdown Vision","Download macOS update":"Descargar la actualización para macOS","Download Linux update":"Descargar la actualización para Linux","Release check failed":"No se pudo comprobar la versión","Downloading and verifying the update. You may be asked to authenticate.":"Descargando y verificando la actualización. Es posible que se le solicite que se autentique.","Update installed. Restart to use the new version.":"Actualización instalada. Reinicie para usar la nueva versión.","Update failed: {error}":"Error en la actualización: {error}","Would you like Markdown Vision to open Markdown files by default?":"¿Quieres establecer Markdown Vision como aplicación predeterminada para abrir archivos Markdown?","Could not set Markdown Vision as the default Markdown app.":"No se pudo establecer Markdown Vision como la aplicación predeterminada para Markdown.","Download and run the Markdown Vision installer? Save any open documents first. Setup may ask to close Markdown Vision.":"¿Descargar y ejecutar el instalador de Markdown Vision? Guarde primero los documentos abiertos. Es posible que el instalador le pida cerrar Markdown Vision.","Downloading and verifying update…":"Descargando y verificando la actualización…","Installer started.":"Se inició el instalador.","Could not download, verify, or start the installer. Please try again.":"No se pudo descargar, verificar o iniciar el instalador. Inténtelo de nuevo.","Text":"Texto","Discard unsaved changes and restart?":"¿Descartar los cambios no guardados y reiniciar?","Could not restart: {error}":"No se pudo reiniciar: {error}","Discard your unsaved changes and open another document?":"¿Descartar los cambios no guardados y abrir otro documento?","Recover unsaved changes?":"¿Recuperar los cambios sin guardar?","Markdown Vision closed before your changes to {name} were saved.":"Markdown Vision se cerró antes de guardar los cambios en {name}.","Recover":"Recuperar","The unsaved changes could not be recovered.":"No se pudieron recuperar los cambios sin guardar.","The unsaved changes could not be recovered because the file changed after they were made.":"No se pudieron recuperar los cambios sin guardar porque el archivo cambió después.","The unsaved changes could not be recovered because the file could not be opened.":"No se pudieron recuperar los cambios sin guardar porque no se pudo abrir el archivo.","Go to JSON issue":"Ir al problema de JSON","Format JSON":"Formatear JSON","Valid JSON":"JSON válido","Invalid JSON at line {line}, column {column}.":"JSON no válido en la línea {line}, columna {column}.","Duplicate JSON key at line {line}, column {column}.":"Clave JSON duplicada en la línea {line}, columna {column}.","JSON block is too large to check.":"El bloque JSON es demasiado grande para comprobarlo.","JSON block is too large to format.":"El bloque JSON es demasiado grande para formatearlo.","Update text":"Actualizar texto","Keep unchanged":"Mantener sin cambios","Previous section":"Sección anterior","Next section":"Sección siguiente","{count} word":"{count} palabra","{count} words":"{count} palabras","Approximate word count: {count}":"Número aproximado de palabras: {count}","Line {line}, column {column}":"Línea {line}, columna {column}","Untitled.md":"Sin título.md","Double-click or press Alt+Enter to edit this item":"Haga doble clic o presione Alt+Enter para editar este elemento","Saving…":"Guardando…","Unsaved":"No guardado","Saved":"Guardado","Embedded content":"Contenido incrustado","Edit table source":"Editar código fuente de la tabla","Select a cell to edit it or change the table. Press Alt+Enter while typing.":"Seleccione una celda para editarla o cambiar la tabla. Presione Alt+Enter mientras escribe.","This block contains formatting that needs to be edited in Markdown.":"Este bloque contiene formato que debe editarse en Markdown.","Code contents":"Contenido del código","Type directly to edit this indented code block.":"Escriba directamente en este bloque de código con sangría para editarlo.","Type directly in the code block to edit its contents. Use Markdown to edit the lines that mark where it starts and ends.":"Escriba directamente en el bloque de código para editar su contenido. Utilice Markdown para editar las líneas que marcan dónde comienza y termina.","Use Edit item to change the text. To change the nesting, edit the list in Markdown.":"Use «Editar elemento de la lista» para cambiar el texto. Para cambiar el nivel de anidamiento, edite la lista en Markdown.","Use Edit item or the checkboxes to change this list.":"Use «Editar elemento de la lista» o las casillas para cambiar esta lista.","Edit list item text":"Editar texto del elemento de la lista","Edit item text directly. Edit the list structure in Markdown.":"Edite el texto del elemento directamente. Edite la estructura de la lista en Markdown.","Task":"Tarea","Edit item":"Editar elemento de la lista","List options":"Opciones de lista","This table needs to be edited in Markdown.":"Esta tabla debe editarse en Markdown.","Add text to this empty cell":"Agregar texto a esta celda vacía","Edit this cell in Markdown":"Edite esta celda en Markdown","Edit table cell":"Editar celda de tabla","Select a cell to edit it. You can edit the underlying table in Markdown.":"Seleccione una celda para editarla. Puede editar la tabla subyacente en Markdown.","This cell contains HTML. Edit this cell in Markdown.":"Esta celda contiene HTML. Edite esta celda en Markdown.","This cell uses Markdown references. Edit this cell in Markdown.":"Esta celda utiliza referencias Markdown. Edite esta celda en Markdown.","Type to edit this cell. Press Alt+Enter for table options.":"Escriba para editar esta celda. Presione Alt+Enter para ver las opciones de la tabla.","Type directly in plain cells. Use table options or edit the Markdown for more complex content.":"Escriba directamente en las celdas con texto sin formato. Para contenido más complejo, use las opciones de la tabla o edite el Markdown.","Table options":"Opciones de tabla","Edit note":"Editar nota","Use Edit note to change supported footnote text.":"Use «Editar nota» para cambiar el texto editable de la nota al pie.","This layout uses HTML. Edit it in Markdown.":"Este diseño utiliza HTML. Edítelo en Markdown.","Edit inline code":"Editar código en línea","Edit list structure in Markdown":"Editar estructura de lista en Markdown","Edit the plain list text directly. Edit the list structure in Markdown.":"Edite directamente el texto de la lista. Para cambiar su estructura, edite el Markdown.","Edit code in table cell":"Editar código en la celda de la tabla","Edit table cell text":"Editar texto de celda de tabla","Edit preformatted text":"Editar texto preformateado","Edit disclosure title":"Editar el título de la sección desplegable","Edit text":"Editar texto","Type in the cell text. Press Alt+Enter for cell options.":"Escriba el texto de la celda. Presione Alt+Enter para ver las opciones de celda.","Edit the text directly. Edit the surrounding structure in Markdown.":"Edite el texto directamente. Edite la estructura circundante en Markdown.","Edit structure in Markdown":"Editar estructura en Markdown","Edit quoted text":"Editar texto citado","Edit the plain text directly. Edit the quote structure in Markdown.":"Edite el texto sin formato directamente. Edite la estructura del bloque de cita en Markdown.","Edit heading text":"Editar texto del encabezado","Edit the heading text directly. Edit the heading style in Markdown.":"Edite el texto del encabezado directamente. Edite el estilo del encabezado en Markdown.","Heading style":"Estilo de encabezado","Edit this item in Markdown":"Editar este elemento en Markdown","Markdown only":"Solo en Markdown","Visual only":"Solo en el editor visual","Action":"Acción","Apply":"Aplicar","The Markdown changed. Reopen this editor to try again.":"El Markdown cambió. Vuelva a abrir este editor para intentarlo de nuevo.","Edit list item":"Editar elemento de la lista","Item text (Markdown)":"Texto del elemento (Markdown)","New item":"Nuevo elemento de lista","Enter item text or choose Remove item.":"Escriba el texto del elemento o elija Eliminar elemento.","Enter item text.":"Escriba el texto del elemento.","Add item below":"Agregar elemento a continuación","Remove item":"Eliminar elemento","Remove image":"Quitar imagen","Indent under previous item":"Aumentar sangría bajo el elemento anterior","Outdent item":"Reducir la sangría del elemento","This item has no parent to outdent from.":"Este elemento no tiene ningún elemento principal del que se pueda quitar la sangría.","Heading":"Encabezado","Edit footnote":"Editar nota al pie","Note text":"Texto de la nota al pie","Enter the note text on one line.":"Escriba el texto de la nota en una línea.","Cell text":"Texto de celda","Add row below":"Agregar fila a continuación","Add column after":"Agregar columna después","New column":"Nueva columna","Remove row":"Quitar fila","Remove column":"Quitar columna","Align column left":"Alinear columna a la izquierda","Center column":"Centrar el contenido de la columna","Align column right":"Alinear columna a la derecha","Cell text (Markdown)":"Texto de celda (Markdown)","Close inline code before adding a line break.":"Cierre el código en línea antes de agregar un salto de línea.","This cell text would change the table structure. Add a space before the separator in Markdown.":"Este texto de celda cambiaría la estructura de la tabla. Agregue un espacio antes del separador en Markdown.","Alt text":"Texto alternativo","Link text (Markdown)":"Texto del enlace (Markdown)","Image URL":"URL de la imagen","Link URL":"URL del enlace","URL":"URL","Edit linked image":"Editar imagen vinculada","Edit image":"Editar imagen","Video URL":"URL del vídeo","Invalid video URL.":"La URL del vídeo no es válida.","Watch on YouTube":"Ver en YouTube","Edit link":"Editar enlace","Enter text without a closing bracket.":"Escriba texto sin corchetes de cierre.","Enter an HTTP or HTTPS URL without spaces or parentheses.":"Escriba una URL HTTP o HTTPS sin espacios ni paréntesis.","Number of columns (2–8)":"Número de columnas (2 a 8)","Header {number}":"Encabezado de columna {number}","Cell":"Celda","Open…":"Abrir…","New":"Nuevo","Print…":"Imprimir…","Close":"Cerrar","File":"Archivo","About Markdown Vision…":"Acerca de Markdown Vision…","Quit Markdown Vision":"Salir de Markdown Vision","Quit":"Salir","Help":"Ayuda","Could not enumerate system fonts":"No se pudieron enumerar las fuentes del sistema","No system fonts found":"No se encontraron fuentes del sistema","Could not open document":"No se pudo abrir el documento","The document could not be opened. Your current changes are still available. {message}":"No se pudo abrir el documento. Sus cambios actuales todavía están disponibles. {message}","Discard your unsaved changes and close Markdown Vision?":"¿Descartar los cambios no guardados y cerrar Markdown Vision?","Discard your unsaved changes and quit Markdown Vision?":"¿Descartar los cambios no guardados y salir de Markdown Vision?","Unknown confirmation request":"Solicitud de confirmación desconocida","Keep editing":"Seguir editando","Discard":"Descartar","Unsaved changes":"Cambios no guardados","The document is no longer open. Use Save As.":"El documento ya no está abierto. Utilice «Guardar como».","This file has mixed line endings or invalid UTF-8. Use Save As.":"Este archivo contiene distintos finales de línea o una codificación UTF-8 no válida. Utilice «Guardar como».","Saving through a symbolic link is not supported. Use Save As.":"No se admite guardar a través de un enlace simbólico. Utilice «Guardar como».","Invalid destination":"Destino no válido","The destination changed on disk. Use Save As to preserve your edits.":"El archivo de destino cambió en el disco. Utilice «Guardar como» para conservar sus cambios.","The update process failed.":"El proceso de actualización falló.","Could not restore the open document.":"No se pudo restaurar el documento abierto.","Could not restart Markdown Vision.":"No se pudo reiniciar Markdown Vision.","Restart is not available on this platform.":"El reinicio no está disponible en esta plataforma.","The update information is invalid.":"La información de actualización no es válida.","Automatic updates require an installed DEB or RPM package.":"Las actualizaciones automáticas requieren un paquete DEB o RPM instalado.","This architecture is not supported.":"Esta arquitectura no es compatible.","Could not identify the Linux distribution.":"No se pudo identificar la distribución Linux.","The RPM package manager is unavailable.":"El administrador de paquetes RPM no está disponible.","Markdown Vision is not installed as a compatible RPM package.":"Markdown Vision no está instalado como un paquete RPM compatible.","This update is not newer than the installed package.":"Esta actualización no es más nueva que el paquete instalado.","The Debian package manager is unavailable.":"El administrador de paquetes de Debian no está disponible.","Markdown Vision is not installed as a DEB package.":"Markdown Vision no está instalado como un paquete DEB.","Could not determine the installed version.":"No se pudo determinar la versión instalada.","Could not compare package versions.":"No se pudieron comparar las versiones del paquete.","Could not create a temporary download folder.":"No se pudo crear una carpeta de descarga temporal.","Could not start the download.":"No se pudo iniciar la descarga.","The update could not be downloaded.":"No se pudo descargar la actualización.","Could not verify the update.":"No se pudo verificar la actualización.","The downloaded update failed verification.":"La actualización descargada falló en la verificación.","Could not inspect the update package.":"No se pudo inspeccionar el paquete de actualización.","The downloaded package has unexpected metadata.":"El paquete descargado tiene metadatos inesperados.","Version":"Versión","Could not start the system installer.":"No se pudo iniciar el instalador del sistema.","Installation was cancelled or failed. Please try again.":"La instalación se canceló o falló. Inténtelo de nuevo.","Could not verify the installed update.":"No se pudo verificar la actualización instalada.","The installer did not update Markdown Vision to the expected version.":"El instalador no actualizó Markdown Vision a la versión esperada.","Automatic DEB updates are only available on Linux.":"Las actualizaciones automáticas de DEB solo están disponibles en Linux.","Markdown Vision Native":"Markdown Vision Native","Markdown Vision could not read this file.":"Markdown Vision no pudo leer este archivo.","Markdown files":"Archivos Markdown","Text files":"Archivos de texto","All files":"Todos los archivos","Save Markdown file":"Guardar archivo Markdown","This document is no longer open. Reopen the file or use Save As.":"Este documento ya no está abierto. Vuelva a abrir el archivo o utilice «Guardar como».","Use Save As to create a UTF-8 copy of this file.":"Utilice «Guardar como» para crear una copia UTF-8 de este archivo.","This file uses mixed line endings. Use Save As to create a copy with consistent line endings.":"Este archivo utiliza distintos finales de línea. Utilice «Guardar como» para crear una copia con finales de línea uniformes.","Windows could not open the Save As dialog.":"Windows no pudo abrir el cuadro de diálogo «Guardar como».","The draft could not be encoded as UTF-8.":"El borrador no se pudo codificar como UTF-8.","Windows could not read the selected destination.":"Windows no pudo leer el destino seleccionado.","The file changed on disk or is unavailable. Use Save As to keep your edits in a separate copy.":"El archivo cambió en el disco o no está disponible. Utilice «Guardar como» para mantener sus ediciones en una copia separada.","Windows could not save the file. Check that the file is writable, or use Save As.":"Windows no pudo guardar el archivo. Compruebe que se pueda escribir en él o utilice «Guardar como».","Windows could not restore the original file during the save. The original is at {path}.":"Windows no pudo restaurar el archivo original durante el guardado. El original está en {path}.","The save request could not be completed.":"No se pudo completar la solicitud de guardado.","Markdown Vision could not prepare its application files in your local app data folder.":"Markdown Vision no pudo preparar los archivos de la aplicación en la carpeta local de datos de aplicaciones de Windows.","Microsoft Edge WebView2 Runtime is required.":"Se requiere el entorno de ejecución de Microsoft Edge WebView2.","Markdown Vision could not start. {error}":"Markdown Vision no pudo iniciarse. {error}","Unknown native method: {method}":"Método nativo desconocido: {method}","Heading {level}":"Encabezado {level}","Remove link":"Quitar enlace","link text":"texto del enlace"}},
  "sv": {"searchText":"Sök i texten","searchPanel":"Textsökning","words":"{count} ord","search":"{count} sökresultat","sourceOnly":"Endast Markdown","visualOnly":"Endast i den visuella redigeraren","previousMatch":"Föregående sökresultat","nextMatch":"Nästa sökresultat","closeSearch":"Stäng sökning","fixedFonts":"Tillgängliga teckensnitt med fast bredd: {count}","proportionalFonts":"Tillgängliga teckensnitt med variabel bredd: {count}","fontMatches":"Sökresultat för ”{query}”: {count}","noFixedFonts":"Inga teckensnitt med fast bredd matchar ”{query}”.","noProportionalFonts":"Inga teckensnitt med variabel bredd matchar ”{query}”.","fontLoading":"Laddar installerade teckensnitt…","fontName":"Ange namnet på valfritt installerat teckensnitt.","position":"{current} av {total}","scopedPosition":"{current} av {total} · {scope}","settings":"Inställningar","closeSettings":"Stäng inställningarna","proportionalFont":"Teckensnitt med variabel bredd","fixedFont":"Teckensnitt med fast bredd","proportionalHint":"Skriv ett teckensnittsnamn eller välj ett installerat teckensnitt.","fixedHint":"Används för kod och annan text med fast teckenbredd.","textSize":"Textstorlek","automaticTextSize":"Automatisk textstorlek","automatic":"Automatisk","lineSpacing":"Radavstånd","pageWidth":"Sidbreddgräns","automaticPageWidth":"Automatisk sidbredd","cursor":"Rad {line}, kolumn {column}","saving":"Sparar…","unsaved":"Ej sparad","saved":"Sparad","sizePx":"{size} px","ui":{"The isolated Print renderer stopped unexpectedly. Your document remains open.":"Den isolerade utskriftsrenderaren stoppades oväntat. Dokumentet är fortfarande öppet.","Markdown formatting":"Markdown-formatering","Undo":"Ångra","Redo":"Gör om","Bold (Ctrl+B)":"Fetstil (Ctrl+B)","Bold":"Fetstil","Italic (Ctrl+I)":"Kursiv (Ctrl+I)","Italic":"Kursiv","Strikethrough":"Genomstruken","Cycle heading level (H1–H6, then normal text)":"Växla mellan rubriknivåer (H1–H6, därefter brödtext)","Cycle heading level":"Växla mellan rubriknivåer","Bulleted list":"Punktlista","Task list":"Uppgiftslista","Numbered list":"Numrerad lista","Quote":"Citat","Inline code":"Kod i löptext","Code block":"Kodblock","Link":"Länk","Insert table":"Sätt in tabell","Insert picture":"Infoga bild","Superscript":"Upphöjd text","Subscript":"Nedsänkt","Underline":"Understruken","Spoiler":"Dold text","Insert video":"Infoga video","Highlight":"Markera","Horizontal rule":"Horisontell linje","Note":"Anmärkning","Tip":"Råd","Important":"Viktigt","Warning":"Varning","Caution":"Försiktighet","Insert alert":"Infoga meddelande","Edit Markdown":"Redigera Markdown","Return to reader":"Tillbaka till läsvyn","New Markdown file (Ctrl+N)":"Ny Markdown-fil (Ctrl+N)","New Markdown file":"Ny Markdown-fil","Open Markdown file":"Öppna Markdown-fil","Print (Ctrl+P)":"Skriv ut (Ctrl+P)","Print document":"Skriv ut dokument","Switch to dark mode":"Växla till mörkt läge","Switch to light mode":"Byt till ljust läge","About Markdown Vision":"Om Markdown Vision","Markdown editor":"Markdown-redigerare","Editor view":"Redigeringsvy","Markdown":"Markdown","Markdown left, Visual right":"Markdown till vänster, visuell redigerare till höger","Split ↔":"Dela ↔","Visual above Markdown":"Visuell redigerare ovanför Markdown","Split ↕":"Dela ↕","Visual":"Visuell","Save (Ctrl+S)":"Spara (Ctrl+S)","Save":"Spara","Save As (Ctrl+Shift+S)":"Spara som (Ctrl+Shift+S)","Save As…":"Spara som…","Markdown source":"Markdown-källtext","Visual editor":"Visuell redigerare","Visual editing restriction":"Visuell redigeringsbegränsning","Edit in Markdown":"Redigera i Markdown","Dismiss":"Stäng meddelandet","Markdown pane width":"Markdown-panelens bredd","Visual pane height":"Den visuella panelens höjd","{percent}% Markdown":"{percent} % Markdown","{percent}% Visual":"{percent} % Visuell","Save your changes?":"Spara dina ändringar?","Save your current document before creating a new file.":"Spara ditt nuvarande dokument innan du skapar en ny fil.","Cancel":"Avbryt","Discard changes":"Släng ändringar","Could not save the draft. Your edits are still open.":"Det gick inte att spara utkastet. Dina ändringar finns kvar i redigeraren.","Copy code":"Kopiera kod","Code copied":"Koden kopierad","Could not copy code":"Det gick inte att kopiera koden","Code language":"Kodspråk","No language":"Inget språk","Automatic":"Automatisk","Could not open the print dialog.":"Det gick inte att öppna utskriftsdialogrutan.","{name} (part {part} of {count})":"{name} (del {part} av {count})","Whole document as a PDF file":"Hela dokumentet som PDF-fil","Save as PDF":"Spara som PDF","Could not save the PDF file.":"Det gick inte att spara PDF-filen.","Longer than {count} pages. Choose a shorter part, or save the whole document as a PDF file.":"Längre än {count} sidor. Välj en kortare del eller spara hela dokumentet som PDF-fil.","Print":"Skriv ut","What to print":"Vad som ska skrivas ut","Whole document":"Hela dokumentet","Current section":"Aktuellt avsnitt","From the current section through":"Från det aktuella avsnittet till och med","Estimated pages: {count}":"Uppskattat antal sidor: {count}","Finding sections…":"Söker efter avsnitt…","Longer than {count} pages. Choose a shorter part.":"Längre än {count} sidor. Välj en kortare del.","From the current position":"Från den aktuella positionen","As much as fits in {count} pages":"Så mycket som får plats på {count} sidor","Back to footnote reference":"Tillbaka till fotnotshänvisningen","Loading document…":"Läser in dokumentet…","Formatting is disabled because Markdown structure is uncertain in this source range.":"Formatering är inaktiverad eftersom Markdown-strukturen för det här källområdet är osäker.","Loading stopped. This preview is incomplete.":"Inläsningen har stoppats. Förhandsvisningen är ofullständig.","Search could not be completed.":"Sökningen kunde inte slutföras.","© 2026 Mark Lloyd":"© 2026 Mark Lloyd","GNU GPLv3 license":"GNU GPLv3-licens","Version {version}":"Version {version}","Latest version: checking…":"Senaste versionen: kontrollerar…","Latest version: {version}":"Senaste version: {version}","Latest compatible version: {version}":"Senaste kompatibla version: {version}","Update":"Uppdatera","Check for updates":"Sök efter uppdateringar","Restart Markdown Vision":"Starta om Markdown Vision","Unsupported architecture":"Arkitektur som inte stöds","Unsupported platform":"Ej stödd plattform","Installer verification is unavailable":"Verifiering av installationsfilen är inte tillgänglig.","Upgrade Markdown Vision":"Uppgradera Markdown Vision","Download macOS update":"Ladda ner macOS-uppdatering","Download Linux update":"Ladda ner Linux-uppdatering","Release check failed":"Versionskontrollen misslyckades","Downloading and verifying the update. You may be asked to authenticate.":"Laddar ner och verifierar uppdateringen. Du kan bli ombedd att autentisera.","Update installed. Restart to use the new version.":"Uppdatering installerad. Starta om för att använda den nya versionen.","Update failed: {error}":"Uppdatering misslyckades: {error}","Would you like Markdown Vision to open Markdown files by default?":"Vill du ange Markdown Vision som standardapp för att öppna Markdown-filer?","Could not set Markdown Vision as the default Markdown app.":"Det gick inte att ange Markdown Vision som standardapp för Markdown.","Download and run the Markdown Vision installer? Save any open documents first. Setup may ask to close Markdown Vision.":"Ladda ner och kör Markdown Vision installationsprogrammet? Spara alla öppna dokument först. Installationen kan begära att stänga Markdown Vision.","Downloading and verifying update…":"Laddar ned och verifierar uppdatering…","Installer started.":"Installationsprogrammet har startat.","Could not download, verify, or start the installer. Please try again.":"Det gick inte att ladda ner, verifiera eller starta installationsprogrammet. Försök igen.","Text":"Text","Discard unsaved changes and restart?":"Vill du slänga osparade ändringar och starta om?","Could not restart: {error}":"Kunde inte starta om: {error}","Discard your unsaved changes and open another document?":"Släng dina osparade ändringar och öppna ett annat dokument?","Recover unsaved changes?":"Återställa ändringar som inte sparats?","Markdown Vision closed before your changes to {name} were saved.":"Markdown Vision stängdes innan dina ändringar i {name} sparades.","Recover":"Återställ","The unsaved changes could not be recovered.":"Ändringarna som inte sparats kunde inte återställas.","The unsaved changes could not be recovered because the file changed after they were made.":"Ändringarna som inte sparats kunde inte återställas eftersom filen har ändrats sedan dess.","The unsaved changes could not be recovered because the file could not be opened.":"Ändringarna som inte sparats kunde inte återställas eftersom filen inte kunde öppnas.","Go to JSON issue":"Gå till JSON-problemet","Format JSON":"Formatera JSON","Valid JSON":"Giltig JSON","Invalid JSON at line {line}, column {column}.":"Ogiltig JSON på rad {line}, kolumn {column}.","Duplicate JSON key at line {line}, column {column}.":"Dubblettnyckel i JSON på rad {line}, kolumn {column}.","JSON block is too large to check.":"JSON-blocket är för stort för att kontrolleras.","JSON block is too large to format.":"JSON-blocket är för stort för att formateras.","Update text":"Uppdatera text","Keep unchanged":"Lämna oförändrat","Previous section":"Föregående avsnitt","Next section":"Nästa avsnitt","{count} word":"{count} ord","{count} words":"{count} ord","Approximate word count: {count}":"Ungefärligt antal ord: {count}","Line {line}, column {column}":"Rad {line}, kolumn {column}","Untitled.md":"Namnlös.md","Double-click or press Alt+Enter to edit this item":"Dubbelklicka eller tryck på Alt+Enter för att redigera detta objekt","Saving…":"Sparar…","Unsaved":"Ej sparad","Saved":"Sparad","Embedded content":"Inbäddat innehåll","Edit table source":"Redigera tabellkälla","Select a cell to edit it or change the table. Press Alt+Enter while typing.":"Välj en cell för att redigera den eller ändra tabellen. Tryck på Alt+Enter medan du skriver.","This block contains formatting that needs to be edited in Markdown.":"Detta block innehåller formatering som behöver redigeras i Markdown.","Code contents":"Kodens innehåll","Type directly to edit this indented code block.":"Skriv direkt i detta indragna kodblock för att redigera det.","Type directly in the code block to edit its contents. Use Markdown to edit the lines that mark where it starts and ends.":"Skriv direkt i kodblocket för att redigera dess innehåll. Använd Markdown för att redigera raderna som markerar var blocket börjar och slutar.","Use Edit item to change the text. To change the nesting, edit the list in Markdown.":"Använd ”Redigera listpost” för att ändra texten. Redigera listan i Markdown för att ändra indraget.","Use Edit item or the checkboxes to change this list.":"Använd ”Redigera listpost” eller kryssrutorna för att ändra listan.","Edit list item text":"Redigera listpostens text","Edit item text directly. Edit the list structure in Markdown.":"Redigera listpostens text direkt. Redigera liststrukturen i Markdown.","Task":"Uppgift","Edit item":"Redigera listpost","List options":"Listalternativ","This table needs to be edited in Markdown.":"Denna tabell måste redigeras i Markdown.","Add text to this empty cell":"Lägg till text i den här tomma cellen","Edit this cell in Markdown":"Redigera denna cell i Markdown","Edit table cell":"Redigera tabellcell","Select a cell to edit it. You can edit the underlying table in Markdown.":"Välj en cell för att redigera den. Du kan redigera den underliggande tabellen i Markdown.","This cell contains HTML. Edit this cell in Markdown.":"Denna cell innehåller HTML. Redigera denna cell i Markdown.","This cell uses Markdown references. Edit this cell in Markdown.":"Den här cellen använder Markdown-referenser. Redigera denna cell i Markdown.","Type to edit this cell. Press Alt+Enter for table options.":"Skriv för att redigera den här cellen. Tryck på Alt+Enter för tabellalternativ.","Type directly in plain cells. Use table options or edit the Markdown for more complex content.":"Skriv direkt i celler som bara innehåller vanlig text. Använd tabellalternativen eller redigera Markdown för mer komplext innehåll.","Table options":"Tabellalternativ","Edit note":"Redigera anteckning","Use Edit note to change supported footnote text.":"Använd ”Redigera anteckning” för att ändra den redigerbara fotnotstexten.","This layout uses HTML. Edit it in Markdown.":"Denna layout använder HTML. Redigera den i Markdown.","Edit inline code":"Redigera inline-kod","Edit list structure in Markdown":"Redigera liststruktur i Markdown","Edit the plain list text directly. Edit the list structure in Markdown.":"Redigera den vanliga listtexten direkt. Redigera liststrukturen i Markdown.","Edit code in table cell":"Redigera kod i tabellcell","Edit table cell text":"Redigera tabellcelltext","Edit preformatted text":"Redigera förformaterad text","Edit disclosure title":"Redigera rubriken för det expanderbara avsnittet","Edit text":"Redigera text","Type in the cell text. Press Alt+Enter for cell options.":"Skriv in celltexten. Tryck på Alt+Enter för cellalternativ.","Edit the text directly. Edit the surrounding structure in Markdown.":"Redigera texten direkt. Redigera den omgivande strukturen i Markdown.","Edit structure in Markdown":"Redigera struktur i Markdown","Edit quoted text":"Redigera citerad text","Edit the plain text directly. Edit the quote structure in Markdown.":"Redigera den vanliga texten direkt. Redigera blockcitatets struktur i Markdown.","Edit heading text":"Redigera rubriktext","Edit the heading text directly. Edit the heading style in Markdown.":"Redigera rubriktexten direkt. Redigera rubrikstilen i Markdown.","Heading style":"Rubrikformat","Edit this item in Markdown":"Redigera detta objekt i Markdown","Markdown only":"Endast Markdown","Visual only":"Endast i den visuella redigeraren","Action":"Åtgärd","Apply":"Verkställ","The Markdown changed. Reopen this editor to try again.":"Markdown har ändrats. Öppna redigeraren igen för att försöka igen.","Edit list item":"Redigera listpost","Item text (Markdown)":"Listpostens text (Markdown)","New item":"Ny listpost","Enter item text or choose Remove item.":"Ange text för listposten eller välj ”Ta bort listpost”.","Enter item text.":"Ange listpunktens text.","Add item below":"Lägg till objekt nedan","Remove item":"Ta bort listpost","Remove image":"Ta bort bild","Indent under previous item":"Dra in under föregående punkt","Outdent item":"Minska listpostens indrag","This item has no parent to outdent from.":"Den här listpunkten har ingen överordnad punkt och kan inte minska sitt indrag.","Heading":"Rubrik","Edit footnote":"Redigera fotnot","Note text":"Fotnotstext","Enter the note text on one line.":"Skriv in anteckningstexten på en rad.","Cell text":"Celltext","Add row below":"Lägg till rad nedan","Add column after":"Lägg till kolumn efter","New column":"Ny kolumn","Remove row":"Ta bort raden","Remove column":"Ta bort kolumn","Align column left":"Justera kolumnen till vänster","Center column":"Centrera kolumnens innehåll","Align column right":"Högerjustera kolumnen","Cell text (Markdown)":"Celltext (Markdown)","Close inline code before adding a line break.":"Stäng inline-koden innan du lägger till en radbrytning.","This cell text would change the table structure. Add a space before the separator in Markdown.":"Denna celltext skulle ändra tabellstrukturen. Lägg till ett mellanslag före avgränsaren i Markdown.","Alt text":"Alternativtext","Link text (Markdown)":"Länktext (Markdown)","Image URL":"Bildens URL","Link URL":"Länk-URL","URL":"URL","Edit linked image":"Redigera länkad bild","Edit image":"Redigera bild","Video URL":"Videons URL","Invalid video URL.":"Ogiltig video-URL.","Watch on YouTube":"Titta på YouTube","Edit link":"Redigera länk","Enter text without a closing bracket.":"Skriv in text utan avslutande parentes.","Enter an HTTP or HTTPS URL without spaces or parentheses.":"Ange en HTTP- eller HTTPS-URL utan mellanslag eller parentes.","Number of columns (2–8)":"Antal kolumner (2–8)","Header {number}":"Kolumnrubrik {number}","Cell":"Cell","Open…":"Öppna…","New":"Nytt","Print…":"Skriv ut…","Close":"Stäng","File":"Arkiv","About Markdown Vision…":"Om Markdown Vision…","Quit Markdown Vision":"Avsluta Markdown Vision","Quit":"Avsluta","Help":"Hjälp","Could not enumerate system fonts":"Det gick inte att hämta listan över systemets teckensnitt","No system fonts found":"Inga systemteckensnitt hittades","Could not open document":"Det gick inte att öppna dokumentet","The document could not be opened. Your current changes are still available. {message}":"Dokumentet kunde inte öppnas. Dina nuvarande ändringar är fortfarande tillgängliga. {message}","Discard your unsaved changes and close Markdown Vision?":"Vill du slänga dina osparade ändringar och stänga Markdown Vision?","Discard your unsaved changes and quit Markdown Vision?":"Släng dina osparade ändringar och avsluta Markdown Vision?","Unknown confirmation request":"Okänd bekräftelseförfrågan","Keep editing":"Fortsätt redigera","Discard":"Släng","Unsaved changes":"Osparade ändringar","The document is no longer open. Use Save As.":"Dokumentet är inte längre öppet. Använd Spara som.","This file has mixed line endings or invalid UTF-8. Use Save As.":"Den här filen har blandade radändelser eller ogiltig UTF-8-kodning. Använd ”Spara som”.","Saving through a symbolic link is not supported. Use Save As.":"Spara via en symbolisk länk stöds inte. Använd Spara som.","Invalid destination":"Ogiltig destination","The destination changed on disk. Use Save As to preserve your edits.":"Målfilen har ändrats på disken. Använd ”Spara som” för att bevara dina ändringar.","The update process failed.":"Uppdateringsprocessen misslyckades.","Could not restore the open document.":"Det gick inte att återställa det öppna dokumentet.","Could not restart Markdown Vision.":"Kunde inte starta om Markdown Vision.","Restart is not available on this platform.":"Omstart är inte tillgängligt på den här plattformen.","The update information is invalid.":"Uppdateringsinformationen är ogiltig.","Automatic updates require an installed DEB or RPM package.":"Automatiska uppdateringar kräver ett installerat DEB- eller RPM-paket.","This architecture is not supported.":"Den här arkitekturen stöds inte.","Could not identify the Linux distribution.":"Det gick inte att identifiera Linux-distributionen.","The RPM package manager is unavailable.":"RPM-pakethanteraren är inte tillgänglig.","Markdown Vision is not installed as a compatible RPM package.":"Markdown Vision är inte installerat som ett kompatibelt RPM-paket.","This update is not newer than the installed package.":"Den här uppdateringen är inte nyare än det installerade paketet.","The Debian package manager is unavailable.":"Debians pakethanterare är inte tillgänglig.","Markdown Vision is not installed as a DEB package.":"Markdown Vision är inte installerat som ett DEB-paket.","Could not determine the installed version.":"Det gick inte att fastställa den installerade versionen.","Could not compare package versions.":"Det gick inte att jämföra paketversioner.","Could not create a temporary download folder.":"Det gick inte att skapa en tillfällig nedladdningsmapp.","Could not start the download.":"Det gick inte att starta nedladdningen.","The update could not be downloaded.":"Uppdateringen kunde inte laddas ned.","Could not verify the update.":"Det gick inte att verifiera uppdateringen.","The downloaded update failed verification.":"Verifieringen av den nedladdade uppdateringen misslyckades.","Could not inspect the update package.":"Det gick inte att inspektera uppdateringspaketet.","The downloaded package has unexpected metadata.":"Det nedladdade paketet har oväntad metadata.","Version":"Version","Could not start the system installer.":"Kunde inte starta systeminstallationsprogrammet.","Installation was cancelled or failed. Please try again.":"Installationen avbröts eller misslyckades. Försök igen.","Could not verify the installed update.":"Det gick inte att verifiera den installerade uppdateringen.","The installer did not update Markdown Vision to the expected version.":"Installationsprogrammet uppdaterade inte Markdown Vision till den förväntade versionen.","Automatic DEB updates are only available on Linux.":"Automatiska DEB-uppdateringar är endast tillgängliga på Linux.","Markdown Vision Native":"Markdown Vision Native","Markdown Vision could not read this file.":"Markdown Vision kunde inte läsa den här filen.","Markdown files":"Markdown-filer","Text files":"Textfiler","All files":"Alla filer","Save Markdown file":"Spara filen Markdown","This document is no longer open. Reopen the file or use Save As.":"Detta dokument är inte längre öppet. Öppna filen igen eller använd Spara som.","Use Save As to create a UTF-8 copy of this file.":"Använd ”Spara som” för att skapa en UTF-8-kopia av filen.","This file uses mixed line endings. Use Save As to create a copy with consistent line endings.":"Den här filen använder blandade radändelser. Använd Spara som för att skapa en kopia med konsekventa radslut.","Windows could not open the Save As dialog.":"Windows kunde inte öppna dialogrutan Spara som.","The draft could not be encoded as UTF-8.":"Utkastet kunde inte kodas som UTF-8.","Windows could not read the selected destination.":"Windows kunde inte läsa den valda destinationen.","The file changed on disk or is unavailable. Use Save As to keep your edits in a separate copy.":"Filen har ändrats på disk eller är otillgänglig. Använd Spara som för att spara dina redigeringar i en separat kopia.","Windows could not save the file. Check that the file is writable, or use Save As.":"Windows kunde inte spara filen. Kontrollera att filen är skrivbar eller använd Spara som.","Windows could not restore the original file during the save. The original is at {path}.":"Windows kunde inte återställa den ursprungliga filen under lagringen. Originalet finns på {path}.","The save request could not be completed.":"Sparningsförfrågan kunde inte slutföras.","Markdown Vision could not prepare its application files in your local app data folder.":"Markdown Vision kunde inte förbereda sina programfiler i din lokala appdatamapp.","Microsoft Edge WebView2 Runtime is required.":"Microsoft Edge WebView2 Runtime krävs.","Markdown Vision could not start. {error}":"Markdown Vision kunde inte starta. {error}","Unknown native method: {method}":"Okänd inbyggd metod: {method}","Heading {level}":"Rubrik {level}","Remove link":"Ta bort länk","link text":"länktext"}},
  "th": {"searchText":"ค้นหาในข้อความ","searchPanel":"ค้นหาข้อความ","words":"{count} คำ","search":"ผลการค้นหา {count} รายการ","sourceOnly":"เฉพาะ Markdown","visualOnly":"เฉพาะตัวแก้ไขแบบภาพ","previousMatch":"ผลการค้นหาก่อนหน้า","nextMatch":"ผลการค้นหาถัดไป","closeSearch":"ปิดการค้นหา","fixedFonts":"แบบอักษรความกว้างคงที่ที่ใช้ได้: {count}","proportionalFonts":"แบบอักษรที่มีความกว้างแปรผันที่ใช้ได้: {count}","fontMatches":"ผลการค้นหาสำหรับ “{query}”: {count}","noFixedFonts":"ไม่มีแบบอักษรที่มีความกว้างคงที่ที่ตรงกับ “{query}”","noProportionalFonts":"ไม่มีแบบอักษรที่มีความกว้างแปรผันที่ตรงกับ “{query}”","fontLoading":"กำลังโหลดแบบอักษรที่ติดตั้ง…","fontName":"ป้อนชื่อของแบบอักษรที่ติดตั้ง","position":"รายการที่ {current} จาก {total}","scopedPosition":"รายการที่ {current} จาก {total} · {scope}","settings":"การตั้งค่า","closeSettings":"ปิดการตั้งค่า","proportionalFont":"แบบอักษรที่มีความกว้างแปรผัน","fixedFont":"แบบอักษรที่มีความกว้างคงที่","proportionalHint":"พิมพ์ชื่อแบบอักษรหรือเลือกแบบอักษรที่ติดตั้ง","fixedHint":"ใช้สำหรับโค้ดและข้อความอื่นที่มีความกว้างคงที่","textSize":"ขนาดข้อความ","automaticTextSize":"ขนาดข้อความอัตโนมัติ","automatic":"อัตโนมัติ","lineSpacing":"ระยะห่างระหว่างบรรทัด","pageWidth":"ขีดจำกัดความกว้างของหน้า","automaticPageWidth":"ความกว้างของหน้าอัตโนมัติ","cursor":"บรรทัด {line} คอลัมน์ {column}","saving":"กำลังบันทึก…","unsaved":"ไม่ได้บันทึก","saved":"บันทึกแล้ว","sizePx":"{size} พิกเซล","ui":{"The isolated Print renderer stopped unexpectedly. Your document remains open.":"ตัวแสดงผลการพิมพ์แบบแยกหยุดทำงานโดยไม่คาดคิด เอกสารของคุณยังคงเปิดอยู่","Markdown formatting":"การจัดรูปแบบ Markdown","Undo":"เลิกทำ","Redo":"ทำซ้ำ","Bold (Ctrl+B)":"ตัวหนา (Ctrl+B)","Bold":"ตัวหนา","Italic (Ctrl+I)":"ตัวเอียง (Ctrl+I)","Italic":"ตัวเอียง","Strikethrough":"ขีดทับ","Cycle heading level (H1–H6, then normal text)":"สลับระดับหัวเรื่องตามลำดับ (H1–H6, จากนั้นเป็นข้อความปกติ)","Cycle heading level":"สลับระดับหัวเรื่องตามลำดับ","Bulleted list":"รายการหัวข้อย่อย","Task list":"รายการงาน","Numbered list":"รายการลำดับเลข","Quote":"ข้อความอ้างอิง","Inline code":"โค้ดอินไลน์","Code block":"บล็อกโค้ด","Link":"ลิงก์","Insert table":"แทรกตาราง","Insert picture":"แทรกรูปภาพ","Superscript":"ตัวยก","Subscript":"ตัวห้อย","Underline":"ขีดเส้นใต้","Spoiler":"ข้อความซ่อน","Insert video":"แทรกวิดีโอ","Highlight":"เน้นข้อความ","Horizontal rule":"เส้นแนวนอน","Note":"หมายเหตุ","Tip":"เคล็ดลับ","Important":"สำคัญ","Warning":"คำเตือน","Caution":"ข้อควรระวัง","Insert alert":"แทรกข้อความแจ้งเตือน","Edit Markdown":"แก้ไข Markdown","Return to reader":"กลับไปยังมุมมองการอ่าน","New Markdown file (Ctrl+N)":"ไฟล์ Markdown ใหม่ (Ctrl+N)","New Markdown file":"ไฟล์ Markdown ใหม่","Open Markdown file":"เปิดไฟล์ Markdown","Print (Ctrl+P)":"พิมพ์ (Ctrl+P)","Print document":"พิมพ์เอกสาร","Switch to dark mode":"สลับไปที่โหมดมืด","Switch to light mode":"สลับเป็นโหมดสว่าง","About Markdown Vision":"เกี่ยวกับ Markdown Vision","Markdown editor":"โปรแกรมแก้ไข Markdown","Editor view":"มุมมองตัวแก้ไข","Markdown":"Markdown","Markdown left, Visual right":"Markdown อยู่ซ้าย ตัวแก้ไขแบบภาพอยู่ขวา","Split ↔":"แบ่งมุมมอง ↔","Visual above Markdown":"ตัวแก้ไขแบบภาพอยู่เหนือ Markdown","Split ↕":"แบ่งมุมมอง ↕","Visual":"ภาพ","Save (Ctrl+S)":"บันทึก (Ctrl+S)","Save":"บันทึก","Save As (Ctrl+Shift+S)":"บันทึกเป็น (Ctrl+Shift+S)","Save As…":"บันทึกเป็น…","Markdown source":"แหล่งที่มา Markdown","Visual editor":"ตัวแก้ไขแบบภาพ","Visual editing restriction":"ข้อจำกัดในการแก้ไขภาพ","Edit in Markdown":"แก้ไขใน Markdown","Dismiss":"ปิดการแจ้งเตือน","Markdown pane width":"ความกว้างของแผง Markdown","Visual pane height":"ความสูงของแผงแก้ไขแบบภาพ","{percent}% Markdown":"{percent}% Markdown","{percent}% Visual":"{percent}% ตัวแก้ไขแบบภาพ","Save your changes?":"บันทึกการเปลี่ยนแปลงของคุณ?","Save your current document before creating a new file.":"บันทึกเอกสารปัจจุบันของคุณก่อนที่จะสร้างไฟล์ใหม่","Cancel":"ยกเลิก","Discard changes":"ละทิ้งการเปลี่ยนแปลง","Could not save the draft. Your edits are still open.":"ไม่สามารถบันทึกฉบับร่างได้ การเปลี่ยนแปลงของคุณยังอยู่ในตัวแก้ไข","Copy code":"คัดลอกโค้ด","Code copied":"คัดลอกโค้ดแล้ว","Could not copy code":"ไม่สามารถคัดลอกโค้ดได้","Code language":"ภาษาของโค้ด","No language":"ไม่มีภาษา","Automatic":"อัตโนมัติ","Could not open the print dialog.":"ไม่สามารถเปิดกล่องโต้ตอบการพิมพ์ได้","{name} (part {part} of {count})":"{name} (ส่วนที่ {part} จาก {count})","Whole document as a PDF file":"ทั้งเอกสารเป็นไฟล์ PDF","Save as PDF":"บันทึกเป็น PDF","Could not save the PDF file.":"ไม่สามารถบันทึกไฟล์ PDF ได้","Longer than {count} pages. Choose a shorter part, or save the whole document as a PDF file.":"ยาวเกิน {count} หน้า โปรดเลือกส่วนที่สั้นกว่า หรือบันทึกทั้งเอกสารเป็นไฟล์ PDF","Print":"พิมพ์","What to print":"สิ่งที่จะพิมพ์","Whole document":"ทั้งเอกสาร","Current section":"ส่วนปัจจุบัน","From the current section through":"ตั้งแต่ส่วนปัจจุบันจนถึง","Estimated pages: {count}":"จำนวนหน้าโดยประมาณ: {count}","Finding sections…":"กำลังค้นหาส่วน…","Longer than {count} pages. Choose a shorter part.":"ยาวเกิน {count} หน้า โปรดเลือกส่วนที่สั้นกว่า","From the current position":"ตั้งแต่ตำแหน่งปัจจุบัน","As much as fits in {count} pages":"เท่าที่พอดีกับ {count} หน้า","Back to footnote reference":"กลับไปยังจุดอ้างอิงเชิงอรรถ","Loading document…":"กำลังโหลดเอกสาร…","Formatting is disabled because Markdown structure is uncertain in this source range.":"ปิดใช้การจัดรูปแบบเนื่องจากโครงสร้าง Markdown ในช่วงแหล่งข้อมูลนี้ไม่แน่ชัด","Loading stopped. This preview is incomplete.":"หยุดโหลดแล้ว ตัวอย่างนี้ยังไม่สมบูรณ์","Search could not be completed.":"ไม่สามารถค้นหาให้เสร็จสิ้นได้","© 2026 Mark Lloyd":"© 2026 Mark Lloyd","GNU GPLv3 license":"ใบอนุญาต GNU GPLv3","Version {version}":"เวอร์ชัน {version}","Latest version: checking…":"เวอร์ชันล่าสุด: กำลังตรวจสอบ…","Latest version: {version}":"เวอร์ชันล่าสุด: {version}","Latest compatible version: {version}":"เวอร์ชันล่าสุดที่เข้ากันได้: {version}","Update":"อัปเดต","Check for updates":"ตรวจสอบการอัปเดต","Restart Markdown Vision":"รีสตาร์ท Markdown Vision","Unsupported architecture":"สถาปัตยกรรมที่ไม่รองรับ","Unsupported platform":"แพลตฟอร์มที่ไม่รองรับ","Installer verification is unavailable":"การยืนยันตัวติดตั้งไม่พร้อมใช้งาน","Upgrade Markdown Vision":"อัปเดต Markdown Vision","Download macOS update":"ดาวน์โหลดการอัปเดตสำหรับ macOS","Download Linux update":"ดาวน์โหลดการอัปเดตสำหรับ Linux","Release check failed":"ตรวจสอบเวอร์ชันไม่สำเร็จ","Downloading and verifying the update. You may be asked to authenticate.":"กำลังดาวน์โหลดและตรวจสอบการอัปเดต คุณอาจถูกขอให้ตรวจสอบสิทธิ์","Update installed. Restart to use the new version.":"ติดตั้งการอัปเดตแล้ว รีสตาร์ทเพื่อใช้เวอร์ชันใหม่","Update failed: {error}":"การอัปเดตล้มเหลว: {error}","Would you like Markdown Vision to open Markdown files by default?":"ตั้ง Markdown Vision เป็นแอปเริ่มต้นสำหรับเปิดไฟล์ Markdown หรือไม่","Could not set Markdown Vision as the default Markdown app.":"ตั้ง Markdown Vision เป็นแอปเริ่มต้นสำหรับ Markdown ไม่สำเร็จ","Download and run the Markdown Vision installer? Save any open documents first. Setup may ask to close Markdown Vision.":"ดาวน์โหลดและรันโปรแกรมติดตั้ง Markdown Vision หรือไม่ บันทึกเอกสารที่เปิดอยู่ก่อน โปรแกรมติดตั้งอาจขอให้ปิด Markdown Vision","Downloading and verifying update…":"กำลังดาวน์โหลดและยืนยันการอัปเดต…","Installer started.":"ตัวติดตั้งเริ่มต้นขึ้น","Could not download, verify, or start the installer. Please try again.":"ไม่สามารถดาวน์โหลด ตรวจสอบ หรือเริ่มโปรแกรมติดตั้งได้ โปรดลองอีกครั้ง","Text":"ข้อความ","Discard unsaved changes and restart?":"ละทิ้งการเปลี่ยนแปลงที่ยังไม่ได้บันทึกแล้วรีสตาร์ทใช่ไหม","Could not restart: {error}":"ไม่สามารถรีสตาร์ท: {error}","Discard your unsaved changes and open another document?":"ละทิ้งการเปลี่ยนแปลงที่ยังไม่ได้บันทึกและเปิดเอกสารอื่นใช่ไหม","Recover unsaved changes?":"กู้คืนการเปลี่ยนแปลงที่ยังไม่ได้บันทึกหรือไม่","Markdown Vision closed before your changes to {name} were saved.":"Markdown Vision ปิดลงก่อนที่จะบันทึกการเปลี่ยนแปลงของคุณใน {name}","Recover":"กู้คืน","The unsaved changes could not be recovered.":"ไม่สามารถกู้คืนการเปลี่ยนแปลงที่ยังไม่ได้บันทึกได้","The unsaved changes could not be recovered because the file changed after they were made.":"ไม่สามารถกู้คืนการเปลี่ยนแปลงที่ยังไม่ได้บันทึกได้ เนื่องจากไฟล์มีการเปลี่ยนแปลงในภายหลัง","The unsaved changes could not be recovered because the file could not be opened.":"ไม่สามารถกู้คืนการเปลี่ยนแปลงที่ยังไม่ได้บันทึกได้ เนื่องจากไม่สามารถเปิดไฟล์ได้","Go to JSON issue":"ไปยังจุดที่มีปัญหาใน JSON","Format JSON":"จัดรูปแบบ JSON","Valid JSON":"JSON ถูกต้อง","Invalid JSON at line {line}, column {column}.":"JSON ไม่ถูกต้องที่บรรทัด {line} คอลัมน์ {column}","Duplicate JSON key at line {line}, column {column}.":"คีย์ JSON ซ้ำที่บรรทัด {line} คอลัมน์ {column}","JSON block is too large to check.":"บล็อก JSON ใหญ่เกินกว่าจะตรวจสอบ","JSON block is too large to format.":"บล็อก JSON ใหญ่เกินกว่าจะจัดรูปแบบ","Update text":"อัปเดตข้อความ","Keep unchanged":"คงไว้โดยไม่เปลี่ยนแปลง","Previous section":"ส่วนก่อนหน้า","Next section":"ส่วนถัดไป","{count} word":"คำว่า {count}","{count} words":"คำ {count}","Approximate word count: {count}":"จำนวนคำโดยประมาณ: {count}","Line {line}, column {column}":"บรรทัด {line} คอลัมน์ {column}","Untitled.md":"ไม่มีชื่อ.md","Double-click or press Alt+Enter to edit this item":"ดับเบิลคลิกหรือกด Alt+Enter เพื่อแก้ไขรายการนี้","Saving…":"กำลังบันทึก…","Unsaved":"ไม่ได้บันทึก","Saved":"บันทึกแล้ว","Embedded content":"เนื้อหาที่ฝัง","Edit table source":"แก้ไขแหล่งที่มาของตาราง","Select a cell to edit it or change the table. Press Alt+Enter while typing.":"เลือกเซลล์เพื่อแก้ไขหรือเปลี่ยนตาราง กด Alt+Enter ขณะพิมพ์","This block contains formatting that needs to be edited in Markdown.":"บล็อกนี้มีการจัดรูปแบบที่ต้องแก้ไขใน Markdown","Code contents":"เนื้อหาโค้ด","Type directly to edit this indented code block.":"พิมพ์ในบล็อกโค้ดที่เยื้องนี้โดยตรงเพื่อแก้ไข","Type directly in the code block to edit its contents. Use Markdown to edit the lines that mark where it starts and ends.":"พิมพ์ลงในบล็อกโค้ดโดยตรงเพื่อแก้ไขเนื้อหา ใช้ Markdown เพื่อแก้ไขบรรทัดที่ทำเครื่องหมายจุดเริ่มต้นและจุดสิ้นสุด","Use Edit item to change the text. To change the nesting, edit the list in Markdown.":"ใช้ “แก้ไขรายการ” เพื่อเปลี่ยนข้อความ หากต้องการเปลี่ยนระดับการซ้อน ให้แก้ไขรายการใน Markdown","Use Edit item or the checkboxes to change this list.":"ใช้ “แก้ไขรายการ” หรือช่องทำเครื่องหมายเพื่อเปลี่ยนรายการนี้","Edit list item text":"แก้ไขข้อความรายการ","Edit item text directly. Edit the list structure in Markdown.":"แก้ไขข้อความรายการโดยตรง แก้ไขโครงสร้างรายการใน Markdown","Task":"งาน","Edit item":"แก้ไขรายการ","List options":"ตัวเลือกของรายการ","This table needs to be edited in Markdown.":"ตารางนี้ต้องได้รับการแก้ไขใน Markdown","Add text to this empty cell":"เพิ่มข้อความลงในเซลล์ว่างนี้","Edit this cell in Markdown":"แก้ไขเซลล์นี้ใน Markdown","Edit table cell":"แก้ไขเซลล์ตาราง","Select a cell to edit it. You can edit the underlying table in Markdown.":"เลือกเซลล์ที่ต้องการแก้ไข คุณสามารถแก้ไขตารางต้นฉบับใน Markdown ได้","This cell contains HTML. Edit this cell in Markdown.":"เซลล์นี้มี HTML แก้ไขเซลล์นี้ใน Markdown","This cell uses Markdown references. Edit this cell in Markdown.":"เซลล์นี้ใช้การอ้างอิง Markdown แก้ไขเซลล์นี้ใน Markdown","Type to edit this cell. Press Alt+Enter for table options.":"พิมพ์เพื่อแก้ไขเซลล์นี้ กด Alt+Enter เพื่อดูตัวเลือกตาราง","Type directly in plain cells. Use table options or edit the Markdown for more complex content.":"พิมพ์โดยตรงในเซลล์ที่มีเฉพาะข้อความธรรมดา หากเนื้อหาซับซ้อนกว่านี้ ให้ใช้ตัวเลือกตารางหรือแก้ไข Markdown","Table options":"ตัวเลือกตาราง","Edit note":"แก้ไขบันทึก","Use Edit note to change supported footnote text.":"ใช้ “แก้ไขบันทึก” เพื่อเปลี่ยนข้อความเชิงอรรถที่แก้ไขได้","This layout uses HTML. Edit it in Markdown.":"เค้าโครงนี้ใช้ HTML แก้ไขใน Markdown","Edit inline code":"แก้ไขโค้ดอินไลน์","Edit list structure in Markdown":"แก้ไขโครงสร้างรายการใน Markdown","Edit the plain list text directly. Edit the list structure in Markdown.":"แก้ไขข้อความรายการธรรมดาโดยตรง แก้ไขโครงสร้างรายการใน Markdown","Edit code in table cell":"แก้ไขโค้ดในเซลล์ตาราง","Edit table cell text":"แก้ไขข้อความเซลล์ตาราง","Edit preformatted text":"แก้ไขข้อความที่จัดรูปแบบไว้ล่วงหน้า","Edit disclosure title":"แก้ไขชื่อส่วนที่ขยายได้","Edit text":"แก้ไขข้อความ","Type in the cell text. Press Alt+Enter for cell options.":"พิมพ์ข้อความในเซลล์ กด Alt+Enter เพื่อดูตัวเลือกเซลล์","Edit the text directly. Edit the surrounding structure in Markdown.":"แก้ไขข้อความโดยตรง แก้ไขโครงสร้างโดยรอบใน Markdown","Edit structure in Markdown":"แก้ไขโครงสร้างใน Markdown","Edit quoted text":"แก้ไขข้อความที่ยกมา","Edit the plain text directly. Edit the quote structure in Markdown.":"แก้ไขข้อความธรรมดาได้โดยตรง แก้ไขโครงสร้างบล็อกข้อความอ้างอิงใน Markdown","Edit heading text":"แก้ไขข้อความหัวเรื่อง","Edit the heading text directly. Edit the heading style in Markdown.":"แก้ไขข้อความส่วนหัวโดยตรง แก้ไขสไตล์ส่วนหัวใน Markdown","Heading style":"สไตล์หัวเรื่อง","Edit this item in Markdown":"แก้ไขรายการนี้ใน Markdown","Markdown only":"เฉพาะ Markdown","Visual only":"เฉพาะตัวแก้ไขแบบภาพ","Action":"การดำเนินการ","Apply":"นำไปใช้","The Markdown changed. Reopen this editor to try again.":"เปลี่ยน Markdown แล้ว เปิดตัวแก้ไขนี้อีกครั้งเพื่อลองอีกครั้ง","Edit list item":"แก้ไขรายการ","Item text (Markdown)":"ข้อความรายการ (Markdown)","New item":"รายการใหม่","Enter item text or choose Remove item.":"ป้อนข้อความรายการหรือเลือกลบรายการ","Enter item text.":"ป้อนข้อความรายการ","Add item below":"เพิ่มรายการด้านล่าง","Remove item":"ลบรายการ","Remove image":"ลบรูปภาพ","Indent under previous item":"เยื้องใต้รายการก่อนหน้า","Outdent item":"ลดการเยื้องรายการ","This item has no parent to outdent from.":"รายการนี้ไม่มีรายการระดับบน จึงลดระยะเยื้องไม่ได้","Heading":"หัวเรื่อง","Edit footnote":"แก้ไขเชิงอรรถ","Note text":"ข้อความเชิงอรรถ","Enter the note text on one line.":"ป้อนข้อความบันทึกย่อในหนึ่งบรรทัด","Cell text":"ข้อความของเซลล์","Add row below":"เพิ่มแถวด้านล่าง","Add column after":"เพิ่มคอลัมน์หลัง","New column":"คอลัมน์ใหม่","Remove row":"ลบแถว","Remove column":"ลบคอลัมน์","Align column left":"จัดแนวคอลัมน์ไปทางซ้าย","Center column":"จัดเนื้อหาในคอลัมน์ให้อยู่กึ่งกลาง","Align column right":"จัดแนวคอลัมน์ไปทางขวา","Cell text (Markdown)":"ข้อความเซลล์ (Markdown)","Close inline code before adding a line break.":"ปิดโค้ดอินไลน์ก่อนที่จะเพิ่มตัวแบ่งบรรทัด","This cell text would change the table structure. Add a space before the separator in Markdown.":"ข้อความในเซลล์นี้จะเปลี่ยนโครงสร้างตาราง เพิ่มช่องว่างหน้าตัวคั่นใน Markdown","Alt text":"ข้อความแสดงแทน","Link text (Markdown)":"ข้อความลิงค์ (Markdown)","Image URL":"URL รูปภาพ","Link URL":"ลิงก์ URL","URL":"URL","Edit linked image":"แก้ไขภาพที่เชื่อมโยง","Edit image":"แก้ไขภาพ","Video URL":"URL ของวิดีโอ","Invalid video URL.":"URL ของวิดีโอไม่ถูกต้อง","Watch on YouTube":"ดูบน YouTube","Edit link":"แก้ไขลิงค์","Enter text without a closing bracket.":"ป้อนข้อความโดยไม่มีวงเล็บปิด","Enter an HTTP or HTTPS URL without spaces or parentheses.":"ป้อน HTTP หรือ HTTPS URL โดยไม่ต้องเว้นวรรคหรือวงเล็บ","Number of columns (2–8)":"จำนวนคอลัมน์ (2–8)","Header {number}":"หัวคอลัมน์ {number}","Cell":"เซลล์","Open…":"เปิด…","New":"ใหม่","Print…":"พิมพ์…","Close":"ปิด","File":"ไฟล์","About Markdown Vision…":"เกี่ยวกับ Markdown Vision…","Quit Markdown Vision":"ออกจาก Markdown Vision","Quit":"ออกจากแอป","Help":"วิธีใช้","Could not enumerate system fonts":"ไม่สามารถรับรายการแบบอักษรของระบบได้","No system fonts found":"ไม่พบแบบอักษรของระบบ","Could not open document":"ไม่สามารถเปิดเอกสารได้","The document could not be opened. Your current changes are still available. {message}":"ไม่สามารถเปิดเอกสารได้ การเปลี่ยนแปลงปัจจุบันของคุณยังคงมีอยู่ {message}","Discard your unsaved changes and close Markdown Vision?":"ละทิ้งการเปลี่ยนแปลงที่ยังไม่ได้บันทึกและปิด Markdown Vision หรือไม่","Discard your unsaved changes and quit Markdown Vision?":"ละทิ้งการเปลี่ยนแปลงที่ยังไม่ได้บันทึกและออกจาก Markdown Vision หรือไม่","Unknown confirmation request":"คำขอยืนยันที่ไม่รู้จัก","Keep editing":"แก้ไขต่อไป","Discard":"ละทิ้งการเปลี่ยนแปลง","Unsaved changes":"การเปลี่ยนแปลงที่ไม่ได้บันทึก","The document is no longer open. Use Save As.":"เอกสารไม่ได้เปิดอีกต่อไป ใช้บันทึกเป็น","This file has mixed line endings or invalid UTF-8. Use Save As.":"ไฟล์นี้มีรูปแบบการลงท้ายบรรทัดปะปนกันหรือมีการเข้ารหัส UTF-8 ที่ไม่ถูกต้อง ใช้ “บันทึกเป็น”","Saving through a symbolic link is not supported. Use Save As.":"ไม่รองรับการบันทึกผ่านลิงก์สัญลักษณ์ ใช้บันทึกเป็น","Invalid destination":"ปลายทางไม่ถูกต้อง","The destination changed on disk. Use Save As to preserve your edits.":"ไฟล์ปลายทางบนดิสก์มีการเปลี่ยนแปลง ใช้ “บันทึกเป็น” เพื่อเก็บการแก้ไขของคุณไว้","The update process failed.":"กระบวนการอัปเดตล้มเหลว","Could not restore the open document.":"ไม่สามารถกู้คืนเอกสารที่เปิดอยู่","Could not restart Markdown Vision.":"ไม่สามารถรีสตาร์ท Markdown Vision ได้","Restart is not available on this platform.":"การรีสตาร์ทไม่พร้อมใช้งานบนแพลตฟอร์มนี้","The update information is invalid.":"ข้อมูลการอัพเดตไม่ถูกต้อง","Automatic updates require an installed DEB or RPM package.":"การอัปเดตอัตโนมัติจำเป็นต้องมีแพ็คเกจ DEB หรือ RPM ที่ติดตั้งไว้","This architecture is not supported.":"ไม่รองรับสถาปัตยกรรมนี้","Could not identify the Linux distribution.":"ไม่สามารถระบุการกระจาย Linux ได้","The RPM package manager is unavailable.":"ตัวจัดการแพ็คเกจ RPM ไม่พร้อมใช้งาน","Markdown Vision is not installed as a compatible RPM package.":"Markdown Vision ไม่ได้ติดตั้งเป็นแพ็คเกจ RPM ที่เข้ากันได้","This update is not newer than the installed package.":"โปรแกรมปรับปรุงนี้ไม่ใหม่กว่าแพ็คเกจที่ติดตั้ง","The Debian package manager is unavailable.":"ตัวจัดการแพ็คเกจ Debian ไม่พร้อมใช้งาน","Markdown Vision is not installed as a DEB package.":"Markdown Vision ไม่ได้ถูกติดตั้งเป็นแพ็คเกจ DEB","Could not determine the installed version.":"ไม่สามารถระบุเวอร์ชันที่ติดตั้งได้","Could not compare package versions.":"ไม่สามารถเปรียบเทียบเวอร์ชันแพ็คเกจได้","Could not create a temporary download folder.":"ไม่สามารถสร้างโฟลเดอร์ดาวน์โหลดชั่วคราวได้","Could not start the download.":"ไม่สามารถเริ่มการดาวน์โหลดได้","The update could not be downloaded.":"ไม่สามารถดาวน์โหลดการอัปเดตได้","Could not verify the update.":"ไม่สามารถตรวจสอบการอัปเดตได้","The downloaded update failed verification.":"การอัปเดตที่ดาวน์โหลดไม่ผ่านการตรวจสอบ","Could not inspect the update package.":"ไม่สามารถตรวจสอบแพ็คเกจการอัปเดตได้","The downloaded package has unexpected metadata.":"แพ็คเกจที่ดาวน์โหลดมีข้อมูลเมตาที่ไม่คาดคิด","Version":"เวอร์ชัน","Could not start the system installer.":"ไม่สามารถเริ่มตัวติดตั้งระบบได้","Installation was cancelled or failed. Please try again.":"การติดตั้งถูกยกเลิกหรือล้มเหลว โปรดลองอีกครั้ง","Could not verify the installed update.":"ไม่สามารถตรวจสอบการอัปเดตที่ติดตั้งได้","The installer did not update Markdown Vision to the expected version.":"โปรแกรมติดตั้งไม่ได้อัปเดต Markdown Vision เป็นเวอร์ชันที่คาดไว้","Automatic DEB updates are only available on Linux.":"การอัปเดต DEB อัตโนมัติมีเฉพาะใน Linux เท่านั้น","Markdown Vision Native":"Markdown Vision Native","Markdown Vision could not read this file.":"Markdown Vision ไม่สามารถอ่านไฟล์นี้ได้","Markdown files":"ไฟล์ Markdown","Text files":"ไฟล์ข้อความ","All files":"ไฟล์ทั้งหมด","Save Markdown file":"บันทึกไฟล์ Markdown","This document is no longer open. Reopen the file or use Save As.":"เอกสารนี้ไม่ได้เปิดอีกต่อไป เปิดไฟล์อีกครั้งหรือใช้บันทึกเป็น","Use Save As to create a UTF-8 copy of this file.":"ใช้บันทึกเป็นเพื่อสร้างสำเนา UTF-8 ของไฟล์นี้","This file uses mixed line endings. Use Save As to create a copy with consistent line endings.":"ไฟล์นี้ใช้การลงท้ายบรรทัดแบบผสม ใช้บันทึกเป็นเพื่อสร้างสำเนาที่มีการลงท้ายบรรทัดที่สอดคล้องกัน","Windows could not open the Save As dialog.":"Windows ไม่สามารถเปิดกล่องโต้ตอบบันทึกเป็นได้","The draft could not be encoded as UTF-8.":"ไม่สามารถเข้ารหัสแบบร่างเป็น UTF-8 ได้","Windows could not read the selected destination.":"Windows ไม่สามารถอ่านปลายทางที่เลือกได้","The file changed on disk or is unavailable. Use Save As to keep your edits in a separate copy.":"ไฟล์มีการเปลี่ยนแปลงบนดิสก์หรือไม่พร้อมใช้งาน ใช้บันทึกเป็นเพื่อเก็บการแก้ไขของคุณไว้ในสำเนาแยกต่างหาก","Windows could not save the file. Check that the file is writable, or use Save As.":"Windows ไม่สามารถบันทึกไฟล์ได้ ตรวจสอบว่าไฟล์สามารถเขียนได้ หรือใช้บันทึกเป็น","Windows could not restore the original file during the save. The original is at {path}.":"Windows ไม่สามารถกู้คืนไฟล์ต้นฉบับระหว่างการบันทึก ต้นฉบับอยู่ที่ {path}.","The save request could not be completed.":"ไม่สามารถดำเนินการตามคำขอบันทึกได้","Markdown Vision could not prepare its application files in your local app data folder.":"Markdown Vision ไม่สามารถเตรียมไฟล์แอปพลิเคชันในโฟลเดอร์ข้อมูลแอปในเครื่องของคุณได้","Microsoft Edge WebView2 Runtime is required.":"ต้องใช้รันไทม์ Microsoft Edge WebView2","Markdown Vision could not start. {error}":"Markdown Vision ไม่สามารถสตาร์ทได้ {error}","Unknown native method: {method}":"วิธีการดั้งเดิมที่ไม่รู้จัก: {method}","Heading {level}":"หัวเรื่อง {level}","Remove link":"ลบลิงก์","link text":"ข้อความลิงก์"}},
  "tr": {"searchText":"Metinde ara","searchPanel":"Metinde arama","words":"{count} kelime","search":"{count} arama sonucu","sourceOnly":"Yalnızca Markdown","visualOnly":"Yalnızca görsel düzenleyici","previousMatch":"Önceki arama sonucu","nextMatch":"Sonraki arama sonucu","closeSearch":"Aramayı kapat","fixedFonts":"Kullanılabilir sabit genişlikli yazı tipleri: {count}","proportionalFonts":"Kullanılabilir değişken genişlikli yazı tipleri: {count}","fontMatches":"“{query}” için arama sonuçları: {count}","noFixedFonts":"“{query}” ile eşleşen sabit genişlikli yazı tipi yok.","noProportionalFonts":"“{query}” ile eşleşen değişken genişlikli yazı tipi yok.","fontLoading":"Yüklü yazı tipleri yükleniyor…","fontName":"Yüklü herhangi bir yazı tipinin adını girin.","position":"{current} / {total}","scopedPosition":"{current} / {total} · {scope}","settings":"Ayarlar","closeSettings":"Ayarları kapat","proportionalFont":"Değişken genişlikli yazı tipi","fixedFont":"Sabit genişlikli yazı tipi","proportionalHint":"Bir yazı tipi adı yazın veya yüklü bir yazı tipini seçin.","fixedHint":"Kod ve diğer eşit genişlikli metinler için kullanılır.","textSize":"Metin boyutu","automaticTextSize":"Otomatik metin boyutu","automatic":"Otomatik","lineSpacing":"Satır aralığı","pageWidth":"Sayfa genişliği sınırı","automaticPageWidth":"Otomatik sayfa genişliği","cursor":"{line} satırı, {column} sütunu","saving":"Kaydediliyor…","unsaved":"Kaydedilmemiş","saved":"Kaydedildi","sizePx":"{size} piksel","ui":{"The isolated Print renderer stopped unexpectedly. Your document remains open.":"Yalıtılmış yazdırma işleyicisi beklenmedik şekilde durdu. Belgeniz açık kalıyor.","Markdown formatting":"Markdown biçimlendirmesi","Undo":"Geri al","Redo":"Yinele","Bold (Ctrl+B)":"Kalın (Ctrl+B)","Bold":"Kalın","Italic (Ctrl+I)":"İtalik (Ctrl+I)","Italic":"İtalik","Strikethrough":"Üstü çizili","Cycle heading level (H1–H6, then normal text)":"Başlık düzeyleri arasında sırayla geçiş yap (H1–H6, ardından normal metin)","Cycle heading level":"Başlık düzeyleri arasında sırayla geçiş yap","Bulleted list":"Madde işaretli liste","Task list":"Görev listesi","Numbered list":"Numaralı liste","Quote":"Alıntı","Inline code":"Satır içi kod","Code block":"Kod bloğu","Link":"Bağlantı","Insert table":"Tablo ekle","Insert picture":"Resim ekle","Superscript":"Üst simge","Subscript":"Alt simge","Underline":"Altı çizili","Spoiler":"Gizli metin","Insert video":"Video ekle","Highlight":"Vurgula","Horizontal rule":"Yatay çizgi","Note":"Not","Tip":"Öneri","Important":"Önemli","Warning":"Uyarı","Caution":"Dikkat","Insert alert":"Uyarı ekle","Edit Markdown":"Markdown'ı düzenle","Return to reader":"Okuma görünümüne dön","New Markdown file (Ctrl+N)":"Yeni Markdown dosyası (Ctrl+N)","New Markdown file":"Yeni Markdown dosyası","Open Markdown file":"Markdown dosyasını aç","Print (Ctrl+P)":"Yazdır (Ctrl+P)","Print document":"Belgeyi yazdır","Switch to dark mode":"Karanlık moda geç","Switch to light mode":"Açık moda geç","About Markdown Vision":"Markdown Vision Hakkında","Markdown editor":"Markdown düzenleyici","Editor view":"Düzenleyici görünümü","Markdown":"Markdown","Markdown left, Visual right":"Markdown solda, görsel düzenleyici sağda","Split ↔":"Böl ↔","Visual above Markdown":"Görsel düzenleyici üstte, Markdown altta","Split ↕":"Böl ↕","Visual":"Görsel","Save (Ctrl+S)":"Kaydet (Ctrl+S)","Save":"Kaydet","Save As (Ctrl+Shift+S)":"Farklı Kaydet (Ctrl+Shift+S)","Save As…":"Farklı Kaydet…","Markdown source":"Markdown kaynağı","Visual editor":"Görsel düzenleyici","Visual editing restriction":"Görsel düzenleme kısıtlaması","Edit in Markdown":"Markdown'da düzenle","Dismiss":"Bildirimi kapat","Markdown pane width":"Markdown bölmesinin genişliği","Visual pane height":"Görsel düzenleme bölmesinin yüksekliği","{percent}% Markdown":"{percent}% Markdown","{percent}% Visual":"{percent}% Görsel","Save your changes?":"Değişiklikleriniz kaydedilsin mi?","Save your current document before creating a new file.":"Yeni bir dosya oluşturmadan önce mevcut belgenizi kaydedin.","Cancel":"İptal","Discard changes":"Değişiklikleri at","Could not save the draft. Your edits are still open.":"Taslak kaydedilemedi. Değişiklikleriniz düzenleyicide duruyor.","Copy code":"Kodu kopyala","Code copied":"Kod kopyalandı","Could not copy code":"Kod kopyalanamadı","Code language":"Kod dili","No language":"Dil yok","Automatic":"Otomatik","Could not open the print dialog.":"Yazdırma iletişim kutusu açılamadı.","{name} (part {part} of {count})":"{name} (bölüm {part}/{count})","Whole document as a PDF file":"Belgenin tamamı PDF dosyası olarak","Save as PDF":"PDF olarak kaydet","Could not save the PDF file.":"PDF dosyası kaydedilemedi.","Longer than {count} pages. Choose a shorter part, or save the whole document as a PDF file.":"{count} sayfadan uzun. Daha kısa bir bölüm seçin veya belgenin tamamını PDF dosyası olarak kaydedin.","Print":"Yazdır","What to print":"Ne yazdırılacak","Whole document":"Belgenin tamamı","Current section":"Geçerli bölüm","From the current section through":"Geçerli bölümden şuna kadar","Estimated pages: {count}":"Tahmini sayfa sayısı: {count}","Finding sections…":"Bölümler aranıyor…","Longer than {count} pages. Choose a shorter part.":"{count} sayfadan uzun. Daha kısa bir bölüm seçin.","From the current position":"Geçerli konumdan itibaren","As much as fits in {count} pages":"{count} sayfaya sığan kadar","Back to footnote reference":"Dipnot başvurusuna dön","Loading document…":"Belge yükleniyor…","Formatting is disabled because Markdown structure is uncertain in this source range.":"Bu kaynak aralığındaki Markdown yapısı belirsiz olduğu için biçimlendirme devre dışı.","Loading stopped. This preview is incomplete.":"Yükleme durduruldu. Bu önizleme eksik.","Search could not be completed.":"Arama tamamlanamadı.","© 2026 Mark Lloyd":"© 2026 Mark Lloyd","GNU GPLv3 license":"GNU GPLv3 lisansı","Version {version}":"Sürüm {version}","Latest version: checking…":"En son sürüm: kontrol ediliyor…","Latest version: {version}":"En son sürüm: {version}","Latest compatible version: {version}":"En son uyumlu sürüm: {version}","Update":"Güncelle","Check for updates":"Güncellemeleri kontrol et","Restart Markdown Vision":"Markdown Vision'ı yeniden başlat","Unsupported architecture":"Desteklenmeyen mimari","Unsupported platform":"Desteklenmeyen platform","Installer verification is unavailable":"Yükleyici doğrulaması kullanılamıyor","Upgrade Markdown Vision":"Markdown Vision'ı güncelle","Download macOS update":"macOS güncellemesini indir","Download Linux update":"Linux güncellemesini indir","Release check failed":"Sürüm kontrol edilemedi","Downloading and verifying the update. You may be asked to authenticate.":"Güncelleme indiriliyor ve doğrulanıyor. Kimliğinizi doğrulamanız istenebilir.","Update installed. Restart to use the new version.":"Güncelleme yüklendi. Yeni sürümü kullanmak için yeniden başlatın.","Update failed: {error}":"Güncelleme başarısız oldu: {error}","Would you like Markdown Vision to open Markdown files by default?":"Markdown dosyalarını açmak için Markdown Vision varsayılan uygulama olarak ayarlansın mı?","Could not set Markdown Vision as the default Markdown app.":"Markdown Vision, Markdown için varsayılan uygulama olarak ayarlanamadı.","Download and run the Markdown Vision installer? Save any open documents first. Setup may ask to close Markdown Vision.":"Markdown Vision yükleyicisi indirilsin ve çalıştırılsın mı? Önce açık belgeleri kaydedin. Yükleyici, Markdown Vision uygulamasını kapatmanızı isteyebilir.","Downloading and verifying update…":"Güncelleme indiriliyor ve doğrulanıyor…","Installer started.":"Yükleyici başlatıldı.","Could not download, verify, or start the installer. Please try again.":"Yükleyici indirilemedi, doğrulanamadı veya başlatılamadı. Lütfen tekrar deneyin.","Text":"Metin","Discard unsaved changes and restart?":"Kaydedilmemiş değişiklikler atılıp yeniden başlatılsın mı?","Could not restart: {error}":"Yeniden başlatılamadı: {error}","Discard your unsaved changes and open another document?":"Kaydedilmemiş değişiklikleriniz silinip başka bir belge açılsın mı?","Recover unsaved changes?":"Kaydedilmemiş değişiklikler kurtarılsın mı?","Markdown Vision closed before your changes to {name} were saved.":"Markdown Vision, {name} üzerindeki değişiklikleriniz kaydedilmeden kapandı.","Recover":"Kurtar","The unsaved changes could not be recovered.":"Kaydedilmemiş değişiklikler kurtarılamadı.","The unsaved changes could not be recovered because the file changed after they were made.":"Dosya sonradan değiştiği için kaydedilmemiş değişiklikler kurtarılamadı.","The unsaved changes could not be recovered because the file could not be opened.":"Dosya açılamadığı için kaydedilmemiş değişiklikler kurtarılamadı.","Go to JSON issue":"JSON sorununa git","Format JSON":"JSON’u biçimlendir","Valid JSON":"Geçerli JSON","Invalid JSON at line {line}, column {column}.":"{line}. satır, {column}. sütunda geçersiz JSON.","Duplicate JSON key at line {line}, column {column}.":"{line}. satır, {column}. sütunda yinelenen JSON anahtarı.","JSON block is too large to check.":"JSON bloğu denetlenemeyecek kadar büyük.","JSON block is too large to format.":"JSON bloğu biçimlendirilemeyecek kadar büyük.","Update text":"Metni güncelle","Keep unchanged":"Değiştirmeden bırak","Previous section":"Önceki bölüm","Next section":"Sonraki bölüm","{count} word":"{count} kelime","{count} words":"{count} kelime","Approximate word count: {count}":"Yaklaşık kelime sayısı: {count}","Line {line}, column {column}":"{line} satırı, {column} sütunu","Untitled.md":"Adsız.md","Double-click or press Alt+Enter to edit this item":"Bu öğeyi düzenlemek için çift tıklayın veya Alt+Enter tuşuna basın","Saving…":"Kaydediliyor…","Unsaved":"Kaydedilmemiş","Saved":"Kaydedildi","Embedded content":"Gömülü içerik","Edit table source":"Tablo kaynağını düzenle","Select a cell to edit it or change the table. Press Alt+Enter while typing.":"Düzenlemek veya tabloyu değiştirmek için bir hücreyi seçin. Yazarken Alt+Enter tuşuna basın.","This block contains formatting that needs to be edited in Markdown.":"Bu blok, Markdown'da düzenlenmesi gereken formatlamayı içerir.","Code contents":"Kod içeriği","Type directly to edit this indented code block.":"Düzenlemek için doğrudan bu girintili kod bloğuna yazın.","Type directly in the code block to edit its contents. Use Markdown to edit the lines that mark where it starts and ends.":"İçeriğini düzenlemek için doğrudan kod bloğuna yazın. Başladığı ve bittiği yeri işaretleyen satırları düzenlemek için Markdown'ı kullanın.","Use Edit item to change the text. To change the nesting, edit the list in Markdown.":"Metni değiştirmek için “Liste öğesini düzenle” seçeneğini kullanın. İç içe geçme düzeyini değiştirmek için listeyi Markdown biçiminde düzenleyin.","Use Edit item or the checkboxes to change this list.":"Listeyi değiştirmek için “Liste öğesini düzenle” seçeneğini veya onay kutularını kullanın.","Edit list item text":"Liste öğesi metnini düzenle","Edit item text directly. Edit the list structure in Markdown.":"Öğe metnini doğrudan düzenleyin. Liste yapısını Markdown'da düzenleyin.","Task":"Görev","Edit item":"Liste öğesini düzenle","List options":"Liste seçenekleri","This table needs to be edited in Markdown.":"Bu tablonun Markdown'da düzenlenmesi gerekiyor.","Add text to this empty cell":"Bu boş hücreye metin ekleyin","Edit this cell in Markdown":"Bu hücreyi Markdown'da düzenle","Edit table cell":"Tablo hücresini düzenle","Select a cell to edit it. You can edit the underlying table in Markdown.":"Düzenlemek için bir hücre seçin. Kaynak tabloyu Markdown'da düzenleyebilirsiniz.","This cell contains HTML. Edit this cell in Markdown.":"Bu hücre HTML içeriyor. Bu hücreyi Markdown'da düzenleyin.","This cell uses Markdown references. Edit this cell in Markdown.":"Bu hücre Markdown referanslarını kullanır. Bu hücreyi Markdown'da düzenleyin.","Type to edit this cell. Press Alt+Enter for table options.":"Bu hücreyi düzenlemek için yazın. Tablo seçenekleri için Alt+Enter tuşuna basın.","Type directly in plain cells. Use table options or edit the Markdown for more complex content.":"Yalnızca düz metin içeren hücrelere doğrudan yazın. Daha karmaşık içerikler için tablo seçeneklerini kullanın veya Markdown'ı düzenleyin.","Table options":"Tablo seçenekleri","Edit note":"Dipnotu düzenle","Use Edit note to change supported footnote text.":"Dipnotun düzenlenebilir metnini değiştirmek için “Dipnotu düzenle” seçeneğini kullanın.","This layout uses HTML. Edit it in Markdown.":"Bu düzen HTML kullanır. Markdown'da düzenleyin.","Edit inline code":"Satır içi kodu düzenle","Edit list structure in Markdown":"Markdown'da liste yapısını düzenle","Edit the plain list text directly. Edit the list structure in Markdown.":"Düz liste metnini doğrudan düzenleyin. Liste yapısını Markdown'da düzenleyin.","Edit code in table cell":"Tablo hücresindeki kodu düzenle","Edit table cell text":"Tablo hücresi metnini düzenle","Edit preformatted text":"Önceden biçimlendirilmiş metni düzenle","Edit disclosure title":"Genişletilebilir bölümün başlığını düzenle","Edit text":"Metni düzenle","Type in the cell text. Press Alt+Enter for cell options.":"Hücre metnini yazın. Hücre seçenekleri için Alt+Enter tuşuna basın.","Edit the text directly. Edit the surrounding structure in Markdown.":"Metni doğrudan düzenleyin. Çevreleyen yapıyı Markdown'da düzenleyin.","Edit structure in Markdown":"Markdown'daki yapıyı düzenle","Edit quoted text":"Alıntılanan metni düzenle","Edit the plain text directly. Edit the quote structure in Markdown.":"Düz metni doğrudan düzenleyin. Blok alıntının yapısını Markdown içinde düzenleyin.","Edit heading text":"Başlık metnini düzenle","Edit the heading text directly. Edit the heading style in Markdown.":"Başlık metnini doğrudan düzenleyin. Başlık stilini Markdown'da düzenleyin.","Heading style":"Başlık stili","Edit this item in Markdown":"Bu öğeyi Markdown'da düzenle","Markdown only":"Yalnızca Markdown","Visual only":"Yalnızca görsel düzenleyici","Action":"Eylem","Apply":"Uygula","The Markdown changed. Reopen this editor to try again.":"Markdown değişti. Tekrar denemek için bu düzenleyiciyi yeniden açın.","Edit list item":"Liste öğesini düzenle","Item text (Markdown)":"Öğe metni (Markdown)","New item":"Yeni liste öğesi","Enter item text or choose Remove item.":"Öğe metnini girin veya “Öğeyi kaldır” seçeneğini seçin.","Enter item text.":"Öğe metnini girin.","Add item below":"Aşağıya öğe ekle","Remove item":"Öğeyi kaldır","Remove image":"Görseli kaldır","Indent under previous item":"Önceki öğenin altına girintile","Outdent item":"Öğenin girintisini azalt","This item has no parent to outdent from.":"Bu öğenin üst öğesi olmadığı için girintisi azaltılamaz.","Heading":"Başlık","Edit footnote":"Dipnotu düzenle","Note text":"Dipnot metni","Enter the note text on one line.":"Not metnini tek satıra girin.","Cell text":"Hücre metni","Add row below":"Aşağıya satır ekle","Add column after":"Sonrasına sütun ekle","New column":"Yeni sütun","Remove row":"Satırı kaldır","Remove column":"Sütunu kaldır","Align column left":"Sütunu sola hizala","Center column":"Sütun içeriğini ortala","Align column right":"Sütunu sağa hizala","Cell text (Markdown)":"Hücre metni (Markdown)","Close inline code before adding a line break.":"Satır sonu eklemeden önce satır içi kodu kapatın.","This cell text would change the table structure. Add a space before the separator in Markdown.":"Bu hücre metni tablo yapısını değiştirir. Markdown'da ayırıcının önüne bir boşluk ekleyin.","Alt text":"Alternatif metin","Link text (Markdown)":"Bağlantı metni (Markdown)","Image URL":"Resim URL'si","Link URL":"Bağlantı URL'si","URL":"URL'si","Edit linked image":"Bağlantılı resmi düzenle","Edit image":"Resmi düzenle","Video URL":"Video adresi","Invalid video URL.":"Geçersiz video adresi.","Watch on YouTube":"YouTube’da izle","Edit link":"Bağlantıyı düzenle","Enter text without a closing bracket.":"Metni kapanış parantezi olmadan girin.","Enter an HTTP or HTTPS URL without spaces or parentheses.":"Boşluk veya parantez olmadan bir HTTP veya HTTPS URL'si girin.","Number of columns (2–8)":"Sütun sayısı (2–8)","Header {number}":"Sütun başlığı {number}","Cell":"Hücre","Open…":"Aç…","New":"Yeni","Print…":"Yazdır…","Close":"Kapat","File":"Dosya","About Markdown Vision…":"Markdown Vision Hakkında…","Quit Markdown Vision":"Markdown Vision'dan çık","Quit":"Çık","Help":"Yardım","Could not enumerate system fonts":"Sistem yazı tipleri listelenemedi","No system fonts found":"Sistem yazı tipi bulunamadı","Could not open document":"Belge açılamadı","The document could not be opened. Your current changes are still available. {message}":"Belge açılamadı. Mevcut değişiklikleriniz hâlâ kullanılabilir. {message}","Discard your unsaved changes and close Markdown Vision?":"Kaydedilmemiş değişiklikleriniz silinsin ve Markdown Vision kapatılsın mı?","Discard your unsaved changes and quit Markdown Vision?":"Kaydedilmemiş değişikliklerinizi atıp Markdown Vision'dan çıkılsın mı?","Unknown confirmation request":"Bilinmeyen onay isteği","Keep editing":"Düzenlemeye devam et","Discard":"At","Unsaved changes":"Kaydedilmemiş değişiklikler","The document is no longer open. Use Save As.":"Belge artık açık değil. Farklı Kaydet'i kullanın.","This file has mixed line endings or invalid UTF-8. Use Save As.":"Bu dosyada farklı satır sonları veya geçersiz UTF-8 kodlaması var. Farklı Kaydet'i kullanın.","Saving through a symbolic link is not supported. Use Save As.":"Sembolik bağlantı aracılığıyla kaydetme desteklenmez. Farklı Kaydet'i kullanın.","Invalid destination":"Geçersiz hedef","The destination changed on disk. Use Save As to preserve your edits.":"Diskteki hedef dosya değişti. Düzenlemelerinizi korumak için Farklı Kaydet'i kullanın.","The update process failed.":"Güncelleme işlemi başarısız oldu.","Could not restore the open document.":"Açık belge geri yüklenemedi.","Could not restart Markdown Vision.":"Markdown Vision yeniden başlatılamadı.","Restart is not available on this platform.":"Yeniden başlatma bu platformda mevcut değil.","The update information is invalid.":"Güncelleme bilgileri geçersiz.","Automatic updates require an installed DEB or RPM package.":"Otomatik güncellemeler yüklü bir DEB veya RPM paketi gerektirir.","This architecture is not supported.":"Bu mimari desteklenmiyor.","Could not identify the Linux distribution.":"Linux dağıtımı tanımlanamadı.","The RPM package manager is unavailable.":"RPM paket yöneticisi kullanılamıyor.","Markdown Vision is not installed as a compatible RPM package.":"Markdown Vision uyumlu bir RPM paketi olarak kurulu değil.","This update is not newer than the installed package.":"Bu güncelleme kurulu paketten daha yeni değil.","The Debian package manager is unavailable.":"Debian paket yöneticisi kullanılamıyor.","Markdown Vision is not installed as a DEB package.":"Markdown Vision bir DEB paketi olarak kurulu değil.","Could not determine the installed version.":"Yüklü sürüm belirlenemedi.","Could not compare package versions.":"Paket sürümleri karşılaştırılamadı.","Could not create a temporary download folder.":"Geçici bir indirme klasörü oluşturulamadı.","Could not start the download.":"İndirme işlemi başlatılamadı.","The update could not be downloaded.":"Güncelleme indirilemedi.","Could not verify the update.":"Güncelleme doğrulanamadı.","The downloaded update failed verification.":"İndirilen güncellemenin doğrulanması başarısız oldu.","Could not inspect the update package.":"Güncelleme paketi incelenemedi.","The downloaded package has unexpected metadata.":"İndirilen pakette beklenmeyen meta veriler var.","Version":"Sürüm","Could not start the system installer.":"Sistem yükleyicisi başlatılamadı.","Installation was cancelled or failed. Please try again.":"Yükleme iptal edildi veya başarısız oldu. Lütfen tekrar deneyin.","Could not verify the installed update.":"Yüklenen güncelleme doğrulanamadı.","The installer did not update Markdown Vision to the expected version.":"Yükleyici Markdown Vision'ı beklenen sürüme güncellemedi.","Automatic DEB updates are only available on Linux.":"Otomatik DEB güncellemeleri yalnızca Linux'ta mevcuttur.","Markdown Vision Native":"Markdown Vision Native","Markdown Vision could not read this file.":"Markdown Vision bu dosyayı okuyamadı.","Markdown files":"Markdown dosyaları","Text files":"Metin dosyaları","All files":"Tüm dosyalar","Save Markdown file":"Markdown dosyasını kaydet","This document is no longer open. Reopen the file or use Save As.":"Bu belge artık açık değil. Dosyayı yeniden açın veya Farklı Kaydet'i kullanın.","Use Save As to create a UTF-8 copy of this file.":"Bu dosyanın UTF-8 kopyasını oluşturmak için Farklı Kaydet'i kullanın.","This file uses mixed line endings. Use Save As to create a copy with consistent line endings.":"Bu dosya karışık satır sonları kullanıyor. Tutarlı satır sonlarına sahip bir kopya oluşturmak için Farklı Kaydet'i kullanın.","Windows could not open the Save As dialog.":"Windows Farklı Kaydet iletişim kutusunu açamadı.","The draft could not be encoded as UTF-8.":"Taslak UTF-8 olarak kodlanamadı.","Windows could not read the selected destination.":"Windows seçilen hedefi okuyamadı.","The file changed on disk or is unavailable. Use Save As to keep your edits in a separate copy.":"Dosya diskte değiştirildi veya kullanılamıyor. Düzenlemelerinizi ayrı bir kopyada tutmak için Farklı Kaydet'i kullanın.","Windows could not save the file. Check that the file is writable, or use Save As.":"Windows dosyayı kaydedemedi. Dosyanın yazılabilir olup olmadığını kontrol edin veya Farklı Kaydet'i kullanın.","Windows could not restore the original file during the save. The original is at {path}.":"Windows, kaydetme sırasında orijinal dosyayı geri yükleyemedi. Orijinali {path} adresindedir.","The save request could not be completed.":"Kaydetme isteği tamamlanamadı.","Markdown Vision could not prepare its application files in your local app data folder.":"Markdown Vision, uygulama dosyalarını yerel uygulama verileri klasörünüzde hazırlayamadı.","Microsoft Edge WebView2 Runtime is required.":"Microsoft Edge WebView2 Çalışma Zamanı gereklidir.","Markdown Vision could not start. {error}":"Markdown Vision başlatılamadı. {error}","Unknown native method: {method}":"Bilinmeyen yerel yöntem: {method}","Heading {level}":"{level}. düzey başlık","Remove link":"Bağlantıyı kaldır","link text":"bağlantı metni"}},
  "uk": {"searchText":"Шукати в тексті","searchPanel":"Пошук у тексті","words":{"one":"{count} слово","few":"{count} слова","many":"{count} слів","other":"{count} слова"},"search":{"one":"{count} результат пошуку","other":"{count} результатів пошуку","few":"{count} результати пошуку"},"sourceOnly":"Лише в Markdown","visualOnly":"Лише у візуальному редакторі","previousMatch":"Попередній результат пошуку","nextMatch":"Наступний результат пошуку","closeSearch":"Закрити пошук","fixedFonts":"Доступні моноширинні шрифти: {count}","proportionalFonts":"Доступні пропорційні шрифти: {count}","fontMatches":"Результати пошуку за запитом «{query}»: {count}","noFixedFonts":"Немає моноширинних шрифтів, що відповідають «{query}».","noProportionalFonts":"Жоден пропорційний шрифт не відповідає «{query}».","fontLoading":"Завантаження встановлених шрифтів…","fontName":"Введіть назву будь-якого встановленого шрифту.","position":"{current} з {total}","scopedPosition":"{current} з {total} · {scope}","settings":"Налаштування","closeSettings":"Закрити налаштування","proportionalFont":"Пропорційний шрифт","fixedFont":"Моноширинний шрифт","proportionalHint":"Введіть назву шрифту або виберіть встановлений шрифт.","fixedHint":"Використовується для коду та іншого моноширинного тексту.","textSize":"Розмір тексту","automaticTextSize":"Автоматичний розмір тексту","automatic":"Автоматичний","lineSpacing":"Міжрядковий інтервал","pageWidth":"Обмеження ширини сторінки","automaticPageWidth":"Автоматична ширина сторінки","cursor":"Рядок {line}, стовпець {column}","saving":"Збереження…","unsaved":"Не збережено","saved":"Збережено","sizePx":"{size} px","ui":{"The isolated Print renderer stopped unexpectedly. Your document remains open.":"Ізольований процес підготовки друку несподівано зупинився. Документ залишається відкритим.","Markdown formatting":"Форматування Markdown","Undo":"Скасувати","Redo":"Повторити","Bold (Ctrl+B)":"Напівжирний (Ctrl+B)","Bold":"Напівжирний","Italic (Ctrl+I)":"Курсив (Ctrl+I)","Italic":"Курсив","Strikethrough":"Закреслення","Cycle heading level (H1–H6, then normal text)":"Послідовно змінювати рівень заголовка (H1–H6, потім звичайний текст)","Cycle heading level":"Послідовно змінювати рівень заголовка","Bulleted list":"Маркірований список","Task list":"Список завдань","Numbered list":"Нумерований список","Quote":"Цитата","Inline code":"Вбудований код","Code block":"Кодовий блок","Link":"Посилання","Insert table":"Вставити таблицю","Insert picture":"Вставити зображення","Superscript":"Надрядковий текст","Subscript":"Нижній індекс","Underline":"Підкреслення","Spoiler":"Прихований текст","Insert video":"Вставити відео","Highlight":"Виділити","Horizontal rule":"Горизонтальна лінія","Note":"Примітка","Tip":"Порада","Important":"Важливо","Warning":"Попередження","Caution":"Обережно","Insert alert":"Вставити сповіщення","Edit Markdown":"Редагувати Markdown","Return to reader":"Повернутися до режиму читання","New Markdown file (Ctrl+N)":"Новий файл Markdown (Ctrl+N)","New Markdown file":"Новий файл Markdown","Open Markdown file":"Відкрити файл Markdown","Print (Ctrl+P)":"Друк (Ctrl+P)","Print document":"Роздрукувати документ","Switch to dark mode":"Перемкнутися на темну тему","Switch to light mode":"Перейти на світлу тему","About Markdown Vision":"Про Markdown Vision","Markdown editor":"Редактор Markdown","Editor view":"Вигляд редактора","Markdown":"Markdown","Markdown left, Visual right":"Markdown ліворуч, візуальний редактор праворуч","Split ↔":"Розділити ↔","Visual above Markdown":"Візуальний редактор над Markdown","Split ↕":"Розділити ↕","Visual":"Візуальний","Save (Ctrl+S)":"Зберегти (Ctrl+S)","Save":"Зберегти","Save As (Ctrl+Shift+S)":"Зберегти як (Ctrl+Shift+S)","Save As…":"Зберегти як…","Markdown source":"Джерело Markdown","Visual editor":"Візуальний редактор","Visual editing restriction":"Обмеження візуального редагування","Edit in Markdown":"Редагувати в Markdown","Dismiss":"Закрити сповіщення","Markdown pane width":"Ширина панелі Markdown","Visual pane height":"Висота візуальної панелі","{percent}% Markdown":"{percent}% Markdown","{percent}% Visual":"{percent}% Візуальний","Save your changes?":"Зберегти зміни?","Save your current document before creating a new file.":"Збережіть поточний документ перед створенням нового файлу.","Cancel":"Скасувати","Discard changes":"Відкинути зміни","Could not save the draft. Your edits are still open.":"Не вдалося зберегти чернетку. Ваші зміни залишилися в редакторі.","Copy code":"Скопіюйте код","Code copied":"Код скопійовано","Could not copy code":"Не вдалося скопіювати код","Code language":"Мова коду","No language":"Без мови","Automatic":"Автоматичний","Could not open the print dialog.":"Не вдалося відкрити діалогове вікно друку.","{name} (part {part} of {count})":"{name} (частина {part} з {count})","Whole document as a PDF file":"Увесь документ у файл PDF","Save as PDF":"Зберегти як PDF","Could not save the PDF file.":"Не вдалося зберегти файл PDF.","Longer than {count} pages. Choose a shorter part, or save the whole document as a PDF file.":"Понад {count} сторінок. Виберіть коротшу частину або збережіть увесь документ у файл PDF.","Print":"Друк","What to print":"Що друкувати","Whole document":"Увесь документ","Current section":"Поточний розділ","From the current section through":"Від поточного розділу до","Estimated pages: {count}":"Орієнтовна кількість сторінок: {count}","Finding sections…":"Пошук розділів…","Longer than {count} pages. Choose a shorter part.":"Понад {count} сторінок. Виберіть коротшу частину.","From the current position":"Від поточного місця","As much as fits in {count} pages":"Скільки вміститься на {count} сторінках","Back to footnote reference":"Повернутися до посилання на виноску","Loading document…":"Завантаження документа…","Formatting is disabled because Markdown structure is uncertain in this source range.":"Форматування вимкнено, оскільки структура Markdown для цього діапазону джерела невизначена.","Loading stopped. This preview is incomplete.":"Завантаження зупинено. Цей попередній перегляд неповний.","Search could not be completed.":"Не вдалося завершити пошук.","© 2026 Mark Lloyd":"© 2026 Mark Lloyd","GNU GPLv3 license":"Ліцензія GNU GPLv3","Version {version}":"Версія {version}","Latest version: checking…":"Остання версія: перевірка…","Latest version: {version}":"Остання версія: {version}","Latest compatible version: {version}":"Остання сумісна версія: {version}","Update":"Оновити","Check for updates":"Перевірити наявність оновлень","Restart Markdown Vision":"Перезапустити Markdown Vision","Unsupported architecture":"Непідтримувана архітектура","Unsupported platform":"Непідтримувана платформа","Installer verification is unavailable":"Перевірка інсталятора недоступна","Upgrade Markdown Vision":"Оновити Markdown Vision","Download macOS update":"Завантажити оновлення для macOS","Download Linux update":"Завантажити оновлення для Linux","Release check failed":"Не вдалося перевірити версію","Downloading and verifying the update. You may be asked to authenticate.":"Завантаження та перевірка оновлення. Вас можуть попросити пройти автентифікацію.","Update installed. Restart to use the new version.":"Оновлення встановлено. Перезапустіть, щоб використовувати нову версію.","Update failed: {error}":"Помилка оновлення: {error}","Would you like Markdown Vision to open Markdown files by default?":"Зробити Markdown Vision типовою програмою для відкриття файлів Markdown?","Could not set Markdown Vision as the default Markdown app.":"Не вдалося зробити Markdown Vision типовою програмою для Markdown.","Download and run the Markdown Vision installer? Save any open documents first. Setup may ask to close Markdown Vision.":"Завантажити та запустити програму встановлення Markdown Vision? Спершу збережіть усі відкриті документи. Інсталятор може попросити закрити Markdown Vision.","Downloading and verifying update…":"Завантаження та перевірка оновлення…","Installer started.":"Інсталятор запущено.","Could not download, verify, or start the installer. Please try again.":"Не вдалося завантажити, перевірити чи запустити програму встановлення. Спробуйте ще раз.","Text":"Текст","Discard unsaved changes and restart?":"Відкинути незбережені зміни та перезапустити?","Could not restart: {error}":"Не вдалося перезапустити: {error}","Discard your unsaved changes and open another document?":"Відкинути незбережені зміни та відкрити інший документ?","Recover unsaved changes?":"Відновити незбережені зміни?","Markdown Vision closed before your changes to {name} were saved.":"Markdown Vision закрився до збереження ваших змін у {name}.","Recover":"Відновити","The unsaved changes could not be recovered.":"Не вдалося відновити незбережені зміни.","The unsaved changes could not be recovered because the file changed after they were made.":"Не вдалося відновити незбережені зміни, бо файл після них змінився.","The unsaved changes could not be recovered because the file could not be opened.":"Не вдалося відновити незбережені зміни, бо файл не вдалося відкрити.","Go to JSON issue":"Перейти до проблеми в JSON","Format JSON":"Форматувати JSON","Valid JSON":"Коректний JSON","Invalid JSON at line {line}, column {column}.":"Некоректний JSON у рядку {line}, стовпці {column}.","Duplicate JSON key at line {line}, column {column}.":"Повторюваний ключ JSON у рядку {line}, стовпці {column}.","JSON block is too large to check.":"Блок JSON завеликий для перевірки.","JSON block is too large to format.":"Блок JSON завеликий для форматування.","Update text":"Оновити текст","Keep unchanged":"Залишити без змін","Previous section":"Попередній розділ","Next section":"Наступний розділ","{count} word":"Слово {count}","{count} words":"{count} слова","Approximate word count: {count}":"Приблизна кількість слів: {count}","Line {line}, column {column}":"Рядок {line}, стовпець {column}","Untitled.md":"Без назви.md","Double-click or press Alt+Enter to edit this item":"Двічі клацніть або натисніть Alt+Enter, щоб редагувати цей елемент","Saving…":"Збереження…","Unsaved":"Не збережено","Saved":"Збережено","Embedded content":"Вбудований вміст","Edit table source":"Редагувати джерело таблиці","Select a cell to edit it or change the table. Press Alt+Enter while typing.":"Виберіть клітинку, щоб відредагувати її або змінити таблицю. Під час введення натисніть Alt+Enter.","This block contains formatting that needs to be edited in Markdown.":"Цей блок містить форматування, яке потрібно відредагувати в Markdown.","Code contents":"Вміст коду","Type directly to edit this indented code block.":"Вводьте текст безпосередньо в цьому блоці коду з відступом, щоб змінити його вміст.","Type directly in the code block to edit its contents. Use Markdown to edit the lines that mark where it starts and ends.":"Введіть безпосередньо в блок коду, щоб редагувати його вміст. Використовуйте Markdown для редагування рядків, які позначають, де він починається і закінчується.","Use Edit item to change the text. To change the nesting, edit the list in Markdown.":"Щоб змінити текст, виберіть «Редагувати елемент списку». Щоб змінити вкладеність, відредагуйте список у Markdown.","Use Edit item or the checkboxes to change this list.":"Щоб змінити список, виберіть «Редагувати елемент списку» або скористайтеся прапорцями.","Edit list item text":"Редагувати текст елемента списку","Edit item text directly. Edit the list structure in Markdown.":"Редагуйте текст елемента списку безпосередньо. Структуру списку редагуйте в Markdown.","Task":"Завдання","Edit item":"Редагувати елемент списку","List options":"Параметри списку","This table needs to be edited in Markdown.":"Цю таблицю потрібно відредагувати в Markdown.","Add text to this empty cell":"Додайте текст до цієї порожньої клітинки","Edit this cell in Markdown":"Відредагуйте цю клітинку в Markdown","Edit table cell":"Редагувати клітинку таблиці","Select a cell to edit it. You can edit the underlying table in Markdown.":"Виберіть клітинку, щоб відредагувати її. Ви можете редагувати базову таблицю в Markdown.","This cell contains HTML. Edit this cell in Markdown.":"Ця клітинка містить HTML. Відредагуйте цю клітинку в Markdown.","This cell uses Markdown references. Edit this cell in Markdown.":"Ця клітинка використовує посилання Markdown. Відредагуйте цю клітинку в Markdown.","Type to edit this cell. Press Alt+Enter for table options.":"Вводьте текст, щоб редагувати цю клітинку. Натисніть Alt+Enter, щоб переглянути параметри таблиці.","Type directly in plain cells. Use table options or edit the Markdown for more complex content.":"Вводьте текст безпосередньо в клітинки, що містять лише звичайний текст. Для складнішого вмісту використовуйте параметри таблиці або редагуйте Markdown.","Table options":"Параметри таблиці","Edit note":"Редагувати виноску","Use Edit note to change supported footnote text.":"Щоб змінити редагований текст виноски, виберіть «Редагувати виноску».","This layout uses HTML. Edit it in Markdown.":"Цей макет використовує HTML. Відредагуйте його в Markdown.","Edit inline code":"Редагувати вбудований код","Edit list structure in Markdown":"Редагувати структуру списку в Markdown","Edit the plain list text directly. Edit the list structure in Markdown.":"Відредагуйте звичайний текст списку безпосередньо. Відредагуйте структуру списку в Markdown.","Edit code in table cell":"Відредагуйте код у клітинці таблиці","Edit table cell text":"Редагувати текст клітинки таблиці","Edit preformatted text":"Редагувати попередньо відформатований текст","Edit disclosure title":"Редагувати заголовок розгортаного розділу","Edit text":"Редагувати текст","Type in the cell text. Press Alt+Enter for cell options.":"Введіть текст у клітинку. Натисніть Alt+Enter для опцій клітинки.","Edit the text directly. Edit the surrounding structure in Markdown.":"Відредагуйте текст безпосередньо. Відредагуйте навколишню структуру в Markdown.","Edit structure in Markdown":"Редагувати структуру в Markdown","Edit quoted text":"Відредагуйте цитований текст","Edit the plain text directly. Edit the quote structure in Markdown.":"Редагуйте звичайний текст безпосередньо. Змінюйте структуру блоку цитати в Markdown.","Edit heading text":"Редагувати текст заголовка","Edit the heading text directly. Edit the heading style in Markdown.":"Відредагуйте безпосередньо текст заголовка. Відредагуйте стиль заголовка в Markdown.","Heading style":"Стиль заголовка","Edit this item in Markdown":"Відредагуйте цей елемент у Markdown","Markdown only":"Лише в Markdown","Visual only":"Лише у візуальному редакторі","Action":"Дія","Apply":"Застосувати","The Markdown changed. Reopen this editor to try again.":"Markdown змінився. Повторно відкрийте цей редактор, щоб повторити спробу.","Edit list item":"Редагувати елемент списку","Item text (Markdown)":"Текст позиції (Markdown)","New item":"Новий елемент списку","Enter item text or choose Remove item.":"Введіть текст або виберіть «Видалити елемент списку».","Enter item text.":"Введіть текст елемента.","Add item below":"Додайте елемент нижче","Remove item":"Видалити елемент списку","Remove image":"Видалити зображення","Indent under previous item":"Вкласти в попередній пункт","Outdent item":"Зменшити відступ елемента","This item has no parent to outdent from.":"У цього елемента немає батьківського елемента, тому зменшити відступ неможливо.","Heading":"Заголовок","Edit footnote":"Редагувати виноску","Note text":"Текст виноски","Enter the note text on one line.":"Введіть текст нотатки в один рядок.","Cell text":"Текст клітинки","Add row below":"Додайте рядок нижче","Add column after":"Додайте стовпець після","New column":"Новий стовпець","Remove row":"Видалити рядок","Remove column":"Видалити стовпець","Align column left":"Вирівняти стовпець ліворуч","Center column":"Вирівняти вміст стовпця по центру","Align column right":"Вирівняти стовпець праворуч","Cell text (Markdown)":"Текст клітинки (Markdown)","Close inline code before adding a line break.":"Закрийте вбудований код перед додаванням розриву рядка.","This cell text would change the table structure. Add a space before the separator in Markdown.":"Цей текст клітинки змінить структуру таблиці. Додайте пробіл перед роздільником у Markdown.","Alt text":"Альтернативний текст","Link text (Markdown)":"Текст посилання (Markdown)","Image URL":"URL зображення","Link URL":"URL-адреса посилання","URL":"URL","Edit linked image":"Редагувати пов'язане зображення","Edit image":"Редагувати зображення","Video URL":"URL відео","Invalid video URL.":"Недійсний URL відео.","Watch on YouTube":"Дивитися на YouTube","Edit link":"Редагувати посилання","Enter text without a closing bracket.":"Введіть текст без закриваючої дужки.","Enter an HTTP or HTTPS URL without spaces or parentheses.":"Введіть URL-адресу HTTP або HTTPS без пробілів і дужок.","Number of columns (2–8)":"Кількість стовпців (2–8)","Header {number}":"Заголовок стовпця {number}","Cell":"Клітинка","Open…":"Відкрити…","New":"Новий","Print…":"Роздрукувати…","Close":"Закрити","File":"Файл","About Markdown Vision…":"Про Markdown Vision…","Quit Markdown Vision":"Вийти з Markdown Vision","Quit":"Вийти","Help":"Довідка","Could not enumerate system fonts":"Не вдалося отримати список системних шрифтів","No system fonts found":"Системних шрифтів не знайдено","Could not open document":"Не вдалося відкрити документ","The document could not be opened. Your current changes are still available. {message}":"Не вдалося відкрити документ. Ваші поточні зміни все ще доступні. {message}","Discard your unsaved changes and close Markdown Vision?":"Відкинути незбережені зміни та закрити Markdown Vision?","Discard your unsaved changes and quit Markdown Vision?":"Відкинути незбережені зміни та вийти з Markdown Vision?","Unknown confirmation request":"Невідомий запит на підтвердження","Keep editing":"Продовжити редагування","Discard":"Відкинути","Unsaved changes":"Незбережені зміни","The document is no longer open. Use Save As.":"Документ більше не відкритий. Скористайтеся командою «Зберегти як».","This file has mixed line endings or invalid UTF-8. Use Save As.":"Цей файл містить різні закінчення рядків або некоректне кодування UTF-8. Скористайтеся командою «Зберегти як».","Saving through a symbolic link is not supported. Use Save As.":"Збереження через символічне посилання не підтримується. Скористайтеся командою «Зберегти як».","Invalid destination":"Недійсний пункт призначення","The destination changed on disk. Use Save As to preserve your edits.":"Файл призначення змінено на диску. Скористайтеся командою «Зберегти як», щоб зберегти свої зміни.","The update process failed.":"Помилка процесу оновлення.","Could not restore the open document.":"Не вдалося відновити відкритий документ.","Could not restart Markdown Vision.":"Не вдалося перезапустити Markdown Vision.","Restart is not available on this platform.":"Перезапуск недоступний на цій платформі.","The update information is invalid.":"Інформація про оновлення недійсна.","Automatic updates require an installed DEB or RPM package.":"Для автоматичного оновлення потрібен встановлений пакет DEB або RPM.","This architecture is not supported.":"Ця архітектура не підтримується.","Could not identify the Linux distribution.":"Не вдалося визначити дистрибутив Linux.","The RPM package manager is unavailable.":"Менеджер пакетів RPM недоступний.","Markdown Vision is not installed as a compatible RPM package.":"Markdown Vision не встановлено як сумісний пакет RPM.","This update is not newer than the installed package.":"Це оновлення не є новішим за встановлений пакет.","The Debian package manager is unavailable.":"Менеджер пакетів Debian недоступний.","Markdown Vision is not installed as a DEB package.":"Markdown Vision не встановлено як пакет DEB.","Could not determine the installed version.":"Не вдалося визначити встановлену версію.","Could not compare package versions.":"Не вдалося порівняти версії пакетів.","Could not create a temporary download folder.":"Не вдалося створити тимчасову папку для завантаження.","Could not start the download.":"Не вдалося почати завантаження.","The update could not be downloaded.":"Не вдалося завантажити оновлення.","Could not verify the update.":"Не вдалося перевірити оновлення.","The downloaded update failed verification.":"Завантажене оновлення не пройшло перевірку.","Could not inspect the update package.":"Не вдалося перевірити пакет оновлень.","The downloaded package has unexpected metadata.":"Завантажений пакет містить неочікувані метадані.","Version":"Версія","Could not start the system installer.":"Не вдалося запустити інсталятор системи.","Installation was cancelled or failed. Please try again.":"Встановлення скасовано або не вдалося. Спробуйте ще раз.","Could not verify the installed update.":"Не вдалося перевірити встановлене оновлення.","The installer did not update Markdown Vision to the expected version.":"Інсталятор не оновив Markdown Vision до очікуваної версії.","Automatic DEB updates are only available on Linux.":"Автоматичні оновлення DEB доступні лише на Linux.","Markdown Vision Native":"Markdown Vision Native","Markdown Vision could not read this file.":"Markdown Vision не вдалося прочитати цей файл.","Markdown files":"Файли Markdown","Text files":"Текстові файли","All files":"Всі файли","Save Markdown file":"Зберегти файл Markdown","This document is no longer open. Reopen the file or use Save As.":"Цей документ більше не відкритий. Повторно відкрийте файл або скористайтеся командою «Зберегти як».","Use Save As to create a UTF-8 copy of this file.":"Скористайтеся командою «Зберегти як», щоб створити копію цього файлу в кодуванні UTF-8.","This file uses mixed line endings. Use Save As to create a copy with consistent line endings.":"Цей файл використовує змішані закінчення рядків. Використовуйте «Зберегти як», щоб створити копію з узгодженими закінченнями рядків.","Windows could not open the Save As dialog.":"Windows не вдалося відкрити діалогове вікно «Зберегти як».","The draft could not be encoded as UTF-8.":"Чернетку не вдалося закодувати як UTF-8.","Windows could not read the selected destination.":"Windows не вдалося прочитати вибране місце призначення.","The file changed on disk or is unavailable. Use Save As to keep your edits in a separate copy.":"Файл змінено на диску або недоступний. Використовуйте Зберегти як, щоб зберегти свої зміни в окремій копії.","Windows could not save the file. Check that the file is writable, or use Save As.":"Windows не вдалося зберегти файл. Переконайтеся, що файл доступний для запису, або скористайтеся командою «Зберегти як».","Windows could not restore the original file during the save. The original is at {path}.":"Windows не вдалося відновити вихідний файл під час збереження. Оригінал розташовано за адресою {path}.","The save request could not be completed.":"Не вдалося виконати запит на збереження.","Markdown Vision could not prepare its application files in your local app data folder.":"Markdown Vision не зміг підготувати файли своєї програми в локальній папці даних програми.","Microsoft Edge WebView2 Runtime is required.":"Потрібен Microsoft Edge WebView2 Runtime.","Markdown Vision could not start. {error}":"Markdown Vision не вдалося запустити. {error}","Unknown native method: {method}":"Невідомий рідний метод: {method}","Heading {level}":"Заголовок {level}","Remove link":"Видалити посилання","link text":"текст посилання"}},
  "vi": {"searchText":"Tìm trong văn bản","searchPanel":"Tìm kiếm văn bản","words":"{count} từ","search":"{count} kết quả tìm kiếm","sourceOnly":"Chỉ trong Markdown","visualOnly":"Chỉ trong trình soạn thảo trực quan","previousMatch":"Kết quả tìm kiếm trước","nextMatch":"Kết quả tìm kiếm tiếp theo","closeSearch":"Đóng tìm kiếm","fixedFonts":"Phông chữ có chiều rộng cố định có sẵn: {count}","proportionalFonts":"Phông chữ có chiều rộng thay đổi có sẵn: {count}","fontMatches":"Kết quả tìm kiếm cho “{query}”: {count}","noFixedFonts":"Không có phông chữ có chiều rộng cố định nào khớp với “{query}”.","noProportionalFonts":"Không có phông chữ có chiều rộng thay đổi nào khớp với “{query}”.","fontLoading":"Đang tải phông chữ đã cài đặt…","fontName":"Nhập tên của bất kỳ phông chữ nào đã được cài đặt.","position":"{current} trên {total}","scopedPosition":"{current} trên {total} · {scope}","settings":"Cài đặt","closeSettings":"Đóng cài đặt","proportionalFont":"Phông chữ có chiều rộng thay đổi","fixedFont":"Phông chữ có chiều rộng cố định","proportionalHint":"Nhập tên phông chữ hoặc chọn phông chữ đã cài đặt.","fixedHint":"Dùng cho mã và các văn bản khác có độ rộng ký tự cố định.","textSize":"Kích thước văn bản","automaticTextSize":"Kích thước văn bản tự động","automatic":"Tự động","lineSpacing":"Khoảng cách dòng","pageWidth":"Giới hạn chiều rộng trang","automaticPageWidth":"Chiều rộng trang tự động","cursor":"Dòng {line}, cột {column}","saving":"Đang lưu…","unsaved":"Chưa lưu","saved":"Đã lưu","sizePx":"{size} pixel","ui":{"The isolated Print renderer stopped unexpectedly. Your document remains open.":"Trình kết xuất Bản in cô lập đã dừng đột ngột. Tài liệu của bạn vẫn đang mở.","Markdown formatting":"Định dạng Markdown","Undo":"Hoàn tác","Redo":"Làm lại","Bold (Ctrl+B)":"In đậm (Ctrl+B)","Bold":"In đậm","Italic (Ctrl+I)":"In nghiêng (Ctrl+I)","Italic":"In nghiêng","Strikethrough":"Gạch ngang","Cycle heading level (H1–H6, then normal text)":"Lần lượt chuyển qua các cấp tiêu đề (H1–H6, sau đó là văn bản thường)","Cycle heading level":"Lần lượt chuyển qua các cấp tiêu đề","Bulleted list":"Danh sách có dấu đầu dòng","Task list":"Danh sách nhiệm vụ","Numbered list":"Danh sách đánh số","Quote":"Trích dẫn","Inline code":"Mã nội tuyến","Code block":"Khối mã","Link":"Liên kết","Insert table":"Chèn bảng","Insert picture":"Chèn hình ảnh","Superscript":"Chỉ số trên","Subscript":"Chỉ số dưới","Underline":"Gạch chân","Spoiler":"Văn bản ẩn","Insert video":"Chèn video","Highlight":"Tô sáng","Horizontal rule":"Đường kẻ ngang","Note":"Ghi chú","Tip":"Mẹo","Important":"Quan trọng","Warning":"Cảnh báo","Caution":"Thận trọng","Insert alert":"Chèn thông báo","Edit Markdown":"Chỉnh sửa Markdown","Return to reader":"Quay lại chế độ đọc","New Markdown file (Ctrl+N)":"Tệp Markdown mới (Ctrl+N)","New Markdown file":"Tệp Markdown mới","Open Markdown file":"Mở tệp Markdown","Print (Ctrl+P)":"In (Ctrl+P)","Print document":"In tài liệu","Switch to dark mode":"Chuyển sang chế độ tối","Switch to light mode":"Chuyển sang chế độ sáng","About Markdown Vision":"Giới thiệu về Markdown Vision","Markdown editor":"Trình chỉnh sửa Markdown","Editor view":"Chế độ xem trình soạn thảo","Markdown":"Markdown","Markdown left, Visual right":"Markdown bên trái, trình soạn thảo trực quan bên phải","Split ↔":"Chia ↔","Visual above Markdown":"Trình soạn thảo trực quan ở trên, Markdown ở dưới","Split ↕":"Chia ↕","Visual":"Trực quan","Save (Ctrl+S)":"Lưu (Ctrl+S)","Save":"Lưu","Save As (Ctrl+Shift+S)":"Lưu dưới dạng (Ctrl+Shift+S)","Save As…":"Lưu dưới dạng…","Markdown source":"Nguồn Markdown","Visual editor":"Trình chỉnh sửa trực quan","Visual editing restriction":"Hạn chế chỉnh sửa trực quan","Edit in Markdown":"Chỉnh sửa trong Markdown","Dismiss":"Đóng thông báo","Markdown pane width":"Chiều rộng khung Markdown","Visual pane height":"Chiều cao khung trực quan","{percent}% Markdown":"{percent}% Markdown","{percent}% Visual":"{percent}% trực quan","Save your changes?":"Lưu thay đổi của bạn?","Save your current document before creating a new file.":"Lưu tài liệu hiện tại của bạn trước khi tạo một tập tin mới.","Cancel":"Hủy bỏ","Discard changes":"Bỏ các thay đổi","Could not save the draft. Your edits are still open.":"Không thể lưu bản nháp. Các thay đổi của bạn vẫn còn trong trình soạn thảo.","Copy code":"Sao chép mã","Code copied":"Đã sao chép mã","Could not copy code":"Không thể sao chép mã","Code language":"Ngôn ngữ mã","No language":"Không có ngôn ngữ","Automatic":"Tự động","Could not open the print dialog.":"Không thể mở hộp thoại in.","{name} (part {part} of {count})":"{name} (phần {part}/{count})","Whole document as a PDF file":"Toàn bộ tài liệu thành tệp PDF","Save as PDF":"Lưu dưới dạng PDF","Could not save the PDF file.":"Không thể lưu tệp PDF.","Longer than {count} pages. Choose a shorter part, or save the whole document as a PDF file.":"Dài hơn {count} trang. Hãy chọn một phần ngắn hơn hoặc lưu toàn bộ tài liệu thành tệp PDF.","Print":"In","What to print":"Nội dung cần in","Whole document":"Toàn bộ tài liệu","Current section":"Phần hiện tại","From the current section through":"Từ phần hiện tại đến hết","Estimated pages: {count}":"Số trang ước tính: {count}","Finding sections…":"Đang tìm các phần…","Longer than {count} pages. Choose a shorter part.":"Dài hơn {count} trang. Hãy chọn một phần ngắn hơn.","From the current position":"Từ vị trí hiện tại","As much as fits in {count} pages":"Nhiều nhất có thể trong {count} trang","Back to footnote reference":"Quay lại vị trí tham chiếu chú thích","Loading document…":"Đang tải tài liệu…","Formatting is disabled because Markdown structure is uncertain in this source range.":"Định dạng bị tắt vì cấu trúc Markdown trong phạm vi nguồn này chưa rõ ràng.","Loading stopped. This preview is incomplete.":"Đã dừng tải. Bản xem trước này chưa đầy đủ.","Search could not be completed.":"Không thể hoàn tất tìm kiếm.","© 2026 Mark Lloyd":"© 2026 Mark Lloyd","GNU GPLv3 license":"Giấy phép GNU GPLv3","Version {version}":"Phiên bản {version}","Latest version: checking…":"Phiên bản mới nhất: đang kiểm tra…","Latest version: {version}":"Phiên bản mới nhất: {version}","Latest compatible version: {version}":"Phiên bản tương thích mới nhất: {version}","Update":"Cập nhật","Check for updates":"Kiểm tra các bản cập nhật","Restart Markdown Vision":"Khởi động lại Markdown Vision","Unsupported architecture":"Kiến trúc không được hỗ trợ","Unsupported platform":"Nền tảng không được hỗ trợ","Installer verification is unavailable":"Xác minh trình cài đặt không khả dụng","Upgrade Markdown Vision":"Cập nhật Markdown Vision","Download macOS update":"Tải xuống bản cập nhật cho macOS","Download Linux update":"Tải xuống bản cập nhật cho Linux","Release check failed":"Không thể kiểm tra phiên bản","Downloading and verifying the update. You may be asked to authenticate.":"Đang tải xuống và xác minh bản cập nhật. Bạn có thể được yêu cầu xác thực.","Update installed. Restart to use the new version.":"Đã cài đặt bản cập nhật. Khởi động lại để sử dụng phiên bản mới.","Update failed: {error}":"Cập nhật không thành công: {error}","Would you like Markdown Vision to open Markdown files by default?":"Đặt Markdown Vision làm ứng dụng mặc định để mở tệp Markdown?","Could not set Markdown Vision as the default Markdown app.":"Không thể đặt Markdown Vision làm ứng dụng Markdown mặc định.","Download and run the Markdown Vision installer? Save any open documents first. Setup may ask to close Markdown Vision.":"Tải xuống và chạy trình cài đặt Markdown Vision? Lưu mọi tài liệu đang mở trước tiên. Thiết lập có thể yêu cầu đóng Markdown Vision.","Downloading and verifying update…":"Đang tải xuống và xác minh bản cập nhật…","Installer started.":"Trình cài đặt đã bắt đầu.","Could not download, verify, or start the installer. Please try again.":"Không thể tải xuống, xác minh hoặc khởi động trình cài đặt. Vui lòng thử lại.","Text":"văn bản","Discard unsaved changes and restart?":"Bỏ các thay đổi chưa lưu và khởi động lại?","Could not restart: {error}":"Không thể khởi động lại: {error}","Discard your unsaved changes and open another document?":"Bỏ các thay đổi chưa lưu và mở tài liệu khác?","Recover unsaved changes?":"Khôi phục các thay đổi chưa lưu?","Markdown Vision closed before your changes to {name} were saved.":"Markdown Vision đã đóng trước khi các thay đổi của bạn trong {name} được lưu.","Recover":"Khôi phục","The unsaved changes could not be recovered.":"Không thể khôi phục các thay đổi chưa lưu.","The unsaved changes could not be recovered because the file changed after they were made.":"Không thể khôi phục các thay đổi chưa lưu vì tệp đã thay đổi sau đó.","The unsaved changes could not be recovered because the file could not be opened.":"Không thể khôi phục các thay đổi chưa lưu vì không thể mở tệp.","Go to JSON issue":"Đến vị trí có vấn đề trong JSON","Format JSON":"Định dạng JSON","Valid JSON":"JSON hợp lệ","Invalid JSON at line {line}, column {column}.":"JSON không hợp lệ tại dòng {line}, cột {column}.","Duplicate JSON key at line {line}, column {column}.":"Khóa JSON bị trùng tại dòng {line}, cột {column}.","JSON block is too large to check.":"Khối JSON quá lớn để kiểm tra.","JSON block is too large to format.":"Khối JSON quá lớn để định dạng.","Update text":"Cập nhật văn bản","Keep unchanged":"Giữ nguyên","Previous section":"Phần trước","Next section":"Phần tiếp theo","{count} word":"Từ {count}","{count} words":"Từ {count}","Approximate word count: {count}":"Số từ ước tính: {count}","Line {line}, column {column}":"Dòng {line}, cột {column}","Untitled.md":"Không có tiêu đề.md","Double-click or press Alt+Enter to edit this item":"Nhấp đúp hoặc nhấn Alt+Enter để chỉnh sửa mục này","Saving…":"Đang lưu…","Unsaved":"Chưa lưu","Saved":"Đã lưu","Embedded content":"Nội dung được nhúng","Edit table source":"Chỉnh sửa nguồn bảng","Select a cell to edit it or change the table. Press Alt+Enter while typing.":"Chọn một ô để chỉnh sửa hoặc thay đổi bảng. Nhấn Alt+Enter trong khi gõ.","This block contains formatting that needs to be edited in Markdown.":"Khối này chứa định dạng cần chỉnh sửa trong Markdown.","Code contents":"Nội dung mã","Type directly to edit this indented code block.":"Nhập trực tiếp vào khối mã thụt lề này để chỉnh sửa.","Type directly in the code block to edit its contents. Use Markdown to edit the lines that mark where it starts and ends.":"Nhập trực tiếp vào khối mã để chỉnh sửa nội dung của nó. Sử dụng Markdown để chỉnh sửa các dòng đánh dấu nơi bắt đầu và kết thúc.","Use Edit item to change the text. To change the nesting, edit the list in Markdown.":"Dùng “Chỉnh sửa mục danh sách” để đổi nội dung. Để đổi cấp lồng, hãy sửa danh sách trong Markdown.","Use Edit item or the checkboxes to change this list.":"Dùng “Chỉnh sửa mục danh sách” hoặc các hộp kiểm để thay đổi danh sách này.","Edit list item text":"Chỉnh sửa văn bản mục danh sách","Edit item text directly. Edit the list structure in Markdown.":"Chỉnh sửa văn bản mục trực tiếp. Chỉnh sửa cấu trúc danh sách trong Markdown.","Task":"Nhiệm vụ","Edit item":"Chỉnh sửa mục danh sách","List options":"Tùy chọn danh sách","This table needs to be edited in Markdown.":"Bảng này cần được chỉnh sửa trong Markdown.","Add text to this empty cell":"Thêm văn bản vào ô trống này","Edit this cell in Markdown":"Chỉnh sửa ô này trong Markdown","Edit table cell":"Chỉnh sửa ô bảng","Select a cell to edit it. You can edit the underlying table in Markdown.":"Chọn ô cần sửa. Bạn có thể sửa bảng gốc trong Markdown.","This cell contains HTML. Edit this cell in Markdown.":"Ô này chứa HTML. Chỉnh sửa ô này trong Markdown.","This cell uses Markdown references. Edit this cell in Markdown.":"Ô này sử dụng tham chiếu Markdown. Chỉnh sửa ô này trong Markdown.","Type to edit this cell. Press Alt+Enter for table options.":"Nhập để chỉnh sửa ô này. Nhấn Alt+Enter để có các tùy chọn bảng.","Type directly in plain cells. Use table options or edit the Markdown for more complex content.":"Gõ trực tiếp vào các ô chỉ chứa văn bản thuần. Với nội dung phức tạp hơn, hãy dùng tùy chọn bảng hoặc chỉnh sửa Markdown.","Table options":"Tùy chọn bảng","Edit note":"Sửa chú thích cuối trang","Use Edit note to change supported footnote text.":"Dùng “Sửa chú thích cuối trang” để thay đổi phần văn bản có thể chỉnh sửa của chú thích.","This layout uses HTML. Edit it in Markdown.":"Bố cục này sử dụng HTML. Chỉnh sửa nó trong Markdown.","Edit inline code":"Chỉnh sửa mã nội tuyến","Edit list structure in Markdown":"Chỉnh sửa cấu trúc danh sách trong Markdown","Edit the plain list text directly. Edit the list structure in Markdown.":"Chỉnh sửa văn bản danh sách đơn giản trực tiếp. Chỉnh sửa cấu trúc danh sách trong Markdown.","Edit code in table cell":"Chỉnh sửa mã trong ô bảng","Edit table cell text":"Chỉnh sửa văn bản ô bảng","Edit preformatted text":"Chỉnh sửa văn bản được định dạng sẵn","Edit disclosure title":"Chỉnh sửa tiêu đề của phần có thể mở rộng","Edit text":"Chỉnh sửa văn bản","Type in the cell text. Press Alt+Enter for cell options.":"Nhập văn bản ô. Nhấn Alt+Enter để có các tùy chọn ô.","Edit the text directly. Edit the surrounding structure in Markdown.":"Chỉnh sửa văn bản trực tiếp. Chỉnh sửa cấu trúc xung quanh trong Markdown.","Edit structure in Markdown":"Chỉnh sửa cấu trúc trong Markdown","Edit quoted text":"Chỉnh sửa văn bản được trích dẫn","Edit the plain text directly. Edit the quote structure in Markdown.":"Chỉnh sửa trực tiếp văn bản thuần túy. Sửa cấu trúc khối trích dẫn trong Markdown.","Edit heading text":"Chỉnh sửa văn bản tiêu đề","Edit the heading text directly. Edit the heading style in Markdown.":"Chỉnh sửa văn bản tiêu đề trực tiếp. Chỉnh sửa kiểu tiêu đề trong Markdown.","Heading style":"Kiểu tiêu đề","Edit this item in Markdown":"Chỉnh sửa mục này trong Markdown","Markdown only":"Chỉ trong Markdown","Visual only":"Chỉ trong trình soạn thảo trực quan","Action":"Hành động","Apply":"Áp dụng","The Markdown changed. Reopen this editor to try again.":"Markdown đã thay đổi. Mở lại trình chỉnh sửa này để thử lại.","Edit list item":"Chỉnh sửa mục danh sách","Item text (Markdown)":"Văn bản mục (Markdown)","New item":"Mục danh sách mới","Enter item text or choose Remove item.":"Nhập nội dung hoặc chọn “Xóa mục”.","Enter item text.":"Nhập văn bản mục.","Add item below":"Thêm mục bên dưới","Remove item":"Xóa mục","Remove image":"Xóa hình ảnh","Indent under previous item":"Thụt lề dưới mục trước","Outdent item":"Giảm thụt lề của mục","This item has no parent to outdent from.":"Không có mục cha nên không thể giảm thụt lề cho mục này.","Heading":"Tiêu đề","Edit footnote":"Chỉnh sửa chú thích cuối trang","Note text":"Văn bản chú thích cuối trang","Enter the note text on one line.":"Nhập văn bản ghi chú trên một dòng.","Cell text":"Văn bản ô","Add row below":"Thêm hàng bên dưới","Add column after":"Thêm cột sau","New column":"Cột mới","Remove row":"Xóa hàng","Remove column":"Xóa cột","Align column left":"Căn chỉnh cột trái","Center column":"Căn giữa nội dung cột","Align column right":"Căn chỉnh cột phải","Cell text (Markdown)":"Văn bản ô (Markdown)","Close inline code before adding a line break.":"Đóng mã nội tuyến trước khi thêm ngắt dòng.","This cell text would change the table structure. Add a space before the separator in Markdown.":"Văn bản ô này sẽ thay đổi cấu trúc bảng. Thêm dấu cách trước dấu phân cách trong Markdown.","Alt text":"Văn bản thay thế","Link text (Markdown)":"Văn bản liên kết (Markdown)","Image URL":"URL hình ảnh","Link URL":"URL liên kết","URL":"URL","Edit linked image":"Chỉnh sửa hình ảnh được liên kết","Edit image":"Chỉnh sửa hình ảnh","Video URL":"URL của video","Invalid video URL.":"URL của video không hợp lệ.","Watch on YouTube":"Xem trên YouTube","Edit link":"Chỉnh sửa liên kết","Enter text without a closing bracket.":"Nhập văn bản không có dấu ngoặc đóng.","Enter an HTTP or HTTPS URL without spaces or parentheses.":"Nhập URL HTTP hoặc HTTPS không có dấu cách hoặc dấu ngoặc đơn.","Number of columns (2–8)":"Số cột (2–8)","Header {number}":"Tiêu đề cột {number}","Cell":"Ô","Open…":"Mở…","New":"Mới","Print…":"In…","Close":"Đóng","File":"Tệp","About Markdown Vision…":"Về Markdown Vision…","Quit Markdown Vision":"Thoát khỏi Markdown Vision","Quit":"Thoát","Help":"Trợ giúp","Could not enumerate system fonts":"Không thể liệt kê phông chữ hệ thống","No system fonts found":"Không tìm thấy phông chữ hệ thống","Could not open document":"Không thể mở tài liệu","The document could not be opened. Your current changes are still available. {message}":"Không thể mở được tài liệu này. Những thay đổi hiện tại của bạn vẫn có sẵn. {message}","Discard your unsaved changes and close Markdown Vision?":"Bỏ các thay đổi chưa lưu và đóng Markdown Vision?","Discard your unsaved changes and quit Markdown Vision?":"Bỏ các thay đổi chưa lưu và thoát Markdown Vision?","Unknown confirmation request":"Yêu cầu xác nhận không xác định","Keep editing":"Tiếp tục chỉnh sửa","Discard":"Bỏ thay đổi","Unsaved changes":"Những thay đổi chưa được lưu","The document is no longer open. Use Save As.":"Tài liệu không còn mở nữa. Sử dụng Lưu dưới dạng.","This file has mixed line endings or invalid UTF-8. Use Save As.":"Tệp này dùng nhiều kiểu kết thúc dòng hoặc có mã hóa UTF-8 không hợp lệ. Chọn “Lưu dưới dạng”.","Saving through a symbolic link is not supported. Use Save As.":"Lưu thông qua liên kết tượng trưng không được hỗ trợ. Sử dụng Lưu dưới dạng.","Invalid destination":"Điểm đến không hợp lệ","The destination changed on disk. Use Save As to preserve your edits.":"Tệp đích trên đĩa đã thay đổi. Chọn “Lưu dưới dạng” để giữ các chỉnh sửa của bạn.","The update process failed.":"Quá trình cập nhật không thành công.","Could not restore the open document.":"Không thể khôi phục tài liệu đang mở.","Could not restart Markdown Vision.":"Không thể khởi động lại Markdown Vision.","Restart is not available on this platform.":"Khởi động lại không có sẵn trên nền tảng này.","The update information is invalid.":"Thông tin cập nhật không hợp lệ.","Automatic updates require an installed DEB or RPM package.":"Cập nhật tự động yêu cầu cài đặt gói DEB hoặc RPM.","This architecture is not supported.":"Kiến trúc này không được hỗ trợ.","Could not identify the Linux distribution.":"Không thể xác định bản phân phối Linux.","The RPM package manager is unavailable.":"Trình quản lý gói RPM không khả dụng.","Markdown Vision is not installed as a compatible RPM package.":"Markdown Vision chưa được cài đặt dưới dạng gói RPM tương thích.","This update is not newer than the installed package.":"Bản cập nhật này không mới hơn gói đã cài đặt.","The Debian package manager is unavailable.":"Trình quản lý gói Debian không khả dụng.","Markdown Vision is not installed as a DEB package.":"Markdown Vision chưa được cài đặt dưới dạng gói DEB.","Could not determine the installed version.":"Không thể xác định phiên bản đã cài đặt.","Could not compare package versions.":"Không thể so sánh các phiên bản gói.","Could not create a temporary download folder.":"Không thể tạo thư mục tải xuống tạm thời.","Could not start the download.":"Không thể bắt đầu tải xuống.","The update could not be downloaded.":"Không thể tải xuống bản cập nhật.","Could not verify the update.":"Không thể xác minh bản cập nhật.","The downloaded update failed verification.":"Xác minh bản cập nhật đã tải xuống không thành công.","Could not inspect the update package.":"Không thể kiểm tra gói cập nhật.","The downloaded package has unexpected metadata.":"Gói đã tải xuống có siêu dữ liệu không mong muốn.","Version":"Phiên bản","Could not start the system installer.":"Không thể khởi động trình cài đặt hệ thống.","Installation was cancelled or failed. Please try again.":"Quá trình cài đặt đã bị hủy hoặc không thành công. Vui lòng thử lại.","Could not verify the installed update.":"Không thể xác minh bản cập nhật đã cài đặt.","The installer did not update Markdown Vision to the expected version.":"Trình cài đặt không cập nhật Markdown Vision lên phiên bản dự kiến.","Automatic DEB updates are only available on Linux.":"Cập nhật DEB tự động chỉ khả dụng trên Linux.","Markdown Vision Native":"Markdown Vision Native","Markdown Vision could not read this file.":"Markdown Vision không thể đọc tệp này.","Markdown files":"Tệp Markdown","Text files":"Tệp văn bản","All files":"Tất cả các tập tin","Save Markdown file":"Lưu tệp Markdown","This document is no longer open. Reopen the file or use Save As.":"Tài liệu này không còn mở nữa. Mở lại tệp hoặc sử dụng Lưu dưới dạng.","Use Save As to create a UTF-8 copy of this file.":"Sử dụng Lưu dưới dạng để tạo bản sao UTF-8 của tệp này.","This file uses mixed line endings. Use Save As to create a copy with consistent line endings.":"Tệp này dùng nhiều kiểu xuống dòng. Chọn “Lưu dưới dạng” để tạo bản sao dùng cùng một kiểu xuống dòng.","Windows could not open the Save As dialog.":"Windows không thể mở hộp thoại Lưu dưới dạng.","The draft could not be encoded as UTF-8.":"Không thể mã hóa bản nháp thành UTF-8.","Windows could not read the selected destination.":"Windows không thể đọc đích đã chọn.","The file changed on disk or is unavailable. Use Save As to keep your edits in a separate copy.":"Tệp đã thay đổi trên đĩa hoặc không có sẵn. Sử dụng Lưu dưới dạng để giữ các chỉnh sửa của bạn trong một bản sao riêng.","Windows could not save the file. Check that the file is writable, or use Save As.":"Windows không thể lưu tệp. Kiểm tra xem tệp có thể ghi được hay không hoặc sử dụng Lưu dưới dạng.","Windows could not restore the original file during the save. The original is at {path}.":"Windows không thể khôi phục tệp gốc trong quá trình lưu. Bản gốc có tại {path}.","The save request could not be completed.":"Yêu cầu lưu không thể hoàn thành.","Markdown Vision could not prepare its application files in your local app data folder.":"Markdown Vision không thể chuẩn bị các tệp ứng dụng trong thư mục dữ liệu ứng dụng cục bộ của bạn.","Microsoft Edge WebView2 Runtime is required.":"Cần có môi trường chạy Microsoft Edge WebView2.","Markdown Vision could not start. {error}":"Markdown Vision không thể khởi động. {error}","Unknown native method: {method}":"Phương thức gốc không xác định: {method}","Heading {level}":"Tiêu đề {level}","Remove link":"Xóa liên kết","link text":"văn bản liên kết"}},
};
// END GENERATED LOCALE PREVIEW
// BEGIN GENERATED PAGED SELECTION NOTICE
const pagedSelectionMessages = {
  "ar": "هذا التحديد كبير جدًا لتحريره في نافذة المصدر المحدودة الحالية. قلّص التحديد وحاول مرة أخرى.",
  "zh-hans": "此选区过大，无法在当前受限的源代码窗口中编辑。请缩小选区后重试。",
  "zh-hant": "此選取範圍過大，無法在目前受限的原始碼視窗中編輯。請縮小選取範圍後再試一次。",
  "cs": "Tento výběr je příliš velký na úpravu v aktuálním omezeném okně zdroje. Zmenšete výběr a zkuste to znovu.",
  "nl": "Deze selectie is te groot om in het huidige beperkte bronvenster te bewerken. Verklein de selectie en probeer het opnieuw.",
  "fr": "Cette sélection est trop grande pour être modifiée dans la fenêtre source limitée actuelle. Réduisez la sélection et réessayez.",
  "de": "Diese Auswahl ist zu groß, um sie im aktuellen begrenzten Quellfenster zu bearbeiten. Verkleinern Sie die Auswahl und versuchen Sie es erneut.",
  "hi": "मौजूदा सीमित स्रोत विंडो में संपादित करने के लिए यह चयन बहुत बड़ा है। चयन छोटा करें और फिर कोशिश करें।",
  "id": "Pilihan ini terlalu besar untuk diedit di jendela sumber terbatas saat ini. Perkecil pilihan dan coba lagi.",
  "it": "Questa selezione è troppo grande per essere modificata nella finestra sorgente limitata attuale. Riduci la selezione e riprova.",
  "ja": "この選択範囲は現在の制限付きソースウィンドウで編集するには大きすぎます。選択範囲を縮小して、もう一度お試しください。",
  "ko": "이 선택 영역은 현재 제한된 소스 창에서 편집하기에 너무 큽니다. 선택 영역을 줄이고 다시 시도하세요.",
  "pl": "To zaznaczenie jest zbyt duże, aby edytować je w bieżącym ograniczonym oknie źródła. Zmniejsz zaznaczenie i spróbuj ponownie.",
  "pt-br": "Esta seleção é grande demais para ser editada na janela de origem limitada atual. Reduza a seleção e tente novamente.",
  "ru": "Это выделение слишком велико для редактирования в текущем ограниченном окне исходного кода. Уменьшите выделение и попробуйте снова.",
  "es": "Esta selección es demasiado grande para editarla en la ventana de código fuente limitada actual. Reduzca la selección e inténtelo de nuevo.",
  "sv": "Markeringen är för stor för att redigeras i det aktuella begränsade källfönstret. Minska markeringen och försök igen.",
  "th": "ส่วนที่เลือกมีขนาดใหญ่เกินกว่าจะแก้ไขในหน้าต่างแหล่งข้อมูลที่จำกัดในขณะนี้ โปรดย่อส่วนที่เลือกแล้วลองอีกครั้ง",
  "tr": "Bu seçim geçerli sınırlı kaynak penceresinde düzenlenemeyecek kadar büyük. Seçimi küçültüp yeniden deneyin.",
  "uk": "Це виділення завелике для редагування в поточному обмеженому вікні джерела. Зменште виділення й спробуйте ще раз.",
  "vi": "Lựa chọn này quá lớn để chỉnh sửa trong cửa sổ nguồn giới hạn hiện tại. Hãy thu nhỏ lựa chọn rồi thử lại.",
};
const pagedSelectionReplaceMessages = {
  "ar": "يمتد التحديد خارج المصدر المرئي. تحل الكتابة محل التحديد بالكامل.",
  "zh-hans": "选区超出可见源代码范围。输入会替换整个选区。",
  "zh-hant": "選取範圍超出可見原始碼。輸入會取代整個選取範圍。",
  "cs": "Výběr přesahuje viditelný zdrojový text. Psaní nahradí celý výběr.",
  "nl": "De selectie loopt buiten de zichtbare brontekst. Typen vervangt de hele selectie.",
  "fr": "La sélection dépasse le texte source visible. La saisie remplace toute la sélection.",
  "de": "Die Auswahl reicht über den sichtbaren Quelltext hinaus. Die Eingabe ersetzt die gesamte Auswahl.",
  "hi": "चयन दिखाई देने वाले स्रोत से आगे तक है। टाइप करने पर पूरा चयन बदल जाएगा।",
  "id": "Pilihan melampaui sumber yang terlihat. Mengetik akan mengganti seluruh pilihan.",
  "it": "La selezione si estende oltre il testo sorgente visibile. La digitazione sostituisce l’intera selezione.",
  "ja": "選択範囲は表示中のソースの外まで続いています。入力すると選択範囲全体が置き換わります。",
  "ko": "선택 영역이 보이는 원본 범위를 벗어납니다. 입력하면 전체 선택 영역이 바뀝니다.",
  "pl": "Zaznaczenie wykracza poza widoczny tekst źródłowy. Pisanie zastąpi całe zaznaczenie.",
  "pt-br": "A seleção vai além do código-fonte visível. A digitação substitui toda a seleção.",
  "ru": "Выделение выходит за пределы видимого исходного текста. Ввод заменит всё выделение.",
  "es": "La selección se extiende fuera del texto fuente visible. Al escribir se reemplaza toda la selección.",
  "sv": "Markeringen sträcker sig utanför den synliga källtexten. Det du skriver ersätter hela markeringen.",
  "th": "ส่วนที่เลือกยาวเกินข้อความต้นฉบับที่มองเห็น การพิมพ์จะแทนที่ส่วนที่เลือกทั้งหมด",
  "tr": "Seçim görünür kaynak metnin dışına uzanıyor. Yazmak seçimin tamamını değiştirir.",
  "uk": "Виділення виходить за межі видимого вихідного тексту. Введення замінить усе виділення.",
  "vi": "Vùng chọn kéo dài ngoài phần mã nguồn hiển thị. Nhập văn bản sẽ thay thế toàn bộ vùng chọn.",
};
// END GENERATED PAGED SELECTION NOTICE

const rendererRecoveryNoticeSource = 'Markdown Vision restarted after the document view stopped unexpectedly. The original file remains on disk; unsaved edits could not be recovered.';
const rendererRecoveryNotice = Object.freeze({
  // BEGIN GENERATED RENDERER RECOVERY NOTICE
  "ar": "أُعيد تشغيل Markdown Vision بعد توقف عرض المستند بشكل غير متوقع. لا يزال الملف الأصلي على القرص؛ وتعذر استرداد التعديلات غير المحفوظة.",
  "zh-hans": "文档视图意外停止后，Markdown Vision 已重新启动。原文件仍保存在磁盘上；无法恢复未保存的编辑。",
  "zh-hant": "文件檢視意外停止後，Markdown Vision 已重新啟動。原始檔案仍保存在磁碟上；無法復原未儲存的編輯。",
  "cs": "Markdown Vision se restartoval po neočekávaném zastavení zobrazení dokumentu. Původní soubor zůstává na disku; neuložené úpravy se nepodařilo obnovit.",
  "nl": "Markdown Vision is opnieuw gestart nadat de documentweergave onverwacht stopte. Het oorspronkelijke bestand staat nog op schijf; niet-opgeslagen bewerkingen konden niet worden hersteld.",
  "fr": "Markdown Vision a redémarré après l’arrêt inattendu de l’affichage du document. Le fichier d’origine est toujours sur le disque ; les modifications non enregistrées n’ont pas pu être récupérées.",
  "de": "Markdown Vision wurde neu gestartet, nachdem die Dokumentansicht unerwartet beendet wurde. Die Originaldatei ist weiterhin auf dem Datenträger; nicht gespeicherte Änderungen konnten nicht wiederhergestellt werden.",
  "hi": "दस्तावेज़ दृश्य अप्रत्याशित रूप से रुकने के बाद Markdown Vision पुनः शुरू हुआ। मूल फ़ाइल डिस्क पर बनी हुई है; सहेजे नहीं गए बदलाव वापस नहीं लाए जा सके।",
  "id": "Markdown Vision dimulai ulang setelah tampilan dokumen berhenti secara tak terduga. File asli tetap ada di disk; perubahan yang belum disimpan tidak dapat dipulihkan.",
  "it": "Markdown Vision è stato riavviato dopo l'arresto imprevisto della visualizzazione del documento. Il file originale è ancora sul disco; non è stato possibile recuperare le modifiche non salvate.",
  "ja": "ドキュメントの表示が予期せず停止したため、Markdown Vision を再起動しました。元のファイルはディスク上に残っていますが、未保存の編集内容は復元できませんでした。",
  "ko": "문서 보기가 예기치 않게 중지되어 Markdown Vision이 다시 시작되었습니다. 원본 파일은 디스크에 남아 있지만 저장하지 않은 편집 내용은 복구할 수 없습니다.",
  "pl": "Markdown Vision uruchomiono ponownie po nieoczekiwanym zatrzymaniu widoku dokumentu. Oryginalny plik nadal znajduje się na dysku; nie można było odzyskać niezapisanych zmian.",
  "pt-br": "O Markdown Vision foi reiniciado após a exibição do documento parar inesperadamente. O arquivo original continua no disco; não foi possível recuperar as edições não salvas.",
  "ru": "Markdown Vision перезапустился после неожиданной остановки отображения документа. Исходный файл остался на диске; несохранённые изменения восстановить не удалось.",
  "es": "Markdown Vision se reinició después de que la vista del documento se detuviera inesperadamente. El archivo original sigue en el disco; no se pudieron recuperar los cambios sin guardar.",
  "sv": "Markdown Vision startades om efter att dokumentvyn oväntat slutade fungera. Originalfilen finns kvar på disken; ändringar som inte sparats kunde inte återställas.",
  "th": "Markdown Vision เริ่มต้นใหม่หลังจากมุมมองเอกสารหยุดทำงานโดยไม่คาดคิด ไฟล์ต้นฉบับยังคงอยู่บนดิสก์ แต่ไม่สามารถกู้คืนการแก้ไขที่ยังไม่ได้บันทึกได้",
  "tr": "Belge görünümü beklenmedik biçimde durduktan sonra Markdown Vision yeniden başlatıldı. Özgün dosya diskte duruyor; kaydedilmemiş düzenlemeler kurtarılamadı.",
  "uk": "Markdown Vision перезапущено після неочікуваної зупинки перегляду документа. Оригінальний файл залишився на диску; незбережені зміни не вдалося відновити.",
  "vi": "Markdown Vision đã khởi động lại sau khi chế độ xem tài liệu dừng đột ngột. Tệp gốc vẫn còn trên đĩa; không thể khôi phục các chỉnh sửa chưa lưu.",
  // END GENERATED RENDERER RECOVERY NOTICE
});

function resolveSystemLanguage(languages = navigator.languages?.length ? navigator.languages : [navigator.language], fallback = 'en') {
  for (const value of languages || []) {
    if (typeof value !== 'string') continue;
    try {
      // POSIX locale names may include both a codeset and a modifier, for
      // example zh_TW.UTF-8@traditional. They are not valid BCP 47 tags.
      const tag = value.trim().replace(/\.[^@]+(?=@|$)/, '').replace(/@.*$/, '').replaceAll('_', '-');
      const locale = typeof Intl.Locale === 'function' ? new Intl.Locale(tag) : null;
      if (!locale && !/^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/i.test(tag)) continue;
      const parts = tag.toLowerCase().split('-');
      const base = locale ? locale.language.toLowerCase() : parts[0];
      if (base === 'en') return 'en';
      if (base === 'zh') {
        const script = (locale?.script || (typeof locale?.maximize === 'function' ? locale.maximize().script : '') || '').toLowerCase()
          || parts.find(part => part === 'hant' || part === 'hans')
          || (parts.some(part => ['tw', 'hk', 'mo'].includes(part)) ? 'hant' : 'hans');
        return script === 'hant' ? 'zh-hant' : 'zh-hans';
      }
      if (base === 'pt') return 'pt-br';
      if (Object.hasOwn(previewMessages, base)) return base;
    } catch {
      // Skip invalid operating system language tags and try the next choice.
    }
  }
  return fallback;
}

const forcedLanguage = counterPreview || window.__markdownVisionLanguageOverride || window.desktop?.languageOverride;
const preferredPreview = (forcedLanguage && resolveSystemLanguage([forcedLanguage], null)) || resolveSystemLanguage();
const counterLocale = Object.hasOwn(previewMessages, preferredPreview) ? preferredPreview : 'en';
root.lang = counterLocale;
function resolveFontLocale(values) {
  for (const value of values || []) {
    if (typeof value !== 'string') continue;
    try {
      const tag = value.trim().replace(/\.[^@]+(?=@|$)/, '').replace(/@.*$/, '').replaceAll('_', '-');
      const locale = typeof Intl.Locale === 'function' ? new Intl.Locale(tag) : null;
      const parts = tag.toLowerCase().split('-');
      const language = locale?.language?.toLowerCase() || parts[0];
      if (!/^[a-z]{2,3}$/.test(language)) continue;
      if (language === 'zh') {
        const region = (locale?.region || parts.find((part) => /^[a-z]{2}$/.test(part)) || '').toUpperCase();
        const script = (locale?.script || locale?.maximize?.().script || parts.find((part) => /^(hans|hant)$/i.test(part)) || '').toLowerCase();
        if (['HK', 'MO'].includes(region)) return 'zh-hk';
        return script === 'hant' || ['TW'].includes(region) ? 'zh-hant' : 'zh-hans';
      }
      return language;
    } catch {
      // Ignore malformed system locale values and try the next one.
    }
  }
  return null;
}
const preferredFontLocale = resolveFontLocale(forcedLanguage ? [forcedLanguage] : [
  ...(navigator.languages || []), navigator.language
]) || counterLocale;
const cyrillicFontLocales = new Set(['az', 'ba', 'be', 'bg', 'kk', 'ky', 'mk', 'mn', 'ru', 'sr', 'tg', 'tt', 'uk', 'uz']);
// Keep the user's chosen face first; these installed-font names only supply glyphs it lacks.
const languageFontFallbacks = {
  'zh-hans': {
    sans: ['Noto Sans CJK SC', 'Noto Sans SC', 'PingFang SC', 'Microsoft YaHei UI', 'Microsoft YaHei', 'SimHei', 'WenQuanYi Zen Hei'],
    serif: ['Noto Serif CJK SC', 'Noto Serif SC', 'Songti SC', 'SimSun', 'NSimSun'],
    mono: ['Noto Sans Mono CJK SC']
  },
  'zh-hant': {
    sans: ['Noto Sans CJK TC', 'Noto Sans TC', 'PingFang TC', 'Microsoft JhengHei UI', 'Microsoft JhengHei', 'MingLiU'],
    serif: ['Noto Serif CJK TC', 'Noto Serif TC', 'Songti TC', 'PMingLiU', 'MingLiU'],
    mono: ['Noto Sans Mono CJK TC']
  },
  'zh-hk': {
    sans: ['Noto Sans CJK HK', 'Noto Sans HK', 'PingFang HK', 'PingFang TC', 'Microsoft JhengHei UI', 'Microsoft JhengHei', 'MingLiU'],
    serif: ['Noto Serif CJK HK', 'Noto Serif HK', 'Songti HK', 'Songti TC', 'PMingLiU', 'MingLiU'],
    mono: ['Noto Sans Mono CJK HK']
  },
  ja: {
    sans: ['Noto Sans CJK JP', 'Noto Sans JP', 'Hiragino Sans', 'Hiragino Kaku Gothic ProN', 'Yu Gothic UI', 'Yu Gothic', 'Meiryo'],
    serif: ['Noto Serif CJK JP', 'Noto Serif JP', 'Hiragino Mincho ProN', 'Yu Mincho', 'MS Mincho'],
    mono: ['Noto Sans Mono CJK JP', 'Osaka-Mono']
  },
  ko: {
    sans: ['Noto Sans CJK KR', 'Noto Sans KR', 'Apple SD Gothic Neo', 'Malgun Gothic', 'Gulim'],
    serif: ['Noto Serif CJK KR', 'Noto Serif KR', 'AppleMyungjo', 'Batang'],
    mono: ['Noto Sans Mono CJK KR']
  },
  th: { sans: ['Noto Sans Thai', 'Thonburi', 'Leelawadee UI', 'Tahoma'], serif: ['Noto Serif Thai', 'Thonburi', 'Leelawadee UI', 'Tahoma'], mono: [] },
  hi: { sans: ['Noto Sans Devanagari', 'Nirmala UI', 'Kohinoor Devanagari'], serif: ['Noto Serif Devanagari', 'Kohinoor Devanagari'], mono: [] },
  mr: { sans: ['Noto Sans Devanagari', 'Nirmala UI', 'Kohinoor Devanagari'], serif: ['Noto Serif Devanagari', 'Kohinoor Devanagari'], mono: [] },
  ne: { sans: ['Noto Sans Devanagari', 'Nirmala UI', 'Kohinoor Devanagari'], serif: ['Noto Serif Devanagari', 'Kohinoor Devanagari'], mono: [] },
  bn: { sans: ['Noto Sans Bengali', 'Nirmala UI'], serif: ['Noto Serif Bengali', 'Nirmala UI'], mono: [] },
  as: { sans: ['Noto Sans Bengali', 'Nirmala UI'], serif: ['Noto Serif Bengali', 'Nirmala UI'], mono: [] },
  pa: { sans: ['Noto Sans Gurmukhi', 'Nirmala UI'], serif: ['Noto Serif Gurmukhi', 'Nirmala UI'], mono: [] },
  gu: { sans: ['Noto Sans Gujarati', 'Nirmala UI'], serif: ['Noto Serif Gujarati', 'Nirmala UI'], mono: [] },
  ta: { sans: ['Noto Sans Tamil', 'Latha', 'Kohinoor Tamil'], serif: ['Noto Serif Tamil', 'Latha', 'Kohinoor Tamil'], mono: [] },
  te: { sans: ['Noto Sans Telugu', 'Gautami'], serif: ['Noto Serif Telugu', 'Gautami'], mono: [] },
  kn: { sans: ['Noto Sans Kannada', 'Tunga'], serif: ['Noto Serif Kannada', 'Tunga'], mono: [] },
  ml: { sans: ['Noto Sans Malayalam', 'Kartika'], serif: ['Noto Serif Malayalam', 'Kartika'], mono: [] },
  or: { sans: ['Noto Sans Oriya', 'Noto Sans Odia'], serif: ['Noto Serif Oriya', 'Noto Serif Odia'], mono: [] },
  si: { sans: ['Noto Sans Sinhala', 'Iskoola Pota'], serif: ['Noto Serif Sinhala', 'Iskoola Pota'], mono: [] },
  km: { sans: ['Noto Sans Khmer', 'Khmer Sangam MN', 'Khmer UI'], serif: ['Noto Serif Khmer', 'Khmer Sangam MN', 'Khmer UI'], mono: [] },
  lo: { sans: ['Noto Sans Lao', 'Lao Sangam MN'], serif: ['Noto Serif Lao', 'Lao Sangam MN'], mono: [] },
  my: { sans: ['Noto Sans Myanmar', 'Myanmar Text'], serif: ['Noto Serif Myanmar', 'Myanmar Text'], mono: [] },
  bo: { sans: ['Noto Sans Tibetan', 'Kailasa'], serif: ['Noto Serif Tibetan', 'Kailasa'], mono: [] },
  ar: { sans: ['Noto Sans Arabic', 'Geeza Pro', 'Arial'], serif: ['Noto Naskh Arabic', 'Arabic Typesetting', 'Geeza Pro'], mono: [] },
  fa: { sans: ['Noto Sans Arabic', 'Geeza Pro', 'Tahoma'], serif: ['Noto Naskh Arabic', 'Arabic Typesetting', 'Geeza Pro'], mono: [] },
  ur: { sans: ['Noto Sans Arabic', 'Nirmala UI'], serif: ['Noto Nastaliq Urdu', 'Noto Naskh Arabic', 'Nirmala UI'], mono: [] },
  ps: { sans: ['Noto Sans Arabic', 'Nirmala UI'], serif: ['Noto Naskh Arabic', 'Nirmala UI'], mono: [] }
};
function fontFamilyList(names) {
  return names.map((name) => `"${name.replace(/["\\]/g, '')}"`).join(', ');
}
function localeFontFallbacks(style) {
  const language = preferredFontLocale.startsWith('zh-') ? preferredFontLocale : preferredFontLocale.split('-')[0];
  if (cyrillicFontLocales.has(language)) {
    // Arboryx focuses on extended Latin; let the OS provide its Cyrillic face.
    return style === 'mono' ? 'monospace' : style === 'sans' ? 'sans-serif' : 'serif';
  }
  const families = languageFontFallbacks[language];
  const names = [];
  if (families) {
    const localeFamilies = style === 'mono'
      ? [...(families.mono || []), ...(families.sans || [])]
      : (families[style] || families.sans || []);
    names.push(...localeFamilies);
  }
  return fontFamilyList(names);
}
const localeUiFontFallback = localeFontFallbacks('sans');
if (localeUiFontFallback) root.style.setProperty('--locale-ui-font-fallback', localeUiFontFallback);
const counterNumber = new Intl.NumberFormat(counterLocale);
const counterPlural = new Intl.PluralRules(counterLocale);
const counterMessages = previewMessages[counterLocale] ?? {
  words: { one: '{count} word', other: '{count} words' },
  search: { one: '{count} match', other: '{count} matches' },
  fixedFonts: { one: '{count} fixed-width font available.', other: '{count} fixed-width fonts available.' },
  proportionalFonts: { one: '{count} variable-width font available.', other: '{count} variable-width fonts available.' },
  fontMatches: { one: '{count} match for "{query}".', other: '{count} matches for "{query}".' },
  noFixedFonts: 'No fixed-width fonts match "{query}".',
  noProportionalFonts: 'No variable-width fonts match "{query}".',
  fontLoading: 'Loading installed fonts…',
  fontName: 'Enter the name of any installed font.',
  position: '{current} of {total}',
  scopedPosition: '{current} of {total} · {scope}',
  sourceOnly: 'Markdown only',
  visualOnly: 'Visual only',
  sizePx: '{size} px',

  cursor: 'Ln {line}, Col {column}',
  saving: 'Saving…',
  unsaved: 'Unsaved',
  saved: 'Saved',
};

function counterText(key, values = {}) {
  const message = counterMessages[key];
  if (typeof message === 'string') return formatInterfaceText(message, values);
  // Brazilian Portuguese uses a plural noun for an explicit zero count,
  // although CLDR's cardinal rule groups zero with one.
  const category = counterLocale === 'pt-br' && values.count === 0
    ? 'other' : counterPlural.select(values.count);
  return formatInterfaceText(message[category] ?? message.other, values);
}

function formatInterfaceText(template, values, isolate = true) {
  return template.replace(/\{(\w+)\}/g, (placeholder, name) => {
    if (!Object.hasOwn(values, name)) return placeholder;
    const value = values[name];
    const formatted = typeof value === 'number' ? counterNumber.format(value) : value;
    // Isolate inserted numbers and font queries in the RTL preview.
    return isolate && counterLocale === 'ar' ? '\u2068' + formatted + '\u2069' : formatted;
  });
}

const readerMemoryFallbackSource = 'Memory is limited. This section is shown as Markdown source.';
const isolatedPrintOutOfMemorySource = 'The isolated Print renderer ran out of memory.';
const isolatedPrintRendererStoppedSource = 'The isolated Print renderer stopped unexpectedly. Your document remains open.';
// BEGIN GENERATED READER MEMORY FALLBACK
const readerMemoryFallbackMessages = {
  "ar": "الذاكرة محدودة. يُعرض هذا القسم كمصدر Markdown.",
  "zh-hans": "内存有限。此部分将以 Markdown 源码显示。",
  "zh-hant": "記憶體有限。此區段將以 Markdown 原始碼顯示。",
  "cs": "Paměť je omezená. Tato část se zobrazuje jako zdroj Markdownu.",
  "nl": "Er is weinig geheugen beschikbaar. Deze sectie wordt als Markdown-bron weergegeven.",
  "fr": "La mémoire est limitée. Cette section s’affiche en source Markdown.",
  "de": "Der Arbeitsspeicher ist knapp. Dieser Abschnitt wird als Markdown-Quelltext angezeigt.",
  "hi": "मेमोरी सीमित है। यह अनुभाग Markdown स्रोत के रूप में दिखाया गया है।",
  "id": "Memori terbatas. Bagian ini ditampilkan sebagai sumber Markdown.",
  "it": "La memoria è limitata. Questa sezione viene mostrata come sorgente Markdown.",
  "ja": "メモリが不足しています。このセクションは Markdown ソースとして表示されます。",
  "ko": "메모리가 부족합니다. 이 섹션은 Markdown 원본으로 표시됩니다.",
  "pl": "Pamięć jest ograniczona. Ta sekcja jest wyświetlana jako źródło Markdown.",
  "pt-br": "A memória está limitada. Esta seção é exibida como código-fonte Markdown.",
  "ru": "Память ограничена. Этот раздел отображается как исходный текст Markdown.",
  "es": "La memoria es limitada. Esta sección se muestra como código fuente Markdown.",
  "sv": "Minnet är begränsat. Det här avsnittet visas som Markdown-källa.",
  "th": "หน่วยความจำมีจำกัด ส่วนนี้จะแสดงเป็นซอร์ส Markdown",
  "tr": "Bellek sınırlı. Bu bölüm Markdown kaynağı olarak gösteriliyor.",
  "uk": "Пам’ять обмежена. Цей розділ показано як вихідний текст Markdown.",
  "vi": "Bộ nhớ có hạn. Phần này được hiển thị dưới dạng mã nguồn Markdown.",
};
// END GENERATED READER MEMORY FALLBACK
// BEGIN GENERATED ISOLATED PRINT OOM MESSAGE
const isolatedPrintOutOfMemoryMessages = {
  "ar": "نفدت ذاكرة العارض المعزول للطباعة.",
  "zh-hans": "隔离打印渲染进程的内存已耗尽。",
  "zh-hant": "隔離列印算繪程序的記憶體已耗盡。",
  "cs": "V samostatném vykreslovacím procesu tisku došla paměť.",
  "nl": "Het geheugen van het geïsoleerde Print-rendererproces is op.",
  "fr": "Le processus de rendu d’impression isolé a manqué de mémoire.",
  "de": "Dem isolierten Druck-Renderer ist der Arbeitsspeicher ausgegangen.",
  "hi": "अलग प्रिंट रेंडरर की मेमोरी समाप्त हो गई।",
  "id": "Memori perender Cetak terisolasi telah habis.",
  "it": "La memoria del processo di rendering di stampa isolato è esaurita.",
  "ja": "分離された印刷レンダラーのメモリが不足しました。",
  "ko": "격리된 인쇄 렌더러의 메모리가 부족합니다.",
  "pl": "W odizolowanym procesie renderowania wydruku zabrakło pamięci.",
  "pt-br": "A memória do renderizador de impressão isolado acabou.",
  "ru": "В изолированном процессе подготовки печати закончилась память.",
  "es": "El proceso aislado de impresión se quedó sin memoria.",
  "sv": "Den isolerade utskriftsrenderaren fick slut på minne.",
  "th": "หน่วยความจำของตัวแสดงผลการพิมพ์แบบแยกหมดแล้ว",
  "tr": "Yalıtılmış yazdırma işleyicisinin belleği tükendi.",
  "uk": "В ізольованому процесі підготовки друку закінчилася пам’ять.",
  "vi": "Bộ kết xuất bản in riêng biệt đã hết bộ nhớ.",
};
// END GENERATED ISOLATED PRINT OOM MESSAGE

function interfaceText(source, values = {}, isolate = true) {
  const text = source === rendererRecoveryNoticeSource
    ? rendererRecoveryNotice[counterLocale] ?? source
    : source === readerMemoryFallbackSource
      ? readerMemoryFallbackMessages[counterLocale] ?? source
    : source === isolatedPrintOutOfMemorySource
      ? isolatedPrintOutOfMemoryMessages[counterLocale] ?? source
    : source === isolatedPrintRendererStoppedSource
      ? counterMessages.ui?.[source] ?? source
    : source === 'The selection extends beyond the visible source. Typing replaces the entire selection.'
      ? pagedSelectionReplaceMessages[counterLocale] ?? source
    : counterMessages.ui?.[source]
      ?? (source === 'This selection is too large to edit in the current bounded source window. Reduce the selection and try again.'
        ? pagedSelectionMessages[counterLocale] ?? source : source);
  const mac = /Mac|iPhone|iPad/i.test(`${navigator.platform} ${navigator.userAgent}`);
  return formatInterfaceText(mac ? text.replace(/\bAlt\+Enter/g, '⌥+Enter') : text, values, isolate);
}

const recoveryPrefix = 'Windows could not restore the original file during the save. The original is at ';
const unknownNativeMethodPrefix = 'Unknown native method: ';

function localizedNativeError(error) {
  const message = typeof error === 'string' ? error
    : typeof error?.message === 'string' ? error.message : String(error);
  if (message.startsWith(recoveryPrefix) && message.length > recoveryPrefix.length) {
    return interfaceText(
      'Windows could not restore the original file during the save. The original is at {path}.',
      { path: message.slice(recoveryPrefix.length) },
    );
  }
  if (message.startsWith(unknownNativeMethodPrefix) && message.length > unknownNativeMethodPrefix.length) {
    return interfaceText('Unknown native method: {method}', {
      method: message.slice(unknownNativeMethodPrefix.length),
    });
  }
  return interfaceText(message);
}

function isKnownNativeError(error) {
  const message = typeof error === 'string' ? error
    : typeof error?.message === 'string' ? error.message : String(error);
  return Object.values(previewMessages).some(locale => Object.hasOwn(locale.ui || {}, message))
    || message === 'This selection is too large to edit in the current bounded source window. Reduce the selection and try again.'
    || (message.startsWith(recoveryPrefix) && message.length > recoveryPrefix.length)
    || (message.startsWith(unknownNativeMethodPrefix) && message.length > unknownNativeMethodPrefix.length);
}

function setLocalizedErrorStatus(element, template, error) {
  const marker = '\uE000';
  const [before, after] = interfaceText(template, { error: marker }).split(marker);
  const detail = document.createElement('bdi');
  detail.lang = isKnownNativeError(error) ? counterLocale : '';
  detail.textContent = localizedNativeError(error);
  element.replaceChildren(before, detail, after || '');
}

function setInterfaceLanguage(element, direction = false) {
  element.lang = counterLocale;
  if (counterLocale === 'ar') element.dir = direction ? 'rtl' : 'auto';
}

const accessibleInterfaceLabels = new Map();
const accessibleLabelPrefix = `mv-interface-${Math.random().toString(36).slice(2)}-`;
function localizedAccessibleText(label) {
  let node = accessibleInterfaceLabels.get(label);
  if (!node) {
    node = document.createElement('span');
    node.id = `${accessibleLabelPrefix}${accessibleInterfaceLabels.size + 1}`;
    node.hidden = true;
    node.lang = counterLocale;
    node.textContent = label;
    document.body.append(node);
    accessibleInterfaceLabels.set(label, node);
  }
  return node.id;
}

function setLocalizedAccessibleLabel(element, source, alreadyLocalized = false) {
  const label = alreadyLocalized ? source : interfaceText(source);
  element.setAttribute('aria-label', label);
  element.setAttribute('aria-labelledby', localizedAccessibleText(label));
}

function setLocalizedAccessibleDescription(element, source) {
  element.setAttribute('aria-describedby', localizedAccessibleText(interfaceText(source)));
}

function applySharedInterfacePreview() {
  if (counterLocale === 'en') return;
  const targets = document.querySelectorAll([
    '#editorTools', '#editorTools button', '#editorToggle', '#newFileButton', '#openButton',
    '#printButton', '#themeButton', '.about-menu summary', '#editorWorkspace', '.editor-views',
    '.editor-views button', '#editorSave', '#editorSaveAs', '#editorSourcePane', '#editorSourcePane h2',
    '#markdownSource', '#editorDivider', '.preview-pane', '#editorPreview', '#visualRestriction',
    '#visualRestrictionSource', '#visualRestrictionDismiss', '#newFileDialog h2', '#newFileDialog p', '#closeDialog h2',
    '#visualSectionNavigation', '#visualSectionNavigation button',
    '#newFileDialog button', '#closeDialog button', '#fileName', '#openErrorTitle', '#openErrorClose',
    '#recoveryDialogTitle', '#recoveryDialog button',
    '.about-panel > :not(#installedVersion)',
  ].join(', '));
  for (const control of targets) {
    // These containers also hold user text, whose language can differ from the interface.
    if (!control.matches('#editorWorkspace, #editorSourcePane, #markdownSource, .preview-pane, #editorPreview, #fileName')) {
      setInterfaceLanguage(control, control.matches('#newFileDialog h2, #newFileDialog p, #closeDialog h2, .about-panel > *'));
    }
    for (const attribute of ['title', 'aria-label']) {
      if (control.hasAttribute(attribute)) {
        const source = control.getAttribute(attribute);
        if (attribute === 'aria-label' && control.matches('#editorWorkspace, #editorSourcePane, #markdownSource, .preview-pane, #editorPreview')) {
          setLocalizedAccessibleLabel(control, source);
        } else {
          control.setAttribute(attribute, interfaceText(source));
        }
      }
    }
    if (!control.children.length && control.textContent.trim()) {
      control.textContent = interfaceText(control.textContent.trim());
    }
  }
  setInterfaceLanguage(elements.printStatus, true);
  setInterfaceLanguage($('#editorSaveError'), true);
  setInterfaceLanguage($('#editorDirty'), true);
  setInterfaceLanguage($('.editor-status'), true);
  const installedVersion = $('#installedVersion');
  setInterfaceLanguage(installedVersion, true);
  installedVersion.textContent = interfaceText('Version {version}', { version: installedVersion.dataset.version });
  $('#editorDivider').setAttribute('aria-valuetext', interfaceText('{percent}% Markdown', { percent: 50 }));
}

if (counterLocale !== 'en') {
  const direction = counterLocale === 'ar' ? 'rtl' : 'ltr';
  // Mirror interface controls without imposing a direction on document text
  // or changing the physical positions described by the split-view labels.
  $('.topbar').dir = direction;
  $('.editor-header').dir = direction;
  $('.editor-status').dir = direction;
  setInterfaceLanguage($('#newFileDialog'), true);
  elements.searchPanel.lang = counterLocale;
  elements.searchPanel.dir = direction;
  elements.searchButton.lang = counterLocale;
  elements.settingsPanel.lang = counterLocale;
  elements.settingsPanel.dir = direction;
  elements.settingsButton.lang = counterLocale;
  const labels = [
    [elements.searchButton, counterMessages.searchText],
    [elements.searchPanel, counterMessages.searchPanel],
    [elements.searchInput, counterMessages.searchText],
    [elements.previousSearchMatch, counterMessages.previousMatch],
    [elements.nextSearchMatch, counterMessages.nextMatch],
    [elements.closeSearch, counterMessages.closeSearch],
    [elements.settingsPanel, counterMessages.settings],
    [elements.settingsButton, counterMessages.settings],
    [elements.closeSettings, counterMessages.closeSettings],
    [elements.fontInput, counterMessages.proportionalFont],
    [elements.monoFontInput, counterMessages.fixedFont],
    [elements.autoFontSize, counterMessages.automaticTextSize],
    [elements.autoReadingWidth, counterMessages.automaticPageWidth],
  ];
  for (const [element, label] of labels) {
    if ([elements.searchInput, elements.fontInput, elements.monoFontInput].includes(element)) {
      setLocalizedAccessibleLabel(element, label, true);
    } else {
      element.setAttribute('aria-label', label);
    }
    if (element.hasAttribute('title')) element.title = label;
  }
  elements.searchInput.placeholder = counterMessages.searchText;
  const settingsHeading = $('.settings-heading strong');
  settingsHeading.textContent = counterMessages.settings;
  settingsHeading.dir = direction;
  $('#fontInputLabel').textContent = counterMessages.proportionalFont;
  $('#monoFontInputLabel').textContent = counterMessages.fixedFont;
  for (const [id, label] of [
    ['fontSize', counterMessages.textSize],
    ['lineHeight', counterMessages.lineSpacing],
    ['readingWidth', counterMessages.pageWidth],
  ]) {
    const caption = $(`label[for="${id}"]`);
    caption.firstChild.textContent = label + ' ';
    caption.dir = direction;
  }
  for (const checkbox of [elements.autoFontSize, elements.autoReadingWidth]) {
    const caption = checkbox.closest('label');
    caption.lastChild.textContent = ' ' + counterMessages.automatic;
    caption.dir = direction;
  }
  for (const target of [
    elements.searchCount, elements.fontStatus, elements.monoFontStatus,
    $('#editorStats'), $('#editorCursor'), $('#editorDirty'),
  ]) {
    target.lang = counterLocale;
    target.dir = direction;
  }
  elements.fontStatus.textContent = counterMessages.proportionalHint;
  elements.monoFontStatus.textContent = counterMessages.fixedHint;
  elements.searchCount.textContent = counterText('search', { count: 0 });
  $('#editorStats').textContent = counterText('words', { count: 0 });
  $('#editorCursor').textContent = counterText('cursor', { line: 1, column: 1 });
}
// Search queries and font names can use a different script from the interface.
for (const field of [elements.searchInput, elements.fontInput, elements.monoFontInput]) {
  field.dir = 'auto';
  field.lang = '';
  if (counterLocale === 'en') setLocalizedAccessibleLabel(field, field.getAttribute('aria-label'), true);
}
applySharedInterfacePreview();
if (counterLocale === 'ar') {
  $('.editor-views').dir = 'rtl';
  $('#editorTools').dir = 'rtl';
}
applyShortcutLabels();

const legacyFonts = {
  serif: 'Georgia',
  sans: 'Arial',
  mono: 'Consolas',
  humanist: 'Segoe UI'
};
const defaults = {
  theme: 'dark',
  font: 'Arboryx',
  monoFont: 'Arboryx Mono',
  size: 'auto',
  line: '1.75',
  width: 'auto',
};
const preferenceStorageKey = 'markdown-vision-preferences';
const fontCacheStorageKey = 'markdown-vision-font-cache';
const fontCacheTtlMs = 7 * 24 * 60 * 60 * 1000;
const linuxReadingDefaults = window.__markdownVisionPlatform === 'linux';
if (linuxReadingDefaults) root.dataset.platform = 'linux';
const preferences = mergePreferences(readLocalPreferences());
let fittedReadingLayout = null;
let preferenceLoadPending = Boolean(window.desktop?.getPreferences);
let preferenceNativeAvailable = true;
let preferenceSnapshot = { ...preferences };
const preferenceEdits = new Set();
let preferenceWrite = Promise.resolve();
let fontLoadPromise = null;
let installedFonts = [];
let fontLoadFailed = false;
const fontPickers = [
  { key: 'system', input: elements.fontInput, suggestions: elements.fontSuggestions, status: elements.fontStatus, preference: 'font' },
  { key: 'mono', input: elements.monoFontInput, suggestions: elements.monoFontSuggestions, status: elements.monoFontStatus, preference: 'monoFont' }
];
const fontSuggestionStates = new Map(fontPickers.map((picker) => [picker.key, { items: [], activeIndex: -1, open: false }]));
let searchMatchCount = 0;
let activeSearchMatchIndex = -1;
let editorSearchPending = false;
let editorSearchProgressPercent = 0;
let readerSearchPending = false;
let readerSearchProgressPercent = 0;
let readerSearchAbort = null;
let largeSearchGeneration = 0;
let largeSearchNavigationGeneration = 0;
let largeSearchMatches = null;
let hasReaderDomSearchHighlights = false;
let currentDocument = null;
let openingDocument = false;
let activeDocumentOpen = null;
let activeDocumentOpenHandoff = null;
const documentOpenOperations = new Set();
const closedDocumentReadSessions = new WeakSet();
let activeReadSessionId = null;
// Reusing a large print DOM as the Reader avoids parsing time but creates a
// full document tree and then compresses it in one burst. Keep that shortcut
// for small files; larger documents return through the progressive store renderer.
const MAX_PRINT_TREE_CACHE_SOURCE_CODE_UNITS = 32 * 1024 * 1024;
// Range indexing is much faster than streamed Markdown parsing, so it gets a
// small share of the combined bar instead of making the render look like a reset.
const DOCUMENT_READ_PROGRESS_SHARE = 0.1;
let showOpeningDocumentStatus = false;
let preparedDocumentMarkdown = null;
let largeMarkdownReferences = null;
let largeMarkdownWorker = null;
let largeMarkdownPaused = false;
let resumeLargeMarkdownBatch = null;
let largeMarkdownFirstBatchResolve = null;
let largeMarkdownCancelHandler = null;
let largeMarkdownProgressTimer = null;
let readerPageVirtualizer = null;
let readerMarkdownContextIndex = null;
let recentMarkdownContextIndices = [];
let markdownContextRebuild = null;
let markdownContextRebuildTimer = null;
let markdownContextRebuildGeneration = 0;
let markdownContextRebuildSuspended = false;
let markdownContextRebuildDeferred = false;
// While the Reader scans the store, a context rebuild waits: two full passes
// over a large document at once would double its memory.
let markdownContextScanHold = null;
// The Reader's scan record: page records of the store revision the Reader
// was scanned at. For each later revision reached by edits (Undo and Redo
// included), spans holds the edits composed into one changed span,
// { start, end, delta }: new offsets [start, end) hold all the changed text,
// and old offsets after it are new offsets minus delta. The Reader rescans
// only around that span (renderAfterStoreScan). Documents with link aliases
// or footnotes keep no record: their pages depend on text anywhere.
let readerScanRecord = null;
const SCAN_RECORD_MAX_REVISIONS = 4096;

// Replaces the scan record, releasing the old one's hold on its storage.
function setReaderScanRecord(record) {
  if (readerScanRecord && readerScanRecord !== record) readerScanRecord.release();
  readerScanRecord = record;
}

function noteScanRecordEdit(store, edit, removedLength, insertedLength) {
  const record = readerScanRecord;
  if (!record || record.store !== store) return;
  if (!record.spans.has(edit.previousRevision) || record.spans.size >= SCAN_RECORD_MAX_REVISIONS) {
    setReaderScanRecord(null);
    return;
  }
  const span = record.spans.get(edit.previousRevision);
  const start = edit.start;
  const change = insertedLength - removedLength;
  let next;
  if (!span) next = { start, end: start + insertedLength, delta: change };
  else {
    const mappedEnd = span.end <= start ? span.end
      : span.end >= start + removedLength ? span.end + change : start + insertedLength;
    next = { start: Math.min(span.start, start), end: Math.max(mappedEnd, start + insertedLength), delta: span.delta + change };
  }
  record.spans.set(edit.revision, next);
}
let printPreparing = false;
let printRequestPending = false;
let lastPrintBusyState = false;
let printSnapshot = null;
let renderedForPrint = null;
let renderedReaderStore = null;
let preparedPrintDocument = null;
const isolatedPrintSnapshots = new Map();
let isolatedPrintSnapshotSequence = 0;
let cleanedReferenceStorage = false;
let documentReferenceGeneration = null;

function releaseDocumentReferenceGeneration() {
  documentReferenceGeneration?.dispose();
  documentReferenceGeneration = null;
}

window.addEventListener('pagehide', event => {
  if (!event.persisted) releaseDocumentReferenceGeneration();
});

function retainDocumentReferenceGeneration(worker, store, revision, descriptor) {
  if (currentDocument?.documentStore !== store || store.revision !== revision) return false;
  const generation = new window.MarkdownVisionMarkdownContext.MarkdownReferenceGeneration(worker, store, revision);
  generation.storageName = descriptor.storageName;
  generation.semanticContextJson = descriptor.semanticContextJson;
  generation.semanticContextRevision = revision;
  releaseDocumentReferenceGeneration();
  documentReferenceGeneration = generation;
  return true;
}

function referenceGenerationFor(store) {
  return documentReferenceGeneration?.store === store ? documentReferenceGeneration : null;
}

// Bytes read from open files, for the QA driver: an edit should read about
// as much in a 1 GB file as in a small one.
const fileReadStats = { bytes: 0, reads: 0 };
function countFileReads(readRange) {
  return async (offset) => {
    const bytes = await readRange(offset);
    if (bytes?.byteLength) { fileReadStats.bytes += bytes.byteLength; fileReadStats.reads += 1; }
    return bytes;
  };
}

function createMarkdownWorker() {
  const worker = new Worker('large-markdown-worker.js');
  if (typeof window.crypto?.randomUUID !== 'function') return worker;
  let storage;
  try { storage = window.indexedDB; } catch { return worker; }
  if (!storage) return worker;
  const locks = window.navigator.locks;
  if (locks && !cleanedReferenceStorage) {
    cleanedReferenceStorage = true;
    void window.MarkdownVisionMarkdownPageStream.MarkdownReferenceStorage.removeAbandoned(storage, locks).catch(() => {});
  }
  const name = `markdown-vision-references-${locks ? 'locked-' : ''}${window.crypto.randomUUID()}`;
  const terminate = worker.terminate.bind(worker);
  worker.terminate = () => {
    terminate();
    const remove = () => window.MarkdownVisionMarkdownPageStream.MarkdownReferenceStorage.remove(storage, name);
    void (locks ? locks.request(name, remove) : remove()).catch(() => {});
  };
  worker.postMessage({ type: 'configure-reference-storage', name });
  return worker;
}

function cancelMarkdownContextRebuild() {
  markdownContextRebuildGeneration += 1;
  clearTimeout(markdownContextRebuildTimer);
  markdownContextRebuildTimer = null;
  const job = markdownContextRebuild;
  markdownContextRebuild = null;
  if (!job) return;
  clearTimeout(job.timer);
  clearTimeout(job.progressTimer);
  job.abort.abort();
  if (!job.retainWorker) job.worker.terminate();
  job.release();
}

// Rebuilds the editor's context index from the Reader's scan record without
// a markdown-it pass: the pages before the changed span keep their ranges,
// the scan worker rescans from the page before the span until it meets an
// old page start, and the pages after are shifted. The record is only read
// (the Reader's next refresh still uses it). Returns false whenever the
// region could change document-wide context, and the caller runs the full
// pass.
// Classifies one scan page for the editor: the scan cuts pages where parsing
// restarts exactly, so the page's own source gives its context ranges.
let scanContextParser = null;
async function classifyScanPage(store, start, end, revision, references) {
  const Scan = window.MarkdownVisionScanIndex;
  const rendering = window.markdownVisionRendering;
  if (!Scan?.MarkdownScanIndex || !rendering?.headingText || typeof window.markdownit !== 'function') return null;
  const text = await store.readTextRange(start, end, { revision, maxChars: end - start });
  if (typeof text !== 'string' || text.length !== end - start) return null;
  if (!scanContextParser) {
    scanContextParser = window.markdownit({ html: true, linkify: true, maxNesting: 100 }).use(window.markdownitFootnote);
    rendering.configureGfmLinks(scanContextParser);
  }
  const ranges = [];
  let complete = true;
  const scan = new Scan.MarkdownScanIndex({ parser: scanContextParser, headingText: rendering.headingText,
    pageChars: text.length + 1, maxPageChars: Math.max(text.length + 1, 1024 * 1024), startOffset: start,
    references: references || null, maxContextRanges: Number.MAX_SAFE_INTEGER,
    onPage: (page) => {
      if (page.contextOverflow || !Array.isArray(page.contextRanges)) complete = false;
      else for (const range of page.contextRanges) ranges.push(range);
    } });
  scan.push(text);
  scan.finish();
  return complete && scan.eligible ? ranges : null;
}

function createScanContextIndex(store, revision, pageStarts, length, references) {
  const Index = window.MarkdownVisionMarkdownContext?.ScanContextIndex;
  if (!Index || !pageStarts.length) return null;
  let notifyTimer = null;
  try {
    return new Index(store, revision, { pageStarts, length,
      classify: (start, end, pageRevision) => classifyScanPage(store, start, end, pageRevision, references),
      // Pages classified for a query: let the toolbar ask again. This is not
      // a new document context, so the preview does not re-render.
      onPageReady: (index) => {
        if (notifyTimer !== null) return;
        notifyTimer = setTimeout(() => {
          notifyTimer = null;
          if (readerMarkdownContextIndex !== index || currentDocument?.documentStore !== store) return;
          document.dispatchEvent(new CustomEvent('markdownvision:markdowncontextready', {
            detail: { documentId: currentDocument.documentId, revision: store.revision, complete: false },
          }));
        }, 16);
      } });
  } catch {
    return null;
  }
}

async function rebuildContextFromScanRecord(store, revision, generation) {
  const record = readerScanRecord;
  const Scan = window.MarkdownVisionScanIndex;
  const Index = window.MarkdownVisionMarkdownContext?.ScanContextIndex;
  if (record?.store !== store || !record.spans.has(revision) || !Scan?.planRegionScan || !Index
      || /\.json$/i.test(currentDocument?.name || '')) return false;
  const span = record.spans.get(revision);
  const length = store.length;
  let release = null;
  try { release = await store.retainRevision(revision); } catch { release = null; }
  if (typeof release !== 'function') return false;
  let collector = null;
  const job = { store, revision, mode: 'scan', abort: new AbortController(), timer: null, progressTimer: null,
    worker: { terminate: () => collector?.dispose() }, release };
  const current = () => markdownContextRebuild === job && generation === markdownContextRebuildGeneration
    && currentDocument?.documentStore === store && store.revision === revision && !job.abort.signal.aborted;
  if (generation !== markdownContextRebuildGeneration || currentDocument?.documentStore !== store
      || store.revision !== revision) {
    release();
    return true;
  }
  markdownContextRebuild = job;
  const started = performance.now();
  try {
    const light = record.pages.map((page) => ({ sourceStart: page.start, sourceEnd: page.end }));
    let plan = { first: light.length, delta: 0 };
    let rest = light.length;
    const regionPages = [];
    if (span) {
      const oldEnd = span.end - span.delta;
      plan = Scan.planRegionScan(light, span.start, oldEnd, span.end - span.start);
      if (!plan) return false;
      const cuts = [];
      for (const page of light) if (page.sourceStart > oldEnd) cuts.push(page.sourceStart + span.delta);
      let abandoned = false;
      collector = createIndexingContextCollector(length, {
        onIndexPage: (message) => { regionPages.push(message); },
        onIndexAbandoned: () => { abandoned = true; },
        region: { start: plan.regionStart, references: record.references, cutOffsets: Float64Array.from(cuts) },
      });
      for (let start = plan.regionStart; start < length && !collector.converged && !abandoned;) {
        const end = Math.min(length, start + 256 * 1024);
        const text = await store.readTextRange(start, end, { revision, maxChars: end - start, signal: job.abort.signal });
        if (!current()) return true;
        await collector.append(text, start);
        start = end;
      }
      if (abandoned || !current()) return !current();
      const result = await collector.finish(collector.offset);
      result?.worker?.terminate();
      if (!current()) return true;
      if (!result?.indexed || result.aliases || result.footnoteCount) return false;
      rest = result.convergedAt === null ? light.length : plan.oldIndexAt(result.convergedAt);
      if (rest < 0 || !Scan.mergeRegionScan(light, plan, regionPages, result.convergedAt)) return false;
      for (let index = plan.first; index < rest; index += 1) if (record.definesSomething(index)) return false;
      for (const page of regionPages) {
        if (page.referenceDefinitions > 0 || page.footnoteAssignments?.length > 0
            || page.contextRanges?.some((range) => range.kind === 'footnote-definition')) return false;
      }
    }
    const pageStarts = new Float64Array(plan.first + regionPages.length + (light.length - rest));
    let count = 0;
    for (let pageIndex = 0; pageIndex < plan.first; pageIndex += 1) pageStarts[count++] = light[pageIndex].sourceStart;
    for (const page of regionPages) pageStarts[count++] = page.sourceStart;
    for (let pageIndex = rest; pageIndex < light.length; pageIndex += 1) pageStarts[count++] = light[pageIndex].sourceStart + plan.delta;
    const index = createScanContextIndex(store, revision, pageStarts, length, record.references);
    if (!index) return false;
    index.setDocumentReferences(record.references || {});
    // Pages outside the edit keep their classification.
    const previousIndex = readerMarkdownContextIndex;
    const previousPages = previousIndex?.pageRanges?.size ?? null;
    const adopted = await index.adoptPagesFrom(previousIndex).catch(() => 0);
    if (!current()) { index.dispose(); return true; }
    if (referenceGenerationFor(store)) releaseDocumentReferenceGeneration();
    rememberMarkdownContextIndex(readerMarkdownContextIndex);
    readerMarkdownContextIndex = index;
    sweepScanContextIndices();
    console.debug('Markdown context rebuilt from the scan:', `${regionPages.length} pages rescanned in`,
      `${Math.round(performance.now() - started)} ms, ${adopted} of ${previousPages ?? 'no'} classified pages kept`,
      previousIndex?.constructor?.name || 'none', previousIndex?.baseRevision, revision);
    document.dispatchEvent(new CustomEvent('markdownvision:markdowncontextready', {
      detail: { documentId: currentDocument.documentId, revision },
    }));
    return true;
  } catch {
    return !current();
  } finally {
    if (markdownContextRebuild === job) {
      markdownContextRebuild = null;
      collector?.dispose();
      release();
    }
  }
}

function rememberMarkdownContextIndex(index) {
  if (index && !index.invalid && index.complete) {
    recentMarkdownContextIndices = [index, ...recentMarkdownContextIndices.filter((item) => item !== index)].slice(0, 2);
  }
  sweepScanContextIndices();
}

// A scan context index holds its revision; release the ones nothing uses.
// Callers assign the new index right after remembering the old one, so the
// sweep runs once the current task is done.
let scanContextSweepTimer = null;
function sweepScanContextIndices() {
  if (scanContextSweepTimer !== null) return;
  scanContextSweepTimer = setTimeout(() => {
    scanContextSweepTimer = null;
    const live = window.MarkdownVisionMarkdownContext?.ScanContextIndex?.live;
    if (!live) return;
    for (const index of [...live]) {
      if (index !== readerMarkdownContextIndex && !recentMarkdownContextIndices.includes(index)
          && markdownContextRebuild?.index !== index) index.dispose();
    }
  }, 0);
}

function scheduleMarkdownContextRebuild(store, edit = null) {
  cancelMarkdownContextRebuild();
  if (markdownContextScanHold) {
    markdownContextScanHold.deferred = true;
    return;
  }
  if (markdownContextRebuildSuspended) {
    markdownContextRebuildDeferred = true;
    return;
  }
  if (!store || currentDocument?.documentStore !== store || typeof store.retainRevision !== 'function'
      || !window.MarkdownVisionMarkdownContext?.MarkdownContextIndex) return;
  const generation = markdownContextRebuildGeneration;
  markdownContextRebuildTimer = setTimeout(async () => {
    markdownContextRebuildTimer = null;
    if (currentDocument?.documentStore !== store) return;
    const revision = store.revision;
    let worker;
    let release;
    let index;
    let length;
    let referencePages;
    let existing;
    try {
      existing = readerMarkdownContextIndex?.store === store ? readerMarkdownContextIndex : null;
      const reused = await existing?.reuseIdenticalSource(revision).catch(() => null);
      if (generation !== markdownContextRebuildGeneration
          || currentDocument?.documentStore !== store || store.revision !== revision) return;
      if (reused) {
        rememberMarkdownContextIndex(existing);
        readerMarkdownContextIndex = reused;
        document.dispatchEvent(new CustomEvent('markdownvision:markdowncontextready', {
          detail: { documentId: currentDocument.documentId, revision },
        }));
        return;
      }
      if (await rebuildContextFromScanRecord(store, revision, generation)) return;
      if (generation !== markdownContextRebuildGeneration
          || currentDocument?.documentStore !== store || store.revision !== revision) return;
      referencePages = await existing?.planDestinationEdit(edit).catch(() => null);
      release = await store.retainRevision(revision);
      if (typeof release !== 'function') throw new Error('The document revision could not be retained');
      if (generation !== markdownContextRebuildGeneration
          || currentDocument?.documentStore !== store || store.revision !== revision) {
        release();
        return;
      }
      worker = createMarkdownWorker();
      length = store.length;
      index = new window.MarkdownVisionMarkdownContext.MarkdownContextIndex(store, revision);
    } catch {
      worker?.terminate();
      if (typeof release === 'function') release();
      return;
    }
    const isJson = /\.json$/i.test(currentDocument?.name || '');
    const job = { store, revision, worker, release, abort: new AbortController(),
      mode: !isJson && store.needsDocumentContext ? 'collect' : 'render', length, index, timer: null,
      progressTimer: null };
    if (job.mode === 'render') index.setDocumentReferences({});
    markdownContextRebuild = job;
    const current = () => markdownContextRebuild === job && currentDocument?.documentStore === store
      && store.revision === revision && !job.abort.signal.aborted;
    const stop = () => { if (markdownContextRebuild === job) cancelMarkdownContextRebuild(); };
    const notifyProgress = () => {
      if (job.progressTimer !== null) return;
      job.progressTimer = setTimeout(() => {
        job.progressTimer = null;
        if (current() && job.mode === 'render') {
          document.dispatchEvent(new CustomEvent('markdownvision:markdowncontextready', {
            detail: { documentId: currentDocument.documentId, revision, complete: false },
          }));
        }
      }, 100);
    };
    const armTimeout = () => {
      clearTimeout(job.timer);
      job.timer = setTimeout(stop, 30_000);
    };
    const stream = new window.MarkdownVisionMarkdownContext.MarkdownSession({
      worker, length, pageChars: LARGE_MARKDOWN_STREAM_CHARS, current,
      read: (start, end) => store.readTextRange(start, end, { revision, maxChars: end - start, signal: job.abort.signal }),
      options: () => ({ contextOnly: true, returnContext: true, retainReferenceGeneration: true,
        plainCode: isJson, codeInfo: 'json' }),
      onContext: (data, mode) => {
        if (job.mode === 'collect') job.index.referencePages = data.candidateRanges ?? data.context?.candidateRanges ?? null;
        job.mode = mode;
        if (mode === 'render' && referencePages && existing === readerMarkdownContextIndex && current()
            && existing.publishDestinationContext(edit, data.context)) {
          document.dispatchEvent(new CustomEvent('markdownvision:markdowncontextready', {
            detail: { documentId: currentDocument.documentId, revision },
          }));
          stop();
          return false;
        }
        if (mode === 'render') {
          if (data.spilledReferences || data.spilledAliases || data.spilledFootnotes) {
            if (data.references) job.index.setDocumentReferences(data.references);
          } else if (!job.index.setSemanticContext(data.context)) {
            throw new Error('The Markdown semantic context revision changed');
          }
        }
        armTimeout();
      },
      onRenderRecord: indexRecord,
      onProgress: armTimeout, onError: stop,
    });
    worker.onerror = stop;
    worker.onmessageerror = stop;
    worker.onmessage = ({ data }) => {
      if (!current()) return stop();
      try {
        if (data.type === 'error') return stop();
        if (stream.accept(data)) return;
        if (data.type === 'stream-done' && job.mode === 'render') {
          if (job.index.markComplete() && current()) {
            if (data.referenceGeneration) {
              job.retainWorker = retainDocumentReferenceGeneration(worker, store, revision, data.referenceGeneration);
            } else if (referenceGenerationFor(store)) releaseDocumentReferenceGeneration();
            rememberMarkdownContextIndex(readerMarkdownContextIndex);
            readerMarkdownContextIndex = job.index;
            if (largeMarkdownReferences?.store === store) largeMarkdownReferences = null;
            document.dispatchEvent(new CustomEvent('markdownvision:markdowncontextready', {
              detail: { documentId: currentDocument.documentId, revision },
            }));
          }
          return stop();
        }
      } catch { stop(); }
    };
    function indexRecord(data) {
        if (!['stream-context-page', 'stream-code', 'stream-paragraph', 'stream-source-block'].includes(data.type)) return;
        const ranges = Array.isArray(data.contextRanges) ? data.contextRanges.slice() : [];
        if (data.type === 'stream-code') ranges.push({ start: data.sourceStart, end: data.sourceEnd, kind: 'code' });
        if (data.type === 'stream-source-block' && !Array.isArray(data.contextRanges)) {
          ranges.push({ start: data.sourceStart, end: data.sourceEnd, kind: 'unknown' });
        }
        if (data.sourceEnd > data.sourceStart) {
          if (!job.index.addPage(data.sourceStart, data.sourceEnd, ranges,
            { overflow: data.contextOverflow === true
              || (['stream-context-page', 'stream-source-block'].includes(data.type) && !Array.isArray(data.contextRanges)) })) stop();
          else notifyProgress();
        }
    }
    try { armTimeout(); stream.start(job.mode, {}, false, referencePages); } catch { stop(); }
  }, 750);
}
const printDetailOpenState = new WeakMap();
const printImageLoadingState = new WeakMap();
let printStatusTimer = null;
let activePrintController = null;

function readLocalPreferences() {
  try {
    const value = JSON.parse(localStorage.getItem(preferenceStorageKey) || '{}');
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  } catch {
    return {};
  }
}

function needsLinuxReadingMigration(stored) {
  return linuxReadingDefaults && stored?.readingDefaultsVersion !== '1';
}

function needsTypefaceMigration(stored) {
  return stored?.font === 'Jaspara' || stored?.monoFont === 'Jaspara Mono';
}

function mergePreferences(stored) {
  const merged = { ...defaults, ...stored };
  delete merged.language;
  merged.font = legacyFonts[merged.font] || merged.font;
  if (merged.font === 'Jaspara') merged.font = defaults.font;
  if (merged.monoFont === 'Jaspara Mono') merged.monoFont = defaults.monoFont;
  if (needsLinuxReadingMigration(stored)) {
    // Earlier versions saved both factory defaults as if they were manual.
    if (merged.size === '18' && merged.width === '720') {
      merged.size = 'auto';
      merged.width = 'auto';
    }
    merged.readingDefaultsVersion = '1';
  }
  return merged;
}

async function loadPreferences() {
  if (!window.desktop?.getPreferences) return;
  try {
    const stored = await window.desktop.getPreferences();
    if (stored && typeof stored === 'object') {
      const merged = mergePreferences(stored);
      for (const key of preferenceEdits) merged[key] = preferences[key];
      Object.assign(preferences, merged);
      applyPreferences();
      try {
        localStorage.setItem(preferenceStorageKey, JSON.stringify(preferences));
      } catch {}
    }
    preferenceLoadPending = false;
    preferenceSnapshot = { ...preferences };
    if (!stored || preferenceEdits.size || needsLinuxReadingMigration(stored) || needsTypefaceMigration(stored)) persistNativePreferences();
  } catch {
    preferenceLoadPending = false;
    preferenceNativeAvailable = false;
    preferenceSnapshot = { ...preferences };
  }
}

function persistNativePreferences() {
  if (!preferenceNativeAvailable || !window.desktop?.savePreferences) return;
  const snapshot = { ...preferences };
  preferenceWrite = preferenceWrite.catch(() => {}).then(() => window.desktop.savePreferences(snapshot));
  void preferenceWrite.catch(() => {});
}

function savePreferences() {
  if (preferenceLoadPending) {
    for (const key of Object.keys(defaults)) {
      if (preferenceSnapshot[key] !== preferences[key]) preferenceEdits.add(key);
    }
  }
  preferenceSnapshot = { ...preferences };
  try {
    localStorage.setItem(preferenceStorageKey, JSON.stringify(preferences));
  } catch {}
  if (!preferenceLoadPending) persistNativePreferences();
}

function applyFontStyle(preference, fontValue = preferences[preference]) {
  const safeFont = String(fontValue || defaults[preference]).replace(/["'\\]/g, '');
  if (preference === 'font') {
    const fallback = localeFontFallbacks('serif');
    const fontStack = safeFont === 'system-ui'
      ? ['system-ui', fallback, 'serif'].filter(Boolean).join(', ')
      : [`"${safeFont}"`, fallback, 'serif'].filter(Boolean).join(', ');
    root.style.setProperty('--reader-font', fontStack);
  } else {
    const fallback = localeFontFallbacks('mono');
    const fontStack = safeFont === 'monospace'
      ? [fallback, 'ui-monospace', 'SFMono-Regular', 'Consolas', 'monospace'].filter(Boolean).join(', ')
      : [`"${safeFont}"`, fallback, 'ui-monospace', 'SFMono-Regular', 'Consolas', 'monospace'].filter(Boolean).join(', ');
    root.style.setProperty('--reader-mono-font', fontStack);
  }
}

function updateReadingControls() {
  const style = getComputedStyle(elements.markdownOutput);
  const settings = [
    [elements.autoFontSize, elements.fontSize, elements.fontSizeOutput, preferences.size, style.fontSize],
    [elements.autoReadingWidth, elements.readingWidth, elements.readingWidthOutput, preferences.width, style.maxWidth]
  ];
  for (const [automatic, slider, output, setting, effective] of settings) {
    automatic.checked = setting === 'auto';
    const pixels = Math.round(parseFloat(effective));
    slider.disabled = automatic.checked;
    slider.value = automatic.checked ? String(pixels) : setting;
    output.value = counterText('sizePx', { size: pixels });
    slider.setAttribute('aria-valuetext', output.value);
  }
}

function applyPreferences() {
  root.dataset.theme = preferences.theme;
  applyFontStyle('font');
  applyFontStyle('monoFont');
  root.style.setProperty('--reader-size', preferences.size === 'auto' ? fittedReadingLayout?.size || '' : `${preferences.size}px`);
  root.style.setProperty('--reader-line', preferences.line);
  root.style.setProperty('--reader-width', preferences.width === 'auto' ? fittedReadingLayout?.width || '' : `${preferences.width}px`);
  elements.fontInput.value = preferences.font;
  elements.monoFontInput.value = preferences.monoFont;
  elements.lineHeight.value = preferences.line;
  elements.lineHeightOutput.value = new Intl.NumberFormat(counterLocale, { maximumFractionDigits: 2 }).format(Number(preferences.line));
  elements.lineHeight.setAttribute('aria-valuetext', elements.lineHeightOutput.value);
  updateReadingControls();
  const themeAction = preferences.theme === 'light' ? 'Switch to dark mode' : 'Switch to light mode';
  elements.themeButton.setAttribute('aria-label', interfaceText(themeAction));
  syncPictureSourcesToTheme();
  window.markdownVisionEditorSearch?.remeasure();
}

function readCachedFonts() {
  try {
    const cachedFonts = JSON.parse(localStorage.getItem(fontCacheStorageKey) || 'null');
    if (!cachedFonts || !Array.isArray(cachedFonts.fonts) || typeof cachedFonts.savedAt !== 'number') return null;
    if (!cachedFonts.fonts.length) return null;
    if ((Date.now() - cachedFonts.savedAt) > fontCacheTtlMs) return null;
    return cachedFonts.fonts;
  } catch {
    return null;
  }
}

function writeCachedFonts(fonts) {
  if (Array.isArray(fonts) && fonts.length) {
    localStorage.setItem(fontCacheStorageKey, JSON.stringify({ fonts, savedAt: Date.now() }));
  }
}

function normalizeFontName(value) {
  return String(value || '').normalize('NFC').trim().replace(/\s+/g, ' ').toLocaleLowerCase().normalize('NFC');
}

function getFontSuggestions(picker, query) {
  const normalizedQuery = normalizeFontName(query);
  const expectedWidthKind = picker.key === 'mono' ? 'Fixed-width' : 'Variable-width';
  const bundledFonts = picker.key === 'mono' ? ['Arboryx Mono'] : ['Arboryx'];
  const genericFont = picker.key === 'mono' ? 'monospace' : 'system-ui';
  const availableFonts = [...bundledFonts, genericFont, ...installedFonts.filter((font) =>
    !bundledFonts.includes(font) && font !== genericFont && getFontWidthKind(font) === expectedWidthKind)];
  if (!availableFonts.length) return [];
  if (!normalizedQuery) return availableFonts.slice(0, 200);

  const startsWithMatches = [];
  const wordMatches = [];
  const containsMatches = [];

  for (const font of availableFonts) {
    const normalizedFont = normalizeFontName(font);
    if (normalizedFont.startsWith(normalizedQuery)) {
      startsWithMatches.push(font);
      continue;
    }
    if (normalizedFont.split(/\s+/).some((word) => word.startsWith(normalizedQuery))) {
      wordMatches.push(font);
      continue;
    }
    if (normalizedFont.includes(normalizedQuery)) containsMatches.push(font);
  }

  return [...startsWithMatches, ...wordMatches, ...containsMatches];
}

const fontMeasureCanvas = document.createElement('canvas');
const fontMeasureContext = fontMeasureCanvas.getContext('2d');
const fontWidthKinds = new Map();

function getFontWidthKind(font) {
  if (fontWidthKinds.has(font)) return fontWidthKinds.get(font);
  let kind = 'Variable-width';
  if (fontMeasureContext) {
    fontMeasureContext.font = `16px "${String(font).replace(/["'\\]/g, '')}"`;
    const probe = ' iIl1W@#0oO.,:;';
    const widths = Array.from(probe, (character) => fontMeasureContext.measureText(character).width);
    if (Math.max(...widths) - Math.min(...widths) < 0.5) kind = 'Fixed-width';
  }
  fontWidthKinds.set(font, kind);
  return kind;
}

function closeFontSuggestions(picker = null) {
  for (const current of (picker ? [picker] : fontPickers)) {
    const state = fontSuggestionStates.get(current.key);
    state.open = false;
    state.activeIndex = -1;
    current.suggestions.hidden = true;
    current.input.setAttribute('aria-expanded', 'false');
    current.input.removeAttribute('aria-activedescendant');
  }
}

function openFontSuggestions(picker) {
  const state = fontSuggestionStates.get(picker.key);
  if (!state.items.length) {
    closeFontSuggestions(picker);
    return;
  }
  fontPickers.filter((current) => current !== picker).forEach((current) => closeFontSuggestions(current));
  state.open = true;
  picker.suggestions.hidden = false;
  picker.input.setAttribute('aria-expanded', 'true');
}

function renderFontSuggestions(picker, items) {
  const state = fontSuggestionStates.get(picker.key);
  state.items = items;
  if (!items.length) {
    picker.suggestions.replaceChildren();
    closeFontSuggestions(picker);
    return;
  }

  const activeIndex = Math.min(state.activeIndex, items.length - 1);
  state.activeIndex = activeIndex;
  picker.suggestions.replaceChildren(...items.map((font, index) => {
    const option = document.createElement('button');
    option.type = 'button';
    option.tabIndex = -1;
    option.id = `${picker.key}-font-option-${index}`;
    option.className = 'font-suggestion';
    option.setAttribute('role', 'option');
    option.setAttribute('aria-selected', String(index === activeIndex));
    option.dataset.font = font;
    const name = document.createElement('span');
    name.dir = 'auto';
    // Installed font names are supplied by the system, not the UI catalog.
    name.lang = '';
    name.textContent = font;
    option.append(name);
    return option;
  }));

  if (activeIndex >= 0) picker.input.setAttribute('aria-activedescendant', `${picker.key}-font-option-${activeIndex}`);
  else picker.input.removeAttribute('aria-activedescendant');
  openFontSuggestions(picker);
}

function updateFontSuggestions(picker, query = picker.input.value) {
  const suggestions = getFontSuggestions(picker, query);
  renderFontSuggestions(picker, suggestions);
  if (!installedFonts.length) {
    picker.status.textContent = counterText(fontLoadFailed ? 'fontName' : 'fontLoading');
    return;
  }
  const count = suggestions.length;
  const fixed = picker.key === 'mono';
  if (!normalizeFontName(query)) {
    picker.status.textContent = counterText(fixed ? 'fixedFonts' : 'proportionalFonts', { count });
  } else if (count > 0) {
    picker.status.textContent = counterText('fontMatches', { count, query });
  } else {
    picker.status.textContent = counterText(fixed ? 'noFixedFonts' : 'noProportionalFonts', { query });
  }
}

function updateAllFontSuggestions() {
  const focused = fontPickers.find((picker) => document.activeElement === picker.input);
  if (focused) updateFontSuggestions(focused);
}

function applySelectedFont(picker, font) {
  picker.input.value = font;
  preferences[picker.preference] = font.trim();
  applyPreferences();
  savePreferences();
  closeFontSuggestions(picker);
}

function moveFontSuggestion(picker, delta) {
  const state = fontSuggestionStates.get(picker.key);
  if (!state.items.length) return;
  if (!state.open) openFontSuggestions(picker);
  const lastIndex = state.items.length - 1;
  const nextIndex = state.activeIndex < 0
    ? (delta > 0 ? 0 : lastIndex)
    : (state.activeIndex + delta + state.items.length) % state.items.length;
  state.activeIndex = nextIndex;
  renderFontSuggestions(picker, state.items);
  document.getElementById(`${picker.key}-font-option-${nextIndex}`)?.scrollIntoView({ block: 'nearest' });
}

function escapeHtml(value) {
  return value.replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' })[char]);
}

const allowedHtmlTags = new Set([
  'a', 'abbr', 'b', 'bdi', 'bdo', 'blockquote', 'br', 'caption', 'cite', 'code', 'col', 'colgroup', 'dd', 'del', 'details', 'div', 'dl', 'dt',
  'em', 'figcaption', 'figure', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'hr', 'i', 'img', 'input', 'ins', 'kbd', 'li', 'mark', 'ol',
  'p', 'picture', 'pre', 's', 'section', 'small', 'source', 'span', 'strong', 'sub', 'summary', 'sup', 'table', 'tbody',
  'td', 'tfoot', 'th', 'thead', 'tr', 'u', 'ul', 'video'
]);
const allowedHtmlAttributes = new Set([
  'align', 'alt', 'aria-label', 'class', 'colspan', 'dir', 'height', 'href', 'lang', 'media', 'rel', 'rowspan', 'src', 'srcset',
  'checked', 'data-section-anchor', 'data-md-start', 'data-md-end', 'data-md-literal-start', 'data-code-info', 'data-code-detected', 'data-code-terminal-newline', 'disabled', 'id', 'open', 'start', 'style', 'target', 'title', 'type', 'width'
]);
const allowedStyleProperties = new Set([
  'align-items', 'background', 'background-color', 'color', 'display', 'font-size', 'font-weight', 'height',
  'justify-content', 'margin', 'margin-bottom', 'margin-left', 'margin-right', 'margin-top', 'max-width', 'padding',
  'padding-bottom', 'padding-left', 'padding-right', 'padding-top', 'text-align', 'text-decoration', 'width'
]);
const autoDirectionTags = new Set(['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'li', 'th', 'td']);
function isSafeUrl(value, allowFtp = false) {
  const url = String(value || '').trim();
  if (!url || /[\x00-\x1f\\]/.test(url) || url.startsWith('//')) return false;
  return /^(https?:|mailto:)/i.test(url) || (allowFtp && /^ftp:\/\//i.test(url)) || !/^[a-z][a-z\d+.-]*:/i.test(url);
}

const stagedImageUrls = new Map();
const stagedImageBlobs = new Map();
const MAX_STAGED_PRINT_IMAGE_BYTES = 25 * 1024 * 1024;
let activeIsolatedPrintSnapshot = null;
let activeIsolatedPrintImageUrls = [];
let activeIsolatedPrintImageUrlByPath = new Map();

function resolveDocumentImage(value) {
  if (stagedImageUrls.has(value)) return stagedImageUrls.get(value);
  const base = currentDocument?.imageBase;
  if (!base || !value || /^(?:[a-z][a-z\d+.-]*:|#)/i.test(value) || value.startsWith('//')) return value;
  const path = value.replace(/%5c/gi, '/').replace(/\\/g, '/').replace(/^\/+/, '');
  try {
    const resolved = new URL(path, base);
    if (resolved.origin !== new URL(base).origin) return value;
    // The native image handler reads a path beneath the Markdown file's folder;
    // query strings such as GitHub's ?raw=true are not part of that filename.
    if (resolved.protocol === 'mvimage:' || resolved.hostname === 'mvimage.localhost') {
      resolved.search = '';
      resolved.hash = '';
    }
    return resolved.href;
  } catch {
    return value;
  }
}

function sanitizeStyle(value) {
  return String(value || '')
    .split(';')
    .map((declaration) => declaration.trim())
    .filter(Boolean)
    .map((declaration) => {
      const separator = declaration.indexOf(':');
      if (separator < 1) return '';
      const property = declaration.slice(0, separator).trim().toLowerCase();
      const styleValue = declaration.slice(separator + 1).trim();
      if (!allowedStyleProperties.has(property)) return '';
      if (/url\s*\(|expression\s*\(|javascript:/i.test(styleValue)) return '';
      return `${property}: ${styleValue}`;
    })
    .filter(Boolean)
    .join('; ');
}

function sanitizeHtml(rawHtml, asFragment = false) {
  const template = document.createElement('template');
  template.innerHTML = rawHtml;
  const cleanElement = (node, inheritedDirection) => {
    const tagName = node.tagName.toLowerCase();
    if (tagName === 'iframe') {
      const src = node.getAttribute('src') || '';
      if (!/^https:\/\/www\.youtube-nocookie\.com\/embed\/[\w-]{11}(?:\?start=\d+)?$/.test(src)) {
        node.remove();
        return null;
      }
      for (const { name } of [...node.attributes]) node.removeAttribute(name);
      node.className = 'youtube-embed';
      node.title = interfaceText('Watch on YouTube');
      node.loading = 'lazy';
      node.referrerPolicy = 'strict-origin-when-cross-origin';
      node.allow = 'encrypted-media; picture-in-picture';
      node.allowFullscreen = true;
      node.src = src;
      return inheritedDirection;
    }
    if (!allowedHtmlTags.has(tagName)) {
      node.replaceWith(document.createTextNode(node.textContent || ''));
      return null;
    }

    for (let i = node.attributes.length - 1; i >= 0; i -= 1) {
      const attribute = node.attributes[i];
      const name = attribute.name.toLowerCase();
      let value = attribute.value;
      if (name.startsWith('on') || !allowedHtmlAttributes.has(name)) {
        node.removeAttribute(attribute.name);
        continue;
      }
      if (name === 'dir' && !/^(ltr|rtl|auto)$/i.test(value)) {
        node.removeAttribute(attribute.name);
        continue;
      }
      if (tagName === 'img' && name === 'src') value = resolveDocumentImage(value);
      const documentImage = tagName === 'img' && name === 'src' && currentDocument?.imageBase
        && value.startsWith(currentDocument.imageBase);
      const stagedImage = tagName === 'img' && name === 'src' && [...stagedImageUrls.values()].includes(value);
      if ((name === 'href' || name === 'src') && !isSafeUrl(value, tagName === 'a' && name === 'href') && !documentImage && !stagedImage) {
        node.removeAttribute(attribute.name);
        continue;
      }
      if (tagName === 'img' && name === 'src') {
        node.setAttribute('src', value);
      }
      if (name === 'srcset' && /javascript:/i.test(value)) {
        node.removeAttribute(attribute.name);
        continue;
      }
      if (name === 'style') {
        const cleanStyle = sanitizeStyle(value);
        if (cleanStyle) node.setAttribute('style', cleanStyle);
        else node.removeAttribute(attribute.name);
      }
    }

    // Markdown does not carry paragraph direction. Determine it from each
    // text block unless the document author supplied an explicit direction.
    const explicitDirection = inheritedDirection || node.hasAttribute('dir');
    if (!explicitDirection && autoDirectionTags.has(tagName)) {
      node.setAttribute('dir', 'auto');
    }

    if (tagName === 'video') {
      node.controls = true;
      node.preload = 'metadata';
    }
    if (tagName === 'span' && node.classList.contains('markdown-spoiler')) {
      node.classList.remove('revealed');
      node.tabIndex = 0;
      node.setAttribute('role', 'button');
      node.setAttribute('aria-expanded', 'false');
    }
    if (tagName === 'input') {
      if (node.getAttribute('type') !== 'checkbox') {
        node.remove();
        return null;
      }
      node.disabled = true;
    }
    if (tagName === 'a' && !node.getAttribute('href')?.startsWith('#')) {
      node.setAttribute('target', '_blank');
      node.setAttribute('rel', 'noopener noreferrer');
    }
    return explicitDirection;
  };

  // Walk the inert tree once, carrying authored direction to descendants.
  // Removed elements do not need their detached children sanitized.
  let node = template.content.firstChild;
  let inheritedDirection = false;
  const pending = [];
  while (node) {
    const next = node.nextSibling;
    if (node.nodeType === Node.ELEMENT_NODE) {
      const childDirection = cleanElement(node, inheritedDirection);
      if (childDirection !== null && node.firstChild) {
        if (next) pending.push({ node: next, inheritedDirection });
        node = node.firstChild;
        inheritedDirection = childDirection;
        continue;
      }
    } else if (node.nodeType === Node.COMMENT_NODE) node.remove();
    if (next) node = next;
    else {
      const sibling = pending.pop();
      node = sibling?.node;
      inheritedDirection = sibling?.inheritedDirection;
    }
  }
  if (!asFragment) return template.innerHTML.trim();
  const fragment = template.content;
  // HTML serialization escapes nonbreaking spaces before the string is trimmed.
  for (const [edge, whitespace] of [['firstChild', /^[^\S\u00a0]+/], ['lastChild', /[^\S\u00a0]+$/]]) {
    while (fragment[edge]?.nodeType === Node.TEXT_NODE) {
      const text = fragment[edge];
      const trimmed = text.data.replace(whitespace, '');
      if (trimmed) {
        text.data = trimmed;
        break;
      }
      text.remove();
    }
  }
  return fragment;
}

const inlineCodePattern = /(?<![\\\x60])(\x60+)(?!\x60)([^\n]*?)(?<!\x60)\1(?!\x60)/g;
const inlineHtmlPattern = /<\/?[a-z][\w:-]*(?=[ \t/>])[^>\n]*>/gi;

function withoutInlineCode(text) {
  return text.replace(inlineCodePattern, (code) => ' '.repeat(code.length));
}

function readInlineAssets(text) {
  const managedImage = 'assets/mv-[\\da-fA-F]{8}-[\\da-fA-F]{4}-[\\da-fA-F]{4}-[\\da-fA-F]{4}-[\\da-fA-F]{12}\\.(?:png|jpg|gif|webp|bmp)';
  const imageUrlPattern = `(?:https?:\\/\\/[^\\s)]+|${managedImage})`;
  const validImageUrl = new RegExp(`^${imageUrlPattern}$`, 'i');
  const linkUrlPattern = '[^\\s()<>\\\\]+';
  const pattern = new RegExp(`\\[!\\[([^\\]\\n]*)\\]\\((${imageUrlPattern})\\)\\]\\((${linkUrlPattern})\\)|(!?)\\[([^\\]\\n]*)\\]\\((${linkUrlPattern})\\)`, 'dg');
  return [...withoutInlineCode(text).matchAll(pattern)].flatMap((match) => {
    const [, , imageUrl, linkUrl, image, label, url] = match;
    const range = { start: match.index, end: match.index + match[0].length };
    if (linkUrl) return isSafeUrl(linkUrl, true) ? [{ ...range, type: 'linked-image', label: text.slice(...match.indices[1]), imageUrl, url: linkUrl }] : [];
    if (image && !validImageUrl.test(url)) return [];
    if (!image && (!label || !isSafeUrl(url, true))) return [];
    return image || label ? [{ ...range, type: image ? 'image' : 'link', label: text.slice(...match.indices[5]), url }] : [];
  });
}

function tableCellRanges(line) {
  let from = line.length - line.trimStart().length;
  let to = line.trimEnd().length;
  if (line[from] === '|') from += 1;
  if (line[to - 1] === '|' && line[to - 2] !== '\\') to -= 1;
  const cells = [];
  let start = from;
  const addCell = (end) => {
    const cell = line.slice(start, end);
    const left = start + cell.length - cell.trimStart().length;
    cells.push({ start: left, end: Math.max(left, start + cell.trimEnd().length), fieldStart: start, fieldEnd: end });
    start = end + 1;
  };
  for (let i = from; i < to; i += 1) {
    const char = line[i];
    if (char === '|' && line[i - 1] !== '\\') {
      addCell(i);
    }
  }
  addCell(to);
  return cells;
}

function splitTableRow(line) {
  return tableCellRanges(line).map(({ start, end }) => line.slice(start, end));
}

const { readListItem, renderFence, decorateMarkdown, usesBatchedMarkdown } = window.markdownVisionRendering;

function alertLabels() {
  return { note: interfaceText('Note'), tip: interfaceText('Tip'), important: interfaceText('Important'),
    warning: interfaceText('Warning'), caution: interfaceText('Caution') };
}

function readCodeFence(line, opening = '') {
  const match = line.match(/^(\x60{3,}|~{3,})(.*)$/);
  if (!match) return null;
  const [, delimiter, info] = match;
  if (opening) {
    return delimiter[0] === opening[0] && delimiter.length >= opening.length && !info.trim() ? match : null;
  }
  return delimiter[0] === '\x60' && info.includes('\x60') ? null : match;
}

const markdownParser = window.markdownit({ html: true, linkify: true, maxNesting: 100 })
  .use(window.markdownitFootnote);
window.markdownVisionRendering.configureGfmLinks(markdownParser);

const renderFootnoteAnchor = markdownParser.renderer.rules.footnote_anchor;
markdownParser.renderer.rules.footnote_anchor = (...args) => renderFootnoteAnchor(...args).replace(
  '<a ', `<a lang="${escapeHtml(counterLocale)}" aria-label="${escapeHtml(interfaceText('Back to footnote reference'))}" `,
);
markdownParser.renderer.rules.softbreak = () => '\n';
function highlightCode(text, info = '') {
  return window.markdownVisionCode.highlight(text, info);
}

markdownParser.renderer.rules.fence = renderFence;

markdownParser.core.ruler.before('inline', 'document_references', (state) => {
  if (state.env.documentReferences) {
    // A scoped view keeps the full document's first-definition precedence.
    state.env.references = Object.assign(Object.create(null), state.env.references, state.env.documentReferences);
  }
});

function parseMarkdown(markdown, { describeBlocks = false, renderStarts = null, asFragment = false, documentReferences = null } = {}) {
  const isCurrentDocument = !documentReferences && markdown === currentDocument?.content;
  let prepared = isCurrentDocument ? preparedDocumentMarkdown : null;
  if (!prepared) {
    const source = markdown.replace(/\r\n?/g, '\n');
    const lines = source.split('\n');
    const env = documentReferences ? { documentReferences } : {};
    const tokens = markdownParser.parse(source, env);
    decorateMarkdown(tokens, lines, counterLocale, interfaceText('Task'), alertLabels());
    prepared = { source, lines, env, tokens };
    // The reader and Visual editor use the same token stream. Limit what
    // stays in memory once rendering is done, especially for large inputs.
    if (isCurrentDocument && source.length <= 512 * 1024 && tokens.length <= 30000) {
      preparedDocumentMarkdown = prepared;
    }
  }
  const { source, lines, env, tokens } = prepared;
  const render = (group) => sanitizeHtml(markdownParser.renderer.render(group, markdownParser.options, env), asFragment);
  if (!describeBlocks) return render(tokens);

  let offset = 0;
  const offsets = lines.map((line) => {
    const start = offset;
    offset += line.length + 1;
    return start;
  });
  const blocks = [];
  let nextLine = 0;
  const add = (startLine, endLine, kind, group) => {
    const start = offsets[startLine] ?? source.length;
    const end = Math.max(start, (offsets[endLine] ?? offset) - 1);
    const block = { kind, start, end, source: source.slice(start, end) };
    if (!renderStarts || renderStarts.has(start)) {
      if (asFragment) block.fragment = group ? render(group) : sanitizeHtml('<div hidden></div>', true);
      else block.html = group ? render(group) : '<div hidden></div>';
    }
    blocks.push(block);
  };
  const addDefinitions = (endLine) => {
    if (lines.slice(nextLine, endLine).some((line) => line.trim())) {
      add(nextLine, endLine, 'definitions', null);
    }
  };
  for (let first = 0; first < tokens.length;) {
    const token = tokens[first];
    let last = first + 1;
    if (token.nesting === 1) {
      let nesting = 1;
      while (nesting && last < tokens.length) nesting += tokens[last++].nesting;
    }
    if (token.type === 'footnote_block_open') {
      add(nextLine, lines.length, 'footnotes', tokens.slice(first, last));
      const edits = [];
      let footnoteIndex = -1;
      let label = null;
      for (const entry of tokens.slice(first + 1, last)) {
        if (entry.type === 'footnote_open') {
          footnoteIndex += 1;
          label = entry.meta?.label ?? null;
        } else if (entry.type === 'inline' && label && entry.map && !edits.some((edit) => edit.index === footnoteIndex)) {
          const lineIndex = entry.map[0];
          const line = lines[lineIndex];
          const prefix = line?.match(/^ {0,3}\[\^([^\]]+)\]:[ \t]+/);
          const text = entry.content;
          if (!prefix || prefix[1] !== label || !text || /[\n\\`*_[\]<>!&#~|]/.test(text)
              || line.slice(prefix[0].length).trimEnd() !== text) continue;
          const start = offsets[lineIndex] + prefix[0].length;
          edits.push({ index: footnoteIndex, label, start, end: start + text.length, text });
        }
      }
      blocks.at(-1).footnoteEdits = edits;
      return blocks;
    }
    if (token.map) {
      const start = token.map[0];
      let end = token.map[1];
      addDefinitions(start);
      let kind = '';
      if (token.type === 'fence') kind = 'code';
      else if (token.type === 'table_open') kind = 'table';
      else if (token.type === 'code_block') kind = 'indented-code';
      else if (token.type === 'html_block') {
        kind = 'html';
        // Keep Markdown between the two halves of a raw container inside the same
        // protected Visual block. The reader renders the full token stream at once.
        const open = token.content.match(/^\s*<(div|details|figure)\b/i);
        if (open) {
          const tags = new RegExp('<(/?)' + open[1] + '\\b[^>]*>', 'gi');
          const balance = (html) => [...html.matchAll(tags)].reduce((depth, match) =>
            depth + (match[1] ? -1 : match[0].endsWith('/>') ? 0 : 1), 0);
          let depth = balance(token.content);
          for (let cursor = last; depth > 0 && cursor < tokens.length; cursor += 1) {
            const closing = tokens[cursor];
            if (closing.type !== 'html_block' || closing.level !== 0) continue;
            depth += balance(closing.content);
            if (depth <= 0) {
              last = cursor + 1;
              end = closing.map[1];
            }
          }
        }
      }
      else if (token.type === 'blockquote_open' && (token.attrGet('class') || '').split(/\s+/).includes('markdown-alert')) kind = 'complex';
      else if (['bullet_list_open', 'ordered_list_open'].includes(token.type)) {
        while (end > start && !lines[end - 1].trim()) end -= 1;
        const itemCount = tokens.slice(first, last).filter((entry) => entry.type === 'list_item_open').length;
        kind = itemCount === end - start && lines.slice(start, end).every((line) => readListItem(line))
          ? 'list' : 'complex';
      } else if (token.markup === '=' || token.markup === '-'
          || (token.type === 'blockquote_open' && tokens.slice(first + 1, last - 1).some((entry) => entry.block &&
            !['paragraph_open', 'paragraph_close', 'inline'].includes(entry.type)))) kind = 'complex';
      add(start, end, kind, tokens.slice(first, last));
      if (kind === 'complex') {
        if (token.type === 'blockquote_open') {
          blocks.at(-1).quotedTaskLines = tokens.slice(first, last)
            .filter((entry) => entry.type === 'list_item_open' && entry.map && /(?:^|\s)markdown-task(?:\s|$)/.test(entry.attrGet('class') || ''))
            .map((entry) => entry.map[0] - start);
        }
        blocks.at(-1).tableRanges = tokens.slice(first, last)
          .filter((entry) => entry.type === 'table_open' && entry.map)
          .map(({ map }) => ({
            start: offsets[map[0]] - offsets[start],
            end: (offsets[map[1]] ?? offset) - 1 - offsets[start]
          }));
      }
      nextLine = end;
    }
    first = last;
  }
  addDefinitions(lines.length);
  return blocks;
}

function toggleSpoiler(event) {
  const spoiler = event.target.closest?.('.markdown-body:not([contenteditable="true"]) .markdown-spoiler');
  if (!spoiler) return;
  event.preventDefault();
  spoiler.setAttribute('aria-expanded', String(spoiler.classList.toggle('revealed')));
}

document.addEventListener('keydown', (event) => {
  if (event.key === 'Enter' || event.key === ' ') toggleSpoiler(event);
});
document.addEventListener('click', (event) => {
  toggleSpoiler(event);
  const link = event.target.closest?.('.markdown-body a[href^="#"]');
  if (!link) return;
  const container = link.closest('.markdown-body');
  let fragment;
  try {
    fragment = decodeURIComponent(link.getAttribute('href').slice(1));
  } catch {
    return;
  }
  if (!fragment) return;
  const escaped = CSS.escape(fragment);
  const target = container.querySelector('#' + escaped)
    || container.querySelector('[data-section-anchor="' + escaped + '"]');
  const targetSection = target?.closest?.('.large-markdown-section');
  const targetRecord = targetSection ? readerPageVirtualizer?.byNode.get(targetSection) : null;
  const targetOutsideWindow = targetSection?.dataset.readerOutsideWindow === 'true';
  if ((!target || targetRecord?.virtual || targetOutsideWindow)
      && container === elements.markdownOutput && readerPageVirtualizer) {
    event.preventDefault();
    void readerPageVirtualizer.revealAnchor(fragment).then((restored) => {
      restored?.scrollIntoView({ block: 'start' });
    }).catch((error) => console.error('Could not restore the linked section:', error));
    return;
  }
  if (!target) return;
  event.preventDefault();
  target.scrollIntoView({ block: 'start' });
});



function syncPictureSourcesToTheme(container = elements.markdownOutput, theme = preferences.theme) {
  container.querySelectorAll('picture source[media]').forEach((source) => {
    const originalMedia = source.dataset.markdownVisionMedia || source.getAttribute('media') || '';
    source.dataset.markdownVisionMedia = originalMedia;
    const colorScheme = originalMedia.match(/prefers-color-scheme\s*:\s*(dark|light)/i)?.[1]?.toLowerCase();
    if (!colorScheme) return;

    const backgroundElement = source.closest('picture')?.parentElement?.closest('[style*="background"]');
    const background = backgroundElement ? getComputedStyle(backgroundElement).backgroundColor : '';
    const channels = background.match(/\d+(?:\.\d+)?/g)?.slice(0, 3).map(Number);
    const backgroundTheme = channels && channels.length === 3
      ? ((channels[0] * 299 + channels[1] * 587 + channels[2] * 114) / 1000 > 160 ? 'light' : 'dark')
      : theme;
    source.media = colorScheme === backgroundTheme ? 'all' : 'not all';
  });
}

function editorSearch() {
  return document.body.classList.contains('is-editing') ? window.markdownVisionEditorSearch : null;
}

function clearSearchHighlights() {
  largeSearchGeneration += 1;
  readerSearchAbort?.abort();
  readerSearchAbort = null;
  largeSearchNavigationGeneration += 1;
  readerPageVirtualizer?.releasePins();
  largeSearchMatches = null;
  readerSearchPending = false;
  window.CSS?.highlights?.delete('markdown-search');
  window.CSS?.highlights?.delete('markdown-search-active');
  if (hasReaderDomSearchHighlights) {
    const highlights = elements.markdownOutput.querySelectorAll('mark.search-highlight');
    highlights.forEach((highlight) => {
      highlight.replaceWith(document.createTextNode(highlight.textContent || ''));
    });
    if (highlights.length) elements.markdownOutput.normalize();
    hasReaderDomSearchHighlights = false;
  }
  resetSearchPosition();
}

function resetSearchPosition() {
  searchMatchCount = 0;
  activeSearchMatchIndex = -1;
}

function readerSearchIsIncomplete() {
  return currentDocument?.loading === true || currentDocument?.partial === true
    || Boolean(largeMarkdownWorker && currentDocument?.batched);
}

function updateSearchCount() {
  const hasQuery = Boolean(elements.searchInput.value.trim());
  const scope = editorSearch()?.scope(activeSearchMatchIndex);
  const total = searchMatchCount;
  const incomplete = editorSearchPending || readerSearchPending || readerSearchIsIncomplete();
  const suffix = editorSearchPending ? ` … ${editorSearchProgressPercent}%`
    : readerSearchPending ? ` … ${readerSearchProgressPercent}%` : incomplete ? ' …' : '';
  if (searchMatchCount && activeSearchMatchIndex >= 0) {
    const current = activeSearchMatchIndex + 1;
    elements.searchCount.textContent = scope
      ? counterText('scopedPosition', { current, total, scope: counterText(scope) }) + suffix
      : counterText('position', { current, total }) + suffix;
  } else {
    elements.searchCount.textContent = counterText('search', { count: total }) + suffix;
  }
  elements.searchCount.setAttribute('aria-label', readerSearchIsIncomplete()
    ? `${elements.searchCount.textContent} — ${interfaceText('Loading document…')}` : elements.searchCount.textContent);
  elements.previousSearchMatch.disabled = !hasQuery || searchMatchCount < 1;
  elements.nextSearchMatch.disabled = !hasQuery || searchMatchCount < 1;
}

function getSearchHighlights() {
  return [...elements.markdownOutput.querySelectorAll('mark.search-highlight')];
}

function setActiveSearchMatch(index, options = {}) {
  const editing = editorSearch();
  if (editing) {
    activeSearchMatchIndex = searchMatchCount ? (index + searchMatchCount) % searchMatchCount : -1;
    editing.show(activeSearchMatchIndex, options.scroll !== false);
    updateSearchCount();
    return;
  }
  if (largeSearchMatches) {
    if (!searchMatchCount) {
      activeSearchMatchIndex = -1;
      updateSearchCount();
      return;
    }
    activeSearchMatchIndex = (index + searchMatchCount) % searchMatchCount;
    const matchIndex = activeSearchMatchIndex;
    const generation = ++largeSearchNavigationGeneration;
    const isCurrentNavigation = () => generation === largeSearchNavigationGeneration
      && activeSearchMatchIndex === matchIndex;
    const pendingMatch = largeSearchMatches.find(matchIndex, isCurrentNavigation);
    if (pendingMatch && typeof pendingMatch.then === 'function') {
      updateSearchCount();
      return pendingMatch.then((match) => {
        if (generation !== largeSearchNavigationGeneration || activeSearchMatchIndex !== matchIndex || !match) return;
        displayLargeReaderSearchMatch(match, options);
      }).catch((error) => {
        if (generation !== largeSearchNavigationGeneration) return;
        console.error('Could not open the selected search result:', error);
        elements.searchCount.removeAttribute('aria-busy');
        elements.searchCount.textContent = interfaceText('Search could not be completed.');
      });
      return;
    }
    const match = pendingMatch;
    if (!match) return;
    displayLargeReaderSearchMatch(match, options);
    return;
  }
  const highlights = getSearchHighlights();
  if (!highlights.length) {
    activeSearchMatchIndex = -1;
    updateSearchCount();
    return;
  }

  const nextIndex = (index + searchMatchCount) % searchMatchCount;
  let activeHighlight = null;
  highlights.forEach((highlight) => {
    const active = Number(highlight.dataset.searchMatch) === nextIndex;
    highlight.classList.toggle('is-active', active);
    if (active && !activeHighlight) activeHighlight = highlight;
  });
  activeSearchMatchIndex = nextIndex;
  updateSearchCount();
  if (options.scroll !== false) {
    for (let parent = activeHighlight?.parentElement; parent && parent !== elements.markdownOutput; parent = parent.parentElement) {
      if (parent.tagName === 'DETAILS' && !parent.querySelector(':scope > summary')?.contains(activeHighlight)) parent.open = true;
    }
    activeHighlight?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }
}

function displayLargeReaderSearchMatch(match, options = {}) {
    readerPageVirtualizer?.pinNodes(match.firstNode, match.lastNode);
    const range = document.createRange();
    range.setStart(match.firstNode, match.start);
    range.setEnd(match.lastNode, match.end);
    if (window.CSS?.highlights && window.Highlight) {
      CSS.highlights.set('markdown-search-active', new Highlight(range));
    }
    updateSearchCount();
    if (options.scroll !== false) {
      for (const node of new Set([match.firstNode, match.lastNode])) {
        for (let parent = node.parentElement; parent && parent !== elements.markdownOutput; parent = parent.parentElement) {
          if (parent.tagName === 'DETAILS' && !parent.querySelector(':scope > summary')?.contains(node)) parent.open = true;
        }
      }
      revealReaderSearchRange(range, match);
    }
}

function readerSearchEndpointRange(node, offset, isEnd = false) {
  if (!node || node.nodeType !== Node.TEXT_NODE || !node.length) return null;
  const start = isEnd ? Math.max(0, Math.min(node.length - 1, offset - 1))
    : Math.max(0, Math.min(node.length - 1, offset));
  const endpoint = document.createRange();
  endpoint.setStart(node, start);
  endpoint.setEnd(node, Math.min(node.length, start + 1));
  return endpoint;
}

function scrollRangeIntoAncestor(range, ancestor) {
  if (!range || !ancestor || ancestor.scrollHeight <= ancestor.clientHeight + 1
      && ancestor.scrollWidth <= ancestor.clientWidth + 1) return;
  const rects = [...range.getClientRects()];
  const rect = rects.find((item) => item.width || item.height) || range.getBoundingClientRect();
  const box = ancestor.getBoundingClientRect();
  if (ancestor.scrollHeight > ancestor.clientHeight + 1) {
    if (rect.top < box.top) ancestor.scrollTop += rect.top - box.top;
    else if (rect.bottom > box.bottom) ancestor.scrollTop += rect.bottom - box.bottom;
  }
  if (ancestor.scrollWidth > ancestor.clientWidth + 1) {
    if (rect.left < box.left) ancestor.scrollLeft += rect.left - box.left;
    else if (rect.right > box.right) ancestor.scrollLeft += rect.right - box.right;
  }
}

function revealReaderSearchRange(range, match) {
  const shell = elements.readerShell;
  const endpoints = [
    { node: match.firstNode, offset: match.start, isEnd: false },
    { node: match.lastNode, offset: match.end, isEnd: true },
  ];
  const ranges = endpoints.map(({ node, offset, isEnd }) => readerSearchEndpointRange(node, offset, isEnd));
  // Each endpoint may live in a different bounded code panel. Reveal both
  // inside their local overflow containers before moving the outer Reader.
  for (let index = 0; index < endpoints.length; index += 1) {
    for (let ancestor = endpoints[index].node.parentElement; ancestor && ancestor !== shell;
      ancestor = ancestor.parentElement) {
      scrollRangeIntoAncestor(ranges[index], ancestor);
    }
  }
  scrollRangeIntoAncestor(ranges[0] || range, shell);
}

function moveSearchMatch(delta) {
  if (editorSearch()?.isStale()) runSearch({ preserve: true, scroll: false });
  if (!searchMatchCount) return;
  const startIndex = activeSearchMatchIndex >= 0 ? activeSearchMatchIndex : 0;
  setActiveSearchMatch(startIndex + delta);
}

// Shared with the search workers (rendered-search.js).
function searchFold(text) {
  return window.MarkdownVisionRenderedSearch.searchFold(text, counterLocale);
}

function caseInsensitivePositions(text, query) {
  return window.MarkdownVisionRenderedSearch.caseInsensitivePositions(text, query, counterLocale);
}

const readerSearchExcluded = 'button,input,select,textarea,script,style,[hidden],[role="status"],.code-block-controls';
const readerSearchBlock = 'br,p,div,li,ul,ol,blockquote,pre,table,tr,th,td,hr,h1,h2,h3,h4,h5,h6,summary,figure,figcaption';

function isReaderSearchBlock(node) {
  return node.matches('.large-paragraph-fragment, pre.large-code-fragment')
    ? false : node.matches(readerSearchBlock);
}

function* readerSearchEvents(root, first = root.firstChild) {
  let node = first;
  while (node) {
    const element = node.nodeType === Node.ELEMENT_NODE;
    const excluded = element && node.matches(readerSearchExcluded);
    if (node.nodeType === Node.TEXT_NODE && node.length) yield node;
    else if (!excluded && element && isReaderSearchBlock(node)) yield null;
    else yield undefined;
    if (!excluded && node.firstChild) {
      node = node.firstChild;
      continue;
    }
    while (!node.nextSibling && node.parentNode !== root) {
      node = node.parentNode;
      if (node.nodeType === Node.ELEMENT_NODE && isReaderSearchBlock(node)) yield null;
    }
    node = node.nextSibling;
  }
}

function readerSearchText(root) {
  const segments = [];
  let text = '';
  let boundary = false;
  for (const node of readerSearchEvents(root)) {
    if (node === null) boundary = true;
    else if (node) {
      if (boundary && text && !text.endsWith('\n')) text += '\n';
      boundary = false;
      segments.push({ node, textIndex: segments.length, start: text.length, end: text.length + node.length });
      text += node.data;
    }
  }
  return { text, segments };
}

function* readerWindowMatches(text, segments, cutoff, needle) {
  let index = 0;
  for (const { start, end } of caseInsensitivePositions(text, needle)) {
    if (start >= cutoff) break;
    while (segments[index]?.end <= start) index++;
    const first = segments[index];
    while (segments[index]?.end < end) index++;
    const last = segments[index];
    if (!first || !last || start < first.start || end <= last.start) continue;
    yield { firstNode: first.node, start: first.offset + start - first.start,
      lastNode: last.node, end: last.offset + end - last.start, textEnd: end };
  }
}

function readerSearchNodeAt(root, { pageIndex, textIndex }) {
  const page = root.childNodes[pageIndex];
  if (!page) return null;
  if (page.nodeType === Node.TEXT_NODE) return textIndex === 0 ? page : null;
  let index = 0;
  for (const node of readerSearchEvents(page)) {
    if (node && index++ === textIndex) return node;
  }
  return null;
}

function readerSearchPosition({ pageIndex, textIndex, start, end, offset }) {
  // The page shell keeps its position while its rendered children may be replaced.
  return { pageIndex, textIndex, start, end, offset };
}

function replayReaderSearchWindow(root, checkpoint, needle) {
  const { first, last, leading, cutoff } = checkpoint;
  const firstNode = readerSearchNodeAt(root, first);
  const lastNode = first.pageIndex === last.pageIndex && first.textIndex === last.textIndex
    ? firstNode : readerSearchNodeAt(root, last);
  if (!firstNode || !lastNode) return [];
  let text = leading;
  let boundary = false;
  const segments = [];
  for (const node of readerSearchEvents(root, firstNode)) {
    if (node === null) boundary = true;
    else if (node) {
      if (boundary && text && !text.endsWith('\n')) text += '\n';
      boundary = false;
      const offset = node === firstNode ? first.offset : 0;
      const end = node === lastNode ? last.offset + last.end - last.start : node.length;
      const start = text.length;
      text += node.data.slice(offset, end);
      segments.push({ node, start, end: text.length, offset });
      if (node === lastNode) break;
    }
  }
  return [...readerWindowMatches(text, segments, cutoff, needle)];
}

async function searchVirtualizedReader(query, options, generation) {
  const root = elements.markdownOutput;
  const virtualizer = readerPageVirtualizer;
  if (!virtualizer) return;
  readerSearchAbort?.abort();
  const searchController = new AbortController();
  readerSearchAbort = searchController;
  const needle = query.trim();
  const checkpoints = [];
  const overlap = needle.length * 4 + 8;
  const windowSize = overlap + 16_384;
  let count = 0;
  let text = '';
  let segments = [];
  let boundary = false;
  const pageCount = root.childNodes.length;
  readerSearchPending = true;
  readerSearchProgressPercent = 0;
  elements.searchCount.setAttribute('aria-busy', 'true');
  elements.previousSearchMatch.disabled = true;
  elements.nextSearchMatch.disabled = true;

  // Checkpoints are appended in source order and become navigable as soon as
  // their scan window has completed. They retain coordinates, not DOM nodes.
  largeSearchMatches = {
    async find(index, isCurrent) {
      let low = 0;
      let high = checkpoints.length;
      while (low < high) {
        const middle = Math.floor((low + high) / 2);
        if (checkpoints[middle].firstResult + checkpoints[middle].matchCount <= index) low = middle + 1;
        else high = middle;
      }
      const checkpoint = checkpoints[low];
      if (!checkpoint || index < checkpoint.firstResult) return null;
      const first = checkpoint.first.pageIndex;
      const last = checkpoint.last.pageIndex;
      const pins = [];
      for (let pageIndex = first; pageIndex <= last; pageIndex += 1) {
        const pin = virtualizer.pinPageIndex(pageIndex);
        if (pin) pins.push(pin);
      }
      try {
        const mounted = await virtualizer.mountPageRange(first, last, { alignPage: first });
        if (!mounted) throw new Error('The selected match does not fit in the bounded Reader window');
        if (isCurrent?.() === false) return null;
        const matches = replayReaderSearchWindow(root, checkpoint, needle);
        return matches[index - checkpoint.firstResult] || null;
      } finally {
        for (const pin of pins) virtualizer.releasePagePin(pin);
      }
    },
  };
  let lastProgressTime = 0;
  const publishProgress = (pageIndex) => {
    const now = performance.now();
    if (lastProgressTime && now - lastProgressTime < 200 && (activeSearchMatchIndex >= 0 || count === 0)) return false;
    lastProgressTime = now;
    const pageEnd = Number(root.childNodes[pageIndex]?.dataset?.sourceEnd);
    const sourceLength = currentDocument?.sourceLength;
    readerSearchProgressPercent = Number.isSafeInteger(pageEnd) && Number.isSafeInteger(sourceLength) && sourceLength > 0
      ? Math.min(99, Math.floor(pageEnd / sourceLength * 100))
      : Math.min(99, Math.floor((pageIndex + 1) / Math.max(1, pageCount) * 100));
    searchMatchCount = count;
    if (count && activeSearchMatchIndex < 0) return setActiveSearchMatch(0, options) || false;
    updateSearchCount();
    return false;
  };

  const scanWindow = (done) => {
    const cutoff = done ? text.length : Math.max(0, text.length - overlap);
    let discard = cutoff;
    const firstResult = count;
    for (const match of readerWindowMatches(text, segments, cutoff, needle)) {
      count += 1;
      discard = Math.max(discard, match.textEnd);
    }
    if (count > firstResult) {
      const first = segments[0];
      checkpoints.push({ firstResult, matchCount: count - firstResult,
        first: readerSearchPosition(first), last: readerSearchPosition(segments.at(-1)),
        leading: text.slice(0, first.start), cutoff });
    }
    text = text.slice(discard);
    segments = segments.filter((part) => part.end > discard).map((part) => ({
      ...part, start: Math.max(0, part.start - discard), end: part.end - discard,
      offset: part.offset + Math.max(0, discard - part.start),
    }));
  };

  try {
    for (let pageIndex = 0; pageIndex < pageCount; pageIndex += 1) {
      if (generation !== largeSearchGeneration) return;
      const page = await virtualizer.getSearchPageContent(pageIndex, { signal: searchController.signal });
      if (generation !== largeSearchGeneration) return;
      if (!page) continue;
      const pagePin = virtualizer.pinPageIndex(pageIndex);
      try {
        const events = readerSearchEvents(page);
        let pendingNode = null;
        let textIndex = -1;
        let offset = 0;
        let deadline = performance.now() + 8;
        let exhausted = false;
        while (!exhausted) {
          if (generation !== largeSearchGeneration) return;
          if (!pendingNode) {
            const event = events.next();
            if (event.done) {
              exhausted = true;
              break;
            }
            if (event.value === null) boundary = true;
            if (!event.value) continue;
            pendingNode = event.value;
            textIndex += 1;
            offset = 0;
            if (boundary && text && !text.endsWith('\n')) text += '\n';
            boundary = false;
          }
          let end = Math.min(pendingNode.length, offset + windowSize - text.length);
          if (end < pendingNode.length && /[\uDC00-\uDFFF]/.test(pendingNode.data[end])) end += 1;
          const start = text.length;
          text += pendingNode.data.slice(offset, end);
          segments.push({ node: pendingNode, pageIndex, textIndex, start, end: text.length, offset });
          offset = end;
          if (offset === pendingNode.length) pendingNode = null;
          if (text.length >= windowSize) scanWindow(false);
          if (performance.now() >= deadline) {
            await new Promise((resolve) => setTimeout(resolve, 0));
            deadline = performance.now() + 8;
          }
        }
        if (generation !== largeSearchGeneration) return;
        // Carry a bounded overlap into the next rendered page. This lets Find
        // match a phrase across virtualized page boundaries without retaining
        // the full document text.
        scanWindow(false);
      } finally {
        virtualizer.releasePagePin(pagePin);
      }
      const firstNavigation = publishProgress(pageIndex);
      if (firstNavigation) await firstNavigation;
      if ((pageIndex & 7) === 7) {
        if (generation !== largeSearchGeneration) return;
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
    }
    if (generation !== largeSearchGeneration) return;
    scanWindow(true);
    searchMatchCount = count;
    readerSearchPending = false;
    if (readerSearchAbort === searchController) readerSearchAbort = null;
    elements.searchCount.removeAttribute('aria-busy');
    updateSearchCount();
    if (activeSearchMatchIndex < 0) setActiveSearchMatch(0, options);
  } catch (error) {
    if (generation !== largeSearchGeneration) return;
    // The Reader is refreshing after an edit and searches again when done.
    if (error?.name === 'AbortError' && !searchController.signal.aborted && virtualizer.isSourceCurrent?.() === false) return;
    readerSearchPending = false;
    if (readerSearchAbort === searchController) readerSearchAbort = null;
    elements.searchCount.removeAttribute('aria-busy');
    elements.searchCount.textContent = interfaceText('Search could not be completed.');
    elements.previousSearchMatch.disabled = true;
    elements.nextSearchMatch.disabled = true;
    console.error('Could not search virtualized reader pages:', error);
  }
}

// A page's search text as rendered-search.js defines it, with the text
// nodes that make it up.
function readerSearchTextInfo(root) {
  const segments = [];
  const parts = [];
  let length = 0;
  let last = '';
  let boundary = false;
  let leading = false;
  let seen = false;
  for (const node of readerSearchEvents(root)) {
    if (node === null) {
      boundary = true;
      if (!seen) leading = true;
    } else if (node) {
      if (boundary && length && last !== '\n') {
        parts.push('\n');
        length += 1;
      }
      boundary = false;
      seen = true;
      const data = node.data;
      segments.push({ node, start: length, end: length + data.length });
      parts.push(data);
      length += data.length;
      last = data[data.length - 1];
    }
  }
  return { text: parts.join(''), leading: seen ? leading : boundary, trailing: boundary, segments };
}

function renderedSearchNodeAt(segments, offset, isEnd) {
  for (const segment of segments) {
    if (isEnd ? offset > segment.start && offset <= segment.end : offset >= segment.start && offset < segment.end) {
      return { node: segment.node, offset: offset - segment.start };
    }
  }
  return null;
}

// Pages whose DOM text differed from a worker's text for the same page
// (QA reads this; it must stay 0).
let renderedSearchMismatches = 0;
// How the last search read its pages, and where its time went (QA).
let renderedSearchStats = null;

// Reader Find over rendered text: workers count each source page's matches
// (rendered-search.js) and the merger settles the matches near page joins;
// pages a worker cannot search (HTML from the document, footnotes) are read
// from their DOM. Navigation mounts the match's page and finds the match in
// its DOM text.
async function searchRenderedReader(query, options, generation) {
  const root = elements.markdownOutput;
  const virtualizer = readerPageVirtualizer;
  const Search = window.MarkdownVisionRenderedSearch;
  if (!virtualizer || !Search) return;
  readerSearchAbort?.abort();
  const searchController = new AbortController();
  readerSearchAbort = searchController;
  const signal = searchController.signal;
  const needle = query.trim();
  const locale = counterLocale;
  const merger = new Search.RenderedFindMerger(needle, locale);
  const pageCount = root.childNodes.length;
  const allowedTags = [...allowedHtmlTags];
  readerSearchPending = true;
  readerSearchProgressPercent = 0;
  elements.searchCount.setAttribute('aria-busy', 'true');
  elements.previousSearchMatch.disabled = true;
  elements.nextSearchMatch.disabled = true;

  const mountedText = async (first, last, isCurrent) => {
    const pins = [];
    for (let pageIndex = first; pageIndex <= last; pageIndex += 1) {
      const pin = virtualizer.pinPageIndex(pageIndex);
      if (pin) pins.push(pin);
    }
    try {
      const mounted = await virtualizer.mountPageRange(first, last, { alignPage: first });
      if (!mounted) throw new Error('The selected match does not fit in the bounded Reader window');
      if (isCurrent?.() === false) return null;
      const texts = new Map();
      for (let pageIndex = first; pageIndex <= last; pageIndex += 1) {
        texts.set(pageIndex, readerSearchTextInfo(root.childNodes[pageIndex]));
      }
      return texts;
    } finally {
      for (const pin of pins) virtualizer.releasePagePin(pin);
    }
  };
  largeSearchMatches = {
    async find(index, isCurrent) {
      const place = merger.locate(index);
      if (!place) return null;
      if (place.pageIndex !== undefined) {
        const texts = await mountedText(place.pageIndex, place.pageIndex, isCurrent);
        const info = texts?.get(place.pageIndex);
        if (!info) return null;
        if (place.length !== undefined && info.text.length !== place.length) renderedSearchMismatches += 1;
        const match = Search.pageMatchAt(info.text, needle, locale, place.from, place.ordinal);
        const first = match && renderedSearchNodeAt(info.segments, match.start, false);
        const last = match && renderedSearchNodeAt(info.segments, match.end, true);
        if (!first || !last) { renderedSearchMismatches += 1; return null; }
        return { firstNode: first.node, start: first.offset, lastNode: last.node, end: last.offset };
      }
      if (!place.start || !place.end) return null;
      const texts = await mountedText(place.start.pageIndex, place.end.pageIndex, isCurrent);
      if (!texts) return null;
      const first = renderedSearchNodeAt(texts.get(place.start.pageIndex).segments, place.start.offset, false);
      const last = renderedSearchNodeAt(texts.get(place.end.pageIndex).segments, place.end.offset, true);
      if (!first || !last) return null;
      return { firstNode: first.node, start: first.offset, lastNode: last.node, end: last.offset };
    },
  };

  let lastProgressTime = 0;
  const publishProgress = (pageIndex) => {
    const now = performance.now();
    if (lastProgressTime && now - lastProgressTime < 200 && (activeSearchMatchIndex >= 0 || merger.count === 0)) return false;
    lastProgressTime = now;
    const pageEnd = Number(root.childNodes[pageIndex]?.dataset?.sourceEnd);
    const sourceLength = currentDocument?.sourceLength;
    readerSearchProgressPercent = Number.isSafeInteger(pageEnd) && Number.isSafeInteger(sourceLength) && sourceLength > 0
      ? Math.min(99, Math.floor(pageEnd / sourceLength * 100))
      : Math.min(99, Math.floor((pageIndex + 1) / Math.max(1, pageCount) * 100));
    searchMatchCount = merger.count;
    if (merger.count && activeSearchMatchIndex < 0) return setActiveSearchMatch(0, options) || false;
    updateSearchCount();
    return false;
  };

  const ask = (pageIndex, from = 0) => {
    const pending = virtualizer.searchSourcePage?.(pageIndex, { query: needle, locale, from, allowedTags }, { signal });
    return pending ? pending.catch((error) => ({ error })) : Promise.resolve(null);
  };
  const ahead = Math.max(4, 2 * (virtualizer.searchWorkerCount?.() || 1));
  const stats = { pages: pageCount, counted: 0, text: 0, dom: 0, errors: 0, firstError: null, waitMs: 0, domMs: 0, started: performance.now() };
  renderedSearchStats = stats;
  const requests = new Map();
  let requested = 0;
  try {
    for (let pageIndex = 0; pageIndex < pageCount; pageIndex += 1) {
      // Counting waits while a PDF is saved (its Reader is hidden), so its
      // workers, about 330 MiB, end as idle and the export has the machine.
      if (pdfExportEnded) {
        await pdfExportEnded;
        if (generation !== largeSearchGeneration) return;
      }
      while (requested < pageCount && requested < pageIndex + ahead) {
        requests.set(requested, ask(requested));
        requested += 1;
      }
      const waited = performance.now();
      let result = await requests.get(pageIndex);
      stats.waitMs += performance.now() - waited;
      if (result?.timing) {
        const timing = stats.worker ||= { read: 0, references: 0, render: 0, text: 0, count: 0 };
        for (const key of Object.keys(timing)) timing[key] += result.timing[key] || 0;
      }
      requests.delete(pageIndex);
      if (generation !== largeSearchGeneration) return;
      if (result?.error) {
        if (signal.aborted || result.error?.name === 'AbortError') throw result.error;
        stats.errors += 1;
        stats.firstError ||= String(result.error?.message || result.error);
        result = null;
      }
      if (!result || result.needsDom) {
        stats.dom += 1;
        if (result?.reason) (stats.reasons ||= {})[result.reason] = ((stats.reasons ||= {})[result.reason] || 0) + 1;
        const domStarted = performance.now();
        const page = await virtualizer.getSearchPageContent(pageIndex, { signal });
        if (generation !== largeSearchGeneration) return;
        const pagePin = page ? virtualizer.pinPageIndex(pageIndex) : null;
        try {
          if (page) merger.addText(pageIndex, readerSearchTextInfo(page));
        } finally {
          if (pagePin) virtualizer.releasePagePin(pagePin);
        }
        stats.domMs += performance.now() - domStarted;
      } else if (typeof result.text === 'string') {
        stats.text += 1;
        merger.addText(pageIndex, result);
      } else {
        stats.counted += 1;
        let retry = merger.addCounted(pageIndex, result);
        if (retry) {
          const again = await ask(pageIndex, retry.rescanFrom);
          if (generation !== largeSearchGeneration) return;
          if (!again || again.error || again.needsDom || typeof again.text === 'string') {
            throw again?.error || new Error('The page could not be searched again');
          }
          retry = merger.addCounted(pageIndex, again);
          if (retry) throw new Error('The page search did not settle');
        }
      }
      const firstNavigation = publishProgress(pageIndex);
      if (firstNavigation) await firstNavigation;
      if ((pageIndex & 7) === 7) {
        if (generation !== largeSearchGeneration) return;
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
    }
    if (generation !== largeSearchGeneration) return;
    merger.finish();
    searchMatchCount = merger.count;
    readerSearchPending = false;
    if (readerSearchAbort === searchController) readerSearchAbort = null;
    elements.searchCount.removeAttribute('aria-busy');
    updateSearchCount();
    if (activeSearchMatchIndex < 0) setActiveSearchMatch(0, options);
  } catch (error) {
    if (generation !== largeSearchGeneration) return;
    // The Reader is refreshing after an edit and searches again when done.
    if (error?.name === 'AbortError' && !signal.aborted && virtualizer.isSourceCurrent?.() === false) return;
    readerSearchPending = false;
    if (readerSearchAbort === searchController) readerSearchAbort = null;
    elements.searchCount.removeAttribute('aria-busy');
    elements.searchCount.textContent = interfaceText('Search could not be completed.');
    elements.previousSearchMatch.disabled = true;
    elements.nextSearchMatch.disabled = true;
    console.error('Could not search the Reader pages:', error);
  } finally {
    if (readerSearchAbort !== searchController) searchController.abort();
  }
}

function searchLargeReader(query, options, generation) {
  const needle = query.trim();
  if (!needle || needle.length > 32_000) {
    largeSearchMatches = null;
    searchMatchCount = 0;
    activeSearchMatchIndex = -1;
    updateSearchCount();
    return;
  }
  if (readerPageVirtualizer && (readerPageVirtualizer.hasVirtualizedPages
      || readerPageVirtualizer.records.length > readerPageVirtualizer.maxResidentPages)) {
    // QA compares the two engines (window.markdownVisionDomFind).
    if (readerPageVirtualizer.searchSourcePage && window.MarkdownVisionRenderedSearch && !window.markdownVisionDomFind) {
      void searchRenderedReader(query, options, generation);
    } else {
      void searchVirtualizedReader(query, options, generation);
    }
    return;
  }
  const root = elements.markdownOutput;
  const events = readerSearchEvents(root);
  const checkpoints = [];
  const highlightLimit = 5_000;
  let highlights = [];
  let count = 0;
  const channel = new MessageChannel();
  const overlap = needle.length * 4 + 8;
  const windowSize = overlap + 16_384;
  let text = '';
  let segments = [];
  let boundary = false;
  let pendingNode = null;
  let page = root.firstChild;
  let pageIndex = 0;
  let textIndex = -1;
  let offset = 0;
  largeSearchMatches = null;
  elements.searchCount.textContent = counterText('search', { count: '…' }) + (readerSearchIsIncomplete() ? ' …' : '');
  elements.searchCount.setAttribute('aria-label', readerSearchIsIncomplete()
    ? `${elements.searchCount.textContent} — ${interfaceText('Loading document…')}` : elements.searchCount.textContent);
  elements.previousSearchMatch.disabled = true;
  elements.nextSearchMatch.disabled = true;

  function scanWindow(done) {
    const cutoff = done ? text.length : text.length - overlap;
    let discard = cutoff;
    const firstResult = count;
    for (const match of readerWindowMatches(text, segments, cutoff, needle)) {
      count++;
      discard = Math.max(discard, match.textEnd);
      if (count > highlightLimit) highlights = null;
      else highlights.push(match);
    }
    if (count > firstResult) {
      const first = segments[0];
      checkpoints.push({ firstResult, first: readerSearchPosition(first), last: readerSearchPosition(segments.at(-1)),
        leading: text.slice(0, first.start), cutoff });
    }
    text = text.slice(discard);
    segments = segments.filter((part) => part.end > discard).map((part) => ({
      ...part, start: Math.max(0, part.start - discard), end: part.end - discard,
      offset: part.offset + Math.max(0, discard - part.start)
    }));
  }

  const scan = () => {
    if (generation !== largeSearchGeneration) {
      channel.port1.onmessage = null;
      channel.port1.close();
      channel.port2.close();
      return;
    }
    const deadline = performance.now() + 8;
    let exhausted = false;
    while (performance.now() < deadline) {
      if (!pendingNode) {
        const event = events.next();
        if (event.done) { scanWindow(true); exhausted = true; break; }
        if (event.value === null) boundary = true;
        if (!event.value) continue;
        pendingNode = event.value;
        while (page && !page.contains(pendingNode)) {
          page = page.nextSibling;
          pageIndex += 1;
          textIndex = -1;
        }
        textIndex += 1;
        offset = 0;
        if (boundary && text && !text.endsWith('\n')) text += '\n';
        boundary = false;
      }
      let end = Math.min(pendingNode.length, offset + windowSize - text.length);
      // Keep a surrogate pair together at a batch boundary.
      if (end < pendingNode.length && /[\uDC00-\uDFFF]/.test(pendingNode.data[end])) end++;
      const start = text.length;
      text += pendingNode.data.slice(offset, end);
      segments.push({ node: pendingNode, pageIndex, textIndex, start, end: text.length, offset });
      offset = end;
      if (offset === pendingNode.length) pendingNode = null;
      if (text.length >= windowSize) {
        scanWindow(false);
      }
    }
    if (exhausted) {
      channel.port1.onmessage = null;
      channel.port1.close();
      channel.port2.close();
      page = null;
      if (generation !== largeSearchGeneration) return;
      searchMatchCount = count;
      let cachedCheckpoint = null;
      let cachedMatches = [];
      largeSearchMatches = { find(index) {
        const highlighted = highlights?.[index];
        if (highlighted && root.contains(highlighted.firstNode) && root.contains(highlighted.lastNode)) return highlighted;
        let low = 0;
        let high = checkpoints.length;
        while (low + 1 < high) {
          const middle = Math.floor((low + high) / 2);
          if (checkpoints[middle].firstResult <= index) low = middle;
          else high = middle;
        }
        const checkpoint = checkpoints[low];
        if (!checkpoint) return null;
        const cached = cachedMatches[index - checkpoint.firstResult];
        if (cachedCheckpoint !== checkpoint || !cached || !root.contains(cached.firstNode) || !root.contains(cached.lastNode)) {
          cachedMatches = replayReaderSearchWindow(root, checkpoint, needle);
          cachedCheckpoint = checkpoint;
        }
        return cachedMatches[index - checkpoint.firstResult];
      } };
      if (window.CSS?.highlights && window.Highlight && highlights) {
        const ranges = highlights.map((match) => {
          const range = document.createRange();
          range.setStart(match.firstNode, match.start);
          range.setEnd(match.lastNode, match.end);
          return range;
        });
        CSS.highlights.set('markdown-search', new Highlight(...ranges));
      }
      setActiveSearchMatch(0, options);
      return;
    }
    channel.port2.postMessage(null);
  };
  channel.port1.onmessage = scan;
  channel.port2.postMessage(null);
}

// Find again once the Reader has rendered. While the editor is open, Find
// belongs to the editor (Print refreshes the Reader behind it), and a search
// from here would move the caret to the first match. The editor renews its
// own search after an edit and when moving between matches.
function runSearchAfterRender(options = {}) {
  if (!editorSearch()) runSearch(options);
}

function runSearch(options = {}) {
  clearSearchHighlights();
  const query = elements.searchInput.value.trim();
  if (readerPageVirtualizer) {
    if (!query) {
      readerPageVirtualizer.setHoldAll(false);
      elements.searchCount.removeAttribute('aria-busy');
    } else {
        // Large Reader Find can scan page-by-page before the first eviction.
        // Holding every page here prevents the cache from ever becoming bounded.
        readerPageVirtualizer.setHoldAll(false);
    }
  }
  const editing = editorSearch();
  if (editing) {
    const { count, index, pending } = editing.find(query, options.preserve === true);
    editorSearchPending = pending === true;
    if (pending) {
      editorSearchProgressPercent = 0;
      searchMatchCount = count;
      activeSearchMatchIndex = index;
      elements.searchCount.setAttribute('aria-busy', 'true');
      updateSearchCount();
      return;
    }
    elements.searchCount.removeAttribute('aria-busy');
    searchMatchCount = count;
    setActiveSearchMatch(index, options);
    return;
  }
  editorSearchPending = false;
  window.markdownVisionEditorSearch?.clear();
  if (!query) {
    updateSearchCount();
    return;
  }

  if ((currentDocument?.batched || currentDocument?.content.length > 1_000_000) && !editorSearch()) {
    searchLargeReader(query, options, largeSearchGeneration);
    return;
  }

  const { text, segments } = readerSearchText(elements.markdownOutput);
  const positions = caseInsensitivePositions(text, query);
  const parts = [];
  let segmentIndex = 0;
  positions.forEach(({ start, end }, match) => {
    while (segmentIndex < segments.length && segments[segmentIndex].end <= start) segmentIndex += 1;
    for (let i = segmentIndex; i < segments.length && segments[i].start < end; i += 1) {
      const segment = segments[i];
      const from = Math.max(start, segment.start) - segment.start;
      const to = Math.min(end, segment.end) - segment.start;
      if (from < to) parts.push({ node: segment.node, from, to, match });
    }
  });
  searchMatchCount = positions.length;
  for (const { node, from, to, match } of parts.reverse()) {
    node.splitText(to);
    const matched = node.splitText(from);
    const mark = document.createElement('mark');
    mark.className = 'search-highlight';
    mark.dataset.searchMatch = String(match);
    matched.replaceWith(mark);
    mark.append(matched);
  }
  hasReaderDomSearchHighlights = parts.length > 0;
  setActiveSearchMatch(0);
}

document.addEventListener('markdownvision:editorsearchprogress', (event) => {
  const editing = editorSearch();
  if (!editing || editing.isStale()) return;
  editorSearchPending = true;
  editorSearchProgressPercent = event.detail.total > 0
    ? Math.min(100, Math.floor(event.detail.processed / event.detail.total * 100)) : 100;
  elements.searchCount.setAttribute('aria-busy', 'true');
  searchMatchCount = event.detail.count;
  if (activeSearchMatchIndex < 0 && searchMatchCount) setActiveSearchMatch(event.detail.index, { scroll: false });
  else updateSearchCount();
});

document.addEventListener('markdownvision:editorsearchready', (event) => {
  const editing = editorSearch();
  if (!editing || editing.isStale()) return;
  editorSearchPending = false;
  elements.searchCount.removeAttribute('aria-busy');
  searchMatchCount = event.detail.count;
  setActiveSearchMatch(activeSearchMatchIndex >= 0 ? activeSearchMatchIndex : event.detail.index, { scroll: false });
});

document.addEventListener('markdownvision:editorsearchfailed', () => {
  if (!editorSearch()) return;
  editorSearchPending = false;
  elements.searchCount.removeAttribute('aria-busy');
  searchMatchCount = 0;
  activeSearchMatchIndex = -1;
  elements.searchCount.textContent = interfaceText('Search could not be completed.');
  elements.previousSearchMatch.disabled = true;
  elements.nextSearchMatch.disabled = true;
});

function closeSearchPanel() {
  elements.searchPanel.hidden = true;
  elements.searchButton.setAttribute('aria-expanded', 'false');
  elements.searchInput.value = '';
  clearSearchHighlights();
  window.markdownVisionEditorSearch?.clear();
  editorSearchPending = false;
  elements.searchCount.removeAttribute('aria-busy');
  updateSearchCount();
}

function openSearchPanel() {
  elements.searchPanel.hidden = false;
  elements.searchButton.setAttribute('aria-expanded', 'true');
  elements.settingsPanel.hidden = true;
  elements.settingsButton.setAttribute('aria-expanded', 'false');
  closeFontSuggestions();
  elements.searchInput.focus();
  elements.searchInput.select();
  if (editorSearch()) runSearch({ preserve: true });
}

function containWideTables(container) {
  for (const table of container.querySelectorAll('table')) {
    const scroll = document.createElement('div');
    scroll.className = 'markdown-table-scroll';
    table.before(scroll);
    scroll.append(table);
  }
}

function addCodeCopyButtons(container) {
  container.querySelectorAll('pre').forEach((pre) => {
    if (pre.querySelector(':scope > .code-copy-button')) return;
    if (pre.querySelector(':scope > .code-block-controls')) return;
    const controls = document.createElement('div');
    controls.className = 'code-block-controls';
    controls.contentEditable = 'false';
    const select = document.createElement('select');
    select.className = 'code-language-select';
    setInterfaceLanguage(select);
    select.setAttribute('aria-label', interfaceText('Code language'));
    select.title = interfaceText('Code language');
    const field = pre.querySelector('.visual-code-editor');
    const info = pre.dataset.codeInfo ?? field?.dataset.codeLanguage ?? '';
    const normalized = window.markdownVisionCode.normalize(info);
    // A page can hold thousands of code blocks, so each starts with only its
    // current language. The full list, and detection for the Automatic label,
    // load when the reader focuses or presses the control.
    const languageLabel = (value) => value === ''
      ? interfaceText('Automatic') : value === 'plaintext' ? interfaceText('No language')
        : window.markdownVisionCode.languages.find(([name]) => name === value)?.[1] ?? info;
    select.add(new Option(languageLabel(normalized), normalized, true, true));
    let populated = false;
    const populateLanguages = () => {
      if (populated) return;
      populated = true;
      const current = select.value;
      const codeText = pre.dataset.codeDetected === undefined
        ? (field?.value ?? pre.querySelector(':scope > code')?.textContent ?? '') : '';
      const detected = pre.dataset.codeDetected ?? window.markdownVisionCode.detect(codeText);
      const detectedLabel = window.markdownVisionCode.languages.find(([name]) => name === detected)?.[1];
      const choices = [['', interfaceText('Automatic') + (detectedLabel ? ` (${detectedLabel})` : '')],
        ['plaintext', interfaceText('No language')], ...window.markdownVisionCode.languages];
      if (normalized && !choices.some(([value]) => value === normalized)) choices.push([normalized, info]);
      const options = choices.map(([value, label]) => new Option(label, value, value === normalized, value === current));
      select.replaceChildren(...options);
      select.value = current;
    };
    select.addEventListener('focus', populateLanguages);
    select.addEventListener('pointerdown', populateLanguages);
    select.addEventListener('keydown', populateLanguages);
    select.addEventListener('markdownvision:populate-languages', populateLanguages);
    select.addEventListener('change', () => {
      if (pre.closest('.editor-preview-content') && field) {
        pre.dispatchEvent(new CustomEvent('markdownvision:codelanguage', { bubbles: true, detail: { language: select.value } }));
        return;
      }
      const code = pre.querySelector(':scope > code');
      if (!code) return;
      const text = code.textContent;
      const highlighted = highlightCode(text, select.value);
      code.innerHTML = highlighted === null ? escapeHtml(text) : highlighted;
      code.classList.toggle('syntax-code', highlighted !== null);
      pre.dataset.codeInfo = select.value;
    });
    controls.append(select);
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'code-copy-button';
    button.contentEditable = 'false';
    setInterfaceLanguage(button);
    button.setAttribute('aria-label', interfaceText('Copy code'));
    button.title = interfaceText('Copy code');
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    const back = document.createElementNS(svg.namespaceURI, 'path');
    back.setAttribute('d', 'M8 7V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-2');
    const front = document.createElementNS(svg.namespaceURI, 'rect');
    for (const [name, value] of Object.entries({ x: '4', y: '7', width: '12', height: '14', rx: '2' })) front.setAttribute(name, value);
    svg.append(back, front);
    button.append(svg);
    controls.append(button);
    pre.prepend(controls);
  });
}

function createStreamedCodePage(text, sourceStart, sourceEnd, info = '', terminalNewline = false, visibleStart = 0) {
  const pre = document.createElement('pre');
  pre.className = 'large-code-fragment';
  pre.dataset.codeInfo = info;
  pre.dataset.codeDetected = '';
  if (terminalNewline) pre.dataset.codeTerminalNewline = 'true';
  const code = document.createElement('code');
  code.className = 'large-code-streamed';
  const segment = document.createElement('span');
  segment.className = 'large-code-segment';
  segment.dataset.sourceStart = String(sourceStart);
  segment.dataset.sourceEnd = String(sourceEnd);
  segment.dataset.visibleStart = String(visibleStart);
  segment.dataset.visibleEnd = String(visibleStart + text.length);
  segment.textContent = text;
  let lineBreaks = 0;
  for (let index = 0; index < text.length; index += 1) {
    if (text.charCodeAt(index) === 10) lineBreaks += 1;
  }
  const lineCount = Math.max(1, lineBreaks + (text.endsWith('\n') ? 0 : 1));
  const lineHeight = Number.parseFloat(getComputedStyle(pre).lineHeight) || 28;
  segment.style.containIntrinsicSize = `auto ${Math.max(1, lineCount) * lineHeight}px`;
  code.append(segment);
  pre.append(code);
  return pre;
}

const streamedCodeBlocks = new WeakMap();
const streamedCodeSourceReaders = new WeakMap();

function addStreamedCodeCopyControl(pre, section) {
  if (!pre || !section || pre.querySelector(':scope > .code-block-controls')) return;
  const controls = document.createElement('div');
  controls.className = 'code-block-controls';
  controls.contentEditable = 'false';
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'code-copy-button';
  button.contentEditable = 'false';
  button.dataset.streamedCodeCopy = 'true';
  button.disabled = section.dataset.codeBlockComplete !== 'true';
  setInterfaceLanguage(button);
  button.setAttribute('aria-label', interfaceText('Copy code'));
  button.title = interfaceText('Copy code');
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const back = document.createElementNS(svg.namespaceURI, 'path');
  back.setAttribute('d', 'M8 7V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-2');
  const front = document.createElementNS(svg.namespaceURI, 'rect');
  for (const [name, value] of Object.entries({ x: '4', y: '7', width: '12', height: '14', rx: '2' })) {
    front.setAttribute(name, value);
  }
  svg.append(back, front);
  button.append(svg);
  controls.append(button);
  pre.prepend(controls);
}

function markStreamedCodePageLast(section, terminalNewline) {
  if (!section) return;
  section.classList.add('large-code-page-last');
  section.dataset.codeTerminalNewline = String(Boolean(terminalNewline));
  const pre = section.querySelector('pre.large-code-fragment');
  if (pre) {
    if (terminalNewline) pre.dataset.codeTerminalNewline = 'true';
    else delete pre.dataset.codeTerminalNewline;
  }
}

function appendStreamedCodeChunk(container, currentBlock, data, addCopyControls = false) {
  const chunk = data.codeChunk;
  if (!chunk || typeof chunk.text !== 'string') throw new Error('A streamed code chunk is invalid');
  if (currentBlock) throw new Error('Streamed code chunks must be bounded reader pages');
  const sourceStart = Number.isSafeInteger(chunk.sourceStart) ? chunk.sourceStart : data.sourceStart;
  const sourceEnd = Number.isSafeInteger(chunk.sourceEnd) ? chunk.sourceEnd : sourceStart + chunk.text.length;
  let block = streamedCodeBlocks.get(container);
  if (chunk.first || !block) {
    block = { sourceStart, visibleLength: 0, firstSection: null, lastSection: null };
    streamedCodeBlocks.set(container, block);
  }
  if (block.firstSection) {
    block.firstSection.dataset.codeBlockSourceEnd = String(sourceEnd);
  }
  if (!chunk.text) {
    // When a code body ends exactly on a page boundary the worker emits an
    // empty final chunk to carry the closing-fence metadata. Apply that
    // metadata to the last visible page instead of dropping the terminator.
    if (chunk.done) {
      if (block.firstSection) {
        block.firstSection.dataset.codeBlockSourceEnd = String(sourceEnd);
        block.firstSection.dataset.codeBlockTerminalNewline = String(Boolean(chunk.terminalNewline));
        block.firstSection.dataset.codeBlockComplete = 'true';
        const copy = block.firstSection.querySelector('.code-copy-button[data-streamed-code-copy="true"]');
        if (copy) copy.disabled = false;
      }
      markStreamedCodePageLast(block.lastSection, chunk.terminalNewline);
    }
    return null;
  }
  const section = document.createElement('section');
  section.className = `large-markdown-section large-code-page${chunk.first ? ' large-code-page-first' : ''}${chunk.done ? ' large-code-page-last' : ''}`;
  const visibleStart = block.visibleLength;
  block.visibleLength += chunk.text.length;
  section.dataset.sourceStart = String(sourceStart);
  section.dataset.sourceEnd = String(sourceEnd);
  section.dataset.sourceLength = String(Math.max(0, sourceEnd - sourceStart));
  section.dataset.readerSourceBacked = 'true';
  section.dataset.codeInfo = chunk.info || '';
  section.dataset.codeTerminalNewline = String(Boolean(chunk.done && chunk.terminalNewline));
  section.dataset.codeVisibleStart = String(visibleStart);
  if (chunk.first || !block.firstSection) {
    block.firstSection = section;
    section.dataset.codeBlockSourceStart = String(sourceStart);
    section.dataset.codeBlockComplete = 'false';
  }
  section.dataset.codeBlockSourceEnd = String(sourceEnd);
  const pre = createStreamedCodePage(chunk.text, sourceStart, sourceEnd,
    chunk.info || '', Boolean(chunk.done && chunk.terminalNewline), visibleStart);
  if (addCopyControls && section === block.firstSection) addStreamedCodeCopyControl(pre, section);
  section.append(pre);
  container.append(section);
  block.lastSection = section;
  if (chunk.done) {
    section.dataset.codeBlockTerminalNewline = String(Boolean(chunk.terminalNewline));
    section.dataset.codeBlockComplete = 'true';
    if (block.firstSection) {
      block.firstSection.dataset.codeBlockSourceEnd = String(sourceEnd);
      block.firstSection.dataset.codeBlockTerminalNewline = String(Boolean(chunk.terminalNewline));
      block.firstSection.dataset.codeBlockComplete = 'true';
      const firstCopy = block.firstSection.querySelector('.code-copy-button[data-streamed-code-copy="true"]');
      if (firstCopy) firstCopy.disabled = false;
    }
    markStreamedCodePageLast(section, chunk.terminalNewline);
    const copy = section.querySelector('.code-copy-button[data-streamed-code-copy="true"]');
    if (copy) copy.disabled = false;
  }
  return section;
}

function appendStreamedParagraphChunk(container, data, metrics) {
  const chunk = data.paragraphChunk;
  if (!chunk || typeof chunk.text !== 'string') throw new Error('A streamed paragraph chunk is invalid');
  if (!chunk.text) return null;
  const section = document.createElement('section');
  section.className = 'large-markdown-section';
  section.dataset.sourceStart = String(data.sourceStart);
  section.dataset.sourceEnd = String(data.sourceEnd);
  section.dataset.sourceLength = String(Math.max(0, data.sourceEnd - data.sourceStart));
  const paragraph = document.createElement('p');
  paragraph.className = 'large-paragraph-fragment';
  paragraph.dataset.mdStart = String(data.sourceStart);
  paragraph.dataset.mdEnd = String(chunk.segments ? data.sourceEnd : data.sourceStart + chunk.text.length);
  if (chunk.segments) {
    for (const { kind, text, start, end } of chunk.segments) {
      const span = document.createElement(['code', 'strong', 'em'].includes(kind) ? kind : 'span');
      if (Number.isSafeInteger(start) && end - start === text.length) {
        span.dataset.mdStart = String(start);
        span.dataset.mdEnd = String(end);
        span.dataset.mdLiteralStart = String(start);
      }
      span.textContent = text;
      paragraph.append(span);
    }
  } else {
    paragraph.dataset.mdLiteralStart = String(data.sourceStart);
    paragraph.textContent = chunk.text;
  }
  let parent = section;
  for (const frame of chunk.structure?.ancestors || []) {
    if (frame.tag === 'p') continue;
    if (!['ul', 'ol', 'li', 'blockquote'].includes(frame.tag)) throw new Error('Invalid Markdown container');
    const element = document.createElement(frame.tag);
    if (frame.tag === 'ol') element.start = frame.ordinal;
    if (frame.tag === 'li' && !chunk.first) element.style.listStyleType = 'none';
    parent.append(element);
    parent = element;
  }
  parent.append(paragraph);
  section.style.containIntrinsicSize = `auto ${estimatedMarkdownSectionHeight(
    Number(section.dataset.sourceLength), metrics,
  )}px`;
  container.append(section);
  return section;
}

function appendStreamedSourceBlockChunk(container, data) {
  const chunk = data.sourceBlockChunk;
  if (!chunk || typeof chunk.text !== 'string') throw new Error('A streamed Markdown source block is invalid');
  if (!chunk.text) return null;
  const section = document.createElement('section');
  section.className = 'large-markdown-section large-source-block-page';
  section.dataset.sourceStart = String(data.sourceStart);
  section.dataset.sourceEnd = String(data.sourceEnd);
  section.dataset.sourceLength = String(Math.max(0, data.sourceEnd - data.sourceStart));
  const source = document.createElement('pre');
  source.className = 'reader-page-source-fallback large-source-block-fragment';
  source.setAttribute('aria-label', interfaceText('Markdown source'));
  const code = document.createElement('code');
  code.dataset.mdStart = String(data.sourceStart);
  code.dataset.mdEnd = String(data.sourceEnd);
  code.textContent = chunk.text;
  source.append(code);
  section.append(source);
  container.append(section);
  return section;
}

function updateDocumentOpenStatus() {
  const rendering = Boolean(largeMarkdownWorker && !largeMarkdownPaused);
  const partialDocument = currentDocument?.partial === true;
  const renderFailed = Boolean(currentDocument?.renderFailed);
  if (!showOpeningDocumentStatus && !rendering && !partialDocument && !renderFailed) {
    elements.documentOpenStatus.hidden = true;
    return;
  }
  setInterfaceLanguage(elements.documentOpenStatus, true);
  const stoppedPartial = partialDocument && elements.documentOpenStatus.dataset.phase === 'partial';
  if (renderFailed) {
    elements.documentOpenLabel.textContent = interfaceText('Could not open document');
    elements.documentOpenProgress.removeAttribute('value');
    elements.documentOpenProgress.hidden = true;
  } else if (stoppedPartial) {
    elements.documentOpenLabel.textContent = interfaceText('Loading stopped. This preview is incomplete.');
    elements.documentOpenProgress.removeAttribute('value');
    elements.documentOpenProgress.hidden = true;
  } else {
    elements.documentOpenLabel.textContent = interfaceText('Loading document…');
    elements.documentOpenProgress.hidden = false;
  }
  elements.documentOpenStatus.hidden = false;
}

function setDocumentOpenPhase(phase) {
  if (['reading', 'indexing', 'rendering', 'partial'].includes(phase)
      && elements.documentOpenStatus.dataset.phase !== phase) {
    elements.documentOpenStatus.dataset.phase = phase;
    updateDocumentOpenStatus();
  }
}

function updateDocumentSearchAvailability() {
  const hasReadableContent = Boolean((!largeMarkdownWorker && !currentDocument?.loading)
    || currentDocument?.preview === true || currentDocument?.previewContent !== undefined
    || elements.markdownOutput.childNodes.length > 0);
  elements.searchInput.disabled = !hasReadableContent;
  elements.searchButton.disabled = !hasReadableContent;
}

function finishCurrentDocumentLoad(documentId, complete, { editablePartial = false } = {}) {
  if (!currentDocument || currentDocument.documentId !== documentId || !currentDocument.loading) return false;
  currentDocument.partial = !complete;
  if (editablePartial) currentDocument.loading = false;
  if (complete) {
    currentDocument.loading = false;
    delete currentDocument.partialContent;
    delete currentDocument.previewContent;
  } else if (currentDocument.previewContent !== undefined) {
    currentDocument.content = currentDocument.previewContent;
    currentDocument.batched = false;
    currentDocument.partialContent = currentDocument.previewContent;
    delete currentDocument.previewContent;
    try {
      elements.markdownOutput.replaceChildren(parseMarkdown(currentDocument.content, { asFragment: true }));
    } catch {
      // Even the bounded preview can fail to allocate during memory pressure.
      // Keep the source snapshot and loading state intact for recovery instead
      // of letting the fallback itself escape the original error handler.
      try { elements.markdownOutput.replaceChildren(); } catch { /* The renderer is already out of memory. */ }
      currentDocument.renderFailed = true;
    }
  }
  updateDocumentSearchAvailability();
  updatePrintButton();
  if (complete) void releaseUnusedMemory();
  if (complete && elements.searchInput.value.trim()) runSearchAfterRender();
  if (!complete) {
    showOpeningDocumentStatus = true;
    setDocumentOpenPhase('partial');
    updateDocumentOpenStatus();
  } else if (!activeDocumentOpen && !openingDocument) {
    showOpeningDocumentStatus = false;
    $('#editorWorkspace').inert = $('#editorTools').inert = false;
    elements.openButton.disabled = false;
    $('#editorToggle').disabled = false;
    $('#newFileButton').disabled = false;
    updateDocumentOpenStatus();
  }
  document.dispatchEvent(new CustomEvent('markdownvision:documentloadfinished', {
    detail: { documentId, complete: Boolean(complete) }
  }));
  return true;
}

function stopLargeMarkdownRender() {
  resumeLargeMarkdownBatch = null;
  clearTimeout(largeMarkdownProgressTimer);
  largeMarkdownProgressTimer = null;
  if (largeMarkdownWorker) {
    largeMarkdownWorker.terminate();
    largeMarkdownWorker = null;
  }
  largeMarkdownFirstBatchResolve?.(false);
  largeMarkdownFirstBatchResolve = null;
  if (largeMarkdownCancelHandler) {
    const cancelButton = $('#cancelDocumentRead');
    cancelButton.removeEventListener('click', largeMarkdownCancelHandler);
    cancelButton.hidden = true;
    largeMarkdownCancelHandler = null;
  }
  updateDocumentOpenStatus();
}

function appendMarkdownBatch(target, data) {
  if (!data.code) {
    if (typeof data.html !== 'string') throw new TypeError('A Markdown render batch is missing its HTML payload');
    target.append(sanitizeHtml(data.html, true));
    return;
  }
  // Text nodes preserve literal code without escaping and reparsing megabytes of HTML.
  const pre = document.createElement('pre');
  pre.dataset.codeInfo = data.code.info;
  pre.dataset.codeDetected = '';
  if (data.code.terminalNewline) pre.dataset.codeTerminalNewline = 'true';
  const code = document.createElement('code');
  code.textContent = data.code.text;
  pre.append(code);
  target.append(pre);
}

function createStreamFootnoteList(target) {
  appendFootnoteSeparator(target);
  const { section, list } = createFootnoteSection();
  target.append(section);
  return list;
}

function appendFootnoteSeparator(target) {
  const separator = document.createElement('hr');
  separator.className = 'footnotes-sep';
  target.append(separator);
}

function createFootnoteSection() {
  const section = document.createElement('section');
  section.className = 'footnotes';
  const list = document.createElement('ol');
  list.className = 'footnotes-list';
  section.append(list);
  return { section, list };
}

function createReaderFootnotePages(view) {
  const maxItems = 64;
  const maxMarkupChars = 256 * 1024;
  let page = null;
  let item = null;
  let ordinal = 0;
  let spilled = false;

  function startPage(start) {
    page = { ...createFootnoteSection(), chars: 0, backlinks: false, first: null, last: null };
    if (start !== 1) page.list.start = start;
  }

  async function flush() {
    if (!page) return;
    const { section, first, last } = page;
    const footnoteRange = first === null ? null : { first, last };
    section.classList.add('large-markdown-section', 'reader-footnote-page');
    await view.appendStoredFooterPage(section, footnoteRange);
    page = null;
    spilled = true;
  }

  return {
    async appendItem(html) {
      if (page && (page.list.childElementCount >= maxItems || page.chars + html.length > maxMarkupChars)) {
        await flush();
      }
      ordinal += 1;
      if (!page) startPage(ordinal);
      item = appendStreamFootnoteItem(page.list, html);
      page.first ??= ordinal;
      page.last = ordinal;
      page.chars += html.length;
      page.backlinks = false;
      return item;
    },
    async appendBacklinks(html, inParagraph) {
      if (!page || !item) throw new Error('The footnote list item was not started');
      if (page.backlinks && page.chars + html.length > maxMarkupChars) {
        await flush();
        startPage(ordinal);
        item = document.createElement('li');
        item.className = 'footnote-item reader-footnote-continuation';
        if (inParagraph) item.append(document.createElement('p'));
        page.list.append(item);
      }
      appendStreamFootnoteBacklinks(item, html, inParagraph);
      page.chars += html.length;
      page.backlinks = true;
    },
    async finish() {
      if (spilled) await flush();
      else if (page && !view.disposed) view.root.append(page.section);
      page = item = null;
    },
  };
}

function appendStreamFootnoteItem(list, html) {
  const fragment = sanitizeHtml(html, true);
  const item = fragment.querySelector('li.footnote-item');
  if (!item) throw new Error('A streamed footnote item is invalid');
  list.append(fragment);
  return item;
}

function appendStreamFootnoteBacklinks(item, html, inParagraph) {
  const fragment = sanitizeHtml(html, true);
  let target = item;
  if (inParagraph) {
    while (target.lastElementChild && target.lastElementChild.tagName !== 'P') {
      target = target.lastElementChild;
    }
    if (target.lastElementChild?.tagName === 'P') target = target.lastElementChild;
    else throw new Error('A streamed footnote paragraph is missing');
  }
  target.append(fragment);
}

function markdownTableRows(html) {
  const body = sanitizeHtml('<table><tbody>' + html + '</tbody></table>', true).querySelector('tbody');
  if (!body) throw new Error('Could not render table rows');
  const fragment = document.createDocumentFragment();
  fragment.append(...body.childNodes);
  return fragment;
}

function markdownSectionHeightMetrics() {
  const style = getComputedStyle(elements.markdownOutput);
  const fontSize = Number.parseFloat(style.fontSize) || 18;
  const parsedLineHeight = Number.parseFloat(style.lineHeight);
  const lineHeight = Number.isFinite(parsedLineHeight) ? parsedLineHeight : fontSize * 1.6;
  const width = Math.max(fontSize * 12, elements.markdownOutput.clientWidth || 800);
  const averageCharactersPerLine = Math.max(24, width / (fontSize * 0.54));
  return { lineHeight, averageCharactersPerLine };
}

function estimatedMarkdownSectionHeight(sourceChars, metrics) {
  return Math.max(1200, Math.ceil((sourceChars / metrics.averageCharactersPerLine) * metrics.lineHeight * 1.2));
}

// One DocumentCore per open store. Consumers move onto it phase by phase; the
// Reader keeps its interactive page state in core.uiState from Phase 1.
const documentCores = new WeakMap();
function documentCoreFor(store) {
  const DocumentCore = window.MarkdownVisionDocumentCore?.DocumentCore;
  if (!store || !DocumentCore) return null;
  let core = documentCores.get(store);
  if (!core) {
    core = DocumentCore.fromStore(store);
    documentCores.set(store, core);
  }
  return core;
}

// Reader pages are mounted only near the viewport. While a document streams in,
// the first pages mount for first content; later pages register unmounted
// unless the reader is already looking at the end of what has arrived.
const READER_LEAD_MOUNTED_PAGES = 8;

function decodeHtmlText(text) {
  return text.replace(/&(?:#(\d+)|#x([\da-f]+)|(amp|lt|gt|quot|apos|nbsp));/gi, (_entity, decimal, hex, name) => {
    if (decimal) return String.fromCodePoint(Number(decimal));
    if (hex) return String.fromCodePoint(Number.parseInt(hex, 16));
    return { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0' }[name.toLowerCase()];
  });
}

// Anchor ids and the accessible label of a page, read from its HTML without
// building DOM. Extra matches are harmless: an anchor only selects a page.
function readerPageSummaryFromHtml(html) {
  const anchors = [];
  for (const match of html.matchAll(/\s(?:id|data-section-anchor)="([^"]+)"/g)) anchors.push(decodeHtmlText(match[1]));
  const heading = /<h([1-6])\b([^>]*)>([\s\S]*?)<\/h\1>/i.exec(html);
  const plain = (fragment) => decodeHtmlText(fragment.replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim().slice(0, 160);
  if (heading) {
    const id = /\sid="([^"]*)"/.exec(heading[2])?.[1];
    return { anchors, accessibility: { headingTag: `h${heading[1]}`, headingId: id ? decodeHtmlText(id) : '',
      label: plain(heading[3]) } };
  }
  return { anchors, accessibility: { headingTag: '', headingId: '', label: plain(html.slice(0, 2000)) } };
}

function readerTailNearViewport() {
  const last = elements.markdownOutput.lastElementChild;
  if (!last) return true;
  if (last.dataset?.readerOutsideWindow === 'true') return false;
  const box = elements.readerShell.getBoundingClientRect();
  const rect = last.getBoundingClientRect();
  return rect.top < box.bottom + box.height * 2;
}

function createReaderPageVirtualizer(store, revision, readSourceRange = null, renderOptions = null, renderPages = null,
  referenceStorageName = undefined, sharedStorage = null) {
  const pageMetadata = record => renderPages?.get(record.sourceStart, record.sourceEnd);
  const ReaderPageVirtualizer = window.MarkdownVisionReaderPageVirtualizer?.ReaderPageVirtualizer;
  if (!ReaderPageVirtualizer) return null;
  let reconstruction = null;
  let reconstructionUnavailable = false;
  let pendingProofs = 0;
  let readerStorage = null;
  const openReaderStorage = () => {
    if (!readerStorage && sharedStorage) readerStorage = sharedStorage.open();
    if (!readerStorage) {
      const locks = navigator.locks;
      const name = `markdown-vision-references-${locks ? 'locked-' : ''}${crypto.randomUUID()}`;
      readerStorage = window.MarkdownVisionMarkdownPageStream.MarkdownReferenceStorage.create(indexedDB, name, locks);
    }
    return readerStorage;
  };
  let footerPage = 0;
  const indexedReferences = store && readerMarkdownContextIndex?.store === store
    ? readerMarkdownContextIndex.referencesAt(revision, { allowPartial: true }) : null;
  const references = indexedReferences || (store && largeMarkdownReferences?.store === store
    && largeMarkdownReferences.revision === revision ? largeMarkdownReferences.values : {});
  const reconstructionService = () => {
    if (!store || currentDocument?.documentStore !== store || store.revision !== revision) {
      throw new Error('The Markdown page source is no longer current');
    }
    if (!reconstruction) {
      if (reconstructionUnavailable || !window.MarkdownVisionPageReconstruction?.MarkdownPageReconstruction) {
        throw new Error('Markdown page reconstruction is unavailable');
      }
      const pageWorker = new Worker('large-markdown-worker.js');
      try {
        reconstruction = new window.MarkdownVisionPageReconstruction.MarkdownPageReconstruction({
          store, revision, documentId: String(currentDocument.documentId || 'reader'), references, referenceStorageName,
          worker: pageWorker,
          options: renderOptions || { locale: counterLocale, taskLabel: interfaceText('Task'),
            backReferenceLabel: interfaceText('Back to footnote reference'), alertLabels: alertLabels() },
        });
      } catch (error) {
        pageWorker.terminate();
        reconstructionUnavailable = true;
        throw error;
      }
    }
    return reconstruction;
  };
  // Reader Find: a few page workers count matches in rendered pages.
  // They hold about 550 MiB after a search of 100 MB, so they end once idle.
  let searchPool = null;
  let searchPoolIdleTimer = 0;
  const disposeSearchPool = () => {
    clearTimeout(searchPoolIdleTimer);
    for (const service of searchPool || []) service.dispose();
    searchPool = null;
  };
  const releaseIdleSearchPool = () => {
    if (!searchPool?.every((service) => service.pendingCount === 0)) return;
    disposeSearchPool();
    void releaseUnusedMemory();
  };
  const searchServices = () => {
    clearTimeout(searchPoolIdleTimer);
    if (searchPool) return searchPool;
    searchPool = [];
    const Service = window.MarkdownVisionPageReconstruction?.MarkdownPageReconstruction;
    if (!Service || !store) return searchPool;
    const size = Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 2) - 2));
    for (let index = 0; index < size; index += 1) {
      const worker = new Worker('large-markdown-worker.js');
      try {
        searchPool.push(new Service({
          store, revision, documentId: String(currentDocument.documentId || 'reader'), references, referenceStorageName,
          worker, options: renderOptions || { locale: counterLocale, taskLabel: interfaceText('Task'),
            backReferenceLabel: interfaceText('Back to footnote reference'), alertLabels: alertLabels() },
        }));
      } catch {
        worker.terminate();
        break;
      }
    }
    return searchPool;
  };
  const makeReconstructedPage = async (record, { signal } = {}) => {
    const metadata = await renderPages?.load(record.sourceStart, record.sourceEnd);
    if (!metadata) throw new Error('The Markdown page metadata is unavailable');
    const reconstruction = reconstructionService();
    const html = await reconstruction.reconstruct({ start: record.sourceStart, end: record.sourceEnd,
      headings: metadata.headings, footnotes: metadata.footnotes, signal });
    if (currentDocument?.documentStore !== store || store.revision !== revision) {
      throw new Error('The Markdown page changed while it was being restored');
    }
    const page = document.createElement('div');
    appendMarkdownBatch(page, { html });
    containWideTables(page);
    addCodeCopyButtons(page);
    syncPictureSourcesToTheme(page);
    page.querySelectorAll('img').forEach((image) => { image.loading = 'lazy'; });
    return page;
  };
  const readStoredFooterPage = async (record, { signal } = {}) => {
    signal?.throwIfAborted();
    if (virtualizer.disposed || currentDocument?.documentStore !== store || store?.revision !== revision) {
      throw new DOMException('The Reader footer revision changed', 'AbortError');
    }
    const storage = await readerStorage;
    const html = await storage?.readReaderFooterPage(record.footerPage);
    signal?.throwIfAborted();
    if (virtualizer.disposed || currentDocument?.documentStore !== store || store.revision !== revision) {
      throw new DOMException('The Reader footer revision changed', 'AbortError');
    }
    if (typeof html !== 'string') throw new Error('The stored Reader footer page is missing');
    const page = document.createElement('div');
    page.innerHTML = html;
    return page;
  };
  const readPageSource = async (record, { signal } = {}) => {
    if (store && currentDocument?.documentStore === store && store.revision === revision) {
      return store.readTextRange(record.sourceStart, record.sourceEnd, {
        revision,
        maxChars: record.sourceLength, signal,
      });
    }
    if (!store && currentDocument?.documentStore == null && typeof readSourceRange === 'function') {
      return readSourceRange(record.sourceStart, record.sourceEnd);
    }
    throw new Error('The source for this streamed code page is no longer available');
  };
  const readExactSourceFallback = async (record, { signal } = {}) => {
    if (!store || currentDocument?.documentStore !== store || store.revision !== revision
        || !Number.isSafeInteger(record.sourceStart) || !Number.isSafeInteger(record.sourceEnd)
        || !Number.isSafeInteger(record.sourceLength) || record.sourceStart < 0
        || record.sourceEnd - record.sourceStart !== record.sourceLength
        || record.sourceLength <= 0 || record.sourceLength > window.MarkdownVisionMarkdownPageStream.MAX_CARRY_CHARS) {
      throw new Error('This page no longer has an exact bounded source range');
    }
    const source = await store.readTextRange(record.sourceStart, record.sourceEnd, {
      revision,
      maxChars: record.sourceLength, signal,
    });
    if (currentDocument?.documentStore !== store || store.revision !== revision
        || typeof source !== 'string' || source.length !== record.sourceLength) {
      throw new Error('This page source changed while memory recovery was in progress');
    }
    return source;
  };
  const makeSourceFallbackPage = async (record, options) => {
    const source = await readExactSourceFallback(record, options);
    const page = document.createElement('div');
    page.className = 'reader-page-memory-fallback';
    page.setAttribute('role', 'note');
    page.setAttribute('aria-label', interfaceText('Memory is limited. This section is shown as Markdown source.'));
    if (record.accessibility.headingId) {
      const headingAnchor = document.createElement('span');
      headingAnchor.className = 'reader-virtual-anchor';
      headingAnchor.id = record.accessibility.headingId;
      headingAnchor.setAttribute('aria-hidden', 'true');
      page.append(headingAnchor);
    }
    const notice = document.createElement('p');
    notice.className = 'reader-page-memory-fallback-label';
    notice.setAttribute('role', 'status');
    notice.textContent = interfaceText('Memory is limited. This section is shown as Markdown source.');
    const sourceView = document.createElement('pre');
    sourceView.className = 'reader-page-source-fallback';
    sourceView.setAttribute('aria-label', interfaceText('Markdown source'));
    sourceView.dataset.mdStart = String(record.sourceStart);
    sourceView.dataset.mdEnd = String(record.sourceEnd);
    sourceView.textContent = source;
    page.append(notice, sourceView);
    return page;
  };
  const makeSourceBackedCodePage = async (record, options) => {
    const text = await readPageSource(record, options);
    if (typeof text !== 'string' || text.length > record.sourceLength) {
      throw new Error('The streamed code page could not be recovered from its source');
    }
    const page = document.createElement('div');
    const pre = createStreamedCodePage(text, record.sourceStart, record.sourceEnd,
      record.section.dataset.codeInfo || '', record.section.querySelector('pre')
        ?.dataset.codeTerminalNewline === 'true' || record.section.dataset.codeTerminalNewline === 'true',
      Number(record.section.dataset.codeVisibleStart) || 0);
    if (record.section.classList.contains('large-code-page-first')) {
      addStreamedCodeCopyControl(pre, record.section);
    }
    page.append(pre);
    return page;
  };
  const virtualizer = new ReaderPageVirtualizer(elements.markdownOutput, {
    scrollRoot: elements.readerShell,
    isSourceCurrent: () => !store || store.revision === revision,
    maxResidentPages: 24,
    maxPageChars: window.MarkdownVisionMarkdownPageStream.MAX_CARRY_CHARS,
    maxResidentEstimatedBytes: 16 * 1024 * 1024,
    uiState: documentCoreFor(store)?.uiState,
    compressedStorage: store && typeof indexedDB !== 'undefined' ? openReaderStorage : null,
    onDispose: () => {
      disposeSearchPool();
      reconstruction?.dispose();
      void readerStorage?.then(storage => storage.dispose()).catch(() => {});
      sharedStorage?.dispose();
    },
    // A page with recorded parser context is rebuilt from source when it comes
    // back into view, so eviction keeps no copy of its HTML. Comparing the
    // rebuilt page with the streamed one is a debug check, not a condition.
    prepareSourceBackedPage: async (record) => {
      const metadata = pageMetadata(record);
      if (!metadata || currentDocument?.documentStore !== store || store.revision !== revision) return false;
      if (globalThis.markdownVisionDebugPageReconstruction === true) {
        if (metadata.proof) await metadata.proof;
        if (!metadata.verified) {
          const page = await makeReconstructedPage(record);
          if (page.innerHTML !== record.section.innerHTML) {
            console.error('Reader page reconstruction differs from the streamed page', record.sourceStart, record.sourceEnd);
            return false;
          }
        }
      }
      return true;
    },
    readSourceBackedPage: (record, options) => record.footerPage !== null ? readStoredFooterPage(record, options)
      : pageMetadata(record) ? makeReconstructedPage(record, options) : makeSourceBackedCodePage(record, options),
    sourceFallbackLabel: interfaceText('Memory is limited. This section is shown as Markdown source.'),
    isSourceFallbackCurrent: () => Boolean(store && currentDocument?.documentStore === store
      && store.revision === revision),
    validateSourceFallback: async (record) => {
      const source = await readExactSourceFallback(record);
      return source.length === record.sourceLength;
    },
    restoreSourceFallbackPage: makeSourceFallbackPage,
    // Pages registered before they were mounted keep the parser's HTML; it is
    // sanitized here, on the way into the DOM, exactly as on first render.
    restoreUnsanitizedPage(target, html) {
      appendMarkdownBatch(target, { html });
      containWideTables(target);
      syncPictureSourcesToTheme(target);
      target.querySelectorAll('img').forEach((image) => { image.loading = 'lazy'; });
    },
    async restoreSourceBackedPage(section, record) {
      const page = record.footerPage !== null ? await readStoredFooterPage(record) : pageMetadata(record)
        ? await makeReconstructedPage(record) : await makeSourceBackedCodePage(record);
      section.replaceChildren(...page.childNodes);
    },
    onRestore(section, record) {
      if ((!record?.sourceBacked && !record?.sourceFallback) || record?.footerPage != null) {
        const renderedCodeBlocks = [...section.querySelectorAll(
          'pre:not(.large-code-fragment, .large-source-block-fragment, .reader-page-source-fallback)')];
        if (renderedCodeBlocks.length) {
          renderedCodeBlocks.forEach((pre) => pre.querySelectorAll(':scope > .code-block-controls')
            .forEach((controls) => controls.remove()));
          addCodeCopyButtons({ querySelectorAll: () => renderedCodeBlocks });
        }
      }
      syncPictureSourcesToTheme(section);
      section.querySelectorAll('img').forEach((image) => { image.loading = 'lazy'; });
    },
    async onRestoreFailure(record) {
      const fallback = document.createElement('div');
      fallback.className = 'reader-page-restore-fallback';
      const notice = document.createElement('p');
      notice.setAttribute('role', 'alert');
      notice.textContent = interfaceText('Could not open document');
      fallback.append(notice);
      if (Number.isSafeInteger(record.sourceStart) && Number.isSafeInteger(record.sourceEnd)
          && record.sourceEnd >= record.sourceStart) {
        try {
          let source = null;
          if (store && currentDocument?.documentStore === store && store.revision === revision) {
            source = await store.readTextRange(record.sourceStart, record.sourceEnd, {
              revision,
              maxChars: record.sourceLength,
            });
          } else if (!store && currentDocument?.documentStore == null && typeof readSourceRange === 'function') {
            source = await readSourceRange(record.sourceStart, record.sourceEnd);
          }
          if (typeof source !== 'string' || source.length > record.sourceLength) {
            throw new Error('The Markdown source range could not be recovered');
          }
          const sourceView = document.createElement('pre');
          sourceView.className = 'reader-page-source-fallback';
          sourceView.setAttribute('aria-label', interfaceText('Markdown source'));
          sourceView.textContent = source;
          fallback.append(sourceView);
        } catch (error) {
          console.error('Could not recover the source for a reader page:', error);
        }
      }
      return fallback;
    },
    onError(error) {
      console.error('Reader page virtualization failed:', error);
    },
  });
  virtualizer.appendStoredFooterPage = async (section, footnoteRange) => {
    if (virtualizer.disposed || currentDocument?.documentStore !== store || store?.revision !== revision) {
      throw new DOMException('The Reader footer revision changed', 'AbortError');
    }
    const storage = await openReaderStorage();
    const page = ++footerPage;
    await storage.writeReaderFooterPage(page, section.innerHTML);
    if (virtualizer.disposed || currentDocument?.documentStore !== store || store.revision !== revision) {
      throw new DOMException('The Reader footer revision changed', 'AbortError');
    }
    virtualizer.root.append(section);
    virtualizer.register(section, { footerPage: page, footnoteRange });
  };
  virtualizer.scheduleReconstructionProof = (data) => {
    const metadata = renderPages?.add(data);
    if (!metadata || pendingProofs >= 2 || typeof data.verificationSource !== 'string'
        || data.verificationSource.length !== data.sourceEnd - data.sourceStart) return;
    pendingProofs += 1;
    metadata.proof = Promise.resolve().then(() => reconstructionService().reconstruct({
      start: data.sourceStart, end: data.sourceEnd, source: data.verificationSource,
      headings: metadata.headings, footnotes: metadata.footnotes,
    })).then((html) => {
      if (currentDocument?.documentStore === store && store.revision === revision && !virtualizer.disposed) {
        metadata.verified = html === data.html;
      }
    }).catch(() => {}).finally(() => { pendingProofs -= 1; metadata.proof = null; });
  };
  // Resolves to a worker's search result for a source page, or null where
  // the page is searched in its DOM.
  virtualizer.searchSourcePage = async (pageIndex, request, { signal } = {}) => {
    // A page with scan metadata for exactly its source range renders alone;
    // a streamed code page holds a slice of one code block and does not.
    const record = virtualizer.byPageIndex?.get(pageIndex);
    const skip = (reason) => {
      const skips = virtualizer.searchSkips ||= {};
      skips[reason] = (skips[reason] || 0) + 1;
      return null;
    };
    if (!record) return skip('no record');
    if (record.footerPage !== null) return skip('footer');
    if (record.sourceFallback) return skip('fallback');
    if (!renderPages) return skip('no render pages');
    if (record.section?.classList?.contains('large-code-page')) return skip('code page');
    if (!Number.isSafeInteger(record.sourceStart) || !(record.sourceEnd > record.sourceStart)) return skip('no range');
    if (virtualizer.disposed || currentDocument?.documentStore !== store || store.revision !== revision) return skip('stale');
    const metadata = await renderPages.load(record.sourceStart, record.sourceEnd);
    if (!metadata) return skip('no metadata');
    const pool = searchServices();
    if (!pool.length) return null;
    const service = pool.reduce((best, candidate) => candidate.pendingCount < best.pendingCount ? candidate : best);
    return service.search({ start: record.sourceStart, end: record.sourceEnd, headings: metadata.headings,
      footnotes: metadata.footnotes, signal, ...request }).finally(() => {
      clearTimeout(searchPoolIdleTimer);
      searchPoolIdleTimer = setTimeout(releaseIdleSearchPool, 5000);
    });
  };
  // A source page's heading assignments ({line, id}, lines from the page's
  // first line), or null.
  virtualizer.pageHeadings = async (pageIndex) => {
    const record = virtualizer.byPageIndex?.get(pageIndex);
    if (!record || record.footerPage !== null || !renderPages || virtualizer.disposed
        || currentDocument?.documentStore !== store || store.revision !== revision) return null;
    const metadata = await renderPages.load(record.sourceStart, record.sourceEnd);
    return metadata?.headings || null;
  };
  virtualizer.releaseIdleSearchWorkers = releaseIdleSearchPool;
  virtualizer.searchWorkerCount = () => searchPool?.length || Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 2) - 2));
  virtualizer.rebindIdenticalSource = nextRevision => {
    if (virtualizer.disposed || store.revision !== nextRevision) return false;
    disposeSearchPool();
    reconstruction?.dispose();
    reconstruction = null;
    reconstructionUnavailable = false;
    revision = nextRevision;
    if (renderPages) renderPages.revision = nextRevision;
    return true;
  };
  return virtualizer;
}

// The paged worker limits parser memory for normal blocks. It falls back to the
// existing full parser for a block that exceeds the bounded carry window.
// A stored document without a page index (after an edit, say) is scanned
// from the store first, so it renders through the same indexed pages as an
// opened one. A scan that stops sends it to the render pass.
function needsStoreScan(documentStore, collectedContext, renderOptions) {
  return Boolean(documentStore && !collectedContext && !renderOptions.storeScanned
    && documentStore.scanIndexAbandonedRevision !== documentStore.revision
    && !/\.json$/i.test(currentDocument?.name || '') && typeof documentStore.readTextRange === 'function');
}

async function renderAfterStoreScan(markdown, renderOptions) {
  const store = renderOptions.documentStore;
  const revision = store.revision;
  const length = store.length;
  const render = (collectedContext) => renderLargeMarkdown(markdown, { ...renderOptions, collectedContext, storeScanned: true });
  // The record is used once; the render takes a new one.
  const record = readerScanRecord?.store === store && readerScanRecord.spans.has(revision) ? readerScanRecord : null;
  if (record) readerScanRecord = null;
  else setReaderScanRecord(null);
  let abandoned = false;
  let collector = null;
  // The scan holds the render slot: a newer render stops it.
  const hold = { deferred: Boolean(markdownContextRebuild || markdownContextRebuildTimer) };
  const releaseHold = () => {
    if (markdownContextScanHold !== hold) return;
    markdownContextScanHold = null;
    if (hold.deferred && currentDocument?.documentStore === store) scheduleMarkdownContextRebuild(store);
  };
  const slot = { terminate() { abandoned = true; collector?.dispose(); releaseHold(); } };
  stopLargeMarkdownRender();
  cancelMarkdownContextRebuild();
  markdownContextScanHold = hold;
  largeMarkdownWorker = slot;
  // Cancel stops the scan as it would stop a render: the store and any
  // unsaved edits stay, and the Reader is marked incomplete.
  if (currentDocument?.loading && !currentDocument?.preview) {
    const cancelButton = $('#cancelDocumentRead');
    const cancelScan = () => {
      if (largeMarkdownWorker === slot) stopLargeMarkdownRender();
      finishCurrentDocumentLoad(currentDocument?.documentId, false,
        { editablePartial: renderOptions.keepStoreOnFailure === true });
      if (renderOptions.disposeStoreOnCancel || renderOptions.keepStoreOnFailure !== true) {
        void store.dispose();
        if (currentDocument?.documentStore === store) delete currentDocument.documentStore;
      }
    };
    cancelButton.textContent = interfaceText('Cancel');
    cancelButton.hidden = false;
    largeMarkdownCancelHandler = cancelScan;
    cancelButton.addEventListener('click', cancelScan, { once: true });
  }
  setDocumentOpenPhase('indexing');
  updateDocumentOpenStatus();
  let scanError = null;
  // Streams store text from start into the collector, a page of the
  // store's size at a time, the next read overlapping the worker's parse.
  // Stops early when a region scan converges.
  const streamText = async (from) => {
    const step = 256 * 1024;
    let pending = Promise.resolve();
    for (let start = from; start < length && !abandoned && !collector.converged; start += step) {
      const end = Math.min(length, start + step);
      let text;
      // A read failure is the document's; a parse failure only ends the scan.
      try { text = await store.readTextRange(start, end, { revision, maxChars: end - start }); }
      catch (error) { scanError = error; break; }
      if (largeMarkdownWorker !== slot) break;
      await pending;
      if (collector.converged) break;
      pending = collector.append(text, start);
    }
    await pending;
  };
  let collectedContext = null;
  let pageIndex = null;
  if (record) {
    try {
      ({ collectedContext, pageIndex } = await regionScanFromRecord(record, store, length, {
        createCollector: (options) => (collector = createIndexingContextCollector(length, {
          ...options, onIndexAbandoned: () => { abandoned = true; } })),
        streamText, isCurrent: () => largeMarkdownWorker === slot && !abandoned,
      }) || {});
    } catch {
      collectedContext = null;
    }
    if (!collectedContext) {
      collector?.dispose();
      pageIndex?.dispose();
      pageIndex = null;
      collector = null;
      abandoned = largeMarkdownWorker !== slot;
    }
  }
  if (!collectedContext && !scanError && !abandoned && largeMarkdownWorker === slot) {
    pageIndex = createDocumentPageIndex();
    if (pageIndex) {
      try {
        collector = createIndexingContextCollector(length, {
          onIndexPage: (message) => pageIndex.add(message),
          onIndexAbandoned: () => { abandoned = true; },
        });
        await streamText(0);
        if (!abandoned && !scanError) collectedContext = await collector.finish(length);
      } catch {
        collectedContext = null;
      }
    }
  }
  if (largeMarkdownWorker !== slot) {
    collectedContext?.worker?.terminate();
    pageIndex?.dispose();
    releaseHold();
    return false;
  }
  largeMarkdownWorker = null;
  releaseHold();
  if (collectedContext?.indexed && pageIndex && store.revision === revision) {
    collectedContext.pageIndex = pageIndex;
    return render(collectedContext);
  }
  collector?.dispose();
  collectedContext?.worker?.terminate();
  pageIndex?.dispose();
  if (scanError && store.revision === revision) {
    return renderLargeMarkdown(markdown, { ...renderOptions, collectedContext: null, storeScanned: true, scanError });
  }
  if (store.revision === revision) store.scanIndexAbandonedRevision = revision;
  return render(null);
}

// Rebuilds the Reader's page index for the store's revision from the scan
// record: the pages before the changed span are kept, a region scan reads
// from the page before the span until it meets an old page start, and the
// pages after are shifted, their metadata moved rather than copied. The
// region takes the heading IDs of the pages it replaces, which is valid
// while its sequence of headings is unchanged (adoptHeadingIds). Returns
// null whenever the region could change something outside it (a heading
// sequence, a reference or footnote definition, a link alias), and the
// caller scans everything. The record's storage hold ends here.
async function regionScanFromRecord(record, store, length, options) {
  try {
    return await regionScanPages(record, store, length, options);
  } finally {
    record.release();
  }
}

async function regionScanPages(record, store, length, { createCollector, streamText, isCurrent }) {
  const Scan = window.MarkdownVisionScanIndex;
  const span = record.spans.get(store.revision);
  if (!Scan?.planRegionScan || !Scan.adoptHeadingIds || !span) return null;
  const light = record.pages.map((page) => ({ sourceStart: page.start, sourceEnd: page.end }));
  const oldEnd = span.end - span.delta;
  const plan = Scan.planRegionScan(light, span.start, oldEnd, span.end - span.start);
  if (!plan) return null;
  const cuts = [];
  for (const page of light) if (page.sourceStart > oldEnd) cuts.push(page.sourceStart + span.delta);
  const regionPages = [];
  const collector = createCollector({
    onIndexPage: (message) => { regionPages.push(message); },
    region: { start: plan.regionStart, references: record.references, cutOffsets: Float64Array.from(cuts) },
  });
  await streamText(plan.regionStart);
  if (!isCurrent()) return null;
  const result = await collector.finish(collector.offset);
  if (!result?.indexed) return null;
  const regionWorker = result.worker;
  const fail = (reason) => {
    console.debug('Reader pages rescanned: full scan, region', reason);
    regionWorker.terminate();
    return null;
  };
  const rest = result.convergedAt === null ? light.length : plan.oldIndexAt(result.convergedAt);
  if (result.aliases || result.footnoteCount || rest < 0) return fail('changes document-wide context');
  for (let index = plan.first; index < rest; index += 1) {
    if (record.definesSomething(index)) return fail('held a definition');
  }
  for (const page of regionPages) {
    if (page.referenceDefinitions > 0 || page.footnoteAssignments?.length > 0
        || page.contextRanges?.some((range) => range.kind === 'footnote-definition')) return fail('holds a definition');
  }
  // The region takes the old IDs when its headings are unchanged, or is
  // numbered by itself when no later heading depends on its headings.
  let oldHeadings = [];
  for (let index = plan.first; index < rest && oldHeadings; index += 1) {
    const headings = await record.renderPages.headingsAt(light[index].sourceStart, light[index].sourceEnd).catch(() => null);
    if (Array.isArray(headings)) for (const heading of headings) oldHeadings.push(heading);
    else oldHeadings = null;
  }
  if (!isCurrent()) return fail('was replaced');
  const numbered = (oldHeadings && Scan.adoptHeadingIds(oldHeadings, regionPages))
    || Scan.assignRegionHeadingIds?.(record.headingTable, plan.first, rest, regionPages, oldHeadings);
  if (!numbered) return fail('changed headings that later headings depend on');
  const merged = Scan.mergeRegionScan(light, plan, regionPages, result.convergedAt);
  if (!merged) return fail('did not join');
  console.debug('Reader pages rescanned:', `${regionPages.length} pages from ${plan.regionStart} to ${result.convergedAt ?? length}`);
  const renderPages = record.renderPages.deriveBefore(plan.regionStart);
  const headingTable = record.headingTable?.replacePages(plan.first, rest, regionPages) || false;
  const pageIndex = createDocumentPageIndex({ sharedStorage: record.sharedStorage, renderPages, headingTable });
  if (!pageIndex) return fail('index unavailable');
  for (let index = 0; index < merged.length; index += 1) {
    const page = merged[index];
    const kept = index < plan.first ? index : index >= plan.first + regionPages.length
      ? rest + (index - plan.first - regionPages.length) : -1;
    const added = kept < 0 ? pageIndex.add(page)
      : pageIndex.addRecordPage(record, kept, page.sourceStart - record.pages[kept].start);
    if (!added) {
      pageIndex.dispose();
      return fail('pages did not add');
    }
  }
  if (rest < light.length) renderPages.appendShifted(record.renderPages, light[rest].sourceStart, plan.delta);
  if (!merged.length || merged[merged.length - 1].sourceEnd !== length || renderPages.entries.size !== merged.length) {
    pageIndex.dispose();
    return fail('does not cover the document');
  }
  return { pageIndex, collectedContext: { worker: regionWorker, indexed: true,
    references: record.references, referenceGeneration: null, footnoteIds: null, footnoteCount: 0, aliases: 0 } };
}

function renderLargeMarkdown(markdown, renderOptions = {}) {
  if (needsStoreScan(renderOptions.documentStore, renderOptions.collectedContext, renderOptions)) {
    return renderAfterStoreScan(markdown, renderOptions);
  }
  const { preserveUntilFirstBatch = false, onFirstBatch, documentStore = null,
    sourceReadComplete = false, documentNeedsContext = null, keepStoreOnFailure = false,
    disposeStoreOnCancel = false, collectedContext = null } = renderOptions;
  const revision = documentStore?.revision;
  const previousIndex = documentStore && readerMarkdownContextIndex?.store === documentStore
    ? readerMarkdownContextIndex : null;
  const savedContext = !collectedContext ? previousIndex?.contextAt(revision) : null;
  const destinationEdit = previousIndex?.verifiedDestinationContext?.edit;
  const renderPlan = savedContext && destinationEdit?.revision === revision
    ? previousIndex.renderPages?.planRender(destinationEdit) : null;
  cancelMarkdownContextRebuild();
  recentMarkdownContextIndices = [];
  readerPageVirtualizer?.dispose();
  readerPageVirtualizer = null;
  // Native range reads and the editor model normalize line endings. Normalize
  // direct string opens here too so the page worker receives LF-only ranges;
  // keep currentDocument.content untouched for its existing save semantics.
  const renderSource = markdown.includes('\r') ? markdown.replace(/\r\n?/g, '\n') : markdown;
  renderedReaderStore = null;
  const sourceLength = documentStore?.length ?? renderSource.length;
  const indexedPages = collectedContext?.indexed ? collectedContext.pageIndex : null;
  // An indexed render knows every page: the editor's context comes from
  // those pages, each classified when first needed.
  const renderContextIndex = savedContext ? previousIndex : documentStore && Number.isSafeInteger(revision)
    && window.MarkdownVisionMarkdownContext?.MarkdownContextIndex
    ? (indexedPages?.pages?.length && createScanContextIndex(documentStore, revision,
      Float64Array.from(indexedPages.pages, (page) => page.start), sourceLength, collectedContext.references))
      || new window.MarkdownVisionMarkdownContext.MarkdownContextIndex(documentStore, revision)
    : null;
  readerMarkdownContextIndex = renderContextIndex;
  if (previousIndex && renderContextIndex !== previousIndex) void renderContextIndex?.adoptPagesFrom?.(previousIndex);
  sweepScanContextIndices();
  const renderPages = indexedPages ? renderContextIndex?.adoptRenderPages(indexedPages.renderPages, revision)
    : renderContextIndex?.beginRenderPages(revision);
  if (renderPages && collectedContext?.indexed) renderPages.footnoteIds = collectedContext.footnoteIds;
  if (collectedContext?.indexed && !renderPages) {
    // The index does not match this revision. Render with a context pass.
    console.debug('Reader page index not used: it does not match the document revision');
    indexedPages?.dispose();
    collectedContext.worker?.terminate();
    return renderLargeMarkdown(markdown, { ...renderOptions, collectedContext: null, storeScanned: true });
  }
  if (renderPages && documentStore) {
    const governor = documentCoreFor(documentStore)?.governor;
    governor?.register('render-pages', { usage: () => renderPages.bytes });
    renderPages.maxBytes = Math.max(renderPages.maxBytes, READER_PAGE_METADATA_BYTES);
  }
  let referenceStorageName = collectedContext?.referenceStorageName;
  const renderBinding = { store: documentStore, revision };
  const renderDocumentId = currentDocument?.documentId;
  const readRenderSourceRange = async (start, end) => {
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end < start
        || end - start > LARGE_MARKDOWN_STREAM_CHARS) {
      throw new RangeError('The requested source range is outside the bounded read size');
    }
    if (documentStore) {
      if (currentDocument?.documentId !== renderDocumentId || currentDocument?.documentStore !== documentStore
          || documentStore.revision !== renderBinding.revision) {
        throw new Error('The document source changed before code could be copied');
      }
      return documentStore.readTextRange(start, end, { revision: renderBinding.revision, maxChars: end - start });
    }
    if (currentDocument?.documentId !== renderDocumentId || currentDocument?.documentStore) {
      throw new Error('The document source changed before code could be copied');
    }
    return renderSource.slice(start, end);
  };
  const progressStart = sourceReadComplete ? DOCUMENT_READ_PROGRESS_SHARE : 0;
  const contextRenderStart = progressStart + (0.99 - progressStart) * 0.2;
  let highestRenderProgress = progressStart;
  let lastRenderProgressWrite = Number.NEGATIVE_INFINITY;
  const flushRenderProgress = () => {
    largeMarkdownProgressTimer = null;
    lastRenderProgressWrite = performance.now();
    elements.documentOpenProgress.value = highestRenderProgress;
  };
  const updateRenderProgress = (value, immediate = false) => {
    const next = Math.min(1, Math.max(0, Number.isFinite(value) ? value : 0));
    highestRenderProgress = Math.max(highestRenderProgress, next);
    const now = performance.now();
    if (immediate || highestRenderProgress >= 1 || now - lastRenderProgressWrite >= 50) {
      clearTimeout(largeMarkdownProgressTimer);
      flushRenderProgress();
    } else if (largeMarkdownProgressTimer === null) {
      largeMarkdownProgressTimer = setTimeout(flushRenderProgress, Math.max(0, 50 - (now - lastRenderProgressWrite)));
    }
  };
  stopLargeMarkdownRender();
  setDocumentOpenPhase('indexing');
  let resolveFirstBatch;
  const renderComplete = new Promise((resolve) => { resolveFirstBatch = resolve; });
  largeMarkdownFirstBatchResolve = resolveFirstBatch;
  let preservedReader = preserveUntilFirstBatch;
  let firstBatch = true;
  let cancelRender = null;
  let streamPass = 'collect';
  let streamedAnyPage = false;
  let streamedCodeBlock = null;
  let sectionHeightMetrics = null;
  const pausedStreamMessages = [];
  const cancelButton = $('#cancelDocumentRead');
  const finishRenderStart = (ready) => {
    if (largeMarkdownFirstBatchResolve === resolveFirstBatch) largeMarkdownFirstBatchResolve = null;
    resolveFirstBatch(ready);
  };
  const releaseDocumentStore = (force = false) => {
    if (!documentStore || (keepStoreOnFailure && !force)) return;
    void documentStore.dispose();
    if (currentDocument?.documentStore === documentStore) delete currentDocument.documentStore;
  };
  const leaveStoreRecoveryAvailable = () => {
    if (!keepStoreOnFailure || !documentStore) return;
    showOpeningDocumentStatus = true;
    $('#editorWorkspace').inert = $('#editorTools').inert = false;
    elements.openButton.disabled = false;
    $('#editorToggle').disabled = false;
    $('#newFileButton').disabled = false;
    setDocumentOpenPhase('partial');
  };
  const showStoreSourceFallback = () => {
    if (!keepStoreOnFailure || !documentStore || streamedAnyPage) return;
    const fallbackLength = Math.min(sourceLength, 64 * 1024);
    void documentStore.readTextRange(0, fallbackLength, { revision, maxChars: fallbackLength }).then((text) => {
      if (currentDocument?.documentStore !== documentStore || currentDocument.partial !== true) return;
      const fallback = document.createElement('pre');
      fallback.className = 'reader-page-source-fallback';
      fallback.setAttribute('aria-label', interfaceText('Markdown source'));
      fallback.textContent = text;
      elements.markdownOutput.replaceChildren(fallback);
      updateDocumentSearchAvailability();
    }).catch((error) => console.error('Could not show the source preview after a render failure:', error));
  };
  let worker;
  try {
    worker = collectedContext?.worker || createMarkdownWorker();
  } catch (error) {
    elements.markdownOutput.textContent = interfaceText('Could not open document');
    releaseDocumentStore();
    finishCurrentDocumentLoad(currentDocument?.documentId, false, { editablePartial: keepStoreOnFailure });
    leaveStoreRecoveryAvailable();
    showStoreSourceFallback();
    updateDocumentSearchAvailability();
    finishRenderStart(false);
    return renderComplete;
  }
  largeMarkdownWorker = worker;
  updateRenderProgress(progressStart, true);
  updateDocumentOpenStatus();
  if (!preservedReader) elements.markdownOutput.replaceChildren();
  if (currentDocument?.loading && !currentDocument?.preview) {
    cancelButton.textContent = interfaceText('Cancel');
    cancelButton.hidden = false;
    cancelRender = () => {
      if (largeMarkdownWorker === worker) stopLargeMarkdownRender();
      finishCurrentDocumentLoad(currentDocument?.documentId, false, { editablePartial: keepStoreOnFailure });
      releaseDocumentStore(disposeStoreOnCancel);
      cancelButton.hidden = true;
      cancelButton.removeEventListener('click', cancelRender);
      largeMarkdownCancelHandler = null;
    };
    largeMarkdownCancelHandler = cancelRender;
    cancelButton.addEventListener('click', cancelRender, { once: true });
  }
  let tableBody = null;
  let streamedFootnoteList = null;
  let streamedFootnoteItem = null;
  let readerFootnotePages = null;
  const workerOptions = {
    locale: counterLocale,
    backReferenceLabel: interfaceText('Back to footnote reference'),
    taskLabel: interfaceText('Task'), alertLabels: alertLabels()
  };
  if (!preservedReader && !documentStore && sourceLength > 1_000_000) {
    const previewSource = progressivePreviewSource(renderSource);
    if (previewSource.trim()) {
      try {
        const section = document.createElement('section');
        section.className = 'large-markdown-section';
        section.dataset.sourceStart = '0';
        section.dataset.sourceEnd = String(previewSource.length);
        section.dataset.sourceLength = String(previewSource.length);
        section.append(parseMarkdown(previewSource, { asFragment: true }));
        containWideTables(section);
        addCodeCopyButtons(section);
        syncPictureSourcesToTheme(section);
        elements.markdownOutput.replaceChildren(section);
        preservedReader = true;
      } catch {
        // The worker still has the original source if even the bounded preview
        // cannot be allocated under current memory pressure.
        elements.markdownOutput.replaceChildren();
      }
    }
  }
  const isStoredJson = Boolean(documentStore && /\.json$/i.test(currentDocument?.name || ''));
  const needsDocumentContext = isStoredJson ? false : typeof documentNeedsContext === 'boolean'
    ? documentNeedsContext
    : documentStore
      ? documentStore.needsDocumentContext === true
      : /\]:|\]\(\s*<?#/.test(renderSource);
  if (collectedContext && documentStore) {
    if (renderContextIndex) {
      if (collectedContext.semanticContextJson) {
        renderContextIndex.setSemanticContext(JSON.parse(collectedContext.semanticContextJson));
      } else renderContextIndex.setDocumentReferences(collectedContext.references);
      renderContextIndex.referencePages = collectedContext.candidateRanges ?? null;
    }
    else largeMarkdownReferences = { store: documentStore, revision, values: collectedContext.references };
  } else if (!needsDocumentContext && documentStore) {
    renderContextIndex?.setDocumentReferences({});
  }
  const startLegacyParser = () => {
    if (documentStore) {
      readerPageVirtualizer?.dispose();
      readerPageVirtualizer = null;
      clearSearchHighlights();
      elements.markdownOutput.replaceChildren();
      streamedAnyPage = false;
      streamedCodeBlock = null;
      fail('A document block is larger than the bounded streaming window', 'MARKDOWN_BLOCK_TOO_LARGE');
      return;
    }
    if (sourceLength > MAX_LEGACY_MARKDOWN_FALLBACK_CHARS) {
      fail('A document block is larger than the bounded streaming window', 'MARKDOWN_BLOCK_TOO_LARGE');
      return;
    }
    streamPass = 'legacy';
    if (streamedAnyPage) {
      elements.markdownOutput.replaceChildren();
      firstBatch = false;
      preservedReader = false;
      tableBody = null;
    }
    const source = typeof Blob === 'function' ? new Blob([renderSource], { type: 'text/plain' }) : renderSource;
    worker.postMessage({ type: 'start', source, options: workerOptions });
  };
  const stream = new window.MarkdownVisionMarkdownContext.MarkdownSession({
    worker, length: sourceLength, pageChars: LARGE_MARKDOWN_STREAM_CHARS,
    current: () => largeMarkdownWorker === worker && streamPass !== 'legacy',
    read: (start, end) => documentStore
      ? documentStore.readTextRange(start, end, { revision, maxChars: end - start })
      : renderSource.slice(start, end),
    options: reuseContext => ({ ...workerOptions, returnContext: !documentStore,
      semanticCacheBytes: READER_SEMANTIC_CACHE_BYTES,
      shareSemanticSnapshot: Boolean(documentStore),
      retainReferenceGeneration: Boolean(documentStore),
      verifyPageReconstruction: Boolean(documentStore && (reuseContext || savedContext)),
      plainCode: isStoredJson, codeInfo: isStoredJson ? 'json' : '' }),
    onContext: (data, mode, previousMode) => {
      if (data.referenceStorageName) referenceStorageName = data.referenceStorageName;
      if (previousMode === 'collect' && renderContextIndex) {
        renderContextIndex.referencePages = data.candidateRanges ?? data.context?.candidateRanges ?? null;
      }
      const references = data.references ?? data.context?.references;
      if (data.semanticContextJson && renderContextIndex) {
        renderContextIndex.setSemanticContext(JSON.parse(data.semanticContextJson));
      } else if (references && documentStore) {
        if (renderContextIndex) renderContextIndex.setDocumentReferences(references);
        else largeMarkdownReferences = { store: documentStore, revision, values: references };
      } else if (references) largeMarkdownReferences = { source: renderSource, values: references };
      streamPass = mode;
      if (mode === 'render') setDocumentOpenPhase('rendering');
      if (previousMode === 'resolve') updateRenderProgress(contextRenderStart, true);
    },
    onProgress: (mode, offset) => {
      const fraction = sourceLength ? offset / sourceLength : 1;
      const midpoint = progressStart + (contextRenderStart - progressStart) / 2;
      const start = mode === 'collect' ? progressStart
        : mode === 'resolve' ? midpoint : (needsDocumentContext ? contextRenderStart : progressStart);
      const end = mode === 'collect' ? midpoint : mode === 'resolve' ? contextRenderStart : 0.99;
      updateRenderProgress(start + fraction * (end - start));
    },
    onRenderRecord: consumeReaderRecord,
    onError: error => fail(error.message),
  });
  const fail = (message, code = null) => {
    if (largeMarkdownWorker !== worker) return;
    finishRenderStart(false);
    const hadPreview = currentDocument?.previewContent !== undefined || currentDocument?.partialContent !== undefined;
    if (cancelRender) {
      cancelButton.hidden = true;
      cancelButton.removeEventListener('click', cancelRender);
      largeMarkdownCancelHandler = null;
    }
    // A document that rendered without a loading state stops the same way as
    // one being opened: marked incomplete, still editable.
    if (currentDocument && keepStoreOnFailure) currentDocument.loading = true;
    finishCurrentDocumentLoad(currentDocument?.documentId, false, { editablePartial: keepStoreOnFailure });
    leaveStoreRecoveryAvailable();
    if (!hadPreview) showStoreSourceFallback();
    if (!hadPreview && !keepStoreOnFailure) {
      readerPageVirtualizer?.dispose();
      readerPageVirtualizer = null;
      const fallback = typeof currentDocument?.content === 'string'
        ? progressivePreviewSource(currentDocument.content) : '';
      try {
        elements.markdownOutput.replaceChildren(
          ...(fallback.trim() ? [parseMarkdown(fallback, { asFragment: true })] : []),
        );
      } catch {
        elements.markdownOutput.replaceChildren();
      }
    }
    updateDocumentSearchAvailability();
    if (currentDocument && !keepStoreOnFailure) {
      currentDocument.renderFailed = true;
      releaseDocumentStore();
    }
    stopLargeMarkdownRender();
    updateDocumentOpenStatus();
    document.dispatchEvent(new CustomEvent('markdownvision:largedocumentrenderfailed', {
      detail: { message: String(message || ''), code: typeof code === 'string' ? code : null },
    }));
  };
  const renderBatch = (data) => {
    if (largeMarkdownPaused) {
      resumeLargeMarkdownBatch = () => renderBatch(data);
      return;
    }
    try {
      const firstRenderedBatch = firstBatch;
      if (firstBatch) {
        firstBatch = false;
        if (preservedReader) {
          clearSearchHighlights();
          elements.markdownOutput.replaceChildren();
        }
        preservedReader = false;
        if (documentStore || sourceLength > 1_000_000) {
          readerPageVirtualizer = createReaderPageVirtualizer(documentStore, revision,
            documentStore ? null : readRenderSourceRange, workerOptions, renderPages, referenceStorageName);
        }
        setDocumentOpenPhase('rendering');
        onFirstBatch?.();
        document.dispatchEvent(new Event('markdownvision:largefirstbatch'));
      }
      if (data.references) {
        largeMarkdownReferences = { source: renderSource, values: data.references };
      }
      const completionOnly = data.done && data.html === undefined && data.code === undefined
        && data.codeChunk === undefined && data.paragraphChunk === undefined
        && data.sourceBlockChunk === undefined && data.rows === undefined;
      if (!savedContext && documentStore && readerMarkdownContextIndex === renderContextIndex
          && readerMarkdownContextIndex?.store === documentStore
          && documentStore.revision === revision) {
        if (data.done) {
          readerMarkdownContextIndex.markComplete();
        } else if (Number.isSafeInteger(data.sourceStart) && Number.isSafeInteger(data.sourceEnd)) {
          let ranges = Array.isArray(data.contextRanges) ? data.contextRanges.slice() : [];
          let overflow = data.contextOverflow === true;
          if (data.contextMetadataRequired === true && !Array.isArray(data.contextRanges)) overflow = true;
          if (data.tableStart) ranges.push({ start: data.sourceStart, end: data.sourceEnd, kind: 'table' });
          else if (data.codeChunk) ranges.push({ start: data.sourceStart, end: data.sourceEnd, kind: 'code' });
          else if (data.sourceBlockChunk && !Array.isArray(data.contextRanges)) {
            ranges.push({ start: data.sourceStart, end: data.sourceEnd, kind: 'unknown' });
          }
          readerMarkdownContextIndex.addPage(data.sourceStart, data.sourceEnd, ranges, { overflow });
        }
      }
      if (!completionOnly) {
        if (data.codeChunk) {
          const section = appendStreamedCodeChunk(elements.markdownOutput, streamedCodeBlock, data, true);
          if (section) {
            if (section.classList.contains('large-code-page-first')) {
              streamedCodeSourceReaders.set(section, readRenderSourceRange);
            }
            readerPageVirtualizer?.register(section);
          }
        } else if (data.paragraphChunk) {
          sectionHeightMetrics ||= markdownSectionHeightMetrics();
          const section = appendStreamedParagraphChunk(elements.markdownOutput, data, sectionHeightMetrics);
          if (section) readerPageVirtualizer?.register(section);
        } else if (data.sourceBlockChunk) {
          const section = appendStreamedSourceBlockChunk(elements.markdownOutput, data);
          if (section) readerPageVirtualizer?.register(section);
        } else if (data.rows !== undefined) {
          const rows = markdownTableRows(data.rows);
          syncPictureSourcesToTheme(rows);
          rows.querySelectorAll('img').forEach((image) => { image.loading = 'lazy'; });
          tableBody.append(rows);
          if (data.tableDone) tableBody = null;
        } else {
          const section = document.createElement('section');
          section.className = 'large-markdown-section';
          section.dataset.sourceStart = String(data.sourceStart);
          section.dataset.sourceEnd = String(data.sourceEnd);
          section.dataset.sourceLength = String(Math.max(0, data.sourceEnd - data.sourceStart));
          if (documentStore && readerPageVirtualizer?.enabled && !data.tableStart && !data.code
              && data.pageDescriptor?.kind === 'markdown' && typeof data.html === 'string'
              && readerPageVirtualizer.records.length >= READER_LEAD_MOUNTED_PAGES && !readerTailNearViewport()) {
            elements.markdownOutput.append(section);
            readerPageVirtualizer.scheduleReconstructionProof(data);
            sectionHeightMetrics ||= markdownSectionHeightMetrics();
            const estimatedHeight = estimatedMarkdownSectionHeight(Number(section.dataset.sourceLength), sectionHeightMetrics);
            section.style.containIntrinsicSize = `auto ${estimatedHeight}px`;
            const summary = readerPageSummaryFromHtml(data.html);
            if (readerPageVirtualizer.registerDeferred(section, { html: data.html, anchors: summary.anchors,
              accessibility: summary.accessibility, estimatedHeight,
              sourceBacked: Boolean(renderPages?.get(data.sourceStart, data.sourceEnd)) })) {
              updateRenderProgress(data.progress);
              document.dispatchEvent(new CustomEvent('markdownvision:largedocumentbatch', { detail: { sourceEnd: data.sourceEnd } }));
              return;
            }
            section.remove();
          }
          appendMarkdownBatch(section, data);
          if (data.tableStart) tableBody = section.querySelector('table > tbody');
          containWideTables(section);
          addCodeCopyButtons(section);
          syncPictureSourcesToTheme(section);
          section.querySelectorAll('img').forEach((image) => { image.loading = 'lazy'; });
          if (!section.querySelector(':scope > .markdown-table-scroll, :scope > pre')) {
            sectionHeightMetrics ||= markdownSectionHeightMetrics();
            section.style.containIntrinsicSize = `auto ${estimatedMarkdownSectionHeight(
              Number(section.dataset.sourceLength), sectionHeightMetrics,
            )}px`;
          }
          elements.markdownOutput.append(section);
          if (documentStore && data.pageDescriptor?.kind === 'markdown' && !data.tableStart) {
            readerPageVirtualizer?.scheduleReconstructionProof(data);
          }
          readerPageVirtualizer?.register(section);
        }
      }
      if (firstRenderedBatch) {
        updateDocumentSearchAvailability();
        if (!data.done && elements.searchInput.value.trim()) runSearchAfterRender();
      }
      updateRenderProgress(data.progress);
      if (!tableBody) {
        document.dispatchEvent(new CustomEvent('markdownvision:largedocumentbatch', { detail: { sourceEnd: data.sourceEnd } }));
      }
      if (data.done) {
        readerPageVirtualizer?.markComplete();
        if (documentStore && currentDocument?.documentStore === documentStore) {
          renderedReaderStore = renderBinding;
          if (data.referenceGeneration && retainDocumentReferenceGeneration(worker, documentStore, revision,
            data.referenceGeneration)) {
            largeMarkdownWorker = null;
            document.dispatchEvent(new CustomEvent('markdownvision:markdowncontextready', {
              detail: { documentId: currentDocument.documentId, revision },
            }));
          } else if (referenceGenerationFor(documentStore)) releaseDocumentReferenceGeneration();
        }
        finishRenderStart(true);
        stopLargeMarkdownRender();
        if (cancelRender) {
          cancelButton.hidden = true;
          cancelButton.removeEventListener('click', cancelRender);
          largeMarkdownCancelHandler = null;
          cancelRender = null;
        }
        const loadCompleted = !currentDocument?.preview
          && finishCurrentDocumentLoad(currentDocument?.documentId, true);
        const completedDocumentId = currentDocument?.documentId;
        setTimeout(() => {
          if (currentDocument?.documentId === completedDocumentId && !currentDocument?.loading) {
            document.dispatchEvent(new Event('markdownvision:largedocumentrendered'));
          }
        }, 0);
        if (!loadCompleted && elements.searchInput.value.trim()) runSearchAfterRender();
      } else {
        if (streamPass === 'legacy') {
          setTimeout(() => {
            if (largeMarkdownWorker === worker) worker.postMessage({ type: 'next' });
          }, 0);
        }
      }
    } catch (error) {
      fail(error.message || 'rendering error');
    }
  };
  const processStreamMessage = (data) => {
    if (largeMarkdownWorker !== worker) return;
    if (largeMarkdownPaused) {
      pausedStreamMessages.push(data);
      resumeLargeMarkdownBatch = () => {
        while (!largeMarkdownPaused && pausedStreamMessages.length) processStreamMessage(pausedStreamMessages.shift());
      };
      return;
    }
    if (!stream.accept(data)) void consumeReaderRecord(data).catch(error => fail(error.message));
  };
  async function consumeReaderRecord(data) {
    if (data.type === 'stream-page' && streamPass === 'render') {
      streamedAnyPage = true;
      const renderProgressStart = needsDocumentContext ? contextRenderStart : progressStart;
      if (data.reused) {
        const cached = renderPlan?.cached.get(data.sourceStart);
        if (!cached) throw new Error('The reusable Markdown page is unavailable');
        // Reusable output contains only paragraph tags and escaped text.
        // Translate the parser's source mapping without touching the text.
        const html = cached.offsetShift
          ? cached.html.replace(/<p data-md-start="(\d+)" data-md-end="(\d+)"(?: data-md-literal-start="(\d+)")?>/g,
            (_tag, start, end, literal) => `<p data-md-start="${Number(start) + cached.offsetShift}" data-md-end="${Number(end) + cached.offsetShift}"${literal === undefined ? '' : ' data-md-literal-start="' + (Number(literal) + cached.offsetShift) + '"'}>`)
          : cached.html;
        data = { ...data, html };
      }
      renderBatch({ ...data, type: 'batch', contextMetadataRequired: true,
        progress: Math.min(0.99, renderProgressStart + data.progress * (0.99 - renderProgressStart)), done: false });
      return;
    }
    if (data.type === 'stream-code' && streamPass === 'render') {
      streamedAnyPage = true;
      const renderProgressStart = needsDocumentContext ? contextRenderStart : progressStart;
      renderBatch({ type: 'batch', codeChunk: data.code,
        contextRanges: data.contextRanges,
        sourceStart: data.sourceStart, sourceEnd: data.sourceEnd,
        progress: Math.min(0.99, renderProgressStart + data.progress * (0.99 - renderProgressStart)), done: false });
      return;
    }
    if (data.type === 'stream-paragraph' && streamPass === 'render') {
      streamedAnyPage = true;
      const renderProgressStart = needsDocumentContext ? contextRenderStart : progressStart;
      renderBatch({ type: 'batch', paragraphChunk: data.paragraph,
        contextRanges: data.contextRanges, contextOverflow: data.contextOverflow,
        sourceStart: data.sourceStart, sourceEnd: data.sourceEnd,
        progress: Math.min(0.99, renderProgressStart + data.progress * (0.99 - renderProgressStart)), done: false });
      return;
    }
    if (data.type === 'stream-source-block' && streamPass === 'render') {
      streamedAnyPage = true;
      const renderProgressStart = needsDocumentContext ? contextRenderStart : progressStart;
      renderBatch({ type: 'batch', sourceBlockChunk: data.sourceBlock, contextRanges: data.contextRanges,
        contextOverflow: data.contextOverflow, contextMetadataRequired: true,
        sourceStart: data.sourceStart, sourceEnd: data.sourceEnd,
        progress: Math.min(0.99, renderProgressStart + data.progress * (0.99 - renderProgressStart)), done: false });
      return;
    }
    if (data.type === 'stream-footer-start' && (streamPass === 'render' || streamPass === 'footer')) {
      if (documentStore && readerPageVirtualizer?.enabled && typeof indexedDB !== 'undefined'
          && typeof crypto?.randomUUID === 'function') {
        appendFootnoteSeparator(elements.markdownOutput);
        readerFootnotePages = createReaderFootnotePages(readerPageVirtualizer);
      } else streamedFootnoteList = createStreamFootnoteList(elements.markdownOutput);
      updateRenderProgress(0.99);
      return;
    }
    if (data.type === 'stream-footnote-item' && (streamPass === 'render' || streamPass === 'footer')) {
      if (readerFootnotePages) {
        const item = await readerFootnotePages.appendItem(data.html);
        if (largeMarkdownWorker !== worker) return;
        prepareReaderFootnoteItem(item);
        updateRenderProgress(0.99 + 0.01 * data.progress);
        return;
      }
      if (!streamedFootnoteList) throw new Error('The footnote list was not started');
      streamedFootnoteItem = appendStreamFootnoteItem(streamedFootnoteList, data.html);
      prepareReaderFootnoteItem(streamedFootnoteItem);
      updateRenderProgress(0.99 + 0.01 * data.progress);
      return;
    }
    if (data.type === 'stream-footnote-backlinks' && (streamPass === 'render' || streamPass === 'footer')) {
      if (readerFootnotePages) {
        await readerFootnotePages.appendBacklinks(data.html, data.inParagraph);
        if (largeMarkdownWorker === worker) updateRenderProgress(0.99 + 0.01 * data.progress);
        return;
      }
      if (!streamedFootnoteItem) throw new Error('The footnote list item was not started');
      appendStreamFootnoteBacklinks(streamedFootnoteItem, data.html, data.inParagraph);
      updateRenderProgress(0.99 + 0.01 * data.progress);
      return;
    }
    if (data.type === 'stream-footer-end' && (streamPass === 'render' || streamPass === 'footer')) {
      if (readerFootnotePages) {
        await readerFootnotePages.finish();
        readerFootnotePages = null;
        return;
      }
      streamedFootnoteList = null;
      streamedFootnoteItem = null;
      updateRenderProgress(1);
      return;
    }
    if (data.type === 'stream-done' && (streamPass === 'render' || streamPass === 'footer')) {
      renderBatch({ type: 'batch', sourceStart: sourceLength, sourceEnd: sourceLength, progress: 1, done: true,
        referenceGeneration: data.referenceGeneration });
    }
  }
  function prepareReaderFootnoteItem(item) {
    containWideTables(item);
    addCodeCopyButtons(item);
    syncPictureSourcesToTheme(item);
    item.querySelectorAll('img').forEach(image => { image.loading = 'lazy'; });
  }
  worker.onerror = (event) => fail(event.message || 'worker error');
  worker.onmessage = (event) => {
    if (largeMarkdownWorker !== worker) return;
    const data = event.data;
    if (data.type === 'error') {
      if (streamPass !== 'legacy' && data.code === 'MARKDOWN_BLOCK_TOO_LARGE') {
        try { startLegacyParser(); }
        catch (error) { fail(error.message || 'full parser fallback could not start'); }
      } else {
        fail(data.message || 'worker error', data.code || null);
      }
      return;
    }
    if (streamPass === 'legacy') {
      if (data.type === 'batch') renderBatch({ ...data,
        progress: data.done ? 1 : progressStart + data.progress * (0.99 - progressStart) });
      return;
    }
    try { processStreamMessage(data); }
    catch (error) { fail(error.message || 'document footer rendering failed'); }
  };
  // Every page was indexed by the context pass: register each one to render
  // from source and context when it nears the viewport.
  const completeIndexedRender = () => {
    streamPass = 'indexed';
    console.debug('Reader pages indexed:', indexedPages.pages.length);
    if (!(renderContextIndex instanceof (window.MarkdownVisionMarkdownContext.ScanContextIndex || Object))) {
      for (const page of indexedPages.pages) {
        renderContextIndex.addPage(page.start, page.end, indexedPages.ranges(page), { overflow: page.overflow });
      }
    }
    if (preservedReader) {
      clearSearchHighlights();
      elements.markdownOutput.replaceChildren();
    }
    preservedReader = false;
    firstBatch = false;
    readerPageVirtualizer = createReaderPageVirtualizer(documentStore, revision, null, workerOptions, renderPages,
      referenceStorageName, { open: indexedPages.openStorage, dispose: () => indexedPages.dispose() });
    if (!readerPageVirtualizer?.enabled) throw new Error('The Reader cannot render indexed pages');
    sectionHeightMetrics ||= markdownSectionHeightMetrics();
    for (const page of indexedPages.pages) {
      const section = document.createElement('section');
      section.className = 'large-markdown-section';
      section.dataset.sourceStart = String(page.start);
      section.dataset.sourceEnd = String(page.end);
      section.dataset.sourceLength = String(page.end - page.start);
      elements.markdownOutput.append(section);
      const estimatedHeight = estimatedMarkdownSectionHeight(page.end - page.start, sectionHeightMetrics);
      section.style.containIntrinsicSize = `auto ${estimatedHeight}px`;
      if (!readerPageVirtualizer.registerDeferred(section, { anchors: page.anchors, accessibility: page.accessibility,
        estimatedHeight, sourceBacked: true })) throw new Error('A Reader page could not be registered');
    }
    streamedAnyPage = indexedPages.pages.length > 0;
    if (documentStore && !collectedContext.aliases && !collectedContext.footnoteCount
        && typeof indexedPages.takeRecord === 'function') {
      setReaderScanRecord({ ...indexedPages.takeRecord(), store: documentStore, revision,
        spans: new Map([[revision, null]]), references: collectedContext.references || {} });
    } else {
      setReaderScanRecord(null);
      indexedPages.release();
    }
    // The first page mounts now rather than on its first intersection report,
    // which a hidden or occluded window may not deliver until it is shown.
    // When the Reader is showing, the render completes once it has, so a
    // finished render shows content. Behind the editor the Reader is paused
    // and its pages mount when it is shown again.
    const readerShowing = !largeMarkdownPaused && !document.body.classList.contains('is-editing');
    const firstPage = readerShowing && streamedAnyPage && elements.readerShell.scrollTop === 0
      ? readerPageVirtualizer.restorePageIndex(0).catch(() => {}) : Promise.resolve();
    updateDocumentSearchAvailability();
    // Every page is in place before the first batch is announced, as the
    // streamed path's first batch has content.
    setDocumentOpenPhase('rendering');
    onFirstBatch?.();
    document.dispatchEvent(new Event('markdownvision:largefirstbatch'));
    const referenceGeneration = collectedContext.referenceGeneration;
    void firstPage.then(() => {
      if (largeMarkdownWorker !== worker) return;
      // Footnotes render into stored footer pages; the render completes
      // when the worker's footer pass ends (stream-done).
      if (collectedContext.footnoteCount > 0) {
        streamPass = 'footer';
        stream.start('footer');
        return;
      }
      renderBatch({ type: 'batch', sourceStart: sourceLength, sourceEnd: sourceLength, progress: 1, done: true,
        referenceGeneration });
    });
  };
  try {
    // The store scan could not read the document: fail as a render would.
    if (renderOptions.scanError) {
      fail(renderOptions.scanError.message || 'document read failed');
      return renderComplete;
    }
    if (indexedPages) completeIndexedRender();
    else {
      streamPass = savedContext ? 'render' : collectedContext ? (needsDocumentContext && collectedContext.needsResolution ? 'resolve' : 'render')
        : (needsDocumentContext ? 'collect' : 'render');
      stream.start(streamPass, savedContext || {}, Boolean(collectedContext),
        renderPlan?.ranges ?? collectedContext?.candidateRanges, renderPlan?.cached);
    }
  }
  catch (error) { fail(error.message || 'page worker could not start'); }
  return renderComplete;
}

async function copyCodeText(text) {
  if (navigator.clipboard?.writeText) {
    try { await navigator.clipboard.writeText(text); return; } catch {}
  }
  const selection = window.getSelection();
  const ranges = selection ? Array.from({ length: selection.rangeCount }, (_, index) => selection.getRangeAt(index).cloneRange()) : [];
  const previousFocus = document.activeElement;
  const field = document.createElement('textarea');
  field.value = text;
  field.setAttribute('readonly', '');
  field.style.cssText = 'position:fixed;left:-10000px;top:0;opacity:0';
  document.body.append(field);
  field.select();
  let copied = false;
  try { copied = document.execCommand('copy'); } finally {
    field.remove();
    previousFocus?.focus?.({ preventScroll: true });
    if (selection) { selection.removeAllRanges(); ranges.forEach((range) => selection.addRange(range)); }
  }
  if (!copied) throw new Error('Clipboard unavailable');
}

let codeCopyStatusTimer;
const MAX_CODE_COPY_CHARS = 16 * 1024 * 1024;

function readCodeTextForClipboard(code, limit = MAX_CODE_COPY_CHARS) {
  if (!code || !Number.isSafeInteger(limit) || limit < 0) return null;
  const parts = [];
  let length = 0;
  const walker = document.createTreeWalker(code, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const text = walker.currentNode.data;
    if (text.length > limit - length) return null;
    length += text.length;
    parts.push(text);
  }
  return parts.join('');
}

async function readStreamedCodeForClipboard(section) {
  if (section?.dataset.codeBlockComplete !== 'true') throw new Error('The code block is still loading');
  const start = Number(section.dataset.codeBlockSourceStart);
  const end = Number(section.dataset.codeBlockSourceEnd);
  const readRange = streamedCodeSourceReaders.get(section);
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || end < start
      || end - start > MAX_CODE_COPY_CHARS || typeof readRange !== 'function') {
    throw new RangeError('Code exceeds the clipboard memory budget');
  }
  const parts = [];
  for (let offset = start; offset < end; offset += LARGE_MARKDOWN_STREAM_CHARS) {
    const rangeEnd = Math.min(end, offset + LARGE_MARKDOWN_STREAM_CHARS);
    const text = await readRange(offset, rangeEnd);
    if (typeof text !== 'string' || text.length !== rangeEnd - offset) {
      throw new Error('The complete code block could not be read');
    }
    parts.push(text);
  }
  let code = parts.join('');
  if (section.dataset.codeBlockTerminalNewline === 'true') code = code.replace(/\n$/, '');
  return code;
}

document.addEventListener('click', async (event) => {
  if (!(event.target instanceof Element)) return;
  const button = event.target.closest('.code-copy-button');
  if (!button) return;
  event.preventDefault();
  event.stopPropagation();
  const pre = button.closest('pre');
  const streamedSection = button.dataset.streamedCodeCopy === 'true'
    ? button.closest('.large-code-page') : null;
  const editor = pre.querySelector('.visual-code-editor');
  let status = document.getElementById('codeCopyStatus');
  if (!status) {
    status = document.createElement('div');
    status.id = 'codeCopyStatus';
    status.className = 'code-copy-status';
    status.setAttribute('role', 'status');
    document.body.append(status);
  }
  setInterfaceLanguage(status, true);
  try {
    let text;
    if (streamedSection) {
      text = await readStreamedCodeForClipboard(streamedSection);
    } else if (editor) {
      if (editor.value.length > MAX_CODE_COPY_CHARS) throw new RangeError('Code exceeds the clipboard memory budget');
      text = editor.value;
    } else {
      const code = pre.querySelector('code') || pre;
      text = readCodeTextForClipboard(code);
      if (text === null) throw new RangeError('Code exceeds the clipboard memory budget');
      if (pre.dataset.codeTerminalNewline === 'true') text = text.replace(/\n$/, '');
    }
    await copyCodeText(text);
    status.textContent = interfaceText('Code copied');
  }
  catch { status.textContent = interfaceText('Could not copy code'); }
  status.hidden = false;
  clearTimeout(codeCopyStatusTimer);
  codeCopyStatusTimer = setTimeout(() => { status.hidden = true; }, 2500);
}, true);

// The open document's word count, kept for as long as the document is open.
let documentWordCount = null;
const wordSegmenter = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter(undefined, { granularity: 'word' }) : null;

function createTextDocumentStore(text) {
  const { createTextSession } = window.MarkdownVisionDocumentCore;
  return window.MarkdownVisionOpenDocumentStore.OpenDocumentStore.open(createTextSession(text), { cacheBytes: 8 * 1024 * 1024 });
}

function showDocument(markdown, name = interfaceText('Untitled.md'), documentId = null, imageBase = '', preserveStagedImages = false, loadState = {}) {
  if (window.desktop?.printInIsolatedWindow && !window.desktop?.isIsolatedPrintWindow
      && (printPreparing || printRequestPending)
      && currentDocument && currentDocument.documentId !== documentId) return false;
  cancelMarkdownContextRebuild();
  recentMarkdownContextIndices = []; sweepScanContextIndices();
  readerPageVirtualizer?.dispose();
  readerPageVirtualizer = null;
  renderedReaderStore = null;
  const { onFirstBatch, sourceReadComplete = false, documentNeedsContext = null,
    disposeStoreOnCancel = false, deferRender = false, collectedContext = null, ...documentLoadState } = loadState;
  // A new or text document is a stored document too: one engine, at every
  // size. Only the bounded preview shown while a file opens has no store.
  const documentStore = loadState.documentStore
    || (loadState.partialContent === undefined && !window.desktop?.isIsolatedPrintWindow
      ? createTextDocumentStore(markdown) : null);
  if (documentReferenceGeneration?.store !== documentStore) releaseDocumentReferenceGeneration();
  if (readerScanRecord && (readerScanRecord.store !== documentStore || !documentStore)) setReaderScanRecord(null);
  if (preparedPrintDocument && (preparedPrintDocument.documentId !== documentId
      || preparedPrintDocument.store !== documentStore)) clearPreparedPrintDocument();
  const nextContent = documentStore ? '' : markdown;
  if (activePrintController && (currentDocument?.documentId !== documentId
      || currentDocument?.content !== nextContent || currentDocument?.documentStore !== documentStore)) {
    activePrintController.abort();
  }
  stopLargeMarkdownRender();
  largeMarkdownReferences = null;
  if (currentDocument?.documentStore && currentDocument.documentStore !== documentStore) {
    void currentDocument.documentStore.dispose();
  }
  if (!preserveStagedImages && currentDocument && currentDocument.documentId !== documentId) clearStagedImagePreviews();
  if (markdown !== currentDocument?.content) preparedDocumentMarkdown = null;
  const previewContent = currentDocument?.partial && currentDocument.documentId === documentId
    ? currentDocument.content : null;
  const preserveReaderUntilBatch = previewContent !== null && loadState.loading === true;
  const batched = Boolean(documentStore) || usesBatchedMarkdown(markdown, name);
  currentDocument = {
    content: nextContent,
    sourceLength: documentStore?.length ?? markdown.length,
    name, documentId, imageBase, batched,
    ...documentLoadState,
    ...(documentStore ? { documentStore } : {}),
    ...(documentStore && !loadState.saveHost && typeof window.desktop?.beginSaveAs !== 'function'
      ? { saveHost: createBrowserPagedSaveHost(documentId, { name, size: documentStore.byteLength }) } : {}),
    ...(preserveReaderUntilBatch ? { previewContent } : {}),
  };
  renderedForPrint = null;
  clearSearchHighlights();
  elements.searchInput.disabled = currentDocument.loading === true;
  elements.searchButton.disabled = currentDocument.loading === true;
  let renderReady = Promise.resolve(true);
  if (/\.json$/i.test(name) && !documentStore) {
    elements.markdownOutput.innerHTML = '<pre data-code-info="json"><code class="syntax-code">'
      + (highlightCode(markdown, 'json') ?? escapeHtml(markdown)) + '</code></pre>';
    if (currentDocument.loading && !currentDocument.preview) {
      currentDocument.loading = false;
      currentDocument.partial = false;
      delete currentDocument.partialContent;
      delete currentDocument.previewContent;
      elements.searchInput.disabled = false;
      elements.searchButton.disabled = false;
    }
  } else if (batched && !deferRender) {
    renderReady = renderLargeMarkdown(markdown, {
      preserveUntilFirstBatch: preserveReaderUntilBatch,
      onFirstBatch,
      documentStore,
      sourceReadComplete: sourceReadComplete === true,
      documentNeedsContext,
      keepStoreOnFailure: Boolean(documentStore),
      disposeStoreOnCancel,
      collectedContext,
    });
  } else if (batched) {
    elements.markdownOutput.replaceChildren();
  } else {
    elements.markdownOutput.replaceChildren(parseMarkdown(markdown, { asFragment: true }));
    if (currentDocument.loading && !currentDocument.preview) {
      currentDocument.loading = false;
      currentDocument.partial = false;
      delete currentDocument.partialContent;
      delete currentDocument.previewContent;
      elements.searchInput.disabled = false;
      elements.searchButton.disabled = false;
    }
  }
  updateDocumentSearchAvailability();
  addCodeCopyButtons(elements.markdownOutput);
  containWideTables(elements.markdownOutput);
  syncPictureSourcesToTheme();
  elements.fileName.textContent = name;
  document.title = name;
  elements.readerShell.hidden = false;
  if (document.activeElement === elements.openButton) elements.openButton.blur();
  document.dispatchEvent(new CustomEvent('markdownvision:documentchanged', { detail: { ...currentDocument } }));
  if (currentDocument.loading === true) $('#editorToggle').disabled = true;
  updatePrintButton();
  if (elements.searchInput.value.trim() && !largeMarkdownWorker && !currentDocument.loading) runSearch();
  else if (!preserveReaderUntilBatch) elements.readerShell.scrollTop = 0;
  return renderReady;
}

function printableDocument() {
  return window.markdownVisionReader?.getPrintDraft?.() || currentDocument;
}

function clearStagedImagePreviews() {
  for (const url of stagedImageUrls.values()) URL.revokeObjectURL(url);
  stagedImageUrls.clear();
  stagedImageBlobs.clear();
}

function discardStagedImagePreview(path) {
  const url = stagedImageUrls.get(path);
  if (!url) return;
  URL.revokeObjectURL(url);
  stagedImageUrls.delete(path);
  stagedImageBlobs.delete(path);
}

function updatePrintButton() {
  const printBusy = printPreparing || printRequestPending;
  if (printBusy !== lastPrintBusyState) {
    lastPrintBusyState = printBusy;
    document.dispatchEvent(new Event('markdownvision:printbusychange'));
  }
  const documentSwitchBlocked = printBusy || openingDocument
    || (currentDocument?.loading === true && currentDocument?.partial !== true);
  elements.openButton.disabled = documentSwitchBlocked;
  $('#newFileButton').disabled = documentSwitchBlocked;
  const draft = printableDocument();
  // Leaving the editor makes getPrintDraft() return null before the reader
  // adopts the prepared tree. Keep that cache through the mode transition;
  // showDocument() and store revision changes invalidate it explicitly.
  if (preparedPrintDocument && draft && (draft.documentStore !== preparedPrintDocument.store
      || draft.documentStore.revision !== preparedPrintDocument.revision)) clearPreparedPrintDocument();
  const hasPrintableSource = Boolean(draft?.documentStore || draft?.content?.trim());
  elements.printButton.disabled = printBusy || currentDocument?.loading === true
    || window.markdownVisionReader?.isEditingDocumentBusy?.() === true || !hasPrintableSource;
  if (!printPreparing && printSnapshot && (printSnapshot.content !== draft?.content
      || printSnapshot.documentStore !== draft?.documentStore
      || printSnapshot.documentId !== draft?.documentId
      || printSnapshot.documentStore?.revision !== draft?.documentStore?.revision)) printSnapshot = null;
}

// Lets the host collect garbage if much has built up since it last did
// (memory.release in native-cpp/WebViewHost.cpp). It can pause the page for
// about 0.3 s at 1 GB: call it where the user waits anyway, not while typing.
async function releaseUnusedMemory() {
  try { await window.desktop?.releaseMemory?.(); } catch { /* Only an optimization. */ }
}

function clearPreparedPrintDocument() {
  preparedPrintDocument = null;
  elements.printDocument.replaceChildren();
  renderedForPrint = null;
}

function prepareSectionForPrint(root) {
  root.querySelectorAll('details').forEach((details) => {
    if (!printDetailOpenState.has(details)) printDetailOpenState.set(details, details.open);
    details.open = true;
  });
  root.querySelectorAll('img').forEach((image) => {
    if (!printImageLoadingState.has(image)) printImageLoadingState.set(image, image.loading);
    image.loading = 'eager';
  });
}

function restoreSectionReaderState(root) {
  root.querySelectorAll('details').forEach((details) => {
    if (!printDetailOpenState.has(details)) return;
    details.open = printDetailOpenState.get(details);
    printDetailOpenState.delete(details);
  });
  root.querySelectorAll('img').forEach((image) => {
    if (!printImageLoadingState.has(image)) return;
    image.loading = printImageLoadingState.get(image);
    printImageLoadingState.delete(image);
  });
}

function setPrintPreparationProgress(progress = null, cancelable = true, label = 'Print document') {
  elements.printStatus.hidden = false;
  elements.printStatusLabel.textContent = progress === null
    ? interfaceText(label)
    : `${interfaceText(label)} ${counterNumber.format(Math.floor(progress * 100))}%`;
  elements.printProgress.hidden = progress === null;
  elements.printProgress.setAttribute('aria-label', interfaceText(label));
  if (progress !== null) elements.printProgress.value = Math.min(1, Math.max(0, progress));
  elements.cancelPrint.textContent = interfaceText('Cancel');
  elements.cancelPrint.setAttribute('aria-label', interfaceText('Cancel'));
  elements.cancelPrint.hidden = !cancelable;
  elements.cancelPrint.disabled = false;
  if (window.desktop?.isIsolatedPrintWindow) {
    window.desktop.reportIsolatedPrintProgress?.(progress === null ? 0 : progress);
  }
}

function clearPrintPreparationStatus() {
  elements.printStatus.hidden = true;
  elements.printStatusLabel.textContent = '';
  elements.printProgress.hidden = true;
  elements.cancelPrint.hidden = true;
  elements.cancelPrint.disabled = false;
}

function renderPrintDocument(document) {
  const markdown = document?.content || '';
  if (markdown === renderedForPrint) return;
  renderedForPrint = markdown;
  const target = elements.printDocument;
  target.innerHTML = /\.json$/i.test(document?.name || '')
    ? '<pre><code class="syntax-code">' + (highlightCode(markdown, 'json') ?? escapeHtml(markdown)) + '</code></pre>'
    : parseMarkdown(markdown);
  target.querySelectorAll('details').forEach((details) => { details.open = true; });
  target.querySelectorAll('img').forEach((image) => { image.loading = 'eager'; });
  syncPictureSourcesToTheme(target, 'light');
}

function reportNativePrintPhase(phase) {
  try { window.__markdownVisionNativePrintPhase?.(phase); }
  catch { /* Optional native QA instrumentation must not affect Print. */ }
}

function renderLargePrintDocument(draft, signal, onProgress) {
  return new Promise((resolve, reject) => {
    let worker;
    try { worker = new Worker('large-markdown-worker.js'); }
    catch (error) { reject(error); return; }
    const target = elements.printDocument;
    renderedForPrint = null;
    target.replaceChildren();
    let settled = false;
    let tableBody = null;
    const removeAbortListener = () => signal?.removeEventListener('abort', abort);
    const fail = (error) => {
      if (settled) return;
      settled = true;
      removeAbortListener();
      worker.terminate();
      target.replaceChildren();
      reject(error instanceof Error ? error : new Error(String(error)));
    };
    const abort = () => fail(new DOMException('Print preparation was cancelled', 'AbortError'));
    if (signal?.aborted) { abort(); return; }
    signal?.addEventListener('abort', abort, { once: true });
    worker.onerror = (event) => fail(new Error(event.message || 'Print preparation failed'));
    worker.onmessage = (event) => {
      const data = event.data;
      if (data.type === 'error') { fail(new Error(data.message)); return; }
      if (data.type !== 'batch') return;
      try {
          onProgress?.(data.progress);
        const group = data.rows === undefined ? document.createElement('div') : markdownTableRows(data.rows);
        if (data.rows === undefined) appendMarkdownBatch(group, data);
        group.querySelectorAll('details').forEach((details) => { details.open = true; });
        group.querySelectorAll('img').forEach((image) => { image.loading = 'eager'; });
        syncPictureSourcesToTheme(group, 'light');
        if (data.rows !== undefined) {
          tableBody.append(group);
          if (data.tableDone) tableBody = null;
        } else {
          if (data.tableStart) tableBody = group.querySelector('table > tbody');
          target.append(group);
        }
        if (data.done) {
          settled = true;
          removeAbortListener();
          worker.terminate();
          renderedForPrint = draft.content;
          reportNativePrintPhase('stream-done');
          resolve();
        } else {
          setTimeout(() => {
            if (!settled) {
              try { worker.postMessage({ type: 'next' }); }
              catch (error) { fail(error); }
            }
          }, 0);
        }
      } catch (error) {
        fail(error);
      }
    };
    const source = typeof Blob === 'function' ? new Blob([draft.content], { type: 'text/plain' }) : draft.content;
    try {
      worker.postMessage({
        type: 'start', source,
        options: {
          locale: counterLocale,
          backReferenceLabel: interfaceText('Back to footnote reference'),
          taskLabel: interfaceText('Task'), alertLabels: alertLabels(), plainCodeFences: true,
        }
      });
    } catch (error) { fail(error); }
  });
}

function renderLargeStoredPrintDocument(draft, signal, onProgress) {
  return new Promise((resolve, reject) => {
    const store = draft.documentStore;
    const target = elements.printDocument;
    const revision = draft.storeRevision ?? store.revision;
    const savedContext = store.printSemanticContext
      || (readerMarkdownContextIndex?.store === store ? readerMarkdownContextIndex.contextAt(revision) : null);
    const sourceLength = store.lengthAtRevision(revision);
    const isStoredJson = /\.json$/i.test(draft.name || '');
    const needsContext = !isStoredJson && store.needsDocumentContext === true;
    let worker;
    try { worker = createMarkdownWorker(); }
    catch (error) { reject(error); return; }
    target.replaceChildren();
    renderedForPrint = null;
    let settled = false;
    let sectionHeightMetrics = null;
    let streamedCodeBlock = null;
    let streamedFootnoteList = null;
    let streamedFootnoteItem = null;
    let lastProgressAt = 0;
    const reportFooterProgress = (progress) => {
      const now = performance.now();
      if (progress < 1 && now - lastProgressAt < 100) return;
      lastProgressAt = now;
      onProgress?.(0.99 + 0.01 * progress);
    };
    const removeAbortListener = () => signal?.removeEventListener('abort', abort);
    const fail = (error) => {
      if (settled) return;
      settled = true;
      removeAbortListener();
      worker.terminate();
      target.replaceChildren();
      reject(error instanceof Error ? error : new Error(String(error)));
    };
    const finish = () => {
      if (settled) return;
      settled = true;
      removeAbortListener();
      worker.terminate();
      renderedForPrint = draft.content;
      onProgress?.(1);
      reportNativePrintPhase('stream-done');
      resolve();
    };
    const abort = () => fail(new DOMException('Print preparation was cancelled', 'AbortError'));
    if (signal?.aborted) { abort(); return; }
    signal?.addEventListener('abort', abort, { once: true });
    const updateProgress = (pass, offset) => {
      const now = performance.now();
      if (now - lastProgressAt < 100 && offset < sourceLength) return;
      lastProgressAt = now;
      const fraction = sourceLength ? offset / sourceLength : 1;
      const value = pass === 'collect' ? fraction * 0.1
        : pass === 'resolve' ? 0.1 + fraction * 0.1
        : needsContext ? 0.2 + fraction * 0.79 : fraction * 0.99;
      onProgress?.(Math.min(0.99, value));
    };
    const stream = new window.MarkdownVisionMarkdownContext.MarkdownSession({
      worker, length: sourceLength, pageChars: LARGE_MARKDOWN_STREAM_CHARS,
      current: () => !settled && !signal?.aborted,
      read: (start, end) => store.readTextRange(start, end, { revision, signal, maxChars: end - start }),
      readReferences: store.readPrintReferences?.bind(store),
      options: () => ({
        locale: counterLocale, backReferenceLabel: interfaceText('Back to footnote reference'),
        taskLabel: interfaceText('Task'), alertLabels: alertLabels(), returnContext: 'ready-only',
        plainCode: isStoredJson, codeInfo: isStoredJson ? 'json' : '', plainCodeFences: true,
      }),
      onContext: (_data, _mode, previousMode) => onProgress?.(previousMode === 'collect' ? 0.1 : 0.2),
      onProgress: updateProgress, onError: fail, onRenderRecord: renderRecord,
    });
    worker.onerror = (event) => fail(new Error(event.message || 'Print preparation failed'));
    worker.onmessage = ({ data }) => {
      if (settled) return;
      if (data.type === 'error') { fail(new Error(data.message)); return; }
      try { if (stream.accept(data)) return; } catch (error) { fail(error); return; }
      renderRecord(data);
    };
    function renderRecord(data) {
      const pass = stream.mode;
      if (data.type === 'stream-page' && pass === 'render') {
        try {
          const section = document.createElement('section');
          section.className = 'large-markdown-section';
          section.dataset.sourceStart = String(data.sourceStart);
          section.dataset.sourceEnd = String(data.sourceEnd);
          section.dataset.sourceLength = String(Math.max(0, data.sourceEnd - data.sourceStart));
          appendMarkdownBatch(section, { html: data.html });
          prepareSectionForPrint(section);
          syncPictureSourcesToTheme(section, 'light');
          target.append(section);
        } catch (error) { fail(error); }
        return;
      }
      if (data.type === 'stream-paragraph' && pass === 'render') {
        try {
          sectionHeightMetrics ||= markdownSectionHeightMetrics();
          const section = appendStreamedParagraphChunk(target, {
            paragraphChunk: data.paragraph,
            sourceStart: data.sourceStart,
            sourceEnd: data.sourceEnd,
          }, sectionHeightMetrics);
          if (section) {
            section.style.containIntrinsicSize = 'none';
            prepareSectionForPrint(section);
          }
        } catch (error) { fail(error); }
        return;
      }
      if (data.type === 'stream-source-block' && pass === 'render') {
        try {
          const section = appendStreamedSourceBlockChunk(target, {
            sourceBlockChunk: data.sourceBlock,
            sourceStart: data.sourceStart,
            sourceEnd: data.sourceEnd,
          });
          if (section) prepareSectionForPrint(section);
        } catch (error) { fail(error); }
        return;
      }
      if (data.type === 'stream-code' && pass === 'render') {
        try {
          const section = appendStreamedCodeChunk(target, streamedCodeBlock, {
            codeChunk: data.code,
            sourceStart: data.sourceStart,
            sourceEnd: data.sourceEnd,
          });
          if (section) prepareSectionForPrint(section);
        } catch (error) { fail(error); }
        return;
      }
      if (data.type === 'stream-footer-start' && pass === 'render') {
        try {
          const separator = document.createElement('hr');
          separator.className = 'footnotes-sep';
          const section = document.createElement('section');
          section.className = 'footnotes';
          const list = document.createElement('ol');
          list.className = 'footnotes-list';
          section.append(list);
          prepareSectionForPrint(section);
          target.append(separator, section);
          streamedFootnoteList = list;
          reportFooterProgress(data.progress);
        } catch (error) { fail(error); }
        return;
      }
      if (data.type === 'stream-footnote-item' && pass === 'render') {
        try {
          if (!streamedFootnoteList) throw new Error('The print footnote list was not started');
          streamedFootnoteItem = appendStreamFootnoteItem(streamedFootnoteList, data.html);
          prepareSectionForPrint(streamedFootnoteItem);
          syncPictureSourcesToTheme(streamedFootnoteItem, 'light');
          reportFooterProgress(data.progress);
        } catch (error) { fail(error); }
        return;
      }
      if (data.type === 'stream-footnote-backlinks' && pass === 'render') {
        try {
          if (!streamedFootnoteItem) throw new Error('The print footnote item was not started');
          appendStreamFootnoteBacklinks(streamedFootnoteItem, data.html, data.inParagraph);
          reportFooterProgress(data.progress);
        } catch (error) { fail(error); }
        return;
      }
      if (data.type === 'stream-footer-end' && pass === 'render') {
        streamedFootnoteList = null;
        streamedFootnoteItem = null;
        reportFooterProgress(data.progress);
        return;
      }
      if (data.type === 'stream-done' && pass === 'render') {
        if (streamedCodeBlock) {
          fail(new Error('Print stream ended before its oversized code block was complete'));
          return;
        }
        finish();
      }
    }
    try { stream.start(needsContext && !savedContext ? 'collect' : 'render', savedContext || {}); }
    catch (error) { fail(error); }
  });
}

async function waitForPrintResources(signal) {
  const images = elements.printDocument.getElementsByTagName('img');
  if (activeIsolatedPrintSnapshot?.stagedImages?.length) {
    const stagedByPath = new Map(activeIsolatedPrintSnapshot.stagedImages.map((image) => [image.path, image]));
    for (const image of images) {
      if (signal?.aborted) throw new DOMException('Print preparation was cancelled', 'AbortError');
      const markdownPath = window.markdownVisionReader?.imageMarkdownUrl?.(
        image.getAttribute('src') || '', activeIsolatedPrintSnapshot.imageBase || '');
      const staged = stagedByPath.get(markdownPath);
      if (!staged) continue;
      const cachedUrl = activeIsolatedPrintImageUrlByPath.get(staged.path);
      if (cachedUrl) {
        image.src = cachedUrl;
        continue;
      }
      const parts = [];
      for (let start = 0; start < staged.size; start += 256 * 1024) {
        if (signal?.aborted) throw new DOMException('Print preparation was cancelled', 'AbortError');
        const end = Math.min(staged.size, start + 256 * 1024);
        const base64 = await window.desktop.readIsolatedPrintImageRange(
          activeIsolatedPrintSnapshot.token, staged.path, start, end);
        const binary = atob(base64);
        const bytes = new Uint8Array(binary.length);
        for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
        if (bytes.length !== end - start) throw new Error('A staged Print image range was truncated.');
        parts.push(bytes);
      }
      const objectUrl = URL.createObjectURL(new Blob(parts, { type: staged.type || 'application/octet-stream' }));
      activeIsolatedPrintImageUrls.push(objectUrl);
      activeIsolatedPrintImageUrlByPath.set(staged.path, objectUrl);
      image.src = objectUrl;
    }
  }
  const deadline = performance.now() + 2000;
  const fontReady = document.fonts?.ready;
  if (fontReady) {
    await Promise.race([fontReady, new Promise((resolve) => setTimeout(resolve, Math.max(0, deadline - performance.now())))]);
  }
  for (let start = 0; start < images.length && performance.now() < deadline; start += 64) {
    if (signal?.aborted) throw new DOMException('Print preparation was cancelled', 'AbortError');
    const decodes = [];
    for (let index = start; index < Math.min(images.length, start + 64); index += 1) {
      if (images[index].decode) decodes.push(images[index].decode());
    }
    await Promise.race([
      Promise.allSettled(decodes),
      new Promise((resolve) => setTimeout(resolve, Math.max(0, deadline - performance.now()))),
    ]);
  }
}

// Print a part of the document. Chromium lays out every printed page in this
// window and holds them all: about 0.85 MiB and 5-7 ms per page (2,542 MiB
// for the 2,439 pages of 2 MB of the mixed fixture), and at 20 MB it fails
// and leaves the window unresponsive. A choice estimated above
// PRINT_MAX_PAGES is not offered, which keeps Print within the 1.5 GiB
// memory budget. A part is rendered from the Reader's pages, so its cost
// does not depend on the size of the document.
const PRINT_MAX_PAGES = 1000;
// Without the Reader's pages there is no estimate; a stored document prints
// whole only below this size (about 1,300 printed pages per MB measured).
const PRINT_DOCUMENT_FALLBACK_CHARS = 768 * 1024;
// The last whole-document estimate for each open document's store, used
// when the Reader's pages are not current (an edit since, say).
const printDocumentEstimates = new WeakMap();
// The A4 page box of the print rules (20 mm margins), in CSS pixels.
const PRINT_PAGE_HEIGHT_PX = 257 / 25.4 * 96;
const PRINT_RANGE_MAX_HEADINGS = 200;
const PRINT_SECTION_SEARCH_BACK_PAGES = 64;

// The Reader's pages for the draft, when they show its current revision.
function readerPrintVirtualizer(draft) {
  const virtualizer = readerPageVirtualizer;
  const store = draft?.documentStore;
  if (!virtualizer || virtualizer.disposed || !store || currentDocument?.documentStore !== store
      || store.revision !== (draft.storeRevision ?? store.revision)) return null;
  if (!virtualizer.isSourceCurrent?.() || !elements.markdownOutput.childNodes.length) return null;
  return virtualizer;
}

async function waitForReaderPrintVirtualizer(draft, signal, limitMs = 5000) {
  const deadline = performance.now() + limitMs;
  for (;;) {
    const virtualizer = readerPrintVirtualizer(draft);
    if (virtualizer || signal?.aborted || performance.now() > deadline) return virtualizer;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

// The Reader is not refreshed while the editor is open, so Print asks for the
// edits before it plans from the Reader's pages. Behind the editor rendering
// is paused; it runs for this refresh. An edit made meanwhile starts again.
// Returns the draft to print.
async function refreshReaderForPrint(draft) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    if (!draft?.documentStore || readerPrintVirtualizer(draft)
        || !window.markdownVisionReader?.getPrintDraft?.()) return draft;
    const paused = largeMarkdownPaused;
    if (paused) window.markdownVisionReader.pauseLargeDocumentRendering(false);
    try {
      await refreshCurrentDocumentStore(draft.documentId);
      await releaseUnusedMemory();
    } finally {
      if (paused && document.body.classList.contains('is-editing')) {
        window.markdownVisionReader.pauseLargeDocumentRendering(true);
      }
    }
    if (await window.markdownVisionReader.waitForPendingEdits?.() === false) return printableDocument();
    draft = printableDocument();
  }
  return draft;
}

// A copy of one Reader page, rendered in context, without Reader controls.
async function readerPrintPage(virtualizer, pageIndex, signal) {
  const record = virtualizer.byPageIndex?.get(pageIndex);
  const page = await virtualizer.getSearchPageContent(pageIndex, { signal });
  if (signal?.aborted) throw new DOMException('Print preparation was cancelled', 'AbortError');
  if (!page) throw new Error('The Reader page is unavailable');
  const section = document.createElement('section');
  section.className = page.classList?.contains('large-markdown-section') ? page.className : 'large-markdown-section';
  if (record && Number.isSafeInteger(record.sourceStart)) {
    section.dataset.sourceStart = String(record.sourceStart);
    section.dataset.sourceEnd = String(record.sourceEnd);
  }
  for (const node of page.childNodes) section.append(node.cloneNode(true));
  section.querySelectorAll('.code-block-controls, .code-copy-button').forEach((node) => node.remove());
  return section;
}

function printPageHeadingElements(section) {
  return [...section.querySelectorAll('h1, h2, h3, h4, h5, h6')].filter((heading) => heading.id);
}

function printHeadingText(heading) {
  const copy = heading.cloneNode(true);
  copy.querySelectorAll('.heading-anchor, .anchor, [aria-hidden="true"]').forEach((node) => node.remove());
  return copy.textContent.replace(/\s+/g, ' ').trim();
}

// The top-level node of a page that holds the element.
function printTopLevelNode(section, element) {
  let node = element;
  while (node && node.parentNode !== section) node = node.parentNode;
  return node;
}

// A Reader page's source range and whether it is a source page (not a
// footnote page). A disabled virtualizer keeps no records; the page's
// section carries its range.
function printPageInfo(virtualizer, pageIndex) {
  const record = virtualizer.byPageIndex?.get(pageIndex);
  if (record) return { source: record.footerPage === null, start: record.sourceStart, end: record.sourceEnd };
  const section = elements.markdownOutput.childNodes[pageIndex];
  const start = Number(section?.dataset?.sourceStart);
  const end = Number(section?.dataset?.sourceEnd);
  return { source: Boolean(section) && !section.classList?.contains('reader-footnote-page'),
    start: Number.isSafeInteger(start) ? start : null, end: Number.isSafeInteger(end) ? end : null };
}

let printMeasureRoot = null;
// The height a page takes in the print layout, and the offset of each of its
// headings from the page's top.
function measurePrintPage(section) {
  if (!printMeasureRoot) {
    printMeasureRoot = document.createElement('article');
    printMeasureRoot.className = 'markdown-body print-measure';
    printMeasureRoot.setAttribute('aria-hidden', 'true');
    document.body.append(printMeasureRoot);
  }
  section.querySelectorAll('details').forEach((details) => { details.open = true; });
  printMeasureRoot.replaceChildren(section);
  const top = section.getBoundingClientRect().top;
  const height = section.getBoundingClientRect().height;
  const headings = printPageHeadingElements(section).map((heading) => ({
    id: heading.id, level: Number(heading.tagName[1]), text: printHeadingText(heading),
    top: heading.getBoundingClientRect().top - top,
  }));
  printMeasureRoot.replaceChildren();
  return { height, headings };
}

function printPageCount(heightPx) {
  return Math.max(1, Math.ceil(heightPx / PRINT_PAGE_HEIGHT_PX));
}

// Where the reader is: the caret while a stored document is edited, else the
// top of the Reader's view.
function printReadingPosition(virtualizer) {
  const root = elements.markdownOutput;
  const count = root.childNodes.length;
  const caret = window.markdownVisionReader?.getEditingCaretOffset?.();
  if (Number.isSafeInteger(caret)) {
    let last = 0;
    for (let index = 0; index < count; index += 1) {
      const page = printPageInfo(virtualizer, index);
      if (!page.source || page.end === null) continue;
      last = index;
      if (caret < page.end) return { pageIndex: index, caret };
    }
    return { pageIndex: last, caret };
  }
  const view = elements.readerShell.getBoundingClientRect();
  const top = view.top + 8;
  // A windowed Reader lays out only the pages in its window.
  const windowed = virtualizer.windowed && virtualizer.windowStart >= 0;
  let low = windowed ? Math.min(count - 1, virtualizer.windowStart) : 0;
  let high = windowed ? Math.min(count - 1, Math.max(low, virtualizer.windowEnd)) : count - 1;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (root.childNodes[middle].getBoundingClientRect().bottom <= top) low = middle + 1;
    else high = middle;
  }
  // A heading in the top quarter of the view is the one being read.
  return { pageIndex: low, top: view.top + Math.max(8, view.height / 4) };
}

// The heading the reading position is in: { pageIndex, id } or null when no
// heading precedes it nearby.
async function printSectionStart(virtualizer, position, store) {
  const { pageIndex } = position;
  let id = null;
  if (position.caret !== undefined) {
    const page = printPageInfo(virtualizer, pageIndex);
    const headings = await virtualizer.pageHeadings?.(pageIndex);
    if (page.start !== null && headings?.length) {
      const before = await store.readTextRange(page.start, Math.max(page.start, position.caret),
        { maxChars: Math.max(0, position.caret - page.start) });
      let line = 0;
      for (let at = before.indexOf('\n'); at >= 0; at = before.indexOf('\n', at + 1)) line += 1;
      for (const heading of headings) if (heading.line <= line) id = heading.id;
    }
  } else {
    const live = elements.markdownOutput.childNodes[pageIndex];
    for (const heading of live?.querySelectorAll?.('h1, h2, h3, h4, h5, h6') || []) {
      if (heading.id && heading.getBoundingClientRect().top <= position.top + 4) id = heading.id;
    }
  }
  if (id) return { pageIndex, id };
  for (let index = pageIndex - 1; index >= 0 && index >= pageIndex - PRINT_SECTION_SEARCH_BACK_PAGES; index -= 1) {
    const headings = await virtualizer.pageHeadings?.(index);
    if (headings?.length) return { pageIndex: index, id: headings.at(-1).id };
  }
  return null;
}

// Measures the pages from the reading position's section on, until the
// print limit, PRINT_RANGE_MAX_HEADINGS headings or the end of the source
// pages. Returns what the Print dialog offers.
async function planPrintParts(virtualizer, store, signal) {
  const root = elements.markdownOutput;
  const count = root.childNodes.length;
  let lastSourcePage = -1;
  for (let index = 0; index < count; index += 1) {
    if (printPageInfo(virtualizer, index).source) lastSourcePage = index;
  }
  if (lastSourcePage < 0) return null;
  const position = printReadingPosition(virtualizer);
  position.pageIndex = Math.min(position.pageIndex, lastSourcePage);
  const start = await printSectionStart(virtualizer, position, store);
  const startPage = start?.pageIndex ?? position.pageIndex;
  const limitPx = PRINT_MAX_PAGES * PRINT_PAGE_HEIGHT_PX;
  const headings = [];
  let startHeading = null;
  let offset = 0;
  let measuredChars = 0;
  let measuredHeight = 0;
  let pageIndex = startPage;
  let fitsEnd = null;
  let documentEnd = false;
  let stoppedAtLimit = false;
  for (; pageIndex <= lastSourcePage; pageIndex += 1) {
    const section = await readerPrintPage(virtualizer, pageIndex, signal);
    const measured = measurePrintPage(section);
    const info = printPageInfo(virtualizer, pageIndex);
    measuredChars += Math.max(0, (info.end ?? 0) - (info.start ?? 0));
    measuredHeight += measured.height;
    let pageOffset = offset;
    for (const heading of measured.headings) {
      if (pageIndex === startPage && start && !startHeading) {
        if (heading.id === start.id) {
          startHeading = { ...heading, pageIndex };
          pageOffset = offset - heading.top;
        }
        continue;
      }
      headings.push({ ...heading, pageIndex, at: pageOffset + heading.top });
    }
    offset = pageOffset + measured.height;
    if (offset > limitPx) { stoppedAtLimit = true; break; }
    fitsEnd = { pageIndex, at: offset };
    // Enough headings for the list, and the current section's end found.
    const level = startHeading?.level ?? 7;
    if (headings.length > PRINT_RANGE_MAX_HEADINGS && headings.some((heading) => heading.level <= level)) break;
  }
  if (pageIndex > lastSourcePage) documentEnd = true;
  if (start && !startHeading) return null;
  // With no heading before the position, a heading less than half a page on
  // starts the section.
  if (!startHeading && headings[0]?.pageIndex === startPage && headings[0].at < PRINT_PAGE_HEIGHT_PX / 2) {
    const first = headings.shift();
    startHeading = first;
    for (const heading of headings) heading.at -= first.at;
    offset -= first.at;
    if (fitsEnd) fitsEnd.at -= first.at;
  }
  // The current section ends at the next heading of its level or above.
  const level = startHeading?.level ?? 7;
  const sectionEnd = headings.find((heading) => heading.level <= level && heading.at <= limitPx);
  const section = sectionEnd
    ? { end: { pageIndex: sectionEnd.pageIndex, id: sectionEnd.id }, pages: printPageCount(sectionEnd.at) }
    : documentEnd && !headings.some((heading) => heading.level <= level)
      ? { end: { pageIndex: lastSourcePage, id: null, documentEnd: true }, pages: printPageCount(offset) }
      : null;
  // Through heading i ends where heading i + 1 starts.
  const through = [];
  for (let index = 0; index + 1 < headings.length; index += 1) {
    const next = headings[index + 1];
    if (next.at > limitPx) break;
    through.push({ text: headings[index].text, end: { pageIndex: next.pageIndex, id: next.id }, pages: printPageCount(next.at) });
  }
  if (documentEnd && headings.length) {
    through.push({ text: headings.at(-1).text, end: { pageIndex: lastSourcePage, id: null, documentEnd: true },
      pages: printPageCount(offset) });
  } else if (stoppedAtLimit && fitsEnd) {
    through.push({ fits: true, end: { pageIndex: fitsEnd.pageIndex, id: null }, pages: printPageCount(fitsEnd.at) });
  }
  // The whole document, from the pages measured.
  const length = store.lengthAtRevision?.(store.revision) ?? store.length;
  const wholeExact = startPage === 0 && !start?.id && documentEnd;
  const documentPages = wholeExact ? printPageCount(offset)
    : printPageCount(measuredChars > 0 ? measuredHeight / measuredChars * length : 0);
  return {
    start: { pageIndex: startPage, id: startHeading?.id ?? null },
    startText: startHeading?.text ?? null,
    section, through, documentPages,
  };
}

// Renders the chosen part of the Reader's pages into the print document.
async function renderReaderPartForPrint(virtualizer, part, signal, onProgress) {
  const target = elements.printDocument;
  target.replaceChildren();
  renderedForPrint = null;
  const { start, end } = part;
  const count = elements.markdownOutput.childNodes.length;
  const last = end.documentEnd ? count - 1 : end.pageIndex;
  for (let pageIndex = start.pageIndex; pageIndex <= last; pageIndex += 1) {
    if (pageIndex > end.pageIndex && printPageInfo(virtualizer, pageIndex).source) continue;
    const section = await readerPrintPage(virtualizer, pageIndex, signal);
    if (pageIndex === start.pageIndex && start.id) {
      const heading = section.querySelector(`#${CSS.escape(start.id)}`);
      const top = heading && printTopLevelNode(section, heading);
      if (!top) throw new Error('The section heading is unavailable');
      while (top.previousSibling) top.previousSibling.remove();
    }
    if (pageIndex === end.pageIndex && end.id) {
      const heading = section.querySelector(`#${CSS.escape(end.id)}`);
      const top = heading && printTopLevelNode(section, heading);
      if (!top) throw new Error('The section heading is unavailable');
      while (top.nextSibling) top.nextSibling.remove();
      top.remove();
    }
    prepareSectionForPrint(section);
    syncPictureSourcesToTheme(section, 'light');
    target.append(section);
    onProgress?.(Math.min(0.99, (pageIndex - start.pageIndex + 1) / Math.max(1, last - start.pageIndex + 1)));
  }
  onProgress?.(1);
}

// Whole document to a PDF file. Chromium's memory for a print job grows with
// its pages, so the document goes to the host a batch of about
// PRINT_PDF_BATCH_PAGES pages at a time (measured at 10 MB: 400-page batches
// peak at 1,309 MiB, 200 at 1,015, 100 at 899, 50 at 884; 100 costs a fifth
// more time than 400); the host has Chromium write each
// batch as a PDF and joins them into one file (native-cpp/PdfJoin.h).
// Chromium keeps a link only when its target is in the batch, and writes a
// destination only for a target that a link in the batch points to. So each
// batch carries an empty element for each target outside it (the host drops
// those destinations), and hidden links to its own targets that are linked
// from elsewhere in the document; the host merges the destinations, so links
// work across batches.
const PRINT_PDF_BATCH_PAGES = 100;
let pdfExportActive = false;
// While a PDF is saved, a promise that resolves when the export ends.
let pdfExportEnded = null;

// A link fragment as Chromium names its destination: as the URL encodes it.
function pdfFragmentName(fragment) {
  try { return new URL(`#${fragment}`, 'https://markdownvision.invalid/').hash.slice(1); } catch { return ''; }
}

function pdfFragmentId(name) {
  try { return decodeURIComponent(name); } catch { return name; }
}

// The fragments the source links to, read a part at a time.
async function pdfSourceLinkTargets(store, revision, signal, onProgress) {
  const targets = new Set();
  const length = store.lengthAtRevision?.(revision) ?? store.length;
  const pattern = /\]\(\s*<?#([^)\s>]+)|href\s*=\s*["']#([^"']+)["']|^ {0,3}\[[^\]\n]+\]:[ \t]*<?#([^\s>]+)/gm;
  const chunks = store.iterateTextRanges
    ? store.iterateTextRanges({ revision, start: 0, chunkChars: 1 << 20, signal })
    : (async function* readParts() {
      for (let at = 0; at < length; at += 1 << 18) {
        const end = Math.min(length, at + (1 << 18));
        yield await store.readTextRange(at, end, { revision, maxChars: end - at, signal });
      }
    })();
  // Each part carries the previous one's last line or so, so a link across a
  // boundary is seen; a match wholly inside the carry was seen already.
  let carry = '';
  let read = 0;
  for await (const chunk of chunks) {
    const part = typeof chunk === 'string' ? chunk : chunk?.text || '';
    const text = carry + part;
    for (const match of text.matchAll(pattern)) {
      if (match.index + match[0].length <= carry.length) continue;
      const name = pdfFragmentName(match[1] ?? match[2] ?? match[3]);
      if (name) targets.add(name);
    }
    carry = text.slice(-2048);
    read += part.length;
    onProgress?.(read / Math.max(1, length));
  }
  return targets;
}

// Adds the link targets a batch needs (see above). `linked` collects every
// fragment linked so far. Returns the placeholder names.
function addPdfLinkTargets(target, linked) {
  const present = new Map();
  for (const element of target.querySelectorAll('[id]')) {
    const name = pdfFragmentName(element.id);
    if (name && !present.has(name)) present.set(name, element);
  }
  const placeholders = new Set();
  const holder = document.createElement('div');
  holder.className = 'print-link-targets';
  for (const anchor of target.querySelectorAll('a[href^="#"]')) {
    const name = anchor.hash.slice(1);
    if (!name) continue;
    linked.add(name);
    if (present.has(name) || placeholders.has(name)) continue;
    placeholders.add(name);
    const span = document.createElement('span');
    span.id = pdfFragmentId(name);
    holder.append(span);
  }
  const hidden = document.createElement('div');
  hidden.style.display = 'none';
  for (const [name, element] of present) {
    // A target linked from elsewhere, or a link that is itself a target (a
    // footnote reference, which its note links back to).
    if (!linked.has(name) && !element.matches('a[href^="#"]')) continue;
    const link = document.createElement('a');
    link.href = `#${name}`;
    hidden.append(link);
  }
  target.append(holder, hidden);
  return [...placeholders];
}

async function saveReaderAsPdf(virtualizer, draft) {
  const desktop = window.desktop;
  const store = draft.documentStore;
  const name = `${String(draft.name || 'document').replace(/\.(?:md|markdown|mdown|mkd|txt|json)$/i, '')}.pdf`;
  if (await desktop.savePdfBegin(name) !== true) return;
  const revision = draft.storeRevision ?? store.revision;
  const releaseRevision = await store.retainRevision?.(revision);
  printPreparing = true;
  printSnapshot = { ...draft, storeRevision: revision };
  pdfExportActive = true;
  let exportEnded = null;
  pdfExportEnded = new Promise((resolve) => { exportEnded = resolve; });
  clearTimeout(printStatusTimer);
  clearPrintPreparationStatus();
  const controller = new AbortController();
  activePrintController = controller;
  const signal = controller.signal;
  const cancelHost = () => { void desktop.savePdfCancel?.(); };
  signal.addEventListener('abort', cancelHost, { once: true });
  const progress = (value) => setPrintPreparationProgress(value, true, 'Save as PDF');
  const target = elements.printDocument;
  // Chromium styles and lays out the Reader again after every batch. At 1 GB
  // that is 14,000 page sections: it took a quarter of the time and left most
  // of the garbage. So from the second batch on the Reader is hidden; a
  // document of one batch does not flicker.
  let readerScrollTop = null;
  const hideReader = () => {
    if (readerScrollTop !== null) return;
    readerScrollTop = elements.readerShell.scrollTop;
    document.body.classList.add('is-saving-pdf');
  };
  const showReader = () => {
    if (readerScrollTop === null) return;
    document.body.classList.remove('is-saving-pdf');
    elements.readerShell.scrollTop = readerScrollTop;
    readerScrollTop = null;
  };
  updatePrintButton();
  try {
    progress(0);
    virtualizer.releaseIdleSearchWorkers?.();
    const linked = await pdfSourceLinkTargets(store, revision, signal, (value) => progress(value * 0.02));
    const count = elements.markdownOutput.childNodes.length;
    const sourcePages = [];
    const footerPages = [];
    for (let index = 0; index < count; index += 1) {
      (printPageInfo(virtualizer, index).source ? sourcePages : footerPages).push(index);
    }
    // QA can make batches small to exercise links across them.
    const batchHeight = (Number(window.__markdownVisionPdfBatchPages) || PRINT_PDF_BATCH_PAGES) * PRINT_PAGE_HEIGHT_PX;
    let next = 0;
    let carry = null;
    let finishedFooters = false;
    while (!finishedFooters) {
      if (readerPrintVirtualizer(draft) !== virtualizer) throw new Error('The Reader changed while saving the PDF');
      const sections = [];
      let height = 0;
      while (next < sourcePages.length) {
        const section = carry?.section ?? await readerPrintPage(virtualizer, sourcePages[next], signal);
        const sectionHeight = carry?.height ?? measurePrintPage(section).height;
        carry = null;
        if (sections.length && height + sectionHeight > batchHeight) { carry = { section, height: sectionHeight }; break; }
        sections.push(section);
        height += sectionHeight;
        next += 1;
      }
      if (next >= sourcePages.length) {
        for (const index of footerPages) sections.push(await readerPrintPage(virtualizer, index, signal));
        finishedFooters = true;
      }
      target.replaceChildren();
      renderedForPrint = null;
      for (const section of sections) {
        prepareSectionForPrint(section);
        syncPictureSourcesToTheme(section, 'light');
        target.append(section);
      }
      const placeholders = addPdfLinkTargets(target, linked);
      await waitForPrintResources(signal);
      if (signal.aborted) throw new DOMException('Saving the PDF was cancelled', 'AbortError');
      const written = await desktop.savePdfBatch(placeholders);
      if (signal.aborted) throw new DOMException('Saving the PDF was cancelled', 'AbortError');
      if (!Number.isFinite(written?.pages)) throw new Error('The PDF batch could not be written');
      progress(0.02 + 0.97 * (next / Math.max(1, sourcePages.length)));
      if (!finishedFooters) hideReader();
    }
    target.replaceChildren();
    elements.cancelPrint.hidden = true;
    signal.removeEventListener('abort', cancelHost);
    const finished = await desktop.savePdfFinish(draft.name || name, interfaceText('{name} (part {part} of {count})'));
    if (!Number.isFinite(finished?.pages)) throw new Error('The PDF file could not be finished');
    clearPrintPreparationStatus();
  } catch (error) {
    await desktop.savePdfCancel?.();
    if (error?.name === 'AbortError' || signal.aborted) clearPrintPreparationStatus();
    else {
      console.error('Could not save the PDF:', error);
      showPrintFailure('Could not save the PDF file.');
    }
  } finally {
    signal.removeEventListener('abort', cancelHost);
    pdfExportActive = false;
    target.replaceChildren();
    showReader();
    pdfExportEnded = null;
    exportEnded();
    renderedForPrint = null;
    printSnapshot = null;
    releaseRevision?.();
    clearPreparedPrintDocument();
    if (activePrintController === controller) activePrintController = null;
    printPreparing = false;
    updatePrintButton();
  }
}

// The Print dialog. Resolves to { kind: 'document' }, { kind: 'part', part },
// { kind: 'pdf' } or null when cancelled.
function choosePrintPart(virtualizer, store) {
  const dialog = $('#printDialog');
  const radios = [...dialog.querySelectorAll('input[name="printScope"]')];
  const radio = (value) => radios.find((input) => input.value === value);
  const select = $('#printRangeEnd');
  const note = $('#printDialogNote');
  const printButton = $('#printDialogPrint');
  const estimate = (count) => interfaceText('Estimated pages: {count}', { count: count.toLocaleString(counterLocale) });
  $('#printDialogTitle').textContent = interfaceText('Print');
  $('#printScopeLegend').textContent = interfaceText('What to print');
  $('#printDocumentLabel').textContent = interfaceText('Whole document');
  $('#printSectionLabel').textContent = interfaceText('Current section');
  $('#printRangeLabel').textContent = interfaceText('From the current section through');
  $('#printDialogCancel').textContent = interfaceText('Cancel');
  printButton.textContent = interfaceText('Print');
  const pdfAvailable = typeof window.desktop?.savePdfBegin === 'function' && !window.desktop?.isIsolatedPrintWindow;
  $('#printPdfChoice').hidden = !pdfAvailable;
  $('#printPdfLabel').textContent = interfaceText('Whole document as a PDF file');
  for (const id of ['#printDocumentEstimate', '#printSectionEstimate', '#printRangeEstimate', '#printSectionHeading',
    '#printPdfEstimate']) {
    $(id).textContent = '';
  }
  for (const element of [dialog, note]) setInterfaceLanguage(element, true);
  radios.forEach((input) => { input.disabled = true; input.checked = false; });
  select.replaceChildren();
  select.disabled = true;
  printButton.disabled = true;
  note.textContent = interfaceText('Finding sections…');
  const controller = new AbortController();
  let plan = null;
  const update = () => {
    const choice = radios.find((input) => input.checked)?.value;
    select.disabled = choice !== 'range' || !plan?.through.length;
    const option = plan?.through[select.selectedIndex];
    $('#printRangeEstimate').textContent = option ? estimate(option.pages) : '';
    printButton.disabled = !choice || (choice === 'range' && !option);
    printButton.textContent = interfaceText(choice === 'pdf' ? 'Save as PDF' : 'Print');
  };
  radios.forEach((input) => { input.onchange = update; });
  select.onchange = update;
  void planPrintParts(virtualizer, store, controller.signal).then((result) => {
    if (controller.signal.aborted) return;
    plan = result;
    if (!plan) {
      // Without a plan a small document still prints whole.
      const length = store.lengthAtRevision?.(store.revision) ?? store.length;
      if (length > PRINT_DOCUMENT_FALLBACK_CHARS) { note.textContent = interfaceText('Could not open the print dialog.'); return; }
      plan = { documentPages: null, section: null, through: [] };
      radio('document').disabled = false;
      radio('pdf').disabled = !pdfAvailable;
      radio('document').checked = true;
      update();
      return;
    }
    printDocumentEstimates.set(store, plan.documentPages);
    const tooLong = interfaceText(pdfAvailable
      ? 'Longer than {count} pages. Choose a shorter part, or save the whole document as a PDF file.'
      : 'Longer than {count} pages. Choose a shorter part.', { count: PRINT_MAX_PAGES.toLocaleString(counterLocale) });
    const shorter = interfaceText('Longer than {count} pages. Choose a shorter part.',
      { count: PRINT_MAX_PAGES.toLocaleString(counterLocale) });
    const documentAllowed = plan.documentPages <= PRINT_MAX_PAGES;
    radio('document').disabled = !documentAllowed;
    $('#printDocumentEstimate').textContent = estimate(plan.documentPages);
    $('#printSectionHeading').textContent = plan.startText ?? interfaceText('From the current position');
    radio('section').disabled = !plan.section;
    $('#printSectionEstimate').textContent = plan.section ? estimate(plan.section.pages) : shorter;
    radio('pdf').disabled = !pdfAvailable;
    $('#printPdfEstimate').textContent = estimate(plan.documentPages);
    for (const option of plan.through) {
      const element = document.createElement('option');
      element.textContent = option.fits
        ? interfaceText('As much as fits in {count} pages', { count: option.pages.toLocaleString(counterLocale) })
        : option.text;
      select.append(element);
    }
    radio('range').disabled = !plan.through.length;
    const preferred = documentAllowed ? 'document' : plan.section ? 'section' : plan.through.length ? 'range' : null;
    if (preferred) radio(preferred).checked = true;
    note.textContent = documentAllowed ? '' : tooLong;
    update();
  }, (error) => {
    if (controller.signal.aborted || error?.name === 'AbortError') return;
    console.error('Could not plan Print:', error);
    note.textContent = interfaceText('Could not open the print dialog.');
  });
  return new Promise((resolve) => {
    dialog.addEventListener('close', () => {
      controller.abort();
      const choice = radios.find((input) => input.checked)?.value;
      if (dialog.returnValue !== 'print' || !plan || !choice) { resolve(null); return; }
      if (choice === 'document') { resolve({ kind: 'document', pages: plan.documentPages }); return; }
      if (choice === 'pdf') { resolve({ kind: 'pdf', pages: plan.documentPages }); return; }
      const end = choice === 'section' ? plan.section?.end : plan.through[select.selectedIndex]?.end;
      resolve(end ? { kind: 'part', part: { start: plan.start, end } } : null);
    }, { once: true });
    dialog.returnValue = '';
    dialog.showModal();
  });
}

async function printCurrentDocument() {
  if (printPreparing || printRequestPending || $('#visualEditDialog').open
      || window.markdownVisionReader?.isSaving?.()) return;
  printRequestPending = true;
  updatePrintButton();
  try {
    if (await window.markdownVisionReader?.waitForPendingEdits?.() === false) return;
    if (window.desktop?.printInIsolatedWindow && !window.desktop?.isIsolatedPrintWindow) {
      const draft = printableDocument();
      if (!draft?.documentStore && !draft?.content?.trim()) return;
      await prepareIsolatedPrintWindow();
      return;
    }
    // A stored document prints what the dialog chooses, from the Reader's
    // pages. A draft held as a string (a small document being edited) prints
    // whole, as before.
    await releaseUnusedMemory();
    const draft = await refreshReaderForPrint(printableDocument());
    let choice = null;
    if (draft?.documentStore) {
      // Without current Reader pages (an edit not yet shown, say), a document
      // known to fit prints whole at once; otherwise Print waits briefly for
      // the Reader.
      const known = printDocumentEstimates.get(draft.documentStore);
      const fitsWhole = known != null ? known <= PRINT_MAX_PAGES
        : draft.documentStore.length <= PRINT_DOCUMENT_FALLBACK_CHARS;
      const virtualizer = readerPrintVirtualizer(draft) || (fitsWhole ? null : await waitForReaderPrintVirtualizer(draft));
      if (virtualizer) {
        choice = await choosePrintPart(virtualizer, draft.documentStore);
        if (!choice) return;
        if (choice.kind === 'pdf') {
          const current = readerPrintVirtualizer(draft);
          if (!current) showPrintFailure('Could not save the PDF file.');
          else await saveReaderAsPdf(current, draft);
          return;
        }
      } else if (!fitsWhole) {
        showPrintFailure('Could not open the print dialog.');
        return;
      }
    }
    await prepareAndPrintCurrentDocument(choice);
    void releaseUnusedMemory();
  } finally {
    printRequestPending = false;
    updatePrintButton();
  }
}

async function prepareIsolatedPrintWindow() {
  printPreparing = true;
  printSnapshot = null;
  clearTimeout(printStatusTimer);
  clearPrintPreparationStatus();
  const controller = new AbortController();
  activePrintController = controller;
  const abortIsolatedPrint = () => { void window.desktop.cancelIsolatedPrint?.(); };
  controller.signal.addEventListener('abort', abortIsolatedPrint, { once: true });
  const stopProgress = window.desktop.onIsolatedPrintProgress?.((progress) => {
    setPrintPreparationProgress(progress);
  });
  setPrintPreparationProgress(0);
  updatePrintButton();
  try {
    const result = await window.desktop.printInIsolatedWindow();
    if (controller.signal.aborted || result?.status === 'cancelled') {
      clearPrintPreparationStatus();
      return;
    }
    if (result?.status === 'busy') {
      clearPrintPreparationStatus();
      return;
    }
    if (result?.status !== 'printed') {
      const failureSource = result?.errorCode === 'print_renderer_oom'
        ? isolatedPrintOutOfMemorySource
        : result?.errorCode === 'print_renderer_stopped'
          ? isolatedPrintRendererStoppedSource : 'Could not open the print dialog.';
      throw Object.assign(new Error('Isolated Print failed'), { interfaceSource: failureSource });
    }
    clearPrintPreparationStatus();
  } catch (error) {
    if (controller.signal.aborted || error?.name === 'AbortError') {
      clearPrintPreparationStatus();
    } else {
      elements.printStatusLabel.textContent = interfaceText(error?.interfaceSource || 'Could not open the print dialog.');
      elements.printProgress.hidden = true;
      elements.cancelPrint.hidden = true;
      elements.printStatus.hidden = false;
      printStatusTimer = setTimeout(clearPrintPreparationStatus, 6000);
    }
  } finally {
    controller.signal.removeEventListener('abort', abortIsolatedPrint);
    stopProgress?.();
    if (activePrintController === controller) activePrintController = null;
    printPreparing = false;
    updatePrintButton();
  }
}

async function startIsolatedPrint() {
  if (!window.desktop?.isIsolatedPrintWindow) return false;
  try {
    // Print uses a fresh isolated partition. Wait until its shared native
    // preferences have been applied so persisted theme and font choices are
    // in place before any document pages are rendered.
    await preferencesReady;
    const snapshot = await window.desktop.getIsolatedPrintSnapshot();
    if (!snapshot || typeof snapshot.name !== 'string') throw new Error('The source document is unavailable.');
    activeIsolatedPrintSnapshot = snapshot;
    if (snapshot.kind === 'store') {
      const store = {
        length: snapshot.length,
        revision: snapshot.revision,
        needsDocumentContext: snapshot.needsDocumentContext === true,
        printSemanticContext: typeof snapshot.semanticContextJson === 'string'
          ? JSON.parse(snapshot.semanticContextJson) : null,
        ...(snapshot.hasReferenceIndex ? { readPrintReferences: keys =>
          window.desktop.readIsolatedPrintReferences(snapshot.token, snapshot.revision, keys) } : {}),
        lengthAtRevision(revision) {
          if (revision !== this.revision) throw new Error('The Print snapshot revision changed.');
          return this.length;
        },
        retainRevision(revision) {
          if (revision !== this.revision) throw new Error('The Print snapshot revision changed.');
          return () => true;
        },
        async readTextRange(start, end, { revision = this.revision, signal } = {}) {
          if (revision !== this.revision) throw new Error('The Print snapshot revision changed.');
          const parts = [];
          for (let cursor = start; cursor < end;) {
            if (signal?.aborted) throw new DOMException('Print was cancelled.', 'AbortError');
            const partEnd = Math.min(end, cursor + LARGE_MARKDOWN_STREAM_CHARS);
            const part = await window.desktop.readIsolatedPrintRange(snapshot.token, cursor, partEnd, revision);
            if (typeof part !== 'string' || part.length !== partEnd - cursor) {
              throw new Error('The isolated Print snapshot returned an incomplete range.');
            }
            parts.push(part);
            cursor = partEnd;
          }
          return parts.join('');
        },
        async dispose() {},
      };
      showDocument('', snapshot.name, snapshot.documentId || null, snapshot.imageBase || '', false,
        { documentStore: store, deferRender: true });
    } else if (snapshot.kind === 'content') {
      showDocument(snapshot.content, snapshot.name, snapshot.documentId || null, snapshot.imageBase || '');
    } else throw new Error('The source document returned an unsupported Print snapshot.');
    await prepareAndPrintCurrentDocument();
    const failed = elements.printStatusLabel.textContent === interfaceText('Could not open the print dialog.');
    await window.desktop.finishIsolatedPrint(failed ? 'failed' : 'printed',
      failed ? 'Could not open the print dialog.' : '');
    return !failed;
  } catch (error) {
    try { await window.desktop.finishIsolatedPrint('failed', error?.message || 'Print preparation failed.'); }
    catch { /* The main process may already have closed this failed renderer. */ }
    return false;
  } finally {
    activeIsolatedPrintSnapshot = null;
    for (const url of activeIsolatedPrintImageUrls) URL.revokeObjectURL(url);
    activeIsolatedPrintImageUrls = [];
    activeIsolatedPrintImageUrlByPath.clear();
  }
}

function showPrintFailure(source) {
  clearTimeout(printStatusTimer);
  elements.printStatusLabel.textContent = interfaceText(source);
  elements.printProgress.hidden = true;
  elements.cancelPrint.hidden = true;
  elements.printStatus.hidden = false;
  printStatusTimer = setTimeout(clearPrintPreparationStatus, 6000);
}

async function prepareAndPrintCurrentDocument(choice = null) {
  const draft = printableDocument();
  if (!draft?.documentStore && !draft?.content?.trim()) return;
  const draftStoreRevision = draft.documentStore
    ? (draft.storeRevision ?? draft.documentStore.revision) : null;
  const releasePrintRevision = await draft.documentStore?.retainRevision?.(draftStoreRevision);
  const draftStoreLength = draft.documentStore?.lengthAtRevision?.(draftStoreRevision);
  if (draftStoreLength > MAX_PRINT_TREE_CACHE_SOURCE_CODE_UNITS) clearPreparedPrintDocument();
  let retainPrintOutputForReader = false;
  printPreparing = true;
  printSnapshot = { ...draft, storeRevision: draftStoreRevision };
  clearTimeout(printStatusTimer);
  clearPrintPreparationStatus();
  const controller = new AbortController();
  activePrintController = controller;
  updatePrintButton();
  try {
    const partVirtualizer = choice?.kind === 'part' ? readerPrintVirtualizer(draft) : null;
    if (choice?.kind === 'part') {
      if (!partVirtualizer) throw new Error('The Reader changed before Print');
      setPrintPreparationProgress(0);
      await renderReaderPartForPrint(partVirtualizer, choice.part, controller.signal,
        (progress) => setPrintPreparationProgress(progress));
    } else if (draft.documentStore) {
      setPrintPreparationProgress(0);
      if (document.body.classList.contains('is-editing')) {
        // Store-backed editing hides the reader and its rendered revision may
        // be stale, so print directly from the current source store.
        readerPageVirtualizer?.dispose();
        readerPageVirtualizer = null;
        renderedReaderStore = null;
        elements.markdownOutput.replaceChildren();
        largeMarkdownReferences = null;
      }
      await renderLargeStoredPrintDocument(draft, controller.signal,
        (progress) => setPrintPreparationProgress(progress));
    } else if (usesBatchedMarkdown(draft.content, draft.name)) {
      setPrintPreparationProgress(0);
      await renderLargePrintDocument(draft, controller.signal, (progress) => setPrintPreparationProgress(progress));
    } else renderPrintDocument(draft);
    await waitForPrintResources(controller.signal);
    reportNativePrintPhase('resource-wait-complete');
    if (controller.signal.aborted) throw new DOMException('Print preparation was cancelled', 'AbortError');
    elements.cancelPrint.hidden = true;
    elements.printProgress.hidden = true;
    elements.printStatusLabel.textContent = interfaceText('Print document');
    if (window.desktop?.isIsolatedPrintWindow) await window.desktop.showIsolatedPrintWindow?.();
    reportNativePrintPhase('print-entry');
    if (window.desktop?.printMarkdown) {
      if (!await window.desktop.printMarkdown()) throw new Error('The system print dialog could not open.');
    } else {
      window.print();
    }
    if (choice?.kind !== 'part' && draft.documentStore && draftStoreLength <= MAX_PRINT_TREE_CACHE_SOURCE_CODE_UNITS
        && document.body.classList.contains('is-editing')
        && draft.documentStore.revision === draftStoreRevision) {
      preparedPrintDocument = { documentId: draft.documentId, store: draft.documentStore,
        revision: draftStoreRevision };
      retainPrintOutputForReader = true;
    }
    clearPrintPreparationStatus();
  } catch (error) {
    printSnapshot = null;
    if (error?.name === 'AbortError' || controller.signal.aborted) {
      clearPrintPreparationStatus();
    } else {
      elements.printStatusLabel.textContent = interfaceText('Could not open the print dialog.');
      elements.printProgress.hidden = true;
      elements.cancelPrint.hidden = true;
      elements.printStatus.hidden = false;
      printStatusTimer = setTimeout(clearPrintPreparationStatus, 6000);
    }
  } finally {
    releasePrintRevision?.();
    if (!retainPrintOutputForReader) clearPreparedPrintDocument();
    if (activePrintController === controller) activePrintController = null;
    printPreparing = false;
    updatePrintButton();
  }
}

elements.cancelPrint.addEventListener('click', () => activePrintController?.abort());

window.addEventListener('beforeprint', () => {
  // Saving a PDF prints its own batches (saveReaderAsPdf).
  if (pdfExportActive) return;
  const activePrintDocument = printSnapshot || printableDocument();
  // Store-backed Print has already rendered a revision-pinned document through
  // the bounded page worker. The legacy string renderer has no source string
  // for this snapshot; invoking it here would replace the prepared tree with
  // empty output when Chromium enters its print compositor.
  const printStore = activePrintDocument?.documentStore;
  const hasPinnedPrintOutput = printStore && elements.printDocument.childElementCount > 0
    && ((printSnapshot?.documentStore === printStore
        && printSnapshot.storeRevision === printStore.revision)
      || (preparedPrintDocument?.store === printStore
        && preparedPrintDocument.revision === printStore.revision));
  if (hasPinnedPrintOutput) return;
  renderPrintDocument(activePrintDocument);
});
window.addEventListener('afterprint', () => { if (!pdfExportActive) printSnapshot = null; });

// The editor uses the same renderer and document source as the reader.
window.markdownVisionReader = {
  resolveImage: resolveDocumentImage,
  imageMarkdownUrl(url, sourceImageBase = '') {
    if (typeof url !== 'string' || !url) return '';
    for (const [path, stagedUrl] of stagedImageUrls) if (stagedUrl === url) return path;
    if (sourceImageBase && url.startsWith(sourceImageBase)) return decodeURI(url.slice(sourceImageBase.length));
    const base = currentDocument?.imageBase;
    return base && url.startsWith(base) ? decodeURI(url.slice(base.length)) : url;
  },
  stageImagePreview(path, blob) {
    const previous = stagedImageUrls.get(path);
    if (previous) URL.revokeObjectURL(previous);
    stagedImageUrls.set(path, URL.createObjectURL(blob));
    stagedImageBlobs.set(path, blob);
  },
  clearStagedImagePreviews,
  discardStagedImagePreview,
  applyShortcutLabels,
  interfaceDirection: counterLocale === 'ar' ? 'rtl' : 'ltr',
  interfaceText,
  localizedNativeError,
  caseInsensitivePositions,
  setInterfaceLanguage,
  setLocalizedAccessibleLabel,
  setLocalizedAccessibleDescription,
  wordCountLabel: (count) => counterText('words', { count }),
  isLargeDocumentRendering: () => largeMarkdownWorker !== null,
  isOpeningDocument: () => openingDocument || currentDocument?.loading === true,
  isPartialDocument: () => currentDocument?.loading === true && currentDocument?.partial === true,
  cancelCurrentDocumentOpen: () => activeDocumentOpen?.cancel?.(),
  pauseLargeDocumentRendering(paused) {
    largeMarkdownPaused = paused;
    updateDocumentOpenStatus();
    if (!paused && resumeLargeMarkdownBatch) {
      const resume = resumeLargeMarkdownBatch;
      resumeLargeMarkdownBatch = null;
      setTimeout(resume, 0);
    }
  },
  cursorLabel: (line, column) => counterText('cursor', { line, column }),
  saveStatusLabel: (status) => counterText(status),
  getDocument: () => currentDocument ? { ...currentDocument } : null,
  // QA: a page's DOM search text against the worker's for the same page.
  async compareRenderedSearchText(pageIndex) {
    const virtualizer = readerPageVirtualizer;
    if (!virtualizer?.searchSourcePage) return null;
    const worker = await virtualizer.searchSourcePage(pageIndex, { query: 'x', locale: counterLocale, from: 0,
      allowedTags: [...allowedHtmlTags], returnText: true });
    const pin = virtualizer.pinPageIndex(pageIndex);
    try {
      await virtualizer.mountPageRange(pageIndex, pageIndex, { alignPage: pageIndex });
      const dom = readerSearchTextInfo(elements.markdownOutput.childNodes[pageIndex]).text;
      const text = worker?.fullText ?? worker?.text;
      if (typeof text !== 'string') return { pageIndex, worker: worker?.reason || 'none' };
      let at = 0;
      while (at < dom.length && dom[at] === text[at]) at += 1;
      return { pageIndex, same: dom === text, domLength: dom.length, workerLength: text.length, at,
        dom: JSON.stringify(dom.slice(Math.max(0, at - 60), at + 80)), worker: JSON.stringify(text.slice(Math.max(0, at - 60), at + 80)) };
    } finally {
      if (pin) virtualizer.releasePagePin(pin);
    }
  },
  searchState() {
    return { count: searchMatchCount, active: activeSearchMatchIndex, pending: readerSearchPending,
      progress: readerSearchProgressPercent, mismatches: renderedSearchMismatches,
      skips: readerPageVirtualizer?.searchSkips || null,
      stats: renderedSearchStats && { ...renderedSearchStats, waitMs: Math.round(renderedSearchStats.waitMs),
        domMs: Math.round(renderedSearchStats.domMs), elapsedMs: Math.round(performance.now() - renderedSearchStats.started) },
      highlighted: Boolean(window.CSS?.highlights?.get('markdown-search-active')?.size) };
  },
  fileReadStats() {
    const text = window.MarkdownVisionOpenDocumentStore?.textReadStats;
    return { ...fileReadStats, textChars: text?.chars ?? null, textReads: text?.reads ?? null };
  },
  getMarkdownSourceContext(start, end, store, revision) {
    const job = markdownContextRebuild;
    if (job?.mode === 'render' && job.store === store && job.revision === revision && !job.index.invalid) {
      const progressive = job.index.query(start, end, revision);
      if (progressive.reason !== 'index-incomplete') return progressive;
    }
    if (!readerMarkdownContextIndex || readerMarkdownContextIndex.store !== store) {
      return { safe: false, kind: 'unknown', reason: 'missing-index' };
    }
    return readerMarkdownContextIndex.query(start, end, revision);
  },
  getMarkdownSourceDependency(start, end, store, revision) {
    const job = markdownContextRebuild;
    if (job?.mode === 'render' && job.store === store && job.revision === revision && !job.index.invalid) {
      const progressive = job.index.query(start, end, revision, { dependenciesOnly: true });
      if (progressive.reason !== 'index-incomplete') return progressive;
    }
    if (!readerMarkdownContextIndex || readerMarkdownContextIndex.store !== store) {
      return { safe: false, kind: 'unknown', reason: 'missing-index' };
    }
    return readerMarkdownContextIndex.query(start, end, revision, { dependenciesOnly: true });
  },
  // Counts the document's words while it is edited; onChange gets
  // { count, approximate } when a count is complete.
  startWordCount(onChange) {
    const store = currentDocument?.documentStore;
    if (!store) return;
    if (documentWordCount?.store !== store) {
      documentWordCount?.pause();
      documentWordCount = new window.MarkdownVisionWordCount.DocumentWordCount(store, { segmenter: wordSegmenter });
    }
    documentWordCount.onChange = onChange;
    documentWordCount.start();
  },
  pauseWordCount() { documentWordCount?.pause(); },
  recordMarkdownSourceEdit(store, edit) {
    const job = markdownContextRebuild;
    const removedLength = Number.isSafeInteger(edit.removedLength) && edit.removedLength >= 0
      ? edit.removedLength : edit.removedText.length;
    const insertedLength = Number.isSafeInteger(edit.insertedLength) && edit.insertedLength >= 0
      ? edit.insertedLength : edit.insertedText.length;
    noteScanRecordEdit(store, edit, removedLength, insertedLength);
    if (documentWordCount?.store === store) documentWordCount.edit({ ...edit, removedLength, insertedLength });
    const previousEnd = edit.start + removedLength;
    const covered = job?.mode === 'render' && job.store === store && job.revision === edit.previousRevision
      && !job.index.invalid && previousEnd <= job.index.coveredThrough
      && (removedLength > 0 || edit.start < job.index.coveredThrough);
    const index = covered ? job.index : readerMarkdownContextIndex?.store === store ? readerMarkdownContextIndex : null;
    if (covered && readerMarkdownContextIndex !== index) {
      rememberMarkdownContextIndex(readerMarkdownContextIndex);
      readerMarkdownContextIndex = index;
    }
    const result = index ? index.recordEdit(edit) : false;
    const generation = referenceGenerationFor(store);
    if (generation?.revision === edit.previousRevision && result && index.complete && !index.invalid
        && index.editOverflowFrom === null && edit.structural !== true && edit.global !== true
        && !Number.isSafeInteger(edit.localUnsafeStart)) {
      generation.revision = edit.revision;
    }
    if (!result || !index.complete || index.invalid || edit.structural === true || edit.global === true
        || Number.isSafeInteger(edit.localUnsafeStart) || index.editOverflowFrom !== null
        || index.editCount >= Math.floor(index.maxEdits * 0.75)
        || markdownContextRebuild || markdownContextRebuildTimer) {
      scheduleMarkdownContextRebuild(store, { start: edit.start, previousRevision: edit.previousRevision,
        revision: edit.revision, removedLength, insertedLength });
    }
    return result;
  },
  suspendMarkdownContextRebuild() {
    markdownContextRebuildDeferred ||= Boolean(markdownContextRebuild || markdownContextRebuildTimer);
    markdownContextRebuildSuspended = true;
    cancelMarkdownContextRebuild();
  },
  resumeMarkdownContextRebuild(store) {
    markdownContextRebuildSuspended = false;
    const deferred = markdownContextRebuildDeferred;
    markdownContextRebuildDeferred = false;
    if (deferred && currentDocument?.documentStore === store) scheduleMarkdownContextRebuild(store);
  },
  checkoutMarkdownSourceRevision(store, revision) {
    cancelMarkdownContextRebuild();
    const candidates = [readerMarkdownContextIndex, ...recentMarkdownContextIndices]
      .filter((index, position, all) => index && all.indexOf(index) === position && index.store === store
        && !index.invalid && index.logicalRevisionByExternal.has(revision));
    candidates.sort((left, right) => Number(right.logicalRevisionByExternal.get(revision) === right.baseRevision)
      - Number(left.logicalRevisionByExternal.get(revision) === left.baseRevision));
    const chosen = candidates.find((index) => index.checkout(revision));
    const result = Boolean(chosen);
    if (chosen && chosen !== readerMarkdownContextIndex) {
      rememberMarkdownContextIndex(readerMarkdownContextIndex);
      recentMarkdownContextIndices = recentMarkdownContextIndices.filter((index) => index !== chosen);
      readerMarkdownContextIndex = chosen;
    }
    if (!chosen?.complete || chosen.logicalRevisionByExternal.get(revision) !== chosen.baseRevision
        || (referenceGenerationFor(store) && documentReferenceGeneration.revision !== revision)) {
      scheduleMarkdownContextRebuild(store);
    }
    return result;
  },
  isEditingDocumentBusy: () => false,
  render: (markdown) => parseMarkdown(markdown),
  highlightCode,
  renderBlocks: (markdown, renderStarts) => parseMarkdown(markdown, { describeBlocks: true, renderStarts }),
  renderBlockFragments: (markdown, documentReferences) =>
    parseMarkdown(markdown, { describeBlocks: true, asFragment: true, documentReferences }),
  openSavedDocumentStore,
  updateCurrentDocumentMetadata,
  replaceCurrentDocumentStore,
  refreshCurrentDocumentStore,
  referenceGenerationFor,
  // True when the Reader pages that hold a source range are in the DOM with
  // their content (always, for a Reader without paging).
  readerSourceRangeResident(start, end) {
    const virtualizer = readerPageVirtualizer;
    if (!virtualizer?.pagesForSourceRange) return true;
    const pages = virtualizer.pagesForSourceRange(start, end);
    return Boolean(pages && virtualizer.pageRangeResident(pages[0], pages[1]));
  },
  // Brings the Reader pages that hold a source range into the DOM.
  async mountReaderSourceRange(start, end) {
    const virtualizer = readerPageVirtualizer;
    const pages = virtualizer?.pagesForSourceRange?.(start, end);
    if (!pages) return false;
    return virtualizer.mountPageRange(pages[0], pages[1], { alignPage: pages[0] }).catch(() => false);
  },
  documentReferencesFor: (source) => {
    if (largeMarkdownReferences?.source === source) return largeMarkdownReferences.values;
    const store = currentDocument?.documentStore;
    if (store && readerMarkdownContextIndex?.store === store) {
      const references = readerMarkdownContextIndex.referencesAt(store.revision);
      if (references) return references;
    }
    return store && largeMarkdownReferences?.store === store && largeMarkdownReferences.revision === store.revision
      ? largeMarkdownReferences.values : null;
  },
  readCodeFence,
  readListItem,
  tableCellRanges,
  decodeMarkdownEntity: (entity) => markdownParser.utils.unescapeAll(entity),
  readInlineAssets,
  withoutInlineCode,
  isPrintBusy: () => printPreparing || printRequestPending,
  async createIsolatedPrintSnapshot() {
    const draft = printableDocument();
    const stagedImages = new Map([...stagedImageBlobs].filter(([, blob]) =>
      blob.size > 0 && blob.size <= MAX_STAGED_PRINT_IMAGE_BYTES));
    const stagedImageInfo = [...stagedImages].map(([path, blob]) => ({ path, size: blob.size, type: blob.type }));
    if (!draft?.documentStore) {
      const content = draft?.content || '';
      const token = crypto.randomUUID();
      const revision = ++isolatedPrintSnapshotSequence;
      isolatedPrintSnapshots.set(token, { content, revision, length: content.length, stagedImages });
      return { kind: 'store', token, length: content.length, revision,
        // Inline sources have no indexed context flag to pin. Collect context
        // in the Print Worker so large inline references and footnotes resolve.
        needsDocumentContext: true, name: draft?.name || interfaceText('Untitled.md'),
        documentId: draft?.documentId || null, imageBase: draft?.imageBase || '', stagedImages: stagedImageInfo };
    }
    const store = draft.documentStore;
    const revision = draft.storeRevision ?? store.revision;
    const release = await store.retainRevision?.(revision);
    if (typeof release !== 'function') throw new Error('The source document cannot pin a Print revision.');
    let referenceIndex = null;
    try {
      const length = store.lengthAtRevision(revision);
      const token = crypto.randomUUID();
      const context = readerMarkdownContextIndex?.store === store
        ? readerMarkdownContextIndex.contextAt(revision) : null;
      const referenceGeneration = referenceGenerationFor(store);
      const { MarkdownReferenceStorage, boundedSemanticContextJson } = window.MarkdownVisionMarkdownPageStream;
      if (referenceGeneration?.revision === revision && !referenceGeneration.disposed
          && referenceGeneration.storageName?.startsWith('markdown-vision-references-locked-') && navigator.locks) {
        referenceIndex = await MarkdownReferenceStorage.openExisting(indexedDB, referenceGeneration.storageName,
          navigator.locks).catch(() => null);
      }
      const semanticContextJson = referenceIndex && referenceGeneration.semanticContextRevision === revision
        ? referenceGeneration.semanticContextJson : boundedSemanticContextJson(context);
      isolatedPrintSnapshots.set(token, { store, revision, length, release, stagedImages, referenceIndex });
      return { kind: 'store', token, length, revision, needsDocumentContext: store.needsDocumentContext === true,
        ...(store.ownerSessionId ? { ownerSessionId: store.ownerSessionId } : {}),
        ...(semanticContextJson ? { semanticContextJson } : {}),
        ...(referenceIndex ? { hasReferenceIndex: true } : {}),
        name: draft.name || interfaceText('Untitled.md'), documentId: draft.documentId || null,
        imageBase: draft.imageBase || '', stagedImages: stagedImageInfo };
    } catch (error) {
      referenceIndex?.close();
      release();
      throw error;
    }
  },
  readIsolatedPrintRange(token, start, end, revision) {
    const snapshot = isolatedPrintSnapshots.get(token);
    if (!snapshot || snapshot.revision !== revision || !Number.isSafeInteger(start) || !Number.isSafeInteger(end)
        || start < 0 || end < start || end > snapshot.length
        || end - start > LARGE_MARKDOWN_STREAM_CHARS) {
      throw new RangeError('The isolated Print range request is invalid.');
    }
    return snapshot.store
      ? snapshot.store.readTextRange(start, end, { revision, maxChars: end - start })
      : snapshot.content.slice(start, end);
  },
  readIsolatedPrintReferences(token, revision, keys) {
    const snapshot = isolatedPrintSnapshots.get(token);
    if (snapshot?.revision !== revision || !snapshot?.referenceIndex
        || !window.MarkdownVisionMarkdownPageStream.validReferenceLookupKeys(keys)) {
      throw new RangeError('The isolated Print reference lookup is invalid.');
    }
    return snapshot.referenceIndex.readTransfer(keys);
  },
  async readIsolatedPrintImageRange(token, path, start, end) {
    const snapshot = isolatedPrintSnapshots.get(token);
    const blob = snapshot?.stagedImages?.get(path);
    if (!blob || !Number.isSafeInteger(start) || !Number.isSafeInteger(end)
        || start < 0 || end <= start || end > blob.size || end - start > 256 * 1024) {
      throw new RangeError('The isolated Print image range is invalid.');
    }
    const bytes = new Uint8Array(await blob.slice(start, end).arrayBuffer());
    let binary = '';
    for (let offset = 0; offset < bytes.length; offset += 0x8000) {
      binary += String.fromCharCode(...bytes.subarray(offset, Math.min(bytes.length, offset + 0x8000)));
    }
    return btoa(binary);
  },
  releaseIsolatedPrintSnapshot(token) {
    const snapshot = isolatedPrintSnapshots.get(token);
    if (!snapshot) return false;
    isolatedPrintSnapshots.delete(token);
    snapshot.referenceIndex?.close();
    snapshot.release?.();
    return true;
  },
  startIsolatedPrint,
  printDocument: printCurrentDocument,
  updatePrintButton,
  refreshEditorSearch(options) {
    if (!elements.searchPanel.hidden) runSearch(options);
  },
  syncPictureSourcesToTheme,
  containWideTables,
  addCodeCopyButtons,
  showDocument
};

if (window.desktop?.setNativeMenuLabels) {
  const isMac = /Mac|iPhone|iPad/i.test(`${navigator.platform} ${navigator.userAgent}`);
  const menuSources = {
    'file-menu': 'File', 'file-new': 'New', 'file-open': 'Open…',
    'file-save': 'Save', 'file-save-as': 'Save As…', 'file-print': 'Print…',
    'file-close': 'Close', 'app-menu': 'Markdown Vision', 'help-menu': 'Help',
    'app-about': isMac ? 'About Markdown Vision…' : 'About Markdown Vision',
    'app-quit': isMac ? 'Quit Markdown Vision' : 'Quit',
  };
  const labels = Object.fromEntries(Object.entries(menuSources).map(([id, source]) => [id, interfaceText(source)]));
  // The native window can load this page before its menu has been created.
  // Retry briefly so an early request does not leave the menu in English.
  const updateNativeMenu = async () => {
    for (const delay of [0, 50, 100, 200, 400, 800]) {
      if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
      try {
        await window.desktop.setNativeMenuLabels(labels);
        return;
      } catch (error) {
        if (delay === 800) console.error('Could not update native menu labels:', error);
      }
    }
  };
  void updateNativeMenu();
}

async function reportDocumentOpenError(error) {
  if (window.desktop?.reportOpenError) {
    try {
      await window.desktop.reportOpenError(error);
      return;
    } catch {
      // Fall back to the shared message if the native dialog cannot open.
    }
  }
  const message = localizedNativeError(error);
  const dialog = document.getElementById('openErrorDialog');
  setInterfaceLanguage(dialog, true);
  document.getElementById('openErrorTitle').textContent = interfaceText('Could not open document');
  const marker = '\ue000';
  const description = interfaceText(
    'The document could not be opened. Your current changes are still available. {message}', { message: marker });
  const [before, after] = description.split(marker);
  const detail = document.createElement('bdi');
  detail.lang = isKnownNativeError(error) ? counterLocale : '';
  detail.textContent = message;
  document.getElementById('openErrorMessage').replaceChildren(before, detail, after || '');
  document.getElementById('openErrorClose').textContent = interfaceText('Close');
  if (!dialog.open) dialog.showModal();
}

function duringDocumentOpen(open, deferStatus = false, returnAtHandoff = false) {
  if (openingDocument) {
    return activeDocumentOpenHandoff
      ? activeDocumentOpenHandoff.then(() => duringDocumentOpen(open, deferStatus, returnAtHandoff))
      : Promise.resolve();
  }
  // A second Open intent supersedes any background read/render even if the
  // native picker is dismissed. Otherwise its progress owner is lost while it
  // continues consuming ranges in the background.
  cancelOlderDocumentOpens(null);
  let resolveHandoff;
  const handoff = new Promise((resolve) => { resolveHandoff = resolve; });
  let handoffResolved = false;
  const settleHandoff = () => {
    if (handoffResolved) return;
    handoffResolved = true;
    resolveHandoff();
  };
  const operation = {
    cancel: null,
    cancelled: false,
    released: false,
    isCurrent: () => activeDocumentOpen === operation,
    releaseForBackground: () => {
      if (activeDocumentOpen !== operation) return;
      operation.released = true;
      openingDocument = false;
      elements.openButton.disabled = false;
      settleHandoff();
    },
  };
  activeDocumentOpen = operation;
  activeDocumentOpenHandoff = handoff;
  documentOpenOperations.add(operation);
  openingDocument = true;
  setDocumentOpenPhase('reading');
  elements.documentOpenProgress.removeAttribute('value');
  const workspace = $('#editorWorkspace');
  const editorTools = $('#editorTools');
  const buttons = [elements.openButton, $('#editorToggle'), $('#newFileButton')];
  workspace.inert = editorTools.inert = true;
  for (const button of buttons) button.disabled = true;
  let timer = null;
  let readProgress = null;
  const updateReadProgress = () => {
    if (largeMarkdownWorker || activeDocumentOpen !== operation) return;
    if (readProgress !== null) elements.documentOpenProgress.value = readProgress * DOCUMENT_READ_PROGRESS_SHARE;
    else elements.documentOpenProgress.removeAttribute('value');
  };
  const startStatus = () => {
    if (activeDocumentOpen !== operation) return;
    if (timer !== null || showOpeningDocumentStatus) return;
    timer = setTimeout(() => {
      updateReadProgress();
      showOpeningDocumentStatus = true;
      updateDocumentOpenStatus();
    }, 180);
  };
  window.__markdownVisionStartDocumentLoading = startStatus;
  const reportReadProgress = (loaded, total) => {
    if (activeDocumentOpen !== operation) return;
    if (!Number.isSafeInteger(loaded) || !Number.isSafeInteger(total) || loaded < 0 || loaded > total) return;
    readProgress = total > 0 ? loaded / total : null;
    setDocumentOpenPhase('reading');
    startStatus();
    if (showOpeningDocumentStatus) updateReadProgress();
  };
  if (!deferStatus) startStatus();
  const task = (async () => {
    try {
      await open(startStatus, reportReadProgress, operation);
    } finally {
      clearTimeout(timer);
      documentOpenOperations.delete(operation);
      if (window.__markdownVisionStartDocumentLoading === startStatus) delete window.__markdownVisionStartDocumentLoading;
      settleHandoff();
      if (activeDocumentOpen === operation) {
        activeDocumentOpen = null;
        activeDocumentOpenHandoff = null;
        openingDocument = false;
        if (currentDocument?.loading && currentDocument?.partial) {
          showOpeningDocumentStatus = true;
          setDocumentOpenPhase('partial');
          workspace.inert = editorTools.inert = true;
          elements.openButton.disabled = false;
          $('#editorToggle').disabled = true;
          $('#newFileButton').disabled = false;
        } else {
          showOpeningDocumentStatus = false;
          workspace.inert = editorTools.inert = false;
          for (const button of buttons) {
            button.disabled = button.id === 'editorToggle' && currentDocument?.loading === true;
          }
        }
        updateDocumentOpenStatus();
        document.dispatchEvent(new CustomEvent('markdownvision:documentopencomplete', {
          detail: { documentId: currentDocument?.documentId || null, loading: currentDocument?.loading === true }
        }));
      }
    }
  })();
  if (returnAtHandoff) {
    void task.catch((error) => console.error('Document open failed after handoff:', error));
    return handoff;
  }
  return task;
}

function progressivePreviewSource(markdown) {
  markdown = markdown.slice(0, 64 * 1024);
  let position = 0;
  let lastBlankBoundary = 0;
  let fenceCharacter = '';
  let fenceWidth = 0;
  let lines = 0;
  while (position < markdown.length && lines < 512) {
    const newline = markdown.indexOf('\n', position);
    const lineEnd = newline < 0 ? markdown.length : newline;
    const line = markdown.slice(position, lineEnd);
    const fence = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    const closingFence = /^ {0,3}(`+|~+)\s*$/.exec(line)?.[1];
    if (fence) {
      if (!fenceCharacter) {
        fenceCharacter = fence[0];
        fenceWidth = fence.length;
      } else if (closingFence?.[0] === fenceCharacter && closingFence.length >= fenceWidth) {
        fenceCharacter = '';
        fenceWidth = 0;
      }
    } else if (!fenceCharacter && line.trim() === '' && newline >= 0) {
      lastBlankBoundary = newline + 1;
    }
    lines += 1;
    if (newline < 0) break;
    position = newline + 1;
  }
  if (lastBlankBoundary > 0) return markdown.slice(0, lastBlankBoundary);
  const lastCompleteLine = markdown.lastIndexOf('\n');
  if (lastCompleteLine > 0) return markdown.slice(0, lastCompleteLine + 1);
  let preview = markdown.slice(0, Math.min(markdown.length, 64 * 1024));
  if (preview.length && /[\uD800-\uDBFF]/.test(preview.at(-1))) preview = preview.slice(0, -1);
  return preview;
}

function cancelOlderDocumentOpens(currentOperation) {
  for (const operation of documentOpenOperations) {
    if (operation !== currentOperation) operation.cancel?.();
  }
}

async function closeDocumentReadSessionOnce(session) {
  if (!session || typeof session !== 'object' || closedDocumentReadSessions.has(session)) return;
  closedDocumentReadSessions.add(session);
  if (typeof session.close === 'function') {
    try { await session.close(); } catch { /* Closing a finished local file is idempotent. */ }
    return;
  }
  if (typeof session.id !== 'string' || !session.id || !window.desktop?.closeDocumentReadSession) return;
  try { await window.desktop.closeDocumentReadSession(session.id); } catch { /* Closing a finished session is idempotent. */ }
}

function createBrowserFileSession(file, documentId, saveHost = null) {
  return {
    id: documentId,
    byteLength: file.size,
    chunkBytes: BROWSER_FILE_CHUNK_BYTES,
    readRange: async (offset) => {
      const end = Math.min(file.size, offset + BROWSER_FILE_CHUNK_BYTES);
      return new Uint8Array(await file.slice(offset, end).arrayBuffer());
    },
    close() {},
    ...(saveHost ? { saveHost } : {}),
  };
}

function createBrowserPagedSaveHost(documentId, initialFile) {
  const sessions = new Map();
  const supportsFilePicker = typeof window.showSaveFilePicker === 'function';
  const maxFallbackBytes = BROWSER_SAVE_FALLBACK_LIMIT_BYTES;
  let savedId = documentId; // a new document gets its id from its first save
  let currentName = initialFile.name || 'Untitled.md';
  const newId = () => window.crypto?.randomUUID?.()
    || `browser-save-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const readSession = (file) => createBrowserFileSession(file, `${savedId}:${newId()}`);
  return {
    requiresUserGesture: supportsFilePicker,
    canSaveFile(byteLength) {
      return supportsFilePicker || (Number.isSafeInteger(byteLength) && byteLength <= maxFallbackBytes);
    },
    async beginSaveAs(options = {}) {
      if ((options.documentId ?? null) !== (savedId ?? null) || !this.canSaveFile(initialFile.size)) {
        return { status: 'error', message: interfaceText('The save request could not be completed.') };
      }
      const saveId = newId();
      if (supportsFilePicker) {
        let handle;
        try {
          handle = await window.showSaveFilePicker({ suggestedName: currentName });
        } catch (error) {
          if (error?.name === 'AbortError') return { status: 'canceled' };
          throw error;
        }
        const writable = await handle.createWritable();
        sessions.set(saveId, { handle, writable, sequence: 0, writtenBytes: 0, chunks: null });
        return { status: 'ready', saveId };
      }
      sessions.set(saveId, { handle: null, writable: null, sequence: 0, writtenBytes: 0, chunks: [] });
      return { status: 'ready', saveId };
    },
    async writeSaveChunk(saveId, sequence, bytes) {
      const session = sessions.get(saveId);
      if (!session || sequence !== session.sequence || !(bytes instanceof Uint8Array)
          || !bytes.byteLength || bytes.byteLength > BROWSER_FILE_CHUNK_BYTES) return false;
      if (!session.writable && session.writtenBytes + bytes.byteLength > maxFallbackBytes) return false;
      if (session.writable) await session.writable.write(bytes);
      else session.chunks.push(bytes.slice());
      session.sequence += 1;
      session.writtenBytes += bytes.byteLength;
      return true;
    },
    async commitSave(saveId, metadata = {}) {
      const session = sessions.get(saveId);
      if (!session || metadata.chunkCount !== session.sequence || metadata.writtenBytes !== session.writtenBytes) {
        throw new Error(interfaceText('The save request could not be completed.'));
      }
      sessions.delete(saveId);
      let file;
      if (session.writable) {
        await session.writable.close();
        file = await session.handle.getFile();
      } else {
        const blob = new Blob(session.chunks, { type: 'text/markdown;charset=utf-8' });
        file = new File([blob], currentName, { type: blob.type });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = currentName;
        link.style.display = 'none';
        document.body.append(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 60_000);
        session.chunks.length = 0;
      }
      currentName = file.name;
      savedId ??= newId();
      const fileSession = readSession(file);
      fileSession.saveHost = this;
      return { status: 'saved', documentId: savedId, name: file.name, imageBase: '', fileSession };
    },
    async cancelSave(saveId) {
      const session = sessions.get(saveId);
      if (!session) return false;
      sessions.delete(saveId);
      try { await session.writable?.abort(); } catch {}
      session.chunks?.splice(0);
      return true;
    },
  };
}

// Resident budgets the document core's Governor grants the Reader. Beyond
// them, parser context and page metadata spill to IndexedDB.
const READER_SEMANTIC_CACHE_BYTES = 64 * 1024 * 1024; // per semantic family, in the parser worker
const READER_PAGE_METADATA_BYTES = 128 * 1024 * 1024; // heading and footnote assignments
// MarkdownContextIndex keeps at most this many context ranges by default.
const PAGE_INDEX_MAX_RANGES = Math.floor(32 * 1024 * 1024 / 26);

// Pages that the context pass indexes while the store is still loading. When
// the whole document is indexed, renderLargeMarkdown registers every page for
// rendering on demand instead of running a second, rendering pass.
// The page list a scan builds for the Reader. A list made for a later
// revision from a scan record (regionScanFromRecord) passes the record's
// shared storage and its derived render pages; the storage, where page
// metadata spills, is disposed when the last list or record holding it is.
function createDocumentPageIndex({ sharedStorage = null, renderPages: derivedPages = null, headingTable = null } = {}) {
  const Pages = window.MarkdownVisionMarkdownContext?.MarkdownRenderPages;
  const Storage = window.MarkdownVisionMarkdownPageStream?.MarkdownReferenceStorage;
  if (!Pages || !Storage || typeof indexedDB === 'undefined' || typeof crypto?.randomUUID !== 'function'
      || typeof IntersectionObserver !== 'function'
      || !window.MarkdownVisionReaderPageVirtualizer?.streamsAvailable?.()) return null;
  const shared = sharedStorage || {
    storage: null, holders: 0,
    open() {
      if (!this.storage) {
        const locks = navigator.locks;
        this.storage = Storage.create(indexedDB, `markdown-vision-references-${locks ? 'locked-' : ''}${crypto.randomUUID()}`, locks);
      }
      return this.storage;
    },
    hold() {
      this.holders += 1;
      let held = true;
      return () => {
        if (!held) return;
        held = false;
        this.holders -= 1;
        if (this.holders === 0) void this.storage?.then(item => item.dispose()).catch(() => {});
      };
    },
  };
  const releaseStorage = shared.hold();
  const openStorage = () => shared.open();
  // Every heading's base and short ID, for numbering a later region scan
  // (assignRegionHeadingIds). A list derived from a record is given its
  // table (false: none); a scan builds one.
  const HeadingTable = window.MarkdownVisionScanIndex?.HeadingTable;
  const buildHeadings = headingTable === null;
  let headings = buildHeadings ? (HeadingTable ? new HeadingTable() : null) : headingTable || null;
  const renderPages = derivedPages || new Pages(null, null);
  if (!derivedPages) {
    renderPages.maxBytes = READER_PAGE_METADATA_BYTES;
    renderPages.spillStorage = openStorage;
  }
  let pages = [];
  const kinds = [];
  const kindCodes = new Map();
  let rangeCount = 0;
  let starts = new Float64Array(4096);
  let ends = new Float64Array(4096);
  let codes = new Uint8Array(4096);
  let cursor = 0;
  const grow = (needed) => {
    if (needed <= starts.length) return;
    const size = Math.min(PAGE_INDEX_MAX_RANGES, Math.max(needed, starts.length * 2));
    const nextStarts = new Float64Array(size); nextStarts.set(starts); starts = nextStarts;
    const nextEnds = new Float64Array(size); nextEnds.set(ends); ends = nextEnds;
    const nextCodes = new Uint8Array(size); nextCodes.set(codes); codes = nextCodes;
  };
  return {
    renderPages,
    openStorage,
    get pages() { return pages; },
    add(message) {
      const { sourceStart: start, sourceEnd: end } = message;
      if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start !== cursor || end <= start
          || !Array.isArray(message.headingAssignments) || !renderPages.add(message)) return false;
      cursor = end;
      if (buildHeadings) headings?.appendPage(message.headingAssignments);
      const ranges = Array.isArray(message.contextRanges) ? message.contextRanges : [];
      let overflow = message.contextOverflow === true || !Array.isArray(message.contextRanges);
      const rangeOffset = rangeCount;
      if (!overflow && rangeCount + ranges.length <= PAGE_INDEX_MAX_RANGES) {
        grow(rangeCount + ranges.length);
        for (const range of ranges) {
          let code = kindCodes.get(range?.kind);
          if (code === undefined) {
            if (typeof range?.kind !== 'string' || kinds.length >= 255) { overflow = true; break; }
            code = kinds.length;
            kinds.push(range.kind);
            kindCodes.set(range.kind, code);
          }
          starts[rangeCount] = range.start;
          ends[rangeCount] = range.end;
          codes[rangeCount] = code;
          rangeCount += 1;
        }
      } else overflow = true;
      if (overflow) rangeCount = rangeOffset;
      pages.push({ start, end, anchors: Array.isArray(message.anchors) ? message.anchors : [],
        accessibility: message.accessibility || null, rangeOffset, rangeLength: rangeCount - rangeOffset, overflow,
        referenceDefinitions: Number(message.referenceDefinitions) || 0 });
      return true;
    },
    // Adds a page kept from a scan record, shifted by delta, copying its
    // ranges array to array (a page message would make an object per range).
    // Its render page comes from the derived render pages.
    addRecordPage(record, index, delta) {
      const page = record.pages[index];
      const start = page.start + delta;
      const end = page.end + delta;
      if (start !== cursor || end <= start) return false;
      cursor = end;
      let overflow = page.overflow;
      const rangeOffset = rangeCount;
      if (!overflow && rangeCount + page.rangeLength <= PAGE_INDEX_MAX_RANGES) {
        const map = record.kindMap || (record.kindMap = new Map());
        let codeFor = map.get(kindCodes);
        if (!codeFor) map.set(kindCodes, codeFor = new Int16Array(256).fill(-1));
        grow(rangeCount + page.rangeLength);
        const raw = record.raw;
        for (let offset = 0; offset < page.rangeLength; offset += 1) {
          const position = page.rangeOffset + offset;
          const oldCode = raw.codes[position];
          let code = codeFor[oldCode];
          if (code < 0) {
            const kind = raw.kinds[oldCode];
            code = kindCodes.get(kind);
            if (code === undefined) {
              if (typeof kind !== 'string' || kinds.length >= 255) { overflow = true; break; }
              code = kinds.length;
              kinds.push(kind);
              kindCodes.set(kind, code);
            }
            codeFor[oldCode] = code;
          }
          starts[rangeCount] = raw.starts[position] + delta;
          ends[rangeCount] = raw.ends[position] + delta;
          codes[rangeCount] = code;
          rangeCount += 1;
        }
      } else overflow = true;
      if (overflow) rangeCount = rangeOffset;
      pages.push({ start, end, anchors: page.anchors, accessibility: page.accessibility,
        rangeOffset, rangeLength: rangeCount - rangeOffset, overflow, referenceDefinitions: page.referenceDefinitions });
      return true;
    },
    // Hands the page list over as a scan record (see readerScanRecord), so
    // an edit can rescan only the pages it changed.
    takeRecord() {
      const record = createScanRecord(pages, starts, ends, codes, kinds);
      record.renderPages = renderPages;
      record.headingTable = headings;
      headings = null;
      record.sharedStorage = shared;
      record.release = shared.hold();
      pages = [];
      starts = ends = new Float64Array(0);
      codes = new Uint8Array(0);
      return record;
    },
    ranges(page) {
      const result = new Array(page.rangeLength);
      for (let index = 0; index < page.rangeLength; index += 1) {
        const position = page.rangeOffset + index;
        result[index] = { start: starts[position], end: ends[position], kind: kinds[codes[position]] };
      }
      return result;
    },
    // Drops the page list once the Reader holds it; render pages stay.
    release() {
      pages = [];
      starts = ends = new Float64Array(0);
      codes = new Uint8Array(0);
      headings = null;
    },
    dispose() {
      this.release();
      releaseStorage();
    },
  };
}

// The scan's page records for the Reader's current revision: what a region
// scan after an edit needs to reuse the pages it did not change. Ranges stay
// in typed arrays (raw), copied by pageIndex.addRecordPage.
function createScanRecord(pages, starts, ends, codes, kinds) {
  const pageCount = pages.length;
  const used = pageCount ? pages[pageCount - 1].rangeOffset + pages[pageCount - 1].rangeLength : 0;
  const keep = (array) => (array.length > used * 2 + 1024 ? array.slice(0, used) : array);
  starts = keep(starts);
  ends = keep(ends);
  codes = keep(codes);
  const kindIndex = (kind) => kinds.indexOf(kind);
  return {
    pages,
    raw: { starts, ends, codes, kinds },
    // True when a page holds a reference or footnote definition.
    definesSomething(index) {
      const page = pages[index];
      if (page.referenceDefinitions > 0) return true;
      const footnoteCode = kindIndex('footnote-definition');
      if (footnoteCode < 0) return false;
      for (let offset = 0; offset < page.rangeLength; offset += 1) {
        if (codes[page.rangeOffset + offset] === footnoteCode) return true;
      }
      return false;
    },
  };
}

// Collect document-wide Markdown references while the store is already
// decoding the file. One bounded page is in flight, so a slow parser applies
// backpressure instead of accumulating a second copy of the document.
function createIndexingContextCollector(byteLength, { onIndexPage = null, onIndexAbandoned = null, region = null } = {}) {
  const worker = createMarkdownWorker();
  let pending = null;
  let closed = false;
  let failure = null;
  let offset = region?.start || 0;
  let sequence = 0;
  let converged = false;
  const fail = (error) => {
    failure ||= error;
    if (!pending) return;
    const request = pending;
    pending = null;
    clearTimeout(request.timer);
    request.reject(error);
  };
  worker.onerror = (event) => fail(new Error(event.message || 'Markdown context worker failed'));
  worker.onmessageerror = () => fail(new Error('Markdown context worker response failed'));
  worker.onmessage = (event) => {
    const data = event.data;
    if (data?.type === 'error') return fail(new Error(data.message || 'Markdown context collection failed'));
    if (data?.type === 'stream-index-page') {
      if (onIndexPage?.(data) === false && onIndexAbandoned) onIndexAbandoned();
      return;
    }
    if (data?.type === 'stream-index-abandoned') return onIndexAbandoned?.(data);
    const expected = Array.isArray(pending?.type) ? pending.type.includes(data?.type) : data?.type === pending?.type;
    if (!pending || !expected || (pending.id !== null && data.id !== pending.id)) return;
    const request = pending;
    pending = null;
    clearTimeout(request.timer);
    request.resolve(data);
  };
  const send = (message, type, id = null) => new Promise((resolve, reject) => {
    if (failure) return reject(failure);
    if (closed || pending) return reject(new Error('Markdown context collector is unavailable'));
    const timer = setTimeout(() => fail(new Error('Markdown context collection timed out')), 30_000);
    pending = { type, id, resolve, reject, timer };
    try { worker.postMessage(message); } catch (error) { fail(error); }
  });
  // Indexing scans the source for the few document-wide facts instead of
  // parsing it (markdown-scan-index.js). A document the scan cannot index
  // exactly takes the full context pass when it renders.
  try {
    worker.postMessage({ type: 'stream-start', mode: onIndexPage ? 'scan' : 'collect', sourceLength: byteLength,
      sourceLengthUpperBound: true, pageChars: onIndexPage ? READER_PAGE_CHARS : LARGE_MARKDOWN_STREAM_CHARS,
      maxCarryChars: 1024 * 1024,
      ...(region ? { region } : {}),
      options: { returnContext: false, shareSemanticSnapshot: true, semanticCacheBytes: READER_SEMANTIC_CACHE_BYTES } });
  } catch (error) { worker.terminate(); throw error; }
  return {
    // A region scan that has converged takes no more source.
    get converged() { return converged; },
    get offset() { return offset; },
    async append(text, start) {
      if (start !== offset) throw new Error('Markdown context source ranges are out of order');
      for (let position = 0; position < text.length && !converged;) {
        let end = Math.min(text.length, position + LARGE_MARKDOWN_STREAM_CHARS);
        if (end < text.length && /[\uDC00-\uDFFF]/.test(text[end])) end -= 1;
        const source = text.slice(position, end);
        const id = ++sequence;
        const ack = await send({ type: 'stream-chunk', id, sourceStart: offset, source }, 'stream-ack', id);
        offset += source.length;
        position = end;
        if (ack?.converged) converged = true;
      }
    },
    async finish(length) {
      if (offset !== length) throw new Error('Markdown context source length changed');
      const result = await send({ type: 'stream-finish' }, ['stream-context-ready', 'stream-indexed', 'stream-scan-abandoned']);
      closed = true;
      worker.onmessage = worker.onerror = worker.onmessageerror = null;
      if (result.type === 'stream-scan-abandoned') {
        worker.terminate();
        return null;
      }
      if (result.type === 'stream-indexed') {
        return { worker, indexed: true, references: result.references ?? null,
          referenceStorageName: result.referenceStorageName, referenceGeneration: result.referenceGeneration ?? null,
          footnoteIds: result.footnoteIds ?? null, footnoteCount: result.footnoteCount || 0,
          aliases: result.aliases || 0, convergedAt: Number.isSafeInteger(result.converged) ? result.converged : null };
      }
      return { worker, references: result.references ?? null, needsResolution: result.needsResolution === true,
        candidateRanges: result.candidateRanges, referenceStorageName: result.referenceStorageName,
        semanticContextJson: result.semanticContextJson };
    },
    dispose() {
      if (closed) return;
      closed = true;
      fail(new Error('Markdown context collection was cancelled'));
      worker.terminate();
    },
  };
}

// Gives an edit journal its base file's identity and how to reopen it, so a
// later start can recover unsaved edits onto the unchanged file.
async function writeRecoveryMeta(buffer, store, fileSession, name) {
  const ticket = fileSession?.recoveryTicket;
  if (typeof buffer?.writeMeta !== 'function' || typeof ticket !== 'string' || !ticket || !store?.contentHash) return;
  try {
    await buffer.writeMeta({ version: 1, name: typeof name === 'string' ? name : '', ticket,
      byteLength: store.byteLength, contentHash: store.contentHash });
  } catch { /* Recovery is unavailable for this file; editing is not affected. */ }
}

async function loadOpenedDocumentIntoStore(entry, reportReadProgress, operation, onFirstContent) {
  if (window.desktop?.durableDocument && entry.fileSession?.id) {
    const api = window.desktop.durableDocument;
    const button = $('#cancelDocumentRead');
    const openToken = crypto.randomUUID();
    let collector = null;
    if (!entry.recoveredSessionId && !/\.json$/i.test(entry.name || '')) {
      try { collector = createIndexingContextCollector(entry.fileSession.byteLength); } catch { collector = null; }
    }
    let cancelled = false;
    const cancel = () => {
      cancelled = true;
      if (operation) operation.cancelled = true;
      button.disabled = true;
      collector?.dispose();
      collector = null;
      finishCurrentDocumentLoad(entry.documentId, false);
      void api.cancelOpen().catch(() => {});
    };
    button.textContent = interfaceText('Cancel');
    button.hidden = false;
    button.disabled = false;
    button.addEventListener('click', cancel, { once: true });
    if (operation) operation.cancel = cancel;
    const unsubscribe = api.onProgress(progress => {
      if (progress?.openToken === openToken) reportReadProgress(progress.loadedBytes, progress.totalBytes);
    });
    let preview = '';
    let previewShown = false;
    const unsubscribePage = api.onPage(page => {
      if (page?.openToken !== openToken) return;
      void (async () => {
        try {
          if (!cancelled && operation?.isCurrent() && typeof page?.text === 'string') {
            if (!previewShown) {
              preview += page.text.slice(0, 64 * 1024 - preview.length);
              if (preview.length >= Math.min(64 * 1024, Math.max(entry.fileSession.chunkBytes, 8 * 1024))) {
                const content = progressivePreviewSource(preview);
                if (content.trim()) {
                  previewShown = true;
                  onFirstContent?.({ ...entry, content });
                  operation.releaseForBackground();
                }
              }
            }
            if (collector && Number.isSafeInteger(page.pageId)) {
              const pageCollector = collector;
              try { await pageCollector.append(page.text, page.textStart); }
              catch {
                pageCollector.dispose();
                if (collector === pageCollector) collector = null;
              }
            }
          }
        } finally {
          if (Number.isSafeInteger(page?.pageId)) {
            try { await api.acknowledgeOpenPage(page.pageId, openToken); }
            catch { if (!cancelled && operation?.isCurrent()) void api.cancelOpen().catch(() => {}); }
          }
        }
      })().catch(() => { if (!cancelled && operation?.isCurrent()) void api.cancelOpen().catch(() => {}); });
    });
    let state;
    let collectedContext = null;
    try {
      state = entry.recoveredSessionId
        ? { id: entry.recoveredSessionId, ...await (entry.recoveredOwnerFailed
          ? api.recover(entry.recoveredSessionId, openToken)
          : api.request(entry.recoveredSessionId, 'status', {})) }
        : await api.open(entry.documentId, { streamPages: Boolean(collector), openToken });
      if (cancelled || operation?.cancelled || !operation?.isCurrent()) {
        await api.close(state.id);
        await closeDocumentReadSessionOnce(entry.fileSession);
        return null;
      }
      const request = (type, values) => api.request(state.id, type, values);
      let currentFileSession = entry.fileSession;
      const bridge = {
        retain: revision => request('retain', { revision }),
        release: leaseId => request('release', { leaseId }),
        pin: revision => request('pin', { revision }),
        unpin: leaseId => request('unpin', { leaseId }),
        read: (start, end, revision) => request('read', { start, end, revision }),
        edit: (start, end, text, revision) => request('edit', { start, end, text, revision }),
        applyEdits: (edits, revision) => request('apply-edits', { edits, revision }),
        beginEdit: (start, end, length, revision) => request('begin-edit', { start, end, length, revision }),
        beginMultiEdit: (edits, revision) => request('begin-multi-edit', { edits, revision }),
        editChunk: text => request('edit-chunk', { text }),
        finishEdit: () => request('finish-edit'),
        cancelEdit: () => request('cancel-edit'),
        checkout: (target, revision) => request('checkout', { target, revision }),
        lineToOffset: (line, revision) => request('line-to-offset', { line, revision }),
        sameSourceRange: values => request('same-source-range', values),
        offsetToLineColumn: (offset, revision) => request('offset-to-line-column', { offset, revision }),
        acceptSavedFileSession: async (fileSession) => {
          currentFileSession = fileSession;
        },
        close: async () => { await api.close(state.id); await closeDocumentReadSessionOnce(currentFileSession); },
      };
      const store = new window.MarkdownVisionRemoteDocumentStore.RemoteDocumentStore(bridge, state);
      if (collector) {
        const finishingCollector = collector;
        try { collectedContext = await finishingCollector.finish(store.length); }
        catch { finishingCollector.dispose(); }
        if (collector === finishingCollector) collector = null;
      }
      if (cancelled || operation?.cancelled || !operation?.isCurrent()) {
        collectedContext?.worker.terminate();
        await store.dispose();
        return null;
      }
      return { ...entry, content: '', documentStore: store, sourceLength: store.length, collectedContext };
    } catch (error) {
      if (state) await api.close(state.id).catch(() => {});
      await closeDocumentReadSessionOnce(entry.fileSession);
      if (previewShown) finishCurrentDocumentLoad(entry.documentId, false);
      if (cancelled || error?.name === 'AbortError') return null;
      throw error;
    } finally {
      collector?.dispose();
      unsubscribe();
      unsubscribePage();
      button.removeEventListener('click', cancel);
      if (operation?.cancel === cancel) operation.cancel = null;
      button.hidden = true;
    }
  }
  const fileSession = entry.fileSession;
  const { id, byteLength, chunkBytes } = fileSession;
  const activeSessionId = id || null;
  const readRange = countFileReads(typeof fileSession.readRange === 'function'
    ? (offset) => fileSession.readRange(offset)
    : (offset) => window.desktop.readDocumentRange(id, offset));
  const Store = window.MarkdownVisionOpenDocumentStore?.OpenDocumentStore;
  if (!Store) throw new Error(interfaceText('Markdown Vision could not read this file.'));
  const cancelButton = $('#cancelDocumentRead');
  const previewChunks = [];
  const previewSourceLimit = 64 * 1024;
  const previewSourceThreshold = Math.min(previewSourceLimit, Math.max(chunkBytes, 8 * 1024));
  let previewSourceLength = 0;
  let previewShown = false;
  let cancelled = false;
  let keepSession = false;
  let store;
  let insertTextBuffer;
  let collector = null;
  let collectedContext = null;
  let collectorPending = Promise.resolve();
  let pageIndex = null;
  const abandonPageIndex = (message = null) => {
    if (message?.reason) console.debug('Reader page index not used:', message.reason);
    pageIndex?.dispose();
    pageIndex = null;
  };
  if (!/\.json$/i.test(entry.name || '')) {
    pageIndex = createDocumentPageIndex();
    try {
      collector = createIndexingContextCollector(byteLength, pageIndex ? {
        onIndexPage: (message) => {
          if (!pageIndex || pageIndex.add(message)) return true;
          console.debug('Reader page index not used: page', message.sourceStart, 'could not be stored');
          return false;
        },
        onIndexAbandoned: abandonPageIndex,
      } : {});
    } catch { collector = null; }
  }
  const cancel = () => {
    if (cancelled) return;
    cancelled = true;
    if (operation) operation.cancelled = true;
    cancelButton.disabled = true;
    abandonPageIndex();
    collector?.dispose();
    finishCurrentDocumentLoad(entry.documentId, false);
    void store?.dispose();
  };
  cancelButton.textContent = interfaceText('Cancel');
  cancelButton.hidden = false;
  cancelButton.disabled = false;
  activeReadSessionId = activeSessionId;
  if (operation) operation.cancel = cancel;
  cancelButton.addEventListener('click', cancel, { once: true });
  try {
    const InsertBuffer = window.MarkdownVisionIndexedDbInsertBuffer?.IndexedDbInsertBuffer;
    if (entry.recovery) {
      // The storage of the session being recovered, with its journal.
      insertTextBuffer = entry.recovery.buffer;
    } else if (InsertBuffer) {
      try {
        void InsertBuffer.removeAbandoned().catch(() => {});
        insertTextBuffer = await InsertBuffer.create();
      } catch {
        // A local source can still open when persistent insertion storage is unavailable.
      }
    }
    if (cancelled || operation?.cancelled || !operation?.isCurrent()) return null;
    store = Store.open({
      byteLength,
      chunkBytes,
      contentHashAlgorithm: fileSession.contentHashAlgorithm,
      readRange,
      hostSessionId: typeof fileSession.readRange !== 'function' ? id : null,
      closeSession: () => closeDocumentReadSessionOnce(fileSession),
      ...(typeof fileSession.readRange !== 'function' && typeof window.desktop.setDocumentEncoding === 'function'
        ? { setDocumentEncoding: (encoding) => window.desktop.setDocumentEncoding(entry.documentId, encoding) } : {}),
    }, {
      cacheBytes: 8 * 1024 * 1024,
      insertTextBuffer,
      onProgress: ({ loadedBytes, totalBytes }) => reportReadProgress(loadedBytes, totalBytes),
      onPage: ({ text, textStart }) => {
        if (!previewShown && operation?.isCurrent()) {
          const remaining = previewSourceLimit - previewSourceLength;
          const part = text.slice(0, remaining);
          if (part) {
            previewChunks.push(part);
            previewSourceLength += part.length;
          }
          if (previewSourceLength >= previewSourceThreshold && previewSourceLength) {
            const previewContent = progressivePreviewSource(previewChunks.join(''));
            if (previewContent.trim()) {
              previewShown = true;
              onFirstContent?.({ ...entry, content: previewContent });
              operation.releaseForBackground();
            }
          }
        }
        if (collector) {
          // Allow the next bounded read to overlap this parse, while waiting
          // before a third page can accumulate in memory.
          const previous = collectorPending;
          collectorPending = previous.then(() => collector?.append(text, textStart)).catch(() => {
            collector?.dispose();
            collector = null;
          });
          return previous;
        }
      },
    });
    await store.ready;
    await collectorPending;
    if (cancelled || operation?.cancelled || !operation?.isCurrent()) return null;
    let savedRevision;
    if (entry.recovery) {
      const { meta, records } = entry.recovery;
      if (!meta?.contentHash || meta.contentHash !== store.contentHash || meta.byteLength !== store.byteLength) {
        // The journal cannot apply to this file any more.
        entry.recovery.buffer.preserve = false;
        throw new Error(interfaceText('The unsaved changes could not be recovered because the file changed after they were made.'));
      }
      try { await store.replayJournal(records); }
      catch {
        entry.recovery.buffer.preserve = false;
        throw new Error(interfaceText('The unsaved changes could not be recovered.'));
      }
      entry.recovery.buffer.preserve = false;
      // Revision 0 is the file on disk, so the recovered edits show as unsaved.
      savedRevision = 0;
      // The scan described the file on disk; the Reader scans the recovered
      // revision from the store.
      collector?.dispose();
      collector = null;
      abandonPageIndex();
    }
    await writeRecoveryMeta(insertTextBuffer, store, fileSession, entry.name);
    if (collector) {
      try { collectedContext = await collector.finish(store.length); }
      catch { collector.dispose(); }
    } else collector?.dispose();
    collector = null;
    if (collectedContext?.indexed) {
      // The worker has handed over its context. Without the page index the
      // Reader needs a full context pass of its own.
      if (pageIndex) collectedContext.pageIndex = pageIndex;
      else {
        collectedContext.worker.terminate();
        collectedContext = null;
      }
    } else {
      // The scan could not index this revision; the render pass need not
      // try it again.
      if (pageIndex) store.scanIndexAbandonedRevision = store.revision;
      abandonPageIndex();
    }
    pageIndex = null;
    if (cancelled || operation?.cancelled || !operation?.isCurrent()) {
      collectedContext?.pageIndex?.dispose();
      collectedContext?.worker.terminate();
      return null;
    }
    reportReadProgress(byteLength, byteLength);
    keepSession = true;
    return { ...entry, content: '', documentStore: store, sourceLength: store.length, collectedContext,
      ...(savedRevision !== undefined ? { savedRevision, needsDocumentContext: store.needsDocumentContext } : {}) };
  } catch (error) {
    if (cancelled || error?.name === 'AbortError') return null;
    if (previewShown) finishCurrentDocumentLoad(entry.documentId, false);
    throw error;
  } finally {
    collector?.dispose();
    abandonPageIndex();
    cancelButton.removeEventListener('click', cancel);
    if (activeReadSessionId === activeSessionId) {
      activeReadSessionId = null;
      cancelButton.hidden = true;
      cancelButton.disabled = false;
    }
    if (operation && operation.cancel === cancel) operation.cancel = null;
    if (!keepSession) {
      if (store) await store.dispose();
      else {
        await insertTextBuffer?.dispose();
        await closeDocumentReadSessionOnce(entry.fileSession);
      }
    }
  }
}

async function openSavedDocumentStore(fileSession, documentId, options = {}) {
  const Store = window.MarkdownVisionOpenDocumentStore?.OpenDocumentStore;
  if (!Store || !fileSession || typeof fileSession.id !== 'string' || !fileSession.id
      || !Number.isSafeInteger(fileSession.byteLength) || fileSession.byteLength < 0
      || !Number.isSafeInteger(fileSession.chunkBytes) || fileSession.chunkBytes < 1
      || fileSession.chunkBytes > 1024 * 1024 || typeof documentId !== 'string' || !documentId) {
    throw new Error(interfaceText('Markdown Vision could not read this file.'));
  }
  const sessionId = fileSession.id;
  let insertTextBuffer;
  const InsertBuffer = window.MarkdownVisionIndexedDbInsertBuffer?.IndexedDbInsertBuffer;
  if (InsertBuffer) {
    try {
      void InsertBuffer.removeAbandoned().catch(() => {});
      insertTextBuffer = await InsertBuffer.create();
    } catch (error) {
      if (options.requirePersistentInserts) throw error;
    }
  } else if (options.requirePersistentInserts) {
    throw new Error('Persistent insertion storage is unavailable');
  }
  let store;
  try {
    store = Store.open({
      byteLength: fileSession.byteLength,
      chunkBytes: fileSession.chunkBytes,
      contentHashAlgorithm: fileSession.contentHashAlgorithm,
      readRange: countFileReads(typeof fileSession.readRange === 'function'
        ? (offset) => fileSession.readRange(offset)
        : (offset) => window.desktop.readDocumentRange(sessionId, offset)),
      hostSessionId: typeof fileSession.readRange !== 'function' ? sessionId : null,
      closeSession: () => closeDocumentReadSessionOnce(fileSession),
      ...(typeof fileSession.readRange !== 'function' && typeof window.desktop?.setDocumentEncoding === 'function'
        ? { setDocumentEncoding: (encoding) => window.desktop.setDocumentEncoding(documentId, encoding) } : {}),
    }, { cacheBytes: 8 * 1024 * 1024, insertTextBuffer, onProgress: options.onProgress,
      savedIndex: fileSession.committedIndexEligible === true ? options.savedIndex : null,
      savedContentHash: fileSession.committedIndexEligible === true ? fileSession.contentHash : null });
  } catch (error) {
    await insertTextBuffer?.dispose();
    throw error;
  }
  try {
    await store.ready;
    await writeRecoveryMeta(insertTextBuffer, store, fileSession,
      options.name || (currentDocument?.documentId === documentId ? currentDocument.name : ''));
    return store;
  } catch (error) {
    await store.dispose();
    throw error;
  }
}

function updateCurrentDocumentMetadata(documentId, metadata = {}) {
  if (!currentDocument || currentDocument.documentId !== documentId || !currentDocument.documentStore) return false;
  // A new document's first save gives it an id.
  if (!documentId && metadata.documentId) currentDocument.documentId = metadata.documentId;
  if (typeof metadata.name === 'string' && metadata.name) currentDocument.name = metadata.name;
  if (typeof metadata.imageBase === 'string') currentDocument.imageBase = metadata.imageBase;
  elements.fileName.textContent = currentDocument.name;
  document.title = currentDocument.name;
  return true;
}

function replaceCurrentDocumentStore(documentId, store, metadata = {}) {
  if (!currentDocument || currentDocument.documentId !== documentId || !currentDocument.documentStore
      || !store || !Number.isSafeInteger(store.length)) return false;
  const previous = currentDocument.documentStore;
  const rebuildReferences = Boolean(referenceGenerationFor(previous));
  if (rebuildReferences) releaseDocumentReferenceGeneration();
  const rebuildPending = Boolean(markdownContextRebuild || markdownContextRebuildTimer || markdownContextRebuildDeferred);
  cancelMarkdownContextRebuild();
  recentMarkdownContextIndices = []; sweepScanContextIndices();
  let contextRebound = false;
  if (readerMarkdownContextIndex?.store === previous) {
    contextRebound = readerMarkdownContextIndex.rebind(previous, store);
  }
  currentDocument.documentStore = store;
  if (documentWordCount?.store === previous) documentWordCount.rebind(store, metadata.savedRevision);
  // The saved file holds exactly the saved revision, so the Reader's page
  // record carries over: the next refresh rescans only what changed since
  // the Reader last rendered, instead of the whole document.
  const record = readerScanRecord;
  if (record?.store === previous) {
    const span = Number.isSafeInteger(metadata.savedRevision) && store.revision === 0
      ? record.spans.get(metadata.savedRevision) : undefined;
    if (span !== undefined) {
      record.store = store;
      record.spans = new Map([[0, span]]);
    } else setReaderScanRecord(null);
  }
  if (rebuildReferences || rebuildPending || !contextRebound || readerMarkdownContextIndex?.invalid) {
    scheduleMarkdownContextRebuild(store);
  }
  currentDocument.sourceLength = store.length;
  currentDocument.needsDocumentContext = store.needsDocumentContext;
  currentDocument.content = '';
  if (typeof metadata.name === 'string' && metadata.name) currentDocument.name = metadata.name;
  if (typeof metadata.imageBase === 'string') currentDocument.imageBase = metadata.imageBase;
  currentDocument.loading = false;
  currentDocument.partial = false;
  currentDocument.batched = true;
  elements.fileName.textContent = currentDocument.name;
  document.title = currentDocument.name;
  if (previous !== store) void previous.dispose();
  updateDocumentSearchAvailability();
  updatePrintButton();
  return true;
}

async function refreshCurrentDocumentStore(documentId) {
  if (!currentDocument || currentDocument.documentId !== documentId || !currentDocument.documentStore) return false;
  const store = currentDocument.documentStore;
  if (renderedReaderStore?.store === store && renderedReaderStore.revision === store.revision) {
    runSearchAfterRender({ scroll: false });
    return true;
  }
  const previousRender = renderedReaderStore;
  const view = readerPageVirtualizer;
  const revision = store.revision;
  if (previousRender?.store === store && view?.rebindIdenticalSource && typeof store.sameSourceRange === 'function') {
    let identical = false;
    try {
      const length = store.length;
      identical = length === store.lengthAtRevision(previousRender.revision)
        && await store.sameSourceRange(previousRender.revision, 0, revision, 0, length);
    } catch { /* An unavailable old revision requires ordinary rendering. */ }
    if (currentDocument?.documentId !== documentId || currentDocument.documentStore !== store || store.revision !== revision
        || renderedReaderStore !== previousRender || readerPageVirtualizer !== view) return false;
    if (identical && view.rebindIdenticalSource(revision)) {
      view.sourceChanged?.();
      const generation = referenceGenerationFor(store);
      if (generation?.revision === previousRender.revision) generation.revision = revision;
      previousRender.revision = revision;
      clearSearchHighlights();
      updateDocumentSearchAvailability();
      updatePrintButton();
      if (elements.searchInput.value.trim()) runSearchAfterRender({ scroll: false });
      document.dispatchEvent(new CustomEvent('markdownvision:largedocumentrendered', {
        detail: { reusedIdenticalSource: true },
      }));
      return true;
    }
  }
  const printCacheMatch = Boolean(preparedPrintDocument
    && preparedPrintDocument.documentId === documentId
    && preparedPrintDocument.store === currentDocument.documentStore
    && preparedPrintDocument.revision === currentDocument.documentStore.revision);
  if (printCacheMatch) {
    readerPageVirtualizer?.dispose();
    readerPageVirtualizer = null;
    const readerFragment = document.createDocumentFragment();
    while (elements.printDocument.firstChild) readerFragment.append(elements.printDocument.firstChild);
    elements.markdownOutput.replaceChildren(readerFragment);
    renderedReaderStore = { store, revision: store.revision };
    preparedPrintDocument = null;
    renderedForPrint = null;
    restoreSectionReaderState(elements.markdownOutput);
    syncPictureSourcesToTheme(elements.markdownOutput);
    addCodeCopyButtons(elements.markdownOutput);
    containWideTables(elements.markdownOutput);
    readerPageVirtualizer = createReaderPageVirtualizer(store, store.revision);
    readerPageVirtualizer?.registerExisting();
    readerPageVirtualizer?.markComplete();
    updateDocumentSearchAvailability();
    updatePrintButton();
    if (elements.searchInput.value.trim()) runSearchAfterRender();
    document.dispatchEvent(new CustomEvent('markdownvision:largedocumentrendered', {
      detail: { reusedPreparedPrintDocument: true },
    }));
    return true;
  }
  stopLargeMarkdownRender();
  clearSearchHighlights();
  currentDocument.loading = true;
  currentDocument.partial = true;
  currentDocument.preview = false;
  $('#editorWorkspace').inert = $('#editorTools').inert = false;
  const rendered = await renderLargeMarkdown('', {
    documentStore: currentDocument.documentStore,
    sourceReadComplete: true,
    documentNeedsContext: currentDocument.documentStore.needsDocumentContext,
    keepStoreOnFailure: true,
  });
  return rendered && currentDocument?.documentId === documentId && currentDocument.loading !== true;
}

async function loadOpenedDocument(entry, reportReadProgress, operation, onFirstContent) {
  if (!entry?.fileSession) return entry;
  return loadOpenedDocumentIntoStore(entry, reportReadProgress, operation, onFirstContent);
}

async function openDocumentEntry(entry, reportReadProgress, operation, { discardConfirmed = false } = {}) {
  if (!entry) return;
  try {
    if (!discardConfirmed && window.markdownVisionReader.hasUnsavedChanges?.()) {
      const discard = window.desktop?.confirmDiscard
        ? await window.desktop.confirmDiscard('open')
        : window.confirm(interfaceText('Discard your unsaved changes and open another document?'));
      if (!discard) {
        await closeDocumentReadSessionOnce(entry.fileSession);
        return;
      }
    }
    // Every accepted file path (picker, OS association, startup queue) returns
    // to Reader before progressive loading begins. A dismissed picker never
    // reaches here, so Edit remains active in that case.
    await window.markdownVisionReader.waitForPendingEdits?.();
    window.markdownVisionReader.returnToReader?.();
    if (entry.fileSession) cancelOlderDocumentOpens(operation);
    const opened = await loadOpenedDocument(entry, reportReadProgress, operation, (preview) => {
      if (!operation?.isCurrent()) return;
      showDocument(preview.content, preview.name, preview.documentId, preview.imageBase, false, {
        loading: true,
        partial: true,
        preview: true,
        partialContent: preview.content,
      });
    });
    if (!opened || operation?.cancelled) {
      opened?.collectedContext?.worker.terminate();
      return;
    }
    const hasReadSession = Boolean(opened.fileSession);
    const renderComplete = showDocument(opened.content ?? '', opened.name, opened.documentId, opened.imageBase, false,
      hasReadSession ? { loading: true, partial: true, preview: false,
        documentStore: opened.documentStore || null,
        savedRevision: opened.savedRevision,
        saveHost: opened.fileSession?.saveHost || null,
        sourceReadComplete: true,
        documentNeedsContext: opened.needsDocumentContext,
        collectedContext: opened.collectedContext,
        disposeStoreOnCancel: Boolean(opened.documentStore),
        onFirstBatch: () => operation?.releaseForBackground() } : {});
    if (renderComplete === false) {
      opened.collectedContext?.worker.terminate();
      await opened.documentStore?.dispose();
      return;
    }
    const cancelRender = () => {
      operation.cancelled = true;
      stopLargeMarkdownRender();
      finishCurrentDocumentLoad(opened.documentId, false);
      void opened.documentStore?.dispose();
      if (currentDocument?.documentStore === opened.documentStore) delete currentDocument.documentStore;
    };
    if (hasReadSession && operation) operation.cancel = cancelRender;
    const rendered = await renderComplete;
    if (operation?.cancel === cancelRender) operation.cancel = null;
    if (rendered && !operation?.cancelled) finishCurrentDocumentLoad(opened.documentId, true);
  } catch (error) {
    await closeDocumentReadSessionOnce(entry.fileSession);
    throw error;
  }
}

async function openPicker() {
  if (openingDocument || window.markdownVisionReader.isSaving?.() || window.markdownVisionReader.isPrintBusy?.()) return;
  if (window.markdownVisionReader.hasUnsavedChanges?.()) {
    try {
      const discard = window.desktop?.confirmDiscard
        ? await window.desktop.confirmDiscard('open')
        : window.confirm(interfaceText('Discard your unsaved changes and open another document?'));
      if (!discard) return;
    } catch {
      return;
    }
  }
  if (!window.desktop?.openMarkdownFile) {
    elements.fileInput.click();
    return;
  }
  await duringDocumentOpen(async (startStatus, reportReadProgress, operation) => {
    try {
      const entry = await window.desktop.openMarkdownFile({
        open: interfaceText('Open Markdown file'),
        markdown: interfaceText('Markdown files'),
        text: interfaceText('Text files'),
      }, startStatus);
      if (!entry) return;
      await openDocumentEntry(entry, reportReadProgress, operation, { discardConfirmed: true });
    } catch (error) {
      if (!operation.cancelled && operation.isCurrent()) await reportDocumentOpenError(error);
    }
  }, window.desktop.deferOpenStatus === true);
}

elements.openButton.addEventListener('click', openPicker);
elements.printButton.addEventListener('click', printCurrentDocument);
window.__markdownVisionDispatchMenuCommand = (command) => {
  if (command === 'about') {
    document.querySelector('.about-menu').open = true;
    return;
  }
  if (command === 'close' || command === 'quit') {
    void window.__markdownVisionRequestClose?.(command === 'quit');
    return;
  }
  if (command === 'open' || command === 'print') {
    document.querySelector(command === 'open' ? '#openButton' : '#printButton')?.click();
    return;
  }
  const shortcuts = {
    new: { key: 'n' },
    save: { key: 's' },
    saveAs: { key: 's', shiftKey: true }
  };
  const shortcut = shortcuts[command];
  if (shortcut) {
    const isMac = /Mac/i.test(navigator.userAgentData?.platform || navigator.platform);
    document.dispatchEvent(new KeyboardEvent('keydown', {
      ...shortcut,
      bubbles: true,
      cancelable: true,
      metaKey: isMac,
      ctrlKey: !isMac
    }));
  }
};
elements.searchButton.addEventListener('click', () => {
  if (elements.searchPanel.hidden) openSearchPanel();
  else closeSearchPanel();
});
elements.closeSearch.addEventListener('click', closeSearchPanel);
elements.searchInput.addEventListener('input', runSearch);
elements.searchInput.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    event.preventDefault();
    closeSearchPanel();
    elements.searchButton.focus();
    return;
  }
  if (event.key === 'Enter') {
    event.preventDefault();
    moveSearchMatch(event.shiftKey ? -1 : 1);
  }
});
elements.previousSearchMatch.addEventListener('click', () => moveSearchMatch(-1));
elements.nextSearchMatch.addEventListener('click', () => moveSearchMatch(1));
elements.fileInput.addEventListener('change', async () => {
  const file = elements.fileInput.files[0];
  if (!file) return;
  try {
    const documentId = window.crypto?.randomUUID?.()
      || `browser-file-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const saveHost = createBrowserPagedSaveHost(documentId, file);
    const fileSession = createBrowserFileSession(file, documentId, saveHost);
    await duringDocumentOpen(async (_startStatus, reportReadProgress, operation) => {
      try {
        await openDocumentEntry({ name: file.name, documentId, imageBase: '', fileSession },
          reportReadProgress, operation, { discardConfirmed: true });
      } catch (error) {
        if (!operation.cancelled && operation.isCurrent()) await reportDocumentOpenError(error);
      }
    });
  } catch (error) {
    await reportDocumentOpenError(error);
  } finally {
    // Clearing the input also lets the user retry the same file after an error.
    elements.fileInput.value = '';
  }
});

elements.themeButton.addEventListener('click', () => {
  preferences.theme = preferences.theme === 'light' ? 'dark' : 'light';
  applyPreferences(); savePreferences();
});
elements.settingsButton.addEventListener('click', () => {
  elements.settingsPanel.hidden = !elements.settingsPanel.hidden;
  elements.settingsButton.setAttribute('aria-expanded', String(!elements.settingsPanel.hidden));
  if (!elements.settingsPanel.hidden) {
    elements.searchPanel.hidden = true;
    elements.searchButton.setAttribute('aria-expanded', 'false');
    void loadSystemFonts().then(updateAllFontSuggestions);
  }
  else closeFontSuggestions();
});
elements.closeSettings.addEventListener('click', () => {
  elements.settingsPanel.hidden = true;
  elements.settingsButton.setAttribute('aria-expanded', 'false');
  closeFontSuggestions();
});
document.addEventListener('click', (event) => {
  if (!elements.settingsPanel.hidden && !elements.settingsPanel.contains(event.target) && !elements.settingsButton.contains(event.target)) {
    elements.settingsPanel.hidden = true;
    elements.settingsButton.setAttribute('aria-expanded', 'false');
    closeFontSuggestions();
  }
  if (!elements.searchPanel.hidden && !elements.searchPanel.contains(event.target) && !elements.searchButton.contains(event.target)) {
    elements.searchPanel.hidden = true;
    elements.searchButton.setAttribute('aria-expanded', 'false');
  }
});

function bindFontPicker(picker) {
  picker.input.addEventListener('input', () => {
    preferences[picker.preference] = picker.input.value.trim();
    updateFontSuggestions(picker);
    applyFontStyle(picker.preference);
    savePreferences();
  });
  picker.input.addEventListener('focus', () => {
    const initialValue = picker.input.value;
    void loadSystemFonts().then(() => {
      if (document.activeElement === picker.input && picker.input.value === initialValue) updateFontSuggestions(picker, '');
    });
  });
  picker.input.addEventListener('keydown', (event) => {
    const state = fontSuggestionStates.get(picker.key);
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      moveFontSuggestion(picker, event.key === 'ArrowDown' ? 1 : -1);
      return;
    }
    if (event.key === 'Enter' && state.open && state.activeIndex >= 0) {
      event.preventDefault();
      applySelectedFont(picker, state.items[state.activeIndex]);
      return;
    }
    if (event.key === 'Escape' && state.open) {
      event.preventDefault();
      closeFontSuggestions(picker);
    }
  });
  picker.suggestions.addEventListener('mousedown', (event) => {
    event.preventDefault();
  });
  picker.suggestions.addEventListener('click', (event) => {
    const option = event.target.closest('.font-suggestion');
    if (!option) return;
    applySelectedFont(picker, option.dataset.font || '');
  });
}

fontPickers.forEach(bindFontPicker);
elements.fontSize.addEventListener('input', () => { preferences.size = elements.fontSize.value; applyPreferences(); savePreferences(); });
elements.lineHeight.addEventListener('input', () => { preferences.line = elements.lineHeight.value; applyPreferences(); savePreferences(); });
elements.readingWidth.addEventListener('input', () => { preferences.width = elements.readingWidth.value; applyPreferences(); savePreferences(); });
elements.readingWidth.addEventListener('change', () => { void fitReadingWindow(); });
for (const [automatic, slider, key] of [
  [elements.autoFontSize, elements.fontSize, 'size'],
  [elements.autoReadingWidth, elements.readingWidth, 'width']
]) {
  automatic.addEventListener('change', () => {
    preferences[key] = automatic.checked ? 'auto' : slider.value;
    applyPreferences();
    savePreferences();
    if (key === 'width' && automatic.checked) void fitReadingWindow();
  });
}
window.addEventListener('resize', updateReadingControls);

document.addEventListener('keydown', (event) => {
  if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'p') {
    event.preventDefault();
    if (!event.repeat) void printCurrentDocument();
    return;
  }
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'o') {
    event.preventDefault();
    openPicker();
    return;
  }
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f') {
    event.preventDefault();
    openSearchPanel();
  }
});
document.addEventListener('click', (event) => {
  if (!(event.target instanceof Element)) return;
  if (!event.target.closest('.font-picker')) closeFontSuggestions();
});

async function loadSystemFonts() {
  if (fontLoadPromise) return fontLoadPromise;
  if (!window.desktop?.listSystemFonts) {
    fontLoadFailed = true;
    return;
  }
  fontLoadPromise = (async () => {
    const cachedFonts = readCachedFonts();
    if (cachedFonts?.length) {
      installedFonts = [...new Set(cachedFonts)].sort((a, b) => a.localeCompare(b));
      updateAllFontSuggestions();
    }
    try {
      const fonts = await window.desktop.listSystemFonts();
      if (!Array.isArray(fonts) || fonts.length === 0) {
        fontLoadFailed = !installedFonts.length;
        if (!installedFonts.length) fontPickers.forEach((picker) => { picker.status.textContent = counterText('fontName'); });
        return null;
      }
      installedFonts = [...new Set(fonts)].sort((a, b) => a.localeCompare(b));
      fontLoadFailed = false;
      updateAllFontSuggestions();
      writeCachedFonts(fonts);
      return fonts;
    } catch {
      fontLoadFailed = !installedFonts.length;
      fontPickers.forEach((picker) => { picker.status.textContent = counterText('fontName'); });
      return null;
    }
  })();
  return fontLoadPromise;
}

if (window.desktop?.onOpenDocument) {
  window.desktop.onOpenDocument((entry) => {
    return duringDocumentOpen(async (_startStatus, reportReadProgress, operation) => {
      try {
        await openDocumentEntry(entry, reportReadProgress, operation);
      } catch (error) {
        if (!operation.cancelled && operation.isCurrent()) await reportDocumentOpenError(error);
      }
    }, true, true);
  });
}

if (window.desktop?.onFullscreenChange) {
  window.desktop.onFullscreenChange((isFullscreen) => {
    document.body.classList.toggle('is-fullscreen', Boolean(isFullscreen));
  });
}

applyPreferences();
const preferencesReady = loadPreferences();

async function fitReadingWindow({ initial = false } = {}) {
  if (!window.desktop?.fitReadingWidth) return;
  const automatic = preferences.width === 'auto';
  if (initial && !automatic) return;

  const { maxWidth, fontSize } = getComputedStyle(elements.markdownOutput);
  const shell = elements.readerShell;
  const wasHidden = shell.hidden;
  const display = shell.style.display;
  shell.hidden = false;
  shell.style.display = 'block';
  const gutter = parseFloat(getComputedStyle(shell).getPropertyValue('--reader-fit-gutter'));
  const scrollbarSpace = window.innerWidth - shell.clientWidth;
  shell.style.display = display;
  shell.hidden = wasHidden;
  const targetWidth = parseFloat(maxWidth) + 2 * gutter + scrollbarSpace;
  if (!Number.isFinite(targetWidth) || (initial && targetWidth >= window.innerWidth)) return;

  // Keep the reading measure calculated before the window shrinks.
  const snapshot = automatic && !fittedReadingLayout
    ? { width: maxWidth, size: preferences.size === 'auto' ? fontSize : '' }
    : null;
  if (snapshot) {
    fittedReadingLayout = snapshot;
    applyPreferences();
  }
  try {
    if (await window.desktop.fitReadingWidth(Math.ceil(targetWidth * window.devicePixelRatio))) return;
  } catch {
    // The reader can still open at its original size.
  }
  if (snapshot && fittedReadingLayout === snapshot) {
    fittedReadingLayout = null;
    applyPreferences();
  }
}

let availableUpdate = null;
let linuxUpdate = null;
let linuxUpdateInProgress = false;
let linuxUpdateInstalled = false;
let updateCheckInProgress = false;
const releasePage = 'https://github.com/wmarklloyd/Markdown-Vision/releases/latest';

function versionParts(value) {
  const match = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(value);
  return match ? match.slice(1).map(Number) : null;
}

function findLinuxUpdateAsset(assets, architecture, isFedora) {
  const compatible = (assets || []).filter((item) => {
    const name = item.name.toLowerCase();
    return name.includes(`-${architecture}.`) && (isFedora
      ? name.includes('fedora') || !name.includes('ubuntu')
      : !name.includes('fedora'));
  });
  if (isFedora) return compatible.find((item) => /\.rpm$/i.test(item.name));
  return compatible.find((item) => /\.deb$/i.test(item.name))
    || (architecture === 'x86_64' ? compatible.find((item) => /\.appimage$/i.test(item.name)) : undefined);
}

async function fetchReleaseJson(url, accept) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);
  try {
    const response = await fetch(url, { signal: controller.signal, headers: { Accept: accept } });
    if (!response.ok) throw new Error('Release check failed');
    return await response.json();
  } finally {
    clearTimeout(timeout);
  }
}

async function fetchUpdateReleases(isWindowsUpdater) {
  const api = 'https://api.github.com/repos/wmarklloyd/Markdown-Vision/releases';
  try {
    const releases = await fetchReleaseJson(api + (isWindowsUpdater ? '/latest' : '?per_page=100'),
      'application/vnd.github+json');
    if (isWindowsUpdater && versionParts(releases?.tag_name || '')) return [releases];
    if (!isWindowsUpdater && Array.isArray(releases)) return releases;
    throw new Error('Unrecognized release information');
  } catch {
    // Raw GitHub files are served separately from the rate-limited release API.
    // Keep the feed in sync with SHA256SUMS.txt when publishing a stable release.
    const feed = await fetchReleaseJson(
      'https://raw.githubusercontent.com/wmarklloyd/Markdown-Vision/master/release-feed.json',
      'application/json');
    if (typeof feed?.version !== 'string' || !/^\d{1,9}\.\d{1,9}\.\d{1,9}$/.test(feed.version)
        || !feed.assets || typeof feed.assets !== 'object' || Array.isArray(feed.assets)) {
      throw new Error('Unrecognized release information');
    }
    const tag = 'v' + feed.version;
    const assets = Object.entries(feed.assets)
      .filter(([name, digest]) => /^[A-Za-z0-9._-]+$/.test(name)
        && name.includes('-' + feed.version + '-') && typeof digest === 'string' && /^[0-9a-f]{64}$/i.test(digest))
      .map(([name, digest]) => ({
        name,
        browser_download_url: 'https://github.com/wmarklloyd/Markdown-Vision/releases/download/' + tag + '/' + name,
        digest: 'sha256:' + digest.toLowerCase(),
      }));
    if (!assets.length) throw new Error('No release assets');
    return [{ tag_name: tag, assets }];
  }
}

async function checkForUpdates() {
  const latestLabel = document.getElementById('latestVersion');
  const updateLink = document.getElementById('updateLink');
  const retryButton = document.getElementById('retryUpdateCheck');
  if (linuxUpdateInstalled || updateCheckInProgress) return;
  updateCheckInProgress = true;
  const installed = versionParts(document.getElementById('installedVersion').dataset.version);
  latestLabel.textContent = interfaceText('Latest version: checking…');
  retryButton.hidden = true;
  updateLink.hidden = true;
  updateLink.href = releasePage;
  updateLink.textContent = interfaceText('Update');
  availableUpdate = null;
  linuxUpdate = null;
  try {
    const isWindowsUpdater = Boolean(window.desktop?.installUpdate);
    const releases = await fetchUpdateReleases(isWindowsUpdater);
    if (!installed) throw new Error('Unrecognized installed version');

    if (isWindowsUpdater) {
      const release = releases[0];
      const latest = versionParts(release?.tag_name || '');
      if (!latest) throw new Error('Unrecognized version');
      latestLabel.textContent = interfaceText('Latest version: {version}', { version: latest.join('.') });
      const difference = latest.findIndex((part, index) => part !== installed[index]);
      updateLink.hidden = difference < 0 || latest[difference] < installed[difference];
      if (!updateLink.hidden) {
        const version = latest.join('.');
        const architecture = await window.desktop.updateArchitecture();
        if (!['x64', 'arm64'].includes(architecture)) throw new Error('Unsupported architecture');
        const suffix = architecture === 'arm64' ? '-Windows-ARM64' : '-Intel-AMD-x64';
        const asset = release.assets?.find((item) => item.name === `Markdown-Vision-Native-Setup-${version}${suffix}.exe`);
        const digest = /^sha256:([0-9a-f]{64})$/.exec(asset?.digest || '');
        if (!digest) throw new Error('Installer verification is unavailable');
        availableUpdate = { version, digest: digest[1] };
      }
      return;
    }

    const platform = await window.desktop?.getPlatformInfo?.();
    if (!['linux', 'macos'].includes(platform?.platform)) throw new Error('Unsupported platform');
    const architecture = platform.architecture === 'x86_64' ? 'x86_64'
      : platform.architecture === 'aarch64' ? 'aarch64' : null;
    if (!architecture) throw new Error('Unsupported architecture');
    const isFedora = ['fedora', 'rhel', 'centos', 'rocky', 'almalinux'].includes(platform.distribution);
    const candidates = releases.map((release) => ({
      release,
      version: versionParts(release.tag_name || ''),
      asset: platform.platform === 'macos'
        ? release.assets?.find((item) => /\.dmg$/i.test(item.name))
        : findLinuxUpdateAsset(release.assets, architecture, isFedora),
    })).filter(({ version, asset, release }) => {
      if (!version || !asset || release.draft || release.prerelease) return false;
      const difference = version.findIndex((part, index) => part !== installed[index]);
      return difference >= 0 && version[difference] > installed[difference];
    }).sort((a, b) => {
      for (let i = 0; i < 3; i += 1) {
        if (a.version[i] !== b.version[i]) return b.version[i] - a.version[i];
      }
      return 0;
    });
    const candidate = candidates[0];
    if (!candidate) {
      latestLabel.textContent = interfaceText('Latest compatible version: {version}', { version: installed.join('.') });
      updateLink.hidden = true;
      return;
    }
    latestLabel.textContent = interfaceText('Latest compatible version: {version}', { version: candidate.version.join('.') });
    updateLink.href = candidate.asset.browser_download_url;
    const digest = /^sha256:([0-9a-f]{64})$/i.exec(candidate.asset.digest || '');
    if (platform.platform === 'linux' && (isFedora ? /\.rpm$/i : /\.deb$/i).test(candidate.asset.name)
        && digest && window.desktop?.installLinuxUpdate) {
      linuxUpdate = { version: candidate.version.join('.'), digest: digest[1] };
    }
    updateLink.textContent = interfaceText(linuxUpdate ? 'Upgrade Markdown Vision'
      : platform.platform === 'macos' ? 'Download macOS update' : 'Download Linux update');
    updateLink.hidden = false;
  } catch (error) {
    const specific = ['Unsupported architecture', 'Unsupported platform', 'Installer verification is unavailable'];
    latestLabel.textContent = interfaceText(specific.includes(error?.message) ? error.message
      : 'Release check failed');
    updateLink.hidden = false;
    retryButton.hidden = false;
  } finally {
    updateCheckInProgress = false;
  }
}

document.getElementById('retryUpdateCheck').addEventListener('click', () => void checkForUpdates());
document.querySelector('.about-menu').addEventListener('toggle', (event) => {
  if (event.currentTarget.open) setTimeout(() => void checkForUpdates(), 0);
});
document.getElementById('updateLink').addEventListener('click', async (event) => {
  if (linuxUpdate) {
    event.preventDefault();
    if (linuxUpdateInProgress || window.markdownVisionReader.isSaving?.()) return;
    linuxUpdateInProgress = true;
    const link = event.currentTarget;
    const status = document.getElementById('latestVersion');
    const update = linuxUpdate;
    link.hidden = true;
    status.textContent = interfaceText('Downloading and verifying the update. You may be asked to authenticate.');
    try {
      await window.desktop.installLinuxUpdate(update.version, update.digest);
      linuxUpdate = null;
      linuxUpdateInstalled = true;
      status.textContent = interfaceText('Update installed. Restart to use the new version.');
      document.getElementById('restartAfterUpdate').hidden = !window.desktop?.restartAfterUpdate;
    } catch (error) {
      setLocalizedErrorStatus(status, 'Update failed: {error}', error);
      link.hidden = false;
    } finally {
      linuxUpdateInProgress = false;
    }
    return;
  }
  if (!window.desktop?.installUpdate || !availableUpdate) return;
  event.preventDefault();
  if (window.markdownVisionReader.isSaving?.()) return;
  const link = event.currentTarget;
  const status = document.getElementById('latestVersion');
  link.hidden = true;
  status.textContent = interfaceText('Downloading and verifying update…');
  let started = false;
  try {
    started = await window.desktop.installUpdate(availableUpdate.version, availableUpdate.digest);
  } catch {
    // A failed native bridge request needs the same visible recovery as a
    // reported installer failure, rather than leaving the progress message up.
  }
  if (started) status.textContent = interfaceText('Installer started.');
  else {
    status.textContent = interfaceText('Could not download, verify, or start the installer. Please try again.');
    link.hidden = false;
  }
});

document.getElementById('restartAfterUpdate').addEventListener('click', async (event) => {
  if (window.markdownVisionReader.isSaving?.()) return;
  if (window.markdownVisionReader.hasUnsavedChanges?.()) {
    const discard = window.desktop?.confirmDiscard
      ? await window.desktop.confirmDiscard('quit')
      : window.confirm(interfaceText('Discard unsaved changes and restart?'));
    if (!discard) return;
  }
  const button = event.currentTarget;
  button.disabled = true;
  try {
    await window.desktop.restartAfterUpdate(window.markdownVisionReader.getDocument()?.documentId || null);
  } catch (error) {
    setLocalizedErrorStatus(document.getElementById('latestVersion'), 'Could not restart: {error}', error);
    button.disabled = false;
  }
});

async function offerMarkdownAssociationDuringSetup() {
  const invoke = window.__TAURI__?.core?.invoke;
  if (typeof invoke !== 'function') return;
  const key = 'markdown-vision-association-setup';
  try {
    if (localStorage.getItem(key)) return;
    if (await invoke('is_markdown_default')) {
      localStorage.setItem(key, 'already-default');
      return;
    }
  } catch {
    return;
  }
  const accepted = window.confirm(interfaceText('Would you like Markdown Vision to open Markdown files by default?'));
  if (!accepted) {
    try { localStorage.setItem(key, 'declined'); } catch {}
    return;
  }
  try {
    await invoke('associate_markdown');
    localStorage.setItem(key, 'accepted');
  } catch {
    window.alert(interfaceText('Could not set Markdown Vision as the default Markdown app.'));
  }
}

// Asks whether to recover the unsaved changes to a document. Resolves to
// 'recover' or 'discard'.
function askToRecover(name) {
  const dialog = $('#recoveryDialog');
  $('#recoveryDialogTitle').textContent = interfaceText('Recover unsaved changes?');
  $('#recoveryDialogMessage').textContent = interfaceText('Markdown Vision closed before your changes to {name} were saved.',
    { name: name || 'Untitled.md' });
  $('#recoveryDiscard').textContent = interfaceText('Discard changes');
  $('#recoveryRecover').textContent = interfaceText('Recover');
  return new Promise((resolve) => {
    dialog.returnValue = 'cancel';
    dialog.addEventListener('close', () => resolve(dialog.returnValue === 'discard' ? 'discard' : 'recover'), { once: true });
    dialog.addEventListener('cancel', (event) => event.preventDefault(), { once: true });
    dialog.showModal();
    $('#recoveryRecover').focus();
  });
}

// Offers to recover the unsaved edits a session left in its journal (the
// app or its renderer stopped before they were saved). The journal is
// replayed onto the file only when the file is unchanged. Returns true when
// the user chose to recover (resolves to the journal to recover, or null).
async function chooseEditRecovery() {
  const InsertBuffer = window.MarkdownVisionIndexedDbInsertBuffer?.IndexedDbInsertBuffer;
  if (!InsertBuffer?.findRecoverable || typeof window.desktop?.openRecoveryDocument !== 'function') return null;
  let candidate;
  try {
    candidate = (await InsertBuffer.findRecoverable())
      .find((item) => typeof item.meta.ticket === 'string' && item.meta.ticket);
  } catch { return null; }
  if (!candidate) return null;
  if (await askToRecover(candidate.meta.name) !== 'recover') {
    await InsertBuffer.discardRecoverable(candidate.name).catch(() => {});
    return null;
  }
  return candidate;
}

// Opens the file a chosen journal belongs to and replays it.
async function recoverEdits(candidate, reportReadProgress, operation) {
  const InsertBuffer = window.MarkdownVisionIndexedDbInsertBuffer.IndexedDbInsertBuffer;
  const adopted = await InsertBuffer.adopt(candidate.name);
  adopted.buffer.preserve = true;
  let entry = null;
  try { entry = await window.desktop.openRecoveryDocument(candidate.meta.ticket); }
  catch { entry = null; }
  if (!entry?.fileSession) {
    await adopted.buffer.dispose();
    throw new Error(interfaceText('The unsaved changes could not be recovered because the file could not be opened.'));
  }
  try {
    await openDocumentEntry({ ...entry, recovery: { ...adopted, meta: candidate.meta } }, reportReadProgress, operation,
      { discardConfirmed: true });
  } finally {
    // An open that ended before the journal was replayed keeps it.
    if (adopted.buffer.preserve) await adopted.buffer.dispose();
  }
}

window.addEventListener('load', async () => {
  try {
    if (window.desktop?.fitReadingWidth) {
      await preferencesReady;
      await fitReadingWindow({ initial: true });
    }
    if (window.desktop?.getInitialDocument) {
      const recovery = await chooseEditRecovery();
      await duringDocumentOpen(async (_startStatus, reportReadProgress, operation) => {
        try {
          if (recovery) {
            let recovered = false;
            try {
              await recoverEdits(recovery, reportReadProgress, operation);
              recovered = true;
            } catch (error) {
              if (!operation.cancelled) await reportDocumentOpenError(error);
            }
            if (recovered) {
              // A recovered document is open instead of the startup file.
              const startup = await window.desktop.getInitialDocument();
              if (startup?.fileSession) await closeDocumentReadSessionOnce(startup.fileSession);
              return;
            }
          }
          const entry = await window.desktop.getInitialDocument();
          if (entry?.rendererRecoveryOnly) {
            if (entry.hadDocument) {
              window.alert(interfaceText(rendererRecoveryNoticeSource));
            }
            await window.desktop.acknowledgeRendererRecovery?.();
          } else if (entry) {
            await openDocumentEntry(entry, reportReadProgress, operation);
          }
        } catch (error) {
          if (!operation.cancelled && operation.isCurrent()) await reportDocumentOpenError(error);
        }
      }, false, true);
    }
  } catch (error) {
    await reportDocumentOpenError(error);
  } finally {
    window.__markdownVisionProcessOpenQueue?.();
    void offerMarkdownAssociationDuringSetup();
  }
});
