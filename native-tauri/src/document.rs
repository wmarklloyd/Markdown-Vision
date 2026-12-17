use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use serde_json::{json, Value};
use std::{
    collections::{BTreeSet, HashMap, VecDeque},
    fs::{self, File},
    io::{Read, Seek, SeekFrom, Write},
    path::{Path, PathBuf},
    sync::{atomic::{AtomicBool, Ordering}, Arc, Mutex},
    time::{SystemTime, UNIX_EPOCH},
};
use tauri::{Manager, State};

const DOCUMENT_READ_BYTES: usize = 256 * 1024;
const MAX_SAFE_DOCUMENT_OFFSET: u64 = 9_007_199_254_740_991;

#[derive(Default)]
pub struct Documents {
    current: Option<OpenDocument>,
    sequence: u64,
    initial_consumed: bool,
    renderer_recovery_attempted: bool,
    renderer_recovery_pending: bool,
    renderer_recovery_had_document: bool,
    pending: VecDeque<PathBuf>,
    staged_images: Vec<(String, Vec<u8>)>,
    read_sessions: HashMap<String, Arc<DocumentReadSession>>,
    read_session_sequence: u64,
    stream_saves: HashMap<String, StreamSaveSession>,
    stream_save_sequence: u64,
}

struct DocumentReadSession {
    owner: String,
    file: Mutex<File>,
    byte_length: u64,
    snapshot: FileSnapshot,
    cancelled: AtomicBool,
}

struct StreamSaveSession {
    owner: String,
    document_id: String,
    path: PathBuf,
    snapshot: FileSnapshot,
    destination: Option<PathBuf>,
    destination_snapshot: Option<FileSnapshot>,
    bom: bool,
    ending: &'static str,
    temp: tempfile::NamedTempFile,
    next_sequence: u64,
    written_bytes: u64,
}

#[derive(Clone, Debug, PartialEq, Eq)]
struct FileSnapshot {
    byte_length: u64,
    modified: SystemTime,
    #[cfg(unix)]
    device: u64,
    #[cfg(unix)]
    inode: u64,
    #[cfg(unix)]
    changed_seconds: i64,
    #[cfg(unix)]
    changed_nanoseconds: i64,
}

fn file_snapshot(metadata: &fs::Metadata) -> FileSnapshot {
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        FileSnapshot {
            byte_length: metadata.len(),
            modified: metadata.modified().unwrap_or(UNIX_EPOCH),
            device: metadata.dev(),
            inode: metadata.ino(),
            changed_seconds: metadata.ctime(),
            changed_nanoseconds: metadata.ctime_nsec(),
        }
    }
    #[cfg(not(unix))]
    {
        FileSnapshot {
            byte_length: metadata.len(),
            modified: metadata.modified().unwrap_or(UNIX_EPOCH),
        }
    }
}

fn file_session_info(documents: &mut Documents, owner: &str, path: &Path) -> Result<Value, String> {
    close_read_sessions_for_owner(documents, owner);
    documents.read_session_sequence = documents.read_session_sequence.wrapping_add(1);
    let clock = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_nanos();
    let id = format!("{:016x}{:016x}", clock as u64, documents.read_session_sequence);
    file_session_info_with_id(documents, owner, path, id)
}

fn file_session_info_with_id(documents: &mut Documents, owner: &str, path: &Path, id: String) -> Result<Value, String> {
    let file = File::open(path).map_err(|_| "Markdown Vision could not read this file.".to_string())?;
    let metadata = file.metadata().map_err(|_| "Markdown Vision could not read this file.")?;
    if !metadata.is_file() || metadata.len() > MAX_SAFE_DOCUMENT_OFFSET {
        return Err("Markdown Vision could not read this file.".into());
    }
    let snapshot = file_snapshot(&metadata);
    if documents.current.as_ref().is_some_and(|document| document.path.as_path() == path && document.snapshot != snapshot) {
        return Err("Markdown Vision could not read this file.".into());
    }
    let byte_length = metadata.len();
    let session = Arc::new(DocumentReadSession {
        owner: owner.to_owned(),
        file: Mutex::new(file),
        byte_length,
        snapshot,
        cancelled: AtomicBool::new(false),
    });
    documents.read_sessions.insert(id.clone(), session);
    Ok(json!({ "id": id, "byteLength": byte_length, "chunkBytes": DOCUMENT_READ_BYTES }))
}

fn attach_file_session(documents: &mut Documents, owner: &str, entry: &mut Value) -> Result<(), String> {
    let document_id = entry.get("documentId").and_then(Value::as_str)
        .ok_or_else(|| "Markdown Vision could not read this file.".to_string())?;
    let path = documents.current.as_ref()
        .filter(|document| document.id == document_id)
        .map(|document| document.path.clone())
        .ok_or_else(|| "Markdown Vision could not read this file.".to_string())?;
    let session = file_session_info(documents, owner, &path)?;
    let object = entry.as_object_mut().ok_or_else(|| "Markdown Vision could not read this file.".to_string())?;
    object.remove("content");
    object.insert("fileSession".into(), session);
    Ok(())
}

fn close_read_sessions_for_owner(documents: &mut Documents, owner: &str) {
    let ids: Vec<_> = documents.read_sessions.iter()
        .filter(|(_, session)| session.owner == owner)
        .map(|(id, _)| id.clone()).collect();
    for id in ids {
        if let Some(session) = documents.read_sessions.remove(&id) {
            session.cancelled.store(true, Ordering::Release);
        }
    }
    documents.stream_saves.retain(|_, session| session.owner != owner);
}

/// Prepare a single reload after the web renderer has exited. A second
/// termination before the user acknowledges the clean restart is treated as a
/// fatal repeat, so an unstable renderer cannot cause a reload loop.
pub fn prepare_renderer_recovery(documents: &mut Documents, owner: &str) -> bool {
    if documents.renderer_recovery_attempted { return false; }
    documents.renderer_recovery_attempted = true;
    documents.renderer_recovery_pending = true;
    documents.renderer_recovery_had_document = documents.current.is_some();
    documents.initial_consumed = false;
    // Invalidate file reads that were still in flight when the renderer died.
    documents.sequence = documents.sequence.wrapping_add(1);
    documents.staged_images.clear();
    close_read_sessions_for_owner(documents, owner);
    documents.current = None;
    true
}

pub fn mark_renderer_recovery_complete(documents: &mut Documents) {
    documents.renderer_recovery_attempted = false;
}

fn consume_renderer_recovery_notice(documents: &mut Documents) -> bool {
    if !documents.renderer_recovery_pending { return false; }
    documents.renderer_recovery_pending = false;
    documents.renderer_recovery_had_document = false;
    documents.initial_consumed = true;
    true
}

#[tauri::command]
pub fn acknowledge_renderer_recovery(state: State<'_, Mutex<Documents>>) -> Result<(), String> {
    let mut documents = state.lock().map_err(|error| error.to_string())?;
    mark_renderer_recovery_complete(&mut documents);
    Ok(())
}

fn close_read_session(documents: &mut Documents, owner: &str, id: &str) {
    let Some(session) = documents.read_sessions.get(id) else { return };
    if session.owner != owner { return; }
    if let Some(session) = documents.read_sessions.remove(id) {
        session.cancelled.store(true, Ordering::Release);
    }
}

fn begin_stream_save(
    documents: &mut Documents, owner: &str, document_id: &str, bom: bool, ending: &str,
) -> Result<Value, String> {
    if !matches!(ending, "\n" | "\r\n" | "\r") {
        return Err("The save request could not be completed.".into());
    }
    let current = current_for_save(documents, Some(document_id), false)?
        .ok_or_else(|| "The document is no longer open. Use Save As.".to_string())?;
    if current.bom != bom || current.ending != ending {
        return Err("Markdown Vision could not read this file.".into());
    }
    let path = current.path.clone();
    let expected = current.snapshot.clone();
    let metadata = fs::symlink_metadata(&path).map_err(|_| "The destination changed on disk. Use Save As to preserve your edits.")?;
    if metadata.file_type().is_symlink() || file_snapshot(&metadata) != expected {
        return Err("The destination changed on disk. Use Save As to preserve your edits.".into());
    }
    let parent = path.parent().ok_or("Invalid destination")?;
    let temp = tempfile::NamedTempFile::new_in(parent).map_err(|error| error.to_string())?;
    temp.as_file().set_permissions(metadata.permissions()).map_err(|error| error.to_string())?;
    documents.stream_save_sequence = documents.stream_save_sequence.wrapping_add(1);
    let save_id = format!("{}-{}", documents.stream_save_sequence, SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_nanos());
    documents.stream_saves.insert(save_id.clone(), StreamSaveSession {
        owner: owner.to_owned(), document_id: document_id.to_owned(), path, snapshot: expected,
        destination: None, destination_snapshot: None,
        bom, ending: match ending { "\r\n" => "\r\n", "\r" => "\r", _ => "\n" },
        temp, next_sequence: 0, written_bytes: 0,
    });
    Ok(json!({ "status": "ready", "saveId": save_id }))
}

fn begin_stream_save_as_to_path(
    documents: &mut Documents,
    owner: &str,
    document_id: &str,
    bom: bool,
    ending: &str,
    destination: PathBuf,
) -> Result<Value, String> {
    if !matches!(ending, "\n" | "\r\n" | "\r") {
        return Err("The save request could not be completed.".into());
    }
    let current = current_for_save(documents, Some(document_id), true)?
        .ok_or_else(|| "The document is no longer open. Use Save As.".to_string())?;
    if documents.stream_saves.values().any(|save| save.document_id == document_id) {
        return Err("The save request could not be completed.".into());
    }
    if !current.encoding_verified {
        return Err("Markdown Vision could not read this file.".into());
    }
    if current.editable && (current.bom != bom || current.ending != ending) {
        return Err("Markdown Vision could not read this file.".into());
    }
    if !current.editable && (bom || ending != "\n") {
        return Err("Markdown Vision could not read this file.".into());
    }
    let source_path = current.path.clone();
    let source_snapshot = current.snapshot.clone();
    let source_metadata = fs::symlink_metadata(&source_path)
        .map_err(|_| "The destination changed on disk. Use Save As to preserve your edits.")?;
    if source_metadata.file_type().is_symlink() || file_snapshot(&source_metadata) != source_snapshot {
        return Err("The destination changed on disk. Use Save As to preserve your edits.".into());
    }

    let destination = if destination.is_absolute() {
        destination
    } else {
        std::env::current_dir().map_err(|error| error.to_string())?.join(destination)
    };
    let parent = destination.parent().ok_or("Invalid destination")?.canonicalize()
        .map_err(|error| error.to_string())?;
    let file_name = destination.file_name().ok_or("Invalid destination")?.to_owned();
    let destination = parent.join(file_name);
    let destination_snapshot = save_destination_snapshot(&destination)?;
    if destination == source_path && destination_snapshot.as_ref() != Some(&source_snapshot) {
        return Err("The destination changed on disk. Use Save As to preserve your edits.".into());
    }
    let parent = destination.parent().ok_or("Invalid destination")?;
    let temp = tempfile::NamedTempFile::new_in(parent).map_err(|error| error.to_string())?;
    if let Some(metadata) = destination_snapshot.as_ref() {
        let destination_metadata = fs::metadata(&destination).map_err(|error| error.to_string())?;
        if file_snapshot(&destination_metadata) != *metadata {
            return Err("The destination changed on disk. Use Save As to preserve your edits.".into());
        }
        temp.as_file().set_permissions(destination_metadata.permissions()).map_err(|error| error.to_string())?;
    }

    documents.stream_save_sequence = documents.stream_save_sequence.wrapping_add(1);
    let clock = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_nanos();
    let save_id = format!("{}-{}", documents.stream_save_sequence, clock);
    documents.stream_saves.insert(save_id.clone(), StreamSaveSession {
        owner: owner.to_owned(),
        document_id: document_id.to_owned(),
        path: source_path,
        snapshot: source_snapshot,
        destination: Some(destination),
        destination_snapshot,
        bom,
        ending: match ending { "\r\n" => "\r\n", "\r" => "\r", _ => "\n" },
        temp,
        next_sequence: 0,
        written_bytes: 0,
    });
    Ok(json!({ "status": "ready", "saveId": save_id }))
}

fn save_destination_snapshot(path: &Path) -> Result<Option<FileSnapshot>, String> {
    match fs::symlink_metadata(path) {
        Ok(metadata) if metadata.file_type().is_symlink() || !metadata.is_file() =>
            Err("Invalid destination".into()),
        Ok(metadata) => Ok(Some(file_snapshot(&metadata))),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(error.to_string()),
    }
}

fn write_stream_save(
    documents: &mut Documents, owner: &str, save_id: &str, sequence: u64, bytes: &[u8],
) -> Result<(), String> {
    let session = documents.stream_saves.get_mut(save_id)
        .filter(|session| session.owner == owner)
        .ok_or_else(|| "The save request could not be completed.".to_string())?;
    if sequence != session.next_sequence || bytes.is_empty() || bytes.len() > 4 * 1024 * 1024 {
        return Err("The save request could not be completed.".into());
    }
    let written_bytes = session.written_bytes.checked_add(bytes.len() as u64)
        .filter(|length| *length <= MAX_SAFE_DOCUMENT_OFFSET)
        .ok_or_else(|| "Markdown Vision could not read this file.".to_string())?;
    session.temp.write_all(bytes).map_err(|error| error.to_string())?;
    session.written_bytes = written_bytes;
    session.next_sequence += 1;
    Ok(())
}

fn commit_stream_save(
    documents: &mut Documents, owner: &str, save_id: &str, chunk_count: u64, written_bytes: u64,
) -> Result<Value, String> {
    commit_stream_save_with_media(documents, owner, save_id, chunk_count, written_bytes, &[], &[], None)
}

fn commit_stream_save_with_media(
    documents: &mut Documents,
    owner: &str,
    save_id: &str,
    chunk_count: u64,
    written_bytes: u64,
    image_references: &[String],
    required_image_references: &[String],
    location_file: Option<&Path>,
) -> Result<Value, String> {
    let session = documents.stream_saves.remove(save_id)
        .filter(|session| session.owner == owner)
        .ok_or_else(|| "The save request could not be completed.".to_string())?;
    if session.next_sequence != chunk_count || session.written_bytes != written_bytes {
        return Err("The save request could not be completed.".into());
    }
    let save_as = session.destination.is_some();
    let current = current_for_save(documents, Some(&session.document_id), save_as)?
        .ok_or_else(|| "The document is no longer open. Use Save As.".to_string())?;
    if current.path != session.path || current.snapshot != session.snapshot || !current.encoding_verified
        || (!save_as && (current.bom != session.bom || current.ending != session.ending))
        || (save_as && current.editable && (current.bom != session.bom || current.ending != session.ending)) {
        return Err("The destination changed on disk. Use Save As to preserve your edits.".into());
    }
    let source_metadata = fs::symlink_metadata(&session.path)
        .map_err(|_| "The destination changed on disk. Use Save As to preserve your edits.")?;
    if source_metadata.file_type().is_symlink() || file_snapshot(&source_metadata) != session.snapshot {
        return Err("The destination changed on disk. Use Save As to preserve your edits.".into());
    }
    let destination = session.destination.as_ref().unwrap_or(&session.path);
    let expected_destination = if save_as {
        session.destination_snapshot.as_ref()
    } else {
        Some(&session.snapshot)
    };
    if save_destination_snapshot(destination)?.as_ref() != expected_destination {
        return Err("The destination changed on disk. Use Save As to preserve your edits.".into());
    }
    session.temp.as_file().sync_all().map_err(|error| error.to_string())?;

    let (created_images, created_assets_directory) = if save_as {
        copy_stream_save_images(documents, &session.path, destination, image_references, required_image_references)?
    } else {
        if !image_references.is_empty() || !required_image_references.is_empty() {
            return Err("The save request could not be completed.".into());
        }
        (Vec::new(), None)
    };

    let source_unchanged = fs::symlink_metadata(&session.path)
        .is_ok_and(|metadata| !metadata.file_type().is_symlink() && file_snapshot(&metadata) == session.snapshot);
    let destination_unchanged = save_destination_snapshot(destination)
        .is_ok_and(|snapshot| snapshot.as_ref() == expected_destination);
    if !source_unchanged || !destination_unchanged {
        remove_stream_save_images(&created_images, created_assets_directory.as_deref());
        return Err("The destination changed on disk. Use Save As to preserve your edits.".into());
    }

    let old_session_ids: Vec<_> = documents.read_sessions.iter()
        .filter(|(_, open)| open.owner == owner)
        .map(|(id, _)| id.clone())
        .collect();
    close_read_sessions_for_owner(documents, owner);
    let temp = session.temp;
    let published = if expected_destination.is_some() {
        temp.persist(destination)
    } else {
        temp.persist_noclobber(destination)
    };
    if let Err(error) = published {
        for id in old_session_ids {
            let _ = file_session_info_with_id(documents, owner, &session.path, id);
        }
        remove_stream_save_images(&created_images, created_assets_directory.as_deref());
        return Err(error.error.to_string());
    }
    let metadata = match fs::metadata(destination) {
        Ok(metadata) => metadata,
        Err(_) => return Ok(json!({ "status": "saved", "documentId": session.document_id })),
    };
    let snapshot = file_snapshot(&metadata);
    if let Some(current) = documents.current.as_mut().filter(|document| document.id == session.document_id) {
        current.path = destination.to_path_buf();
        current.snapshot = snapshot;
        current.bom = session.bom;
        current.ending = session.ending;
        current.editable = true;
        current.encoding_verified = true;
    }
    if save_as {
        documents.staged_images.retain(|(name, _)| !image_references.contains(name));
        if let (Some(location_file), Some(directory)) = (location_file, destination.parent()) {
            let _ = remember_open_directory(location_file, directory);
        }
    }
    let file_name = destination.file_name().unwrap_or_default().to_string_lossy().into_owned();
    let scheme = if cfg!(windows) { "http://mvimage.localhost" } else { "mvimage://localhost" };
    let image_base = format!("{scheme}/{}/", session.document_id);
    let file_session = file_session_info(documents, owner, destination).ok();
    Ok(json!({ "status": "saved", "documentId": session.document_id,
        "name": file_name, "imageBase": image_base, "fileSession": file_session }))
}

fn copy_stream_save_images(
    documents: &Documents,
    source: &Path,
    destination: &Path,
    references: &[String],
    required_references: &[String],
) -> Result<(Vec<PathBuf>, Option<PathBuf>), String> {
    let assets_directory = destination.parent().unwrap_or_else(|| Path::new(".")).join("assets");
    let created_assets_directory = match fs::symlink_metadata(&assets_directory) {
        Ok(_) => None,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Some(assets_directory),
        Err(_) => return Err("The save request could not be completed.".into()),
    };
    if references.len() > 10_000 || required_references.len() > 10_000 {
        return Err("The save request could not be completed.".into());
    }
    let mut names = BTreeSet::new();
    for name in references {
        if !crate::image_assets::valid_name(name) { return Err("The save request could not be completed.".into()); }
        names.insert(name.clone());
    }
    let mut required = BTreeSet::new();
    for name in required_references {
        if !crate::image_assets::valid_name(name) || !names.contains(name) {
            return Err("The save request could not be completed.".into());
        }
        required.insert(name.clone());
    }

    let mut created = Vec::new();
    let mut optional_bytes = 0usize;
    for name in names {
        let staged = documents.staged_images.iter().find(|(entry, _)| entry == &name).map(|(_, bytes)| bytes.as_slice());
        let on_disk = if staged.is_none() { crate::image_assets::read_managed_image(source, &name) } else { None };
        let bytes = staged.or(on_disk.as_deref());
        let Some(bytes) = bytes else {
            if required.contains(&name) {
                remove_stream_save_images(&created, created_assets_directory.as_deref());
                return Err("The save request could not be completed.".into());
            }
            continue;
        };
        if !required.contains(&name) {
            if optional_bytes.saturating_add(bytes.len()) > 100 * 1024 * 1024 { continue; }
            optional_bytes += bytes.len();
        }
        match crate::image_assets::write_staged_image(destination, &name, bytes) {
            Ok(true) => created.push(destination.parent().unwrap_or_else(|| Path::new("."))
                .join("assets").join(name)),
            Ok(false) => {}
            Err(error) => {
                remove_stream_save_images(&created, created_assets_directory.as_deref());
                return Err(error);
            }
        }
    }
    Ok((created, created_assets_directory))
}

fn remove_stream_save_images(paths: &[PathBuf], created_assets_directory: Option<&Path>) {
    for path in paths { let _ = fs::remove_file(path); }
    if let Some(directory) = created_assets_directory { let _ = fs::remove_dir(directory); }
}

fn cancel_stream_save(documents: &mut Documents, owner: &str, save_id: &str) {
    if documents.stream_saves.get(save_id).is_some_and(|session| session.owner == owner) {
        documents.stream_saves.remove(save_id);
    }
}

fn read_session_range(session: &DocumentReadSession, offset: u64) -> Result<Vec<u8>, String> {
    if session.cancelled.load(Ordering::Acquire) { return Err("Markdown Vision could not read this file.".into()); }
    if offset > session.byte_length || offset > MAX_SAFE_DOCUMENT_OFFSET {
        return Err("Markdown Vision could not read this file.".into());
    }
    let expected = (session.byte_length - offset).min(DOCUMENT_READ_BYTES as u64) as usize;
    let mut bytes = vec![0; expected];
    let mut file = session.file.lock().map_err(|_| "Markdown Vision could not read this file.".to_string())?;
    verify_read_session_file(&file, session)?;
    file.seek(SeekFrom::Start(offset)).map_err(|_| "Markdown Vision could not read this file.".to_string())?;
    file.read_exact(&mut bytes).map_err(|_| "Markdown Vision could not read this file.".to_string())?;
    verify_read_session_file(&file, session)?;
    if session.cancelled.load(Ordering::Acquire) { return Err("Markdown Vision could not read this file.".into()); }
    Ok(bytes)
}

fn encode_read_base64(bytes: &[u8]) -> String {
    const ALPHABET: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut encoded = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for chunk in bytes.chunks(3) {
        let first = chunk[0] as usize;
        let second = chunk.get(1).copied().unwrap_or(0) as usize;
        let third = chunk.get(2).copied().unwrap_or(0) as usize;
        encoded.push(ALPHABET[first >> 2] as char);
        encoded.push(ALPHABET[((first & 3) << 4) | (second >> 4)] as char);
        if chunk.len() > 1 { encoded.push(ALPHABET[((second & 15) << 2) | (third >> 6)] as char); }
        else { encoded.push('='); }
        if chunk.len() > 2 { encoded.push(ALPHABET[third & 63] as char); }
        else { encoded.push('='); }
    }
    encoded
}

fn verify_read_session_file(file: &File, session: &DocumentReadSession) -> Result<(), String> {
    let metadata = file.metadata().map_err(|_| "Markdown Vision could not read this file.")?;
    if file_snapshot(&metadata) != session.snapshot {
        return Err("Markdown Vision could not read this file.".into());
    }
    Ok(())
}

pub fn current_path(documents: &Documents, document_id: Option<&str>) -> Option<PathBuf> {
    documents.current.as_ref()
        .filter(|document| Some(document.id.as_str()) == document_id)
        .map(|document| document.path.clone())
}

#[tauri::command]
pub fn stage_image(state: State<'_, Mutex<Documents>>, name: String, bytes: Vec<u8>) -> Result<(), String> {
    if !crate::image_assets::valid_image(&name, &bytes) {
        return Err("The save request could not be completed.".into());
    }
    let mut documents = state.lock().map_err(|e| e.to_string())?;
    if let Some((_, existing)) = documents.staged_images.iter().find(|(entry, _)| entry == &name) {
        return if *existing == bytes { Ok(()) } else { Err("The save request could not be completed.".into()) };
    }
    let staged_size: usize = documents.staged_images.iter().map(|(_, image)| image.len()).sum();
    if staged_size.saturating_add(bytes.len()) > 100 * 1024 * 1024 {
        return Err("The save request could not be completed.".into());
    }
    documents.staged_images.push((name, bytes));
    Ok(())
}

#[tauri::command]
pub fn clear_staged_images(state: State<'_, Mutex<Documents>>) -> Result<(), String> {
    state.lock().map_err(|e| e.to_string())?.staged_images.clear();
    Ok(())
}

#[tauri::command]
pub fn discard_staged_image(state: State<'_, Mutex<Documents>>, name: String) -> Result<(), String> {
    if !crate::image_assets::valid_name(&name) {
        return Err("The save request could not be completed.".into());
    }
    state.lock().map_err(|e| e.to_string())?.staged_images.retain(|(entry, _)| entry != &name);
    Ok(())
}

#[derive(Clone)]
struct OpenDocument {
    id: String,
    path: PathBuf,
    snapshot: FileSnapshot,
    bom: bool,
    ending: &'static str,
    editable: bool,
    encoding_verified: bool,
}

fn open_document_record(path: PathBuf) -> Result<OpenDocument, String> {
    let mut file = File::open(&path).map_err(|_| "Markdown Vision could not read this file.")?;
    let metadata = file.metadata().map_err(|_| "Markdown Vision could not read this file.")?;
    if !metadata.is_file() || metadata.len() > MAX_SAFE_DOCUMENT_OFFSET {
        return Err("Markdown Vision could not read this file.".into());
    }
    let snapshot = file_snapshot(&metadata);
    let mut prefix = [0u8; 3];
    let mut prefix_length = 0;
    while prefix_length < prefix.len() {
        let count = file.read(&mut prefix[prefix_length..]).map_err(|_| "Markdown Vision could not read this file.")?;
        if count == 0 { break; }
        prefix_length += count;
    }
    let bom = prefix_length == prefix.len() && prefix == [0xef, 0xbb, 0xbf];
    if file_snapshot(&file.metadata().map_err(|_| "Markdown Vision could not read this file.")?) != snapshot {
        return Err("Markdown Vision could not read this file.".into());
    }
    Ok(OpenDocument {
        id: String::new(), path, snapshot, bom, ending: "\n", editable: true, encoding_verified: false,
    })
}

fn inspect_document(path: PathBuf) -> Result<OpenDocument, String> {
    let mut file = File::open(&path).map_err(|_| "Markdown Vision could not read this file.")?;
    let before = file.metadata().map_err(|_| "Markdown Vision could not read this file.")?;
    if !before.is_file() || before.len() > MAX_SAFE_DOCUMENT_OFFSET {
        return Err("Markdown Vision could not read this file.".into());
    }
    let snapshot = file_snapshot(&before);
    let mut prefix = [0u8; 3];
    let mut prefix_length = 0;
    while prefix_length < prefix.len() {
        let read = file.read(&mut prefix[prefix_length..]).map_err(|_| "Markdown Vision could not read this file.")?;
        if read == 0 { break; }
        prefix_length += read;
    }
    let bom = prefix_length == 3 && prefix == [0xef, 0xbb, 0xbf];
    file.seek(SeekFrom::Start(if bom { 3 } else { 0 })).map_err(|_| "Markdown Vision could not read this file.")?;

    let mut buffer = vec![0u8; DOCUMENT_READ_BYTES];
    let mut utf8_tail = Vec::with_capacity(4);
    let mut valid_utf8 = true;
    let (mut crlf, mut cr, mut lf, mut pending_cr) = (false, false, false, false);
    loop {
        let read = file.read(&mut buffer).map_err(|_| "Markdown Vision could not read this file.")?;
        if read == 0 { break; }
        for byte in &buffer[..read] {
            if pending_cr {
                if *byte == b'\n' { crlf = true; pending_cr = false; continue; }
                cr = true;
                pending_cr = false;
            }
            if *byte == b'\r' { pending_cr = true; }
            else if *byte == b'\n' { lf = true; }
        }
        if valid_utf8 {
            let mut candidate = std::mem::take(&mut utf8_tail);
            candidate.extend_from_slice(&buffer[..read]);
            match std::str::from_utf8(&candidate) {
                Ok(_) => {}
                Err(error) if error.error_len().is_none() => {
                    utf8_tail.extend_from_slice(&candidate[error.valid_up_to()..]);
                }
                Err(_) => { valid_utf8 = false; }
            }
        }
    }
    if pending_cr { cr = true; }
    if !utf8_tail.is_empty() { valid_utf8 = false; }
    let after = file.metadata().map_err(|_| "Markdown Vision could not read this file.")?;
    if file_snapshot(&after) != snapshot { return Err("Markdown Vision could not read this file.".into()); }
    let mixed = (crlf && (cr || lf)) || (cr && lf);
    let ending = if crlf { "\r\n" } else if cr { "\r" } else { "\n" };
    Ok(OpenDocument { id: String::new(), path, snapshot, bom, ending, editable: valid_utf8 && !mixed, encoding_verified: true })
}

fn read_document(path: PathBuf) -> Result<(OpenDocument, String), String> {
    let document = inspect_document(path.clone())?;
    let bytes = fs::read(&path).map_err(|_| "Markdown Vision could not read this file.")?;
    if bytes.len() as u64 != document.snapshot.byte_length {
        return Err("Markdown Vision could not read this file.".into());
    }
    let body = if document.bom { &bytes[3..] } else { &bytes[..] };
    let text = String::from_utf8_lossy(body);
    let content = text.replace("\r\n", "\n").replace('\r', "\n");
    Ok((document, content))
}

fn register_document_record(documents: &mut Documents, mut document: OpenDocument) -> Value {
    let name = document.path.file_name().unwrap_or_default().to_string_lossy().into_owned();
    documents.sequence += 1;
    let id = documents.sequence.to_string();
    document.id.clone_from(&id);
    documents.current = Some(document);
    let scheme = if cfg!(windows) { "http://mvimage.localhost" } else { "mvimage://localhost" };
    json!({ "name": name, "documentId": id,
        "imageBase": format!("{scheme}/{id}/") })
}

fn register_document(documents: &mut Documents, document: OpenDocument, content: String) -> Value {
    let mut entry = register_document_record(documents, document);
    entry["content"] = json!(content);
    entry
}

fn open_path(documents: &mut Documents, path: PathBuf) -> Result<Value, String> {
    let (document, content) = read_document(path)?;
    documents.staged_images.clear();
    Ok(register_document(documents, document, content))
}

fn open_record_path(documents: &mut Documents, path: PathBuf) -> Result<Value, String> {
    let document = open_document_record(path)?;
    documents.staged_images.clear();
    Ok(register_document_record(documents, document))
}

async fn read_and_register(
    state: &Mutex<Documents>, path: PathBuf, sequence: u64, owner: &str,
) -> Result<Option<Value>, String> {
    // Session inspection scans in bounded buffers and does not retain or
    // transfer the file contents.
    let document = tauri::async_runtime::spawn_blocking(move || open_document_record(path))
        .await.map_err(|_| "Markdown Vision could not read this file.".to_string())??;
    let mut documents = state.lock().map_err(|error| error.to_string())?;
    if documents.sequence != sequence { return Ok(None); }
    let previous_document = documents.current.clone();
    let previous_sequence = documents.sequence;
    let mut entry = register_document_record(&mut documents, document);
    if let Err(error) = attach_file_session(&mut documents, owner, &mut entry) {
        documents.current = previous_document;
        documents.sequence = previous_sequence;
        return Err(error);
    }
    documents.staged_images.clear();
    Ok(Some(entry))
}

pub fn read_image(documents: &Documents, request_path: &str) -> Option<(&'static str, Vec<u8>)> {
    let (id, encoded_path) = request_path.strip_prefix('/')?.split_once('/')?;
    let current = documents.current.as_ref().filter(|document| document.id == id)?;
    let decoded = percent_encoding::percent_decode_str(encoded_path).decode_utf8().ok()?;
    if decoded.contains('\\') || decoded.contains('\0') { return None; }
    let relative = std::path::Path::new(decoded.as_ref());
    if relative.components().any(|part| !matches!(part, std::path::Component::Normal(_))) {
        return None;
    }
    let root = current.path.parent()?.canonicalize().ok()?;
    let file = root.join(relative).canonicalize().ok()?;
    if !file.starts_with(&root) || !file.is_file() { return None; }
    let mime = match file.extension()?.to_str()?.to_ascii_lowercase().as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "bmp" => "image/bmp",
        "svg" => "image/svg+xml",
        _ => return None,
    };
    Some((mime, fs::read(file).ok()?))
}

#[tauri::command]
pub fn initial_document(window: tauri::WebviewWindow, state: State<'_, Mutex<Documents>>) -> Result<Option<Value>, String> {
    let owner = window.label().to_owned();
    let mut documents = state.lock().map_err(|e| e.to_string())?;
    if documents.renderer_recovery_pending {
        let had_document = documents.renderer_recovery_had_document;
        consume_renderer_recovery_notice(&mut documents);
        return Ok(Some(json!({ "rendererRecoveryOnly": true, "recoveredAfterRendererFailure": true,
            "hadDocument": had_document })));
    }
    if documents.initial_consumed { return Ok(None); }
    documents.initial_consumed = true;
    #[cfg(target_os = "macos")]
    return Ok(None);
    #[cfg(target_os = "linux")]
    {
        let cwd = std::env::current_dir().map_err(|error| error.to_string())?;
        let mut startup = Documents::default();
        queue_arguments(&mut startup, std::env::args_os().skip(1), &cwd);
        startup.pending.append(&mut documents.pending);
        documents.pending = startup.pending;
        return Ok(None);
    }
    #[cfg(not(any(target_os = "macos", target_os = "linux")))]
    match std::env::args_os().nth(1) {
        Some(path) => {
            let mut entry = open_record_path(&mut documents, path.into())?;
            attach_file_session(&mut documents, &owner, &mut entry)?;
            Ok(Some(entry))
        }
        None => Ok(None),
    }
}

#[cfg(any(target_os = "macos", target_os = "linux"))]
pub fn queue_open(documents: &mut Documents, path: PathBuf) {
    documents.pending.push_back(path);
}

#[cfg(target_os = "linux")]
pub fn queue_arguments(documents: &mut Documents, arguments: impl IntoIterator<Item = std::ffi::OsString>, base: &std::path::Path) {
    let mut positional_only = false;
    for argument in arguments {
        if !positional_only && argument == "--" {
            positional_only = true;
            continue;
        }
        if !positional_only && argument.to_string_lossy().starts_with('-') { continue; }
        let path = PathBuf::from(argument);
        queue_open(documents, if path.is_absolute() { path } else { base.join(path) });
    }
}

#[tauri::command]
pub fn has_pending_document(state: State<'_, Mutex<Documents>>) -> Result<bool, String> {
    Ok(!state.lock().map_err(|e| e.to_string())?.pending.is_empty())
}

#[tauri::command]
pub async fn pending_document(window: tauri::WebviewWindow, state: State<'_, Mutex<Documents>>, accept: bool) -> Result<Option<Value>, String> {
    let (path, sequence) = {
        let mut documents = state.lock().map_err(|e| e.to_string())?;
        let Some(path) = documents.pending.pop_front() else { return Ok(None) };
        (path, documents.sequence)
    };
    if !accept { return Ok(Some(json!({ "discarded": true }))); }
    match read_and_register(state.inner(), path, sequence, window.label()).await {
        Ok(Some(document)) => Ok(Some(document)),
        Ok(None) => Ok(Some(json!({ "discarded": true }))),
        Err(error) => Ok(Some(json!({ "error": error }))),
    }
}

fn dialog_label<'a>(labels: &'a Option<Value>, key: &str, default: &'a str) -> &'a str {
    labels.as_ref().and_then(|value| value.get(key)).and_then(Value::as_str)
        .filter(|text| !text.trim().is_empty() && !text.chars().any(char::is_control))
        .unwrap_or(default)
}

fn suggested_filename(labels: &Option<Value>) -> &str {
    let text = dialog_label(labels, "untitled", "Untitled.md");
    if text.encode_utf16().count() > 200 || !text.ends_with(".md") || text.starts_with('.') || text.trim() != text
        || text.chars().any(|ch| ch.is_control() || "<>:\"/\\|?*".contains(ch)) {
        "Untitled.md"
    } else {
        text
    }
}

fn save_dialog_filename(current: Option<&OpenDocument>, labels: &Option<Value>) -> String {
    current.and_then(|document| document.path.file_name())
        .map(|name| name.to_string_lossy().into_owned())
        .unwrap_or_else(|| suggested_filename(labels).to_owned())
}

fn read_open_directory(path: &std::path::Path) -> Option<PathBuf> {
    fs::read_to_string(path).ok().map(PathBuf::from).filter(|directory| directory.is_dir())
}

fn remember_open_directory(path: &std::path::Path, directory: &std::path::Path) -> std::io::Result<()> {
    let parent = path.parent().ok_or_else(|| std::io::Error::new(std::io::ErrorKind::InvalidInput, "Missing parent directory"))?;
    fs::create_dir_all(parent)?;
    fs::write(path, directory.to_string_lossy().as_bytes())
}

#[tauri::command]
pub async fn open_document(app: tauri::AppHandle, window: tauri::WebviewWindow, state: State<'_, Mutex<Documents>>, labels: Option<Value>) -> Result<Option<Value>, String> {
    let sequence = state.lock().map_err(|error| error.to_string())?.sequence;
    let location_file = app.path().app_config_dir().ok().map(|dir| dir.join("last-open-directory"));
    let mut dialog = rfd::AsyncFileDialog::new()
        .set_title(dialog_label(&labels, "open", "Open Markdown file"))
        .add_filter(dialog_label(&labels, "markdown", "Markdown files"), &["md", "markdown", "mdown", "mkd"])
        .add_filter("JSON", &["json"]);
    if let Some(directory) = location_file.as_ref().and_then(|path| read_open_directory(path)) {
        dialog = dialog.set_directory(directory);
    }
    let file = dialog.pick_file().await;
    let Some(file) = file else { return Ok(None) };
    if let (Some(location_file), Some(directory)) = (location_file, file.path().parent()) {
        let _ = remember_open_directory(&location_file, directory);
    }
    let _ = window.eval("window.__markdownVisionDocumentSelected?.()");
    let Some(entry) = read_and_register(state.inner(), file.path().to_path_buf(), sequence, window.label()).await? else {
        return Ok(None);
    };
    Ok(Some(entry))
}

#[tauri::command]
pub async fn read_document_range(
    window: tauri::WebviewWindow,
    state: State<'_, Mutex<Documents>>,
    id: String,
    offset: u64,
) -> Result<String, String> {
    let owner = window.label().to_owned();
    let session = {
        let documents = state.lock().map_err(|error| error.to_string())?;
        documents.read_sessions.get(&id).filter(|session| session.owner == owner).cloned()
            .ok_or_else(|| "Markdown Vision could not read this file.".to_string())?
    };
    let bytes = tauri::async_runtime::spawn_blocking(move || read_session_range(&session, offset))
        .await.map_err(|_| "Markdown Vision could not read this file.".to_string())??;
    Ok(encode_read_base64(&bytes))
}

#[tauri::command]
pub fn close_document_read_session(
    window: tauri::WebviewWindow,
    state: State<'_, Mutex<Documents>>,
    id: String,
) -> Result<(), String> {
    let mut documents = state.lock().map_err(|error| error.to_string())?;
    close_read_session(&mut documents, window.label(), &id);
    Ok(())
}

#[tauri::command]
pub fn set_document_encoding(
    state: State<'_, Mutex<Documents>>,
    document_id: String,
    bom: bool,
    line_ending: String,
    valid_utf8: bool,
    mixed_line_endings: bool,
) -> Result<(), String> {
    let ending = match line_ending.as_str() {
        "\n" => "\n",
        "\r\n" => "\r\n",
        "\r" => "\r",
        _ => return Err("Markdown Vision could not read this file.".into()),
    };
    let mut documents = state.lock().map_err(|error| error.to_string())?;
    let current = documents.current.as_mut()
        .filter(|document| document.id == document_id)
        .ok_or_else(|| "Markdown Vision could not read this file.".to_string())?;
    current.bom = bom;
    current.ending = ending;
    current.editable = valid_utf8 && !mixed_line_endings;
    current.encoding_verified = true;
    Ok(())
}

pub fn close_read_sessions_for_window(documents: &mut Documents, owner: &str) {
    close_read_sessions_for_owner(documents, owner);
}

#[tauri::command]
pub fn begin_document_save(
    window: tauri::WebviewWindow, state: State<'_, Mutex<Documents>>,
    document_id: String, bom: bool, line_ending: String,
) -> Result<Value, String> {
    let mut documents = state.lock().map_err(|error| error.to_string())?;
    begin_stream_save(&mut documents, window.label(), &document_id, bom, &line_ending)
}

#[tauri::command]
pub fn begin_document_save_as(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    state: State<'_, Mutex<Documents>>,
    document_id: String,
    bom: bool,
    line_ending: String,
    labels: Option<Value>,
) -> Result<Value, String> {
    let owner = window.label().to_owned();
    let (suggested_name, source_directory) = {
        let documents = state.lock().map_err(|error| error.to_string())?;
        let current = current_for_save(&documents, Some(&document_id), true)?
            .ok_or_else(|| "The document is no longer open. Use Save As.".to_string())?;
        if !current.encoding_verified {
            return Err("Markdown Vision could not read this file.".into());
        }
        if documents.stream_saves.values().any(|save| save.owner == owner && save.document_id == document_id) {
            return Err("The save request could not be completed.".into());
        }
        (save_dialog_filename(Some(current), &labels), current.path.parent().map(Path::to_path_buf))
    };

    let mut dialog = rfd::FileDialog::new()
        .set_title(dialog_label(&labels, "save", "Save Markdown file"))
        .add_filter(dialog_label(&labels, "markdown", "Markdown files"), &["md", "markdown", "mdown", "mkd"])
        .add_filter("JSON", &["json"])
        .set_file_name(suggested_name.as_str());
    if let Some(directory) = source_directory.filter(|directory| directory.is_dir()) {
        dialog = dialog.set_directory(directory);
    } else if let Some(location_file) = app.path().app_config_dir().ok().map(|dir| dir.join("last-open-directory")) {
        if let Some(directory) = read_open_directory(&location_file) {
            dialog = dialog.set_directory(directory);
        }
    }
    let Some(destination) = dialog.save_file() else { return Ok(json!({ "status": "cancelled" })); };
    let mut documents = state.lock().map_err(|error| error.to_string())?;
    begin_stream_save_as_to_path(&mut documents, &owner, &document_id, bom, &line_ending, destination)
}

#[tauri::command]
pub fn write_document_save_chunk(
    window: tauri::WebviewWindow, state: State<'_, Mutex<Documents>>,
    save_id: String, sequence: u64, bytes_base64: String,
) -> Result<(), String> {
    if bytes_base64.len() > 6 * 1024 * 1024 {
        return Err("The save request could not be completed.".into());
    }
    let bytes = BASE64.decode(bytes_base64).map_err(|_| "The save request could not be completed.")?;
    let mut documents = state.lock().map_err(|error| error.to_string())?;
    write_stream_save(&mut documents, window.label(), &save_id, sequence, &bytes)
}

#[tauri::command]
pub fn commit_document_save(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    state: State<'_, Mutex<Documents>>,
    save_id: String,
    chunk_count: u64,
    written_bytes: u64,
    image_references: Option<Vec<String>>,
    required_image_references: Option<Vec<String>>,
) -> Result<Value, String> {
    let mut documents = state.lock().map_err(|error| error.to_string())?;
    let location_file = app.path().app_config_dir().ok().map(|dir| dir.join("last-open-directory"));
    commit_stream_save_with_media(
        &mut documents,
        window.label(),
        &save_id,
        chunk_count,
        written_bytes,
        image_references.as_deref().unwrap_or_default(),
        required_image_references.as_deref().unwrap_or_default(),
        location_file.as_deref(),
    )
}

#[tauri::command]
pub fn cancel_document_save(
    window: tauri::WebviewWindow, state: State<'_, Mutex<Documents>>, save_id: String,
) -> Result<(), String> {
    let mut documents = state.lock().map_err(|error| error.to_string())?;
    cancel_stream_save(&mut documents, window.label(), &save_id);
    Ok(())
}

#[tauri::command]
pub fn save_document(app: tauri::AppHandle, state: State<'_, Mutex<Documents>>, document_id: Option<String>, content: String, save_as: bool, image_references: Vec<String>, labels: Option<Value>) -> Value {
    let location_file = app.path().app_config_dir().ok().map(|dir| dir.join("last-open-directory"));
    match save_impl(state, document_id, content, save_as, image_references, &labels, location_file.as_deref()) {
        Ok(Some(result)) => result,
        Ok(None) => json!({ "status": "canceled" }),
        Err(message) => json!({ "status": "error", "message": message }),
    }
}

fn save_impl(state: State<'_, Mutex<Documents>>, document_id: Option<String>, content: String, save_as: bool, image_references: Vec<String>, labels: &Option<Value>, location_file: Option<&std::path::Path>) -> Result<Option<Value>, String> {
    let (choose, suggested_name, document_directory) = {
        let documents = state.lock().map_err(|e| e.to_string())?;
        let current = current_for_save(&documents, document_id.as_deref(), save_as)?;
        (save_as || current.is_none(), save_dialog_filename(current, labels),
            current.and_then(|document| document.path.parent()).map(std::path::Path::to_path_buf))
    };
    // File dialogs run a native event loop. Do not hold the document lock while
    // they are open: Finder can deliver another open request on that same loop.
    let chosen_path = if choose {
        let mut dialog = rfd::FileDialog::new()
            .set_title(dialog_label(labels, "save", "Save Markdown file"))
            .add_filter(dialog_label(labels, "markdown", "Markdown files"), &["md", "markdown"])
            .add_filter("JSON", &["json"])
            .set_file_name(suggested_name.as_str());
        if let Some(directory) = document_directory.filter(|directory| directory.is_dir()) {
            dialog = dialog.set_directory(directory);
        } else if let Some(directory) = location_file.and_then(read_open_directory) {
            dialog = dialog.set_directory(directory);
        }
        let Some(path) = dialog.save_file() else { return Ok(None) };
        Some(path)
    } else {
        None
    };
    let mut documents = state.lock().map_err(|e| e.to_string())?;
    let current = current_for_save(&documents, document_id.as_deref(), save_as)?;
    let path = match chosen_path {
        Some(path) => path,
        None => current.ok_or("The document is no longer open. Use Save As.")?.path.clone(),
    };
    let previous = if choose {
        match fs::metadata(&path) {
            Ok(metadata) => Some(file_snapshot(&metadata)),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => None,
            Err(error) => return Err(error.to_string()),
        }
    } else { current.map(|document| document.snapshot.clone()) };
    let ending = current.filter(|d| d.editable).map_or("\n", |d| d.ending);
    let bom = current.is_some_and(|d| d.editable && d.bom);
    let bytes = encode_content(&content, bom, ending);
    let current_path = current.map(|document| document.path.clone());
    let managed_images = crate::image_assets::referenced_images(&content);
    let mut images_to_copy: Vec<String> = managed_images.iter().cloned().collect();
    let mut seen_images = managed_images.clone();
    if choose {
        for name in image_references {
            if crate::image_assets::valid_name(&name) && seen_images.insert(name.clone()) {
                images_to_copy.push(name);
            }
        }
        for (name, _) in &documents.staged_images {
            if seen_images.insert(name.clone()) { images_to_copy.push(name.clone()); }
        }
        if let Some(source) = current_path.as_deref() {
            for name in crate::image_assets::managed_images_in_document(source) {
                if seen_images.insert(name.clone()) { images_to_copy.push(name); }
            }
        }
    }
    let mut created_images = Vec::new();
    let mut preserved_image_bytes = 0usize;
    for name in &images_to_copy {
        let required = managed_images.contains(name);
        let staged = documents.staged_images.iter().find(|(entry, _)| entry == name).map(|(_, image)| image.as_slice());
        let copied = if staged.is_none() && choose {
            current_path.as_deref().and_then(|source| crate::image_assets::read_managed_image(source, name))
        } else { None };
        let image = match (staged, copied.as_deref()) {
            (Some(image), _) => Some(image),
            (None, Some(image)) => Some(image),
            (None, None) if choose && managed_images.contains(name) => {
                for created in &created_images { let _ = fs::remove_file(created); }
                return Err("The save request could not be completed.".into());
            }
            (None, None) => None,
        };
        let Some(image) = image else { continue };
        if !required {
            if preserved_image_bytes.saturating_add(image.len()) > 100 * 1024 * 1024 { continue; }
            preserved_image_bytes += image.len();
        }
        match crate::image_assets::write_staged_image(&path, name, image) {
            Ok(true) => created_images.push(path.parent().unwrap_or_else(|| std::path::Path::new(".")).join("assets").join(name)),
            Ok(false) => {},
            Err(_) => {
                if required {
                    for created in &created_images { let _ = fs::remove_file(created); }
                    return Err("The save request could not be completed.".into());
                }
            }
        }
    }
    if let Err(error) = replace_document_snapshot(&path, &bytes, previous.as_ref()) {
        for created in &created_images { let _ = fs::remove_file(created); }
        return Err(error);
    }
    if let (Some(location_file), Some(directory)) = (location_file, path.parent()) {
        let _ = remember_open_directory(location_file, directory);
    }
    documents.staged_images.retain(|(name, _)| !managed_images.contains(name));
    let mut document = open_document_record(path)?;
    document.bom = bom;
    document.ending = ending;
    document.editable = true;
    document.encoding_verified = true;
    let document = register_document_record(&mut documents, document);
    Ok(Some(json!({ "status": "saved", "documentId": document["documentId"],
        "name": document["name"], "imageBase": document["imageBase"] })))
}

fn current_for_save<'a>(documents: &'a Documents, document_id: Option<&str>, save_as: bool) -> Result<Option<&'a OpenDocument>, String> {
    let current = documents.current.as_ref().filter(|d| Some(d.id.as_str()) == document_id);
    if document_id.is_some() && current.is_none() && !save_as {
        return Err("The document is no longer open. Use Save As.".into());
    }
    if !save_as && current.is_some_and(|d| !d.editable) {
        return Err("This file has mixed line endings or invalid UTF-8. Use Save As.".into());
    }
    if !save_as && current.is_some_and(|document| !document.encoding_verified) {
        return Err("Markdown Vision could not read this file.".into());
    }
    Ok(current)
}

fn encode_content(content: &str, bom: bool, ending: &str) -> Vec<u8> {
    let normalized = content.replace("\r\n", "\n").replace('\r', "\n").replace('\n', ending);
    let mut bytes = if bom { vec![0xef, 0xbb, 0xbf] } else { Vec::new() };
    bytes.extend_from_slice(normalized.as_bytes());
    bytes
}

fn replace_document(path: &std::path::Path, bytes: &[u8], previous: Option<&[u8]>) -> Result<(), String> {
    if fs::symlink_metadata(path).is_ok_and(|metadata| metadata.file_type().is_symlink()) {
        return Err("Saving through a symbolic link is not supported. Use Save As.".into());
    }
    let parent = path.parent().ok_or("Invalid destination")?;
    let mut temp = tempfile::NamedTempFile::new_in(parent).map_err(|e| e.to_string())?;
    if previous.is_some() {
        // A writable parent directory must not bypass a file's own write permissions.
        fs::OpenOptions::new().write(true).open(path).map_err(|e| e.to_string())?;
        let metadata = fs::metadata(path).map_err(|e| e.to_string())?;
        temp.as_file().set_permissions(metadata.permissions()).map_err(|e| e.to_string())?;
    }
    temp.write_all(bytes).and_then(|_| temp.as_file().sync_all()).map_err(|e| e.to_string())?;
    match (previous, fs::read(path)) {
        (Some(old), Ok(now)) if old == now => {},
        (None, Err(e)) if e.kind() == std::io::ErrorKind::NotFound => {},
        _ => return Err("The destination changed on disk. Use Save As to preserve your edits.".into()),
    }
    if previous.is_some() {
        temp.persist(path).map_err(|e| e.to_string())?;
    } else {
        temp.persist_noclobber(path).map_err(|e| e.to_string())?;
    }
    Ok(())
}

fn replace_document_snapshot(path: &Path, bytes: &[u8], previous: Option<&FileSnapshot>) -> Result<(), String> {
    if fs::symlink_metadata(path).is_ok_and(|metadata| metadata.file_type().is_symlink()) {
        return Err("Saving through a symbolic link is not supported. Use Save As.".into());
    }
    let parent = path.parent().ok_or("Invalid destination")?;
    let mut temp = tempfile::NamedTempFile::new_in(parent).map_err(|error| error.to_string())?;
    if previous.is_some() {
        let metadata = fs::metadata(path).map_err(|error| error.to_string())?;
        temp.as_file().set_permissions(metadata.permissions()).map_err(|error| error.to_string())?;
    }
    temp.write_all(bytes).and_then(|_| temp.as_file().sync_all()).map_err(|error| error.to_string())?;
    match (previous, fs::metadata(path)) {
        (Some(expected), Ok(current)) if file_snapshot(&current) == *expected => {}
        (None, Err(error)) if error.kind() == std::io::ErrorKind::NotFound => {}
        _ => return Err("The destination changed on disk. Use Save As to preserve your edits.".into()),
    }
    if previous.is_some() {
        temp.persist(path).map_err(|error| error.to_string())?;
    } else {
        temp.persist_noclobber(path).map_err(|error| error.to_string())?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn renderer_memory_recovery_restarts_cleanly_once_and_clears_transient_state() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("large.md");
        fs::write(&path, b"# Saved version\n").unwrap();

        let mut documents = Documents::default();
        let mut initial = open_record_path(&mut documents, path.clone()).unwrap();
        attach_file_session(&mut documents, "main", &mut initial).unwrap();
        let old_session_id = initial["fileSession"]["id"].as_str().unwrap().to_owned();
        let old_session = documents.read_sessions.get(&old_session_id).unwrap().clone();
        documents.initial_consumed = true;
        documents.staged_images.push(("pending.png".into(), vec![1, 2, 3]));
        documents.pending.push_back(path.clone());
        let previous_sequence = documents.sequence;

        assert!(prepare_renderer_recovery(&mut documents, "main"));
        assert!(!prepare_renderer_recovery(&mut documents, "main"));
        assert_eq!(documents.sequence, previous_sequence.wrapping_add(1));
        assert!(!documents.initial_consumed);
        assert!(documents.staged_images.is_empty());
        assert_eq!(documents.pending.len(), 1);
        assert!(documents.read_sessions.is_empty());
        assert!(read_session_range(&old_session, 0).is_err());

        assert!(documents.current.is_none());
        assert!(consume_renderer_recovery_notice(&mut documents));
        assert!(!documents.renderer_recovery_pending);
        assert!(documents.initial_consumed);
        assert!(!consume_renderer_recovery_notice(&mut documents));

        mark_renderer_recovery_complete(&mut documents);
        assert!(prepare_renderer_recovery(&mut documents, "main"));
    }

    #[test]
    fn byte_sessions_enforce_owner_ranges_detect_changes_and_close_cleanly() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("large.md");
        let bytes = vec![b'x'; DOCUMENT_READ_BYTES + 17];
        fs::write(&path, &bytes).unwrap();
        let mut documents = Documents::default();
        let info = file_session_info(&mut documents, "main", &path).unwrap();
        let id = info["id"].as_str().unwrap().to_owned();
        assert_eq!(info["byteLength"], bytes.len() as u64);
        assert_eq!(info["chunkBytes"], DOCUMENT_READ_BYTES);
        let session = documents.read_sessions.get(&id).unwrap().clone();

        let first = read_session_range(&session, 0).unwrap();
        assert_eq!(first.len(), DOCUMENT_READ_BYTES);
        assert_eq!(first, bytes[..DOCUMENT_READ_BYTES]);
        let tail = read_session_range(&session, DOCUMENT_READ_BYTES as u64).unwrap();
        assert_eq!(tail, bytes[DOCUMENT_READ_BYTES..]);
        assert!(read_session_range(&session, bytes.len() as u64).unwrap().is_empty());
        assert!(read_session_range(&session, bytes.len() as u64 + 1).is_err());

        close_read_session(&mut documents, "other-window", &id);
        assert_eq!(read_session_range(&session, 0).unwrap().len(), DOCUMENT_READ_BYTES);
        close_read_session(&mut documents, "main", &id);
        assert!(read_session_range(&session, 0).is_err());

        let changed_info = file_session_info(&mut documents, "main", &path).unwrap();
        let changed_id = changed_info["id"].as_str().unwrap();
        let changed = documents.read_sessions.get(changed_id).unwrap().clone();
        fs::OpenOptions::new().append(true).open(&path).unwrap().write_all(b"changed").unwrap();
        assert!(read_session_range(&changed, 0).is_err());
        close_read_sessions_for_owner(&mut documents, "main");
        assert!(read_session_range(&changed, 0).is_err());
    }

    #[test]
    fn byte_session_base64_is_padded_and_round_trips_binary_data() {
        assert_eq!(encode_read_base64(b"Man"), "TWFu");
        assert_eq!(encode_read_base64(b"M"), "TQ==");
        assert_eq!(encode_read_base64(b"Ma"), "TWE=");
        assert_eq!(encode_read_base64(&[0, 0xff, 0x80]), "AP+A");
    }

    #[test]
    fn quick_open_record_handles_sparse_gigabyte_files_without_content_strings() {
        use std::io::{Seek, SeekFrom};
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("sparse.md");
        let mut file = File::create(&path).unwrap();
        file.set_len(1_000_000_001).unwrap();
        file.seek(SeekFrom::Start(999_999_997)).unwrap();
        file.write_all(b"tail").unwrap();
        drop(file);

        let mut documents = Documents::default();
        let entry = open_record_path(&mut documents, path).unwrap();
        assert!(entry.get("content").is_none());
        assert_eq!(documents.current.as_ref().unwrap().snapshot.byte_length, 1_000_000_001);
        assert!(!documents.current.as_ref().unwrap().encoding_verified);
        assert!(current_for_save(&documents, Some("1"), false).is_err());
    }

    #[test]
    fn open_directory_survives_reloads_and_ignores_missing_folders() {
        let temp = tempfile::tempdir().unwrap();
        let stored = temp.path().join("config").join("last-open-directory");
        let folder = temp.path().join("documents");
        std::fs::create_dir(&folder).unwrap();
        assert!(super::read_open_directory(&stored).is_none());
        super::remember_open_directory(&stored, &folder).unwrap();
        assert_eq!(super::read_open_directory(&stored), Some(folder.clone()));
        std::fs::remove_dir(&folder).unwrap();
        assert!(super::read_open_directory(&stored).is_none());
    }
    #[test]
    fn localized_suggested_filename_rejects_paths_and_invalid_names() {
        assert_eq!(suggested_filename(&Some(json!({"untitled": "Sans titre.md"}))), "Sans titre.md");
        let unicode_name = format!("{}.md", "文".repeat(80));
        let unicode_labels = Some(json!({"untitled": unicode_name.clone()}));
        assert_eq!(suggested_filename(&unicode_labels), unicode_name);
        let long_name = format!("{}.md", "a".repeat(198));
        assert_eq!(suggested_filename(&Some(json!({"untitled": long_name}))), "Untitled.md");
        for invalid in ["../outside.md", "folder\\name.md", "bad:name.md", ".md", "name.txt", "name\n.md"] {
            assert_eq!(suggested_filename(&Some(json!({"untitled": invalid}))), "Untitled.md");
        }
        assert_eq!(suggested_filename(&None), "Untitled.md");
    }

    #[test]
    fn missing_document_returns_translatable_error_without_replacing_current_document() {
        let dir = tempfile::tempdir().unwrap();
        let existing = dir.path().join("existing.md");
        fs::write(&existing, "original").unwrap();
        let mut documents = Documents::default();
        open_path(&mut documents, existing.clone()).unwrap();
        let error = open_path(&mut documents, dir.path().join("missing.md")).unwrap_err();
        assert_eq!(error, "Markdown Vision could not read this file.");
        assert_eq!(documents.current.unwrap().path, existing);
    }

    #[cfg(any(target_os = "macos", target_os = "linux"))]
    #[test]
    fn queued_unicode_paths_keep_their_order() {
        let mut documents = Documents::default();
        let paths = [PathBuf::from("文書.md"), PathBuf::from("ملف.md")];
        for path in &paths { queue_open(&mut documents, path.clone()); }
        assert_eq!(documents.pending.into_iter().collect::<Vec<_>>(), paths);
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn linux_open_arguments_preserve_order_and_resolve_relative_paths() {
        let mut documents = Documents::default();
        let base = std::path::Path::new("/tmp/markdown-vision-test");
        queue_arguments(&mut documents, ["--verbose", "one.md", "--", "-two.md", "/tmp/three.md"].map(std::ffi::OsString::from), base);
        assert_eq!(documents.pending.into_iter().collect::<Vec<_>>(), vec![
            base.join("one.md"), base.join("-two.md"), PathBuf::from("/tmp/three.md"),
        ]);
    }

    #[test]
    fn detects_bom_and_line_endings() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("document.md");
        fs::write(&path, b"\xef\xbb\xbffirst\r\nsecond\r\n").unwrap();
        let mut documents = Documents::default();
        let result = open_path(&mut documents, path).unwrap();
        assert_eq!(result["content"], "first\nsecond\n");
        let current = documents.current.unwrap();
        assert!(current.bom && current.editable);
        assert_eq!(current.ending, "\r\n");
    }

    #[test]
    fn unicode_document_names_are_preserved() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("文書-📘.md");
        fs::write(&path, "text").unwrap();
        let mut documents = Documents::default();
        let result = open_path(&mut documents, path).unwrap();
        assert_eq!(result["name"], "文書-📘.md");
        let labels = Some(json!({"untitled": "Sans titre.md"}));
        assert_eq!(save_dialog_filename(documents.current.as_ref(), &labels), "文書-📘.md");
        assert_eq!(save_dialog_filename(None, &labels), "Sans titre.md");
    }

    #[test]
    fn saving_encoding_preserves_utf8_bom_and_cr_line_endings() {
        let original = b"\xef\xbb\xbffirst\rsecond\r";
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("document.md");
        fs::write(&path, original).unwrap();
        let mut documents = Documents::default();
        open_path(&mut documents, path).unwrap();
        let current = documents.current.unwrap();
        assert!(current.bom && current.editable);
        assert_eq!(current.ending, "\r");
        assert_eq!(encode_content("updated\ntext\n", current.bom, current.ending),
            b"\xef\xbb\xbfupdated\rtext\r");
    }

    #[test]
    fn mixed_endings_and_invalid_utf8_require_save_as() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("document.md");
        for bytes in [&b"first\r\nsecond\n"[..], &b"bad\xff"[..]] {
            fs::write(&path, bytes).unwrap();
            let mut documents = Documents::default();
            open_path(&mut documents, path.clone()).unwrap();
            assert!(!documents.current.unwrap().editable);
        }
    }

    #[test]
    fn stale_document_cannot_overwrite_the_current_document() {
        let directory = tempfile::tempdir().unwrap();
        let first = directory.path().join("first.md");
        let second = directory.path().join("second.md");
        fs::write(&first, "first").unwrap();
        fs::write(&second, "second").unwrap();
        let mut documents = Documents::default();
        open_path(&mut documents, first).unwrap();
        open_path(&mut documents, second.clone()).unwrap();
        assert!(current_for_save(&documents, Some("1"), false).is_err());
        assert!(current_for_save(&documents, Some("1"), true).unwrap().is_none());
        assert_eq!(fs::read_to_string(second).unwrap(), "second");
    }

    #[test]
    fn images_are_scoped_to_the_active_document() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("document.md");
        fs::write(&path, "text").unwrap();
        fs::write(directory.path().join("image.png"), b"image").unwrap();
        let mut documents = Documents::default();
        open_path(&mut documents, path.clone()).unwrap();
        assert_eq!(read_image(&documents, "/1/image.png").unwrap().1, b"image");
        assert!(read_image(&documents, "/1/%2e%2e/image.png").is_none());
        assert!(read_image(&documents, "/1/document.md").is_none());
        open_path(&mut documents, path).unwrap();
        assert!(read_image(&documents, "/1/image.png").is_none());
        assert!(read_image(&documents, "/2/image.png").is_some());
    }

    #[test]
    fn save_as_moves_relative_image_scope_to_the_new_directory() {
        let source = tempfile::tempdir().unwrap();
        let destination = tempfile::tempdir().unwrap();
        let original = source.path().join("document.md");
        let saved_as = destination.path().join("renamed.md");
        fs::write(&original, "![image](image.png)").unwrap();
        fs::write(source.path().join("image.png"), b"source image").unwrap();
        fs::write(destination.path().join("image.png"), b"destination image").unwrap();
        let mut documents = Documents::default();
        open_path(&mut documents, original).unwrap();
        assert_eq!(read_image(&documents, "/1/image.png").unwrap().1, b"source image");

        replace_document(&saved_as, b"![image](image.png)", None).unwrap();
        let saved = open_path(&mut documents, saved_as).unwrap();
        assert_eq!(saved["documentId"], "2");
        assert!(read_image(&documents, "/1/image.png").is_none());
        assert_eq!(read_image(&documents, "/2/image.png").unwrap().1, b"destination image");
    }

    #[test]
    fn streamed_save_orders_chunks_preserves_encoding_and_refreshes_the_read_session() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("streamed.md");
        fs::write(&path, b"\xef\xbb\xbfold\r\n").unwrap();
        let mut document = open_document_record(path.clone()).unwrap();
        document.ending = "\r\n";
        document.encoding_verified = true;
        let mut documents = Documents::default();
        let mut entry = register_document_record(&mut documents, document);
        let document_id = entry["documentId"].as_str().unwrap().to_owned();
        attach_file_session(&mut documents, "main", &mut entry).unwrap();
        let old_session_id = entry["fileSession"]["id"].as_str().unwrap().to_owned();

        let begun = begin_stream_save(&mut documents, "main", &document_id, true, "\r\n").unwrap();
        let save_id = begun["saveId"].as_str().unwrap().to_owned();
        assert!(write_stream_save(&mut documents, "main", &save_id, 1, b"wrong order").is_err());
        write_stream_save(&mut documents, "main", &save_id, 0, b"\xef\xbb").unwrap();
        write_stream_save(&mut documents, "main", &save_id, 1, b"\xbfnew\r\n").unwrap();
        let saved = commit_stream_save(&mut documents, "main", &save_id, 2, 8).unwrap();

        assert_eq!(fs::read(&path).unwrap(), b"\xef\xbb\xbfnew\r\n");
        assert_eq!(saved["status"], "saved");
        assert_eq!(saved["documentId"], document_id);
        assert!(!documents.read_sessions.contains_key(&old_session_id), "successful save closes the stale read session");
        let session_id = saved["fileSession"]["id"].as_str().unwrap();
        let session = documents.read_sessions.get(session_id).unwrap();
        assert_eq!(read_session_range(session, 0).unwrap(), b"\xef\xbb\xbfnew\r\n");
    }

    #[test]
    fn streamed_save_replaces_and_reopens_a_physical_gigabyte_document() {
        const BYTE_LENGTH: u64 = 1_000_000_001;
        const CHUNK_BYTES: usize = 4 * 1024 * 1024;
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("gigabyte.md");
        let mut initial = fs::OpenOptions::new().create_new(true).read(true).write(true).open(&path).unwrap();
        initial.set_len(BYTE_LENGTH).unwrap();
        initial.seek(SeekFrom::Start(0)).unwrap();
        initial.write_all(b"# Start\n").unwrap();
        initial.seek(SeekFrom::Start(500_000_000)).unwrap();
        initial.write_all(b"MIDDLE-MARKER\n").unwrap();
        initial.seek(SeekFrom::Start(BYTE_LENGTH - 32)).unwrap();
        initial.write_all(b"TAIL-MARKER-1GB").unwrap();
        initial.sync_all().unwrap();
        drop(initial);

        // Record inspection reads only metadata and a short prefix, so this
        // exercises the same range-backed document setup used by the editor.
        let mut document = open_document_record(path.clone()).unwrap();
        document.encoding_verified = true;
        let mut documents = Documents::default();
        let mut entry = register_document_record(&mut documents, document);
        let document_id = entry["documentId"].as_str().unwrap().to_owned();
        attach_file_session(&mut documents, "main", &mut entry).unwrap();
        let old_session_id = entry["fileSession"]["id"].as_str().unwrap().to_owned();

        let begun = begin_stream_save(&mut documents, "main", &document_id, false, "\n").unwrap();
        let save_id = begun["saveId"].as_str().unwrap().to_owned();
        let markers: &[(u64, &[u8])] = &[
            (0, b"> Start\n"),
            (500_000_000, b"mIDDLE-MARKER\n"),
            (BYTE_LENGTH - 32, b"tAIL-MARKER-1GB"),
        ];
        let mut chunk = vec![0u8; CHUNK_BYTES];
        let mut offset = 0u64;
        let mut sequence = 0u64;
        while offset < BYTE_LENGTH {
            let length = (BYTE_LENGTH - offset).min(CHUNK_BYTES as u64) as usize;
            chunk[..length].fill(0);
            for (marker_offset, bytes) in markers {
                let marker_end = *marker_offset + bytes.len() as u64;
                let chunk_end = offset + length as u64;
                let overlap_start = offset.max(*marker_offset);
                let overlap_end = chunk_end.min(marker_end);
                if overlap_start < overlap_end {
                    let source_start = (overlap_start - *marker_offset) as usize;
                    let target_start = (overlap_start - offset) as usize;
                    let count = (overlap_end - overlap_start) as usize;
                    chunk[target_start..target_start + count]
                        .copy_from_slice(&bytes[source_start..source_start + count]);
                }
            }
            write_stream_save(&mut documents, "main", &save_id, sequence, &chunk[..length]).unwrap();
            offset += length as u64;
            sequence += 1;
        }

        let saved = commit_stream_save(&mut documents, "main", &save_id, sequence, BYTE_LENGTH).unwrap();
        assert_eq!(saved["status"], "saved");
        assert_eq!(fs::metadata(&path).unwrap().len(), BYTE_LENGTH);
        assert!(!documents.read_sessions.contains_key(&old_session_id));
        let new_session_id = saved["fileSession"]["id"].as_str().unwrap();
        let session = documents.read_sessions.get(new_session_id).unwrap();
        assert_eq!(&read_session_range(session, 0).unwrap()[..8], b"> Start\n");
        assert_eq!(&read_session_range(session, 500_000_000).unwrap()[..14], b"mIDDLE-MARKER\n");
        assert_eq!(&read_session_range(session, BYTE_LENGTH - 32).unwrap()[..15], b"tAIL-MARKER-1GB");
        assert_eq!(fs::read_dir(directory.path()).unwrap().count(), 1, "atomic save leaves no staging file");
    }

    #[test]
    fn streamed_save_as_preserves_source_and_copies_required_managed_media() {
        const IMAGE_NAME: &str = "mv-12345678-1234-1234-1234-123456789abc.png";
        const IMAGE: &[u8] = b"\x89PNG\r\n\x1a\npayload";
        let source_directory = tempfile::tempdir().unwrap();
        let destination_directory = tempfile::tempdir().unwrap();
        let source = source_directory.path().join("source.md");
        let destination = destination_directory.path().join("copy.md");
        fs::write(&source, "original source").unwrap();
        crate::image_assets::write_staged_image(&source, IMAGE_NAME, IMAGE).unwrap();

        let mut document = open_document_record(source.clone()).unwrap();
        document.encoding_verified = true;
        let mut documents = Documents::default();
        let mut entry = register_document_record(&mut documents, document);
        let document_id = entry["documentId"].as_str().unwrap().to_owned();
        attach_file_session(&mut documents, "main", &mut entry).unwrap();

        let begun = begin_stream_save_as_to_path(
            &mut documents, "main", &document_id, false, "\n", destination.clone(),
        ).unwrap();
        let save_id = begun["saveId"].as_str().unwrap().to_owned();
        let markdown = format!("![picture](assets/{IMAGE_NAME})\n");
        write_stream_save(&mut documents, "main", &save_id, 0, markdown.as_bytes()).unwrap();
        let saved = commit_stream_save_with_media(
            &mut documents, "main", &save_id, 1, markdown.len() as u64,
            &[IMAGE_NAME.to_owned()], &[IMAGE_NAME.to_owned()], None,
        ).unwrap();

        assert_eq!(saved["status"], "saved");
        assert_eq!(saved["documentId"], document_id);
        assert_eq!(saved["name"], "copy.md");
        assert_eq!(fs::read(&source).unwrap(), b"original source");
        assert_eq!(fs::read(&destination).unwrap(), markdown.as_bytes());
        assert_eq!(read_image(&documents, &format!("/{document_id}/assets/{IMAGE_NAME}")).unwrap().1, IMAGE);
        assert_eq!(fs::read_dir(destination_directory.path()).unwrap().count(), 2,
            "Save As leaves the document and assets folder without a staging file");
    }

    #[test]
    fn streamed_save_as_cancels_safely_replaces_existing_target_and_rebinds_same_path() {
        let source_directory = tempfile::tempdir().unwrap();
        let destination_directory = tempfile::tempdir().unwrap();
        let source = source_directory.path().join("source.md");
        let destination = destination_directory.path().join("copy.md");
        fs::write(&source, "original source").unwrap();
        fs::write(&destination, "approved old destination").unwrap();

        let mut document = open_document_record(source.clone()).unwrap();
        document.encoding_verified = true;
        let mut documents = Documents::default();
        let mut entry = register_document_record(&mut documents, document);
        let document_id = entry["documentId"].as_str().unwrap().to_owned();
        attach_file_session(&mut documents, "main", &mut entry).unwrap();

        let cancelled = begin_stream_save_as_to_path(
            &mut documents, "main", &document_id, false, "\n", destination.clone(),
        ).unwrap();
        let cancelled_id = cancelled["saveId"].as_str().unwrap().to_owned();
        write_stream_save(&mut documents, "main", &cancelled_id, 0, b"cancelled draft").unwrap();
        cancel_stream_save(&mut documents, "main", &cancelled_id);
        assert_eq!(fs::read(&destination).unwrap(), b"approved old destination",
            "cancelling Save As leaves an existing target untouched");
        assert_eq!(fs::read(&source).unwrap(), b"original source");
        assert_eq!(fs::read_dir(destination_directory.path()).unwrap().count(), 1,
            "cancellation removes only the transaction's temporary file");

        let begun = begin_stream_save_as_to_path(
            &mut documents, "main", &document_id, false, "\n", destination.clone(),
        ).unwrap();
        let save_id = begun["saveId"].as_str().unwrap().to_owned();
        write_stream_save(&mut documents, "main", &save_id, 0, b"saved to new path").unwrap();
        let saved = commit_stream_save_with_media(
            &mut documents, "main", &save_id, 1, 17, &[], &[], None,
        ).unwrap();
        assert_eq!(saved["status"], "saved");
        assert!(saved["fileSession"].is_object(), "Save As rebinds the existing document session");
        assert_eq!(fs::read(&source).unwrap(), b"original source");
        assert_eq!(fs::read(&destination).unwrap(), b"saved to new path",
            "Save As atomically replaces an existing destination");

        let same_path = begin_stream_save_as_to_path(
            &mut documents, "main", &document_id, false, "\n", destination.clone(),
        ).unwrap();
        let same_path_id = same_path["saveId"].as_str().unwrap().to_owned();
        write_stream_save(&mut documents, "main", &same_path_id, 0, b"saved to same path").unwrap();
        let saved_same_path = commit_stream_save_with_media(
            &mut documents, "main", &same_path_id, 1, 18, &[], &[], None,
        ).unwrap();
        assert_eq!(saved_same_path["status"], "saved");
        assert_eq!(fs::read(&destination).unwrap(), b"saved to same path",
            "Save As to the current path safely replaces the active document");
        assert_eq!(fs::read(&source).unwrap(), b"original source");
    }

    #[test]
    fn streamed_save_as_rolls_back_partial_media_and_its_new_assets_directory() {
        const IMAGE_NAME: &str = "mv-12345678-1234-1234-1234-123456789abc.png";
        const MISSING_IMAGE_NAME: &str = "mv-12345678-1234-1234-1234-123456789abd.png";
        const IMAGE: &[u8] = b"\x89PNG\r\n\x1a\npayload";
        let source_directory = tempfile::tempdir().unwrap();
        let destination_directory = tempfile::tempdir().unwrap();
        let source = source_directory.path().join("source.md");
        let destination = destination_directory.path().join("copy.md");
        fs::write(&source, "source").unwrap();
        fs::write(&destination, "destination").unwrap();
        crate::image_assets::write_staged_image(&source, IMAGE_NAME, IMAGE).unwrap();

        let documents = Documents::default();
        let references = [IMAGE_NAME.to_owned(), MISSING_IMAGE_NAME.to_owned()];
        let error = copy_stream_save_images(&documents, &source, &destination, &references, &references);

        assert!(error.is_err(), "a missing required image aborts Save As staging");
        assert!(!destination_directory.path().join("assets").exists(),
            "rollback removes the newly created assets directory after removing its staged image");
        assert_eq!(fs::read(&destination).unwrap(), b"destination",
            "failed media staging leaves the destination Markdown untouched");
    }

    #[test]
    fn streamed_save_as_preserves_a_preexisting_sidecar_on_conflict() {
        const IMAGE_NAME: &str = "mv-12345678-1234-1234-1234-123456789abc.png";
        const SOURCE_IMAGE: &[u8] = b"\x89PNG\r\n\x1a\nsource image";
        const EXISTING_IMAGE: &[u8] = b"\x89PNG\r\n\x1a\nexisting image";
        let source_directory = tempfile::tempdir().unwrap();
        let destination_directory = tempfile::tempdir().unwrap();
        let source = source_directory.path().join("source.md");
        let destination = destination_directory.path().join("copy.md");
        fs::write(&source, "source").unwrap();
        fs::write(&destination, "destination").unwrap();
        crate::image_assets::write_staged_image(&source, IMAGE_NAME, SOURCE_IMAGE).unwrap();
        crate::image_assets::write_staged_image(&destination, IMAGE_NAME, EXISTING_IMAGE).unwrap();

        let documents = Documents::default();
        let references = [IMAGE_NAME.to_owned()];
        let result = copy_stream_save_images(&documents, &source, &destination, &references, &references);

        assert!(result.is_err(), "conflicting existing managed media aborts the staged Save As");
        assert_eq!(crate::image_assets::read_managed_image(&destination, IMAGE_NAME).unwrap(), EXISTING_IMAGE,
            "rollback never deletes or replaces a pre-existing sidecar");
        assert_eq!(fs::read(&destination).unwrap(), b"destination");
    }

    #[test]
    fn streamed_save_as_preserves_a_destination_changed_during_transfer() {
        let source_directory = tempfile::tempdir().unwrap();
        let destination_directory = tempfile::tempdir().unwrap();
        let source = source_directory.path().join("source.md");
        let destination = destination_directory.path().join("copy.md");
        fs::write(&source, "original source").unwrap();
        fs::write(&destination, "approved old destination").unwrap();

        let mut document = open_document_record(source.clone()).unwrap();
        document.encoding_verified = true;
        let mut documents = Documents::default();
        let entry = register_document_record(&mut documents, document);
        let document_id = entry["documentId"].as_str().unwrap().to_owned();
        let begun = begin_stream_save_as_to_path(
            &mut documents, "main", &document_id, false, "\n", destination.clone(),
        ).unwrap();
        let save_id = begun["saveId"].as_str().unwrap().to_owned();
        write_stream_save(&mut documents, "main", &save_id, 0, b"our draft").unwrap();
        fs::write(&destination, "external destination change").unwrap();

        assert!(commit_stream_save_with_media(
            &mut documents, "main", &save_id, 1, 9, &[], &[], None,
        ).is_err());
        assert_eq!(fs::read(&source).unwrap(), b"original source");
        assert_eq!(fs::read(&destination).unwrap(), b"external destination change");
        assert_eq!(fs::read_dir(destination_directory.path()).unwrap().count(), 1,
            "a destination conflict removes the staged Save As file");
    }

    #[test]
    fn streamed_save_conflicts_and_cancel_discard_staged_files() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("streamed.md");
        fs::write(&path, b"original").unwrap();
        let mut document = open_document_record(path.clone()).unwrap();
        document.encoding_verified = true;
        let mut documents = Documents::default();
        let entry = register_document_record(&mut documents, document);
        let document_id = entry["documentId"].as_str().unwrap().to_owned();

        let cancelled = begin_stream_save(&mut documents, "main", &document_id, false, "\n").unwrap();
        let cancelled_id = cancelled["saveId"].as_str().unwrap().to_owned();
        write_stream_save(&mut documents, "main", &cancelled_id, 0, b"discard").unwrap();
        cancel_stream_save(&mut documents, "main", &cancelled_id);
        assert_eq!(fs::read_dir(directory.path()).unwrap().count(), 1);

        let begun = begin_stream_save(&mut documents, "main", &document_id, false, "\n").unwrap();
        let save_id = begun["saveId"].as_str().unwrap().to_owned();
        write_stream_save(&mut documents, "main", &save_id, 0, b"our version").unwrap();
        fs::write(&path, b"external version").unwrap();
        assert!(commit_stream_save(&mut documents, "main", &save_id, 1, 11).is_err());
        assert_eq!(fs::read(&path).unwrap(), b"external version");
        assert_eq!(fs::read_dir(directory.path()).unwrap().count(), 1);
    }

    #[test]
    fn save_detects_external_changes_and_preserves_contents() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("document.md");
        fs::write(&path, b"external change").unwrap();
        assert!(replace_document(&path, b"draft", Some(b"original")).is_err());
        assert_eq!(fs::read(&path).unwrap(), b"external change");
        assert!(replace_document(&path, b"draft", None).is_err());
        assert_eq!(fs::read(&path).unwrap(), b"external change");
        replace_document(&path, b"draft", Some(b"external change")).unwrap();
        assert_eq!(fs::read(&path).unwrap(), b"draft");
    }

    #[cfg(unix)]
    #[test]
    fn save_rejects_symbolic_links() {
        use std::os::unix::fs::symlink;
        let directory = tempfile::tempdir().unwrap();
        let target = directory.path().join("target.md");
        let link = directory.path().join("link.md");
        fs::write(&target, b"original").unwrap();
        symlink(&target, &link).unwrap();
        assert!(replace_document(&link, b"draft", Some(b"original")).is_err());
        assert_eq!(fs::read(&target).unwrap(), b"original");
    }

    #[cfg(unix)]
    #[test]
    fn read_only_documents_are_not_replaced() {
        use std::os::unix::fs::PermissionsExt;
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("document.md");
        fs::write(&path, b"original").unwrap();
        fs::set_permissions(&path, fs::Permissions::from_mode(0o444)).unwrap();
        // Privileged users can write read-only files, so test only where the OS denies it.
        if fs::OpenOptions::new().write(true).open(&path).is_err() {
            assert!(replace_document(&path, b"draft", Some(b"original")).is_err());
            assert_eq!(fs::read(&path).unwrap(), b"original");
        }
    }

    #[cfg(unix)]
    #[test]
    fn images_cannot_follow_symlinks_outside_document_directory() {
        use std::os::unix::fs::symlink;
        let directory = tempfile::tempdir().unwrap();
        let outside = tempfile::tempdir().unwrap();
        let path = directory.path().join("document.md");
        let target = outside.path().join("outside.png");
        fs::write(&path, "text").unwrap();
        fs::write(&target, b"private").unwrap();
        symlink(&target, directory.path().join("linked.png")).unwrap();
        let mut documents = Documents::default();
        open_path(&mut documents, path).unwrap();
        assert!(read_image(&documents, "/1/linked.png").is_none());
    }
}
