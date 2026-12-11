//! Record id <-> file name.
//!
//! A file name is the id with every byte outside `[A-Za-z0-9._-]` written as `%XX`
//! (uppercase hex). A leading `.` is encoded too, so no id makes a hidden file, `.` or `..`.

/// Longest id, in bytes.
pub const MAX_ID_BYTES: usize = 200;

/// Checks an id: non-empty and at most [`MAX_ID_BYTES`] bytes.
pub fn check_id(id: &str) -> Result<(), String> {
    if id.is_empty() {
        return Err("id is empty".to_string());
    }
    if id.len() > MAX_ID_BYTES {
        return Err(format!("id is longer than {MAX_ID_BYTES} bytes"));
    }
    Ok(())
}

fn plain(byte: u8) -> bool {
    byte.is_ascii_alphanumeric() || matches!(byte, b'.' | b'_' | b'-')
}

/// The file name (without extension) of an id.
pub fn encode_id(id: &str) -> String {
    const HEX: &[u8; 16] = b"0123456789ABCDEF";
    let mut out = String::with_capacity(id.len());
    for (i, byte) in id.bytes().enumerate() {
        if plain(byte) && !(i == 0 && byte == b'.') {
            out.push(byte as char);
        } else {
            out.push('%');
            out.push(HEX[(byte >> 4) as usize] as char);
            out.push(HEX[(byte & 15) as usize] as char);
        }
    }
    out
}

/// The id of a file name (without extension), or `None` when the name is not exactly what
/// [`encode_id`] produces for a valid id (so every listed id maps back to the same file).
pub fn decode_name(name: &str) -> Option<String> {
    fn hex(byte: u8) -> Option<u8> {
        match byte {
            b'0'..=b'9' => Some(byte - b'0'),
            b'A'..=b'F' => Some(byte - b'A' + 10),
            _ => None,
        }
    }
    let bytes = name.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' {
            let high = hex(*bytes.get(i + 1)?)?;
            let low = hex(*bytes.get(i + 2)?)?;
            out.push(high * 16 + low);
            i += 3;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    let id = String::from_utf8(out).ok()?;
    if check_id(&id).is_ok() && encode_id(&id) == name {
        Some(id)
    } else {
        None
    }
}
