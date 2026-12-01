#[path = "../src/motion_photo.rs"]
mod motion_photo;

#[unsafe(no_mangle)]
pub extern "C" fn filens_motion_alloc(length: usize) -> *mut u8 {
    Box::into_raw(vec![0u8; length].into_boxed_slice()).cast()
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn filens_motion_free(ptr: *mut u8, length: usize) {
    drop(unsafe { Box::from_raw(std::ptr::slice_from_raw_parts_mut(ptr, length)) });
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn filens_motion_locate(
    ptr: *const u8,
    prefix: usize,
    suffix: usize,
    size: u32,
) -> u64 {
    let bytes = unsafe { std::slice::from_raw_parts(ptr, prefix + suffix) };
    motion_photo::locate(&bytes[..prefix], &bytes[prefix..], size)
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn filens_motion_validate(
    ptr: *const u8,
    length: usize,
    clip_size: u32,
    samsung: bool,
) -> u32 {
    let bytes = unsafe { std::slice::from_raw_parts(ptr, length) };
    motion_photo::video_header(bytes, clip_size, samsung)
}
