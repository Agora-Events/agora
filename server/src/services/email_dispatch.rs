//! Transactional email dispatch for ticket purchase (Issue #1342)
//!
//! Triggered after a PaymentProcessed event is confirmed from the blockchain indexer.
//! Sends PDF ticket + .ics calendar invite via Resend (or logs a stub in non-production when unconfigured).
//! Retries up to 3 times on failure.

use chrono::{DateTime, Utc};
use uuid::Uuid;

use crate::utils::ics::generate_ics;

/// Payload needed to send the attendee email.
#[derive(Debug, Clone)]
pub struct TicketEmailPayload {
    pub to_email: String,
    pub attendee_wallet: String,
    pub event_title: String,
    pub event_location: String,
    pub event_description: Option<String>,
    /// Public event page URL. `None` when the ticket has no event id, in which
    /// case the link is left out of the email body and the .ics description.
    pub event_link: Option<String>,
    pub dtstart: DateTime<Utc>,
    pub dtend: DateTime<Utc>,
    pub ticket_id: Uuid,
    pub pdf_bytes: Vec<u8>,
}

/// Generate ICS string for the payload.
pub fn build_ics(payload: &TicketEmailPayload) -> String {
    generate_ics(
        &payload.event_title,
        &payload.event_location,
        payload.event_description.as_deref().unwrap_or("Join us!"),
        payload.dtstart,
        payload.dtend,
        payload.event_link.as_deref().unwrap_or(""),
    )
}

/// Issue #1989: build the public event URL from the configured site base URL
/// (`Config::base_url`, env `BASE_URL`) — the same setting
/// `get_event_share_link` uses — instead of a hard-coded production host.
///
/// Returns `None` when there is no event id, so callers omit the link rather
/// than emailing a URL with an empty id. A trailing `/` on the base URL is
/// ignored so `https://staging.example/` and `https://staging.example` agree.
pub fn build_event_link(base_url: &str, event_id: Option<Uuid>) -> Option<String> {
    let id = event_id?;
    Some(format!("{}/events/{}", base_url.trim_end_matches('/'), id))
}

/// HTML body for the ticket email; the "View event" link only appears when
/// an event link is available.
fn build_email_html(payload: &TicketEmailPayload) -> String {
    let mut html = format!(
        "<p>Your ticket for <strong>{}</strong> is attached. Add to calendar with the .ics file.</p>",
        payload.event_title
    );
    if let Some(link) = &payload.event_link {
        html.push_str(&format!("<p><a href=\"{}\">View event</a></p>", link));
    }
    html
}

/// Send email with retry (up to 3 attempts).
/// Uses Resend API if RESEND_API_KEY is set; otherwise succeeds with a stub outside
/// production, and returns an error in production.
pub async fn send_ticket_email_with_retry(payload: TicketEmailPayload) -> Result<(), String> {
    let mut last_err = String::new();
    for attempt in 1..=3 {
        match send_ticket_email(&payload).await {
            Ok(()) => {
                tracing::info!(
                    ticket_id = %payload.ticket_id,
                    to = %payload.to_email,
                    attempt,
                    "Ticket email delivered"
                );
                return Ok(());
            }
            Err(e) => {
                last_err = e.clone();
                tracing::warn!(
                    ticket_id = %payload.ticket_id,
                    attempt,
                    error = %e,
                    "Ticket email delivery failed, retrying"
                );
                if attempt < 3 {
                    tokio::time::sleep(std::time::Duration::from_millis(200 * attempt as u64)).await;
                }
            }
        }
    }
    tracing::error!(
        ticket_id = %payload.ticket_id,
        error = %last_err,
        "Ticket email delivery failed after 3 retries"
    );
    Err(last_err)
}

async fn send_ticket_email(payload: &TicketEmailPayload) -> Result<(), String> {
    let api_key = std::env::var("RESEND_API_KEY").ok();
    let from = std::env::var("EMAIL_FROM").unwrap_or_else(|_| "noreply@agora.events".to_string());

    if api_key.is_none() {
        let rust_env = std::env::var("RUST_ENV")
            .unwrap_or_else(|_| "development".to_string())
            .to_lowercase();
        if rust_env == "production" {
            return Err("email provider not configured".to_string());
        }
        tracing::warn!(
            to = %payload.to_email,
            event = %payload.event_title,
            pdf_size = payload.pdf_bytes.len(),
            "[stub] Would send email with PDF + ICS"
        );
        return Ok(());
    }

    // Real Resend dispatch
    let api_key = api_key.unwrap();
    let ics = build_ics(payload);
    use base64::{engine::general_purpose::STANDARD as BASE64, Engine};
    let pdf_b64 = BASE64.encode(&payload.pdf_bytes);
    let ics_b64 = BASE64.encode(ics.as_bytes());

    let client = reqwest::Client::new();
    let body = serde_json::json!({
        "from": from,
        "to": [payload.to_email],
        "subject": format!("Your ticket for {}", payload.event_title),
        "html": build_email_html(payload),
        "attachments": [
            { "filename": "ticket.pdf", "content": pdf_b64 },
            { "filename": "invite.ics", "content": ics_b64 }
        ]
    });

    let resp = client
        .post("https://api.resend.com/emails")
        .bearer_auth(api_key)
        .json(&body)
        .send()
        .await
        .map_err(|e| format!("Resend request failed: {e}"))?;

    if resp.status().is_success() {
        Ok(())
    } else {
        let status = resp.status();
        let text = resp.text().await.unwrap_or_default();
        Err(format!("Resend error {status}: {text}"))
    }
}

/// Helper to be called from the indexer after PaymentProcessed confirmation.
/// Fetches ticket+event data and dispatches email. Must complete within 30s.
///
/// `base_url` is the configured public site URL (`Config::base_url`) used for
/// the event link in the email and calendar invite.
pub async fn dispatch_after_payment(pool: &sqlx::PgPool, base_url: &str, ticket_id: Uuid) {
    let start = std::time::Instant::now();

    // Fetch minimal data needed
    let row = sqlx::query_as::<_, DispatchRow>(
        r#"
        SELECT
            t.id as ticket_id,
            t.owner_wallet,
            t.buyer_wallet,
            e.title as event_title,
            e.location as event_location,
            e.description as event_description,
            e.start_time as dtstart,
            e.end_time as dtend,
            e.id as event_id
        FROM tickets t
        LEFT JOIN events e ON e.id = t.event_id
        WHERE t.id = $1
        "#,
    )
    .bind(ticket_id)
    .fetch_optional(pool)
    .await;

    let row = match row {
        Ok(Some(r)) => r,
        Ok(None) => {
            tracing::error!("dispatch_after_payment: ticket {ticket_id} not found");
            return;
        }
        Err(e) => {
            tracing::error!("dispatch_after_payment: db error {:?}", e);
            return;
        }
    };

    // Resolve recipient email – in real system we'd join users table; fallback to wallet-derived placeholder
    let to_email = format!("{}@placeholder.agora.events", row.owner_wallet.as_deref().unwrap_or("attendee"));
    let dtend = row.dtend.unwrap_or(row.dtstart + chrono::Duration::hours(2));

    // Generate PDF (reuse pdf util)
    let pdf_bytes = crate::utils::pdf::generate_ticket_pdf(
        row.event_title.as_deref().unwrap_or("Event"),
        &row.dtstart.format("%Y-%m-%d %H:%M UTC").to_string(),
        row.event_location.as_deref().unwrap_or("Venue TBA"),
        "General",
        &crate::utils::pdf::mask_wallet(row.owner_wallet.as_deref().unwrap_or("")),
        &ticket_id.to_string(),
    );

    let payload = TicketEmailPayload {
        to_email,
        attendee_wallet: row.owner_wallet.clone().unwrap_or_default(),
        event_title: row.event_title.clone().unwrap_or_else(|| "Event".to_string()),
        event_location: row.event_location.clone().unwrap_or_else(|| "Venue TBA".to_string()),
        event_description: row.event_description.clone(),
        event_link: build_event_link(base_url, row.event_id),
        dtstart: row.dtstart,
        dtend,
        ticket_id,
        pdf_bytes,
    };

    if let Err(e) = send_ticket_email_with_retry(payload).await {
        tracing::error!("Failed to deliver ticket email after retries: {}", e);
    }

    let elapsed = start.elapsed();
    if elapsed > std::time::Duration::from_secs(30) {
        tracing::warn!("Email dispatch exceeded 30s SLA: {:?}", elapsed);
    }
}

#[derive(Debug, sqlx::FromRow)]
struct DispatchRow {
    ticket_id: Uuid,
    owner_wallet: Option<String>,
    buyer_wallet: Option<String>,
    event_title: Option<String>,
    event_location: Option<String>,
    event_description: Option<String>,
    dtstart: DateTime<Utc>,
    dtend: Option<DateTime<Utc>>,
    event_id: Option<Uuid>,
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::TimeZone;

    #[test]
    fn test_build_ics_contains_fields() {
        let payload = TicketEmailPayload {
            to_email: "a@example.com".to_string(),
            attendee_wallet: "GABC".to_string(),
            event_title: "Concert".to_string(),
            event_location: "Lagos".to_string(),
            event_description: Some("Great".to_string()),
            event_link: Some("https://example.test/e/1".to_string()),
            dtstart: Utc.with_ymd_and_hms(2026, 6, 1, 10, 0, 0).unwrap(),
            dtend: Utc.with_ymd_and_hms(2026, 6, 1, 12, 0, 0).unwrap(),
            ticket_id: Uuid::new_v4(),
            pdf_bytes: vec![1, 2, 3],
        };
        let ics = build_ics(&payload);
        assert!(ics.contains("SUMMARY:Concert"));
        assert!(ics.contains("LOCATION:Lagos"));
        assert!(ics.contains("DTSTART:20260601T100000Z"));
        assert!(ics.contains("https://example.test/e/1"));
    }

    fn test_payload() -> TicketEmailPayload {
        TicketEmailPayload {
            to_email: "a@example.com".to_string(),
            attendee_wallet: "GABC".to_string(),
            event_title: "Concert".to_string(),
            event_location: "Lagos".to_string(),
            event_description: None,
            event_link: Some("https://example.test/e/1".to_string()),
            dtstart: Utc::now(),
            dtend: Utc::now() + chrono::Duration::hours(2),
            ticket_id: Uuid::new_v4(),
            pdf_bytes: vec![0x25, 0x50, 0x44, 0x46],
        }
    }

    #[test]
    fn test_build_event_link_uses_configured_base_url() {
        let id = Uuid::parse_str("6f1c2b0e-8a4d-4c3e-9b7a-1d2e3f405162").unwrap();
        assert_eq!(
            build_event_link("https://staging.agora.test", Some(id)),
            Some("https://staging.agora.test/events/6f1c2b0e-8a4d-4c3e-9b7a-1d2e3f405162".to_string())
        );
        assert_eq!(
            build_event_link("http://localhost:3000", Some(id)),
            Some("http://localhost:3000/events/6f1c2b0e-8a4d-4c3e-9b7a-1d2e3f405162".to_string())
        );
    }

    #[test]
    fn test_build_event_link_ignores_trailing_slash() {
        let id = Uuid::new_v4();
        assert_eq!(
            build_event_link("https://staging.agora.test/", Some(id)),
            build_event_link("https://staging.agora.test", Some(id))
        );
    }

    #[test]
    fn test_build_event_link_none_without_event_id() {
        assert_eq!(build_event_link("https://staging.agora.test", None), None);
    }

    #[test]
    fn test_email_html_includes_link_only_when_present() {
        let mut payload = test_payload();
        let html = build_email_html(&payload);
        assert!(html.contains("<a href=\"https://example.test/e/1\">View event</a>"));

        payload.event_link = None;
        let html = build_email_html(&payload);
        assert!(!html.contains("View event"));
        assert!(!html.contains("href"));
        assert!(html.contains("<strong>Concert</strong>"));
    }

    #[test]
    fn test_build_ics_without_link_has_no_event_url() {
        let mut payload = test_payload();
        payload.event_link = None;
        let ics = build_ics(&payload);
        assert!(!ics.contains("/events/"));
    }

    #[tokio::test]
    async fn test_send_stub_succeeds_without_api_key_in_development() {
        temp_env::async_with_vars(
            [
                ("RESEND_API_KEY", None::<&str>),
                ("RUST_ENV", Some("development")),
            ],
            async {
                let result = send_ticket_email(&test_payload()).await;
                assert!(result.is_ok());
            },
        )
        .await;
    }

    #[tokio::test]
    async fn test_send_fails_without_api_key_in_production() {
        temp_env::async_with_vars(
            [
                ("RESEND_API_KEY", None::<&str>),
                ("RUST_ENV", Some("production")),
            ],
            async {
                let result = send_ticket_email(&test_payload()).await;
                assert_eq!(result, Err("email provider not configured".to_string()));
            },
        )
        .await;
    }

    #[tokio::test]
    async fn test_retry_reports_missing_api_key_in_production() {
        temp_env::async_with_vars(
            [
                ("RESEND_API_KEY", None::<&str>),
                ("RUST_ENV", Some("PRODUCTION")),
            ],
            async {
                let result = send_ticket_email_with_retry(test_payload()).await;
                assert_eq!(result, Err("email provider not configured".to_string()));
            },
        )
        .await;
    }
}
