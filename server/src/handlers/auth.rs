//! # JWT Authentication Handler
//!
//! Implements a challenge-response authentication flow using Stellar wallet signing.
//!
//! ## Flow
//! 1. `POST /api/v1/auth/nonce` — client sends their wallet address, server returns a random nonce.
//! 2. `POST /api/v1/auth/verify` — client signs the nonce with their Stellar keypair and sends
//!    the signature + public key. Server verifies the signature and issues a 24-hour JWT.
//!
//! ## JWT Claims
//! ```json
//! { "sub": "<stellar_address>", "exp": <unix_ts>, "iat": <unix_ts> }
//! ```
//!
//! Protected handlers extract `user_address` from the token via [`extract_auth`].

use axum::{extract::State, response::IntoResponse, response::Response, Json};
use chrono::{Duration, Utc};
use ed25519_dalek::{Signature, VerifyingKey};
use jsonwebtoken::{decode, encode, Algorithm, DecodingKey, EncodingKey, Header, Validation};
use serde::{Deserialize, Serialize};
use sqlx::PgPool;
use std::env;

use crate::auth::service::AuthService;
use crate::utils::error::AppError;
use crate::utils::response::{empty_success, success};
use stellar_strkey::Strkey;

// ---------------------------------------------------------------------------
// JWT helpers
// ---------------------------------------------------------------------------

/// Maximum session lifetime in seconds (30 days). Refreshes that would push
/// the session beyond this window relative to the original `auth_time` are
/// rejected with 401. Configurable via `MAX_SESSION_LIFETIME_DAYS`.
pub fn max_session_lifetime_secs() -> i64 {
    let days = std::env::var("MAX_SESSION_LIFETIME_DAYS")
        .ok()
        .and_then(|v| v.parse::<i64>().ok())
        .unwrap_or(30);
    days * 86_400
}

/// JWT claims payload.
#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct Claims {
    /// Stellar wallet address of the authenticated organizer.
    pub sub: String,
    /// Issued-at timestamp (Unix seconds).
    pub iat: i64,
    /// Expiry timestamp (Unix seconds).
    pub exp: i64,
    /// Original authentication time (Unix seconds). Set once during
    /// `verify_signature` and copied unchanged on every refresh. Used to
    /// enforce a maximum session lifetime (Issue #1955).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub auth_time: Option<i64>,
}

pub fn jwt_secret() -> String {
    env::var("JWT_SECRET")
        .expect("JWT_SECRET environment variable is missing. It is required for signing JWTs.")
}

/// Encode a JWT for the given Stellar address with a 24-hour expiry.
///
/// `auth_time` is the Unix timestamp of the original authentication event.
/// When `None`, the current time is used (first issuance via `verify_signature`).
/// Pass the original `auth_time` unchanged on refresh so session-lifetime
/// enforcement always measures from the first login.
pub fn issue_jwt_at(address: &str, auth_time: Option<i64>) -> Result<String, AppError> {
    let now = Utc::now();
    let claims = Claims {
        sub: address.to_string(),
        iat: now.timestamp(),
        exp: (now + Duration::hours(24)).timestamp(),
        auth_time: Some(auth_time.unwrap_or_else(|| now.timestamp())),
    };
    encode(
        &Header::default(),
        &claims,
        &EncodingKey::from_secret(jwt_secret().as_bytes()),
    )
    .map_err(|e| AppError::InternalServerError(format!("Failed to issue JWT: {e}")))
}

/// Encode a JWT for the given Stellar address with a 24-hour expiry.
/// Convenience wrapper that sets `auth_time` to now (first issuance).
pub fn issue_jwt(address: &str) -> Result<String, AppError> {
    issue_jwt_at(address, None)
}

/// Decode and validate a JWT, returning the claims on success.
pub fn verify_jwt(token: &str) -> Result<Claims, AppError> {
    let mut validation = Validation::new(Algorithm::HS256);
    validation.validate_exp = true;
    decode::<Claims>(
        token,
        &DecodingKey::from_secret(jwt_secret().as_bytes()),
        &validation,
    )
    .map(|data| data.claims)
    .map_err(|e| AppError::AuthError(format!("Invalid or expired token: {e}")))
}

/// Extract the authenticated wallet address from the `Authorization: Bearer <token>` header.
///
/// Also accepts a trusted `x-api-key-organizer` header injected by the API key
/// middleware after validating a developer token. That header is stripped
/// from inbound client requests by the middleware, so its presence guarantees
/// a validated API key.
///
/// Returns `AppError::AuthError` if the header is missing, malformed, or the token is invalid.
pub fn extract_auth(headers: &axum::http::HeaderMap) -> Result<String, AppError> {
    if let Some(org) = headers.get("x-api-key-organizer").and_then(|v| v.to_str().ok()) {
        if !org.is_empty() {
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

    // Allow developer tokens to be handled by middleware's injected header/JWT path;
    // if we reach here with a developer token, it means it failed middleware validation.
    let dev_prefix = format!("{}{}", "sk_", "live_");
    if token.starts_with(&dev_prefix) {
        return Err(AppError::AuthError("Invalid API key".to_string()));
    }

    let claims = verify_jwt(token)?;
    Ok(claims.sub)
}

// ---------------------------------------------------------------------------
// Request / response types
// ---------------------------------------------------------------------------

#[derive(Debug, Deserialize)]
pub struct NonceRequest {
    /// Stellar wallet address (G… or C… format).
    pub address: String,
}

#[derive(Debug, Serialize)]
pub struct NonceResponse {
    pub nonce: String,
}

#[derive(Debug, Deserialize)]
pub struct VerifyRequest {
    /// Stellar wallet address that signed the nonce.
    pub address: String,
    /// The nonce that was previously issued for this address.
    pub nonce: String,
    /// Hex-encoded Ed25519 signature of the nonce bytes.
    pub signature: String,
    /// Hex-encoded 32-byte Ed25519 public key corresponding to the address.
    pub public_key: String,
}

#[derive(Debug, Serialize)]
pub struct TokenResponse {
    pub token: String,
}

// ---------------------------------------------------------------------------
// Handlers
// ---------------------------------------------------------------------------

/// `POST /api/v1/auth/nonce`
///
/// Issues a random nonce for the given wallet address. The nonce expires in
/// 5 minutes and is stored in the `jwt_nonces` table.
pub async fn request_nonce(
    State(pool): State<PgPool>,
    Json(payload): Json<NonceRequest>,
) -> Response {
    if payload.address.is_empty() {
        return AppError::ValidationError("address is required".to_string()).into_response();
    }

    // Validate that the address is a valid Stellar public key
    if validate_stellar_address(&payload.address).is_err() {
        return AppError::ValidationError("address must be a valid Stellar public key".to_string())
            .into_response();
    }

    // Generate a 32-byte random nonce encoded as hex
    let nonce = AuthService::generate_nonce();

    match sqlx::query("INSERT INTO jwt_nonces (nonce, address) VALUES ($1, $2)")
        .bind(&nonce)
        .bind(&payload.address)
        .execute(&pool)
        .await
    {
        Ok(_) => success(NonceResponse { nonce }, "Nonce issued").into_response(),
        Err(e) => {
            tracing::error!("Failed to store nonce: {:?}", e);
            AppError::DatabaseError(e).into_response()
        }
    }
}

/// Validates that a string is a valid Stellar public key or contract address.
///
/// A valid Stellar address:
/// - Starts with 'G' (public key) or 'C' (contract / passkey smart wallet)
/// - Is 56 characters long
/// - Contains only valid base32 characters
fn validate_stellar_address(address: &str) -> Result<(), String> {
    // Check basic format
    if (!address.starts_with('G') && !address.starts_with('C')) || address.len() != 56 {
        return Err("Address must start with G or C and be 56 characters long".to_string());
    }

    // Try to decode as Stellar strkey
    match Strkey::from_string(address) {
        Ok(Strkey::PublicKeyEd25519(_)) => Ok(()),
        Ok(Strkey::Contract(_)) => Ok(()),
        _ => Err("Invalid Stellar address format".to_string()),
    }
}

/// `POST /api/v1/auth/verify`
///
/// Verifies the Ed25519 signature of the nonce and issues a 24-hour JWT.
///
/// The client must sign the raw nonce bytes (not a hash) with the private key
/// corresponding to the provided public key.
pub async fn verify_signature(
    State(pool): State<PgPool>,
    Json(payload): Json<VerifyRequest>,
) -> Response {
    if payload.address.is_empty()
        || payload.nonce.is_empty()
        || payload.signature.is_empty()
        || payload.public_key.is_empty()
    {
        return AppError::ValidationError(
            "address, nonce, signature, and public_key are all required".to_string(),
        )
        .into_response();
    }

    // 1. Look up the nonce — must exist, be unused, and not expired
    struct NonceRow {
        id: uuid::Uuid,
        used: bool,
        expires_at: chrono::DateTime<Utc>,
    }

    let row = match sqlx::query_as::<_, (uuid::Uuid, bool, chrono::DateTime<Utc>)>(
        "SELECT id, used, expires_at FROM jwt_nonces WHERE nonce = $1 AND address = $2",
    )
    .bind(&payload.nonce)
    .bind(&payload.address)
    .fetch_optional(&pool)
    .await
    {
        Ok(Some(r)) => NonceRow {
            id: r.0,
            used: r.1,
            expires_at: r.2,
        },
        Ok(None) => {
            return AppError::AuthError("Nonce not found or address mismatch".to_string())
                .into_response();
        }
        Err(e) => {
            tracing::error!("Failed to fetch nonce: {:?}", e);
            return AppError::DatabaseError(e).into_response();
        }
    };

    if row.used {
        return AppError::AuthError("Nonce has already been used".to_string()).into_response();
    }

    if row.expires_at < Utc::now() {
        return AppError::AuthError("Nonce has expired".to_string()).into_response();
    }

    // 2. Verify the Ed25519 signature
    let sig_bytes = match hex::decode(&payload.signature) {
        Ok(b) => b,
        Err(_) => {
            return AppError::ValidationError("signature must be valid hex".to_string())
                .into_response();
        }
    };

    let pk_bytes = match hex::decode(&payload.public_key) {
        Ok(b) => b,
        Err(_) => {
            return AppError::ValidationError("public_key must be valid hex".to_string())
                .into_response();
        }
    };

    let pk_array: [u8; 32] = match pk_bytes.as_slice().try_into() {
        Ok(arr) => arr,
        Err(_) => {
            return AppError::ValidationError("public_key must be 32 bytes".to_string())
                .into_response();
        }
    };

    let strkey_pk = stellar_strkey::ed25519::PublicKey(pk_array);
    let strkey = stellar_strkey::Strkey::PublicKeyEd25519(strkey_pk);
    if strkey.to_string().as_str() != payload.address {
        return AppError::AuthError("Public key does not match address".to_string())
            .into_response();
    }

    let verifying_key = match pk_bytes
        .as_slice()
        .try_into()
        .ok()
        .and_then(|b: [u8; 32]| VerifyingKey::from_bytes(&b).ok())
    {
        Some(k) => k,
        None => {
            return AppError::ValidationError(
                "public_key must be a 32-byte Ed25519 key".to_string(),
            )
            .into_response();
        }
    };

    let signature = match sig_bytes
        .as_slice()
        .try_into()
        .ok()
        .map(|b: [u8; 64]| Signature::from_bytes(&b))
    {
        Some(s) => s,
        None => {
            return AppError::ValidationError("signature must be 64 bytes".to_string())
                .into_response();
        }
    };

    use ed25519_dalek::Verifier;
    if verifying_key
        .verify(payload.nonce.as_bytes(), &signature)
        .is_err()
    {
        return AppError::AuthError("Signature verification failed".to_string()).into_response();
    }

    // 3. Mark nonce as used (single-use)
    if let Err(e) = sqlx::query("UPDATE jwt_nonces SET used = TRUE WHERE id = $1")
        .bind(row.id)
        .execute(&pool)
        .await
    {
        tracing::error!("Failed to mark nonce as used: {:?}", e);
        return AppError::DatabaseError(e).into_response();
    }

    // 4. Issue JWT
    let token = match issue_jwt(&payload.address) {
        Ok(t) => t,
        Err(e) => return e.into_response(),
    };

    let mut response = success(
        TokenResponse {
            token: token.clone(),
        },
        "Authentication successful",
    )
    .into_response();

    // Generate CSRF token
    let csrf_token = AuthService::generate_csrf_token();

    let cookie = format!("XSRF-TOKEN={}; Path=/; HttpOnly; SameSite=Lax", csrf_token);
    response
        .headers_mut()
        .insert(axum::http::header::SET_COOKIE, cookie.parse().unwrap());

    response
}

/// `POST /api/v1/auth/refresh`
///
/// Renews an active JWT session (Issue #1607). Validates the existing unexpired
/// token and returns a fresh JWT with a reset 24-hour expiry window.
///
/// Enforces a configurable maximum session lifetime (default 30 days) measured
/// from the original `auth_time` claim (Issue #1955). Once the cap is exceeded
/// the caller must re-authenticate via `/auth/verify`. Legacy tokens without
/// `auth_time` are granted one migration refresh that stamps `auth_time` to
/// now; subsequent refreshes then enforce the cap normally.
pub async fn refresh_token(
    headers: axum::http::HeaderMap,
) -> Response {
    // Decode the current token to inspect its claims directly (we need
    // `auth_time`, not just the wallet address).
    let bearer = match headers
        .get(axum::http::header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .and_then(|s| s.strip_prefix("Bearer "))
    {
        Some(t) => t.to_string(),
        None => {
            return AppError::AuthError("Missing Authorization header".to_string()).into_response();
        }
    };

    let claims = match verify_jwt(&bearer) {
        Ok(c) => c,
        Err(e) => return e.into_response(),
    };

    let now = Utc::now().timestamp();

    // Determine the original authentication time.
    // Legacy tokens without `auth_time` are allowed one migration refresh
    // that stamps `auth_time` to the current time.
    let original_auth_time = match claims.auth_time {
        Some(t) => t,
        None => {
            // Migration path: treat now as auth_time for this refresh, then
            // the new token carries auth_time and the cap is enforced next time.
            tracing::debug!(
                sub = %claims.sub,
                "Legacy token without auth_time — granting migration refresh"
            );
            now
        }
    };

    // Enforce the maximum session lifetime.
    let session_age = now - original_auth_time;
    if session_age > max_session_lifetime_secs() {
        return AppError::AuthError(
            "Session has exceeded the maximum lifetime. Please re-authenticate.".to_string(),
        )
        .into_response();
    }

    let new_token = match issue_jwt_at(&claims.sub, Some(original_auth_time)) {
        Ok(t) => t,
        Err(e) => return e.into_response(),
    };

    let mut response = success(
        TokenResponse {
            token: new_token,
        },
        "Token refreshed successfully",
    )
    .into_response();

    let csrf_token = AuthService::generate_csrf_token();
    let cookie = format!("XSRF-TOKEN={}; Path=/; HttpOnly; SameSite=Lax", csrf_token);
    if let Ok(val) = cookie.parse() {
        response.headers_mut().insert(axum::http::header::SET_COOKIE, val);
    }

    response
}

/// `POST /api/v1/auth/logout`
///
/// Stateless logout — instructs the client to discard the token.
/// Since JWTs are stateless, server-side invalidation is not performed here.
pub async fn logout() -> Response {
    empty_success("Logged out successfully").into_response()
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;

    /// `jwt_secret()` reads `JWT_SECRET` from the process environment and
    /// panics if it's unset — correct for a real server, but tests need to
    /// set it themselves since nothing else in `cargo test --lib` does.
    fn ensure_test_jwt_secret() {
        std::env::set_var("JWT_SECRET", "test-secret-for-unit-tests-only-32b");
    }

    #[test]
    fn test_issue_and_verify_jwt() {
        ensure_test_jwt_secret();
        let address = "GABC123XYZ";
        let token = issue_jwt(address).expect("should issue JWT");
        let claims = verify_jwt(&token).expect("should verify JWT");
        assert_eq!(claims.sub, address);
    }

    #[test]
    fn test_verify_invalid_jwt() {
        ensure_test_jwt_secret();
        let result = verify_jwt("not.a.valid.token");
        assert!(result.is_err());
    }

    #[test]
    fn test_extract_auth_missing_header() {
        let headers = axum::http::HeaderMap::new();
        let result = extract_auth(&headers);
        assert!(result.is_err());
    }

    #[test]
    fn test_extract_auth_valid_token() {
        ensure_test_jwt_secret();
        let address = "GTEST456";
        let token = issue_jwt(address).unwrap();
        let mut headers = axum::http::HeaderMap::new();
        headers.insert(
            axum::http::header::AUTHORIZATION,
            format!("Bearer {token}").parse().unwrap(),
        );
        let extracted = extract_auth(&headers).unwrap();
        assert_eq!(extracted, address);
    }

    #[test]
    fn test_extract_auth_wrong_scheme() {
        let mut headers = axum::http::HeaderMap::new();
        headers.insert(
            axum::http::header::AUTHORIZATION,
            "Basic sometoken".parse().unwrap(),
        );
        let result = extract_auth(&headers);
        assert!(result.is_err());
    }

    #[test]
    fn test_validate_stellar_address_valid() {
        // Compute a real, correctly-checksummed Stellar public key rather
        // than hand-typing one — a single wrong character silently produces
        // an invalid strkey (wrong CRC16), which is exactly what this test
        // is supposed to catch, not accidentally exercise.
        let strkey_pk = Strkey::PublicKeyEd25519(stellar_strkey::ed25519::PublicKey([0u8; 32]));
        // `Strkey` has an inherent `to_string()` returning a `heapless::String`
        // (shadowing the std `ToString` blanket impl) — go through `format!`
        // to force a real `std::String` via the `Display` impl instead.
        let address = format!("{}", strkey_pk);
        assert!(validate_stellar_address(&address).is_ok());
    }

    #[test]
    fn test_validate_stellar_address_contract_valid() {
        let strkey_contract = Strkey::Contract(stellar_strkey::Contract([1u8; 32]));
        let address = format!("{}", strkey_contract);
        assert!(address.starts_with('C'));
        assert_eq!(address.len(), 56);
        assert!(validate_stellar_address(&address).is_ok());
    }

    #[test]
    fn test_validate_stellar_address_invalid_prefix() {
        // Starts with 'S' (secret key) - should be rejected
        let address = "SBG7W22374ZCGCCKCQY6W7W26TYSK7B2N4N43QY3G6T4AAMB4Y4Y6XYZ";
        let result = validate_stellar_address(address);
        assert!(result.is_err());
    }

    #[test]
    fn test_validate_stellar_address_wrong_length() {
        let address = "GABC123";
        let result = validate_stellar_address(address);
        assert!(result.is_err());
    }

    #[test]
    fn test_validate_stellar_address_completely_invalid() {
        let address = "not-an-address";
        let result = validate_stellar_address(address);
        assert!(result.is_err());
    }

    #[test]
    fn test_validate_stellar_address_empty() {
        let address = "";
        let result = validate_stellar_address(address);
        assert!(result.is_err());
    }

    #[tokio::test]
    async fn test_refresh_token_valid() {
        ensure_test_jwt_secret();
        let address = "GBZXN7PIRZGNMHGA72XZTOFGDPTGCLNQUTUZ22DCFPPYGBSRBPHOTWDY";
        let initial_token = issue_jwt(address).unwrap();

        let mut headers = axum::http::HeaderMap::new();
        headers.insert(
            axum::http::header::AUTHORIZATION,
            format!("Bearer {initial_token}").parse().unwrap(),
        );

        let response = refresh_token(headers).await;
        assert_eq!(response.status(), axum::http::StatusCode::OK);
    }

    // ── Issue #1955: Session lifetime cap ────────────────────────────────

    /// A fresh token with `auth_time` set to now must refresh successfully.
    #[tokio::test]
    async fn test_refresh_token_within_max_age_succeeds() {
        ensure_test_jwt_secret();
        let address = "GBZXN7PIRZGNMHGA72XZTOFGDPTGCLNQUTUZ22DCFPPYGBSRBPHOTWDY";
        // issue_jwt calls issue_jwt_at(_, None) → auth_time = now.
        let token = issue_jwt(address).unwrap();

        let mut headers = axum::http::HeaderMap::new();
        headers.insert(
            axum::http::header::AUTHORIZATION,
            format!("Bearer {token}").parse().unwrap(),
        );
        let response = refresh_token(headers).await;
        assert_eq!(response.status(), axum::http::StatusCode::OK);
    }

    /// A token whose `auth_time` is more than 30 days in the past must be
    /// rejected with 401.
    #[tokio::test]
    async fn test_refresh_token_exceeds_max_session_age_returns_401() {
        ensure_test_jwt_secret();
        let address = "GBZXN7PIRZGNMHGA72XZTOFGDPTGCLNQUTUZ22DCFPPYGBSRBPHOTWDY";
        let now = Utc::now();
        // Set auth_time 31 days in the past — beyond the 30-day cap.
        let old_auth_time = (now - Duration::days(31)).timestamp();
        let token = issue_jwt_at(address, Some(old_auth_time)).unwrap();

        let mut headers = axum::http::HeaderMap::new();
        headers.insert(
            axum::http::header::AUTHORIZATION,
            format!("Bearer {token}").parse().unwrap(),
        );
        let response = refresh_token(headers).await;
        assert_eq!(response.status(), axum::http::StatusCode::UNAUTHORIZED);
    }

    /// A legacy token without `auth_time` must be granted exactly one
    /// migration refresh (the new token will then carry `auth_time`).
    #[tokio::test]
    async fn test_refresh_legacy_token_without_auth_time_migrates() {
        ensure_test_jwt_secret();
        let address = "GBZXN7PIRZGNMHGA72XZTOFGDPTGCLNQUTUZ22DCFPPYGBSRBPHOTWDY";
        let now = Utc::now();

        // Build a legacy token manually: Claims without auth_time.
        #[derive(serde::Serialize)]
        struct LegacyClaims {
            sub: String,
            iat: i64,
            exp: i64,
        }
        let legacy = LegacyClaims {
            sub: address.to_string(),
            iat: now.timestamp(),
            exp: (now + Duration::hours(24)).timestamp(),
        };
        let token = encode(
            &Header::default(),
            &legacy,
            &EncodingKey::from_secret(jwt_secret().as_bytes()),
        )
        .unwrap();

        let mut headers = axum::http::HeaderMap::new();
        headers.insert(
            axum::http::header::AUTHORIZATION,
            format!("Bearer {token}").parse().unwrap(),
        );
        // The migration refresh must succeed with 200.
        let response = refresh_token(headers).await;
        assert_eq!(response.status(), axum::http::StatusCode::OK);
    }

    /// `issue_jwt_at` propagates `auth_time` unchanged, and `verify_jwt` can
    /// round-trip it back out.
    #[test]
    fn test_issue_jwt_at_preserves_auth_time() {
        ensure_test_jwt_secret();
        let addr = "GBZXN7PIRZGNMHGA72XZTOFGDPTGCLNQUTUZ22DCFPPYGBSRBPHOTWDY";
        let auth_ts = Utc::now().timestamp() - 3600; // 1 hour ago
        let token = issue_jwt_at(addr, Some(auth_ts)).unwrap();
        let claims = verify_jwt(&token).unwrap();
        assert_eq!(claims.auth_time, Some(auth_ts));
        assert_eq!(claims.sub, addr);
    }

    /// `issue_jwt` (the first-issuance wrapper) must populate `auth_time`.
    #[test]
    fn test_issue_jwt_sets_auth_time() {
        ensure_test_jwt_secret();
        let token = issue_jwt("GBZXN7PIRZGNMHGA72XZTOFGDPTGCLNQUTUZ22DCFPPYGBSRBPHOTWDY").unwrap();
        let claims = verify_jwt(&token).unwrap();
        assert!(
            claims.auth_time.is_some(),
            "auth_time must be set on first issuance"
        );
    }
}
