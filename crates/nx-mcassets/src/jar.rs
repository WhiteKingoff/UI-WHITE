//! Just enough of the zip format to pull single files out of a client jar
//! without unpacking the other 25 MB.

use crate::Error;
use std::collections::BTreeMap;

const END: u32 = 0x0605_4b50;
const CENTRAL: u32 = 0x0201_4b50;
const LOCAL: u32 = 0x0403_4b50;

struct Entry {
    deflated: bool,
    packed: usize,
    size: usize,
    local: usize,
}

pub struct Jar<'a> {
    bytes: &'a [u8],
    entries: BTreeMap<&'a str, Entry>,
}

fn u16_at(b: &[u8], at: usize) -> Option<usize> {
    b.get(at..at + 2).map(|s| u16::from_le_bytes([s[0], s[1]]) as usize)
}

fn u32_at(b: &[u8], at: usize) -> Option<u32> {
    b.get(at..at + 4).map(|s| u32::from_le_bytes([s[0], s[1], s[2], s[3]]))
}

impl<'a> Jar<'a> {
    pub fn open(bytes: &'a [u8]) -> Result<Self, Error> {
        Self::index(bytes).ok_or(Error::NotAJar)
    }

    fn index(bytes: &'a [u8]) -> Option<Self> {
        // The end record is last, possibly followed by a comment of up to 64 KiB.
        let last = bytes.len().checked_sub(22)?;
        let end = (last.saturating_sub(65_535)..=last).rev().find(|&i| u32_at(bytes, i) == Some(END))?;
        let mut at = u32_at(bytes, end + 16)? as usize;

        // Walk until the directory ends rather than trusting the 16-bit entry count.
        let mut entries = BTreeMap::new();
        while u32_at(bytes, at) == Some(CENTRAL) {
            let method = u16_at(bytes, at + 10)?;
            let name_len = u16_at(bytes, at + 28)?;
            let name = std::str::from_utf8(bytes.get(at + 46..at + 46 + name_len)?).ok()?;
            if method == 0 || method == 8 {
                entries.insert(
                    name,
                    Entry {
                        deflated: method == 8,
                        packed: u32_at(bytes, at + 20)? as usize,
                        size: u32_at(bytes, at + 24)? as usize,
                        local: u32_at(bytes, at + 42)? as usize,
                    },
                );
            }
            at += 46 + name_len + u16_at(bytes, at + 30)? + u16_at(bytes, at + 32)?;
        }
        Some(Jar { bytes, entries })
    }

    /// Every file path in the archive, sorted.
    pub fn names(&self) -> impl Iterator<Item = &'a str> + '_ {
        self.entries.keys().copied()
    }

    pub fn has(&self, path: &str) -> bool {
        self.entries.contains_key(path)
    }

    /// The unpacked file, or `None` when it is missing or damaged.
    pub fn read(&self, path: &str) -> Option<Vec<u8>> {
        let e = self.entries.get(path)?;
        if u32_at(self.bytes, e.local)? != LOCAL {
            return None;
        }
        let start = e.local + 30 + u16_at(self.bytes, e.local + 26)? + u16_at(self.bytes, e.local + 28)?;
        let packed = self.bytes.get(start..start.checked_add(e.packed)?)?;
        if !e.deflated {
            return Some(packed.to_vec());
        }
        // The limit keeps a corrupt size field from allocating without bound.
        let data = miniz_oxide::inflate::decompress_to_vec_with_limit(packed, e.size).ok()?;
        (data.len() == e.size).then_some(data)
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    /// A zip with deflated entries, the way real jars are written.
    pub fn zip(files: &[(&str, &[u8])]) -> Vec<u8> {
        let (mut out, mut central) = (Vec::new(), Vec::new());
        for (name, data) in files {
            let packed = miniz_oxide::deflate::compress_to_vec(data, 6);
            let local = out.len() as u32;
            let header = |sig: u32, out: &mut Vec<u8>| {
                out.extend(sig.to_le_bytes());
                if sig == CENTRAL {
                    out.extend(20u16.to_le_bytes());
                }
                out.extend([20, 0, 0, 0, 8, 0, 0, 0, 0, 0]); // version, flags, deflate, time, date
                out.extend(0u32.to_le_bytes()); // crc: not checked by the reader
                out.extend((packed.len() as u32).to_le_bytes());
                out.extend((data.len() as u32).to_le_bytes());
                out.extend((name.len() as u16).to_le_bytes());
                out.extend(0u16.to_le_bytes());
            };
            header(LOCAL, &mut out);
            out.extend(name.as_bytes());
            out.extend(&packed);
            header(CENTRAL, &mut central);
            central.extend([0; 10]); // comment length, disk, attributes
            central.extend(local.to_le_bytes());
            central.extend(name.as_bytes());
        }
        let start = out.len() as u32;
        out.extend(&central);
        out.extend(END.to_le_bytes());
        out.extend([0; 4]);
        out.extend((files.len() as u16).to_le_bytes());
        out.extend((files.len() as u16).to_le_bytes());
        out.extend((central.len() as u32).to_le_bytes());
        out.extend(start.to_le_bytes());
        out.extend(0u16.to_le_bytes());
        out
    }

    #[test]
    fn reads_deflated_and_rejects_garbage() {
        let text = "hello ".repeat(100);
        let bytes = zip(&[("a/b.txt", text.as_bytes()), ("c.bin", &[1, 2, 3])]);
        let jar = Jar::open(&bytes).unwrap();
        assert_eq!(jar.names().collect::<Vec<_>>(), ["a/b.txt", "c.bin"]);
        assert_eq!(jar.read("a/b.txt").unwrap(), text.as_bytes());
        assert_eq!(jar.read("c.bin").unwrap(), [1, 2, 3]);
        assert!(jar.read("missing").is_none() && !jar.has("missing"));
        assert!(Jar::open(b"definitely not a zip file").is_err());
        assert!(Jar::open(&[]).is_err());
    }
}
