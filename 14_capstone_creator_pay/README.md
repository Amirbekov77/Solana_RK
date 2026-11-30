# Creator Pay — Solana Capstone

Creator Pay is a non-custodial tipping platform for creators. Fans can send SOL or the test stablecoin tUSD directly to a creator wallet and receive RWD reward tokens.

## Requirements coverage

- Own Anchor program deployed in a test environment
- Several instructions: initialize platform, register/update creator, SOL tip, stablecoin tip
- PDAs: platform, creator profile, reward mint, mint authority
- SPL Token and Token-2022 integration
- React/Vite interface with wallet connection
- Reward mint authority controlled by a PDA
- Security checks for signers, account ownership, mint constraints, overflow, and input lengths

Program ID:

```text
Fv3WvmspvcUCd7HJ8Kb2NeNvmTXmuEFvF2qVZqBsRQkV
```

## Account model

| Account | Seeds | Purpose |
|---|---|---|
| `Platform` | `["platform"]` | Admin, reward/stable mint, creator count, bumps |
| `Creator` | `["creator", authority]` | One profile per wallet, bio, handle, tip totals |
| Reward mint | `["reward_mint"]` | RWD SPL mint with 6 decimals |
| Mint authority | `["mint_authority"]` | PDA that alone can mint RWD |

The program is non-custodial. SOL and tUSD tips are transferred directly to the creator. The program stores no deposited funds.

## User flow

1. Connect a Solana wallet.
2. Register or edit a creator profile.
3. Open a creator page.
4. Send a SOL or tUSD tip.
5. Receive RWD rewards.
6. View creator metrics and the platform activity chart.

## Localnet setup

From the repository root:

```bash
cd 14_capstone_creator_pay
source ../tools/env.sh
anchor build

# Terminal 1
npm run validator

# Terminal 2
npm run seed

# Terminal 3
cd app
npm install
npm run dev
```

Open `http://127.0.0.1:5174/#/`.

The local RPC is `http://127.0.0.1:8899`.

## Tests

Run Rust unit tests:

```bash
cd 14_capstone_creator_pay
source ../tools/env.sh
cargo test
```

Run frontend tests:

```bash
cd 14_capstone_creator_pay/app
npm test
```

Run Anchor integration tests against a clean local validator:

```bash
cd 14_capstone_creator_pay
source ../tools/env.sh
ANCHOR_PROVIDER_URL=http://127.0.0.1:8899 \
ANCHOR_WALLET=$HOME/.config/solana/id.json \
npm test
```

Verified test groups:

- 3 Rust unit tests
- 7 frontend tests
- 9 Anchor integration tests

## Devnet deployment

Before deployment, switch to devnet and fund the configured wallet:

```bash
cd 14_capstone_creator_pay
source ../tools/env.sh
solana config set -u devnet
solana airdrop 2
solana balance
anchor build
anchor deploy --provider.cluster devnet
```

Deployment requires approximately 3 SOL. After a successful deployment, keep the deployed program ID and transaction in this README.

Current environment status: localnet is running and verified. Devnet deployment is not yet completed because the configured wallet has 0 SOL and the public devnet faucet rate limit rejected the request.

## Security

- User accounts use typed Anchor accounts and PDA seeds.
- Profile updates require the creator authority.
- SOL transfers are validated against `creator.authority`.
- Stablecoin transfers require the platform mint and creator-owned token account.
- RWD minting is performed through the PDA mint authority.
- Checked arithmetic is used for totals and reward calculations.
- Handles and text fields have explicit limits.
- Private keys and seed phrases are not stored in this repository.

## Repository structure

```text
14_capstone_creator_pay/
├── programs/creator_pay/src/lib.rs  # Anchor program
├── tests/creator_pay.ts             # Integration tests
├── scripts/seed_demo.ts             # Demo data seeding
├── app/                             # React/Vite wallet frontend
├── docs/ARCHITECTURE.md             # Detailed architecture
└── target/deploy/creator_pay.so     # Built program binary
```

## Limitations

- Demo activity is read from on-chain program events/logs.
- Pyth SOL/USD price handling is client-side for the local demo.
- Burner wallet is intended for localnet only.
- A production deployment should use an RPC key/provider and an event indexer.
