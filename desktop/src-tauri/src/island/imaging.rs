// Images for the top bar tools: reading what the clipboard holds (PNG or a
// device-independent bitmap), writing it back, and the small thumbnails the
// page shows.

use std::io::Cursor;
use std::path::Path;

use image::codecs::png::{CompressionType, FilterType as PngFilter, PngEncoder};
use image::{ExtendedColorType, ImageEncoder, ImageFormat, ImageReader, Limits, RgbaImage};

/// Thumbnails are at most this tall, and at most THUMB_WIDTH wide.
pub const THUMB_HEIGHT: u32 = 160;
pub const THUMB_WIDTH: u32 = 320;

// Anything larger than this many pixels is not read at all.
const MAX_PIXELS: u64 = 120_000_000;

fn limits() -> Limits {
  let mut limits = Limits::default();
  limits.max_image_width = Some(40_000);
  limits.max_image_height = Some(40_000);
  limits.max_alloc = Some(MAX_PIXELS * 4 + 64 * 1024 * 1024);
  limits
}

pub fn decode(bytes: &[u8], format: Option<ImageFormat>) -> Option<RgbaImage> {
  let mut reader = ImageReader::new(Cursor::new(bytes));
  match format {
    Some(format) => reader.set_format(format),
    None => reader = reader.with_guessed_format().ok()?,
  }
  reader.limits(limits());
  Some(reader.decode().ok()?.into_rgba8())
}

pub fn decode_file(path: &Path) -> Option<RgbaImage> {
  let mut reader = ImageReader::open(path).ok()?.with_guessed_format().ok()?;
  reader.limits(limits());
  Some(reader.decode().ok()?.into_rgba8())
}

fn opaque(image: &RgbaImage) -> bool {
  image.pixels().all(|p| p.0[3] == 255)
}

/// A PNG of the image. Opaque images are written without the alpha channel.
pub fn encode_png(image: &RgbaImage, fast: bool) -> Option<Vec<u8>> {
  let mut out = Vec::new();
  let compression = if fast { CompressionType::Fast } else { CompressionType::Default };
  let encoder = PngEncoder::new_with_quality(&mut out, compression, PngFilter::Adaptive);
  let (width, height) = image.dimensions();
  if opaque(image) {
    let rgb: Vec<u8> = image.pixels().flat_map(|p| [p.0[0], p.0[1], p.0[2]]).collect();
    encoder.write_image(&rgb, width, height, ExtendedColorType::Rgb8).ok()?;
  } else {
    encoder.write_image(image.as_raw(), width, height, ExtendedColorType::Rgba8).ok()?;
  }
  Some(out)
}

/// The size a thumbnail of a width x height image gets: no taller than
/// THUMB_HEIGHT, no wider than THUMB_WIDTH, never larger than the image.
pub fn thumb_size(width: u32, height: u32) -> (u32, u32) {
  let scale = (THUMB_HEIGHT as f64 / height.max(1) as f64).min(THUMB_WIDTH as f64 / width.max(1) as f64).min(1.0);
  let w = ((width as f64 * scale).round() as u32).max(1);
  let h = ((height as f64 * scale).round() as u32).max(1);
  (w, h)
}

/// A small PNG for the page.
pub fn thumbnail_png(image: &RgbaImage) -> Option<Vec<u8>> {
  let (width, height) = image.dimensions();
  if width == 0 || height == 0 {
    return None;
  }
  let (w, h) = thumb_size(width, height);
  if (w, h) == (width, height) {
    return encode_png(image, false);
  }
  encode_png(&image::imageops::thumbnail(image, w, h), false)
}

pub fn data_url(png: &[u8]) -> String {
  crate::data_url("image/png", png)
}

// Little-endian readers that fail instead of panicking on short input.
fn u16_at(data: &[u8], at: usize) -> Option<u16> {
  Some(u16::from_le_bytes(data.get(at..at + 2)?.try_into().ok()?))
}
fn u32_at(data: &[u8], at: usize) -> Option<u32> {
  Some(u32::from_le_bytes(data.get(at..at + 4)?.try_into().ok()?))
}
fn i32_at(data: &[u8], at: usize) -> Option<i32> {
  Some(i32::from_le_bytes(data.get(at..at + 4)?.try_into().ok()?))
}

const BI_RGB: u32 = 0;
const BI_BITFIELDS: u32 = 3;

/// Reads a device-independent bitmap, the clipboard's CF_DIB: a
/// BITMAPINFOHEADER (or a later, longer header), then any color masks and
/// color table, then the pixels. The common 24 and 32 bit forms are read here;
/// anything else goes to the BMP reader in the image crate.
pub fn decode_dib(data: &[u8]) -> Option<RgbaImage> {
  let header = u32_at(data, 0)? as usize;
  if !(40..=data.len()).contains(&header) {
    return None;
  }
  let width = i32_at(data, 4)?;
  let height = i32_at(data, 8)?;
  let bits = u16_at(data, 14)?;
  let compression = u32_at(data, 16)?;
  let colors_used = u32_at(data, 32)? as usize;
  if width <= 0 || height == 0 || height == i32::MIN {
    return None;
  }
  let (w, h) = (width as u32, height.unsigned_abs());
  if w as u64 * h as u64 > MAX_PIXELS {
    return None;
  }
  let bitfields = compression == BI_BITFIELDS;
  // The three color masks follow a 40-byte header; longer headers hold them.
  let masks_after = if bitfields && header == 40 { 12 } else { 0 };
  let palette = if bits <= 8 { if colors_used == 0 { 1usize << bits } else { colors_used } } else { colors_used };
  let mut offset = header + masks_after + palette * 4;
  let stride = (w as usize * bits as usize).div_ceil(32) * 4;
  let size = stride.checked_mul(h as usize)?;

  let own = matches!((bits, compression), (32, BI_RGB) | (32, BI_BITFIELDS) | (24, BI_RGB));
  if !own {
    return decode_dib_as_bmp(data, offset);
  }
  // Some programs put the masks after a long header as well. Take that layout
  // when the data is exactly 12 bytes longer than it would be without them.
  if bitfields && header > 40 && data.len() == offset + 12 + size {
    offset += 12;
  }
  let pixels = data.get(offset..offset.checked_add(size)?)?;

  let masks = if bitfields {
    // Right after a 40-byte header, or at the same place inside a longer one.
    let red = u32_at(data, 40)?;
    let green = u32_at(data, 44)?;
    let blue = u32_at(data, 48)?;
    let alpha = if header >= 56 { u32_at(data, 52)? } else { 0 };
    Some([red, green, blue, alpha])
  } else {
    None
  };

  let mut out = RgbaImage::new(w, h);
  let mut any_alpha = false;
  for y in 0..h {
    let row = if height > 0 { h - 1 - y } else { y } as usize;
    let line = &pixels[row * stride..row * stride + stride];
    for x in 0..w as usize {
      let rgba = match (bits, masks) {
        (24, _) => [line[x * 3 + 2], line[x * 3 + 1], line[x * 3], 255],
        (32, None) => [line[x * 4 + 2], line[x * 4 + 1], line[x * 4], line[x * 4 + 3]],
        (32, Some([r, g, b, a])) => {
          let v = u32::from_le_bytes([line[x * 4], line[x * 4 + 1], line[x * 4 + 2], line[x * 4 + 3]]);
          [channel(v, r), channel(v, g), channel(v, b), if a == 0 { 0 } else { channel(v, a) }]
        }
        _ => return None,
      };
      any_alpha |= rgba[3] != 0;
      out.put_pixel(x as u32, y, image::Rgba(rgba));
    }
  }
  // A 32 bit bitmap with nothing in its alpha bytes is opaque: most programs
  // leave that byte at zero.
  if bits == 32 && !any_alpha {
    for p in out.pixels_mut() {
      p.0[3] = 255;
    }
  }
  Some(out)
}

// One color channel out of a pixel by its mask, scaled to 8 bits.
fn channel(value: u32, mask: u32) -> u8 {
  if mask == 0 {
    return 0;
  }
  let shift = mask.trailing_zeros();
  let width = (mask >> shift).count_ones().min(16);
  let raw = (value & mask) >> shift;
  let max = (1u32 << width) - 1;
  ((raw * 255 + max / 2) / max.max(1)) as u8
}

// Puts a BMP file header in front of the bitmap and lets the image crate read
// it: palettes, 16 bit and run-length encoded bitmaps.
fn decode_dib_as_bmp(data: &[u8], offset: usize) -> Option<RgbaImage> {
  let total = 14 + data.len();
  let mut file = Vec::with_capacity(total);
  file.extend_from_slice(b"BM");
  file.extend_from_slice(&(total as u32).to_le_bytes());
  file.extend_from_slice(&0u32.to_le_bytes());
  file.extend_from_slice(&((14 + offset) as u32).to_le_bytes());
  file.extend_from_slice(data);
  decode(&file, Some(ImageFormat::Bmp))
}

/// The CF_DIB form of an image: a 40-byte header and 32 bit pixels, bottom
/// row first. Programs that read this form mostly ignore alpha, so see-through
/// pixels are laid over white here; the PNG next to it keeps them.
pub fn dib_from_rgba(image: &RgbaImage) -> Vec<u8> {
  let (w, h) = image.dimensions();
  let mut out = Vec::with_capacity(40 + w as usize * h as usize * 4);
  out.extend_from_slice(&40u32.to_le_bytes());
  out.extend_from_slice(&(w as i32).to_le_bytes());
  out.extend_from_slice(&(h as i32).to_le_bytes());
  out.extend_from_slice(&1u16.to_le_bytes()); // planes
  out.extend_from_slice(&32u16.to_le_bytes()); // bits per pixel
  out.extend_from_slice(&BI_RGB.to_le_bytes());
  out.extend_from_slice(&(w * h * 4).to_le_bytes());
  out.extend_from_slice(&[0u8; 16]); // resolution and color counts
  for y in (0..h).rev() {
    for x in 0..w {
      let [r, g, b, a] = image.get_pixel(x, y).0;
      let over_white = |c: u8| ((c as u32 * a as u32 + 255 * (255 - a as u32) + 127) / 255) as u8;
      out.extend_from_slice(&[over_white(b), over_white(g), over_white(r), 255]);
    }
  }
  out
}

#[cfg(test)]
mod tests {
  use super::*;

  fn sample(w: u32, h: u32) -> RgbaImage {
    RgbaImage::from_fn(w, h, |x, y| image::Rgba([(x * 40) as u8, (y * 60) as u8, ((x + y) * 20) as u8, 255]))
  }

  #[test]
  fn a_dib_reads_back_as_the_same_image() {
    let image = sample(5, 3);
    let dib = dib_from_rgba(&image);
    assert_eq!(dib.len(), 40 + 5 * 3 * 4);
    assert_eq!(decode_dib(&dib).expect("the dib reads"), image);
  }

  #[test]
  fn reads_a_top_down_24_bit_dib_with_padded_rows() {
    // 3 x 2, 24 bit, rows padded to 12 bytes, top row first (negative height).
    let mut dib = Vec::new();
    dib.extend_from_slice(&40u32.to_le_bytes());
    dib.extend_from_slice(&3i32.to_le_bytes());
    dib.extend_from_slice(&(-2i32).to_le_bytes());
    dib.extend_from_slice(&1u16.to_le_bytes());
    dib.extend_from_slice(&24u16.to_le_bytes());
    dib.extend_from_slice(&[0u8; 24]);
    // Row 0: red, green, blue (stored B, G, R), then 3 bytes of padding.
    dib.extend_from_slice(&[0, 0, 255, 0, 255, 0, 255, 0, 0, 0, 0, 0]);
    // Row 1: white, black, grey.
    dib.extend_from_slice(&[255, 255, 255, 0, 0, 0, 128, 128, 128, 0, 0, 0]);
    let image = decode_dib(&dib).expect("the dib reads");
    assert_eq!(image.dimensions(), (3, 2));
    assert_eq!(image.get_pixel(0, 0).0, [255, 0, 0, 255]);
    assert_eq!(image.get_pixel(1, 0).0, [0, 255, 0, 255]);
    assert_eq!(image.get_pixel(2, 0).0, [0, 0, 255, 255]);
    assert_eq!(image.get_pixel(0, 1).0, [255, 255, 255, 255]);
    assert_eq!(image.get_pixel(2, 1).0, [128, 128, 128, 255]);
  }

  #[test]
  fn reads_a_32_bit_bitfields_dib_with_masks_after_the_header() {
    let mut dib = Vec::new();
    dib.extend_from_slice(&40u32.to_le_bytes());
    dib.extend_from_slice(&1i32.to_le_bytes());
    dib.extend_from_slice(&1i32.to_le_bytes());
    dib.extend_from_slice(&1u16.to_le_bytes());
    dib.extend_from_slice(&32u16.to_le_bytes());
    dib.extend_from_slice(&BI_BITFIELDS.to_le_bytes());
    dib.extend_from_slice(&[0u8; 20]);
    dib.extend_from_slice(&0x00FF_0000u32.to_le_bytes());
    dib.extend_from_slice(&0x0000_FF00u32.to_le_bytes());
    dib.extend_from_slice(&0x0000_00FFu32.to_le_bytes());
    dib.extend_from_slice(&0x0010_2030u32.to_le_bytes());
    let image = decode_dib(&dib).expect("the dib reads");
    assert_eq!(image.get_pixel(0, 0).0, [0x10, 0x20, 0x30, 255]);
  }

  #[test]
  fn keeps_alpha_when_a_32_bit_dib_has_some() {
    let mut image = sample(2, 2);
    image.put_pixel(1, 1, image::Rgba([10, 20, 30, 0]));
    let mut dib = Vec::new();
    dib.extend_from_slice(&40u32.to_le_bytes());
    dib.extend_from_slice(&2i32.to_le_bytes());
    dib.extend_from_slice(&(-2i32).to_le_bytes());
    dib.extend_from_slice(&1u16.to_le_bytes());
    dib.extend_from_slice(&32u16.to_le_bytes());
    dib.extend_from_slice(&[0u8; 24]);
    for p in image.pixels() {
      dib.extend_from_slice(&[p.0[2], p.0[1], p.0[0], p.0[3]]);
    }
    assert_eq!(decode_dib(&dib).expect("the dib reads"), image);
  }

  #[test]
  fn reads_an_8_bit_palette_dib_through_the_bmp_reader() {
    let mut dib = Vec::new();
    dib.extend_from_slice(&40u32.to_le_bytes());
    dib.extend_from_slice(&2i32.to_le_bytes());
    dib.extend_from_slice(&1i32.to_le_bytes());
    dib.extend_from_slice(&1u16.to_le_bytes());
    dib.extend_from_slice(&8u16.to_le_bytes());
    dib.extend_from_slice(&BI_RGB.to_le_bytes());
    dib.extend_from_slice(&[0u8; 12]);
    dib.extend_from_slice(&2u32.to_le_bytes()); // colors used
    dib.extend_from_slice(&0u32.to_le_bytes());
    dib.extend_from_slice(&[0, 0, 255, 0]); // index 0: red
    dib.extend_from_slice(&[255, 0, 0, 0]); // index 1: blue
    dib.extend_from_slice(&[0, 1, 0, 0]); // one row, padded to 4 bytes
    let image = decode_dib(&dib).expect("the dib reads");
    assert_eq!(image.get_pixel(0, 0).0, [255, 0, 0, 255]);
    assert_eq!(image.get_pixel(1, 0).0, [0, 0, 255, 255]);
  }

  #[test]
  fn refuses_broken_dibs() {
    assert!(decode_dib(&[]).is_none());
    assert!(decode_dib(&[1, 2, 3, 4]).is_none());
    let mut short = dib_from_rgba(&sample(4, 4));
    short.truncate(60);
    assert!(decode_dib(&short).is_none());
  }

  #[test]
  fn thumbnails_fit_the_box_and_never_grow() {
    assert_eq!(thumb_size(1920, 1080), (284, 160));
    assert_eq!(thumb_size(4000, 100), (320, 8));
    assert_eq!(thumb_size(50, 40), (50, 40));
    assert_eq!(thumb_size(100, 2000), (8, 160));
    let png = thumbnail_png(&sample(400, 300)).expect("a thumbnail");
    let thumb = decode(&png, Some(ImageFormat::Png)).expect("it reads");
    assert_eq!(thumb.dimensions(), (213, 160));
  }

  #[test]
  fn png_round_trips_with_and_without_alpha() {
    let opaque = sample(7, 5);
    let png = encode_png(&opaque, true).expect("png");
    assert_eq!(decode(&png, None).expect("reads"), opaque);
    let mut clear = sample(7, 5);
    clear.put_pixel(3, 3, image::Rgba([1, 2, 3, 4]));
    let png = encode_png(&clear, false).expect("png");
    assert_eq!(decode(&png, Some(ImageFormat::Png)).expect("reads"), clear);
  }
}
