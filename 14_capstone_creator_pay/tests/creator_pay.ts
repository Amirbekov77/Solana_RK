import * as anchor from "@coral-xyz/anchor";
import { Program } from "@coral-xyz/anchor";
import { Keypair, LAMPORTS_PER_SOL, PublicKey } from "@solana/web3.js";
import { TOKEN_2022_PROGRAM_ID, createMint, getAccount, getAssociatedTokenAddressSync } from "@solana/spl-token";
import { expect } from "chai";
import * as fs from "fs";
import { createStablecoin, creatorPda, fundStable, pdas, registerAccounts, tipSolAccounts, tipStableAccounts } from "../scripts/client";

describe("14_capstone_creator_pay", () => {
  const provider = anchor.AnchorProvider.env();
  anchor.setProvider(provider);
  const connection = provider.connection;
  const program = anchor.workspace.CreatorPay as Program<any>;
  const issuer = (provider.wallet as anchor.Wallet).payer;
  const { platform, rewardMint, mintAuthority } = pdas(program.programId);

  const alice = Keypair.generate(); // creator
  const fan = Keypair.generate(); // tipper
  const mallory = Keypair.generate(); // attacker
  let stableMint: PublicKey;
  const sigs: Record<string, string> = {};

  const expectError = async (p: Promise<unknown>, codes: string[]) => {
    try {
      await p;
      expect.fail(`expected one of ${codes}`);
    } catch (e: any) {
      if (e?.name === "AssertionError") throw e;
      const code = e?.error?.errorCode?.code ?? (e?.logs ?? []).join("\n");
      expect(codes.some((c) => String(code).includes(c)), `got: ${code} ${e.message}`).to.equal(true);
    }
  };

  before(async () => {
    for (const kp of [alice, fan, mallory]) {
      const sig = await connection.requestAirdrop(kp.publicKey, 10 * LAMPORTS_PER_SOL);
      const bh = await connection.getLatestBlockhash();
      await connection.confirmTransaction({ signature: sig, ...bh });
    }
    // Week 13 stablecoin design: Token-2022, accounts frozen by default until KYC (thaw).
    stableMint = await createStablecoin(connection, issuer);
    await fundStable(connection, issuer, stableMint, fan.publicKey, 1_000_000_000n); // KYC + 1,000 tUSD
    await fundStable(connection, issuer, stableMint, alice.publicKey, 0n); // KYC only
  });

  it("initializes the platform with a PDA-controlled reward mint", async () => {
    sigs.init = await program.methods
      .initPlatform()
      .accountsStrict({
        platform,
        rewardMint,
        mintAuthority,
        stableMint,
        admin: issuer.publicKey,
        tokenProgram: anchor.utils.token.TOKEN_PROGRAM_ID,
        systemProgram: anchor.web3.SystemProgram.programId,
      })
      .rpc();
    const p = await (program as any).account.platform.fetch(platform);
    expect(p.stableMint.toBase58()).to.equal(stableMint.toBase58());
    expect(p.rewardMint.toBase58()).to.equal(rewardMint.toBase58());
  });

  it("registers a creator profile (one per wallet) and validates the handle", async () => {
    sigs.register = await program.methods
      .registerCreator("alice", "Rust & Solana tutorials")
      .accountsStrict(registerAccounts(program.programId, alice.publicKey))
      .signers([alice])
      .rpc();
    const c = await (program as any).account.creator.fetch(creatorPda(program.programId, alice.publicKey));
    expect(c.handle).to.equal("alice");
    expect(c.authority.toBase58()).to.equal(alice.publicKey.toBase58());
    expect((await (program as any).account.platform.fetch(platform)).creators.toNumber()).to.equal(1);

    await expectError(
      program.methods.registerCreator("alice2", "").accountsStrict(registerAccounts(program.programId, alice.publicKey)).signers([alice]).rpc(),
      ["already in use", "0x0"]
    );
    await expectError(
      program.methods.registerCreator("Mallory!", "").accountsStrict(registerAccounts(program.programId, mallory.publicKey)).signers([mallory]).rpc(),
      ["InvalidHandle"]
    );
  });

  it("only the owner can update the profile", async () => {
    const creator = creatorPda(program.programId, alice.publicKey);
    await program.methods.updateProfile("New bio").accountsStrict({ creator, authority: alice.publicKey }).signers([alice]).rpc();
    expect((await (program as any).account.creator.fetch(creator)).bio).to.equal("New bio");
    await expectError(
      program.methods.updateProfile("pwned").accountsStrict({ creator, authority: mallory.publicKey }).signers([mallory]).rpc(),
      ["ConstraintSeeds", "Unauthorized"]
    );
  });

  it("tip_sol: SOL goes straight to the creator, fan earns 100 RWD/SOL, event is emitted", async () => {
    const before = await connection.getBalance(alice.publicKey);
    let event: any = null;
    const listener = program.addEventListener("tipEvent", (e) => (event = e));
    sigs.tipSol = await program.methods
      .tipSol(new anchor.BN(0.2 * LAMPORTS_PER_SOL), "great stream!")
      .accountsStrict(tipSolAccounts(program.programId, alice.publicKey, fan.publicKey))
      .signers([fan])
      .rpc();
    await new Promise((r) => setTimeout(r, 1000));
    await program.removeEventListener(listener);

    expect((await connection.getBalance(alice.publicKey)) - before).to.equal(0.2 * LAMPORTS_PER_SOL);
    const reward = await getAccount(connection, getAssociatedTokenAddressSync(rewardMint, fan.publicKey));
    expect(Number(reward.amount)).to.equal(20_000_000);
    const c = await (program as any).account.creator.fetch(creatorPda(program.programId, alice.publicKey));
    expect(c.totalTips.toNumber()).to.equal(1);
    expect(c.totalSolLamports.toNumber()).to.equal(0.2 * LAMPORTS_PER_SOL);
    expect(event?.message).to.equal("great stream!");
    expect(event?.asset).to.have.property("sol");
  });

  it("tip_sol rejects a redirected creator wallet", async () => {
    await expectError(
      program.methods
        .tipSol(new anchor.BN(1000), "x")
        .accountsStrict({ ...tipSolAccounts(program.programId, alice.publicKey, fan.publicKey), creatorWallet: mallory.publicKey })
        .signers([fan])
        .rpc(),
      ["InvalidRecipient"]
    );
  });

  it("tip_stable: Token-2022 stablecoin transfer_checked + 1 RWD per tUSD", async () => {
    sigs.tipStable = await program.methods
      .tipStable(new anchor.BN(25_000_000), "thanks for the course")
      .accountsStrict(tipStableAccounts(program.programId, alice.publicKey, fan.publicKey, stableMint))
      .signers([fan])
      .rpc();
    const aliceStable = await getAccount(connection, getAssociatedTokenAddressSync(stableMint, alice.publicKey, false, TOKEN_2022_PROGRAM_ID), undefined, TOKEN_2022_PROGRAM_ID);
    expect(Number(aliceStable.amount)).to.equal(25_000_000);
    const reward = await getAccount(connection, getAssociatedTokenAddressSync(rewardMint, fan.publicKey));
    expect(Number(reward.amount)).to.equal(45_000_000);
    const c = await (program as any).account.creator.fetch(creatorPda(program.programId, alice.publicKey));
    expect(c.totalStableUnits.toNumber()).to.equal(25_000_000);
    expect(c.totalTips.toNumber()).to.equal(2);
  });

  it("tip_stable rejects a token account not owned by the creator", async () => {
    await fundStable(connection, issuer, stableMint, mallory.publicKey, 0n);
    const malloryAta = getAssociatedTokenAddressSync(stableMint, mallory.publicKey, false, TOKEN_2022_PROGRAM_ID);
    await expectError(
      program.methods
        .tipStable(new anchor.BN(1_000_000), "x")
        .accountsStrict({ ...tipStableAccounts(program.programId, alice.publicKey, fan.publicKey, stableMint), creatorStable: malloryAta })
        .signers([fan])
        .rpc(),
      ["ConstraintTokenOwner"]
    );
  });

  it("tip_stable rejects a mint that is not the platform's stablecoin", async () => {
    const fakeMint = await createMint(connection, mallory, mallory.publicKey, null, 6, undefined, undefined, TOKEN_2022_PROGRAM_ID);
    await expectError(
      program.methods
        .tipStable(new anchor.BN(1_000_000), "x")
        .accountsStrict(tipStableAccounts(program.programId, alice.publicKey, fan.publicKey, fakeMint))
        .signers([fan])
        .rpc(),
      ["ConstraintHasOne", "AccountNotInitialized"]
    );
  });

  it("rejects zero amounts and oversized messages", async () => {
    await expectError(
      program.methods.tipSol(new anchor.BN(0), "x").accountsStrict(tipSolAccounts(program.programId, alice.publicKey, fan.publicKey)).signers([fan]).rpc(),
      ["ZeroAmount"]
    );
    await expectError(
      program.methods
        .tipSol(new anchor.BN(1000), "x".repeat(141))
        .accountsStrict(tipSolAccounts(program.programId, alice.publicKey, fan.publicKey))
        .signers([fan])
        .rpc(),
      ["MessageTooLong"]
    );

    const c = await (program as any).account.creator.fetch(creatorPda(program.programId, alice.publicKey));
    fs.writeFileSync(
      "results.json",
      JSON.stringify(
        {
          module: "14_capstone_creator_pay",
          status: "SUCCESS",
          program_id: program.programId.toBase58(),
          platform_pda: platform.toBase58(),
          reward_mint: rewardMint.toBase58(),
          stable_mint: stableMint.toBase58(),
          creator: { handle: c.handle, pda: creatorPda(program.programId, alice.publicKey).toBase58(), total_tips: c.totalTips.toNumber() },
          tx: sigs,
        },
        null,
        2
      )
    );
  });
});
