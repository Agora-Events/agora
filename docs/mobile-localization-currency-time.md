# Mobile date, time, and currency behavior

This guide records what contributors can rely on in this repository. The
checkout currently contains a web app, server, and Soroban contracts, but no
mobile application. In particular, it does not define or implement a mobile
locale selector, display-currency preference, or exchange-rate conversion.
The settings design document mentions currency and locale selection for
transaction display; that is design intent, not shipped behavior or a list of
supported locales and currencies.

## Event dates and time zones

The server event model stores `start_time` and optional `end_time` as UTC
timestamps (`DateTime<Utc>`); the database columns are `TIMESTAMPTZ`. These
timestamps are the source values for event dates. They identify instants, not
wall-clock times in an event's named time zone.

The event model has no event time-zone field. The current web create-event
form shows `GMT+00:00 UTC` and includes text date/time inputs, but does not
submit a time-zone identifier or establish mobile formatting behavior.
Contributors must not infer an event's local time zone from the event's
location, the device setting, or the UTC timestamp alone.

Keep these concepts distinct:

- **Event-local time** means the time in the event's explicitly recorded
  time zone. The current event schema does not record that zone, so a client
  cannot reliably render event-local time for events outside UTC. Adding
  event-local display requires storing an event time-zone identifier (such as
  an IANA zone) alongside the UTC start and end instants.
- **Device-local time** means formatting the UTC instant in the device's
  current time zone. It may be useful as an additional view, but it is not
  event-local time and can differ from the time organizers intend attendees
  to use.

Do not describe a timestamp as event-local unless the event time zone is
available. Do not invent a mobile formatting example or promise a time-zone
selector until mobile behavior and its tests exist in this repository.

## Display currency and payment settlement

A display-currency preference, if implemented by a client, is for presentation
only. Formatting or converting a displayed price must not change the ticket
price, payment amount, or asset submitted for settlement. This repository
does not currently implement such a mobile preference or conversion, and it
does not define a supported display-currency or locale list. Do not show
converted amounts as payable totals unless the payment flow actually accepts
that amount and asset.

For Soroban ticket payments, `process_payment` receives a `token_address` and
an integer `amount` per ticket. The contract multiplies it by the quantity
for a subtotal, then applies any eligible discounts before transferring the
effective total in the specified token. The token must be whitelisted. The
amount is therefore denominated in that token's base units, not in whichever
currency a client formats on screen. The contract documentation describes
support for Stellar native tokens and SAC-20 tokens, while the repository's
product overview describes payouts in USDC. The configured/accepted payment
asset and its token precision—not a display preference—determine what is
actually charged.

The contract also supports USD-denominated tier prices (`usd_price`) and
oracle-based pricing; this is pricing input to the contract, not evidence that
a client can settle in an arbitrary fiat currency. The server transaction
model separately has an `amount` and `currency` field (defaulting to `USD`
in the database). Do not treat that server record's currency field as the
on-chain token address or as proof of mobile currency conversion.

### Source fields at a glance

| Purpose | Current source | Notes |
| --- | --- | --- |
| Event start/end instant | `events.start_time`, `events.end_time` | UTC timestamps; `end_time` is optional. |
| Event's intended local zone | None in the event model/schema | Requires an explicit event time-zone field before event-local rendering is reliable. |
| On-chain settlement asset | `token_address` passed to `process_payment` | Must be whitelisted; the client display currency does not select it. |
| On-chain settlement amount | `amount` passed to `process_payment`, multiplied by `quantity` | Integer amount in the selected token's base units. |
| Server transaction record currency | `transactions.currency` | Defaults to `USD`; it is not the contract's token identifier or a client display preference. |

Because there is no mobile implementation in this checkout, this document
intentionally specifies verified data semantics rather than claiming
particular mobile locale formatting, currency choices, or converted-price
examples. When mobile behavior is added, update this guide and add tests for
the supported locale/time-zone choices and the display-versus-settlement
distinction.
