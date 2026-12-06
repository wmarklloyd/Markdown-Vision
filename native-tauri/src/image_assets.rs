use std::{collections::BTreeSet, fs, io::{Read, Write}, path::Path};

const MAX_IMAGE_BYTES: usize = 25 * 1024 * 1024;

fn read_image_bytes(path: &Path) -> Option<Vec<u8>> {
    let mut file = fs::File::open(path).ok()?.take((MAX_IMAGE_BYTES + 1) as u64);
    let mut bytes = Vec::new();
    file.read_to_end(&mut bytes).ok()?;
    (bytes.len() <= MAX_IMAGE_BYTES).then_some(bytes)
}

/// Write a staged image without replacing an existing file. Retrying with the
/// same bytes is safe after a document save is interrupted.
/// Returns `true` only when this call created the file.
pub fn write_staged_image(document: &Path, name: &str, bytes: &[u8]) -> Result<bool, String> {
    if !valid_image(name, bytes) {
        return Err("Invalid image filename.".into());
    }
    let parent = document.parent().ok_or("The document has no parent folder.")?.canonicalize().map_err(|e| e.to_string())?;
    let folder = parent.join("assets");
    fs::create_dir_all(&folder).map_err(|e| e.to_string())?;
    if fs::symlink_metadata(&folder).map_err(|e| e.to_string())?.file_type().is_symlink() {
        return Err("Invalid image folder.".into());
    }
    let folder = folder.canonicalize().map_err(|e| e.to_string())?;
    if !folder.starts_with(&parent) { return Err("Invalid image folder.".into()); }
    let path = folder.join(name);
    match fs::OpenOptions::new().write(true).create_new(true).open(&path) {
        Ok(mut file) => {
            if let Err(error) = file.write_all(bytes).and_then(|_| file.sync_all()) {
                drop(file);
                let _ = fs::remove_file(&path);
                return Err(error.to_string());
            }
            Ok(true)
        }
        Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => {
            let metadata = fs::symlink_metadata(&path).map_err(|e| e.to_string())?;
            if metadata.file_type().is_symlink() || !metadata.file_type().is_file()
                || metadata.len() > 25 * 1024 * 1024 {
                return Err("An image with this name already exists.".into());
            }
            let existing_path = path.canonicalize().map_err(|e| e.to_string())?;
            if !existing_path.starts_with(&folder)
                || read_image_bytes(&existing_path).ok_or_else(|| "Invalid existing image file.".to_string())? != bytes {
                Err("An image with this name already exists.".into())
            } else {
                Ok(false)
            }
        }
        Err(error) => Err(error.to_string()),
    }
}

pub fn valid_name(name: &str) -> bool {
    let Some((stem, extension)) = name.rsplit_once('.') else { return false };
    let Some(uuid) = stem.strip_prefix("mv-") else { return false };
    let bytes = uuid.as_bytes();
    bytes.len() == 36
        && bytes.iter().enumerate().all(|(index, byte)| {
            if [8, 13, 18, 23].contains(&index) { *byte == b'-' }
            else { byte.is_ascii_hexdigit() }
        })
        && matches!(extension, "png" | "jpg" | "gif" | "webp" | "bmp")
}

pub fn valid_image(name: &str, bytes: &[u8]) -> bool {
    if !valid_name(name) || bytes.is_empty() || bytes.len() > MAX_IMAGE_BYTES {
        return false;
    }
    match name.rsplit_once('.').map(|(_, extension)| extension).unwrap_or_default() {
        "png" => bytes.starts_with(b"\x89PNG\r\n\x1a\n"),
        "jpg" => bytes.starts_with(b"\xff\xd8\xff"),
        "gif" => bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a"),
        "webp" => bytes.len() >= 12 && &bytes[..4] == b"RIFF" && &bytes[8..12] == b"WEBP",
        "bmp" => bytes.starts_with(b"BM"),
        _ => false,
    }
}

pub fn referenced_images(markdown: &str) -> BTreeSet<String> {
    markdown.match_indices("assets/mv-")
        .filter_map(|(start, _)| {
            let tail = &markdown[start + "assets/".len()..];
            let end = tail.find(|ch: char| !(ch.is_ascii_alphanumeric() || ch == '-' || ch == '.')).unwrap_or(tail.len());
            let name = &tail[..end];
            valid_name(name).then(|| name.to_owned())
        })
        .collect()
}

pub fn managed_images_in_document(document: &Path) -> BTreeSet<String> {
    let Some(root) = document.parent().and_then(|parent| parent.canonicalize().ok()) else { return BTreeSet::new() };
    let assets = root.join("assets");
    let Ok(status) = fs::symlink_metadata(&assets) else { return BTreeSet::new() };
    if status.file_type().is_symlink() || !status.file_type().is_dir() { return BTreeSet::new(); }
    let Ok(asset_root) = assets.canonicalize() else { return BTreeSet::new() };
    if !asset_root.starts_with(&root) { return BTreeSet::new(); }
    let Ok(entries) = fs::read_dir(asset_root) else { return BTreeSet::new() };
    entries.filter_map(|entry| {
        let entry = entry.ok()?;
        let kind = entry.file_type().ok()?;
        if kind.is_symlink() || !kind.is_file() { return None; }
        let name = entry.file_name().into_string().ok()?;
        valid_name(&name).then_some(name)
    }).collect()
}

/// Read only regular managed image files that remain within the document's
/// own assets directory. Save As uses this to carry an image beside its copy.
pub fn read_managed_image(document: &Path, name: &str) -> Option<Vec<u8>> {
    if !valid_name(name) { return None; }
    let root = document.parent()?.canonicalize().ok()?;
    let assets = root.join("assets");
    if fs::symlink_metadata(&assets).ok()?.file_type().is_symlink() { return None; }
    let asset_root = assets.canonicalize().ok()?;
    if !asset_root.starts_with(&root) { return None; }
    let path = asset_root.join(name);
    if fs::symlink_metadata(&path).ok()?.file_type().is_symlink() { return None; }
    let file = path.canonicalize().ok()?;
    if !file.starts_with(&asset_root) { return None; }
    if fs::metadata(&file).ok()?.len() > 25 * 1024 * 1024 { return None; }
    let bytes = read_image_bytes(&file)?;
    valid_image(name, &bytes).then_some(bytes)
}

#[cfg(test)]
mod tests {
    use super::*;

    const PNG_NAME: &str = "mv-12345678-1234-1234-1234-123456789abc.png";
    const PNG: &[u8] = b"\x89PNG\r\n\x1a\npayload";

    #[test]
    fn managed_names_require_a_uuid_and_supported_extension() {
        assert!(valid_name(PNG_NAME));
        for invalid in [
            "../mv-12345678-1234-1234-1234-123456789abc.png",
            "mv-12345678-1234-1234-1234-123456789ab.png",
            "mv-12345678-1234-1234-1234-123456789abc.svg",
            "mv-12345678-1234-1234-1234-123456789abc.PNG",
            "mv-12345678-1234-1234-1234-123456789abc.png/extra",
        ] {
            assert!(!valid_name(invalid), "unexpected managed image name: {invalid}");
        }
    }

    #[test]
    fn image_signatures_must_match_the_extension_and_size_limit() {
        assert!(valid_image(PNG_NAME, PNG));
        assert!(!valid_image(PNG_NAME, b"not a png"));
        assert!(!valid_image("mv-12345678-1234-1234-1234-123456789abc.jpg", PNG));
        assert!(!valid_image(PNG_NAME, &vec![0; MAX_IMAGE_BYTES + 1]));
    }

    #[test]
    fn references_extract_only_managed_image_filenames() {
        let markdown = format!(
            "![one](assets/{PNG_NAME}) and assets/mv-invalid.png and assets/{PNG_NAME}?width=2"
        );
        assert_eq!(referenced_images(&markdown), [PNG_NAME.to_owned()].into());
    }

    #[test]
    fn staged_images_are_written_without_overwriting_and_can_be_copied() {
        let source = tempfile::tempdir().unwrap();
        let destination = tempfile::tempdir().unwrap();
        let source_document = source.path().join("source.md");
        let destination_document = destination.path().join("copy.md");
        fs::write(&source_document, "source").unwrap();
        fs::write(&destination_document, "copy").unwrap();

        assert!(write_staged_image(&source_document, PNG_NAME, PNG).unwrap());
        assert_eq!(read_managed_image(&source_document, PNG_NAME).unwrap(), PNG);
        assert_eq!(managed_images_in_document(&source_document), [PNG_NAME.to_owned()].into());
        assert!(!write_staged_image(&source_document, PNG_NAME, PNG).unwrap());
        assert!(write_staged_image(&source_document, PNG_NAME, b"\x89PNG\r\n\x1a\ndifferent").is_err());

        let copied = read_managed_image(&source_document, PNG_NAME).unwrap();
        assert!(write_staged_image(&destination_document, PNG_NAME, &copied).unwrap());
        assert_eq!(read_managed_image(&destination_document, PNG_NAME).unwrap(), PNG);
    }

    #[cfg(unix)]
    #[test]
    fn staged_images_reject_an_assets_symlink() {
        use std::os::unix::fs::symlink;

        let document_dir = tempfile::tempdir().unwrap();
        let outside = tempfile::tempdir().unwrap();
        let document = document_dir.path().join("document.md");
        fs::write(&document, "text").unwrap();
        symlink(outside.path(), document_dir.path().join("assets")).unwrap();

        assert!(write_staged_image(&document, PNG_NAME, PNG).is_err());
        assert!(!outside.path().join(PNG_NAME).exists());
    }
}
