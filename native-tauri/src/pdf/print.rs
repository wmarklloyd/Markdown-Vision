//! Prints the page to a PDF file without a dialog: WebKit paginates its
//! print document, as it does for a printer.

use std::path::Path;

/// The margin of the page's print style sheet (`@page`).
const MARGIN_MM: f64 = 20.0;

pub async fn to_file(window: &tauri::WebviewWindow, output: &Path) -> Result<(), String> {
    let (sender, mut finished) = tauri::async_runtime::channel::<bool>(2);
    let output = output.to_path_buf();
    window.with_webview(move |view| start(&view, &output, sender)).map_err(|error| error.to_string())?;
    match finished.recv().await {
        Some(true) => Ok(()),
        _ => Err("The page could not be printed to a PDF file.".into()),
    }
}

type Sender = tauri::async_runtime::Sender<bool>;

#[cfg(target_os = "linux")]
fn start(view: &tauri::webview::PlatformWebview, output: &Path, sender: Sender) {
    use std::{cell::RefCell, rc::Rc};
    use webkit2gtk::PrintOperationExt;

    let Ok(uri) = gtk::glib::filename_to_uri(output, None) else { return };
    let settings = gtk::PrintSettings::new();
    // GTK's own "printer" for files, which it names in the user's language.
    settings.set_printer(&gtk::glib::dgettext(Some("gtk30"), "Print to File"));
    settings.set("output-uri", Some(uri.as_str()));
    settings.set("output-file-format", Some("pdf"));
    let setup = gtk::PageSetup::new();
    setup.set_top_margin(MARGIN_MM, gtk::Unit::Mm);
    setup.set_bottom_margin(MARGIN_MM, gtk::Unit::Mm);
    setup.set_left_margin(MARGIN_MM, gtk::Unit::Mm);
    setup.set_right_margin(MARGIN_MM, gtk::Unit::Mm);
    let operation = webkit2gtk::PrintOperation::new(&view.inner());
    operation.set_print_settings(&settings);
    operation.set_page_setup(&setup);
    // The operation lives until it has finished. A failure is signalled
    // before the end.
    let held = Rc::new(RefCell::new(Some(operation.clone())));
    let failed = sender.clone();
    operation.connect_failed(move |_, error| {
        eprintln!("Print to PDF: {error}");
        let _ = failed.try_send(false);
    });
    operation.connect_finished(move |_| {
        let _ = sender.try_send(true);
        held.borrow_mut().take();
    });
    operation.print();
}

#[cfg(target_os = "macos")]
fn start(view: &tauri::webview::PlatformWebview, output: &Path, sender: Sender) {
    use objc2::{class, define_class, msg_send, rc::Retained, runtime::{AnyObject, NSObject}, sel, AnyThread, DefinedClass};
    use objc2_foundation::{NSString, NSURL};
    use std::{cell::RefCell, ffi::c_void};

    #[link(name = "AppKit", kind = "framework")]
    extern "C" {
        static NSPrintSaveJob: &'static NSString;
        static NSPrintJobSavingURL: &'static NSString;
    }

    #[repr(C)]
    #[derive(Clone, Copy)]
    struct Rect([f64; 4]);
    unsafe impl objc2::Encode for Rect {
        const ENCODING: objc2::Encoding = {
            use objc2::Encoding::{Double, Struct};
            Struct("CGRect", &[Struct("CGPoint", &[Double, Double]), Struct("CGSize", &[Double, Double])])
        };
    }

    define_class!(
        #[unsafe(super(NSObject))]
        #[name = "MarkdownVisionPrintDelegate"]
        #[ivars = Sender]
        struct PrintDelegate;

        impl PrintDelegate {
            #[unsafe(method(printOperationDidRun:success:contextInfo:))]
            fn did_run(&self, _operation: &AnyObject, success: bool, _context: *mut c_void) {
                let _ = self.ivars().try_send(success);
            }
        }
    );

    // AppKit does not keep the delegate; the last one stays until the next.
    thread_local! { static DELEGATE: RefCell<Option<Retained<PrintDelegate>>> = const { RefCell::new(None) }; }

    let Some(path) = output.to_str() else { return };
    let margin = MARGIN_MM * 72.0 / 25.4;
    unsafe {
        let web_view = &*(view.inner() as *const AnyObject);
        let window = &*(view.ns_window() as *const AnyObject);
        let delegate: Retained<PrintDelegate> = msg_send![super(PrintDelegate::alloc().set_ivars(sender)), init];
        let shared: Retained<AnyObject> = msg_send![class!(NSPrintInfo), sharedPrintInfo];
        let info: Retained<AnyObject> = msg_send![&*shared, copy];
        let _: () = msg_send![&*info, setJobDisposition: NSPrintSaveJob];
        let _: () = msg_send![&*info, setTopMargin: margin];
        let _: () = msg_send![&*info, setBottomMargin: margin];
        let _: () = msg_send![&*info, setLeftMargin: margin];
        let _: () = msg_send![&*info, setRightMargin: margin];
        let options: Retained<AnyObject> = msg_send![&*info, dictionary];
        let url = NSURL::fileURLWithPath(&NSString::from_str(path));
        let _: () = msg_send![&*options, setObject: &*url, forKey: NSPrintJobSavingURL];
        let operation: Retained<AnyObject> = msg_send![web_view, printOperationWithPrintInfo: &*info];
        let _: () = msg_send![&*operation, setShowsPrintPanel: false];
        let _: () = msg_send![&*operation, setShowsProgressPanel: false];
        // WebKit's printing view has no size of its own.
        let bounds: Rect = msg_send![web_view, bounds];
        let printing: Option<Retained<AnyObject>> = msg_send![&*operation, view];
        if let Some(printing) = printing { let _: () = msg_send![&*printing, setFrame: bounds]; }
        let _: () = msg_send![&*operation, runOperationModalForWindow: window, delegate: &*delegate,
            didRunSelector: sel!(printOperationDidRun:success:contextInfo:), contextInfo: std::ptr::null_mut::<c_void>()];
        DELEGATE.with(|held| *held.borrow_mut() = Some(delegate));
    }
}

#[cfg(not(any(target_os = "linux", target_os = "macos")))]
fn start(_view: &tauri::webview::PlatformWebview, _output: &Path, _sender: Sender) {}
