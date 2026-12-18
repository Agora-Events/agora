use soroban_sdk::{contracttype, Address};

/// Number of seconds in a 30-day subscription month.
pub const SECONDS_PER_MONTH: u64 = 30 * 24 * 60 * 60; // 30 days

/// Basis points denominator used for multi-month discounts.
pub const MAX_BPS: u32 = 10_000;

/// Maximum number of months a single `subscribe_pro` or `renew_subscription`
/// call may purchase.
///
/// This upper bound prevents an organizer from locking in today's price for
/// decades in a single call and avoids overflow in the price multiplication.
pub const MAX_SUBSCRIPTION_MONTHS: u32 = 36;

/// Discount (in basis points) applied to subscriptions of 3 to 5 months.
pub const DISCOUNT_BPS_3_MONTHS: u32 = 500; // 5%

/// Discount (in basis points) applied to subscriptions of 6 to 11 months.
pub const DISCOUNT_BPS_6_MONTHS: u32 = 1_000; // 10%

/// Discount (in basis points) applied to subscriptions of 12 months or more.
pub const DISCOUNT_BPS_12_MONTHS: u32 = 2_000; // 20%

/// Maximum number of entries returned by a single paginated read.
pub const MAX_PAGE_SIZE: u32 = 50;

/// Subscription plan tiers
#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum SubscriptionTier {
    /// Basic tier - no benefits
    Basic = 0,
    /// Pro tier - 0% platform fees
    Pro = 1,
}

/// Subscription record for an organizer
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Subscription {
    /// The organizer's wallet address
    pub organizer: Address,
    /// The subscription tier
    pub tier: SubscriptionTier,
    /// Unix timestamp when the subscription started
    pub started_at: u64,
    /// Unix timestamp when the subscription expires (0 = never expires)
    pub expires_at: u64,
    /// Whether the subscription is currently active
    pub is_active: bool,
    /// Total amount paid for this subscription period
    pub amount_paid: i128,
    /// Token used for payment
    pub payment_token: Address,
}

/// Storage keys for the contract
#[contracttype]
pub enum DataKey {
    /// Contract administrator address
    Admin,
    /// Initialization flag
    Initialized,
    /// Platform wallet for receiving subscription payments
    PlatformWallet,
    /// Monthly subscription price in stroops (for Pro tier)
    ProMonthlyPrice,
    /// Subscription record: organizer_address -> Subscription
    Subscription(Address),
    /// List of all active pro members
    ProMembersList,
    /// Total number of active pro subscriptions
    TotalProSubscriptions,
    /// Accepted payment token (e.g., USDC)
    PaymentToken,
    /// Admin proposed via `propose_admin`, awaiting `accept_admin`
    PendingAdmin,
}
