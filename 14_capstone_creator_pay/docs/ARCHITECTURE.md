# 🏗️ Creator Pay — архитектура (Capstone, недели 14–16)

**Одной фразой:** некастодиальная платформа чаевых для авторов. Фанат платит в SOL (сумма в долларах по курсу Pyth) или в регулируемом стейблкоине tUSD. Деньги идут **напрямую** в кошелёк автора, а фанат получает токены-награды RWD.

## Компоненты

```text
┌───────────────────────── app/ (Vite + React + wallet-adapter) ─────────────────────────┐
│  #/            Explore: авторы (getProgramAccounts), метрики, график активности         │
│  #/c/<wallet>  Страница автора: профиль, форма чаевых (SOL по USD / tUSD), лента событий │
│  #/me          Создать / редактировать свою страницу                                     │
│  lib/pyth.ts   SOL/USD из on-chain PriceUpdateV2 (mainnet) + slippage guard 1%           │
└───────┬──────────────────────────────────────────────┬─────────────────────────────────┘
        │ sign & send (Phantom / Solflare / Burner)   │ read: Pyth SOL/USD (mainnet RPC)
┌───────▼──────────────────────────────────────────────▼───────┐
│ creator_pay  (Anchor 0.30.1, Fv3WvmspvcUCd7HJ8Kb2NeNvmTXmuEFvF2qVZqBsRQkV)                │
│                                                                                │
│  init_platform     Platform PDA [platform], reward mint PDA [reward_mint]       │
│  register_creator  Creator PDA [creator, authority]  (1 кошелёк = 1 страница)    │
│  update_profile    has_one = authority                                         │
│  tip_sol           CPI System::transfer  → кошелёк автора                       │
│                    CPI Token::mint_to (PDA signer) → RWD фанату                 │
│  tip_stable        CPI TokenInterface::transfer_checked (Token-2022 tUSD)       │
│                    CPI Token::mint_to (PDA signer) → RWD фанату                 │
│                    + ATA::create (init_if_needed) для RWD-аккаунта фаната       │
└────────────────────────────────────────────────────────────────────────────────┘
        │ CPI                     │ CPI                       │ CPI
   System Program         SPL Token (RWD)          Token-2022 (tUSD: DefaultAccountState=Frozen, KYC=thaw)
```

## Модель данных

| Аккаунт | Seeds | Поля | Размер |
|---|---|---|---|
| `Platform` | `[b"platform"]` | admin, reward_mint, stable_mint, creators, bump, mint_authority_bump | 8 + 106 |
| `Creator` | `[b"creator", authority]` | authority, handle (≤32), bio (≤160), total_tips, total_sol_lamports, total_stable_units, created_at, bump | 8 + `InitSpace` |
| reward mint | `[b"reward_mint"]` | SPL Mint, decimals 6, authority = PDA `[b"mint_authority"]` | 82 |

**События:** `CreatorRegistered`, `TipEvent {creator, tipper, asset: Sol|Stable, amount, reward_units, message, total_tips}`. Фронтенд строит ленту чаевых из логов (`EventParser`), без отдельного индексатора.

**Награды:** 100 RWD за 1 SOL, 1 RWD за 1 tUSD. Расчёт в `u128`, с `checked_*`.

## Поток «чаевые $5 в SOL»

1. Фронтенд читает Pyth SOL/USD (on-chain `PriceUpdateV2`, проверяет feed id, Full-верификацию, свежесть ≤120 с и confidence ≤1 %).
2. Показывает пользователю котировку: `$5 → lamports` (целочисленно, с округлением вниз).
3. При нажатии «Отправить» цена **перечитывается**. Если новая сумма в lamports больше показанной более чем на 1 %, отправка отменяется (slippage guard).
4. `tip_sol(lamports, message)`:
   - перевод SOL из кошелька фаната в кошелёк автора (адрес проверен: `address = creator.authority`);
   - начисление RWD через подпись PDA;
   - обновление статистики и эмит `TipEvent`.

## Безопасность (чек-лист недели 12, применённый к продукту)

| Угроза | Защита в `creator_pay` | Тест |
|---|---|---|
| Подмена получателя SOL | `#[account(address = creator.authority)]` | `tip_sol rejects a redirected creator wallet` |
| Подмена токен-аккаунта получателя | `token::authority = creator.authority`, `token::mint = stable_mint` | `tip_stable rejects a token account not owned by the creator` |
| Чужой/фейковый стейблкоин | `has_one = stable_mint` на Platform | `rejects a mint that is not the platform's stablecoin` |
| Редактирование чужого профиля | seeds от подписанта + `has_one = authority` | `only the owner can update the profile` |
| Неограниченная эмиссия наград | mint authority = PDA, только программа может `mint_to` | (паттерн и тест — неделя 11) |
| Переполнения | `checked_add`, `mul_div` в `u128` → `Overflow` | Rust unit `rewards_math` |
| Спам / гомоглифы в никах | `validate_handle`: `[a-z0-9_-]{1,32}`; лимиты длины bio/message | `handles`, `MessageTooLong` |
| Кастодиальный риск | программа не хранит средства: все переводы — напрямую автору | — |
| Нерегулируемые получатели tUSD | Token-2022 `DefaultAccountState=Frozen` — без KYC (thaw) получить tUSD нельзя | неделя 13 |

## Ключевые решения и компромиссы

- **Цена Pyth читается на клиенте, а не в программе.** Это проще и дешевле по compute. Программа не знает USD-сумму, но фанат защищён slippage guard, а получатель — тем, что сумма в SOL видна в кошельке перед подписью. В v2 можно проверять `PriceUpdateV2` on-chain через `pyth-solana-receiver-sdk` и принимать `usd_cents` + `max_lamports`.
- **Лента через логи событий**, а не через индексатор. Для демо и MVP этого хватает. При росте понадобится Helius/Geyser-индексатор или webhooks.
- **Burner-кошелёк только на localnet.** Для демо без расширений. На devnet/mainnet доступны только Wallet Standard кошельки.
- **Mainnet RPC из браузера**: публичный RPC отвечает 403 на запросы с `Origin`. В dev работает прокси Vite `/mainnet-rpc`, в проде нужен `VITE_MAINNET_RPC` с ключом провайдера.

## Как запустить

```bash
source ../tools/env.sh
anchor build && anchor test --skip-build          # 9 интеграционных тестов + cargo test (3)
npm run validator                                  # терминал 1: валидатор с creator_pay
npm run seed                                       # терминал 2: платформа, tUSD, 3 автора, чаевые
cd app && npm install && npm run dev               # http://localhost:5174
npx tsx scripts/faucet.ts <адрес кошелька>         # SOL + KYC + 100 tUSD для кошелька из браузера
```

Деплой на devnet: `solana config set -u devnet && anchor deploy --provider.cluster devnet` (нужно около 3 SOL на деплой). Потом `SOLANA_RPC_URL=https://api.devnet.solana.com npm run seed` и `VITE_RPC_URL=https://api.devnet.solana.com npm run dev`.
