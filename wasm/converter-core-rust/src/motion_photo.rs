use quick_xml::{NsReader, events::Event, name::ResolveResult};

const CAMERA: &[u8] = b"http://ns.google.com/photos/1.0/camera/";
const CONTAINER: &[u8] = b"http://ns.google.com/photos/1.0/container/";
const ITEM: &[u8] = b"http://ns.google.com/photos/1.0/container/item/";
const XMP: &[u8] = b"http://ns.adobe.com/xap/1.0/\0";
const SAMSUNG: u32 = 1 << 31;
const MAX_CLIP: u32 = 64 << 20;
const SEF_RECORD_NAME: &[u8] = b"MotionPhoto_Data";
const SEF_RECORD_HEADER: usize = 8 + SEF_RECORD_NAME.len();

/// Pack the candidate offset and length for the browser. The top length bit
/// indicates a Samsung record whose name and MP4 header still need checking.
pub fn locate(prefix: &[u8], suffix: &[u8], size: u32) -> u64 {
    if !prefix.starts_with(&[0xff, 0xd8]) || prefix.len() > size as usize {
        return 0;
    }
    let xmp = jpeg_xmp(prefix, size).unwrap_or_default();
    if xmp.disabled {
        return 0;
    }
    if let Some((offset, length)) = samsung_range(suffix, size) {
        if length <= MAX_CLIP && offset >= 2 {
            return (u64::from(offset) << 32) | u64::from(length | SAMSUNG);
        }
    }
    xmp.range
        .filter(|&(_, length)| (16..=MAX_CLIP).contains(&length))
        .map_or(0, |(offset, length)| {
            (u64::from(offset) << 32) | u64::from(length)
        })
}

#[derive(Default)]
struct MotionXmp {
    disabled: bool,
    range: Option<(u32, u32)>,
}

fn jpeg_xmp(prefix: &[u8], size: u32) -> Option<MotionXmp> {
    let mut at = 2;
    while prefix.get(at) == Some(&0xff) {
        while prefix.get(at) == Some(&0xff) {
            at += 1;
        }
        let marker = *prefix.get(at)?;
        if marker == 0xda || marker == 0xd9 {
            return None;
        }
        if marker == 0x01 || (0xd0..=0xd7).contains(&marker) {
            at += 1;
            continue;
        }
        let length = usize::from(u16::from_be_bytes(
            prefix.get(at + 1..at + 3)?.try_into().ok()?,
        ));
        if length < 2 {
            return None;
        }
        let end = at + 1 + length;
        let bytes = prefix.get(at + 3..end)?;
        if marker == 0xe1
            && let Some(xml) = bytes.strip_prefix(XMP)
            && let Some(mut info) = xmp_info(xml, size)
        {
            info.range = info.range.filter(|r| r.0 as usize >= end);
            if info.disabled || info.range.is_some() {
                return Some(info);
            }
        }
        at = end;
    }
    None
}

fn xmp_info(xml: &[u8], size: u32) -> Option<MotionXmp> {
    let mut reader = NsReader::from_reader(xml);
    let mut motion = None;
    let mut legacy = false;
    let mut legacy_offset = None;
    let mut depth = 0usize;
    let mut directory = None;
    let mut items = Vec::new();
    loop {
        let event = reader.read_event().ok()?;
        let (element, opened) = match &event {
            Event::Start(element) => (element, true),
            Event::Empty(element) => (element, false),
            Event::End(_) => {
                depth = depth.checked_sub(1)?;
                if directory == Some(depth) {
                    directory = None;
                }
                continue;
            }
            Event::Eof => break,
            _ => continue,
        };
        let (namespace, name) = reader.resolver().resolve_element(element.name());
        let container = matches!(namespace, ResolveResult::Bound(ns) if ns.as_ref() == CONTAINER);
        if container && name.as_ref() == b"Directory" && opened {
            directory = Some(depth);
        }
        let item = directory.is_some() && container && name.as_ref() == b"Item";
        let mut motion_item = false;
        let mut video = false;
        let mut length = 0;
        let mut padding = 0;
        for attribute in element.attributes() {
            let attribute = attribute.ok()?;
            let (namespace, name) = reader.resolver().resolve_attribute(attribute.key);
            let ResolveResult::Bound(namespace) = namespace else {
                continue;
            };
            let value = attribute.value.as_ref();
            match (namespace.as_ref(), name.as_ref()) {
                (CAMERA, b"MotionPhoto") => motion = Some(value == b"1"),
                (CAMERA, b"MicroVideo") => legacy = value == b"1",
                (CAMERA, b"MicroVideoOffset") => legacy_offset = decimal(value),
                (ITEM, b"Semantic") if item => motion_item = value == b"MotionPhoto",
                (ITEM, b"Mime") if item => video = value == b"video/mp4",
                (ITEM, b"Length") if item => length = decimal(value)?,
                (ITEM, b"Padding") if item => padding = decimal(value)?,
                _ => {}
            }
        }
        if item {
            items.push((motion_item && video, length, padding));
        }
        depth += usize::from(opened);
    }
    if motion == Some(false) {
        return Some(MotionXmp {
            disabled: true,
            range: None,
        });
    }
    if motion == Some(true) && !items.is_empty() {
        let mut cursor = size;
        let mut range = None;
        for (video, length, padding) in items.into_iter().rev() {
            cursor = cursor.checked_sub(padding)?.checked_sub(length)?;
            if video && range.replace((cursor, length)).is_some() {
                return None;
            }
        }
        return Some(MotionXmp {
            disabled: false,
            range,
        });
    }
    let offset = legacy_offset.filter(|_| legacy)?;
    Some(MotionXmp {
        disabled: false,
        range: Some((size.checked_sub(offset)?, offset)),
    })
}

fn samsung_range(suffix: &[u8], size: u32) -> Option<(u32, u32)> {
    let suffix_start = size.checked_sub(suffix.len().try_into().ok()?)?;
    let footer_start = suffix.len().checked_sub(8)?;
    if suffix.get(footer_start + 4..)? != b"SEFT" {
        return None;
    }
    let index_len = le(suffix, footer_start)? as usize;
    let index = footer_start.checked_sub(index_len)?;
    let table = suffix.get(index..footer_start)?;
    if table.get(..4)? != b"SEFH" {
        return None;
    }
    let records = table.get(12..)?;
    if records.len() % 12 != 0 || records.len() / 12 != le(table, 8)? as usize {
        return None;
    }
    let index_start = suffix_start + index as u32;
    let mut range = None;
    for entry in records.chunks_exact(12) {
        if entry[2..4] != [0x30, 0x0a] {
            continue;
        }
        let back = le(entry, 4)?;
        let length = le(entry, 8)?;
        if length > back || length < SEF_RECORD_HEADER as u32 + 16 {
            return None;
        }
        if range
            .replace((index_start.checked_sub(back)?, length))
            .is_some()
        {
            return None;
        }
    }
    range
}

/// Validate the selected record and return the number of wrapper bytes to skip
/// plus one. Zero signals an invalid or unsupported header.
pub fn video_header(prefix: &[u8], length: u32, samsung: bool) -> u32 {
    let skip = if samsung {
        if prefix.get(..4) != Some(&[0, 0, 0x30, 0x0a])
            || le(prefix, 4) != Some(SEF_RECORD_NAME.len() as u32)
            || prefix.get(8..SEF_RECORD_HEADER) != Some(SEF_RECORD_NAME)
        {
            return 0;
        }
        SEF_RECORD_HEADER
    } else {
        0
    };
    let Some(header) = prefix.get(skip..skip + 16) else {
        return 0;
    };
    let ftyp_size = u32::from_be_bytes(header[..4].try_into().unwrap());
    if &header[4..8] == b"ftyp" && (16..=length.saturating_sub(skip as u32)).contains(&ftyp_size) {
        skip as u32 + 1
    } else {
        0
    }
}

fn decimal(value: &[u8]) -> Option<u32> {
    std::str::from_utf8(value).ok()?.parse().ok()
}

fn le(bytes: &[u8], offset: usize) -> Option<u32> {
    Some(u32::from_le_bytes(
        bytes.get(offset..offset + 4)?.try_into().ok()?,
    ))
}
