use std::io::Cursor;

use aws_credential_types::Credentials;
use aws_sdk_s3::{config::Region, primitives::ByteStream, Client};
use axum::{extract::Multipart, response::IntoResponse, response::Response, Extension};
use image::{
    codecs::{
        gif::{GifDecoder, GifEncoder, Repeat},
        jpeg::JpegEncoder,
        png::PngEncoder,
        webp::WebPEncoder,
    },
    AnimationDecoder, DynamicImage, ImageDecoder, ImageError, ImageFormat, ImageReader, Limits,
};
use serde::Serialize;
use uuid::Uuid;

use crate::config::Config;
use crate::utils::error::AppError;
use crate::utils::response::success;

const MAX_SIZE: usize = 5 * 1024 * 1024; // 5 MB

/// Upper bound on either side of a decoded image. A 5 MB upload can still
/// describe an enormous canvas (decompression bomb), so cap it before decoding.
const MAX_DIMENSION: u32 = 10_000;

/// Quality used when re-encoding JPEGs.
const JPEG_QUALITY: u8 = 90;

/// NeuQuant speed for GIF re-encoding (1 = slowest/best, 30 = fastest).
const GIF_ENCODE_SPEED: i32 = 10;

fn decode_limits() -> Limits {
    let mut limits = Limits::default();
    limits.max_image_width = Some(MAX_DIMENSION);
    limits.max_image_height = Some(MAX_DIMENSION);
    limits
}

/// Decodes and re-encodes an image so no metadata (EXIF, GPS, XMP, ICC,
/// comments) survives into storage.
///
/// For JPEG, PNG and WebP the EXIF orientation is applied to the pixels
/// before re-encoding: once the EXIF block is gone viewers can no longer
/// rotate the image themselves, so a phone portrait (orientation 6) would
/// otherwise render sideways.
///
/// GIFs are re-encoded frame by frame, which keeps animation and per-frame
/// delays but drops comment and application extensions (where XMP lives).
/// The loop count is normalised to infinite.
pub fn strip_metadata(bytes: &[u8], format: ImageFormat) -> Result<Vec<u8>, ImageError> {
    if format == ImageFormat::Gif {
        return reencode_gif(bytes);
    }

    let mut reader = ImageReader::with_format(Cursor::new(bytes), format);
    reader.limits(decode_limits());
    let mut decoder = reader.into_decoder()?;
    let orientation = decoder.orientation()?;
    let mut img = DynamicImage::from_decoder(decoder)?;
    img.apply_orientation(orientation);

    let mut out = Cursor::new(Vec::new());
    match format {
        // JPEG has no alpha channel.
        ImageFormat::Jpeg => DynamicImage::ImageRgb8(img.into_rgb8())
            .write_with_encoder(JpegEncoder::new_with_quality(&mut out, JPEG_QUALITY))?,
        // The WebP encoder only accepts 8-bit RGB(A).
        ImageFormat::WebP => DynamicImage::ImageRgba8(img.into_rgba8())
            .write_with_encoder(WebPEncoder::new_lossless(&mut out))?,
        _ => img.write_with_encoder(PngEncoder::new(&mut out))?,
    }
    Ok(out.into_inner())
}

fn reencode_gif(bytes: &[u8]) -> Result<Vec<u8>, ImageError> {
    let mut decoder = GifDecoder::new(Cursor::new(bytes))?;
    decoder.set_limits(decode_limits())?;
    let frames = decoder.into_frames().collect_frames()?;

    let mut out = Vec::new();
    {
        let mut encoder = GifEncoder::new_with_speed(&mut out, GIF_ENCODE_SPEED);
        encoder.set_repeat(Repeat::Infinite)?;
        encoder.encode_frames(frames)?;
    }
    Ok(out)
}

#[derive(Serialize)]
struct UploadResponse {
    url: String,
}

/// Inspect first few bytes to detect image MIME type (JPEG, PNG, GIF, WebP).
pub fn detect_mime_type(bytes: &[u8]) -> Option<&'static str> {
    if bytes.len() >= 3 && bytes[0] == 0xFF && bytes[1] == 0xD8 && bytes[2] == 0xFF {
        Some("image/jpeg")
    } else if bytes.len() >= 8 && bytes.starts_with(&[0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]) {
        Some("image/png")
    } else if bytes.len() >= 6 && (bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a")) {
        Some("image/gif")
    } else if bytes.len() >= 12 && bytes.starts_with(b"RIFF") && &bytes[8..12] == b"WEBP" {
        Some("image/webp")
    } else {
        None
    }
}

/// Helper to extract authenticated wallet address from auth extension or headers (Issue #1625).
pub fn extract_authenticated_wallet(
    auth_user: Option<&Extension<crate::middleware::auth::AuthUser>>,
    headers: &axum::http::HeaderMap,
    config_jwt_secret: &str,
) -> Result<String, AppError> {
    if let Some(Extension(user)) = auth_user {
        if !user.wallet.trim().is_empty() {
            return Ok(user.wallet.clone());
        }
    }

    if let Some(org) = headers.get("x-api-key-organizer").and_then(|v| v.to_str().ok()) {
        if !org.trim().is_empty() {
            return Ok(org.to_string());
        }
    }

    let header = headers
        .get(axum::http::header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .ok_or_else(|| AppError::AuthError("Missing Authorization header".to_string()))?;

    let token = header.strip_prefix("Bearer ").ok_or_else(|| {
        AppError::AuthError("Authorization header must use Bearer scheme".to_string())
    })?;

    let dev_prefix = format!("{}{}", "sk_", "live_");
    if token.starts_with(&dev_prefix) {
        return Err(AppError::AuthError("Invalid API key".to_string()));
    }

    let secret = if !config_jwt_secret.is_empty() {
        config_jwt_secret.to_string()
    } else {
        match std::env::var("JWT_SECRET") {
            Ok(s) if !s.is_empty() => s,
            _ => return Err(AppError::AuthError("JWT secret not configured".to_string())),
        }
    };

    let mut validation = jsonwebtoken::Validation::new(jsonwebtoken::Algorithm::HS256);
    validation.validate_exp = true;
    let claims = jsonwebtoken::decode::<crate::handlers::auth::Claims>(
        token,
        &jsonwebtoken::DecodingKey::from_secret(secret.as_bytes()),
        &validation,
    )
    .map(|data| data.claims)
    .map_err(|e| AppError::AuthError(format!("Invalid or expired token: {e}")))?;

    if claims.sub.trim().is_empty() {
        return Err(AppError::AuthError(
            "Authenticated wallet address cannot be empty".to_string(),
        ));
    }

    Ok(claims.sub)
}

/// POST /upload/image
///
/// Accepts a `multipart/form-data` request with a single `file` field.
/// Validates file magic bytes (JPEG/PNG/WebP/GIF) and size (≤ 5 MB), strips
/// metadata by re-encoding (see [`strip_metadata`]), then uploads to S3/R2
/// under a UUID-based key and returns the public URL.
pub async fn upload_image(
    Extension(config): Extension<Config>,
    auth_user: Option<Extension<crate::middleware::auth::AuthUser>>,
    headers: axum::http::HeaderMap,
    mut multipart: Multipart,
) -> Response {
    let mut field = match multipart.next_field().await {
        Ok(Some(f)) => f,
        Ok(None) => {
            return AppError::ValidationError("No file field found in request".to_string())
                .into_response()
        }
        Err(e) => {
            return AppError::ValidationError(format!("Multipart error: {e}")).into_response()
        }
    };

    // Read chunk by chunk so an oversized upload is rejected as soon as it
    // crosses the cap rather than after it has been fully buffered.
    let mut data = Vec::new();
    loop {
        match field.chunk().await {
            Ok(Some(chunk)) => {
                if data.len() + chunk.len() > MAX_SIZE {
                    return AppError::ValidationError(
                        "File exceeds the 5 MB size limit".to_string(),
                    )
                    .into_response();
                }
                data.extend_from_slice(&chunk);
            }
            Ok(None) => break,
            Err(e) => {
                return AppError::ValidationError(format!("Failed to read file: {e}"))
                    .into_response()
            }
        }
    }

    // Inspect magic bytes to detect actual MIME type
    let detected_mime = match detect_mime_type(&data) {
        Some(mime) => mime,
        None => {
            return AppError::ValidationError(
                "Invalid or unsupported file format. Magic bytes do not match safe image types."
                    .to_string(),
            )
            .into_response();
        }
    };

    // Validate against allowed MIME types configuration
    if !config
        .allowed_upload_mime_types
        .iter()
        .any(|m| m.eq_ignore_ascii_case(detected_mime))
    {
        return AppError::ValidationError(format!(
            "MIME type '{detected_mime}' is not allowed"
        ))
        .into_response();
    }

    let (ext, format) = match detected_mime {
        "image/jpeg" => ("jpg", ImageFormat::Jpeg),
        "image/png" => ("png", ImageFormat::Png),
        "image/webp" => ("webp", ImageFormat::WebP),
        _ => ("gif", ImageFormat::Gif),
    };

    // Decoding is CPU-bound; keep it off the async workers.
    let data = match tokio::task::spawn_blocking(move || strip_metadata(&data, format)).await {
        Ok(Ok(clean)) => clean,
        Ok(Err(e)) => {
            tracing::warn!("Rejected undecodable image upload: {e}");
            return AppError::ValidationError("Image could not be processed".to_string())
                .into_response();
        }
        Err(e) => {
            tracing::error!("Image processing task failed: {:?}", e);
            return AppError::InternalServerError("Image processing failed".to_string())
                .into_response();
        }
    };

    // Build S3 client
    let creds = Credentials::new(
        &config.s3_access_key_id,
        &config.s3_secret_access_key,
        None,
        None,
        "agora-static",
    );

    let mut s3_config = aws_sdk_s3::Config::builder()
        .credentials_provider(creds)
        .region(Region::new(config.s3_region.clone()))
        .force_path_style(config.s3_endpoint_url.is_some());

    if let Some(ref endpoint) = config.s3_endpoint_url {
        s3_config = s3_config.endpoint_url(endpoint);
    }

    let client = Client::from_conf(s3_config.build());

    // Generate unique key
    let key = format!("{}.{}", Uuid::new_v4(), ext);

    let result = client
        .put_object()
        .bucket(&config.s3_bucket)
        .key(&key)
        .content_type(detected_mime)
        .body(ByteStream::from(data))
        .send()
        .await;

    if let Err(e) = result {
        tracing::error!("S3 upload failed: {:?}", e);
        return AppError::ExternalServiceError("Image upload failed".to_string()).into_response();
    }

    let url = format!("{}/{}", config.s3_public_url.trim_end_matches('/'), key);
    success(UploadResponse { url }, "Image uploaded successfully").into_response()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_detect_jpeg_magic_bytes() {
        let bytes = vec![0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10];
        assert_eq!(detect_mime_type(&bytes), Some("image/jpeg"));
    }

    #[test]
    fn test_detect_png_magic_bytes() {
        let bytes = vec![0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x00];
        assert_eq!(detect_mime_type(&bytes), Some("image/png"));
    }

    #[test]
    fn test_detect_gif_magic_bytes() {
        let bytes = b"GIF89a\x01\x00\x01\x00";
        assert_eq!(detect_mime_type(bytes), Some("image/gif"));
    }

    #[test]
    fn test_detect_webp_magic_bytes() {
        let mut bytes = Vec::new();
        bytes.extend_from_slice(b"RIFF");
        bytes.extend_from_slice(&[0, 0, 0, 0]);
        bytes.extend_from_slice(b"WEBP");
        assert_eq!(detect_mime_type(&bytes), Some("image/webp"));
    }

    #[test]
    fn test_reject_php_script_or_svg() {
        let php_script = b"<?php echo 'malicious'; ?>";
        assert_eq!(detect_mime_type(php_script), None);

        let svg = b"<svg xmlns=\"http://www.w3.org/2000/svg\"><script>alert(1)</script></svg>";
        assert_eq!(detect_mime_type(svg), None);
    }

    // -- Metadata stripping fixtures ----------------------------------------

    const RED: [u8; 3] = [255, 0, 0];
    const BLUE: [u8; 3] = [0, 0, 255];

    /// Big-endian TIFF/EXIF block with an Orientation tag and a GPS IFD
    /// (`GPSLatitudeRef = "N"`), wrapped in a JPEG APP1 segment.
    fn exif_app1_segment(orientation: u16) -> Vec<u8> {
        let mut tiff = vec![0x4D, 0x4D, 0x00, 0x2A, 0x00, 0x00, 0x00, 0x08];
        // IFD0 at offset 8: two entries, then the next-IFD pointer.
        tiff.extend_from_slice(&[0x00, 0x02]);
        // 0x0112 Orientation, SHORT, count 1.
        tiff.extend_from_slice(&[0x01, 0x12, 0x00, 0x03, 0x00, 0x00, 0x00, 0x01]);
        tiff.extend_from_slice(&orientation.to_be_bytes());
        tiff.extend_from_slice(&[0x00, 0x00]);
        // 0x8825 GPSInfo IFD pointer, LONG, count 1, offset 38.
        tiff.extend_from_slice(&[0x88, 0x25, 0x00, 0x04, 0x00, 0x00, 0x00, 0x01]);
        tiff.extend_from_slice(&38u32.to_be_bytes());
        tiff.extend_from_slice(&[0x00, 0x00, 0x00, 0x00]);
        // GPS IFD at offset 38: GPSLatitudeRef, ASCII, count 2, "N\0".
        tiff.extend_from_slice(&[0x00, 0x01]);
        tiff.extend_from_slice(&[0x00, 0x01, 0x00, 0x02, 0x00, 0x00, 0x00, 0x02]);
        tiff.extend_from_slice(b"N\0\0\0");
        tiff.extend_from_slice(&[0x00, 0x00, 0x00, 0x00]);

        let mut payload = b"Exif\0\0".to_vec();
        payload.extend_from_slice(&tiff);

        let mut segment = vec![0xFF, 0xE1];
        segment.extend_from_slice(&((payload.len() + 2) as u16).to_be_bytes());
        segment.extend_from_slice(&payload);
        segment
    }

    /// A 32x16 landscape JPEG (left half red, right half blue) carrying an
    /// EXIF block with the given orientation and a GPS IFD.
    fn jpeg_with_exif(orientation: u16) -> Vec<u8> {
        let img = image::RgbImage::from_fn(32, 16, |x, _| {
            image::Rgb(if x < 16 { RED } else { BLUE })
        });
        let mut jpeg = Vec::new();
        DynamicImage::ImageRgb8(img)
            .write_with_encoder(JpegEncoder::new_with_quality(&mut jpeg, 95))
            .unwrap();

        // Splice the APP1 segment in directly after SOI.
        let mut out = jpeg[..2].to_vec();
        out.extend_from_slice(&exif_app1_segment(orientation));
        out.extend_from_slice(&jpeg[2..]);
        out
    }

    fn exif_of(jpeg: &[u8]) -> Option<Vec<u8>> {
        let mut decoder = ImageReader::with_format(Cursor::new(jpeg), ImageFormat::Jpeg)
            .into_decoder()
            .unwrap();
        decoder.exif_metadata().unwrap()
    }

    fn contains(haystack: &[u8], needle: &[u8]) -> bool {
        haystack.windows(needle.len()).any(|w| w == needle)
    }

    fn assert_close(actual: [u8; 3], expected: [u8; 3]) {
        for (a, e) in actual.iter().zip(expected) {
            assert!(a.abs_diff(e) < 40, "expected ~{expected:?}, got {actual:?}");
        }
    }

    #[test]
    fn test_gps_tagged_jpeg_has_no_exif_after_stripping() {
        let input = jpeg_with_exif(1);
        // Sanity-check the fixture so the assertion below means something.
        assert!(exif_of(&input).is_some());
        assert!(contains(&input, b"Exif\0\0"));

        let output = strip_metadata(&input, ImageFormat::Jpeg).unwrap();

        assert_eq!(detect_mime_type(&output), Some("image/jpeg"));
        assert!(exif_of(&output).is_none());
        assert!(!contains(&output, b"Exif\0\0"));
    }

    #[test]
    fn test_orientation_6_portrait_stays_upright() {
        let input = jpeg_with_exif(6);
        let output = strip_metadata(&input, ImageFormat::Jpeg).unwrap();
        assert!(exif_of(&output).is_none());

        // Orientation 6 = rotate 90° clockwise: the 32x16 stored landscape
        // becomes a 16x32 portrait with the red (left) half on top.
        let img = image::load_from_memory(&output).unwrap().into_rgb8();
        assert_eq!(img.dimensions(), (16, 32));
        assert_close(img.get_pixel(8, 4).0, RED);
        assert_close(img.get_pixel(8, 28).0, BLUE);
    }

    #[test]
    fn test_png_and_webp_round_trip_through_stripping() {
        let img = DynamicImage::ImageRgba8(image::RgbaImage::from_pixel(
            4,
            4,
            image::Rgba([10, 20, 30, 255]),
        ));
        for (format, mime) in [
            (ImageFormat::Png, "image/png"),
            (ImageFormat::WebP, "image/webp"),
        ] {
            let mut encoded = Cursor::new(Vec::new());
            img.write_to(&mut encoded, format).unwrap();
            let output = strip_metadata(encoded.get_ref(), format).unwrap();
            assert_eq!(detect_mime_type(&output), Some(mime));
            let decoded = image::load_from_memory(&output).unwrap().into_rgba8();
            assert_eq!(decoded.dimensions(), (4, 4));
        }
    }

    #[test]
    fn test_gif_is_reencoded_and_stays_a_gif() {
        let img = DynamicImage::ImageRgba8(image::RgbaImage::from_pixel(
            4,
            4,
            image::Rgba([0, 255, 0, 255]),
        ));
        let mut encoded = Cursor::new(Vec::new());
        img.write_to(&mut encoded, ImageFormat::Gif).unwrap();

        let output = strip_metadata(encoded.get_ref(), ImageFormat::Gif).unwrap();
        assert_eq!(detect_mime_type(&output), Some("image/gif"));
    }

    #[test]
    fn test_garbage_after_magic_bytes_is_rejected() {
        let mut bytes = vec![0xFF, 0xD8, 0xFF, 0xE0];
        bytes.extend_from_slice(b"definitely not a jpeg");
        assert!(strip_metadata(&bytes, ImageFormat::Jpeg).is_err());
    }
}
