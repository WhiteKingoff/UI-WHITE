//! Minimal ZIP container: stored (uncompressed) entries only.
//!
//! Sprite files hold PNGs, which are already compressed, so "stored" loses nothing
//! and the result opens in any archive tool. Reading accepts only what we write.

use crate::PixelError;

const LOCAL: u32 = 0x0403_4b50;
const CENTRAL: u32 = 0x0201_4b50;
const END: u32 = 0x0605_4b50;
const FLAG_UTF8: u16 = 0x0800;
const DOS_DATE_1980: u16 = 0x0021;

pub struct ZipWriter {
    out: Vec<u8>,
    central: Vec<u8>,
    count: u16,
}

fn u16le(v: &mut Vec<u8>, x: u16) {
    v.extend_from_slice(&x.to_le_bytes());
}
fn u32le(v: &mut Vec<u8>, x: u32) {
    v.extend_from_slice(&x.to_le_bytes());
}

impl ZipWriter {
    pub fn new() -> Self {
        ZipWriter { out: Vec::new(), central: Vec::new(), count: 0 }
    }

    pub fn add(&mut self, name: &str, data: &[u8]) {
        let crc = crc32fast::hash(data);
        let offset = self.out.len() as u32;
        let size = data.len() as u32;

        let common = |v: &mut Vec<u8>| {
            u16le(v, 20); // version needed
            u16le(v, FLAG_UTF8);
            u16le(v, 0); // method: stored
            u16le(v, 0); // time
            u16le(v, DOS_DATE_1980);
            u32le(v, crc);
            u32le(v, size);
            u32le(v, size);
            u16le(v, name.len() as u16);
            u16le(v, 0); // extra
        };

        u32le(&mut self.out, LOCAL);
        common(&mut self.out);
        self.out.extend_from_slice(name.as_bytes());
        self.out.extend_from_slice(data);

        u32le(&mut self.central, CENTRAL);
        u16le(&mut self.central, 20); // version made by
        common(&mut self.central);
        u16le(&mut self.central, 0); // comment
        u16le(&mut self.central, 0); // disk
        u16le(&mut self.central, 0); // internal attrs
        u32le(&mut self.central, 0); // external attrs
        u32le(&mut self.central, offset);
        self.central.extend_from_slice(name.as_bytes());
        self.count += 1;
    }

    pub fn finish(mut self) -> Vec<u8> {
        let cd_offset = self.out.len() as u32;
        let cd_size = self.central.len() as u32;
        self.out.extend_from_slice(&self.central);
        u32le(&mut self.out, END);
        u16le(&mut self.out, 0);
        u16le(&mut self.out, 0);
        u16le(&mut self.out, self.count);
        u16le(&mut self.out, self.count);
        u32le(&mut self.out, cd_size);
        u32le(&mut self.out, cd_offset);
        u16le(&mut self.out, 0);
        self.out
    }
}

fn bad(msg: &str) -> PixelError {
    PixelError::Format(msg.into())
}

fn rd16(b: &[u8], at: usize) -> Result<usize, PixelError> {
    b.get(at..at + 2)
        .map(|s| u16::from_le_bytes([s[0], s[1]]) as usize)
        .ok_or_else(|| bad("truncated archive"))
}

fn rd32(b: &[u8], at: usize) -> Result<usize, PixelError> {
    b.get(at..at + 4)
        .map(|s| u32::from_le_bytes([s[0], s[1], s[2], s[3]]) as usize)
        .ok_or_else(|| bad("truncated archive"))
}

/// Returns `(name, data)` for every entry, verifying checksums.
pub fn read(bytes: &[u8]) -> Result<Vec<(String, &[u8])>, PixelError> {
    // The end record sits at the very end unless there is a comment (we never write one,
    // but tolerate up to 64 KiB as the format allows).
    let min = bytes.len().saturating_sub(22 + 65_535);
    let end = (min..=bytes.len().saturating_sub(22))
        .rev()
        .find(|&i| rd32(bytes, i).ok() == Some(END as usize))
        .ok_or_else(|| bad("not a zip archive"))?;
    let count = rd16(bytes, end + 10)?;
    let mut at = rd32(bytes, end + 16)?;

    let mut entries = Vec::with_capacity(count);
    for _ in 0..count {
        if rd32(bytes, at)? != CENTRAL as usize {
            return Err(bad("bad central directory"));
        }
        let method = rd16(bytes, at + 10)?;
        let crc = rd32(bytes, at + 16)? as u32;
        let size = rd32(bytes, at + 20)?;
        let name_len = rd16(bytes, at + 28)?;
        let extra_len = rd16(bytes, at + 30)?;
        let comment_len = rd16(bytes, at + 32)?;
        let local = rd32(bytes, at + 42)?;
        let name = bytes
            .get(at + 46..at + 46 + name_len)
            .and_then(|n| std::str::from_utf8(n).ok())
            .ok_or_else(|| bad("bad entry name"))?;
        if method != 0 {
            return Err(bad("compressed entries are not supported; re-save from the app"));
        }
        if rd32(bytes, local)? != LOCAL as usize {
            return Err(bad("bad local header"));
        }
        let data_at = local + 30 + rd16(bytes, local + 26)? + rd16(bytes, local + 28)?;
        let data = bytes.get(data_at..data_at + size).ok_or_else(|| bad("truncated entry"))?;
        if crc32fast::hash(data) != crc {
            return Err(bad("checksum mismatch"));
        }
        entries.push((name.to_string(), data));
        at += 46 + name_len + extra_len + comment_len;
    }
    Ok(entries)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn roundtrip() {
        let mut w = ZipWriter::new();
        w.add("doc.json", b"{}");
        w.add("layers/1.png", &[1, 2, 3, 4, 5]);
        w.add("пусто", b"");
        let bytes = w.finish();
        let entries = read(&bytes).unwrap();
        assert_eq!(entries.len(), 3);
        assert_eq!(entries[0], ("doc.json".to_string(), &b"{}"[..]));
        assert_eq!(entries[1].1, [1, 2, 3, 4, 5]);
        assert_eq!(entries[2].0, "пусто");
    }

    #[test]
    fn rejects_garbage_and_corruption() {
        assert!(read(b"").is_err());
        assert!(read(b"definitely not a zip file, just some text").is_err());

        let mut w = ZipWriter::new();
        w.add("a", b"hello");
        let mut bytes = w.finish();
        bytes[31] ^= 0xff; // flip a data byte
        assert_eq!(read(&bytes).unwrap_err(), PixelError::Format("checksum mismatch".into()));
        assert!(read(&bytes[..bytes.len() - 30]).is_err());
    }
}
