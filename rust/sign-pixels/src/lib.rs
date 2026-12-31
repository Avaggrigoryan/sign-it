//! Pixel kernels for Sign It, compiled to WebAssembly.
//!
//! Each kernel works in place on RGBA bytes copied out of a canvas
//! (`ImageData.data`). They replace per-pixel JavaScript loops: integer
//! fixed-point maths that the compiler vectorises with WebAssembly SIMD.
//! `src/lib/pixels.ts` holds the same algorithms in JavaScript as a fallback,
//! and the tests check that both agree.

/// Fixed-point scale for colour maths (16 fractional bits).
const ONE: i32 = 1 << 16;

/// Makes a page look scanned: lowers saturation and brightness.
///
/// Per channel `c`: `(grey + (c - grey) * saturation) * brightness`, where
/// `grey` is the Rec. 709 luma. That is a 3×3 matrix applied to each pixel,
/// computed once here in fixed point.
pub fn scan_tone(rgba: &mut [u8], saturation: f32, brightness: f32) {
    const LUMA: [f32; 3] = [0.2126, 0.7152, 0.0722];
    let mut m = [[0i32; 3]; 3];
    for (row, out) in m.iter_mut().enumerate() {
        for (col, cell) in out.iter_mut().enumerate() {
            let own = if row == col { saturation } else { 0.0 };
            let v = (LUMA[col] * (1.0 - saturation) + own) * brightness;
            *cell = (v * ONE as f32).round() as i32;
        }
    }
    for px in rgba.chunks_exact_mut(4) {
        let (r, g, b) = (px[0] as i32, px[1] as i32, px[2] as i32);
        px[0] = to_u8(m[0][0] * r + m[0][1] * g + m[0][2] * b);
        px[1] = to_u8(m[1][0] * r + m[1][1] * g + m[1][2] * b);
        px[2] = to_u8(m[2][0] * r + m[2][1] * g + m[2][2] * b);
    }
}

#[inline(always)]
fn to_u8(fixed: i32) -> u8 {
    ((fixed + (ONE >> 1)) >> 16).clamp(0, 255) as u8
}

/// Turns light paper pixels transparent, fading alpha across a soft band so
/// ink keeps smooth edges: luminance at or above `hi` becomes fully clear,
/// at or below `lo` stays as it was.
pub fn white_to_transparent(rgba: &mut [u8], hi: f32, lo: f32) {
    // All i32 fixed point, with no per-pixel division, so the loop
    // vectorises; results match the JavaScript version to within 1.
    let hi_fixed = (hi * ONE as f32).round() as i32;
    // keep (16.16) = (hi - lum) / band, computed as ((hi - lum) in 24.8) × (256² / band) >> 8.
    let inv_band = (65536.0 / (hi - lo).max(1.0)).round() as i32;
    for px in rgba.chunks_exact_mut(4) {
        // Rec. 601 luma in 16.16 fixed point; the weights sum to 65536.
        let lum = 19595 * px[0] as i32 + 38470 * px[1] as i32 + 7471 * px[2] as i32;
        let keep = (((hi_fixed - lum) >> 8) * inv_band >> 8).clamp(0, ONE);
        px[3] = ((px[3] as i32 * keep + (ONE >> 1)) >> 16) as u8;
    }
}

/// Smallest box holding every pixel whose alpha is above `threshold`, as
/// `[min_x, min_y, max_x, max_y]` (inclusive), or `None` for an empty image.
///
/// Scans inwards from each edge and stops at the first ink, so a signature
/// on a large mostly-empty canvas only touches the margins.
pub fn alpha_bounds(rgba: &[u8], width: usize, height: usize, threshold: u8) -> Option<[usize; 4]> {
    if width == 0 || height == 0 || rgba.len() < width * height * 4 {
        return None;
    }
    let row = |y: usize| &rgba[y * width * 4..(y + 1) * width * 4];
    let inked = |r: &[u8]| r.chunks_exact(4).any(|p| p[3] > threshold);

    let min_y = (0..height).find(|&y| inked(row(y)))?;
    let max_y = (min_y..height).rev().find(|&y| inked(row(y)))?;

    let mut min_x = width;
    let mut max_x = 0;
    for y in min_y..=max_y {
        let r = row(y);
        // Only look at columns that could still widen the box.
        if let Some(x) = (0..min_x).find(|&x| r[x * 4 + 3] > threshold) {
            min_x = x;
        }
        if let Some(x) = (max_x.max(min_x)..width).rev().find(|&x| r[x * 4 + 3] > threshold) {
            max_x = max_x.max(x);
        }
    }
    Some([min_x, min_y, max_x, max_y])
}

// ── WebAssembly interface ────────────────────────────────────────────────
// Plain C-style exports, no wasm-bindgen: JS reserves memory with `alloc`,
// copies the pixels in, calls a kernel and copies them back out.

#[cfg(target_arch = "wasm32")]
mod wasm {
    static mut BOUNDS: [i32; 4] = [0; 4];

    #[no_mangle]
    pub extern "C" fn alloc(len: usize) -> *mut u8 {
        let mut buf = Vec::<u8>::with_capacity(len.max(1));
        let ptr = buf.as_mut_ptr();
        std::mem::forget(buf);
        ptr
    }

    /// # Safety
    /// `ptr` must come from `alloc(len)` and not be freed twice.
    #[no_mangle]
    pub unsafe extern "C" fn dealloc(ptr: *mut u8, len: usize) {
        drop(Vec::from_raw_parts(ptr, 0, len.max(1)));
    }

    /// # Safety
    /// `ptr` must address `len` writable bytes.
    #[no_mangle]
    pub unsafe extern "C" fn scan_tone(ptr: *mut u8, len: usize, saturation: f32, brightness: f32) {
        super::scan_tone(std::slice::from_raw_parts_mut(ptr, len), saturation, brightness);
    }

    /// # Safety
    /// `ptr` must address `len` writable bytes.
    #[no_mangle]
    pub unsafe extern "C" fn white_to_transparent(ptr: *mut u8, len: usize, hi: f32, lo: f32) {
        super::white_to_transparent(std::slice::from_raw_parts_mut(ptr, len), hi, lo);
    }

    /// Returns a pointer to four i32s (min x, min y, max x, max y), all -1
    /// when nothing is inked.
    ///
    /// # Safety
    /// `ptr` must address `width * height * 4` readable bytes.
    #[no_mangle]
    pub unsafe extern "C" fn alpha_bounds(ptr: *const u8, width: usize, height: usize, threshold: u32) -> *const i32 {
        let data = std::slice::from_raw_parts(ptr, width * height * 4);
        let out = match super::alpha_bounds(data, width, height, threshold.min(255) as u8) {
            Some(b) => [b[0] as i32, b[1] as i32, b[2] as i32, b[3] as i32],
            None => [-1; 4],
        };
        let bounds = &raw mut BOUNDS;
        *bounds = out;
        bounds as *const i32
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tone_reference(r: u8, g: u8, b: u8) -> [u8; 3] {
        let (r, g, b) = (r as f64, g as f64, b as f64);
        let grey = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        [r, g, b].map(|c| ((grey + (c - grey) * 0.95) * 0.98).round().clamp(0.0, 255.0) as u8)
    }

    #[test]
    fn scan_tone_matches_the_float_formula() {
        let mut px = Vec::new();
        for r in (0..=255).step_by(15) {
            for g in (0..=255).step_by(17) {
                for b in (0..=255).step_by(51) {
                    px.extend_from_slice(&[r as u8, g as u8, b as u8, 200]);
                }
            }
        }
        let original = px.clone();
        scan_tone(&mut px, 0.95, 0.98);
        for (o, n) in original.chunks(4).zip(px.chunks(4)) {
            let want = tone_reference(o[0], o[1], o[2]);
            for c in 0..3 {
                assert!((n[c] as i32 - want[c] as i32).abs() <= 1, "{o:?} -> {n:?}, want {want:?}");
            }
            assert_eq!(n[3], 200, "alpha untouched");
        }
    }

    #[test]
    fn white_becomes_clear_and_ink_stays() {
        let mut px = vec![
            255, 255, 255, 255, // paper
            20, 20, 60, 255,    // ink
            192, 192, 192, 255, // in the band: about half
            240, 240, 240, 128, // light, already translucent
        ];
        white_to_transparent(&mut px, 225.0, 160.0);
        assert_eq!(px[3], 0);
        assert_eq!(px[7], 255);
        assert!((px[11] as i32 - 129).abs() <= 1, "got {}", px[11]);
        assert_eq!(px[15], 0);
        assert_eq!(&px[4..7], &[20, 20, 60], "colour untouched");
    }

    #[test]
    fn bounds_find_the_ink() {
        let (w, h) = (40, 30);
        let mut px = vec![0u8; w * h * 4];
        assert_eq!(alpha_bounds(&px, w, h, 8), None);
        for (x, y) in [(5, 7), (31, 9), (12, 22)] {
            px[(y * w + x) * 4 + 3] = 255;
        }
        px[(2 * w + 2) * 4 + 3] = 8; // at the threshold: ignored
        assert_eq!(alpha_bounds(&px, w, h, 8), Some([5, 7, 31, 22]));
    }

    #[test]
    fn bounds_of_a_single_pixel_and_full_image() {
        let (w, h) = (3, 2);
        let mut px = vec![0u8; w * h * 4];
        px[(w + 2) * 4 + 3] = 255;
        assert_eq!(alpha_bounds(&px, w, h, 0), Some([2, 1, 2, 1]));
        let full = vec![255u8; w * h * 4];
        assert_eq!(alpha_bounds(&full, w, h, 0), Some([0, 0, 2, 1]));
        assert_eq!(alpha_bounds(&full, 0, 0, 0), None);
    }
}
