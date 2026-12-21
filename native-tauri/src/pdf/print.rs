//! Prints the page, with the system's print window or straight to a PDF
//! file. Both end when WebKit has finished with the page's print document.

use std::path::Path;

/// The margin of the page's print style sheet (`@page`).
const MARGIN_MM: f64 = 20.0;

pub async fn to_file(window: &tauri::WebviewWindow, output: &Path) -> Result<(), String> {
    match run(window, Some(output)).await? {
        Some(true) => Ok(()),
        _ => Err("The page could not be printed to a PDF file.".into()),
    }
}

/// Shows the system's print window. Returns once the page has been printed or
/// the user has cancelled; false if the window could not open.
pub async fn with_window(window: &tauri::WebviewWindow) -> Result<bool, String> {
    Ok(run(window, None).await?.is_some())
}

/// Whether the page was printed; None if printing could not start.
async fn run(window: &tauri::WebviewWindow, output: Option<&Path>) -> Result<Option<bool>, String> {
    let (sender, mut finished) = tauri::async_runtime::channel::<bool>(2);
    let output = output.map(Path::to_path_buf);
    window.with_webview(move |view| start(&view, output.as_deref(), sender)).map_err(|error| error.to_string())?;
    Ok(finished.recv().await)
}

type Sender = tauri::async_runtime::Sender<bool>;

#[cfg(target_os = "linux")]
fn start(view: &tauri::webview::PlatformWebview, output: Option<&Path>, sender: Sender) {
    use gtk::prelude::{Cast, WidgetExt};
    use std::{cell::RefCell, rc::Rc};
    use webkit2gtk::PrintOperationExt;

    let setup = gtk::PageSetup::new();
    setup.set_top_margin(MARGIN_MM, gtk::Unit::Mm);
    setup.set_bottom_margin(MARGIN_MM, gtk::Unit::Mm);
    setup.set_left_margin(MARGIN_MM, gtk::Unit::Mm);
    setup.set_right_margin(MARGIN_MM, gtk::Unit::Mm);
    let operation = webkit2gtk::PrintOperation::new(&view.inner());
    operation.set_page_setup(&setup);
    // The operation lives until it has finished. A failure is signalled
    // before the end.
    let held = Rc::new(RefCell::new(Some(operation.clone())));
    let failed = sender.clone();
    operation.connect_failed(move |_, error| {
        eprintln!("Print: {error}");
        let _ = failed.try_send(false);
    });
    let finished = sender.clone();
    let release = held.clone();
    operation.connect_finished(move |_| {
        let _ = finished.try_send(true);
        release.borrow_mut().take();
    });
    if let Some(output) = output {
        let Ok(uri) = gtk::glib::filename_to_uri(output, None) else { held.borrow_mut().take(); return };
        let settings = gtk::PrintSettings::new();
        // GTK's own "printer" for files, which it names in the user's language.
        settings.set_printer(&gtk::glib::dgettext(Some("gtk30"), "Print to File"));
        settings.set("output-uri", Some(uri.as_str()));
        settings.set("output-file-format", Some("pdf"));
        operation.set_print_settings(&settings);
        operation.print();
        return;
    }
    // The dialog runs its own loop until it closes, so it starts from GTK's
    // loop, not inside the handler that called this.
    let parent = view.inner().toplevel().and_then(|top| top.downcast::<gtk::Window>().ok());
    gtk::glib::idle_add_local_once(move || {
        if operation.run_dialog(parent.as_ref()) == webkit2gtk::PrintOperationResponse::Print { return }
        // Cancelled: nothing else is signalled.
        let _ = sender.try_send(false);
        held.borrow_mut().take();
    });
}

#[cfg(target_os = "macos")]
fn start(view: &tauri::webview::PlatformWebview, output: Option<&Path>, sender: Sender) {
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

    let path = match output.map(Path::to_str) {
        Some(None) => return,
        path => path.flatten(),
    };
    let margin = MARGIN_MM * 72.0 / 25.4;
    unsafe {
        let web_view = &*(view.inner() as *const AnyObject);
        let window = &*(view.ns_window() as *const AnyObject);
        let delegate: Retained<PrintDelegate> = msg_send![super(PrintDelegate::alloc().set_ivars(sender)), init];
        let shared: Retained<AnyObject> = msg_send![class!(NSPrintInfo), sharedPrintInfo];
        let info: Retained<AnyObject> = msg_send![&*shared, copy];
        let _: () = msg_send![&*info, setTopMargin: margin];
        let _: () = msg_send![&*info, setBottomMargin: margin];
        let _: () = msg_send![&*info, setLeftMargin: margin];
        let _: () = msg_send![&*info, setRightMargin: margin];
        if let Some(path) = path {
            let _: () = msg_send![&*info, setJobDisposition: NSPrintSaveJob];
            let options: Retained<AnyObject> = msg_send![&*info, dictionary];
            let url = NSURL::fileURLWithPath(&NSString::from_str(path));
            let _: () = msg_send![&*options, setObject: &*url, forKey: NSPrintJobSavingURL];
        }
        let operation: Retained<AnyObject> = msg_send![web_view, printOperationWithPrintInfo: &*info];
        let _: () = msg_send![&*operation, setShowsPrintPanel: path.is_none()];
        let _: () = msg_send![&*operation, setShowsProgressPanel: path.is_none()];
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
fn start(_view: &tauri::webview::PlatformWebview, _output: Option<&Path>, _sender: Sender) {}
