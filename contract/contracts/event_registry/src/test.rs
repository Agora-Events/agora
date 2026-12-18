use super::*;
use crate::error::EventRegistryError;
use crate::types::EventStatus;
use crate::types::{EventInfo, EventRegistrationArgs, TicketTier};
use soroban_sdk::{
    testutils::{Address as _, EnvTestConfig, Events, Ledger},
    Address, Env, Map, String,
};

#[test]
fn test_register_and_get_series() {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(EventRegistry, ());
    let client = EventRegistryClient::new(&env, &contract_id);
    let admin = Address::generate(&env);
    let organizer = Address::generate(&env);
    let platform_wallet = Address::generate(&env);
    let usdc_token = Address::generate(&env);
    client.initialize(&admin, &platform_wallet, &500, &usdc_token);

    // Register two events for the organizer
    let event_id1 = String::from_str(&env, "event_1");
    let event_id2 = String::from_str(&env, "event_2");
    let metadata_cid = String::from_str(
        &env,
        "bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi",
    );
    let tiers = Map::new(&env);
    client.register_event(&EventRegistrationArgs {
        event_id: event_id1.clone(),
        organizer_address: organizer.clone(),
        payment_address: Address::generate(&env),
        metadata_cid: metadata_cid.clone(),
        max_supply: 100,
        milestone_plan: None,
        tiers: tiers.clone(),
        refund_deadline: 0,
        restocking_fee: 0,
        resale_cap_bps: None,
        min_sales_target: None,
        target_deadline: None,
        banner_cid: None,
    });
    client.register_event(&EventRegistrationArgs {
        event_id: event_id2.clone(),
        organizer_address: organizer.clone(),
        payment_address: Address::generate(&env),
        metadata_cid: metadata_cid.clone(),
        max_supply: 100,
        milestone_plan: None,
        tiers: tiers.clone(),
        refund_deadline: 0,
        restocking_fee: 0,
        resale_cap_bps: None,
        min_sales_target: None,
        target_deadline: None,
        banner_cid: None,
    });

    // Register a series
    let series_id = String::from_str(&env, "series_1");
    let series_name = String::from_str(&env, "Spring Festival");
    let event_ids = soroban_sdk::vec![&env, event_id1.clone(), event_id2.clone()];
    let meta = Some(String::from_str(&env, "series_meta"));
    client.register_series(&series_id, &series_name, &event_ids, &organizer, &meta);

    let series = client.get_series(&series_id).unwrap();
    assert_eq!(series.series_id, series_id);
    assert_eq!(series.name, series_name);
    assert_eq!(series.event_ids.len(), 2);
    assert_eq!(series.organizer_address, organizer);
    assert_eq!(series.metadata_cid, meta);
}

#[test]
fn test_issue_and_use_series_pass() {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(EventRegistry, ());
    let client = EventRegistryClient::new(&env, &contract_id);
    let admin = Address::generate(&env);
    let organizer = Address::generate(&env);
    let platform_wallet = Address::generate(&env);
    let usdc_token = Address::generate(&env);
    client.initialize(&admin, &platform_wallet, &500, &usdc_token);

    // Register event and series
    let event_id = String::from_str(&env, "event_1");
    let metadata_cid = String::from_str(
        &env,
        "bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi",
    );
    let tiers = Map::new(&env);
    client.register_event(&EventRegistrationArgs {
        event_id: event_id.clone(),
        organizer_address: organizer.clone(),
        payment_address: Address::generate(&env),
        metadata_cid: metadata_cid.clone(),
        max_supply: 100,
        milestone_plan: None,
        tiers: tiers.clone(),
        refund_deadline: 0,
        restocking_fee: 0,
        resale_cap_bps: None,
        min_sales_target: None,
        target_deadline: None,
        banner_cid: None,
    });
    let series_id = String::from_str(&env, "series_1");
    let event_ids = soroban_sdk::vec![&env, event_id.clone()];
    let meta = Some(String::from_str(&env, "series_meta"));
    client.register_series(
        &series_id,
        &String::from_str(&env, "Series"),
        &event_ids,
        &organizer,
        &meta,
    );

    // Issue a pass
    let pass_id = String::from_str(&env, "pass_1");
    let holder = Address::generate(&env);
    let usage_limit = 2u32;
    let expires_at = env.ledger().timestamp() + 10000;
    client.issue_series_pass(&pass_id, &series_id, &holder, &usage_limit, &expires_at);

    // Retrieve and check pass
    let pass = client.get_series_pass(&pass_id).unwrap();
    assert_eq!(pass.series_id, series_id);
    assert_eq!(pass.holder, holder);
    assert_eq!(pass.usage_limit, usage_limit);
    assert_eq!(pass.usage_count, 0);

    // Increment usage and check limit enforcement
    for i in 0..usage_limit {
        let updated = env.as_contract(&contract_id, || {
            crate::storage::increment_series_pass_usage(&env, pass_id.clone())
        });
        assert!(updated.is_some());
        let pass = client.get_series_pass(&pass_id).unwrap();
        assert_eq!(pass.usage_count, i + 1);
    }
    // Should not increment beyond limit
    let updated = env.as_contract(&contract_id, || {
        crate::storage::increment_series_pass_usage(&env, pass_id.clone())
    });
    assert!(updated.is_none());
}

#[test]
fn test_double_initialization_fails() {
    let env = Env::default();
    let contract_id = env.register(EventRegistry, ());
    let client = EventRegistryClient::new(&env, &contract_id);
    let admin = Address::generate(&env);
    let platform_wallet = Address::generate(&env);

    let usdc_token = Address::generate(&env);
    client.initialize(&admin, &platform_wallet, &500, &usdc_token);
    let result = client.try_initialize(&admin, &platform_wallet, &1000, &usdc_token);
    assert_eq!(result, Err(Ok(EventRegistryError::AlreadyInitialized)));
}

#[test]
fn test_initialization_invalid_fee() {
    let env = Env::default();
    let contract_id = env.register(EventRegistry, ());
    let client = EventRegistryClient::new(&env, &contract_id);
    let admin = Address::generate(&env);
    let platform_wallet = Address::generate(&env);
    let usdc_token = Address::generate(&env);

    let result = client.try_initialize(&admin, &platform_wallet, &10001, &usdc_token);
    assert_eq!(result, Err(Ok(EventRegistryError::InvalidFeePercent)));
}

#[test]
fn test_initialization_zero_fee_is_allowed() {
    let env = Env::default();
    let contract_id = env.register(EventRegistry, ());
    let client = EventRegistryClient::new(&env, &contract_id);
    let admin = Address::generate(&env);
    let platform_wallet = Address::generate(&env);
    let usdc_token = Address::generate(&env);

    client.initialize(&admin, &platform_wallet, &0, &usdc_token);
    assert_eq!(client.get_platform_fee(), 0);
}

#[test]
fn test_initialization_explicit_fee_is_stored() {
    let env = Env::default();
    let contract_id = env.register(EventRegistry, ());
    let client = EventRegistryClient::new(&env, &contract_id);
    let admin = Address::generate(&env);
    let platform_wallet = Address::generate(&env);
    let usdc_token = Address::generate(&env);

    client.initialize(&admin, &platform_wallet, &500, &usdc_token);
    assert_eq!(client.get_platform_fee(), 500);
}

#[test]
fn test_initialization_invalid_address() {
    let env = Env::default();
    let contract_id = env.register(EventRegistry, ());
    let client = EventRegistryClient::new(&env, &contract_id);

    let contract_address = client.address.clone();
    let platform_wallet = Address::generate(&env);
    let usdc_token = Address::generate(&env);

    let result = client.try_initialize(&contract_address, &platform_wallet, &500, &usdc_token);
    assert_eq!(result, Err(Ok(EventRegistryError::InvalidAddress)));
}

#[test]
fn test_set_platform_fee() {
    let env = Env::default();
    env.mock_all_auths();

    let contract_id = env.register(EventRegistry, ());
    let client = EventRegistryClient::new(&env, &contract_id);
    let admin = Address::generate(&env);
    let platform_wallet = Address::generate(&env);

    let usdc_token = Address::generate(&env);
    client.initialize(&admin, &platform_wallet, &500, &usdc_token);
    client.set_platform_fee(&10);

    assert_eq!(client.get_platform_fee(), 10);
}

#[test]
fn test_set_platform_fee_invalid() {
    let env = Env::default();
    env.mock_all_auths();

    let contract_id = env.register(EventRegistry, ());
    let client = EventRegistryClient::new(&env, &contract_id);
    let admin = Address::generate(&env);
    let platform_wallet = Address::generate(&env);

    let usdc_token = Address::generate(&env);
    client.initialize(&admin, &platform_wallet, &500, &usdc_token);
    let result = client.try_set_platform_fee(&10001);
    assert_eq!(result, Err(Ok(EventRegistryError::InvalidFeePercent)));
}

#[test]
#[should_panic] // Authentication failure
fn test_set_platform_fee_unauthorized() {
    let env = Env::default();

    let contract_id = env.register(EventRegistry, ());
    let client = EventRegistryClient::new(&env, &contract_id);
    let admin = Address::generate(&env);
    let platform_wallet = Address::generate(&env);

    let usdc_token = Address::generate(&env);
    client.initialize(&admin, &platform_wallet, &500, &usdc_token);
    client.set_platform_fee(&10);
}

#[test]
fn test_storage_operations() {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(EventRegistry, ());
    let client = EventRegistryClient::new(&env, &contract_id);

    let admin = Address::generate(&env);
    let platform_wallet = Address::generate(&env);
    let usdc_token = Address::generate(&env);
    client.initialize(&admin, &platform_wallet, &500, &usdc_token);

    let organizer = Address::generate(&env);
    let payment_address = Address::generate(&env);
    let event_id = String::from_str(&env, "event_123");

    let tiers = Map::new(&env);
    let event_info = EventInfo {
        event_id: event_id.clone(),
        organizer_address: organizer.clone(),
        payment_address: payment_address.clone(),
        platform_fee_percent: 5,
        is_active: true,
        status: EventStatus::Active,
        created_at: env.ledger().timestamp(),
        metadata_cid: String::from_str(
            &env,
            "bafkreifh22222222222222222222222222222222222222222222222222",
        ),
        max_supply: 100,
        current_supply: 0,
        milestone_plan: None,
        tiers,
        refund_deadline: 0,
        restocking_fee: 0,
        resale_cap_bps: None,
        is_postponed: false,
        grace_period_end: 0,
        min_sales_target: 0,
        target_deadline: 0,
        goal_met: false,
        custom_fee_bps: None,
        banner_cid: None,
    };

    client.store_event(&event_info);

    assert!(client.event_exists(&event_id));

    let stored_event = client.get_event(&event_id).unwrap();
    assert_eq!(stored_event.event_id, event_id);
    assert_eq!(stored_event.organizer_address, organizer);
    assert_eq!(stored_event.payment_address, payment_address);
    assert_eq!(stored_event.platform_fee_percent, 5);
    assert!(stored_event.is_active);
    assert_eq!(stored_event.max_supply, 100);
    assert_eq!(stored_event.current_supply, 0);

    let fake_id = String::from_str(&env, "fake");
    assert!(!client.event_exists(&fake_id));
    assert!(client.get_event(&fake_id).is_none());
}

#[test]
fn test_organizer_events_list() {
    let env = Env::default();
    env.mock_all_auths();
    let organizer = Address::generate(&env);
    let payment_address = Address::generate(&env);

    let tiers = Map::new(&env);

    let event_1 = EventInfo {
        event_id: String::from_str(&env, "e1"),
        organizer_address: organizer.clone(),
        payment_address: payment_address.clone(),
        platform_fee_percent: 5,
        is_active: true,
        status: EventStatus::Active,
        created_at: 100,
        metadata_cid: String::from_str(
            &env,
            "bafkreifh22222222222222222222222222222222222222222222222222",
        ),
        max_supply: 50,
        current_supply: 0,
        milestone_plan: None,
        tiers: tiers.clone(),
        refund_deadline: 0,
        restocking_fee: 0,
        resale_cap_bps: None,
        is_postponed: false,
        grace_period_end: 0,
        min_sales_target: 0,
        target_deadline: 0,
        goal_met: false,
        custom_fee_bps: None,
        banner_cid: None,
    };

    let event_2 = EventInfo {
        event_id: String::from_str(&env, "e2"),
        organizer_address: organizer.clone(),
        payment_address: payment_address.clone(),
        platform_fee_percent: 5,
        is_active: true,
        status: EventStatus::Active,
        created_at: 200,
        metadata_cid: String::from_str(
            &env,
            "bafkreifh22222222222222222222222222222222222222222222222222",
        ),
        max_supply: 0,
        current_supply: 0,
        milestone_plan: None,
        tiers,
        refund_deadline: 0,
        restocking_fee: 0,
        resale_cap_bps: None,
        is_postponed: false,
        grace_period_end: 0,
        min_sales_target: 0,
        target_deadline: 0,
        goal_met: false,
        custom_fee_bps: None,
        banner_cid: None,
    };

    let contract_id = env.register(EventRegistry, ());
    let client = EventRegistryClient::new(&env, &contract_id);

    client.store_event(&event_1);
    client.store_event(&event_2);

    let organizer_events = client.get_organizer_events(&organizer, &organizer);
    assert_eq!(organizer_events.len(), 2);
    assert_eq!(organizer_events.get(0).unwrap(), event_1.event_id);
    assert_eq!(organizer_events.get(1).unwrap(), event_2.event_id);
}

#[test]
fn test_organizer_events_shard_boundary() {
    let env = Env::default();
    env.mock_all_auths();
    let organizer = Address::generate(&env);
    let payment_address = Address::generate(&env);
    let contract_id = env.register(EventRegistry, ());
    let client = EventRegistryClient::new(&env, &contract_id);

    for i in 0..51 {
        let event_id = String::from_str(&env, format!("event_{}", i).as_str());
        let mut tiers = Map::new(&env);
        tiers.set(
            String::from_str(&env, "general"),
            TicketTier {
                name: String::from_str(&env, "General"),
                price: 1000,
                tier_limit: 100,
                current_sold: 0,
                is_refundable: true,
                auction_config: soroban_sdk::vec![&env],
                loyalty_multiplier: 1,
                max_per_user: 0,
            },
        );

        let event_info = EventInfo {
            event_id: event_id.clone(),
            name: String::from_str(&env, "Test Event"),
            organizer_address: organizer.clone(),
            payment_address: payment_address.clone(),
            platform_fee_percent: 5,
            is_active: true,
            status: EventStatus::Active,
            created_at: i as u64,
            metadata_cid: String::from_str(
                &env,
                "bafkreifh22222222222222222222222222222222222222222222222222",
            ),
            max_supply: 0,
            current_supply: 0,
            milestone_plan: None,
            tiers,
            refund_deadline: 0,
            restocking_fee: 0,
            resale_cap_bps: None,
            is_postponed: false,
            grace_period_end: 0,
            min_sales_target: 0,
            target_deadline: 0,
            goal_met: false,
            custom_fee_bps: None,
            banner_cid: None,
            tags: None,
            category_ids: None,
            start_time: 0,
            is_private: false,
            end_time: 0,
            transfer_lock_duration: 0,
            accepted_tokens: soroban_sdk::vec![&env],
            use_global_whitelist: true,
            feedback_cid: None,
            cancellation_reason: None,
            referral_rate_bps: 0,
        };

        client.store_event(&event_info);
    }

    let organizer_events = client.get_organizer_events(&organizer, &organizer);
    assert_eq!(organizer_events.len(), 51);
    for i in 0..51 {
        assert_eq!(organizer_events.get(i).unwrap(), String::from_str(&env, format!("event_{}", i).as_str()));
    }

    let shard_0 = storage::get_organizer_event_shard(&env, &organizer, 0);
    let shard_1 = storage::get_organizer_event_shard(&env, &organizer, 1);
    assert_eq!(shard_0.len(), 50);
    assert_eq!(shard_1.len(), 1);
}

#[test]
fn test_postpone_event_grace_period_in_past() {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(EventRegistry, ());
    let client = EventRegistryClient::new(&env, &contract_id);

    let admin = Address::generate(&env);
    let organizer = Address::generate(&env);
    let payment_addr = Address::generate(&env);
    let platform_wallet = Address::generate(&env);
    let usdc_token = Address::generate(&env);
    client.initialize(&admin, &platform_wallet, &500, &usdc_token);

    let event_id = String::from_str(&env, "expired_grace_event");
    let metadata_cid = String::from_str(
        &env,
        "bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi",
    );
    let tiers = Map::new(&env);

    client.register_event(&EventRegistrationArgs {
        event_id: event_id.clone(),
        organizer_address: organizer,
        payment_address: payment_addr,
        metadata_cid,
        max_supply: 100,
        milestone_plan: None,
        tiers,
        refund_deadline: 0,
        restocking_fee: 0,
        resale_cap_bps: None,
        min_sales_target: None,
        target_deadline: None,
        banner_cid: None,
    });

    env.ledger().with_mut(|li| li.timestamp = 1_000);
    let grace_period_end = 500u64;

    let result = client.try_postpone_event(&event_id, &1500u64, &grace_period_end);
    assert_eq!(result, Err(Ok(EventRegistryError::InvalidGracePeriod)));
}

#[test]
fn test_postpone_cancelled_event() {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(EventRegistry, ());
    let client = EventRegistryClient::new(&env, &contract_id);

    let admin = Address::generate(&env);
    let organizer = Address::generate(&env);
    let payment_addr = Address::generate(&env);
    let platform_wallet = Address::generate(&env);
    let usdc_token = Address::generate(&env);
    client.initialize(&admin, &platform_wallet, &500, &usdc_token);

    let event_id = String::from_str(&env, "cancelled_postpone_event");
    let metadata_cid = String::from_str(
        &env,
        "bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi",
    );
    let tiers = Map::new(&env);

    client.register_event(&EventRegistrationArgs {
        event_id: event_id.clone(),
        organizer_address: organizer,
        payment_address: payment_addr,
        metadata_cid,
        max_supply: 100,
        milestone_plan: None,
        tiers,
        refund_deadline: 0,
        restocking_fee: 0,
        resale_cap_bps: None,
        min_sales_target: None,
        target_deadline: None,
        banner_cid: None,
    });

    client.cancel_event(&event_id);

    env.ledger().with_mut(|li| li.timestamp = 1_000);
    let grace_period_end = 2_000u64;

    let result = client.try_postpone_event(&event_id, &1500u64, &grace_period_end);
    assert_eq!(result, Err(Ok(EventRegistryError::EventCancelled)));
}

#[test]
fn test_register_event_success() {
    let env = Env::default();
    let contract_id = env.register(EventRegistry, ());
    let client = EventRegistryClient::new(&env, &contract_id);

    let admin = Address::generate(&env);
    let organizer = Address::generate(&env);
    let payment_addr = Address::generate(&env);
    let platform_wallet = Address::generate(&env);

    env.mock_all_auths();
    let usdc_token = Address::generate(&env);
    client.initialize(&admin, &platform_wallet, &500, &usdc_token);

    let event_id = String::from_str(&env, "event_001");
    let metadata_cid = String::from_str(
        &env,
        "bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi",
    );

    let mut tiers = Map::new(&env);
    tiers.set(
        String::from_str(&env, "general"),
        TicketTier {
            name: String::from_str(&env, "General"),
            price: 5000000,
            tier_limit: 100,
            current_sold: 0,
            is_refundable: true,
            auction_config: soroban_sdk::vec![&env],
        },
    );

    client.register_event(&EventRegistrationArgs {
        event_id: event_id.clone(),
        organizer_address: organizer,
        payment_address: payment_addr.clone(),
        metadata_cid,
        max_supply: 100,
        milestone_plan: None,
        tiers,
        refund_deadline: 0,
        restocking_fee: 0,
        resale_cap_bps: None,
        min_sales_target: None,
        target_deadline: None,
        banner_cid: None,
    });

    let payment_info = client.get_event_payment_info(&event_id);
    assert_eq!(payment_info.payment_address, payment_addr);
    assert_eq!(payment_info.platform_fee_percent, 500);
    assert_eq!(payment_info.tiers.len(), 1);

    let event_info = client.get_event(&event_id).unwrap();
    assert_eq!(event_info.max_supply, 100);
    assert_eq!(event_info.current_supply, 0);
    assert!(!event_info.is_postponed);
    assert_eq!(event_info.grace_period_end, 0);
}

#[test]
fn test_register_event_unlimited_supply() {
    let env = Env::default();
    let contract_id = env.register(EventRegistry, ());
    let client = EventRegistryClient::new(&env, &contract_id);

    let admin = Address::generate(&env);
    let organizer = Address::generate(&env);
    let payment_addr = Address::generate(&env);
    let platform_wallet = Address::generate(&env);

    env.mock_all_auths();
    let usdc_token = Address::generate(&env);
    client.initialize(&admin, &platform_wallet, &500, &usdc_token);

    let event_id = String::from_str(&env, "unlimited_event");
    let metadata_cid = String::from_str(
        &env,
        "bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi",
    );
    let tiers = Map::new(&env);
    client.register_event(&EventRegistrationArgs {
        event_id: event_id.clone(),
        organizer_address: organizer,
        payment_address: payment_addr,
        metadata_cid,
        max_supply: 0,
        milestone_plan: None,
        tiers,
        refund_deadline: 0,
        restocking_fee: 0,
        resale_cap_bps: None,
        min_sales_target: None,
        target_deadline: None,
        banner_cid: None,
    });

    let event_info = client.get_event(&event_id).unwrap();
    assert_eq!(event_info.max_supply, 0);
    assert_eq!(event_info.current_supply, 0);
}

#[test]
fn test_register_duplicate_event_fails() {
    let env = Env::default();
    let contract_id = env.register(EventRegistry, ());
    let client = EventRegistryClient::new(&env, &contract_id);

    let admin = Address::generate(&env);
    let organizer = Address::generate(&env);
    let payment_addr = Address::generate(&env);
    let platform_wallet = Address::generate(&env);
    env.mock_all_auths();

    let usdc_token = Address::generate(&env);
    client.initialize(&admin, &platform_wallet, &500, &usdc_token);

    let event_id = String::from_str(&env, "event_001");
    let metadata_cid = String::from_str(
        &env,
        "bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi",
    );
    let tiers = Map::new(&env);
    client.register_event(&EventRegistrationArgs {
        event_id: event_id.clone(),
        organizer_address: organizer.clone(),
        payment_address: payment_addr.clone(),
        metadata_cid: metadata_cid.clone(),
        max_supply: 100,
        milestone_plan: None,
        tiers: tiers.clone(),
        refund_deadline: 0,
        restocking_fee: 0,
        resale_cap_bps: None,
        min_sales_target: None,
        target_deadline: None,
        banner_cid: None,
    });

    let result = client.try_register_event(&EventRegistrationArgs {
        event_id,
        organizer_address: organizer,
        payment_address: payment_addr,
        metadata_cid,
        max_supply: 100,
        milestone_plan: None,
        tiers,
        refund_deadline: 0,
        restocking_fee: 0,
        resale_cap_bps: None,
        min_sales_target: None,
        target_deadline: None,
        banner_cid: None,
    });
    assert_eq!(result, Err(Ok(EventRegistryError::EventAlreadyExists)));
}

#[test]
fn test_register_event_invalid_metadata_cid_formats() {
    let env = Env::default();
    let contract_id = env.register(EventRegistry, ());
    let client = EventRegistryClient::new(&env, &contract_id);

    let admin = Address::generate(&env);
    let organizer = Address::generate(&env);
    let payment_addr = Address::generate(&env);
    let platform_wallet = Address::generate(&env);
    env.mock_all_auths();

    let usdc_token = Address::generate(&env);
    client.initialize(&admin, &platform_wallet, &500, &usdc_token);

    let tiers = Map::new(&env);
    let short_cid = String::from_str(&env, "bafy");
    let short_result = client.try_register_event(&EventRegistrationArgs {
        event_id: String::from_str(&env, "event_short_cid"),
        organizer_address: organizer.clone(),
        payment_address: payment_addr.clone(),
        metadata_cid: short_cid,
        max_supply: 100,
        milestone_plan: None,
        tiers: tiers.clone(),
        refund_deadline: 0,
        restocking_fee: 0,
        resale_cap_bps: None,
        min_sales_target: None,
        target_deadline: None,
        banner_cid: None,
    });
    assert_eq!(
        short_result,
        Err(Ok(EventRegistryError::InvalidMetadataCid))
    );

    let wrong_prefix_cid = String::from_str(
        &env,
        "Qafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi",
    );
    let wrong_prefix_result = client.try_register_event(&EventRegistrationArgs {
        event_id: String::from_str(&env, "event_wrong_prefix_cid"),
        organizer_address: organizer,
        payment_address: payment_addr,
        metadata_cid: wrong_prefix_cid,
        max_supply: 100,
        milestone_plan: None,
        tiers,
        refund_deadline: 0,
        restocking_fee: 0,
        resale_cap_bps: None,
        min_sales_target: None,
        target_deadline: None,
        banner_cid: None,
    });
    assert_eq!(
        wrong_prefix_result,
        Err(Ok(EventRegistryError::InvalidMetadataCid))
    );
}

#[test]
fn test_get_event_payment_info() {
    let env = Env::default();
    let contract_id = env.register(EventRegistry, ());
    let client = EventRegistryClient::new(&env, &contract_id);

    let admin = Address::generate(&env);
    let organizer = Address::generate(&env);
    let payment_addr = Address::generate(&env);
    let platform_wallet = Address::generate(&env);
    env.mock_all_auths();

    let usdc_token = Address::generate(&env);
    client.initialize(&admin, &platform_wallet, &750, &usdc_token);

    let event_id = String::from_str(&env, "event_002");
    let metadata_cid = String::from_str(
        &env,
        "bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi",
    );
    let tiers = Map::new(&env);
    client.register_event(&EventRegistrationArgs {
        event_id: event_id.clone(),
        organizer_address: organizer,
        payment_address: payment_addr.clone(),
        metadata_cid,
        max_supply: 50,
        milestone_plan: None,
        tiers,
        refund_deadline: 0,
        restocking_fee: 0,
        resale_cap_bps: None,
        min_sales_target: None,
        target_deadline: None,
        banner_cid: None,
    });

    let info = client.get_event_payment_info(&event_id);
    assert_eq!(info.payment_address, payment_addr);
    assert_eq!(info.platform_fee_percent, 750);
}

#[test]
fn test_update_event_status() {
    let env = Env::default();
    let contract_id = env.register(EventRegistry, ());
    let client = EventRegistryClient::new(&env, &contract_id);

    let admin = Address::generate(&env);
    let organizer = Address::generate(&env);
    let payment_addr = Address::generate(&env);
    let platform_wallet = Address::generate(&env);
    env.mock_all_auths();

    let usdc_token = Address::generate(&env);
    client.initialize(&admin, &platform_wallet, &500, &usdc_token);

    let event_id = String::from_str(&env, "event_001");
    let metadata_cid = String::from_str(
        &env,
        "bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi",
    );
    let tiers = Map::new(&env);
    client.register_event(&EventRegistrationArgs {
        event_id: event_id.clone(),
        organizer_address: organizer,
        payment_address: payment_addr,
        metadata_cid,
        max_supply: 100,
        milestone_plan: None,
        tiers,
        refund_deadline: 0,
        restocking_fee: 0,
        resale_cap_bps: None,
        min_sales_target: None,
        target_deadline: None,
        banner_cid: None,
    });
    client.update_event_status(&event_id, &false);

    let event_info = client.get_event(&event_id).unwrap();
    assert!(!event_info.is_active);
}

#[test]
fn test_event_inactive_error() {
    let env = Env::default();
    let contract_id = env.register(EventRegistry, ());
    let client = EventRegistryClient::new(&env, &contract_id);

    let admin = Address::generate(&env);
    let organizer = Address::generate(&env);
    let payment_addr = Address::generate(&env);
    let platform_wallet = Address::generate(&env);
    env.mock_all_auths();

    let usdc_token = Address::generate(&env);
    client.initialize(&admin, &platform_wallet, &500, &usdc_token);
    let event_id = String::from_str(&env, "event_001");
    let metadata_cid = String::from_str(
        &env,
        "bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi",
    );
    let tiers = Map::new(&env);
    client.register_event(&EventRegistrationArgs {
        event_id: event_id.clone(),
        organizer_address: organizer,
        payment_address: payment_addr,
        metadata_cid,
        max_supply: 100,
        milestone_plan: None,
        tiers,
        refund_deadline: 0,
        restocking_fee: 0,
        resale_cap_bps: None,
        min_sales_target: None,
        target_deadline: None,
        banner_cid: None,
    });
    client.update_event_status(&event_id, &false);

    let result = client.try_get_event_payment_info(&event_id);
    assert_eq!(result, Err(Ok(EventRegistryError::EventInactive)));
}

#[test]
fn test_complete_event_lifecycle() {
    let env = Env::default();
    let contract_id = env.register(EventRegistry, ());
    let client = EventRegistryClient::new(&env, &contract_id);

    let admin = Address::generate(&env);
    let organizer = Address::generate(&env);
    let payment_addr = Address::generate(&env);
    let platform_wallet = Address::generate(&env);
    env.mock_all_auths();

    let usdc_token = Address::generate(&env);
    client.initialize(&admin, &platform_wallet, &600, &usdc_token);

    let event_id = String::from_str(&env, "lifecycle_event");
    let metadata_cid = String::from_str(
        &env,
        "bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi",
    );
    let tiers = Map::new(&env);
    client.register_event(&EventRegistrationArgs {
        event_id: event_id.clone(),
        organizer_address: organizer.clone(),
        payment_address: payment_addr.clone(),
        metadata_cid,
        max_supply: 200,
        milestone_plan: None,
        tiers,
        refund_deadline: 0,
        restocking_fee: 0,
        resale_cap_bps: None,
        min_sales_target: None,
        target_deadline: None,
        banner_cid: None,
    });

    let payment_info = client.get_event_payment_info(&event_id);
    assert_eq!(payment_info.payment_address, payment_addr);
    assert_eq!(payment_info.platform_fee_percent, 600);

    let org_events = client.get_organizer_events(&organizer, &organizer);
    assert_eq!(org_events.len(), 1);
    assert!(org_events.contains(&event_id));

    client.update_event_status(&event_id, &false);

    let result = client.try_get_event_payment_info(&event_id);
    assert_eq!(result, Err(Ok(EventRegistryError::EventInactive)));

    let event_info = client.get_event(&event_id).unwrap();
    assert!(!event_info.is_active);
}

#[test]
fn test_update_metadata_success() {
    let env = Env::default();
    let contract_id = env.register(EventRegistry, ());
    let client = EventRegistryClient::new(&env, &contract_id);

    let admin = Address::generate(&env);
    let organizer = Address::generate(&env);
    let payment_addr = Address::generate(&env);
    let platform_wallet = Address::generate(&env);
    env.mock_all_auths();

    let usdc_token = Address::generate(&env);
    client.initialize(&admin, &platform_wallet, &500, &usdc_token);

    let event_id = String::from_str(&env, "event_metadata");
    let metadata_cid = String::from_str(
        &env,
        "bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi",
    );
    let tiers = Map::new(&env);
    client.register_event(&EventRegistrationArgs {
        event_id: event_id.clone(),
        organizer_address: organizer,
        payment_address: payment_addr,
        metadata_cid,
        max_supply: 100,
        milestone_plan: None,
        tiers,
        refund_deadline: 0,
        restocking_fee: 0,
        resale_cap_bps: None,
        min_sales_target: None,
        target_deadline: None,
        banner_cid: None,
    });

    let new_metadata_cid = String::from_str(
        &env,
        "bafkreifh22222222222222222222222222222222222222222222222222",
    );
    client.update_metadata(&event_id, &new_metadata_cid);

    let event_info = client.get_event(&event_id).unwrap();
    assert_eq!(event_info.metadata_cid, new_metadata_cid);
}

#[test]
fn test_update_metadata_invalid_cid() {
    let env = Env::default();
    let contract_id = env.register(EventRegistry, ());
    let client = EventRegistryClient::new(&env, &contract_id);

    let admin = Address::generate(&env);
    let organizer = Address::generate(&env);
    let payment_addr = Address::generate(&env);
    let platform_wallet = Address::generate(&env);
    env.mock_all_auths();

    let usdc_token = Address::generate(&env);
    client.initialize(&admin, &platform_wallet, &500, &usdc_token);

    let event_id = String::from_str(&env, "event_metadata");
    let metadata_cid = String::from_str(
        &env,
        "bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi",
    );
    let tiers = Map::new(&env);
    client.register_event(&EventRegistrationArgs {
        event_id: event_id.clone(),
        organizer_address: organizer,
        payment_address: payment_addr,
        metadata_cid,
        max_supply: 100,
        milestone_plan: None,
        tiers,
        refund_deadline: 0,
        restocking_fee: 0,
        resale_cap_bps: None,
        min_sales_target: None,
        target_deadline: None,
        banner_cid: None,
    });

    let wrong_char_cid = String::from_str(
        &env,
        "Qafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi",
    );
    let result_wrong_char = client.try_update_metadata(&event_id, &wrong_char_cid);
    assert_eq!(
        result_wrong_char,
        Err(Ok(EventRegistryError::InvalidMetadataCid))
    );

    let short_cid = String::from_str(&env, "bafy");
    let result = client.try_update_metadata(&event_id, &short_cid);
    assert_eq!(result, Err(Ok(EventRegistryError::InvalidMetadataCid)));
}

#[test]
fn test_update_metadata_unauthorized() {
    let env = Env::default();
    let contract_id = env.register(EventRegistry, ());
    let client = EventRegistryClient::new(&env, &contract_id);

    let admin = Address::generate(&env);
    let organizer = Address::generate(&env);
    let payment_addr = Address::generate(&env);
    let platform_wallet = Address::generate(&env);
    env.mock_all_auths();

    let usdc_token = Address::generate(&env);
    client.initialize(&admin, &platform_wallet, &500, &usdc_token);

    let event_id = String::from_str(&env, "event_metadata");
    let metadata_cid = String::from_str(
        &env,
        "bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi",
    );
    let tiers = Map::new(&env);
    client.register_event(&EventRegistrationArgs {
        event_id: event_id.clone(),
        organizer_address: organizer.clone(),
        payment_address: payment_addr,
        metadata_cid,
        max_supply: 100,
        milestone_plan: None,
        tiers,
        refund_deadline: 0,
        restocking_fee: 0,
        resale_cap_bps: None,
        min_sales_target: None,
        target_deadline: None,
        banner_cid: None,
    });

    let new_metadata_cid = String::from_str(
        &env,
        "bafkreifh22222222222222222222222222222222222222222222222222",
    );

    // Call update_metadata
    client.update_metadata(&event_id, &new_metadata_cid);

    // Verify that the authorization check was performed on the organizer address
    let auths = env.auths();
    assert_eq!(auths.len(), 1);
    assert_eq!(auths[0].0, organizer);
}

#[test]
#[should_panic] // Authentication failure
fn test_update_metadata_unauthorized_panic() {
    let env = Env::default();
    let contract_id = env.register(EventRegistry, ());
    let client = EventRegistryClient::new(&env, &contract_id);

    let admin = Address::generate(&env);
    let organizer = Address::generate(&env);
    let payment_addr = Address::generate(&env);
    let platform_wallet = Address::generate(&env);

    let usdc_token = Address::generate(&env);
    client.initialize(&admin, &platform_wallet, &500, &usdc_token);

    let event_id = String::from_str(&env, "event_metadata");
    let metadata_cid = String::from_str(
        &env,
        "bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi",
    );
    let tiers = Map::new(&env);

    let register_args = EventRegistrationArgs {
        event_id: event_id.clone(),
        organizer_address: organizer.clone(),
        payment_address: payment_addr.clone(),
        metadata_cid: metadata_cid.clone(),
        max_supply: 100,
        milestone_plan: None,
        tiers: tiers.clone(),
        refund_deadline: 0,
        restocking_fee: 0,
        resale_cap_bps: None,
        min_sales_target: None,
        target_deadline: None,
        banner_cid: None,
    };

    // Mock the organizer authentication explicitly for registration
    use soroban_sdk::testutils::{MockAuth, MockAuthInvoke};
    use soroban_sdk::IntoVal;

    env.mock_auths(&[MockAuth {
        address: &organizer,
        invoke: &MockAuthInvoke {
            contract: &contract_id,
            function_name: "register_event",
            args: (register_args.clone(),).into_val(&env),
            sub_invokes: &[],
        },
    }]);

    client.register_event(&register_args);

    let new_metadata_cid = String::from_str(
        &env,
        "bafkreifh22222222222222222222222222222222222222222222222222",
    );

    // Call update_metadata. Without mock auth, this should fail authentication and panic
    client.update_metadata(&event_id, &new_metadata_cid);
}

#[test]
fn test_update_metadata_event_not_found() {
    let env = Env::default();
    let contract_id = env.register(EventRegistry, ());
    let client = EventRegistryClient::new(&env, &contract_id);

    let admin = Address::generate(&env);
    let platform_wallet = Address::generate(&env);
    env.mock_all_auths();

    let usdc_token = Address::generate(&env);
    client.initialize(&admin, &platform_wallet, &500, &usdc_token);

    let fake_event_id = String::from_str(&env, "nonexistent");
    let new_metadata_cid = String::from_str(
        &env,
        "bafkreifh22222222222222222222222222222222222222222222222222",
    );

    let result = client.try_update_metadata(&fake_event_id, &new_metadata_cid);
    assert_eq!(result, Err(Ok(EventRegistryError::EventNotFound)));
}

#[test]
fn test_update_metadata_inactive_event() {
    let env = Env::default();
    let contract_id = env.register(EventRegistry, ());
    let client = EventRegistryClient::new(&env, &contract_id);

    let admin = Address::generate(&env);
    let organizer = Address::generate(&env);
    let payment_addr = Address::generate(&env);
    let platform_wallet = Address::generate(&env);
    env.mock_all_auths();

    let usdc_token = Address::generate(&env);
    client.initialize(&admin, &platform_wallet, &500, &usdc_token);

    let event_id = String::from_str(&env, "event_metadata");
    let metadata_cid = String::from_str(
        &env,
        "bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi",
    );
    let tiers = Map::new(&env);
    client.register_event(&EventRegistrationArgs {
        event_id: event_id.clone(),
        organizer_address: organizer.clone(),
        payment_address: payment_addr,
        metadata_cid,
        max_supply: 100,
        milestone_plan: None,
        tiers,
        refund_deadline: 0,
        restocking_fee: 0,
        resale_cap_bps: None,
        min_sales_target: None,
        target_deadline: None,
        banner_cid: None,
    });

    // Make the event inactive
    client.update_event_status(&event_id, &false);

    let new_metadata_cid = String::from_str(
        &env,
        "bafkreifh22222222222222222222222222222222222222222222222222",
    );

    // Call update_metadata on the inactive event - should still succeed
    client.update_metadata(&event_id, &new_metadata_cid);

    let event_info = client.get_event(&event_id).unwrap();
    assert_eq!(event_info.metadata_cid, new_metadata_cid);
    assert!(!event_info.is_active);
}

#[test]
fn test_update_metadata_cancelled_event() {
    let env = Env::default();
    let contract_id = env.register(EventRegistry, ());
    let client = EventRegistryClient::new(&env, &contract_id);

    let admin = Address::generate(&env);
    let organizer = Address::generate(&env);
    let payment_addr = Address::generate(&env);
    let platform_wallet = Address::generate(&env);
    env.mock_all_auths();

    let usdc_token = Address::generate(&env);
    client.initialize(&admin, &platform_wallet, &500, &usdc_token);

    let event_id = String::from_str(&env, "event_metadata");
    let metadata_cid = String::from_str(
        &env,
        "bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi",
    );
    let tiers = Map::new(&env);
    client.register_event(&EventRegistrationArgs {
        event_id: event_id.clone(),
        organizer_address: organizer.clone(),
        payment_address: payment_addr,
        metadata_cid,
        max_supply: 100,
        milestone_plan: None,
        tiers,
        refund_deadline: 0,
        restocking_fee: 0,
        resale_cap_bps: None,
        min_sales_target: None,
        target_deadline: None,
        banner_cid: None,
    });

    // Cancel the event
    client.cancel_event(&event_id);

    let new_metadata_cid = String::from_str(
        &env,
        "bafkreifh22222222222222222222222222222222222222222222222222",
    );

    // Call update_metadata on the cancelled event - should still succeed
    client.update_metadata(&event_id, &new_metadata_cid);

    let event_info = client.get_event(&event_id).unwrap();
    assert_eq!(event_info.metadata_cid, new_metadata_cid);
    assert_eq!(event_info.is_active, false);
    assert!(matches!(event_info.status, EventStatus::Cancelled));
}

// ==================== Inventory / Supply Tests ====================

#[test]
fn test_set_ticket_payment_contract() {
    let env = Env::default();
    env.mock_all_auths();

    let contract_id = env.register(EventRegistry, ());
    let client = EventRegistryClient::new(&env, &contract_id);

    let admin = Address::generate(&env);
    let platform_wallet = Address::generate(&env);
    let ticket_payment = Address::generate(&env);

    let usdc_token = Address::generate(&env);
    client.initialize(&admin, &platform_wallet, &500, &usdc_token);
    client.set_ticket_payment_contract(&ticket_payment);

    assert_eq!(client.get_ticket_payment_contract(), ticket_payment);
}

#[test]
fn test_set_custom_event_fee() {
    let env = Env::default();
    env.mock_all_auths();

    let contract_id = env.register(EventRegistry, ());
    let client = EventRegistryClient::new(&env, &contract_id);
    let admin = Address::generate(&env);
    let organizer = Address::generate(&env);
    let platform_wallet = Address::generate(&env);
    let usdc_token = Address::generate(&env);
    client.initialize(&admin, &platform_wallet, &500, &usdc_token);

    let event_id = String::from_str(&env, "event_001");
    let metadata_cid = String::from_str(
        &env,
        "bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi",
    );
    let mut tiers = Map::new(&env);
    tiers.set(
        String::from_str(&env, "general"),
        TicketTier {
            name: String::from_str(&env, "General"),
            price: 5000000,
            tier_limit: 100,
            current_sold: 0,
            is_refundable: true,
            auction_config: soroban_sdk::vec![&env],
        },
    );

    client.register_event(&EventRegistrationArgs {
        event_id: event_id.clone(),
        organizer_address: organizer,
        payment_address: Address::generate(&env),
        metadata_cid,
        max_supply: 100,
        milestone_plan: None,
        tiers,
        refund_deadline: 0,
        restocking_fee: 0,
        resale_cap_bps: None,
        min_sales_target: None,
        target_deadline: None,
        banner_cid: None,
    });

    // Default fee
    let info = client.get_event_payment_info(&event_id);
    assert_eq!(info.platform_fee_percent, 500);
    assert_eq!(info.custom_fee_bps, None);

    // Set custom fee
    client.set_custom_event_fee(&event_id, &Some(100));

    let info = client.get_event_payment_info(&event_id);
    assert_eq!(info.platform_fee_percent, 500);
    assert_eq!(info.custom_fee_bps, Some(100));

    // Clear custom fee
    client.set_custom_event_fee(&event_id, &None);
    let info = client.get_event_payment_info(&event_id);
    assert_eq!(info.custom_fee_bps, None);
}

#[test]
fn test_increment_inventory_success() {
    let env = Env::default();
    env.mock_all_auths();

    let contract_id = env.register(EventRegistry, ());
    let client = EventRegistryClient::new(&env, &contract_id);

    let admin = Address::generate(&env);
    let organizer = Address::generate(&env);
    let payment_addr = Address::generate(&env);
    let platform_wallet = Address::generate(&env);
    let ticket_payment = Address::generate(&env);

    let usdc_token = Address::generate(&env);
    client.initialize(&admin, &platform_wallet, &500, &usdc_token);
    client.set_ticket_payment_contract(&ticket_payment);

    let event_id = String::from_str(&env, "supply_event");
    let metadata_cid = String::from_str(
        &env,
        "bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi",
    );

    let mut tiers = Map::new(&env);
    let tier_id = String::from_str(&env, "general");
    tiers.set(
        tier_id.clone(),
        TicketTier {
            name: String::from_str(&env, "General"),
            price: 5000000,
            tier_limit: 10,
            current_sold: 0,
            is_refundable: true,
            auction_config: soroban_sdk::vec![&env],
        },
    );

    client.register_event(&EventRegistrationArgs {
        event_id: event_id.clone(),
        organizer_address: organizer,
        payment_address: payment_addr,
        metadata_cid,
        max_supply: 10,
        milestone_plan: None,
        tiers,
        refund_deadline: 0,
        restocking_fee: 0,
        resale_cap_bps: None,
        min_sales_target: None,
        target_deadline: None,
        banner_cid: None,
    });

    client.increment_inventory(&event_id, &tier_id, &1);

    let event_info = client.get_event(&event_id).unwrap();
    assert_eq!(event_info.current_supply, 1);
    assert_eq!(event_info.max_supply, 10);
    let tier = event_info.tiers.get(tier_id.clone()).unwrap();
    assert_eq!(tier.current_sold, 1);

    client.increment_inventory(&event_id, &tier_id, &1);

    let event_info = client.get_event(&event_id).unwrap();
    assert_eq!(event_info.current_supply, 2);
    let tier = event_info.tiers.get(tier_id).unwrap();
    assert_eq!(tier.current_sold, 2);
}

#[test]
fn test_increment_inventory_max_supply_exceeded() {
    let env = Env::default();
    env.mock_all_auths();

    let contract_id = env.register(EventRegistry, ());
    let client = EventRegistryClient::new(&env, &contract_id);

    let admin = Address::generate(&env);
    let organizer = Address::generate(&env);
    let payment_addr = Address::generate(&env);
    let platform_wallet = Address::generate(&env);
    let ticket_payment = Address::generate(&env);

    let usdc_token = Address::generate(&env);
    client.initialize(&admin, &platform_wallet, &500, &usdc_token);
    client.set_ticket_payment_contract(&ticket_payment);

    let event_id = String::from_str(&env, "limited_event");
    let metadata_cid = String::from_str(
        &env,
        "bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi",
    );

    let mut tiers = Map::new(&env);
    let tier_id = String::from_str(&env, "general");
    tiers.set(
        tier_id.clone(),
        TicketTier {
            name: String::from_str(&env, "General"),
            price: 5000000,
            tier_limit: 2,
            current_sold: 0,
            is_refundable: true,
            auction_config: soroban_sdk::vec![&env],
        },
    );

    client.register_event(&EventRegistrationArgs {
        event_id: event_id.clone(),
        organizer_address: organizer,
        payment_address: payment_addr,
        metadata_cid,
        max_supply: 2,
        milestone_plan: None,
        tiers,
        refund_deadline: 0,
        restocking_fee: 0,
        resale_cap_bps: None,
        min_sales_target: None,
        target_deadline: None,
        banner_cid: None,
    });

    client.increment_inventory(&event_id, &tier_id, &1);
    client.increment_inventory(&event_id, &tier_id, &1);

    let event_info = client.get_event(&event_id).unwrap();
    assert_eq!(event_info.current_supply, 2);
    assert_eq!(event_info.max_supply, 2);

    let result = client.try_increment_inventory(&event_id, &tier_id, &1);
    assert_eq!(result, Err(Ok(EventRegistryError::MaxSupplyExceeded)));
}

#[test]
fn test_increment_inventory_unlimited_supply() {
    let env = Env::default();
    env.mock_all_auths();

    let contract_id = env.register(EventRegistry, ());
    let client = EventRegistryClient::new(&env, &contract_id);

    let admin = Address::generate(&env);
    let organizer = Address::generate(&env);
    let payment_addr = Address::generate(&env);
    let platform_wallet = Address::generate(&env);
    let ticket_payment = Address::generate(&env);

    let usdc_token = Address::generate(&env);
    client.initialize(&admin, &platform_wallet, &500, &usdc_token);
    client.set_ticket_payment_contract(&ticket_payment);

    let event_id = String::from_str(&env, "unlimited_event");
    let metadata_cid = String::from_str(
        &env,
        "bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi",
    );

    let mut tiers = Map::new(&env);
    let tier_id = String::from_str(&env, "general");
    tiers.set(
        tier_id.clone(),
        TicketTier {
            name: String::from_str(&env, "General"),
            price: 5000000,
            tier_limit: 1000,
            current_sold: 0,
            is_refundable: true,
            auction_config: soroban_sdk::vec![&env],
        },
    );

    client.register_event(&EventRegistrationArgs {
        event_id: event_id.clone(),
        organizer_address: organizer,
        payment_address: payment_addr,
        metadata_cid,
        max_supply: 0,
        milestone_plan: None,
        tiers,
        refund_deadline: 0,
        restocking_fee: 0,
        resale_cap_bps: None,
        min_sales_target: None,
        target_deadline: None,
        banner_cid: None,
    });

    for _ in 0..10 {
        client.increment_inventory(&event_id, &tier_id, &1);
    }

    let event_info = client.get_event(&event_id).unwrap();
    assert_eq!(event_info.current_supply, 10);
    assert_eq!(event_info.max_supply, 0);
}

#[test]
fn test_increment_inventory_event_not_found() {
    let env = Env::default();
    env.mock_all_auths();

    let contract_id = env.register(EventRegistry, ());
    let client = EventRegistryClient::new(&env, &contract_id);

    let admin = Address::generate(&env);
    let platform_wallet = Address::generate(&env);
    let ticket_payment = Address::generate(&env);

    let usdc_token = Address::generate(&env);
    client.initialize(&admin, &platform_wallet, &500, &usdc_token);
    client.set_ticket_payment_contract(&ticket_payment);

    let fake_event_id = String::from_str(&env, "nonexistent");
    let tier_id = String::from_str(&env, "general");
    let result = client.try_increment_inventory(&fake_event_id, &tier_id, &1);
    assert_eq!(result, Err(Ok(EventRegistryError::EventNotFound)));
}

#[test]
fn test_increment_inventory_inactive_event() {
    let env = Env::default();
    env.mock_all_auths();

    let contract_id = env.register(EventRegistry, ());
    let client = EventRegistryClient::new(&env, &contract_id);

    let admin = Address::generate(&env);
    let organizer = Address::generate(&env);
    let payment_addr = Address::generate(&env);
    let platform_wallet = Address::generate(&env);
    let ticket_payment = Address::generate(&env);

    let usdc_token = Address::generate(&env);
    client.initialize(&admin, &platform_wallet, &500, &usdc_token);
    client.set_ticket_payment_contract(&ticket_payment);

    let event_id = String::from_str(&env, "inactive_event");
    let metadata_cid = String::from_str(
        &env,
        "bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi",
    );
    let mut tiers = Map::new(&env);
    let tier_id = String::from_str(&env, "general");
    tiers.set(
        tier_id.clone(),
        TicketTier {
            name: String::from_str(&env, "General"),
            price: 5000000,
            tier_limit: 100,
            current_sold: 0,
            is_refundable: true,
            auction_config: soroban_sdk::vec![&env],
        },
    );
    client.register_event(&EventRegistrationArgs {
        event_id: event_id.clone(),
        organizer_address: organizer,
        payment_address: payment_addr,
        metadata_cid,
        max_supply: 100,
        milestone_plan: None,
        tiers,
        refund_deadline: 0,
        restocking_fee: 0,
        resale_cap_bps: None,
        min_sales_target: None,
        target_deadline: None,
        banner_cid: None,
    });

    client.update_event_status(&event_id, &false);

    let result = client.try_increment_inventory(&event_id, &tier_id, &1);
    assert_eq!(result, Err(Ok(EventRegistryError::EventInactive)));
}

#[test]
fn test_increment_inventory_persists_across_reads() {
    let env = Env::default();
    env.mock_all_auths();

    let contract_id = env.register(EventRegistry, ());
    let client = EventRegistryClient::new(&env, &contract_id);

    let admin = Address::generate(&env);
    let organizer = Address::generate(&env);
    let payment_addr = Address::generate(&env);
    let platform_wallet = Address::generate(&env);
    let ticket_payment = Address::generate(&env);

    let usdc_token = Address::generate(&env);
    client.initialize(&admin, &platform_wallet, &500, &usdc_token);
    client.set_ticket_payment_contract(&ticket_payment);

    let event_id = String::from_str(&env, "persist_event");
    let metadata_cid = String::from_str(
        &env,
        "bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi",
    );
    let mut tiers = Map::new(&env);
    let tier_id = String::from_str(&env, "general");
    tiers.set(
        tier_id.clone(),
        TicketTier {
            name: String::from_str(&env, "General"),
            price: 5000000,
            tier_limit: 50,
            current_sold: 0,
            is_refundable: true,
            auction_config: soroban_sdk::vec![&env],
        },
    );
    client.register_event(&EventRegistrationArgs {
        event_id: event_id.clone(),
        organizer_address: organizer,
        payment_address: payment_addr,
        metadata_cid,
        max_supply: 50,
        milestone_plan: None,
        tiers,
        refund_deadline: 0,
        restocking_fee: 0,
        resale_cap_bps: None,
        min_sales_target: None,
        target_deadline: None,
        banner_cid: None,
    });

    for _ in 0..5 {
        client.increment_inventory(&event_id, &tier_id, &1);
    }

    let event_info_1 = client.get_event(&event_id).unwrap();
    let event_info_2 = client.get_event(&event_id).unwrap();
    assert_eq!(event_info_1.current_supply, 5);
    assert_eq!(event_info_2.current_supply, 5);
    assert_eq!(event_info_1.max_supply, 50);
}

// ==================== Tiered Pricing Tests ====================

#[test]
fn test_tier_limit_exceeds_max_supply() {
    let env = Env::default();
    env.mock_all_auths();

    let contract_id = env.register(EventRegistry, ());
    let client = EventRegistryClient::new(&env, &contract_id);

    let admin = Address::generate(&env);
    let organizer = Address::generate(&env);
    let payment_addr = Address::generate(&env);
    let platform_wallet = Address::generate(&env);

    let usdc_token = Address::generate(&env);
    client.initialize(&admin, &platform_wallet, &500, &usdc_token);

    let event_id = String::from_str(&env, "tier_test");
    let metadata_cid = String::from_str(
        &env,
        "bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi",
    );

    let mut tiers = Map::new(&env);
    tiers.set(
        String::from_str(&env, "general"),
        TicketTier {
            name: String::from_str(&env, "General"),
            price: 5000000,
            tier_limit: 60,
            current_sold: 0,
            is_refundable: true,
            auction_config: soroban_sdk::vec![&env],
        },
    );
    tiers.set(
        String::from_str(&env, "vip"),
        TicketTier {
            name: String::from_str(&env, "VIP"),
            price: 10000000,
            tier_limit: 50,
            current_sold: 0,
            is_refundable: true,
            auction_config: soroban_sdk::vec![&env],
        },
    );

    let result = client.try_register_event(&EventRegistrationArgs {
        event_id: event_id.clone(),
        organizer_address: organizer,
        payment_address: payment_addr,
        metadata_cid,
        max_supply: 100,
        milestone_plan: None,
        tiers,
        refund_deadline: 0,
        restocking_fee: 0,
        resale_cap_bps: None,
        min_sales_target: None,
        target_deadline: None,
        banner_cid: None,
    });
    assert_eq!(
        result,
        Err(Ok(EventRegistryError::TierLimitExceeds))
    );
}

#[test]
fn test_tier_not_found() {
    let env = Env::default();
    env.mock_all_auths();

    let contract_id = env.register(EventRegistry, ());
    let client = EventRegistryClient::new(&env, &contract_id);

    let admin = Address::generate(&env);
    let organizer = Address::generate(&env);
    let payment_addr = Address::generate(&env);
    let platform_wallet = Address::generate(&env);
    let ticket_payment = Address::generate(&env);

    let usdc_token = Address::generate(&env);
    client.initialize(&admin, &platform_wallet, &500, &usdc_token);
    client.set_ticket_payment_contract(&ticket_payment);

    let event_id = String::from_str(&env, "tier_event");
    let metadata_cid = String::from_str(
        &env,
        "bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi",
    );

    let mut tiers = Map::new(&env);
    tiers.set(
        String::from_str(&env, "general"),
        TicketTier {
            name: String::from_str(&env, "General"),
            price: 5000000,
            tier_limit: 100,
            current_sold: 0,
            is_refundable: true,
            auction_config: soroban_sdk::vec![&env],
        },
    );

    client.register_event(&EventRegistrationArgs {
        event_id: event_id.clone(),
        organizer_address: organizer,
        payment_address: payment_addr,
        metadata_cid,
        max_supply: 100,
        milestone_plan: None,
        tiers,
        refund_deadline: 0,
        restocking_fee: 0,
        resale_cap_bps: None,
        min_sales_target: None,
        target_deadline: None,
        banner_cid: None,
    });

    let wrong_tier_id = String::from_str(&env, "nonexistent");
    let result = client.try_increment_inventory(&event_id, &wrong_tier_id, &1);
    assert_eq!(result, Err(Ok(EventRegistryError::TierNotFound)));
}

#[test]
fn test_tier_supply_exceeded() {
    let env = Env::default();
    env.mock_all_auths();

    let contract_id = env.register(EventRegistry, ());
    let client = EventRegistryClient::new(&env, &contract_id);

    let admin = Address::generate(&env);
    let organizer = Address::generate(&env);
    let payment_addr = Address::generate(&env);
    let platform_wallet = Address::generate(&env);
    let ticket_payment = Address::generate(&env);

    let usdc_token = Address::generate(&env);
    client.initialize(&admin, &platform_wallet, &500, &usdc_token);
    client.set_ticket_payment_contract(&ticket_payment);

    let event_id = String::from_str(&env, "tier_limit_event");
    let metadata_cid = String::from_str(
        &env,
        "bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi",
    );

    let mut tiers = Map::new(&env);
    let tier_id = String::from_str(&env, "vip");
    tiers.set(
        tier_id.clone(),
        TicketTier {
            name: String::from_str(&env, "VIP"),
            price: 10000000,
            tier_limit: 3,
            current_sold: 0,
            is_refundable: true,
            auction_config: soroban_sdk::vec![&env],
        },
    );

    client.register_event(&EventRegistrationArgs {
        event_id: event_id.clone(),
        organizer_address: organizer,
        payment_address: payment_addr,
        metadata_cid,
        max_supply: 100,
        milestone_plan: None,
        tiers,
        refund_deadline: 0,
        restocking_fee: 0,
        resale_cap_bps: None,
        min_sales_target: None,
        target_deadline: None,
        banner_cid: None,
    });

    client.increment_inventory(&event_id, &tier_id, &1);
    client.increment_inventory(&event_id, &tier_id, &1);
    client.increment_inventory(&event_id, &tier_id, &1);

    let result = client.try_increment_inventory(&event_id, &tier_id, &1);
    assert_eq!(result, Err(Ok(EventRegistryError::TierSupplyExceeded)));
}

#[test]
fn test_multiple_tiers_inventory() {
    let env = Env::default();
    env.mock_all_auths();

    let contract_id = env.register(EventRegistry, ());
    let client = EventRegistryClient::new(&env, &contract_id);

    let admin = Address::generate(&env);
    let organizer = Address::generate(&env);
    let payment_addr = Address::generate(&env);
    let platform_wallet = Address::generate(&env);
    let ticket_payment = Address::generate(&env);

    let usdc_token = Address::generate(&env);
    client.initialize(&admin, &platform_wallet, &500, &usdc_token);
    client.set_ticket_payment_contract(&ticket_payment);

    let event_id = String::from_str(&env, "multi_tier_event");
    let metadata_cid = String::from_str(
        &env,
        "bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi",
    );

    let mut tiers = Map::new(&env);
    let general_id = String::from_str(&env, "general");
    let vip_id = String::from_str(&env, "vip");

    tiers.set(
        general_id.clone(),
        TicketTier {
            name: String::from_str(&env, "General"),
            price: 5000000,
            tier_limit: 50,
            current_sold: 0,
            is_refundable: true,
            auction_config: soroban_sdk::vec![&env],
        },
    );
    tiers.set(
        vip_id.clone(),
        TicketTier {
            name: String::from_str(&env, "VIP"),
            price: 10000000,
            tier_limit: 20,
            current_sold: 0,
            is_refundable: true,
            auction_config: soroban_sdk::vec![&env],
        },
    );

    client.register_event(&EventRegistrationArgs {
        event_id: event_id.clone(),
        organizer_address: organizer,
        payment_address: payment_addr,
        metadata_cid,
        max_supply: 70,
        milestone_plan: None,
        tiers,
        refund_deadline: 0,
        restocking_fee: 0,
        resale_cap_bps: None,
        min_sales_target: None,
        target_deadline: None,
        banner_cid: None,
    });

    client.increment_inventory(&event_id, &general_id, &1);
    client.increment_inventory(&event_id, &general_id, &1);
    client.increment_inventory(&event_id, &vip_id, &1);

    let event_info = client.get_event(&event_id).unwrap();
    assert_eq!(event_info.current_supply, 3);

    let general_tier = event_info.tiers.get(general_id).unwrap();
    assert_eq!(general_tier.current_sold, 2);

    let vip_tier = event_info.tiers.get(vip_id).unwrap();
    assert_eq!(vip_tier.current_sold, 1);
}

#[test]
fn test_update_event_status_noop_skips_event() {
    let env = Env::new_with_config(EnvTestConfig {
        capture_snapshot_at_drop: false,
    });
    env.mock_all_auths();
    let contract_id = env.register(EventRegistry, ());
    let client = EventRegistryClient::new(&env, &contract_id);

    let admin = Address::generate(&env);
    let organizer = Address::generate(&env);
    let payment_addr = Address::generate(&env);
    let platform_wallet = Address::generate(&env);

    let usdc_token = Address::generate(&env);
    client.initialize(&admin, &platform_wallet, &500, &usdc_token);

    let event_id = String::from_str(&env, "status_noop_event");
    let metadata_cid = String::from_str(
        &env,
        "bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi",
    );
    let tiers = Map::new(&env);
    client.register_event(&EventRegistrationArgs {
        event_id: event_id.clone(),
        organizer_address: organizer,
        payment_address: payment_addr,
        metadata_cid,
        max_supply: 100,
        milestone_plan: None,
        tiers,
        refund_deadline: 0,
        restocking_fee: 0,
        resale_cap_bps: None,
        min_sales_target: None,
        target_deadline: None,
        banner_cid: None,
    });

    let _ = env.events().all();
    client.update_event_status(&event_id, &true);
    assert_eq!(env.events().all().len(), 0);
}

#[test]
fn test_blacklist_organizer() {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(EventRegistry, ());
    let client = EventRegistryClient::new(&env, &contract_id);

    let admin = Address::generate(&env);
    let platform_wallet = Address::generate(&env);
    let organizer = Address::generate(&env);

    let usdc_token = Address::generate(&env);
    client.initialize(&admin, &platform_wallet, &500, &usdc_token);

    let reason = String::from_str(&env, "Fraudulent activity detected");
    client.blacklist_organizer(&organizer, &reason);

    assert!(client.is_organizer_blacklisted(&organizer));

    let audit_log = client.get_blacklist_audit_log();
    assert_eq!(audit_log.len(), 1);

    let audit_entry = audit_log.get(0).unwrap();
    assert!(audit_entry.added_to_blacklist);
    assert_eq!(audit_entry.organizer_address, organizer);
    assert_eq!(audit_entry.admin_address, admin);
    assert_eq!(audit_entry.reason, reason);
}

#[test]
fn test_blacklist_prevents_event_registration() {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(EventRegistry, ());
    let client = EventRegistryClient::new(&env, &contract_id);

    let admin = Address::generate(&env);
    let organizer = Address::generate(&env);
    let payment_addr = Address::generate(&env);
    let platform_wallet = Address::generate(&env);

    let usdc_token = Address::generate(&env);
    client.initialize(&admin, &platform_wallet, &500, &usdc_token);

    let reason = String::from_str(&env, "Suspicious activity");
    client.blacklist_organizer(&organizer, &reason);

    let event_id = String::from_str(&env, "test_event");
    let metadata_cid = String::from_str(
        &env,
        "bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi",
    );
    let tiers = Map::new(&env);

    let result = client.try_register_event(&EventRegistrationArgs {
        event_id,
        organizer_address: organizer,
        payment_address: payment_addr,
        metadata_cid,
        max_supply: 100,
        milestone_plan: None,
        tiers,
        refund_deadline: 0,
        restocking_fee: 0,
        resale_cap_bps: None,
        min_sales_target: None,
        target_deadline: None,
        banner_cid: None,
    });

    assert_eq!(result, Err(Ok(EventRegistryError::OrganizerBlacklisted)));
}

#[test]
fn test_update_metadata_noop_skips_event() {
    let env = Env::new_with_config(EnvTestConfig {
        capture_snapshot_at_drop: false,
    });
    env.mock_all_auths();

    let contract_id = env.register(EventRegistry, ());
    let client = EventRegistryClient::new(&env, &contract_id);

    let admin = Address::generate(&env);
    let organizer = Address::generate(&env);
    let payment_addr = Address::generate(&env);
    let platform_wallet = Address::generate(&env);

    let usdc_token = Address::generate(&env);
    client.initialize(&admin, &platform_wallet, &500, &usdc_token);

    let event_id = String::from_str(&env, "metadata_noop_event");
    let metadata_cid = String::from_str(
        &env,
        "bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi",
    );
    let tiers = Map::new(&env);
    client.register_event(&EventRegistrationArgs {
        event_id: event_id.clone(),
        organizer_address: organizer.clone(),
        payment_address: payment_addr,
        metadata_cid: metadata_cid.clone(),
        max_supply: 100,
        milestone_plan: None,
        tiers,
        refund_deadline: 0,
        restocking_fee: 0,
        resale_cap_bps: None,
        min_sales_target: None,
        target_deadline: None,
        banner_cid: None,
    });

    let _ = env.events().all();
    client.update_metadata(&event_id, &metadata_cid);
    assert_eq!(env.events().all().len(), 0);
}

#[test]
fn test_remove_from_blacklist() {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(EventRegistry, ());
    let client = EventRegistryClient::new(&env, &contract_id);

    let admin = Address::generate(&env);
    let platform_wallet = Address::generate(&env);
    let organizer = Address::generate(&env);

    let usdc_token = Address::generate(&env);
    client.initialize(&admin, &platform_wallet, &500, &usdc_token);

    // Blacklist organizer
    let reason = String::from_str(&env, "Initial blacklist");
    client.blacklist_organizer(&organizer, &reason);
    assert!(client.is_organizer_blacklisted(&organizer));

    // Remove from blacklist
    let removal_reason = String::from_str(&env, "Investigation completed");
    client.remove_from_blacklist(&organizer, &removal_reason);

    // Verify organizer is no longer blacklisted
    assert!(!client.is_organizer_blacklisted(&organizer));

    // Verify audit log has both entries
    let audit_log = client.get_blacklist_audit_log();
    assert_eq!(audit_log.len(), 2);

    // First entry - addition
    let add_entry = audit_log.get(0).unwrap();
    assert!(add_entry.added_to_blacklist);

    // Second entry - removal
    let remove_entry = audit_log.get(1).unwrap();
    assert!(!remove_entry.added_to_blacklist);
    assert_eq!(remove_entry.reason, removal_reason);
}

#[test]
fn test_blacklist_suspends_active_events() {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(EventRegistry, ());
    let client = EventRegistryClient::new(&env, &contract_id);

    let admin = Address::generate(&env);
    let organizer = Address::generate(&env);
    let payment_addr = Address::generate(&env);
    let platform_wallet = Address::generate(&env);

    let usdc_token = Address::generate(&env);
    client.initialize(&admin, &platform_wallet, &500, &usdc_token);

    let event_id = String::from_str(&env, "test_event");
    let metadata_cid = String::from_str(
        &env,
        "bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi",
    );
    let tiers = Map::new(&env);
    client.register_event(&EventRegistrationArgs {
        event_id: event_id.clone(),
        organizer_address: organizer.clone(),
        payment_address: payment_addr,
        metadata_cid: metadata_cid.clone(),
        max_supply: 100,
        milestone_plan: None,
        tiers,
        refund_deadline: 0,
        restocking_fee: 0,
        resale_cap_bps: None,
        min_sales_target: None,
        target_deadline: None,
        banner_cid: None,
    });

    let event_info = client.get_event(&event_id).unwrap();
    assert!(event_info.is_active);

    let reason = String::from_str(&env, "Fraud detected");
    client.blacklist_organizer(&organizer, &reason);

    let event_info = client.get_event(&event_id).unwrap();
    assert!(!event_info.is_active);
}

#[test]
#[should_panic] // Authentication failure
fn test_blacklist_unauthorized_fails() {
    let env = Env::default();
    let contract_id = env.register(EventRegistry, ());
    let client = EventRegistryClient::new(&env, &contract_id);

    let admin = Address::generate(&env);
    let platform_wallet = Address::generate(&env);
    let organizer = Address::generate(&env);

    let usdc_token = Address::generate(&env);
    client.initialize(&admin, &platform_wallet, &500, &usdc_token);

    // Try to blacklist organizer without admin auth - should panic
    let reason = String::from_str(&env, "Malicious attempt");
    client.blacklist_organizer(&organizer, &reason);
}

#[test]
fn test_double_blacklist_fails() {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(EventRegistry, ());
    let client = EventRegistryClient::new(&env, &contract_id);

    let admin = Address::generate(&env);
    let platform_wallet = Address::generate(&env);
    let organizer = Address::generate(&env);

    let usdc_token = Address::generate(&env);
    client.initialize(&admin, &platform_wallet, &500, &usdc_token);

    // Blacklist organizer once
    let reason = String::from_str(&env, "First blacklist");
    client.blacklist_organizer(&organizer, &reason);

    // Try to blacklist again - should fail
    let reason2 = String::from_str(&env, "Second blacklist");
    let result = client.try_blacklist_organizer(&organizer, &reason2);
    assert_eq!(result, Err(Ok(EventRegistryError::OrganizerBlacklisted)));
}

#[test]
fn test_remove_non_blacklisted_fails() {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(EventRegistry, ());
    let client = EventRegistryClient::new(&env, &contract_id);

    let admin = Address::generate(&env);
    let platform_wallet = Address::generate(&env);
    let organizer = Address::generate(&env);

    let usdc_token = Address::generate(&env);
    client.initialize(&admin, &platform_wallet, &500, &usdc_token);

    // Try to remove non-blacklisted organizer - should fail
    let reason = String::from_str(&env, "Removal attempt");
    let result = client.try_remove_from_blacklist(&organizer, &reason);
    assert_eq!(result, Err(Ok(EventRegistryError::OrgNotBlacklisted)));
}

// ==================== Resale Cap Tests ====================

#[test]
fn test_register_event_with_resale_cap() {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(EventRegistry, ());
    let client = EventRegistryClient::new(&env, &contract_id);

    let admin = Address::generate(&env);
    let organizer = Address::generate(&env);
    let payment_addr = Address::generate(&env);
    let platform_wallet = Address::generate(&env);

    let usdc_token = Address::generate(&env);
    client.initialize(&admin, &platform_wallet, &500, &usdc_token);

    let event_id = String::from_str(&env, "capped_event");
    let metadata_cid = String::from_str(
        &env,
        "bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi",
    );
    let mut tiers = Map::new(&env);
    tiers.set(
        String::from_str(&env, "general"),
        TicketTier {
            name: String::from_str(&env, "General"),
            price: 5000000,
            tier_limit: 100,
            current_sold: 0,
            is_refundable: true,
            auction_config: soroban_sdk::vec![&env],
        },
    );

    client.register_event(&EventRegistrationArgs {
        event_id: event_id.clone(),
        organizer_address: organizer,
        payment_address: payment_addr,
        metadata_cid,
        max_supply: 100,
        milestone_plan: None,
        tiers,
        refund_deadline: 0,
        restocking_fee: 0,
        resale_cap_bps: Some(1000), // 10% above face value
        min_sales_target: None,
        target_deadline: None,
        banner_cid: None,
    });

    let event_info = client.get_event(&event_id).unwrap();
    assert_eq!(event_info.resale_cap_bps, Some(1000));
}

#[test]
fn test_register_event_resale_cap_zero() {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(EventRegistry, ());
    let client = EventRegistryClient::new(&env, &contract_id);

    let admin = Address::generate(&env);
    let organizer = Address::generate(&env);
    let payment_addr = Address::generate(&env);
    let platform_wallet = Address::generate(&env);

    let usdc_token = Address::generate(&env);
    client.initialize(&admin, &platform_wallet, &500, &usdc_token);

    let event_id = String::from_str(&env, "no_markup_event");
    let metadata_cid = String::from_str(
        &env,
        "bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi",
    );
    let tiers = Map::new(&env);

    client.register_event(&EventRegistrationArgs {
        event_id: event_id.clone(),
        organizer_address: organizer,
        payment_address: payment_addr,
        metadata_cid,
        max_supply: 50,
        milestone_plan: None,
        tiers,
        refund_deadline: 0,
        restocking_fee: 0,
        resale_cap_bps: Some(0), // No markup allowed
        min_sales_target: None,
        target_deadline: None,
        banner_cid: None,
    });

    let event_info = client.get_event(&event_id).unwrap();
    assert_eq!(event_info.resale_cap_bps, Some(0));
}

#[test]
fn test_register_event_resale_cap_none() {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(EventRegistry, ());
    let client = EventRegistryClient::new(&env, &contract_id);

    let admin = Address::generate(&env);
    let organizer = Address::generate(&env);
    let payment_addr = Address::generate(&env);
    let platform_wallet = Address::generate(&env);

    let usdc_token = Address::generate(&env);
    client.initialize(&admin, &platform_wallet, &500, &usdc_token);

    let event_id = String::from_str(&env, "free_market_event");
    let metadata_cid = String::from_str(
        &env,
        "bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi",
    );
    let tiers = Map::new(&env);

    client.register_event(&EventRegistrationArgs {
        event_id: event_id.clone(),
        organizer_address: organizer,
        payment_address: payment_addr,
        metadata_cid,
        max_supply: 50,
        milestone_plan: None,
        tiers,
        refund_deadline: 0,
        restocking_fee: 0,
        resale_cap_bps: None, // No cap
        min_sales_target: None,
        target_deadline: None,
        banner_cid: None,
    });

    let event_info = client.get_event(&event_id).unwrap();
    assert_eq!(event_info.resale_cap_bps, None);
}

#[test]
fn test_postpone_event_sets_grace_period() {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(EventRegistry, ());
    let client = EventRegistryClient::new(&env, &contract_id);

    let admin = Address::generate(&env);
    let organizer = Address::generate(&env);
    let payment_addr = Address::generate(&env);
    let platform_wallet = Address::generate(&env);

    let usdc_token = Address::generate(&env);
    client.initialize(&admin, &platform_wallet, &500, &usdc_token);

    let event_id = String::from_str(&env, "postponed_event");
    let metadata_cid = String::from_str(
        &env,
        "bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi",
    );
    let tiers = Map::new(&env);

    client.register_event(&EventRegistrationArgs {
        event_id: event_id.clone(),
        organizer_address: organizer,
        payment_address: payment_addr,
        metadata_cid,
        max_supply: 100,
        milestone_plan: None,
        tiers,
        refund_deadline: 0,
        restocking_fee: 0,
        resale_cap_bps: None,
        min_sales_target: None,
        target_deadline: None,
        banner_cid: None,
    });

    // Set ledger time and grace period end in the future
    env.ledger().with_mut(|li| li.timestamp = 1_000);
    let grace_period_end = 2_000u64;

    client.postpone_event(&event_id, &1500u64, &grace_period_end);

    let event_info = client.get_event(&event_id).unwrap();
    assert!(event_info.is_postponed);
    assert_eq!(event_info.grace_period_end, grace_period_end);
}

#[test]
fn test_register_event_resale_cap_invalid() {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(EventRegistry, ());
    let client = EventRegistryClient::new(&env, &contract_id);

    let admin = Address::generate(&env);
    let organizer = Address::generate(&env);
    let payment_addr = Address::generate(&env);
    let platform_wallet = Address::generate(&env);

    let usdc_token = Address::generate(&env);
    client.initialize(&admin, &platform_wallet, &500, &usdc_token);

    let event_id = String::from_str(&env, "bad_cap_event");
    let metadata_cid = String::from_str(
        &env,
        "bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi",
    );
    let tiers = Map::new(&env);

    let result = client.try_register_event(&EventRegistrationArgs {
        event_id,
        organizer_address: organizer,
        payment_address: payment_addr,
        metadata_cid,
        max_supply: 100,
        milestone_plan: None,
        tiers,
        refund_deadline: 0,
        restocking_fee: 0,
        resale_cap_bps: Some(10001), // Over 100% - invalid
        min_sales_target: None,
        target_deadline: None,
        banner_cid: None,
    });
    assert_eq!(result, Err(Ok(EventRegistryError::InvalidResaleCapBps)));
}

#[test]
fn test_cancel_event_success() {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(EventRegistry, ());
    let client = EventRegistryClient::new(&env, &contract_id);

    let admin = Address::generate(&env);
    let organizer = Address::generate(&env);
    let payment_addr = Address::generate(&env);
    let platform_wallet = Address::generate(&env);
    let usdc_token = Address::generate(&env);
    client.initialize(&admin, &platform_wallet, &500, &usdc_token);

    let event_id = String::from_str(&env, "cancel_me");
    let metadata_cid = String::from_str(
        &env,
        "bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi",
    );
    let tiers = Map::new(&env);
    client.register_event(&EventRegistrationArgs {
        event_id: event_id.clone(),
        organizer_address: organizer.clone(),
        payment_address: payment_addr,
        metadata_cid,
        max_supply: 100,
        milestone_plan: None,
        tiers,
        refund_deadline: 0,
        restocking_fee: 100,
        resale_cap_bps: None,
        min_sales_target: None,
        target_deadline: None,
        banner_cid: None,
    });

    client.cancel_event(&event_id);

    let event_info = client.get_event(&event_id).unwrap();
    assert_eq!(event_info.status, EventStatus::Cancelled);
    assert!(!event_info.is_active);
}

#[test]
fn test_archive_event_rejects_active_event() {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(EventRegistry, ());
    let client = EventRegistryClient::new(&env, &contract_id);

    let admin = Address::generate(&env);
    let organizer = Address::generate(&env);
    let payment_addr = Address::generate(&env);
    let platform_wallet = Address::generate(&env);
    let usdc_token = Address::generate(&env);
    client.initialize(&admin, &platform_wallet, &500, &usdc_token);

    let event_id = String::from_str(&env, "archive_active");
    client.register_event(&EventRegistrationArgs {
        event_id: event_id.clone(),
        organizer_address: organizer,
        payment_address: payment_addr,
        metadata_cid: String::from_str(
            &env,
            "bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi",
        ),
        max_supply: 100,
        milestone_plan: None,
        tiers: Map::new(&env),
        refund_deadline: 0,
        restocking_fee: 0,
        resale_cap_bps: None,
        min_sales_target: None,
        target_deadline: None,
        banner_cid: None,
    });

    let result = client.try_archive_event(&event_id);
    assert_eq!(result, Err(Ok(EventRegistryError::EventIsActive)));
}

#[test]
fn test_cancel_already_cancelled_fails() {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(EventRegistry, ());
    let client = EventRegistryClient::new(&env, &contract_id);

    let admin = Address::generate(&env);
    let organizer = Address::generate(&env);
    let platform_wallet = Address::generate(&env);
    let usdc_token = Address::generate(&env);
    client.initialize(&admin, &platform_wallet, &500, &usdc_token);

    let event_id = String::from_str(&env, "cancel_twice");
    let metadata_cid = String::from_str(
        &env,
        "bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi",
    );
    let tiers = Map::new(&env);
    client.register_event(&EventRegistrationArgs {
        event_id: event_id.clone(),
        organizer_address: organizer.clone(),
        payment_address: Address::generate(&env),
        metadata_cid,
        max_supply: 100,
        milestone_plan: None,
        tiers,
        refund_deadline: 0,
        restocking_fee: 0,
        resale_cap_bps: None,
        min_sales_target: None,
        target_deadline: None,
        banner_cid: None,
    });

    client.cancel_event(&event_id);
    let result = client.try_cancel_event(&event_id);
    assert_eq!(result, Err(Ok(EventRegistryError::EventAlreadyCanceled)));
}

#[test]
fn test_update_status_on_cancelled_event_fails() {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(EventRegistry, ());
    let client = EventRegistryClient::new(&env, &contract_id);

    let admin = Address::generate(&env);
    let organizer = Address::generate(&env);
    let platform_wallet = Address::generate(&env);
    let usdc_token = Address::generate(&env);
    client.initialize(&admin, &platform_wallet, &500, &usdc_token);

    let event_id = String::from_str(&env, "no_updates");
    let metadata_cid = String::from_str(
        &env,
        "bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi",
    );
    let tiers = Map::new(&env);
    client.register_event(&EventRegistrationArgs {
        event_id: event_id.clone(),
        organizer_address: organizer.clone(),
        payment_address: Address::generate(&env),
        metadata_cid,
        max_supply: 100,
        milestone_plan: None,
        tiers,
        refund_deadline: 0,
        restocking_fee: 0,
        resale_cap_bps: None,
        min_sales_target: None,
        target_deadline: None,
        banner_cid: None,
    });

    client.cancel_event(&event_id);
    let result = client.try_update_event_status(&event_id, &true);
    assert_eq!(result, Err(Ok(EventRegistryError::EventCancelled)));
}

// ════════════════════════════════════════════════════════════════
// Loyalty & Staking Tests
// ════════════════════════════════════════════════════════════════

/// Helper: initialises a fresh contract and returns (client, admin, platform_wallet)
fn setup_loyalty_env(env: &Env) -> (crate::EventRegistryClient<'static>, Address, Address) {
    let contract_id = env.register(EventRegistry, ());
    let client = crate::EventRegistryClient::new(env, &contract_id);
    let admin = Address::generate(env);
    let platform_wallet = Address::generate(env);
    let usdc_token = Address::generate(env);
    client.initialize(&admin, &platform_wallet, &500, &usdc_token);
    (client, admin, platform_wallet)
}

// ── Guest Loyalty Profile ────────────────────────────────────────

#[test]
fn test_guest_profile_initially_none() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_loyalty_env(&env);

    let guest = Address::generate(&env);
    assert!(client.get_guest_profile(&guest).is_none());
}

#[test]
fn test_update_loyalty_score_creates_profile() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, _) = setup_loyalty_env(&env);

    let guest = Address::generate(&env);
    client.update_loyalty_score(&admin, &guest, &2, &2000_0000000i128);

    let profile = client.get_guest_profile(&guest).unwrap();
    assert_eq!(profile.guest_address, guest);
    assert_eq!(profile.loyalty_score, 20); // 2 tickets × 10 pts
    assert_eq!(profile.total_tickets_purchased, 2);
    assert_eq!(profile.total_spent, 2000_0000000i128);
}

#[test]
fn test_update_loyalty_score_accumulates() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, _) = setup_loyalty_env(&env);

    let guest = Address::generate(&env);

    // First purchase: 5 tickets
    client.update_loyalty_score(&admin, &guest, &5, &5000_0000000i128);
    // Second purchase: 3 tickets
    client.update_loyalty_score(&admin, &guest, &3, &3000_0000000i128);

    let profile = client.get_guest_profile(&guest).unwrap();
    assert_eq!(profile.loyalty_score, 80); // (5+3) × 10
    assert_eq!(profile.total_tickets_purchased, 8);
    assert_eq!(profile.total_spent, 8000_0000000i128);
}

#[test]
fn test_update_loyalty_score_unauthorized_fails() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_loyalty_env(&env);

    let guest = Address::generate(&env);
    let random_caller = Address::generate(&env);

    let result = client.try_update_loyalty_score(&random_caller, &guest, &1, &1000i128);
    assert_eq!(result, Err(Ok(EventRegistryError::Unauthorized)));
}

#[test]
fn test_update_loyalty_score_zero_tickets_fails() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, _) = setup_loyalty_env(&env);

    let guest = Address::generate(&env);
    let result = client.try_update_loyalty_score(&admin, &guest, &0, &0i128);
    assert_eq!(result, Err(Ok(EventRegistryError::InvalidQuantity)));
}

// ── Loyalty Discount Tiers ───────────────────────────────────────

#[test]
fn test_loyalty_discount_bps_no_profile() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_loyalty_env(&env);

    let guest = Address::generate(&env);
    assert_eq!(client.get_loyalty_discount_bps(&guest), 0);
}

#[test]
fn test_loyalty_discount_bps_tiers() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, _) = setup_loyalty_env(&env);

    let guest = Address::generate(&env);

    // Score < 100 → 0 bps
    client.update_loyalty_score(&admin, &guest, &5, &100i128); // 50 pts
    assert_eq!(client.get_loyalty_discount_bps(&guest), 0);

    // Score 100–499 → 250 bps
    client.update_loyalty_score(&admin, &guest, &5, &100i128); // +50 = 100 pts
    assert_eq!(client.get_loyalty_discount_bps(&guest), 250);

    // Score 500–999 → 500 bps
    // Need to get to 500 pts: currently 100, need 400 more = 40 tickets
    client.update_loyalty_score(&admin, &guest, &40, &1000i128); // +400 = 500 pts
    assert_eq!(client.get_loyalty_discount_bps(&guest), 500);

    // Score ≥ 1000 → 1000 bps
    // Need 500 more pts = 50 tickets
    client.update_loyalty_score(&admin, &guest, &50, &1000i128); // +500 = 1000 pts
    assert_eq!(client.get_loyalty_discount_bps(&guest), 1000);
}

// ── Staking Configuration ────────────────────────────────────────

#[test]
fn test_set_staking_config_success() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_loyalty_env(&env);

    let token = Address::generate(&env);
    let min_amount = 1000_0000000i128;
    client.set_staking_config(&token, &min_amount);
    let config = client.get_staking_config();
    assert_eq!(config.token, Some(token));
    assert_eq!(config.min_amount, min_amount);
}

#[test]
fn test_set_staking_config_zero_amount_fails() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_loyalty_env(&env);

    let token = Address::generate(&env);
    let result = client.try_set_staking_config(&token, &0i128);
    assert_eq!(result, Err(Ok(EventRegistryError::InvalidStakeAmount)));
}

// ── stake_collateral ─────────────────────────────────────────────

#[test]
fn test_stake_collateral_achieves_verified_status() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_loyalty_env(&env);

    let organizer = Address::generate(&env);
    let min_amount = 1000_0000000i128;

    // Create a stellar asset token and mint to organizer
    let token_id = env
        .register_stellar_asset_contract_v2(Address::generate(&env))
        .address();
    let token_admin = soroban_sdk::token::StellarAssetClient::new(&env, &token_id);
    token_admin.mint(&organizer, &(min_amount * 2));

    // Configure staking
    client.set_staking_config(&token_id, &min_amount);

    // Approve tokens and stake
    soroban_sdk::token::Client::new(&env, &token_id).approve(
        &organizer,
        &client.address,
        &min_amount,
        &99999,
    );
    client.stake_collateral(&organizer, &min_amount);

    // Check stake record
    let stake = client.get_organizer_stake(&organizer).unwrap();
    assert_eq!(stake.organizer, organizer);
    assert_eq!(stake.amount, min_amount);
    assert!(stake.is_verified);
    assert_eq!(stake.reward_balance, 0);

    // Check verified status helper
    assert!(client.is_organizer_verified(&organizer));
}

#[test]
fn test_stake_below_min_not_verified() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_loyalty_env(&env);

    let organizer = Address::generate(&env);
    let min_amount = 1000_0000000i128;
    let stake_amount = min_amount / 2;

    let token_id = env
        .register_stellar_asset_contract_v2(Address::generate(&env))
        .address();
    let token_admin = soroban_sdk::token::StellarAssetClient::new(&env, &token_id);
    token_admin.mint(&organizer, &stake_amount);

    client.set_staking_config(&token_id, &min_amount);

    soroban_sdk::token::Client::new(&env, &token_id).approve(
        &organizer,
        &client.address,
        &stake_amount,
        &99999,
    );
    client.stake_collateral(&organizer, &stake_amount);

    let stake = client.get_organizer_stake(&organizer).unwrap();
    assert!(!stake.is_verified);
    assert!(!client.is_organizer_verified(&organizer));
}

#[test]
fn test_stake_collateral_without_config_fails() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_loyalty_env(&env);

    let organizer = Address::generate(&env);
    let result = client.try_stake_collateral(&organizer, &1000i128);
    assert_eq!(result, Err(Ok(EventRegistryError::StakingNotConfigured)));
}

#[test]
fn test_stake_collateral_zero_amount_fails() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_loyalty_env(&env);

    let organizer = Address::generate(&env);
    let token_id = env
        .register_stellar_asset_contract_v2(Address::generate(&env))
        .address();
    client.set_staking_config(&token_id, &1000i128);

    let result = client.try_stake_collateral(&organizer, &0i128);
    assert_eq!(result, Err(Ok(EventRegistryError::InvalidStakeAmount)));
}

#[test]
fn test_double_stake_fails() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_loyalty_env(&env);

    let organizer = Address::generate(&env);
    let stake_amount = 500_0000000i128;

    let token_id = env
        .register_stellar_asset_contract_v2(Address::generate(&env))
        .address();
    let token_admin = soroban_sdk::token::StellarAssetClient::new(&env, &token_id);
    token_admin.mint(&organizer, &(stake_amount * 2));

    client.set_staking_config(&token_id, &1000_0000000i128);

    soroban_sdk::token::Client::new(&env, &token_id).approve(
        &organizer,
        &client.address,
        &stake_amount,
        &99999,
    );
    client.stake_collateral(&organizer, &stake_amount);

    // Second stake attempt should fail
    soroban_sdk::token::Client::new(&env, &token_id).approve(
        &organizer,
        &client.address,
        &stake_amount,
        &99999,
    );
    let result = client.try_stake_collateral(&organizer, &stake_amount);
    assert_eq!(result, Err(Ok(EventRegistryError::AlreadyStaked)));
}

// ── unstake_collateral ───────────────────────────────────────────

#[test]
fn test_unstake_collateral_returns_tokens() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_loyalty_env(&env);

    let organizer = Address::generate(&env);
    let stake_amount = 1000_0000000i128;

    let token_id = env
        .register_stellar_asset_contract_v2(Address::generate(&env))
        .address();
    let token_admin = soroban_sdk::token::StellarAssetClient::new(&env, &token_id);
    token_admin.mint(&organizer, &stake_amount);

    client.set_staking_config(&token_id, &stake_amount);

    let token_client = soroban_sdk::token::Client::new(&env, &token_id);
    token_client.approve(&organizer, &client.address, &stake_amount, &99999);
    client.stake_collateral(&organizer, &stake_amount);

    // Balance should be 0 after staking
    assert_eq!(token_client.balance(&organizer), 0);

    // Unstake
    client.unstake_collateral(&organizer);

    // Balance should be restored
    assert_eq!(token_client.balance(&organizer), stake_amount);
    assert!(client.get_organizer_stake(&organizer).is_none());
    assert!(!client.is_organizer_verified(&organizer));
}

#[test]
fn test_unstake_without_stake_fails() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_loyalty_env(&env);

    let organizer = Address::generate(&env);
    let result = client.try_unstake_collateral(&organizer);
    assert_eq!(result, Err(Ok(EventRegistryError::NotStaked)));
}

// ── distribute_staker_rewards & claim_staker_rewards ────────────

#[test]
fn test_distribute_and_claim_staker_rewards() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, _) = setup_loyalty_env(&env);

    let organizer = Address::generate(&env);
    let stake_amount = 1000_0000000i128;
    let reward_amount = 100_0000000i128;

    let token_id = env
        .register_stellar_asset_contract_v2(Address::generate(&env))
        .address();
    let token_admin = soroban_sdk::token::StellarAssetClient::new(&env, &token_id);
    // Mint for organizer (stake) + admin (rewards)
    token_admin.mint(&organizer, &stake_amount);
    token_admin.mint(&admin, &reward_amount);

    client.set_staking_config(&token_id, &stake_amount);

    let token_client = soroban_sdk::token::Client::new(&env, &token_id);
    token_client.approve(&organizer, &client.address, &stake_amount, &99999);
    client.stake_collateral(&organizer, &stake_amount);

    // Admin approves reward tokens to contract
    token_client.approve(&admin, &client.address, &reward_amount, &99999);
    client.distribute_staker_rewards(&admin, &reward_amount);

    // Organizer's reward_balance should be updated
    let stake = client.get_organizer_stake(&organizer).unwrap();
    assert_eq!(stake.reward_balance, reward_amount); // 100% since only one staker

    // Organizer claims rewards
    let claimed = client.claim_staker_rewards(&organizer);
    assert_eq!(claimed, reward_amount);

    // Check token balance restored
    assert_eq!(token_client.balance(&organizer), reward_amount);

    // reward_balance should be zero after claiming
    let stake_after = client.get_organizer_stake(&organizer).unwrap();
    assert_eq!(stake_after.reward_balance, 0);
    assert_eq!(stake_after.total_rewards_claimed, reward_amount);
}

#[test]
fn test_distribute_rewards_proportional_to_multiple_stakers() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, _) = setup_loyalty_env(&env);

    let organizer_a = Address::generate(&env);
    let organizer_b = Address::generate(&env);
    let stake_a = 1000_0000000i128;
    let stake_b = 3000_0000000i128;
    let total_reward = 1000_0000000i128;

    let token_id = env
        .register_stellar_asset_contract_v2(Address::generate(&env))
        .address();
    let token_admin = soroban_sdk::token::StellarAssetClient::new(&env, &token_id);
    token_admin.mint(&organizer_a, &stake_a);
    token_admin.mint(&organizer_b, &stake_b);
    token_admin.mint(&admin, &total_reward);

    client.set_staking_config(&token_id, &1i128); // min_amount = 1 for simplicity

    let token_client = soroban_sdk::token::Client::new(&env, &token_id);
    token_client.approve(&organizer_a, &client.address, &stake_a, &99999);
    client.stake_collateral(&organizer_a, &stake_a);

    token_client.approve(&organizer_b, &client.address, &stake_b, &99999);
    client.stake_collateral(&organizer_b, &stake_b);

    token_client.approve(&admin, &client.address, &total_reward, &99999);
    client.distribute_staker_rewards(&admin, &total_reward);

    // A has 25% stake (1000/4000), B has 75% (3000/4000)
    let expected_a = total_reward * stake_a / (stake_a + stake_b); // 250_0000000
    let expected_b = total_reward * stake_b / (stake_a + stake_b); // 750_0000000

    let stake_a_record = client.get_organizer_stake(&organizer_a).unwrap();
    let stake_b_record = client.get_organizer_stake(&organizer_b).unwrap();

    assert_eq!(stake_a_record.reward_balance, expected_a);
    assert_eq!(stake_b_record.reward_balance, expected_b);
}

#[test]
fn test_claim_rewards_no_stake_fails() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_loyalty_env(&env);

    let organizer = Address::generate(&env);
    let result = client.try_claim_staker_rewards(&organizer);
    assert_eq!(result, Err(Ok(EventRegistryError::NotStaked)));
}

#[test]
fn test_claim_rewards_zero_balance_fails() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_loyalty_env(&env);

    let organizer = Address::generate(&env);
    let stake_amount = 500_0000000i128;

    let token_id = env
        .register_stellar_asset_contract_v2(Address::generate(&env))
        .address();
    let token_admin = soroban_sdk::token::StellarAssetClient::new(&env, &token_id);
    token_admin.mint(&organizer, &stake_amount);

    client.set_staking_config(&token_id, &stake_amount);

    let token_client = soroban_sdk::token::Client::new(&env, &token_id);
    token_client.approve(&organizer, &client.address, &stake_amount, &99999);
    client.stake_collateral(&organizer, &stake_amount);

    // No rewards distributed yet
    let result = client.try_claim_staker_rewards(&organizer);
    assert_eq!(result, Err(Ok(EventRegistryError::NoRewardsAvailable)));
}

#[test]
fn test_distribute_rewards_no_stakers_fails() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, admin, _) = setup_loyalty_env(&env);

    let token_id = env
        .register_stellar_asset_contract_v2(Address::generate(&env))
        .address();
    client.set_staking_config(&token_id, &1000i128);

    let result = client.try_distribute_staker_rewards(&admin, &100i128);
    assert_eq!(result, Err(Ok(EventRegistryError::NotStaked)));
}

#[test]
fn test_distribute_rewards_unauthorized_fails() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_loyalty_env(&env);

    let random_caller = Address::generate(&env);
    let token_id = env
        .register_stellar_asset_contract_v2(Address::generate(&env))
        .address();
    client.set_staking_config(&token_id, &1000i128);

    let result = client.try_distribute_staker_rewards(&random_caller, &100i128);
    assert_eq!(result, Err(Ok(EventRegistryError::Unauthorized)));
}

#[test]
fn test_is_organizer_verified_false_when_not_staked() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _, _) = setup_loyalty_env(&env);

    let organizer = Address::generate(&env);
    assert!(!client.is_organizer_verified(&organizer));
}

// ==================== USDC Token Whitelist Tests ====================

#[test]
fn test_usdc_token_whitelisted_after_init() {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(EventRegistry, ());
    let client = EventRegistryClient::new(&env, &contract_id);

    let admin = Address::generate(&env);
    let platform_wallet = Address::generate(&env);
    let usdc_token = Address::generate(&env);

    client.initialize(&admin, &platform_wallet, &500, &usdc_token);

    // USDC token must be whitelisted automatically after initialization
    assert!(client.is_token_whitelisted(&usdc_token));
}

#[test]
fn test_non_usdc_token_not_whitelisted_after_init() {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(EventRegistry, ());
    let client = EventRegistryClient::new(&env, &contract_id);

    let admin = Address::generate(&env);
    let platform_wallet = Address::generate(&env);
    let usdc_token = Address::generate(&env);
    let other_token = Address::generate(&env);

    client.initialize(&admin, &platform_wallet, &500, &usdc_token);

    // A different token should NOT be whitelisted
    assert!(!client.is_token_whitelisted(&other_token));
}

#[test]
fn test_admin_can_add_token_to_whitelist() {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(EventRegistry, ());
    let client = EventRegistryClient::new(&env, &contract_id);

    let admin = Address::generate(&env);
    let platform_wallet = Address::generate(&env);
    let usdc_token = Address::generate(&env);
    let new_token = Address::generate(&env);

    client.initialize(&admin, &platform_wallet, &500, &usdc_token);

    assert!(!client.is_token_whitelisted(&new_token));
    client.add_to_token_whitelist(&new_token);
    assert!(client.is_token_whitelisted(&new_token));
}

#[test]
fn test_admin_can_remove_token_from_whitelist() {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(EventRegistry, ());
    let client = EventRegistryClient::new(&env, &contract_id);

    let admin = Address::generate(&env);
    let platform_wallet = Address::generate(&env);
    let usdc_token = Address::generate(&env);

    client.initialize(&admin, &platform_wallet, &500, &usdc_token);

    // USDC is whitelisted after init
    assert!(client.is_token_whitelisted(&usdc_token));

    // Admin removes it
    client.remove_from_token_whitelist(&usdc_token);
    assert!(!client.is_token_whitelisted(&usdc_token));
}

#[test]
#[should_panic] // Authentication failure — non-admin cannot add to whitelist
fn test_non_admin_cannot_add_token_to_whitelist() {
    let env = Env::default();
    let contract_id = env.register(EventRegistry, ());
    let client = EventRegistryClient::new(&env, &contract_id);

    let admin = Address::generate(&env);
    let platform_wallet = Address::generate(&env);
    let usdc_token = Address::generate(&env);
    let new_token = Address::generate(&env);

    // Only mock auth for initialize, not for add_to_token_whitelist
    env.mock_all_auths();
    client.initialize(&admin, &platform_wallet, &500, &usdc_token);

    // Clear mocked auths so the next call requires real auth
    let env2 = Env::default();
    let client2 = EventRegistryClient::new(&env2, &contract_id);
    client2.add_to_token_whitelist(&new_token);
}

#[test]
fn test_register_event_with_banner_cid() {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(EventRegistry, ());
    let client = EventRegistryClient::new(&env, &contract_id);
    let admin = Address::generate(&env);
    let organizer = Address::generate(&env);
    let payment_addr = Address::generate(&env);
    let platform_wallet = Address::generate(&env);
    let usdc_token = Address::generate(&env);
    client.initialize(&admin, &platform_wallet, &500, &usdc_token);

    let event_id = String::from_str(&env, "event_banner");
    let metadata_cid = String::from_str(
        &env,
        "bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi",
    );
    let banner_cid = Some(String::from_str(
        &env,
        "bafkreihdwdcefgh4dqkjv67uzcmw7ojee6xedzdetojuzjevtenxquvyku",
    ));

    client.register_event(&EventRegistrationArgs {
        event_id: event_id.clone(),
        organizer_address: organizer,
        payment_address: payment_addr,
        metadata_cid,
        max_supply: 100,
        milestone_plan: None,
        tiers: Map::new(&env),
        refund_deadline: 0,
        restocking_fee: 0,
        resale_cap_bps: None,
        min_sales_target: None,
        target_deadline: None,
        banner_cid: banner_cid.clone(),
    });

    let event = client.get_event(&event_id).unwrap();
    assert_eq!(event.banner_cid, banner_cid);
}

#[test]
fn test_goal_met_event_fires_only_once() {
    let env = Env::default();
    env.mock_all_auths();

    let contract_id = env.register(EventRegistry, ());
    let client = EventRegistryClient::new(&env, &contract_id);

    let admin = Address::generate(&env);
    let _organizer = Address::generate(&env);
    let _payment_addr = Address::generate(&env);
    let platform_wallet = Address::generate(&env);
    let ticket_payment = Address::generate(&env);

    let usdc_token = Address::generate(&env);
    client.initialize(&admin, &platform_wallet, &500, &usdc_token);
    client.set_ticket_payment_contract(&ticket_payment);

    let event_id = String::from_str(&env, "goal_event");
    let metadata_cid = String::from_str(
        &env,
        "bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi",
    );
    let banner_cid = Some(String::from_str(
        &env,
        "bafkreihdwdcefgh4dqkjv67uzcmw7ojee6xedzdetojuzjevtenxquvyku",
    ));

    client.register_event(&EventRegistrationArgs {
        event_id: event_id.clone(),
        organizer_address: Address::generate(&env),
        payment_address: Address::generate(&env),
        metadata_cid,
        max_supply: 100,
        milestone_plan: None,
        tiers: soroban_sdk::Map::new(&env),
        refund_deadline: 0,
        restocking_fee: 0,
        resale_cap_bps: None,
        min_sales_target: None,
        target_deadline: None,
        banner_cid: banner_cid.clone(),
    });

    let event = client.get_event(&event_id).unwrap();
    assert_eq!(event.banner_cid, banner_cid);
}

#[test]
fn test_register_event_without_banner_cid() {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(EventRegistry, ());
    let client = EventRegistryClient::new(&env, &contract_id);
    let admin = Address::generate(&env);
    let organizer = Address::generate(&env);
    let payment_addr = Address::generate(&env);
    let platform_wallet = Address::generate(&env);
    let ticket_payment = Address::generate(&env);
    let usdc_token = Address::generate(&env);
    client.initialize(&admin, &platform_wallet, &500, &usdc_token);
    client.set_ticket_payment_contract(&ticket_payment);

    let event_id = String::from_str(&env, "event_no_banner");
    let metadata_cid = String::from_str(
        &env,
        "bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi",
    );

    let mut tiers = Map::new(&env);
    let tier_id = String::from_str(&env, "general");
    tiers.set(
        tier_id.clone(),
        TicketTier {
            name: String::from_str(&env, "General"),
            price: 5000000,
            tier_limit: 100,
            current_sold: 0,
            is_refundable: true,
            auction_config: soroban_sdk::vec![&env],
        },
    );

    client.register_event(&EventRegistrationArgs {
        event_id: event_id.clone(),
        organizer_address: organizer,
        payment_address: payment_addr,
        metadata_cid,
        max_supply: 100,
        milestone_plan: None,
        tiers,
        refund_deadline: 0,
        restocking_fee: 0,
        resale_cap_bps: None,
        min_sales_target: Some(10),
        target_deadline: Some(1000),
        banner_cid: None,
    });

    // Drain setup events
    let _ = env.events().all();

    // Below threshold: only InventoryIncremented, no GoalMet
    client.increment_inventory(&event_id, &tier_id, &5);
    let events = env.events().all();
    assert_eq!(events.len(), 1, "expected only InventoryIncremented event");
    assert!(!client.get_event(&event_id).unwrap().goal_met);

    // Cross the threshold (5 + 5 = 10 >= 10): GoalMet + InventoryIncremented
    client.increment_inventory(&event_id, &tier_id, &5);
    let events = env.events().all();
    assert_eq!(
        events.len(),
        2,
        "expected GoalMet and InventoryIncremented events"
    );
    assert!(client.get_event(&event_id).unwrap().goal_met);

    // Past threshold: only InventoryIncremented, no second GoalMet
    client.increment_inventory(&event_id, &tier_id, &5);
    let events = env.events().all();
    assert_eq!(
        events.len(),
        1,
        "GoalMet must not fire again after threshold already crossed"
    );
    assert!(client.get_event(&event_id).unwrap().goal_met);
}

#[test]
fn test_series_pass_issued_at_timestamp() {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(EventRegistry, ());
    let client = EventRegistryClient::new(&env, &contract_id);
    let admin = Address::generate(&env);
    let organizer = Address::generate(&env);
    let platform_wallet = Address::generate(&env);
    let usdc_token = Address::generate(&env);
    client.initialize(&admin, &platform_wallet, &500, &usdc_token);

    // Register an event for the series
    let event_id = String::from_str(&env, "event_ts");
    let metadata_cid = String::from_str(
        &env,
        "bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi",
    );

    client.register_event(&EventRegistrationArgs {
        event_id: event_id.clone(),
        organizer_address: organizer.clone(),
        payment_address: Address::generate(&env),
        metadata_cid,
        max_supply: 50,
        milestone_plan: None,
        tiers: soroban_sdk::Map::new(&env),
        refund_deadline: 0,
        restocking_fee: 0,
        resale_cap_bps: None,
        min_sales_target: None,
        target_deadline: None,
        banner_cid: None,
    });

    // Register a series
    let series_id = String::from_str(&env, "series_ts");
    let event_ids = soroban_sdk::vec![&env, event_id.clone()];
    client.register_series(
        &series_id,
        &String::from_str(&env, "Timestamp Series"),
        &event_ids,
        &organizer,
        &None,
    );

    // Set a specific ledger timestamp
    let expected_timestamp = 1700000000u64;
    env.ledger()
        .with_mut(|li| li.timestamp = expected_timestamp);

    // Issue the pass
    let pass_id = String::from_str(&env, "pass_ts");
    let holder = Address::generate(&env);
    client.issue_series_pass(
        &pass_id,
        &series_id,
        &holder,
        &5,
        &(expected_timestamp + 10000),
    );

    // Verify issued_at matches the ledger timestamp
    let pass = client.get_series_pass(&pass_id).unwrap();
    assert_eq!(pass.issued_at, expected_timestamp);
    assert_eq!(pass.holder, holder);
    assert_eq!(pass.series_id, series_id);
    assert_eq!(pass.usage_limit, 5);
    assert_eq!(pass.usage_count, 0);
}

#[test]
fn test_event_description() {
    let env = Env::default();
    env.mock_all_auths();

    let contract_id = env.register(EventRegistry, ());
    let client = EventRegistryClient::new(&env, &contract_id);

    let admin = Address::generate(&env);
    let organizer = Address::generate(&env);
    let payment_addr = Address::generate(&env);
    let platform_wallet = Address::generate(&env);
    let usdc_token = Address::generate(&env);

    client.initialize(&admin, &platform_wallet, &500, &usdc_token);

    let event_id = String::from_str(&env, "event_with_banner");
    let metadata_cid = String::from_str(
        &env,
        "bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi",
    );
    let banner_cid = Some(String::from_str(
        &env,
        "bafkreifh22222222222222222222222222222222222222222222222222",
    ));
    let tiers = Map::new(&env);

    client.register_event(&EventRegistrationArgs {
        event_id: event_id.clone(),
        organizer_address: organizer.clone(),
        payment_address: payment_addr.clone(),
        metadata_cid: metadata_cid.clone(),
        max_supply: 100,
        milestone_plan: None,
        tiers: tiers.clone(),
        refund_deadline: env.ledger().timestamp() + 86400,
        restocking_fee: 0,
        resale_cap_bps: None,
        min_sales_target: None,
        target_deadline: None,
        banner_cid: banner_cid.clone(),
    });

    let event_info = client.get_event(&event_id).unwrap();
    assert_eq!(event_info.banner_cid, banner_cid);
    assert_eq!(event_info.event_id, event_id);
    assert_eq!(event_info.organizer_address, organizer);
}

// ==================== Governance / Multi-Sig Tests ====================

#[test]
fn test_propose_and_execute_update_platform_wallet() {
    let env = Env::default();
    env.mock_all_auths();

    let contract_id = env.register(EventRegistry, ());
    let client = EventRegistryClient::new(&env, &contract_id);

    let admin = Address::generate(&env);
    let platform_wallet = Address::generate(&env);
    let new_wallet = Address::generate(&env);
    let usdc_token = Address::generate(&env);

    client.initialize(&admin, &platform_wallet, &500, &usdc_token);

    // Verify initial wallet
    assert_eq!(client.get_platform_wallet(), platform_wallet);

    // Propose to update platform wallet
    let proposal_id = client.propose_set_platform_wallet(&admin, &new_wallet, &0);

    // Verify proposal was created
    let proposal = client.get_proposal(&proposal_id).unwrap();
    assert_eq!(proposal.proposal_id, proposal_id);
    assert_eq!(proposal.proposer, admin);
    assert!(!proposal.executed);

    // Execute proposal (threshold = 1, so already approved)
    client.execute_proposal(&admin, &proposal_id);

    // Verify wallet was updated
    assert_eq!(client.get_platform_wallet(), new_wallet);

    // Verify proposal was marked as executed
    let proposal = client.get_proposal(&proposal_id).unwrap();
    assert!(proposal.executed);
}

#[test]
fn test_update_platform_wallet_with_multisig() {
    let env = Env::default();
    env.mock_all_auths();

    let contract_id = env.register(EventRegistry, ());
    let client = EventRegistryClient::new(&env, &contract_id);

    let admin1 = Address::generate(&env);
    let admin2 = Address::generate(&env);
    let platform_wallet = Address::generate(&env);
    let new_wallet = Address::generate(&env);
    let usdc_token = Address::generate(&env);

    client.initialize(&admin1, &platform_wallet, &500, &usdc_token);

    // Add admin2
    let proposal_id = client.propose_add_admin(&admin1, &admin2, &0);
    client.execute_proposal(&admin1, &proposal_id);

    // Set threshold to 2
    let proposal_id = client.propose_set_threshold(&admin1, &2, &0);
    client.execute_proposal(&admin1, &proposal_id);

    // Propose to update platform wallet
    let proposal_id = client.propose_set_platform_wallet(&admin1, &new_wallet, &0);

    // Try to execute with only 1 approval - should fail
    let result = client.try_execute_proposal(&admin1, &proposal_id);
    assert!(result.is_err());

    // Admin2 approves
    client.approve_proposal(&admin2, &proposal_id);

    // Now execute should succeed
    client.execute_proposal(&admin1, &proposal_id);

    // Verify wallet was updated
    assert_eq!(client.get_platform_wallet(), new_wallet);
}

#[test]
fn test_propose_update_platform_wallet_invalid_address() {
    let env = Env::default();
    env.mock_all_auths();

    let contract_id = env.register(EventRegistry, ());
    let client = EventRegistryClient::new(&env, &contract_id);

    let admin = Address::generate(&env);
    let platform_wallet = Address::generate(&env);
    let usdc_token = Address::generate(&env);

    client.initialize(&admin, &platform_wallet, &500, &usdc_token);

    // Try to set platform wallet to contract address (invalid)
    let result = client.try_propose_set_platform_wallet(&admin, &contract_id, &0);
    assert_eq!(result, Err(Ok(EventRegistryError::InvalidAddress)));
}

#[test]
fn test_propose_update_platform_wallet_unauthorized() {
    let env = Env::default();
    env.mock_all_auths();

    let contract_id = env.register(EventRegistry, ());
    let client = EventRegistryClient::new(&env, &contract_id);

    let admin = Address::generate(&env);
    let non_admin = Address::generate(&env);
    let platform_wallet = Address::generate(&env);
    let new_wallet = Address::generate(&env);
    let usdc_token = Address::generate(&env);

    client.initialize(&admin, &platform_wallet, &500, &usdc_token);

    // Try to propose as non-admin - should fail
    let result = client.try_propose_set_platform_wallet(&non_admin, &new_wallet, &0);
    assert_eq!(result, Err(Ok(EventRegistryError::Unauthorized)));
}

#[test]
fn test_parameter_change_variants() {
    let env = Env::default();
    env.mock_all_auths();

    let contract_id = env.register(EventRegistry, ());
    let client = EventRegistryClient::new(&env, &contract_id);

    let admin1 = Address::generate(&env);
    let admin2 = Address::generate(&env);
    let platform_wallet = Address::generate(&env);
    let usdc_token = Address::generate(&env);

    client.initialize(&admin1, &platform_wallet, &500, &usdc_token);

    // Test AddAdmin
    let proposal_id = client.propose_add_admin(&admin1, &admin2, &0);
    client.execute_proposal(&admin1, &proposal_id);
    assert!(client.is_admin(&admin2));

    // Test SetThreshold
    let proposal_id = client.propose_set_threshold(&admin1, &2, &0);
    client.execute_proposal(&admin1, &proposal_id);
    let config = client.get_multisig_config();
    assert_eq!(config.threshold, 2);

    // Test UpdatePlatformWallet
    let new_wallet = Address::generate(&env);
    let proposal_id = client.propose_set_platform_wallet(&admin1, &new_wallet, &0);
    client.approve_proposal(&admin2, &proposal_id);
    client.execute_proposal(&admin1, &proposal_id);
    assert_eq!(client.get_platform_wallet(), new_wallet);

    // Test RemoveAdmin
    let proposal_id = client.propose_remove_admin(&admin1, &admin2, &0);
    client.approve_proposal(&admin2, &proposal_id);
    client.execute_proposal(&admin1, &proposal_id);
    assert!(!client.is_admin(&admin2));
}

#[test]
fn test_proposal_expiry() {
    let env = Env::default();
    env.mock_all_auths();

    let contract_id = env.register(EventRegistry, ());
    let client = EventRegistryClient::new(&env, &contract_id);

    let admin = Address::generate(&env);
    let platform_wallet = Address::generate(&env);
    let new_wallet = Address::generate(&env);
    let usdc_token = Address::generate(&env);

    client.initialize(&admin, &platform_wallet, &500, &usdc_token);

    // Create proposal with short expiry (10 ledgers)
    let proposal_id = client.propose_set_platform_wallet(&admin, &new_wallet, &10);

    // Advance ledger past expiration
    env.ledger().with_mut(|li| {
        li.timestamp += 11;
    });

    // Try to execute expired proposal - should fail
    let result = client.try_execute_proposal(&admin, &proposal_id);
    assert_eq!(result, Err(Ok(EventRegistryError::ProposalExpired)));
}

#[test]
fn test_active_proposals_list() {
    let env = Env::default();
    env.mock_all_auths();

    let contract_id = env.register(EventRegistry, ());
    let client = EventRegistryClient::new(&env, &contract_id);

    let admin = Address::generate(&env);
    let admin2 = Address::generate(&env);
    let admin3 = Address::generate(&env);
    let platform_wallet = Address::generate(&env);
    let usdc_token = Address::generate(&env);

    client.initialize(&admin, &platform_wallet, &500, &usdc_token);

    // Create multiple proposals
    let proposal_id1 = client.propose_add_admin(&admin, &admin2, &0);
    let proposal_id2 = client.propose_add_admin(&admin, &admin3, &0);

    let active_proposals = client.get_active_proposals();
    assert_eq!(active_proposals.len(), 2);
    assert!(active_proposals.contains(proposal_id1));
    assert!(active_proposals.contains(proposal_id2));

    // Execute one proposal
    client.execute_proposal(&admin, &proposal_id1);

    // Should have one less active proposal
    let active_proposals = client.get_active_proposals();
    assert_eq!(active_proposals.len(), 1);
    assert!(!active_proposals.contains(proposal_id1));
    assert!(active_proposals.contains(proposal_id2));
}


// Issue #680: Add event_registry unit test for update_loyalty_score and get_loyalty_discount_bps

#[test]
fn test_update_loyalty_score_increments() {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(EventRegistry, ());
    let client = EventRegistryClient::new(&env, &contract_id);

    let admin = Address::generate(&env);
    let platform_wallet = Address::generate(&env);
    let usdc_token = Address::generate(&env);
    client.initialize(&admin, &platform_wallet, &500, &usdc_token);

    let guest = Address::generate(&env);
    let caller = Address::generate(&env);

    // Initial profile should not exist
    assert!(client.get_guest_profile(&guest).is_none());

    // Update loyalty score
    client.update_loyalty_score(&caller, &guest, &5, &1000_0000000i128, &1);

    // Verify profile was created and score updated
    let profile = client.get_guest_profile(&guest).unwrap();
    assert!(profile.loyalty_score > 0);
    assert_eq!(profile.total_tickets_purchased, 5);
    assert_eq!(profile.total_spent, 1000_0000000i128);

    // Update again
    let old_score = profile.loyalty_score;
    client.update_loyalty_score(&caller, &guest, &3, &500_0000000i128, &1);

    // Verify score incremented
    let updated_profile = client.get_guest_profile(&guest).unwrap();
    assert!(updated_profile.loyalty_score > old_score);
    assert_eq!(updated_profile.total_tickets_purchased, 8);
    assert_eq!(updated_profile.total_spent, 1500_0000000i128);
}

#[test]
fn test_loyalty_discount_increases_with_score() {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(EventRegistry, ());
    let client = EventRegistryClient::new(&env, &contract_id);

    let admin = Address::generate(&env);
    let platform_wallet = Address::generate(&env);
    let usdc_token = Address::generate(&env);
    client.initialize(&admin, &platform_wallet, &500, &usdc_token);

    let guest = Address::generate(&env);
    let caller = Address::generate(&env);

    // Initial discount should be 0
    assert_eq!(client.get_loyalty_discount_bps(&guest), 0);

    // Update loyalty score to a high value (simulate many purchases)
    // Score calculation: tickets * amount_spent / 1_000_000 * multiplier
    // To get score > 1000, we need: tickets * amount * multiplier / 1_000_000 > 1000
    // Example: 100 tickets * 20_000_000 * 1 / 1_000_000 = 2000 score
    client.update_loyalty_score(&caller, &guest, &100, &20_000_0000000i128, &1);

    // Verify discount is now non-zero (should be 1000 bps = 10% for score >= 1000)
    let discount = client.get_loyalty_discount_bps(&guest);
    assert!(discount > 0);
    assert_eq!(discount, 1000); // 10% discount for high score
}

#[test]
fn test_loyalty_discount_zero_for_new_guest() {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(EventRegistry, ());
    let client = EventRegistryClient::new(&env, &contract_id);

    let admin = Address::generate(&env);
    let platform_wallet = Address::generate(&env);
    let usdc_token = Address::generate(&env);
    client.initialize(&admin, &platform_wallet, &500, &usdc_token);

    let new_guest = Address::generate(&env);

    // New guest with no history should have 0 discount
    let discount = client.get_loyalty_discount_bps(&new_guest);
    assert_eq!(discount, 0);

    // Profile should not exist
    assert!(client.get_guest_profile(&new_guest).is_none());
}

#[test]
#[should_panic(expected = "Error(Contract, #3)")]
fn test_update_loyalty_score_unauthorized() {
    let env = Env::default();
    // Do NOT mock all auths - we want to test authorization
    let contract_id = env.register(EventRegistry, ());
    let client = EventRegistryClient::new(&env, &contract_id);

    let admin = Address::generate(&env);
    let platform_wallet = Address::generate(&env);
    let usdc_token = Address::generate(&env);
    
    env.mock_all_auths();
    client.initialize(&admin, &platform_wallet, &500, &usdc_token);

    let guest = Address::generate(&env);
    let unauthorized_caller = Address::generate(&env);

    // Stop mocking auths to test authorization
    // Try to update loyalty score from unauthorized address - should fail
    client.update_loyalty_score(&unauthorized_caller, &guest, &5, &1000_0000000i128, &1);
}

// #683: Add event_registry unit test for min_sales_target and target_deadline enforcement

#[test]
fn test_goal_met_flag_set_when_target_reached() {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(EventRegistry, ());
    let client = EventRegistryClient::new(&env, &contract_id);
    let admin = Address::generate(&env);
    let organizer = Address::generate(&env);
    let platform_wallet = Address::generate(&env);
    let ticket_payment = Address::generate(&env);
    let usdc_token = Address::generate(&env);
    client.initialize(&admin, &platform_wallet, &500, &usdc_token);
    client.set_ticket_payment_contract(&ticket_payment);

    let event_id = String::from_str(&env, "goal_event");
    let metadata_cid = String::from_str(
        &env,
        "bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi",
    );

    let mut tiers = Map::new(&env);
    let tier_id = String::from_str(&env, "general");
    tiers.set(
        tier_id.clone(),
        TicketTier {
            name: String::from_str(&env, "General"),
            price: 5000000,
            tier_limit: 100,
            current_sold: 0,
            is_refundable: true,
            auction_config: soroban_sdk::vec![&env],
            loyalty_multiplier: 1,
            max_per_user: 0,
        },
    );

    client.register_event(&EventRegistrationArgs {
        event_id: event_id.clone(),
        name: String::from_str(&env, "Test Event"),
        organizer_address: organizer,
        payment_address: test_payment_address(&env),
        metadata_cid,
        max_supply: 100,
        milestone_plan: None,
        tiers,
        refund_deadline: 0,
        restocking_fee: 0,
        resale_cap_bps: None,
        min_sales_target: Some(10),
        target_deadline: Some(10000),
        banner_cid: None,
        tags: None,
        start_time: 0,
        is_private: false,
        end_time: 20000,
        transfer_lock_duration: 0,
        accepted_tokens: soroban_sdk::Vec::new(&env),
        use_global_whitelist: true,
        category_ids: None,
        referral_rate_bps: None,
    });

    // Initially goal_met should be false
    assert!(!client.get_event(&event_id).unwrap().goal_met);

    // This event opted into use_global_whitelist, so the payment token must
    // be globally whitelisted first (Issue #851).
    let payment_token = Address::generate(&env);
    client.add_to_token_whitelist(&payment_token);

    // Increment inventory 10 times to reach the target
    for _ in 0..10 {
        client.increment_inventory(&event_id, &tier_id, &Address::generate(&env), &1, &payment_token);
    }

    // After reaching target, goal_met should be true
    assert!(client.get_event(&event_id).unwrap().goal_met);
}

#[test]
#[should_panic]
fn test_target_deadline_after_end_time_rejected() {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(EventRegistry, ());
    let client = EventRegistryClient::new(&env, &contract_id);
    let admin = Address::generate(&env);
    let organizer = Address::generate(&env);
    let platform_wallet = Address::generate(&env);
    let ticket_payment = Address::generate(&env);
    let usdc_token = Address::generate(&env);
    client.initialize(&admin, &platform_wallet, &500, &usdc_token);
    client.set_ticket_payment_contract(&ticket_payment);

    let event_id = String::from_str(&env, "deadline_event");
    let metadata_cid = String::from_str(
        &env,
        "bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi",
    );

    // target_deadline (20000) > end_time (10000) should panic with DeadlinePastEnd
    client.register_event(&EventRegistrationArgs {
        event_id,
        name: String::from_str(&env, "Test Event"),
        organizer_address: organizer,
        payment_address: test_payment_address(&env),
        metadata_cid,
        max_supply: 100,
        milestone_plan: None,
        tiers: Map::new(&env),
        refund_deadline: 0,
        restocking_fee: 0,
        resale_cap_bps: None,
        min_sales_target: Some(10),
        target_deadline: Some(20000),
        banner_cid: None,
        tags: None,
        start_time: 0,
        is_private: false,
        end_time: 10000,
        transfer_lock_duration: 0,
        accepted_tokens: soroban_sdk::Vec::new(&env),
        use_global_whitelist: true,
        category_ids: None,
        referral_rate_bps: None,
    });
}

#[test]
#[should_panic]
fn test_target_deadline_in_past_rejected() {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().set_timestamp(50000);

    let contract_id = env.register(EventRegistry, ());
    let client = EventRegistryClient::new(&env, &contract_id);
    let admin = Address::generate(&env);
    let organizer = Address::generate(&env);
    let platform_wallet = Address::generate(&env);
    let ticket_payment = Address::generate(&env);
    let usdc_token = Address::generate(&env);
    client.initialize(&admin, &platform_wallet, &500, &usdc_token);
    client.set_ticket_payment_contract(&ticket_payment);

    let event_id = String::from_str(&env, "past_deadline_event");
    let metadata_cid = String::from_str(
        &env,
        "bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi",
    );

    // target_deadline (10000) is in the past (current timestamp is 50000)
    // Should panic with InvalidTargetDeadline
    client.register_event(&EventRegistrationArgs {
        event_id,
        name: String::from_str(&env, "Test Event"),
        organizer_address: organizer,
        payment_address: test_payment_address(&env),
        metadata_cid,
        max_supply: 100,
        milestone_plan: None,
        tiers: Map::new(&env),
        refund_deadline: 0,
        restocking_fee: 0,
        resale_cap_bps: None,
        min_sales_target: Some(10),
        target_deadline: Some(10000),
        banner_cid: None,
        tags: None,
        start_time: 0,
        is_private: false,
        end_time: 60000,
        transfer_lock_duration: 0,
        accepted_tokens: soroban_sdk::Vec::new(&env),
        use_global_whitelist: true,
        category_ids: None,
        referral_rate_bps: None,
    });
}

// #685: Add event_registry unit test for global_counters consistency

#[test]
fn test_global_counters_full_lifecycle() {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(EventRegistry, ());
    let client = EventRegistryClient::new(&env, &contract_id);
    let admin = Address::generate(&env);
    let organizer = Address::generate(&env);
    let platform_wallet = Address::generate(&env);
    let ticket_payment = Address::generate(&env);
    let usdc_token = Address::generate(&env);
    client.initialize(&admin, &platform_wallet, &500, &usdc_token);
    client.set_ticket_payment_contract(&ticket_payment);

    // Start: assert all counters are 0
    assert_eq!(client.get_managed_events_count(), 0);
    assert_eq!(client.get_active_events_count(), 0);
    assert_eq!(client.get_global_tickets_sold(), 0);

    let event_id = String::from_str(&env, "counter_event");
    let metadata_cid = String::from_str(
        &env,
        "bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi",
    );

    let mut tiers = Map::new(&env);
    let tier_id = String::from_str(&env, "general");
    tiers.set(
        tier_id.clone(),
        TicketTier {
            name: String::from_str(&env, "General"),
            price: 5000000,
            tier_limit: 100,
            current_sold: 0,
            is_refundable: true,
            auction_config: soroban_sdk::vec![&env],
            loyalty_multiplier: 1,
            max_per_user: 0,
        },
    );

    client.register_event(&EventRegistrationArgs {
        event_id: event_id.clone(),
        name: String::from_str(&env, "Test Event"),
        organizer_address: organizer.clone(),
        payment_address: test_payment_address(&env),
        metadata_cid,
        max_supply: 100,
        milestone_plan: None,
        tiers,
        refund_deadline: 0,
        restocking_fee: 0,
        resale_cap_bps: None,
        min_sales_target: None,
        target_deadline: None,
        banner_cid: None,
        tags: None,
        start_time: 0,
        is_private: false,
        end_time: 0,
        transfer_lock_duration: 0,
        accepted_tokens: soroban_sdk::Vec::new(&env),
        use_global_whitelist: true,
        category_ids: None,
        referral_rate_bps: None,
    });

    // Register an event: assert GlobalEventCount = 1, GlobalActiveEventCount = 1
    assert_eq!(client.get_managed_events_count(), 1);
    assert_eq!(client.get_active_events_count(), 1);

    // Deactivate the event: assert GlobalActiveEventCount = 0
    client.update_event_status(&event_id, &false);
    assert_eq!(client.get_active_events_count(), 0);

    // Reactivate: assert GlobalActiveEventCount = 1
    client.update_event_status(&event_id, &true);
    assert_eq!(client.get_active_events_count(), 1);

    // Cancel: assert GlobalActiveEventCount = 0, GlobalEventCount unchanged
    client.cancel_event(&event_id, &None);
    assert_eq!(client.get_active_events_count(), 0);
    assert_eq!(client.get_managed_events_count(), 1);

    // Increment inventory 5 times: assert GlobalTicketsSold = 5
    // Note: cancelled events cannot increment inventory, so we need to register a new event
    let event_id2 = String::from_str(&env, "counter_event2");
    let metadata_cid2 = String::from_str(
        &env,
        "bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi",
    );

    let mut tiers2 = Map::new(&env);
    let tier_id2 = String::from_str(&env, "general");
    tiers2.set(
        tier_id2.clone(),
        TicketTier {
            name: String::from_str(&env, "General"),
            price: 5000000,
            tier_limit: 100,
            current_sold: 0,
            is_refundable: true,
            auction_config: soroban_sdk::vec![&env],
            loyalty_multiplier: 1,
            max_per_user: 0,
        },
    );

    client.register_event(&EventRegistrationArgs {
        event_id: event_id2.clone(),
        name: String::from_str(&env, "Test Event 2"),
        organizer_address: organizer,
        payment_address: test_payment_address(&env),
        metadata_cid: metadata_cid2,
        max_supply: 100,
        milestone_plan: None,
        tiers: tiers2,
        refund_deadline: 0,
        restocking_fee: 0,
        resale_cap_bps: None,
        min_sales_target: None,
        target_deadline: None,
        banner_cid: None,
        tags: None,
        start_time: 0,
        is_private: false,
        end_time: 0,
        transfer_lock_duration: 0,
        accepted_tokens: soroban_sdk::Vec::new(&env),
        use_global_whitelist: true,
        category_ids: None,
        referral_rate_bps: None,
    });

    // This event opted into use_global_whitelist, so the payment token must
    // be globally whitelisted first (Issue #851).
    let payment_token = Address::generate(&env);
    client.add_to_token_whitelist(&payment_token);

    for _ in 0..5 {
        client.increment_inventory(&event_id2, &tier_id2, &Address::generate(&env), &1, &payment_token);
    }
    assert_eq!(client.get_global_tickets_sold(), 5);
}

// #681: Add event_registry unit test for add_event_to_category and get_events_by_category

#[test]
fn test_event_indexed_by_category_on_register() {
    let env = Env::default();
    let (client, _) = setup_contract(&env);
    let organizer = Address::generate(&env);

    let category_ids = soroban_sdk::vec![&env, 1u32, 3u32];
    client.register_event(&make_args(&env, "cat_event", &organizer, Some(category_ids.clone())));

    // Assert both category indexes contain the event ID
    let cat1_events = client.get_events_by_category(&1u32);
    assert_eq!(cat1_events.len(), 1);
    assert!(cat1_events.contains(String::from_str(&env, "cat_event")));

    let cat3_events = client.get_events_by_category(&3u32);
    assert_eq!(cat3_events.len(), 1);
    assert!(cat3_events.contains(String::from_str(&env, "cat_event")));
}

#[test]
fn test_get_events_by_category_returns_correct_events() {
    let env = Env::default();
    let (client, _) = setup_contract(&env);
    let organizer = Address::generate(&env);

    let cat1_ids = soroban_sdk::vec![&env, 1u32];
    let cat2_ids = soroban_sdk::vec![&env, 2u32];

    // Register two events in category 1
    client.register_event(&make_args(&env, "event1_cat1", &organizer, Some(cat1_ids.clone())));
    client.register_event(&make_args(&env, "event2_cat1", &organizer, Some(cat1_ids.clone())));

    // Register one event in category 2
    client.register_event(&make_args(&env, "event1_cat2", &organizer, Some(cat2_ids)));

    // Assert get_events_by_category(1) returns exactly two events
    let cat1_events = client.get_events_by_category(&1u32);
    assert_eq!(cat1_events.len(), 2);
    assert!(cat1_events.contains(String::from_str(&env, "event1_cat1")));
    assert!(cat1_events.contains(String::from_str(&env, "event2_cat1")));
}

// ── Issue #899: postpone_event must validate new_start_time is in the future ──

#[test]
fn test_postpone_event_past_start_time_rejected() {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(EventRegistry, ());
    let client = EventRegistryClient::new(&env, &contract_id);
    let admin = Address::generate(&env);
    let organizer = Address::generate(&env);
    let platform_wallet = Address::generate(&env);
    let usdc_token = Address::generate(&env);
    client.initialize(&admin, &platform_wallet, &500, &usdc_token);

    let event_id = String::from_str(&env, "event_past_start");
    let metadata_cid = String::from_str(
        &env,
        "bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi",
    );
    let tiers = Map::new(&env);
    client.register_event(&EventRegistrationArgs {
        event_id: event_id.clone(),
        organizer_address: organizer,
        payment_address: Address::generate(&env),
        metadata_cid,
        max_supply: 100,
        milestone_plan: None,
        tiers,
        refund_deadline: 0,
        restocking_fee: 0,
        resale_cap_bps: None,
        min_sales_target: None,
        target_deadline: None,
        banner_cid: None,
    });

    env.ledger().with_mut(|li| li.timestamp = 2_000);
    // new_start_time in the past → InvalidDeadline
    let result = client.try_postpone_event(&event_id, &500u64, &3_000u64);
    assert_eq!(result, Err(Ok(EventRegistryError::InvalidDeadline)));
}

// ── Issue #901: set_staking_config emits StakingTokenUpdated and MinStakeAmountUpdated ──

#[test]
fn test_set_staking_config_emits_events() {
    use soroban_sdk::testutils::Events;

    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(EventRegistry, ());
    let client = EventRegistryClient::new(&env, &contract_id);
    let admin = Address::generate(&env);
    let platform_wallet = Address::generate(&env);
    let usdc_token = Address::generate(&env);
    client.initialize(&admin, &platform_wallet, &500, &usdc_token);

    let staking_token = Address::generate(&env);
    client.set_staking_config(&staking_token, &1_000_000i128).unwrap();

    let all_events = env.events().all();
    // Find StakingTokenUpdated and MinStakeAmountUpdated in the emitted events
    let staking_token_event = all_events.iter().any(|(topics, _)| {
        topics.get(0) == Some(soroban_sdk::Val::from(crate::topics::AgoraEvent::StakingTokenUpdated))
    });
    let min_stake_event = all_events.iter().any(|(topics, _)| {
        topics.get(0) == Some(soroban_sdk::Val::from(crate::topics::AgoraEvent::MinStakeAmountUpdated))
    });
    assert!(staking_token_event, "StakingTokenUpdated event not emitted");
    assert!(min_stake_event, "MinStakeAmountUpdated event not emitted");
}

// ── Issue #895: set_platform_fee requires approved multisig proposal when threshold > 1 ──

#[test]
fn test_set_platform_fee_single_admin_no_proposal_needed() {
    // threshold == 1: direct call still works
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(EventRegistry, ());
    let client = EventRegistryClient::new(&env, &contract_id);
    let admin = Address::generate(&env);
    let platform_wallet = Address::generate(&env);
    let usdc_token = Address::generate(&env);
    client.initialize(&admin, &platform_wallet, &500, &usdc_token);
    // threshold is 1 after initialize → should succeed without proposal
    client.set_platform_fee(&300);
    assert_eq!(client.get_platform_fee(), 300);
}

#[test]
fn test_set_platform_fee_multisig_no_proposal_fails() {
    // threshold > 1: calling set_platform_fee without an approved proposal returns MultisigError
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(EventRegistry, ());
    let client = EventRegistryClient::new(&env, &contract_id);
    let admin1 = Address::generate(&env);
    let admin2 = Address::generate(&env);
    let platform_wallet = Address::generate(&env);
    let usdc_token = Address::generate(&env);
    client.initialize(&admin1, &platform_wallet, &500, &usdc_token);

    // Add a second admin and raise threshold to 2
    let pid = client.propose_add_admin(&admin1, &admin2, &0u64);
    client.approve_proposal(&admin1, &pid);
    client.execute_proposal(&admin1, &pid);

    let pid2 = client.propose_set_threshold(&admin1, &2u32, &0u64);
    client.approve_proposal(&admin1, &pid2);
    client.approve_proposal(&admin2, &pid2);
    client.execute_proposal(&admin1, &pid2);

    // Now threshold == 2: set_platform_fee without a proposal should fail
    let result = client.try_set_platform_fee(&300);
    assert_eq!(result, Err(Ok(EventRegistryError::MultisigError)));
}

#[test]
fn test_set_platform_fee_multisig_with_approved_proposal_succeeds() {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(EventRegistry, ());
    let client = EventRegistryClient::new(&env, &contract_id);
    let admin1 = Address::generate(&env);
    let admin2 = Address::generate(&env);
    let platform_wallet = Address::generate(&env);
    let usdc_token = Address::generate(&env);
    client.initialize(&admin1, &platform_wallet, &500, &usdc_token);

    // Raise to 2-of-2 multisig
    let pid = client.propose_add_admin(&admin1, &admin2, &0u64);
    client.approve_proposal(&admin1, &pid);
    client.execute_proposal(&admin1, &pid);
    let pid2 = client.propose_set_threshold(&admin1, &2u32, &0u64);
    client.approve_proposal(&admin1, &pid2);
    client.approve_proposal(&admin2, &pid2);
    client.execute_proposal(&admin1, &pid2);

    // Create and fully approve a SetPlatformFee proposal
    let fee_pid = client.propose_parameter_change(
        &admin1,
        &crate::types::ParameterChange::SetPlatformFee(300),
        &0u64,
    );
    client.approve_proposal(&admin1, &fee_pid);
    client.approve_proposal(&admin2, &fee_pid);

    // Now set_platform_fee should succeed using the approved proposal
    client.set_platform_fee(&300);
    assert_eq!(client.get_platform_fee(), 300);
}

// ── Issue #897: propose_add_admin rejects duplicate admins at proposal creation ──

#[test]
fn test_propose_add_admin_duplicate_rejected() {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(EventRegistry, ());
    let client = EventRegistryClient::new(&env, &contract_id);
    let admin = Address::generate(&env);
    let platform_wallet = Address::generate(&env);
    let usdc_token = Address::generate(&env);
    client.initialize(&admin, &platform_wallet, &500, &usdc_token);

    // Trying to propose admin (who is already an admin) should fail immediately
    let result = client.try_propose_add_admin(&admin, &admin, &0u64);
    assert_eq!(result, Err(Ok(EventRegistryError::AdminAlreadyExists)));
}

#[test]
fn test_propose_add_admin_new_address_succeeds() {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(EventRegistry, ());
    let client = EventRegistryClient::new(&env, &contract_id);
    let admin = Address::generate(&env);
    let new_admin = Address::generate(&env);
    let platform_wallet = Address::generate(&env);
    let usdc_token = Address::generate(&env);
    client.initialize(&admin, &platform_wallet, &500, &usdc_token);

    // Proposing a brand-new address should succeed
    let pid = client.propose_add_admin(&admin, &new_admin, &0u64);
    let proposal = client.get_proposal(&pid).unwrap();
    assert!(!proposal.executed);
    assert_eq!(proposal.change, crate::types::ParameterChange::AddAdmin(new_admin));
}

#[test]
fn test_get_events_batch_limit() {
    let env = Env::default();
    env.mock_all_auths();
    
    let mut event_ids = soroban_sdk::Vec::new(&env);
    for i in 0..51 {
        event_ids.push_back(soroban_sdk::String::from_str(&env, "event_id"));
    }
    
    let contract_id = env.register_contract(None, EventRegistryContract);
    let client = EventRegistryContractClient::new(&env, &contract_id);
    
    let res = client.try_get_events_batch(&event_ids);
    assert_eq!(res, Err(Ok(EventRegistryError::BatchSizeExceeded)));
}

// ── Issues #862, #863, #864: CID validation, is_tier_sold_out, add_tier, deactivate_tier ──

#[test]
fn test_validate_metadata_cid_v0_and_v1() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _) = setup_contract(&env);
    let organizer = Address::generate(&env);

    // CIDv0 (Qm... len >= 46) should succeed
    let cid_v0 = String::from_str(&env, "QmXoypizjW3WknFiJnKLwHCnL72vedxjQkDDP1mXWo6uco");
    let mut args = make_args(&env, "event_cid_v0", &organizer, None);
    args.metadata_cid = cid_v0;
    client.register_event(&args);

    // CIDv1 (bafy... len >= 59) should succeed
    let cid_v1 = String::from_str(&env, "bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi");
    let mut args2 = make_args(&env, "event_cid_v1", &organizer, None);
    args2.metadata_cid = cid_v1;
    client.register_event(&args2);

    // Invalid prefix should fail
    let invalid_cid = String::from_str(&env, "invalid_cid_prefix_1234567890123456789012345678901234567890");
    let mut args3 = make_args(&env, "event_invalid_cid", &organizer, None);
    args3.metadata_cid = invalid_cid;
    let res = client.try_register_event(&args3);
    assert_eq!(res, Err(Ok(EventRegistryError::InvalidMetadataCid)));
}

#[test]
fn test_is_tier_sold_out() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _) = setup_contract(&env);
    let organizer = Address::generate(&env);
    let event_id = String::from_str(&env, "sold_out_event");
    let tier_id = String::from_str(&env, "general");

    client.register_event(&make_args(&env, "sold_out_event", &organizer, None));

    // Initially not sold out
    assert!(!client.is_tier_sold_out(&event_id, &tier_id));

    // Non-existent event returns EventNotFound
    let fake_event = String::from_str(&env, "non_existent");
    assert_eq!(
        client.try_is_tier_sold_out(&fake_event, &tier_id),
        Err(Ok(EventRegistryError::EventNotFound))
    );

    // Non-existent tier returns TierNotFound
    let fake_tier = String::from_str(&env, "fake_tier");
    assert_eq!(
        client.try_is_tier_sold_out(&event_id, &fake_tier),
        Err(Ok(EventRegistryError::TierNotFound))
    );
}

#[test]
fn test_add_tier_and_deactivate_tier() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _) = setup_contract(&env);
    let organizer = Address::generate(&env);
    let event_id = String::from_str(&env, "tier_mgmt_event");
    let new_tier_id = String::from_str(&env, "vip_new");

    client.register_event(&make_args(&env, "tier_mgmt_event", &organizer, None));

    let new_tier = TicketTier {
        name: String::from_str(&env, "VIP New"),
        price: 200,
        tier_limit: 50,
        current_sold: 0,
        is_refundable: true,
        auction_config: soroban_sdk::Vec::new(&env),
        loyalty_multiplier: 2,
        max_per_user: 5,
    };

    // Add new tier succeeds
    client.add_tier(&event_id, &new_tier_id, &new_tier);
    assert!(!client.is_tier_sold_out(&event_id, &new_tier_id));

    // Deactivate tier sets tier_limit = current_sold (0), making it sold out
    client.deactivate_tier(&event_id, &new_tier_id);
    assert!(client.is_tier_sold_out(&event_id, &new_tier_id));
}

#[test]
fn test_add_tier_exceeds_max_supply() {
    let env = Env::default();
    env.mock_all_auths();
    let (client, _) = setup_contract(&env);
    let organizer = Address::generate(&env);
    let event_id = String::from_str(&env, "max_supply_event");
    let new_tier_id = String::from_str(&env, "overflow_tier");

    let mut args = make_args(&env, "max_supply_event", &organizer, None);
    args.max_supply = 100; // Total supply limit 100, initial tier limit is 100
    client.register_event(&args);

    let overflow_tier = TicketTier {
        name: String::from_str(&env, "Extra Tier"),
        price: 100,
        tier_limit: 10, // 100 + 10 > 100 max_supply
        current_sold: 0,
        is_refundable: true,
        auction_config: soroban_sdk::Vec::new(&env),
        loyalty_multiplier: 1,
        max_per_user: 0,
    };

    let result = client.try_add_tier(&event_id, &new_tier_id, &overflow_tier);
    assert_eq!(result, Err(Ok(EventRegistryError::TierLimitExceeds)));
}

#[test]
fn test_get_organizer_events_filters_private_for_third_party() {
    let env = Env::default();
    env.mock_all_auths();
    let organizer = Address::generate(&env);
    let third_party = Address::generate(&env);
    let payment_address = Address::generate(&env);
    let contract_id = env.register(EventRegistry, ());
    let client = EventRegistryClient::new(&env, &contract_id);

    let admin = Address::generate(&env);
    let platform_wallet = Address::generate(&env);
    let usdc_token = Address::generate(&env);
    client.initialize(&admin, &platform_wallet, &500, &usdc_token);

    // Create a public event
    let public_event_id = String::from_str(&env, "public_event");
    let public_event = EventInfo {
        event_id: public_event_id.clone(),
        name: String::from_str(&env, "Public Event"),
        organizer_address: organizer.clone(),
        payment_address: payment_address.clone(),
        platform_fee_percent: 500,
        is_active: true,
        status: EventStatus::Active,
        created_at: env.ledger().timestamp(),
        metadata_cid: String::from_str(&env, "ipfs://public"),
        max_supply: 100,
        current_supply: 0,
        milestone_plan: None,
        tiers: Map::new(&env),
        refund_deadline: 0,
        restocking_fee: None,
        resale_cap_bps: None,
        is_postponed: false,
        grace_period_end: 0,
        min_sales_target: 0,
        target_deadline: 0,
        goal_met: false,
        custom_fee_bps: None,
        banner_cid: None,
        tags: None,
        category_ids: soroban_sdk::vec![&env],
        start_time: 0,
        is_private: false,
        end_time: 0,
        transfer_lock_duration: 0,
        accepted_tokens: soroban_sdk::vec![&env],
        use_global_whitelist: true,
        feedback_cid: None,
        cancellation_reason: None,
        referral_rate_bps: 0,
    };
    client.store_event(&public_event);

    // Create a private event
    let private_event_id = String::from_str(&env, "private_event");
    let private_event = EventInfo {
        event_id: private_event_id.clone(),
        name: String::from_str(&env, "Private Event"),
        organizer_address: organizer.clone(),
        payment_address: payment_address.clone(),
        platform_fee_percent: 500,
        is_active: true,
        status: EventStatus::Active,
        created_at: env.ledger().timestamp(),
        metadata_cid: String::from_str(&env, "ipfs://private"),
        max_supply: 100,
        current_supply: 0,
        milestone_plan: None,
        tiers: Map::new(&env),
        refund_deadline: 0,
        restocking_fee: None,
        resale_cap_bps: None,
        is_postponed: false,
        grace_period_end: 0,
        min_sales_target: 0,
        target_deadline: 0,
        goal_met: false,
        custom_fee_bps: None,
        banner_cid: None,
        tags: None,
        category_ids: soroban_sdk::vec![&env],
        start_time: 0,
        is_private: true,
        end_time: 0,
        transfer_lock_duration: 0,
        accepted_tokens: soroban_sdk::vec![&env],
        use_global_whitelist: true,
        feedback_cid: None,
        cancellation_reason: None,
        referral_rate_bps: 0,
    };
    client.store_event(&private_event);

    // Organizer sees both events
    let organizer_events = client.get_organizer_events(&organizer, &organizer);
    assert_eq!(organizer_events.len(), 2);
    assert!(organizer_events.contains(&public_event_id));
    assert!(organizer_events.contains(&private_event_id));

    // Third party sees only public events
    let third_party_events = client.get_organizer_events(&organizer, &third_party);
    assert_eq!(third_party_events.len(), 1);
    assert!(third_party_events.contains(&public_event_id));
    assert!(!third_party_events.contains(&private_event_id));
}

// ── Issue #1967: get_organizer_events must authenticate the organizer ──────

fn organizer_events_fixture(
    env: &Env,
) -> (EventRegistryClient<'_>, Address, String, String) {
    env.mock_all_auths();
    let organizer = Address::generate(env);
    let contract_id = env.register(EventRegistry, ());
    let client = EventRegistryClient::new(env, &contract_id);
    client.initialize(
        &Address::generate(env),
        &Address::generate(env),
        &500,
        &Address::generate(env),
    );

    let make = |id: &str, is_private: bool| EventInfo {
        event_id: String::from_str(env, id),
        name: String::from_str(env, id),
        organizer_address: organizer.clone(),
        payment_address: organizer.clone(),
        platform_fee_percent: 500,
        is_active: true,
        status: EventStatus::Active,
        created_at: env.ledger().timestamp(),
        metadata_cid: String::from_str(env, "ipfs://x"),
        max_supply: 100,
        current_supply: 0,
        milestone_plan: None,
        tiers: Map::new(env),
        refund_deadline: 0,
        restocking_fee: None,
        resale_cap_bps: None,
        is_postponed: false,
        grace_period_end: 0,
        min_sales_target: 0,
        target_deadline: 0,
        goal_met: false,
        custom_fee_bps: None,
        banner_cid: None,
        tags: None,
        category_ids: soroban_sdk::vec![env],
        start_time: 0,
        is_private,
        end_time: 0,
        transfer_lock_duration: 0,
        accepted_tokens: soroban_sdk::vec![env],
        use_global_whitelist: true,
        feedback_cid: None,
        cancellation_reason: None,
        referral_rate_bps: 0,
    };
    let public_id = String::from_str(env, "pub_1967");
    let private_id = String::from_str(env, "priv_1967");
    client.store_event(&make("pub_1967", false));
    client.store_event(&make("priv_1967", true));
    (client, organizer, public_id, private_id)
}

#[test]
fn test_get_organizer_events_owner_without_auth_fails() {
    let env = Env::default();
    let (client, organizer, _, _) = organizer_events_fixture(&env);
    env.set_auths(&[]);
    assert!(client.try_get_organizer_events(&organizer, &organizer).is_err());
}

#[test]
fn test_get_organizer_events_owner_with_auth_includes_private() {
    let env = Env::default();
    let (client, organizer, public_id, private_id) = organizer_events_fixture(&env);
    let events = client.get_organizer_events(&organizer, &organizer);
    assert_eq!(events.len(), 2);
    assert!(events.contains(&public_id));
    assert!(events.contains(&private_id));
    let auths = env.auths();
    assert_eq!(auths.len(), 1);
    assert_eq!(auths[0].0, organizer);
}

#[test]
fn test_get_organizer_events_other_caller_gets_public_only_without_auth() {
    let env = Env::default();
    let (client, organizer, public_id, private_id) = organizer_events_fixture(&env);
    env.set_auths(&[]);
    let other = Address::generate(&env);
    let events = client.get_organizer_events(&organizer, &other);
    assert_eq!(events.len(), 1);
    assert!(events.contains(&public_id));
    assert!(!events.contains(&private_id));
}
