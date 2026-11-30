# Canopy — Liquidity Vault

Solana Anchor-да жазылған оқу жобасы: пайдаланушы классикалық SPL токенін PDA басқаратын vault-қа салып, үлесіне сай share-токен алады. Share бағасы vault активтерінің және айналымдағы share supply-дың қатынасына қарай есептеледі. Бұл репозиторийдегі басқа апталық тапсырмаларды өзгертпей, әдістемедегі бірізді Liquidity Vault бағытына арналған жеке жоба.

> **Ашық мәртебе:** қазіргі іске асатын нұсқа localnet-та әкімшінің vault құруын, SPL депозитін, пропорционал share шығаруды және share жағып актив шығаруды қамтиды. Raydium CLMM пулын құру, vault атынан Raydium CPI swap/позиция ашу және devnet deployment әлі орындалмаған. Интерфейс орындалмаған операцияларды орындалды деп көрсетпейді.

## Іске қосу

Алдын ала: Solana CLI, Anchor 0.30.1, Rust және Node.js орнатылған болуы керек.

```bash
cd liquidity_vault
anchor build
anchor test
```

Фронтендті іске қосу:

```bash
cd app
npm install
npm run dev
```

Браузерде `http://127.0.0.1:5175/` ашыңыз. Localnet RPC адресі — `http://127.0.0.1:8899`.

Devnet режимінде Phantom немесе Solflare таңдауы үшін:

```bash
cd app
VITE_CLUSTER=devnet npm run dev
```

Devnet режимі `https://api.devnet.solana.com` RPC-ін қолданады. On-chain әрекеттер үшін бағдарламаны Devnet-ке алдын ала жариялап, wallet-ті тест SOL-мен қаржыландыру керек. Қазіргі workspace-те devnet deployment жасалмаған, сондықтан алдымен program ID жарияланған адреске сәйкес екенін тексеріңіз. Жеке keypair/seed phrase-ті бұл жобаға көшірмеңіз.

Localnet ортасындағы демо реті:

1. `anchor build` арқылы бағдарламаны құрастырып, `COPYFILE_DISABLE=1 solana-test-validator --reset` арқылы локал валидаторды іске қосыңыз. Бұл macOS-та кездесетін `._genesis.bin` қатесін болдырмайды.
2. Фронтендті ашып, қауіпсіз емес burner-әмиянды қосыңыз. `+ 1 SOL` түймесі localnet демосына комиссия береді.
3. `+ Тест токен жасау` батырмасы classic SPL mint жасап, әмиянға 1000 тест токен береді.
4. Mint автоматты таңдалған соң **Әкімші → Vault құру** арқылы vault PDA, share mint және vault token account ашыңыз. Қосылған wallet әкімші болады; транзакция Explorer сілтемесімен көрсетіледі.
5. Токен салу, share алу және қаражат шығару жұмысын интерфейсте тексеріңіз. Жаңа vault-та алғашқы депозит пайдаланушы позициясын да ашады.

Burner-әмиян тек localnet оқу демосына арналған; devnet-те Phantom немесе Solflare тест әмиянын қолданыңыз. Wallet keypair, seed phrase және RPC provider secret-ті репозиторийге сақтамаңыз.

## Аккаунтын архитектур

```text
VaultState PDA ["vault", asset_mint]
  ├─ admin: vault-ты алғаш құрған әкімші
  ├─ asset_mint: қоймада сақталатын SPL токені
  ├─ share_mint PDA ["share_mint", vault]
  └─ vault_token: Associated Token Account, authority = VaultState PDA

UserPosition PDA ["position", vault, wallet]
  ├─ authority
  ├─ total_deposited
  └─ total_withdrawn
```

| Аккаунт | Иесі / authority | Зориулалт |
|---|---|---|
| `VaultState` | Liquidity Vault бағдарламасы | Әкімші мен mint-терді байланыстырады |
| `share_mint` | Vault PDA | Share токенін тек бағдарлама CPI арқылы шығарады |
| `vault_token` | Vault PDA | Пайдаланушылардың SPL активтерін сақтайды |
| `UserPosition` | Liquidity Vault бағдарламасы | Пайдаланушы енгізген және шығарған жалпы соманы тіркейді |

Бір актив mint-ке бір vault жасалады. Бағдарлама қаражатты өзі иеленбейді: vault PDA токен аккаунтының authority болғандықтан, аударым тек бағдарламаның тексерілген CPI шақыруымен өтеді. Әкімшінің жеке кілті vault токендерін тікелей шығара алмайды.

## Share есебі

- Алғашқы депозитте `shares = deposit`.
- Кейінгі депозитте `shares = deposit × total_share_supply / vault_assets`.
- Шығару кезінде `assets = shares × vault_assets / total_share_supply`.
- Есепте аралық көбейту `u128` арқылы, токен ең кіші өлшемінде бүтін санмен жасалады.
- Нөлдік сома, нөлден дөңгелектелген share/актив және арифметикалық overflow қабылданбайды.
- Депозит пен шығару instruction-дары `minimum_out` параметрін on-chain тексереді; интерфейс quote сомасынан 1% төмен шекті береді. Нақты орындау күткен минимумнан аз болса, бүкіл транзакция атомарлы түрде қайтарылады.
- Соңғы share иесі қалған шағын дөңгелектеу қалдығын да шығара алады.

## Әдістемемен сәйкестік

| Апта | Құжаттағы міндет | Canopy жобасындағы байдал |
|---|---|---|
| 8 | Vault аккаунттары, share mint, user position PDA | `initialize_vault`, `VaultState`, `UserPosition` |
| 9 | Депозит және үлес есептеу | `deposit`, proportional share mint CPI |
| 10 | Share жағу, PDA қолтаңбасымен шығару CPI | `withdraw`, `burn` + `transfer_checked` CPI |
| 11 | AMM/CLMM, тест токен, Raydium пул ба позиция | **Аяқталмаған** — devnet pool және position адресуудыг үүсгэх шаардлагатай |
| 12 | Vault-тан Raydium руу slippage қорғанысы бар swap | **Аяқталмаған** — Raydium CPI/security account constraints хэрэгтэй |
| 13 | Vault атынан CLMM position, fee, close/rebalance | **Аяқталмаған** — Raydium CLMM CPI интеграци хэрэгтэй |
| 14 | Пайдаланушы және әкімші веб-интерфейсі, README | Deposit/withdraw және vault құру/әкімші мәртебесін көрсететін UI дайын; CLMM басқаруы мен devnet deploy әлі жоқ |
| 15 | Жанды Demo Day сценарийі | Депозит/шығару сценарийі жергілікті demo; толық vault demo үшін 11–13 апталар қажет |

Жұмыс істемейтін Raydium батырмалары немесе ойдан шығарылған пул статистикасы әдейі қосылмады. 11–13 апталар үшін Raydium devnet пулының қолжетімділігі, бағдарлама ID-і және аккаунттар тізбегі тексерілгеннен кейін CPI модульдерін аяқтап, интеграциялық тест қосу керек.

## Қорғауға арналған жұмыс істейтін сценарий

1. Local validator және интерфейсті іске қосыңыз; жоғарғы жолақта `LOCALNET` екенін көрсетіңіз.
2. Burner wallet қосып, тест SOL алыңыз және тест SPL mint жасаңыз.
3. **Әкімші** бетінде vault құрыңыз. Wallet адресі `VaultState.admin` ретінде тексерілгенін және Explorer сілтемесін көрсетіңіз.
4. Мысалы, 10 SPL депозит жасап, 10 SHARE алғанын on-chain баланс пен транзакция сілтемесі арқылы көрсетіңіз.
5. 1 SHARE шығарып, share балансы азайып, активтің wallet-ке қайтқанын көрсетіңіз.
6. CPI ішкі нұсқауларын және аккаунт PDA схемасын түсіндіріңіз.

Бұл сценарий localnet-та vault, депозит және шығару функцияларын көрсетеді. Оны Raydium swap/CLMM табысы ретінде ұсынбаңыз: сол интеграция мен толық Demo Day ағыны әлі жоқ.

## Тесттер

```bash
cd liquidity_vault
cargo test --manifest-path programs/liquidity_vault/Cargo.toml
npm test --prefix app
anchor test
```

Rust және frontend математикалық тесттері алғашқы депозитті, кірістен кейінгі үлес есебін, пропорционал шығаруды, үлкен бүтін сандарды және slippage шегін шалгана. Anchor интеграциялық тесттер нөлдік депозит болон slippage босгоос доогуур гаралтыг няцааж, амжилттай deposit/withdraw хийхэд PDA гарын үсгээр token CPI дамжуулж байгааг батална.
