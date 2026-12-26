//! Database model structs for the Agora platform.
//!
//! Each module contains a struct that maps directly to a PostgreSQL table via
//! [`sqlx::FromRow`]. The entity relationships are:
//!
//! ```text
//! Organizer ──< Event ──< TicketTier ──< Ticket ──< Transaction
//!                                            └──────── User
//! ```
//!
//! All primary keys are UUID v4. `updated_at` fields are maintained automatically
//! by database triggers defined in the initial schema migration.

pub mod analytics;
pub mod audit_log;
pub mod blockchain_checkpoint;
pub mod category;
pub mod dispute;
pub mod event;
pub mod event_affiliate;
pub mod event_inventory_alert;
pub mod event_rating;
pub mod event_translation;
pub mod geo;
pub mod indexer_event;
pub mod organizer;
pub mod organizer_profile;
pub mod ticket;
pub mod transaction;
pub mod user;
pub mod webhook;
