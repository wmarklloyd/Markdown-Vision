//! Save as PDF for a document of any size. The page renders the document a
//! batch at a time into its print document; WebKit prints each batch to a
//! file, which is joined to the output. The output is written beside the
//! chosen path, moved there when complete, and opened.

mod join;
pub mod print;

use join::Joiner;
use serde_json::{json, Value};
use std::{collections::HashSet, path::PathBuf, sync::Mutex};
use tauri::State;

const PDF_ERROR: &str = "Could not save the PDF file.";

#[derive(Default)]
pub struct Export(Mutex<Running>);

#[derive(Default)]
struct Running {
    /// Counts exports, so that a step of one that was cancelled is dropped.
    number: u64,
    /// Absent while a step uses it.
    joiner: Option<Joiner>,
    test: bool,
}

impl Export {
    fn take(&self) -> Result<(u64, Joiner, bool), String> {
        let mut running = self.0.lock().map_err(|error| error.to_string())?;
        let joiner = running.joiner.take().ok_or(PDF_ERROR)?;
        Ok((running.number, joiner, running.test))
    }
}

fn report(error: String) -> String {
    eprintln!("Save as PDF: {error}");
    PDF_ERROR.into()
}

async fn in_background<T: Send + 'static>(work: impl FnOnce() -> Result<T, String> + Send + 'static) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(work).await.map_err(|error| error.to_string())?.map_err(report)
}

/// Asks where to save. False when the dialog was cancelled.
#[tauri::command]
pub async fn pdf_begin(export: State<'_, Export>, name: String, title: String,
    documents: State<'_, Mutex<crate::document::Documents>>) -> Result<bool, String> {
    let given = crate::document::test_path("MARKDOWN_VISION_TEST_PDF_PATH");
    let test = given.is_some();
    let target = match given {
        Some(path) => Some(path),
        None => {
            let folder = documents.lock().map_err(|error| error.to_string())?.current_directory();
            let name: String = name.chars().map(|letter| if letter == '/' || letter.is_control() { ' ' } else { letter }).collect();
            let mut dialog = rfd::AsyncFileDialog::new().set_title(title).add_filter("PDF", &["pdf"]).set_file_name(name);
            if let Some(folder) = folder { dialog = dialog.set_directory(folder); }
            dialog.save_file().await.map(|file| file.path().to_path_buf())
        }
    };
    let Some(mut target) = target else { return Ok(false) };
    if target.extension().is_none() { target.set_extension("pdf"); }
    let limit = std::env::var("MARKDOWN_VISION_TEST_PDF_PART_BYTES").ok().filter(|_| test)
        .and_then(|limit| limit.parse().ok()).unwrap_or(join::PART_LIMIT);
    let joiner = in_background(move || Joiner::begin(&target, limit)).await?;
    let mut running = export.0.lock().map_err(|error| error.to_string())?;
    running.number += 1;
    running.joiner = Some(joiner);
    running.test = test;
    Ok(true)
}

/// Prints what the page prepared, with the system's print window. Returns when
/// printing has finished or was cancelled.
#[tauri::command]
pub async fn print_document(window: tauri::WebviewWindow) -> Result<bool, String> {
    // Tests print to a file in place of the window.
    if let Some(given) = crate::document::test_path("MARKDOWN_VISION_TEST_PRINT_PATH") {
        return print::to_file(&window, &given).await.map(|()| true);
    }
    print::with_window(&window).await
}

/// Prints the batch on the page and joins it to the output.
#[tauri::command]
pub async fn pdf_batch(window: tauri::WebviewWindow, export: State<'_, Export>, placeholders: Vec<String>, listed: Vec<String>) -> Result<Value, String> {
    let (number, mut joiner, _) = export.take()?;
    let folder = tempfile::Builder::new().prefix("markdown-vision-pdf-").tempdir().map_err(|error| report(error.to_string()))?;
    let file: PathBuf = folder.path().join("batch.pdf");
    print::to_file(&window, &file).await.map_err(report)?;
    let (joiner, pages) = in_background(move || {
        let bytes = std::fs::read(&file).map_err(|error| error.to_string())?;
        drop(folder);
        let placeholders: HashSet<Vec<u8>> = placeholders.into_iter().map(String::into_bytes).collect();
        let listed: Vec<Vec<u8>> = listed.into_iter().map(String::into_bytes).collect();
        let pages = joiner.add(&bytes, &placeholders, &listed)?;
        Ok((joiner, pages))
    }).await?;
    let mut running = export.0.lock().map_err(|error| error.to_string())?;
    if running.number != number { return Err(PDF_ERROR.into()); }
    let total = joiner.pages();
    running.joiner = Some(joiner);
    Ok(json!({ "pages": pages, "totalPages": total }))
}

/// Completes the output and opens it (the first of several parts).
#[tauri::command]
pub async fn pdf_finish(export: State<'_, Export>, title: String, part_pattern: String) -> Result<Value, String> {
    let (_, joiner, test) = export.take()?;
    let pages = joiner.pages();
    let files = in_background(move || joiner.finish(&title, &part_pattern)).await?;
    if let Some(first) = files.first().filter(|_| !test) { let _ = open::that_detached(first); }
    Ok(json!({ "pages": pages, "parts": files.len() }))
}

/// Ends the export. What it had written is deleted.
#[tauri::command]
pub fn pdf_cancel(export: State<'_, Export>) -> Result<(), String> {
    let mut running = export.0.lock().map_err(|error| error.to_string())?;
    running.number += 1;
    running.joiner = None;
    Ok(())
}
