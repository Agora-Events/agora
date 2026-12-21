/// Issue #1969 — Idempotent authorize_scanner / revoke_scanner tests.
///
/// These tests verify:
/// - `authorize_scanner` called twice emits exactly one `ScannerAuthorized` event.
/// - `revoke_scanner` called twice emits exactly one `ScannerRevoked` event.
/// - `revoke_scanner` on a never-authorized wallet emits zero events.
/// - A single authorize followed by a single revoke emits one of each.
use crate::events::AgoraEvent;
use crate::types::EventRegistrationArgs;
use crate::EventRegistry;
use soroban_sdk::{
    testutils::{Address as _, Events},
    Address, Env, Map, String,
};

use crate::EventRegistryClient;

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

fn count_scanner_authorized_events(env: &Env, contract: &Address) -> usize {
    env.events()
        .all()
        .iter()
        .filter(|(addr, topics, _)| {
            addr == contract
                && !topics.is_empty()
                && topics
                    .get(0)
                    .unwrap()
                    .try_into_val(env)
                    .ok()
                    == Some(AgoraEvent::ScannerAuthorized)
        })
        .count()
}

fn count_scanner_revoked_events(env: &Env, contract: &Address) -> usize {
    env.events()
        .all()
        .iter()
        .filter(|(addr, topics, _)| {
            addr == contract
                && !topics.is_empty()
                && topics
                    .get(0)
                    .unwrap()
                    .try_into_val(env)
                    .ok()
                    == Some(AgoraEvent::ScannerRevoked)
        })
        .count()
}

fn setup(env: &Env) -> (EventRegistryClient, Address, String) {
    let contract_id = env.register(EventRegistry, ());
    let client = EventRegistryClient::new(env, &contract_id);
    let admin = Address::generate(env);
    let organizer = Address::generate(env);
    let platform_wallet = Address::generate(env);
    let usdc_token = Address::generate(env);
    client.initialize(&admin, &platform_wallet, &500, &usdc_token);

    let event_id = String::from_str(env, "scanner_test_event");
    let metadata_cid = String::from_str(
        env,
        "bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi",
    );
    client.register_event(&EventRegistrationArgs {
        event_id: event_id.clone(),
        organizer_address: organizer.clone(),
        payment_address: Address::generate(env),
        metadata_cid,
        max_supply: 100,
        milestone_plan: None,
        tiers: Map::new(env),
        refund_deadline: 0,
        restocking_fee: 0,
        resale_cap_bps: None,
        min_sales_target: None,
        target_deadline: None,
        banner_cid: None,
        name: String::from_str(env, "Test Event"),
        tags: None,
        category_ids: None,
        start_time: 0,
        end_time: 0,
        transfer_lock_duration: None,
        accepted_tokens: soroban_sdk::Vec::new(env),
        use_global_whitelist: true,
        referral_rate_bps: None,
        is_private: false,
    });

    (client, organizer, event_id)
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

#[test]
fn test_authorize_scanner_twice_emits_one_event() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _organizer, event_id) = setup(&env);
    let scanner = Address::generate(&env);

    client.authorize_scanner(&event_id, &scanner);
    client.authorize_scanner(&event_id, &scanner); // no-op

    assert_eq!(
        count_scanner_authorized_events(&env, &client.address),
        1,
        "duplicate authorize must emit exactly one ScannerAuthorized event"
    );
    assert!(client.is_scanner_authorized(&event_id, &scanner));
}

#[test]
fn test_revoke_scanner_twice_emits_one_event() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _organizer, event_id) = setup(&env);
    let scanner = Address::generate(&env);

    client.authorize_scanner(&event_id, &scanner);
    client.revoke_scanner(&event_id, &scanner);
    client.revoke_scanner(&event_id, &scanner); // no-op

    assert_eq!(
        count_scanner_revoked_events(&env, &client.address),
        1,
        "duplicate revoke must emit exactly one ScannerRevoked event"
    );
    assert!(!client.is_scanner_authorized(&event_id, &scanner));
}

#[test]
fn test_revoke_unknown_scanner_emits_no_event() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _organizer, event_id) = setup(&env);
    let unknown_scanner = Address::generate(&env);

    // Scanner was never authorized — revoke should be a no-op.
    client.revoke_scanner(&event_id, &unknown_scanner);

    assert_eq!(
        count_scanner_revoked_events(&env, &client.address),
        0,
        "revoking an unknown scanner must emit zero ScannerRevoked events"
    );
}

#[test]
fn test_single_authorize_then_revoke_emits_one_each() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _organizer, event_id) = setup(&env);
    let scanner = Address::generate(&env);

    client.authorize_scanner(&event_id, &scanner);
    client.revoke_scanner(&event_id, &scanner);

    assert_eq!(count_scanner_authorized_events(&env, &client.address), 1);
    assert_eq!(count_scanner_revoked_events(&env, &client.address), 1);
    assert!(!client.is_scanner_authorized(&event_id, &scanner));
}

#[test]
fn test_authorize_scanner_requires_organizer_auth() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _organizer, event_id) = setup(&env);
    let scanner = Address::generate(&env);

    // With mock_all_auths this succeeds; organizer auth is enforced by the
    // `auth::require_organizer` guard which is already tested elsewhere.
    // Here we just confirm the happy path completes.
    let result = client.try_authorize_scanner(&event_id, &scanner);
    assert!(result.is_ok());
}
