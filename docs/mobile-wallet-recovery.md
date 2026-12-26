# Mobile Wallet Key Storage and Recovery

The Agora mobile app can generate or import a Stellar keypair and use the
stored secret key to sign local Stellar transactions. This guide explains what
is stored, what happens when a wallet is replaced, and how to recover access.

## What is stored

The app stores one Stellar secret key in `expo-secure-store` under the storage
key `agora_stellar_secret_key`. It uses the service name
`agora_stellar_wallet`.

- On iOS, the value uses the platform Keychain.
- On Android, the value uses the platform secure-storage implementation backed
  by the Android Keystore.
- The app derives and displays the Stellar public address (a `G...` address)
  from the stored secret.
- The app uses the secret key locally to sign staking, trustline, ticket,
  payment, resale, and other Stellar transactions that require a signature.
- Agora does not receive or store the secret key as part of normal app or
  server authentication.

The public address is not a secret and may be copied from the wallet screen.
The secret key is never shown by the wallet UI and the app does not currently
provide an export or copy-secret-key action.

## Platform secure-storage boundaries

Platform secure storage protects the key against ordinary app and filesystem
access, but it is not a backup service owned by Agora.

- Keeping the app installed and updating it may preserve the key.
- Reinstalling the app, clearing the app's storage, or resetting the device
  can remove the locally stored key.
- Device loss, OS replacement, and device migration can make the key
  unavailable unless it was backed up separately or was restored by platform
  migration behavior.
- Platform backup, migration, biometric, and passcode behavior varies by
  device, OS, and backup settings. An app update or platform restore does not
  guarantee that the exact key will be available.

Before a reset or reinstall, back up the Stellar secret outside the app using
a secure offline method. Treat the secret like a password or private key:
do not photograph it, send it in chat or email, upload it to a ticket, or paste
it into support requests.

## Replacing or generating a wallet

The wallet screen has three relevant actions:

- **Generate New Wallet** creates a random Stellar keypair and stores the new
  secret in the app.
- **Import Wallet** validates and stores a supplied Stellar secret key.
- **Copy Public Key** copies only the public `G...` address.

Generating or importing a wallet replaces the one secret currently stored by
the app. It does not create an in-app account for both old and new keys.

Consequences include:

- The app switches to the new public address for balances and transactions.
- The app can no longer use the old key unless that key is restored through
  its backup or imported again.
- The old on-chain Stellar account and its assets are not deleted. The app
  simply loses the private key needed to sign as that account.
- Replacing a key does not transfer balances or tickets to the new wallet.
- A public address copied before replacement does not contain enough
  information to restore the secret or sign transactions.

Generate or replace a wallet only after confirming that the existing secret
has been backed up and that any funds or tickets under the old address are
accounted for.

## Recovering a wallet

Use recovery only from a trusted device and in a private location.

### Restore a key you still have

1. Open the wallet section of the app.
2. Choose **Import Wallet**.
3. Enter the original Stellar secret key in the app's password-style secret
   field.
4. Confirm that the displayed public `G...` address is the expected address.
5. Refresh balances and use the correct network before making transactions.

Import replaces the currently stored key, so confirm that the old secret is
backed up before importing a different key.

### Recover after reinstall or storage loss

Restore the secret from the separate backup you created before app removal or
device reset, then import it using **Import Wallet**. If the key was backed up
to another Stellar-compatible wallet, restore or import it there and confirm
the public address.

If no separate backup or valid secret exists, Agora cannot recreate or retrieve
it. The server and support team do not have custody of the mobile secret key.

### Recover after losing a device

1. Secure or reset the lost device where possible.
2. Restore the wallet secret to another trusted device from an existing backup.
3. Import the secret in Agora and verify the public address.
4. If the secret is exposed or suspected stolen, transfer assets and tickets
   to a newly controlled keypair as soon as practical.

Do not send a secret key to support staff or request that they recover it.
Public addresses and transaction identifiers are safe to share when diagnosing
wallet or balance problems.

## When Agora support cannot help

Agora cannot restore a lost, deleted, or overwritten mobile secret key and
cannot return funds or tickets on a user's behalf. It also cannot verify an
ownership claim without safe, independently observable account data.

Use public-address, transaction, network, and error details when requesting
help. Never include the secret key, device backup password, or seed or private
recovery material.
