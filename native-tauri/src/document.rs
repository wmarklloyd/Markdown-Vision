use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    collections::{BTreeSet, HashMap, VecDeque},
    fs::{self, File},
    io::{Read, Seek, SeekFrom, Write},
    path::{Path, PathBuf},
    sync::{atomic::{AtomicBool, Ordering}, Arc, Mutex},
    time::{SystemTime, UNIX_EPOCH},
};
use tauri::{ipc::{InvokeBody, Request, Response}, Manager, State};

/// The page reads and hashes a file in blocks of this size.
const DOCUMENT_READ_BYTES: usize = 256 * 1024;
/// The most one read request returns: the page reads ahead while it scans.
const DOCUMENT_BATCH_BYTES: u64 = 4 * 1024 * 1024;
const SAVE_CHUNK_BYTES: usize = 4 * 1024 * 1024;
const READ_ERROR: &str = "Markdown Vision could not read this file.";
const SAVE_ERROR: &str = "The save request could not be completed.";
const CHANGED_ERROR: &str = "The destination changed on disk. Use Save As to preserve your edits.";
const CLOSED_ERROR: &str = "The document is no longer open. Use Save As.";
const LINK_ERROR: &str = "Saving through a symbolic link is not supported. Use Save As.";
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
    /// Signs recovery tickets (see `recovery_ticket`).
    recovery_key: Option<[u8; 32]>,
    /// Where open files are copied, so that a change by another program
    /// cannot take the open document away (see `keep_private_copy`).
    private_copies: Option<PathBuf>,
}

impl Documents {
    /// The folder of the open document.
    pub fn current_directory(&self) -> Option<PathBuf> {
        self.current.as_ref().and_then(|document| document.path.parent()).map(Path::to_path_buf).filter(|folder| folder.is_dir())
    }
}

struct DocumentReadSession {
    owner: String,
    file: Mutex<SessionFile>,
    byte_length: u64,
    snapshot: FileSnapshot,
    cancelled: AtomicBool,
}

struct SessionFile {
    file: File,
    /// The app's own copy, which no other program changes.
    private: bool,
}

struct StreamSaveSession {
    owner: String,
    /// The open document, or None for a new one, which gets its identifier
    /// from its first save.
    document_id: Option<String>,
    source: Option<PathBuf>,
    destination: PathBuf,
    destination_snapshot: Option<FileSnapshot>,
    save_as: bool,
    bom: bool,
    ending: &'static str,
    writer: Arc<Mutex<SaveWriter>>,
}

/// The staged file of one save. It has its own lock, so a long write does not
/// hold up the rest of the app.
struct SaveWriter {
    temp: tempfile::NamedTempFile,
    next_sequence: u64,
    written_bytes: u64,
    hash: ContentHasher,
}

impl SaveWriter {
    fn new(temp: tempfile::NamedTempFile) -> Self {
        Self { temp, next_sequence: 0, written_bytes: 0, hash: ContentHasher::default() }
    }

    fn expect(&self, sequence: u64, length: u64) -> Result<u64, String> {
        if sequence != self.next_sequence || length == 0 { return Err(SAVE_ERROR.into()); }
        self.written_bytes.checked_add(length).filter(|total| *total <= MAX_SAFE_DOCUMENT_OFFSET)
            .ok_or_else(|| READ_ERROR.to_string())
    }

    fn append(&mut self, sequence: u64, bytes: &[u8]) -> Result<(), String> {
        if bytes.len() > SAVE_CHUNK_BYTES { return Err(SAVE_ERROR.into()); }
        let total = self.expect(sequence, bytes.len() as u64)?;
        // A write that fails part way leaves a save that accepts nothing more.
        self.next_sequence = u64::MAX;
        self.temp.write_all(bytes).map_err(|error| error.to_string())?;
        self.hash.update(bytes);
        self.written_bytes = total;
        self.next_sequence = sequence + 1;
        Ok(())
    }

    /// Copies a range of the open file: text the document holds unchanged.
    fn copy(&mut self, sequence: u64, source: &DocumentReadSession, start: u64, length: u64) -> Result<(), String> {
        let total = self.expect(sequence, length)?;
        let end = start.checked_add(length).filter(|end| *end <= source.byte_length).ok_or(SAVE_ERROR)?;
        self.next_sequence = u64::MAX;
        let mut offset = start;
        while offset < end {
            let count = (end - offset).min(SAVE_CHUNK_BYTES as u64);
            let bytes = read_session_bytes(source, offset, count as usize)?;
            self.temp.write_all(&bytes).map_err(|error| error.to_string())?;
            self.hash.update(&bytes);
            offset += count;
        }
        self.written_bytes = total;
        self.next_sequence = sequence + 1;
        Ok(())
    }
}

/// The content hash the page computes while it reads a file
/// ("sha256-chain-v1"): each 256 KiB block is hashed after the digest of the
/// blocks before it.
#[derive(Default)]
struct ContentHasher {
    digest: [u8; 32],
    block: Vec<u8>,
    blocks: u64,
}

impl ContentHasher {
    fn advance(&mut self, block: &[u8]) {
        self.digest = Sha256::new().chain_update(self.digest).chain_update(block).finalize().into();
        self.blocks += 1;
    }

    fn update(&mut self, mut bytes: &[u8]) {
        while !bytes.is_empty() {
            if self.block.is_empty() && bytes.len() >= DOCUMENT_READ_BYTES {
                let (block, rest) = bytes.split_at(DOCUMENT_READ_BYTES);
                self.advance(block);
                bytes = rest;
                continue;
            }
            let (part, rest) = bytes.split_at(bytes.len().min(DOCUMENT_READ_BYTES - self.block.len()));
            self.block.extend_from_slice(part);
            bytes = rest;
            if self.block.len() == DOCUMENT_READ_BYTES {
                let mut block = std::mem::take(&mut self.block);
                self.advance(&block);
                block.clear();
                self.block = block;
            }
        }
    }

    fn finish(mut self) -> String {
        let block = std::mem::take(&mut self.block);
        if !block.is_empty() || self.blocks == 0 { self.advance(&block); }
        self.digest.iter().map(|byte| format!("{byte:02x}")).collect()
    }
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
        file: Mutex::new(SessionFile { file, private: false }),
        byte_length,
        snapshot,
        cancelled: AtomicBool::new(false),
    });
    documents.read_sessions.insert(id.clone(), session);
    let mut info = json!({ "id": id, "byteLength": byte_length, "chunkBytes": DOCUMENT_READ_BYTES,
        "contentHashAlgorithm": "sha256-chain-v1" });
    if let Some(ticket) = documents.recovery_key.as_ref().and_then(|key| recovery_ticket(key, path)) {
        info["recoveryTicket"] = json!(ticket);
    }
    Ok(info)
}

/// Moves a session onto the app's own copy of the file. The document on
/// screen is read from the file as needed, and these systems let another
/// program rewrite a file that is open; without the copy, the text (and the
/// edits that apply to it) would be gone before Save As could keep it. The
/// copy shares the file's storage where the file system can, and its name is
/// removed at once, so it goes away with the session.
fn keep_private_copy(session: &DocumentReadSession, path: &Path, folder: &Path) -> std::io::Result<()> {
    fs::create_dir_all(folder)?;
    let staging = tempfile::Builder::new().prefix("open-").tempdir_in(folder)?;
    let copied = staging.path().join("document");
    copy_file(path, &copied, &session.cancelled)?;
    let copy = File::open(&copied)?;
    let length = copy.metadata()?.len();
    drop(staging);
    let mut current = session.file.lock().map_err(|_| std::io::ErrorKind::Other)?;
    // The copy was made from the path: it is the open file only if that file
    // is still there, unchanged.
    let unchanged = |metadata: fs::Metadata| file_snapshot(&metadata) == session.snapshot;
    if length == session.byte_length && unchanged(fs::metadata(path)?) && unchanged(current.file.metadata()?) {
        *current = SessionFile { file: copy, private: true };
    }
    Ok(())
}

#[cfg(target_os = "macos")]
fn copy_file(from: &Path, to: &Path, _cancelled: &AtomicBool) -> std::io::Result<()> {
    // Clones the file on APFS.
    fs::copy(from, to).map(|_| ())
}

#[cfg(not(target_os = "macos"))]
fn copy_file(from: &Path, to: &Path, cancelled: &AtomicBool) -> std::io::Result<()> {
    // Copied in parts, so closing the document stops it. On Linux each part
    // is a copy_file_range, which shares storage on Btrfs and XFS.
    let mut source = File::open(from)?;
    let mut target = File::create(to)?;
    loop {
        if cancelled.load(Ordering::Acquire) { return Err(std::io::ErrorKind::Interrupted.into()); }
        if std::io::copy(&mut Read::by_ref(&mut source).take(64 * 1024 * 1024), &mut target)? == 0 { return Ok(()); }
    }
}

/// Sets up what needs the app's folders: the key that signs recovery tickets
/// and the place for private copies.
pub fn configure(documents: &mut Documents, config: Option<PathBuf>, cache: Option<PathBuf>) {
    documents.recovery_key = config.and_then(|folder| read_recovery_key(&folder.join("recovery-key")).ok());
    documents.private_copies = cache.map(|folder| folder.join("open-documents"));
}

#[cfg(unix)]
fn read_recovery_key(path: &Path) -> std::io::Result<[u8; 32]> {
    use std::os::unix::fs::OpenOptionsExt;
    if let Ok(stored) = fs::read(path) {
        if let Ok(key) = stored.try_into() { return Ok(key); }
    }
    let mut key = [0u8; 32];
    File::open("/dev/urandom")?.read_exact(&mut key)?;
    if let Some(folder) = path.parent() { fs::create_dir_all(folder)?; }
    let _ = fs::remove_file(path);
    fs::OpenOptions::new().write(true).create_new(true).mode(0o600).open(path)?.write_all(&key)?;
    Ok(key)
}

#[cfg(not(unix))]
fn read_recovery_key(_path: &Path) -> std::io::Result<[u8; 32]> {
    Err(std::io::ErrorKind::Unsupported.into())
}

#[cfg(unix)]
fn path_bytes(path: &Path) -> Option<Vec<u8>> {
    use std::os::unix::ffi::OsStrExt;
    Some(path.as_os_str().as_bytes().to_vec())
}

#[cfg(unix)]
fn path_from_bytes(bytes: &[u8]) -> Option<PathBuf> {
    use std::os::unix::ffi::OsStrExt;
    Some(PathBuf::from(std::ffi::OsStr::from_bytes(bytes)))
}

#[cfg(not(unix))]
fn path_bytes(path: &Path) -> Option<Vec<u8>> { path.to_str().map(|text| text.as_bytes().to_vec()) }

#[cfg(not(unix))]
fn path_from_bytes(bytes: &[u8]) -> Option<PathBuf> { std::str::from_utf8(bytes).ok().map(PathBuf::from) }

/// HMAC-SHA256.
fn ticket_signature(key: &[u8; 32], message: &[u8]) -> [u8; 32] {
    let pad = |value: u8| {
        let mut block = [value; 64];
        for (byte, secret) in block.iter_mut().zip(key) { *byte ^= secret; }
        block
    };
    let inner = Sha256::new().chain_update(pad(0x36)).chain_update(message).finalize();
    Sha256::new().chain_update(pad(0x5c)).chain_update(inner).finalize().into()
}

/// A document path signed for the page's edit journal. The page cannot make
/// one for a path it was not given, so `open_recovery_document` reopens only
/// files the user opened.
fn recovery_ticket(key: &[u8; 32], path: &Path) -> Option<String> {
    let path = path_bytes(path)?;
    Some(BASE64.encode([&ticket_signature(key, &path)[..], &path].concat()))
}

fn open_recovery_ticket(key: &[u8; 32], ticket: &str) -> Option<PathBuf> {
    if ticket.len() > 16_384 { return None; }
    let bytes = BASE64.decode(ticket).ok()?;
    let (signature, path) = bytes.split_at_checked(32)?;
    let expected = ticket_signature(key, path);
    let difference = signature.iter().zip(expected).fold(0u8, |all, (a, b)| all | (a ^ b));
    if difference != 0 || path.is_empty() { return None; }
    path_from_bytes(path)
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

fn line_ending(text: &str) -> Option<&'static str> {
    match text { "\n" => Some("\n"), "\r\n" => Some("\r\n"), "\r" => Some("\r"), _ => None }
}

/// Stages a save beside its destination, with the permissions of the file it
/// replaces.
fn stage_save(destination: &Path, expected: Option<&FileSnapshot>) -> Result<tempfile::NamedTempFile, String> {
    let parent = destination.parent().ok_or("Invalid destination")?;
    let temp = tempfile::NamedTempFile::new_in(parent).map_err(|error| error.to_string())?;
    if let Some(expected) = expected {
        // A writable folder must not bypass the file's own write permission.
        let current = fs::OpenOptions::new().write(true).open(destination).map_err(|error| error.to_string())?;
        let metadata = current.metadata().map_err(|error| error.to_string())?;
        if file_snapshot(&metadata) != *expected { return Err(CHANGED_ERROR.into()); }
        temp.as_file().set_permissions(metadata.permissions()).map_err(|error| error.to_string())?;
    }
    Ok(temp)
}

fn add_stream_save(documents: &mut Documents, session: StreamSaveSession) -> Value {
    documents.stream_save_sequence = documents.stream_save_sequence.wrapping_add(1);
    let clock = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_nanos();
    let save_id = format!("{}-{}", documents.stream_save_sequence, clock);
    documents.stream_saves.insert(save_id.clone(), session);
    json!({ "status": "ready", "saveId": save_id })
}

fn begin_stream_save(
    documents: &mut Documents, owner: &str, document_id: &str, bom: bool, ending: &str,
) -> Result<Value, String> {
    let ending = line_ending(ending).ok_or(SAVE_ERROR)?;
    let current = current_for_save(documents, Some(document_id), false)?.ok_or(CLOSED_ERROR)?;
    if current.bom != bom || current.ending != ending { return Err(READ_ERROR.into()); }
    let (path, expected) = (current.path.clone(), current.snapshot.clone());
    if save_destination_snapshot(&path)?.as_ref() != Some(&expected) { return Err(CHANGED_ERROR.into()); }
    let temp = stage_save(&path, Some(&expected))?;
    Ok(add_stream_save(documents, StreamSaveSession {
        owner: owner.to_owned(),
        document_id: Some(document_id.to_owned()),
        source: Some(path.clone()),
        destination: path,
        destination_snapshot: Some(expected),
        save_as: false,
        bom,
        ending,
        writer: Arc::new(Mutex::new(SaveWriter::new(temp))),
    }))
}

/// Save As. The open document's own file may have changed or gone: the text
/// comes from the page and the session, so the user can always keep it.
fn begin_stream_save_as_to_path(
    documents: &mut Documents,
    owner: &str,
    document_id: Option<&str>,
    bom: bool,
    ending: &str,
    destination: PathBuf,
) -> Result<Value, String> {
    let ending = line_ending(ending).ok_or(SAVE_ERROR)?;
    if documents.stream_saves.values().any(|save| save.owner == owner && save.document_id.as_deref() == document_id) {
        return Err(SAVE_ERROR.into());
    }
    let source = match document_id {
        None => None,
        Some(id) => {
            let current = current_for_save(documents, Some(id), true)?.ok_or(CLOSED_ERROR)?;
            // A copy of a file that cannot be saved in place has no mark, and
            // LF or the file's own line ending.
            let encoding_matches = if current.editable { current.bom == bom && current.ending == ending }
                else { !bom && (ending == "\n" || ending == current.ending) };
            if !current.encoding_verified || !encoding_matches { return Err(READ_ERROR.into()); }
            Some(current.path.clone())
        }
    };
    let destination = std::path::absolute(destination).map_err(|error| error.to_string())?;
    let parent = destination.parent().ok_or("Invalid destination")?.canonicalize()
        .map_err(|error| error.to_string())?;
    let destination = parent.join(destination.file_name().ok_or("Invalid destination")?);
    let destination_snapshot = save_destination_snapshot(&destination)?;
    let temp = stage_save(&destination, destination_snapshot.as_ref())?;
    Ok(add_stream_save(documents, StreamSaveSession {
        owner: owner.to_owned(),
        document_id: document_id.map(str::to_owned),
        source,
        destination,
        destination_snapshot,
        save_as: true,
        bom,
        ending,
        writer: Arc::new(Mutex::new(SaveWriter::new(temp))),
    }))
}

fn save_destination_snapshot(path: &Path) -> Result<Option<FileSnapshot>, String> {
    match fs::symlink_metadata(path) {
        Ok(metadata) if metadata.file_type().is_symlink() => Err(LINK_ERROR.into()),
        Ok(metadata) if !metadata.is_file() => Err("Invalid destination".into()),
        Ok(metadata) => Ok(Some(file_snapshot(&metadata))),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(error.to_string()),
    }
}

fn save_writer(documents: &Documents, owner: &str, save_id: &str) -> Result<Arc<Mutex<SaveWriter>>, String> {
    documents.stream_saves.get(save_id).filter(|session| session.owner == owner)
        .map(|session| session.writer.clone()).ok_or_else(|| SAVE_ERROR.to_string())
}

/// What the page reports about a finished save, and the managed images the
/// text refers to (Save As copies them to the new place).
#[derive(Default)]
struct SaveCommit<'a> {
    chunk_count: u64,
    written_bytes: u64,
    image_references: &'a [String],
    required_image_references: &'a [String],
    location_file: Option<&'a Path>,
}

fn commit_stream_save(
    documents: &mut Documents, owner: &str, save_id: &str, commit: SaveCommit,
) -> Result<Value, String> {
    if documents.stream_saves.get(save_id).is_none_or(|session| session.owner != owner) {
        return Err(SAVE_ERROR.into());
    }
    let session = documents.stream_saves.remove(save_id).ok_or(SAVE_ERROR)?;
    let writer = Arc::try_unwrap(session.writer).map_err(|_| SAVE_ERROR)?
        .into_inner().map_err(|_| SAVE_ERROR)?;
    if writer.next_sequence != commit.chunk_count || writer.written_bytes != commit.written_bytes {
        return Err(SAVE_ERROR.into());
    }
    if let Some(id) = session.document_id.as_deref() {
        let current = current_for_save(documents, Some(id), session.save_as)?.ok_or(CLOSED_ERROR)?;
        if Some(&current.path) != session.source.as_ref() || !current.encoding_verified
            || (current.editable && (current.bom != session.bom || current.ending != session.ending)) {
            return Err(CHANGED_ERROR.into());
        }
    }
    let destination = session.destination.as_path();
    let expected = session.destination_snapshot.as_ref();
    if save_destination_snapshot(destination)?.as_ref() != expected { return Err(CHANGED_ERROR.into()); }
    writer.temp.as_file().sync_all().map_err(|error| error.to_string())?;

    let (created_images, created_assets_directory) = if session.save_as {
        copy_stream_save_images(documents, session.source.as_deref(), destination,
            commit.image_references, commit.required_image_references)?
    } else {
        if !commit.image_references.is_empty() || !commit.required_image_references.is_empty() {
            return Err(SAVE_ERROR.into());
        }
        (Vec::new(), None)
    };
    if !save_destination_snapshot(destination).is_ok_and(|snapshot| snapshot.as_ref() == expected) {
        remove_stream_save_images(&created_images, created_assets_directory.as_deref());
        return Err(CHANGED_ERROR.into());
    }

    let content_hash = writer.hash.finish();
    let published = if expected.is_some() { writer.temp.persist(destination) } else { writer.temp.persist_noclobber(destination) };
    if let Err(error) = published {
        // The open document keeps its read session.
        remove_stream_save_images(&created_images, created_assets_directory.as_deref());
        return Err(error.error.to_string());
    }
    close_read_sessions_for_owner(documents, owner);

    // The file is saved. Anything below that fails leaves the page to reopen it.
    let Ok(mut document) = open_document_record(destination.to_path_buf()) else {
        return Ok(json!({ "status": "saved", "documentId": session.document_id }));
    };
    let unchanged = document.snapshot.byte_length == commit.written_bytes;
    document.bom = session.bom;
    document.ending = session.ending;
    document.encoding_verified = true;
    let mut result = match session.document_id {
        Some(id) => {
            document.id = id;
            let entry = document_entry(&document);
            documents.current = Some(document);
            entry
        }
        None => register_document_record(documents, document),
    };
    if session.save_as {
        documents.staged_images.retain(|(name, _)| !commit.image_references.contains(name));
        if let (Some(location_file), Some(directory)) = (commit.location_file, destination.parent()) {
            let _ = remember_open_directory(location_file, directory);
        }
    }
    let mut file_session = file_session_info(documents, owner, destination).ok();
    if let Some(info) = file_session.as_mut().filter(|_| unchanged) {
        // The staged bytes were hashed as they were written, so the page can
        // keep the index it built while saving instead of reading them again.
        info["committedIndexEligible"] = json!(true);
        info["contentHash"] = json!(content_hash);
    }
    result["status"] = json!("saved");
    result["contentHash"] = json!(content_hash);
    result["fileSession"] = json!(file_session);
    Ok(result)
}

fn copy_stream_save_images(
    documents: &Documents,
    source: Option<&Path>,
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
        let on_disk = if staged.is_none() {
            source.and_then(|source| crate::image_assets::read_managed_image(source, &name))
        } else { None };
        let bytes = staged.or(on_disk.as_deref());
        let Some(bytes) = bytes else {
            if required.contains(&name) {
                remove_stream_save_images(&created, created_assets_directory.as_deref());
                return Err("The save request could not be completed.".into());
            }
            continue;
        };
        if !required.contains(&name) {
            if optional_bytes.saturating_add(bytes.len()) > crate::image_assets::MAX_STAGED_IMAGE_BYTES { continue; }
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

/// Reads up to `length` bytes of an open file; fewer at its end.
fn read_session_range(session: &DocumentReadSession, offset: u64, length: u64) -> Result<Vec<u8>, String> {
    let available = session.byte_length.checked_sub(offset).ok_or(READ_ERROR)?;
    read_session_bytes(session, offset, available.min(length) as usize)
}

fn read_session_bytes(session: &DocumentReadSession, offset: u64, length: usize) -> Result<Vec<u8>, String> {
    let mut bytes = vec![0; length];
    let mut current = session.file.lock().map_err(|_| READ_ERROR)?;
    if session.cancelled.load(Ordering::Acquire) { return Err(READ_ERROR.into()); }
    current.file.seek(SeekFrom::Start(offset)).map_err(|_| READ_ERROR)?;
    current.file.read_exact(&mut bytes).map_err(|_| READ_ERROR)?;
    // Checked after the read, so a change during it is seen too.
    if !current.private && !same_contents(&current.file, session) { return Err(READ_ERROR.into()); }
    if session.cancelled.load(Ordering::Acquire) { return Err(READ_ERROR.into()); }
    Ok(bytes)
}

/// Whether the open file still has the contents it was opened with. Its
/// change time also moves when another program replaces or deletes the file;
/// the open file then still holds the old contents, so that is not compared.
fn same_contents(file: &File, session: &DocumentReadSession) -> bool {
    file.metadata().is_ok_and(|metadata| {
        let now = file_snapshot(&metadata);
        now.byte_length == session.snapshot.byte_length && now.modified == session.snapshot.modified
    })
}

pub fn current_path(documents: &Documents, document_id: Option<&str>) -> Option<PathBuf> {
    documents.current.as_ref()
        .filter(|document| Some(document.id.as_str()) == document_id)
        .map(|document| document.path.clone())
}

/// The bytes of a request: sent raw, or as a JSON array where the system's web
/// view cannot send a raw body.
fn request_bytes(request: &Request<'_>) -> Result<Vec<u8>, String> {
    match request.body() {
        InvokeBody::Raw(bytes) => Ok(bytes.clone()),
        InvokeBody::Json(Value::Array(values)) => values.iter()
            .map(|value| value.as_u64().and_then(|byte| u8::try_from(byte).ok()))
            .collect::<Option<Vec<u8>>>().ok_or_else(|| SAVE_ERROR.to_string()),
        InvokeBody::Json(_) => Err(SAVE_ERROR.into()),
    }
}

fn request_header(request: &Request<'_>, name: &str) -> Result<String, String> {
    request.headers().get(name).and_then(|value| value.to_str().ok()).map(str::to_owned)
        .ok_or_else(|| SAVE_ERROR.to_string())
}

#[tauri::command]
pub fn stage_image(state: State<'_, Mutex<Documents>>, request: Request<'_>) -> Result<(), String> {
    let name = request_header(&request, "mv-image-name")?;
    let bytes = request_bytes(&request)?;
    if !crate::image_assets::valid_image(&name, &bytes) { return Err(SAVE_ERROR.into()); }
    let mut documents = state.lock().map_err(|e| e.to_string())?;
    if let Some((_, existing)) = documents.staged_images.iter().find(|(entry, _)| entry == &name) {
        return if *existing == bytes { Ok(()) } else { Err(SAVE_ERROR.into()) };
    }
    let staged_size: usize = documents.staged_images.iter().map(|(_, image)| image.len()).sum();
    if staged_size.saturating_add(bytes.len()) > crate::image_assets::MAX_STAGED_IMAGE_BYTES { return Err(SAVE_ERROR.into()); }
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

fn document_entry(document: &OpenDocument) -> Value {
    let name = document.path.file_name().unwrap_or_default().to_string_lossy().into_owned();
    let scheme = if cfg!(windows) { "http://mvimage.localhost" } else { "mvimage://localhost" };
    json!({ "name": name, "documentId": document.id, "imageBase": format!("{scheme}/{}/", document.id) })
}

fn register_document_record(documents: &mut Documents, mut document: OpenDocument) -> Value {
    documents.sequence += 1;
    document.id = documents.sequence.to_string();
    let entry = document_entry(&document);
    documents.current = Some(document);
    entry
}

#[cfg(any(test, not(any(target_os = "macos", target_os = "linux"))))]
fn open_record_path(documents: &mut Documents, path: PathBuf) -> Result<Value, String> {
    let document = open_document_record(path)?;
    documents.staged_images.clear();
    Ok(register_document_record(documents, document))
}

async fn read_and_register(
    state: &Mutex<Documents>, path: PathBuf, sequence: u64, owner: &str,
) -> Result<Option<Value>, String> {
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

/// The path a test build's driver gives in place of a file dialog.
pub fn test_path(_name: &str) -> Option<PathBuf> {
    #[cfg(feature = "qa")]
    return crate::qa::path(_name);
    #[cfg(not(feature = "qa"))]
    None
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
    let path = match test_path("MARKDOWN_VISION_TEST_OPEN_PATH") {
        Some(path) => Some(path),
        None => dialog.pick_file().await.map(|file| file.path().to_path_buf()),
    };
    let Some(path) = path else { return Ok(None) };
    if let (Some(location_file), Some(directory)) = (location_file, path.parent()) {
        let _ = remember_open_directory(&location_file, directory);
    }
    let _ = window.eval("window.__markdownVisionDocumentSelected?.()");
    let Some(entry) = read_and_register(state.inner(), path, sequence, window.label()).await? else {
        return Ok(None);
    };
    Ok(Some(entry))
}

/// Reopens the file a recovery ticket names, to apply an edit journal to it.
#[tauri::command]
pub async fn open_recovery_document(
    window: tauri::WebviewWindow, state: State<'_, Mutex<Documents>>, ticket: String,
) -> Result<Option<Value>, String> {
    let (path, sequence) = {
        let documents = state.lock().map_err(|error| error.to_string())?;
        let path = documents.recovery_key.as_ref().and_then(|key| open_recovery_ticket(key, &ticket));
        (path, documents.sequence)
    };
    let Some(path) = path else { return Ok(None) };
    read_and_register(state.inner(), path, sequence, window.label()).await
}

fn owned_read_session(documents: &Documents, owner: &str, id: &str) -> Result<Arc<DocumentReadSession>, String> {
    documents.read_sessions.get(id).filter(|session| session.owner == owner).cloned()
        .ok_or_else(|| READ_ERROR.to_string())
}

#[tauri::command]
pub async fn read_document_range(
    window: tauri::WebviewWindow,
    state: State<'_, Mutex<Documents>>,
    id: String,
    offset: u64,
    length: u64,
) -> Result<Response, String> {
    let session = {
        let documents = state.lock().map_err(|error| error.to_string())?;
        owned_read_session(&documents, window.label(), &id)?
    };
    let length = length.clamp(1, DOCUMENT_BATCH_BYTES);
    tauri::async_runtime::spawn_blocking(move || read_session_range(&session, offset, length))
        .await.map_err(|_| READ_ERROR.to_string())?.map(Response::new)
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
    window: tauri::WebviewWindow,
    state: State<'_, Mutex<Documents>>,
    document_id: String,
    bom: bool,
    line_ending: String,
    valid_utf8: bool,
    mixed_line_endings: bool,
) -> Result<(), String> {
    let ending = self::line_ending(&line_ending).ok_or(READ_ERROR)?;
    let mut documents = state.lock().map_err(|error| error.to_string())?;
    let current = documents.current.as_mut()
        .filter(|document| document.id == document_id)
        .ok_or_else(|| "Markdown Vision could not read this file.".to_string())?;
    current.bom = bom;
    current.ending = ending;
    current.editable = valid_utf8 && !mixed_line_endings;
    current.encoding_verified = true;
    // The page has read the whole file, which is now in the system's cache.
    let path = current.path.clone();
    if let (Some(folder), Some(session)) = (documents.private_copies.clone(),
        documents.read_sessions.values().find(|session| session.owner == window.label()).cloned()) {
        std::thread::spawn(move || { let _ = keep_private_copy(&session, &path, &folder); });
    }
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
    document_id: Option<String>,
    bom: bool,
    line_ending: String,
    labels: Option<Value>,
) -> Result<Value, String> {
    let owner = window.label().to_owned();
    let (suggested_name, source_directory) = {
        let documents = state.lock().map_err(|error| error.to_string())?;
        let current = current_for_save(&documents, document_id.as_deref(), true)?;
        if document_id.is_some() && current.is_none() { return Err(CLOSED_ERROR.into()); }
        if current.is_some_and(|document| !document.encoding_verified) { return Err(READ_ERROR.into()); }
        if documents.stream_saves.values().any(|save| save.owner == owner && save.document_id == document_id) {
            return Err(SAVE_ERROR.into());
        }
        (save_dialog_filename(current, &labels),
            current.and_then(|document| document.path.parent()).map(Path::to_path_buf))
    };

    // File dialogs run a native event loop. Do not hold the document lock while
    // they are open: Finder can deliver another open request on that same loop.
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
    let Some(destination) = test_path("MARKDOWN_VISION_TEST_SAVE_AS_PATH").or_else(|| dialog.save_file()) else { return Ok(json!({ "status": "cancelled" })); };
    let mut documents = state.lock().map_err(|error| error.to_string())?;
    begin_stream_save_as_to_path(&mut documents, &owner, document_id.as_deref(), bom, &line_ending, destination)
}

#[tauri::command]
pub async fn write_document_save_chunk(
    window: tauri::WebviewWindow, state: State<'_, Mutex<Documents>>, request: Request<'_>,
) -> Result<(), String> {
    let save_id = request_header(&request, "mv-save-id")?;
    let sequence: u64 = request_header(&request, "mv-sequence")?.parse().map_err(|_| SAVE_ERROR)?;
    let bytes = request_bytes(&request)?;
    let writer = {
        let documents = state.lock().map_err(|error| error.to_string())?;
        save_writer(&documents, window.label(), &save_id)?
    };
    tauri::async_runtime::spawn_blocking(move || {
        let mut writer = writer.lock().map_err(|_| SAVE_ERROR)?;
        writer.append(sequence, &bytes)
    }).await.map_err(|_| SAVE_ERROR.to_string())?
}

/// Copies a range of the open file into the save: pages the document holds
/// unchanged.
#[tauri::command]
pub async fn copy_document_save_range(
    window: tauri::WebviewWindow, state: State<'_, Mutex<Documents>>,
    save_id: String, sequence: u64, session_id: String, start: u64, length: u64,
) -> Result<bool, String> {
    let (writer, session) = {
        let documents = state.lock().map_err(|error| error.to_string())?;
        (save_writer(&documents, window.label(), &save_id)?, owned_read_session(&documents, window.label(), &session_id)?)
    };
    tauri::async_runtime::spawn_blocking(move || {
        let mut writer = writer.lock().map_err(|_| SAVE_ERROR)?;
        writer.copy(sequence, &session, start, length).map(|_| true)
    }).await.map_err(|_| SAVE_ERROR.to_string())?
}

#[tauri::command]
pub async fn commit_document_save(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    save_id: String,
    chunk_count: u64,
    written_bytes: u64,
    image_references: Option<Vec<String>>,
    required_image_references: Option<Vec<String>>,
) -> Result<Value, String> {
    let owner = window.label().to_owned();
    let location_file = app.path().app_config_dir().ok().map(|dir| dir.join("last-open-directory"));
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<Mutex<Documents>>();
        {
            // Writing a large file out takes seconds: do it before the lock.
            let writer = {
                let documents = state.lock().map_err(|error| error.to_string())?;
                save_writer(&documents, &owner, &save_id)?
            };
            let staged = writer.lock().map_err(|_| SAVE_ERROR)?;
            staged.temp.as_file().sync_all().map_err(|error| error.to_string())?;
        }
        let mut documents = state.lock().map_err(|error| error.to_string())?;
        commit_stream_save(&mut documents, &owner, &save_id, SaveCommit {
            chunk_count,
            written_bytes,
            image_references: image_references.as_deref().unwrap_or_default(),
            required_image_references: required_image_references.as_deref().unwrap_or_default(),
            location_file: location_file.as_deref(),
        })
    }).await.map_err(|_| SAVE_ERROR.to_string())?
}

#[tauri::command]
pub fn cancel_document_save(
    window: tauri::WebviewWindow, state: State<'_, Mutex<Documents>>, save_id: String,
) -> Result<(), String> {
    let mut documents = state.lock().map_err(|error| error.to_string())?;
    cancel_stream_save(&mut documents, window.label(), &save_id);
    Ok(())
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

#[cfg(test)]
mod tests {
    use super::*;

    fn read_block(session: &DocumentReadSession, offset: u64) -> Result<Vec<u8>, String> {
        read_session_range(session, offset, DOCUMENT_READ_BYTES as u64)
    }

    fn append(documents: &Documents, save_id: &str, sequence: u64, bytes: &[u8]) -> Result<(), String> {
        let writer = save_writer(documents, "main", save_id)?;
        let result = writer.lock().unwrap().append(sequence, bytes);
        result
    }

    fn commit(documents: &mut Documents, save_id: &str, chunk_count: u64, written_bytes: u64) -> Result<Value, String> {
        commit_stream_save(documents, "main", save_id, SaveCommit { chunk_count, written_bytes, ..Default::default() })
    }

    fn started(begun: Result<Value, String>) -> String { begun.unwrap()["saveId"].as_str().unwrap().to_owned() }

    /// Opens a file as the page does once it has read it.
    fn open_verified(documents: &mut Documents, path: &Path) -> (String, Arc<DocumentReadSession>) {
        let mut document = open_document_record(path.to_path_buf()).unwrap();
        document.encoding_verified = true;
        let mut entry = register_document_record(documents, document);
        attach_file_session(documents, "main", &mut entry).unwrap();
        let session = owned_read_session(documents, "main", entry["fileSession"]["id"].as_str().unwrap()).unwrap();
        (entry["documentId"].as_str().unwrap().to_owned(), session)
    }

    fn hash_bytes(bytes: &[u8]) -> String {
        let mut digest = [0u8; 32];
        let blocks: Vec<&[u8]> = if bytes.is_empty() { vec![&[]] } else { bytes.chunks(DOCUMENT_READ_BYTES).collect() };
        for block in blocks { digest = Sha256::digest([&digest[..], block].concat()).into(); }
        digest.iter().map(|byte| format!("{byte:02x}")).collect()
    }

    #[test]
    fn content_hash_is_the_same_for_any_chunk_sizes() {
        for length in [0, 1, DOCUMENT_READ_BYTES, DOCUMENT_READ_BYTES * 2 + 5] {
            let bytes: Vec<u8> = (0..length).map(|index| (index % 251) as u8).collect();
            for step in [100_003, DOCUMENT_READ_BYTES, 700_001] {
                let mut hash = ContentHasher::default();
                for part in bytes.chunks(step) { hash.update(part); }
                assert_eq!(hash.finish(), hash_bytes(&bytes), "{length} bytes in steps of {step}");
            }
        }
    }

    #[test]
    fn saves_copy_unchanged_ranges_and_return_the_hash_of_what_they_wrote() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("copied.md");
        let original: Vec<u8> = (0..SAVE_CHUNK_BYTES + DOCUMENT_READ_BYTES * 3).map(|index| (index % 253) as u8).collect();
        fs::write(&path, &original).unwrap();
        let mut documents = Documents::default();
        let (document_id, session) = open_verified(&mut documents, &path);
        let save = started(begin_stream_save(&mut documents, "main", &document_id, false, "\n"));
        let tail = original.len() - 10;
        {
            let writer = save_writer(&documents, "main", &save).unwrap();
            let mut writer = writer.lock().unwrap();
            writer.copy(0, &session, 0, tail as u64).unwrap();
            assert!(writer.copy(1, &session, tail as u64, 11).is_err(), "a range past the end is refused");
            writer.append(1, b"edited").unwrap();
            writer.copy(2, &session, tail as u64, 10).unwrap();
        }
        let saved = commit(&mut documents, &save, 3, original.len() as u64 + 6).unwrap();

        let expected = [&original[..tail], b"edited", &original[tail..]].concat();
        assert!(fs::read(&path).unwrap() == expected, "the saved file holds the copied and the written parts in order");
        assert_eq!(saved["contentHash"], hash_bytes(&expected));
        assert_eq!(saved["fileSession"]["contentHash"], saved["contentHash"]);
        assert_eq!(saved["fileSession"]["committedIndexEligible"], true);
    }

    #[test]
    fn a_new_document_is_saved_with_its_pictures_and_gets_an_identifier() {
        const IMAGE_NAME: &str = "mv-12345678-1234-1234-1234-123456789abc.png";
        const IMAGE: &[u8] = b"\x89PNG\r\n\x1a\npayload";
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("new.md");
        let mut documents = Documents::default();
        documents.staged_images.push((IMAGE_NAME.into(), IMAGE.to_vec()));
        let save = started(begin_stream_save_as_to_path(&mut documents, "main", None, false, "\n", path.clone()));
        let text = format!("![](assets/{IMAGE_NAME})\n");
        append(&documents, &save, 0, text.as_bytes()).unwrap();
        let references = [IMAGE_NAME.to_owned()];
        let saved = commit_stream_save(&mut documents, "main", &save, SaveCommit {
            chunk_count: 1, written_bytes: text.len() as u64,
            image_references: &references, required_image_references: &references, location_file: None,
        }).unwrap();
        assert_eq!(saved["documentId"], "1");
        assert_eq!(saved["name"], "new.md");
        assert!(saved["fileSession"]["id"].is_string());
        assert!(documents.staged_images.is_empty());
        assert_eq!(read_image(&documents, &format!("/1/assets/{IMAGE_NAME}")).unwrap().1, IMAGE);
        begin_stream_save(&mut documents, "main", "1", false, "\n").expect("the next Save goes to the same file");

        let empty = directory.path().join("empty.md");
        let save = started(begin_stream_save_as_to_path(&mut documents, "main", None, false, "\n", empty.clone()));
        let saved = commit(&mut documents, &save, 0, 0).unwrap();
        assert_eq!(saved["fileSession"]["byteLength"], 0);
        assert_eq!(fs::read(&empty).unwrap(), b"");
    }

    #[test]
    fn an_outside_change_blocks_save_but_never_save_as() {
        let directory = tempfile::tempdir().unwrap();
        let copies = tempfile::tempdir().unwrap();
        let path = directory.path().join("shared.md");
        let rescued = directory.path().join("rescued.md");
        fs::write(&path, b"text on screen").unwrap();
        let mut documents = Documents::default();
        let (document_id, session) = open_verified(&mut documents, &path);
        keep_private_copy(&session, &path, copies.path()).unwrap();
        assert!(session.file.lock().unwrap().private);

        fs::write(&path, b"changed by another program").unwrap();
        assert_eq!(read_block(&session, 0).unwrap(), b"text on screen");
        let error = begin_stream_save(&mut documents, "main", &document_id, false, "\n").unwrap_err();
        assert_eq!(error, CHANGED_ERROR);
        let save = started(begin_stream_save_as_to_path(
            &mut documents, "main", Some(&document_id), false, "\n", rescued.clone()));
        save_writer(&documents, "main", &save).unwrap().lock().unwrap().copy(0, &session, 0, 14).unwrap();
        commit(&mut documents, &save, 1, 14).unwrap();
        assert_eq!(fs::read(&rescued).unwrap(), b"text on screen");
        assert_eq!(fs::read(&path).unwrap(), b"changed by another program");
    }

    #[cfg(unix)]
    #[test]
    fn a_file_replaced_or_deleted_by_another_program_stays_readable() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("replaced.md");
        let other = directory.path().join("other.md");
        fs::write(&path, b"text on screen").unwrap();
        let mut documents = Documents::default();
        let (document_id, session) = open_verified(&mut documents, &path);
        fs::write(&other, b"new version").unwrap();
        fs::rename(&other, &path).unwrap();
        assert_eq!(read_block(&session, 0).unwrap(), b"text on screen");
        assert!(begin_stream_save(&mut documents, "main", &document_id, false, "\n").is_err());
        fs::remove_file(&path).unwrap();
        assert_eq!(read_block(&session, 0).unwrap(), b"text on screen");
    }

    #[test]
    fn a_private_copy_of_a_changed_file_is_not_used() {
        let directory = tempfile::tempdir().unwrap();
        let copies = tempfile::tempdir().unwrap();
        let path = directory.path().join("changed.md");
        fs::write(&path, b"first").unwrap();
        let mut documents = Documents::default();
        let (_, session) = open_verified(&mut documents, &path);
        fs::write(&path, b"other text").unwrap();
        keep_private_copy(&session, &path, copies.path()).unwrap();
        assert!(!session.file.lock().unwrap().private);
        assert!(read_block(&session, 0).is_err(), "text that does not belong to the document is never returned");
        #[cfg(unix)]
        assert_eq!(fs::read_dir(copies.path()).unwrap().count(), 0, "copies leave no name on disk");
    }

    #[test]
    fn recovery_tickets_open_only_the_paths_they_were_made_for() {
        let path = Path::new("/home/user/文書.md");
        let ticket = recovery_ticket(&[7; 32], path).unwrap();
        assert_eq!(open_recovery_ticket(&[7; 32], &ticket).as_deref(), Some(path));
        assert!(open_recovery_ticket(&[8; 32], &ticket).is_none());
        let mut forged = BASE64.decode(&ticket).unwrap();
        *forged.last_mut().unwrap() ^= 1;
        assert!(open_recovery_ticket(&[7; 32], &BASE64.encode(forged)).is_none());
        for invalid in ["", "not base64!", "AAAA"] { assert!(open_recovery_ticket(&[7; 32], invalid).is_none()); }
        // RFC 4231, test case 1. HMAC pads a shorter key with zeros.
        let mut key = [0u8; 32];
        key[..20].fill(0x0b);
        let signature: String = ticket_signature(&key, b"Hi There").iter().map(|byte| format!("{byte:02x}")).collect();
        assert_eq!(signature, "b0344c61d8db38535ca8afceaf0bf12b881dc200c9833da726e9376c2e32cff7");
    }

    #[cfg(unix)]
    #[test]
    fn the_recovery_key_is_private_and_kept() {
        use std::os::unix::fs::PermissionsExt;
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("config").join("recovery-key");
        let key = read_recovery_key(&path).unwrap();
        assert_eq!(read_recovery_key(&path).unwrap(), key);
        assert_eq!(fs::metadata(&path).unwrap().permissions().mode() & 0o777, 0o600);
        assert_ne!(key, [0; 32]);
    }

    #[cfg(unix)]
    #[test]
    fn saves_refuse_symbolic_links_and_read_only_files() {
        use std::os::unix::fs::{symlink, PermissionsExt};
        let directory = tempfile::tempdir().unwrap();
        let target = directory.path().join("target.md");
        let link = directory.path().join("link.md");
        fs::write(&target, b"original").unwrap();
        symlink(&target, &link).unwrap();
        let mut documents = Documents::default();
        let (document_id, _) = open_verified(&mut documents, &link);
        assert_eq!(begin_stream_save(&mut documents, "main", &document_id, false, "\n").unwrap_err(), LINK_ERROR);
        assert_eq!(begin_stream_save_as_to_path(&mut documents, "main", None, false, "\n", link).unwrap_err(), LINK_ERROR);

        fs::set_permissions(&target, fs::Permissions::from_mode(0o444)).unwrap();
        // Privileged users can write read-only files, so test only where the OS denies it.
        if fs::OpenOptions::new().write(true).open(&target).is_err() {
            let (document_id, _) = open_verified(&mut documents, &target);
            assert!(begin_stream_save(&mut documents, "main", &document_id, false, "\n").is_err());
            assert!(begin_stream_save_as_to_path(&mut documents, "main", None, false, "\n", target.clone()).is_err());
            assert_eq!(fs::read(&target).unwrap(), b"original");
        }
    }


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
        assert!(read_block(&old_session, 0).is_err());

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

        let first = read_block(&session, 0).unwrap();
        assert_eq!(first.len(), DOCUMENT_READ_BYTES);
        assert_eq!(first, bytes[..DOCUMENT_READ_BYTES]);
        let tail = read_block(&session, DOCUMENT_READ_BYTES as u64).unwrap();
        assert_eq!(tail, bytes[DOCUMENT_READ_BYTES..]);
        assert!(read_block(&session, bytes.len() as u64).unwrap().is_empty());
        assert!(read_block(&session, bytes.len() as u64 + 1).is_err());

        close_read_session(&mut documents, "other-window", &id);
        assert_eq!(read_block(&session, 0).unwrap().len(), DOCUMENT_READ_BYTES);
        close_read_session(&mut documents, "main", &id);
        assert!(read_block(&session, 0).is_err());

        let changed_info = file_session_info(&mut documents, "main", &path).unwrap();
        let changed_id = changed_info["id"].as_str().unwrap();
        let changed = documents.read_sessions.get(changed_id).unwrap().clone();
        fs::OpenOptions::new().append(true).open(&path).unwrap().write_all(b"changed").unwrap();
        assert!(read_block(&changed, 0).is_err());
        close_read_sessions_for_owner(&mut documents, "main");
        assert!(read_block(&changed, 0).is_err());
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
        open_record_path(&mut documents, existing.clone()).unwrap();
        let error = open_record_path(&mut documents, dir.path().join("missing.md")).unwrap_err();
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
    fn unicode_document_names_are_preserved() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("文書-📘.md");
        fs::write(&path, "text").unwrap();
        let mut documents = Documents::default();
        let result = open_record_path(&mut documents, path).unwrap();
        assert_eq!(result["name"], "文書-📘.md");
        let labels = Some(json!({"untitled": "Sans titre.md"}));
        assert_eq!(save_dialog_filename(documents.current.as_ref(), &labels), "文書-📘.md");
        assert_eq!(save_dialog_filename(None, &labels), "Sans titre.md");
    }

    #[test]
    fn stale_document_cannot_overwrite_the_current_document() {
        let directory = tempfile::tempdir().unwrap();
        let first = directory.path().join("first.md");
        let second = directory.path().join("second.md");
        fs::write(&first, "first").unwrap();
        fs::write(&second, "second").unwrap();
        let mut documents = Documents::default();
        open_record_path(&mut documents, first).unwrap();
        open_record_path(&mut documents, second.clone()).unwrap();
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
        open_record_path(&mut documents, path.clone()).unwrap();
        assert_eq!(read_image(&documents, "/1/image.png").unwrap().1, b"image");
        assert!(read_image(&documents, "/1/%2e%2e/image.png").is_none());
        assert!(read_image(&documents, "/1/document.md").is_none());
        open_record_path(&mut documents, path).unwrap();
        assert!(read_image(&documents, "/1/image.png").is_none());
        assert!(read_image(&documents, "/2/image.png").is_some());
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
        assert!(append(&documents, &save_id, 1, b"wrong order").is_err());
        append(&documents, &save_id, 0, b"\xef\xbb").unwrap();
        append(&documents, &save_id, 1, b"\xbfnew\r\n").unwrap();
        let saved = commit(&mut documents, &save_id, 2, 8).unwrap();

        assert_eq!(fs::read(&path).unwrap(), b"\xef\xbb\xbfnew\r\n");
        assert_eq!(saved["status"], "saved");
        assert_eq!(saved["documentId"], document_id);
        assert!(!documents.read_sessions.contains_key(&old_session_id), "successful save closes the stale read session");
        let session_id = saved["fileSession"]["id"].as_str().unwrap();
        let session = documents.read_sessions.get(session_id).unwrap();
        assert_eq!(read_block(session, 0).unwrap(), b"\xef\xbb\xbfnew\r\n");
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
            append(&documents, &save_id, sequence, &chunk[..length]).unwrap();
            offset += length as u64;
            sequence += 1;
        }

        let saved = commit(&mut documents, &save_id, sequence, BYTE_LENGTH).unwrap();
        assert_eq!(saved["status"], "saved");
        assert_eq!(fs::metadata(&path).unwrap().len(), BYTE_LENGTH);
        assert!(!documents.read_sessions.contains_key(&old_session_id));
        let new_session_id = saved["fileSession"]["id"].as_str().unwrap();
        let session = documents.read_sessions.get(new_session_id).unwrap();
        assert_eq!(&read_block(session, 0).unwrap()[..8], b"> Start\n");
        assert_eq!(&read_block(session, 500_000_000).unwrap()[..14], b"mIDDLE-MARKER\n");
        assert_eq!(&read_block(session, BYTE_LENGTH - 32).unwrap()[..15], b"tAIL-MARKER-1GB");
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
            &mut documents, "main", Some(&document_id), false, "\n", destination.clone(),
        ).unwrap();
        let save_id = begun["saveId"].as_str().unwrap().to_owned();
        let markdown = format!("![picture](assets/{IMAGE_NAME})\n");
        append(&documents, &save_id, 0, markdown.as_bytes()).unwrap();
        let saved = commit_stream_save(&mut documents, "main", &save_id, SaveCommit {
            chunk_count: 1, written_bytes: markdown.len() as u64,
            image_references: &[IMAGE_NAME.to_owned()], required_image_references: &[IMAGE_NAME.to_owned()],
            ..Default::default()
        }).unwrap();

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
            &mut documents, "main", Some(&document_id), false, "\n", destination.clone(),
        ).unwrap();
        let cancelled_id = cancelled["saveId"].as_str().unwrap().to_owned();
        append(&documents, &cancelled_id, 0, b"cancelled draft").unwrap();
        cancel_stream_save(&mut documents, "main", &cancelled_id);
        assert_eq!(fs::read(&destination).unwrap(), b"approved old destination",
            "cancelling Save As leaves an existing target untouched");
        assert_eq!(fs::read(&source).unwrap(), b"original source");
        assert_eq!(fs::read_dir(destination_directory.path()).unwrap().count(), 1,
            "cancellation removes only the transaction's temporary file");

        let begun = begin_stream_save_as_to_path(
            &mut documents, "main", Some(&document_id), false, "\n", destination.clone(),
        ).unwrap();
        let save_id = begun["saveId"].as_str().unwrap().to_owned();
        append(&documents, &save_id, 0, b"saved to new path").unwrap();
        let saved = commit(&mut documents, &save_id, 1, 17).unwrap();
        assert_eq!(saved["status"], "saved");
        assert!(saved["fileSession"].is_object(), "Save As rebinds the existing document session");
        assert_eq!(fs::read(&source).unwrap(), b"original source");
        assert_eq!(fs::read(&destination).unwrap(), b"saved to new path",
            "Save As atomically replaces an existing destination");

        let same_path = begin_stream_save_as_to_path(
            &mut documents, "main", Some(&document_id), false, "\n", destination.clone(),
        ).unwrap();
        let same_path_id = same_path["saveId"].as_str().unwrap().to_owned();
        append(&documents, &same_path_id, 0, b"saved to same path").unwrap();
        let saved_same_path = commit(&mut documents, &same_path_id, 1, 18).unwrap();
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
        let error = copy_stream_save_images(&documents, Some(&source), &destination, &references, &references);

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
        let result = copy_stream_save_images(&documents, Some(&source), &destination, &references, &references);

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
            &mut documents, "main", Some(&document_id), false, "\n", destination.clone(),
        ).unwrap();
        let save_id = begun["saveId"].as_str().unwrap().to_owned();
        append(&documents, &save_id, 0, b"our draft").unwrap();
        fs::write(&destination, "external destination change").unwrap();

        assert!(commit(&mut documents, &save_id, 1, 9).is_err());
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
        append(&documents, &cancelled_id, 0, b"discard").unwrap();
        cancel_stream_save(&mut documents, "main", &cancelled_id);
        assert_eq!(fs::read_dir(directory.path()).unwrap().count(), 1);

        let begun = begin_stream_save(&mut documents, "main", &document_id, false, "\n").unwrap();
        let save_id = begun["saveId"].as_str().unwrap().to_owned();
        append(&documents, &save_id, 0, b"our version").unwrap();
        fs::write(&path, b"external version").unwrap();
        assert!(commit(&mut documents, &save_id, 1, 11).is_err());
        assert_eq!(fs::read(&path).unwrap(), b"external version");
        assert_eq!(fs::read_dir(directory.path()).unwrap().count(), 1);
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
        open_record_path(&mut documents, path).unwrap();
        assert!(read_image(&documents, "/1/linked.png").is_none());
    }
}
