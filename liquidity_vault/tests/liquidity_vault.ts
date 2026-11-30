import anchor from "@coral-xyz/anchor";
import type { Program, Wallet } from "@coral-xyz/anchor";
import { expect } from "chai";
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  createMint,
  getAccount,
  getAssociatedTokenAddressSync,
  getOrCreateAssociatedTokenAccount,
  getMint,
  mintTo,
} from "@solana/spl-token";
import { Keypair, PublicKey } from "@solana/web3.js";
import type { LiquidityVault } from "../target/types/liquidity_vault";

describe("liquidity_vault", () => {
  const provider = anchor.AnchorProvider.env();
  anchor.setProvider(provider);
  const program = anchor.workspace.LiquidityVault as Program<LiquidityVault>;
  const admin = provider.wallet.publicKey;
  let assetMint: PublicKey;
  let vault: PublicKey;
  let shareMint: PublicKey;
  let vaultToken: PublicKey;
  let userAsset: PublicKey;
  let userShare: PublicKey;
  let position: PublicKey;

  before(async () => {
    assetMint = await createMint(
      provider.connection,
      (provider.wallet as Wallet).payer,
      admin,
      null,
      6,
    );
    [vault] = PublicKey.findProgramAddressSync(
      [Buffer.from("vault"), assetMint.toBuffer()],
      program.programId,
    );
    [shareMint] = PublicKey.findProgramAddressSync(
      [Buffer.from("share_mint"), vault.toBuffer()],
      program.programId,
    );
    vaultToken = getAssociatedTokenAddressSync(assetMint, vault, true);
    userAsset = (await getOrCreateAssociatedTokenAccount(
      provider.connection,
      (provider.wallet as Wallet).payer,
      assetMint,
      admin,
    )).address;
    userShare = getAssociatedTokenAddressSync(shareMint, admin);
    [position] = PublicKey.findProgramAddressSync(
      [Buffer.from("position"), vault.toBuffer(), admin.toBuffer()],
      program.programId,
    );
  });

  it("initializes the vault PDAs and share mint", async () => {
    await program.methods.initializeVault().accountsPartial({
      vault,
      shareMint,
      vaultToken,
      assetMint,
      admin,
      tokenProgram: TOKEN_PROGRAM_ID,
      associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
      systemProgram: anchor.web3.SystemProgram.programId,
    }).rpc();

    const state = await program.account.vaultState.fetch(vault);
    expect(state.admin.equals(admin)).to.equal(true);
    expect(state.assetMint.equals(assetMint)).to.equal(true);
    expect(state.shareMint.equals(shareMint)).to.equal(true);
    expect((await getMint(provider.connection, shareMint)).mintAuthority?.equals(vault)).to.equal(true);
  });

  it("deposits, mints proportional shares, and withdraws with PDA signer CPI", async () => {
    await program.methods.openPosition().accountsPartial({
      vault,
      position,
      owner: admin,
      systemProgram: anchor.web3.SystemProgram.programId,
    }).rpc();
    await mintTo(
      provider.connection,
      (provider.wallet as Wallet).payer,
      assetMint,
      userAsset,
      admin,
      2_000_000_000,
    );
    await program.methods.deposit(new anchor.BN(1_000_000_000), new anchor.BN(990_000_000)).accountsPartial({
      vault,
      shareMint,
      vaultToken,
      assetMint,
      userAssetAccount: userAsset,
      userShareAccount: userShare,
      position,
      depositor: admin,
      tokenProgram: TOKEN_PROGRAM_ID,
      associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
      systemProgram: anchor.web3.SystemProgram.programId,
    }).rpc().catch(async (error: unknown) => {
      if (error && typeof error === "object" && "getLogs" in error && typeof error.getLogs === "function") {
        console.error(await error.getLogs(provider.connection));
      }
      throw error;
    });

    expect((await getAccount(provider.connection, vaultToken)).amount).to.equal(1_000_000_000n);
    expect((await getAccount(provider.connection, userShare)).amount).to.equal(1_000_000_000n);

    await mintTo(
      provider.connection,
      (provider.wallet as Wallet).payer,
      assetMint,
      vaultToken,
      admin,
      100_000_000,
    );
    await program.methods.deposit(new anchor.BN(110_000_000), new anchor.BN(99_000_000)).accountsPartial({
      vault,
      shareMint,
      vaultToken,
      assetMint,
      userAssetAccount: userAsset,
      userShareAccount: userShare,
      position,
      depositor: admin,
      tokenProgram: TOKEN_PROGRAM_ID,
      associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
      systemProgram: anchor.web3.SystemProgram.programId,
    }).rpc();

    expect((await getAccount(provider.connection, userShare)).amount).to.equal(1_100_000_000n);
    const depositBalanceBefore = (await getAccount(provider.connection, userAsset)).amount;
    try {
      await program.methods.deposit(new anchor.BN(10_000_000), new anchor.BN(11_000_000)).accountsPartial({
        vault,
        shareMint,
        vaultToken,
        assetMint,
        userAssetAccount: userAsset,
        userShareAccount: userShare,
        position,
        depositor: admin,
        tokenProgram: TOKEN_PROGRAM_ID,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        systemProgram: anchor.web3.SystemProgram.programId,
      }).rpc();
      expect.fail("deposit below minimum shares should be rejected");
    } catch (error) {
      expect(String(error)).to.contain("SlippageExceeded");
    }
    expect((await getAccount(provider.connection, userAsset)).amount).to.equal(depositBalanceBefore);

    const sharesBeforeRejectedWithdrawal = (await getAccount(provider.connection, userShare)).amount;
    try {
      await program.methods.withdraw(new anchor.BN(10_000_000), new anchor.BN(12_000_000)).accountsPartial({
        vault,
        shareMint,
        vaultToken,
        assetMint,
        userAssetAccount: userAsset,
        userShareAccount: userShare,
        position,
        owner: admin,
        tokenProgram: TOKEN_PROGRAM_ID,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        systemProgram: anchor.web3.SystemProgram.programId,
      }).rpc();
      expect.fail("withdrawal below minimum assets should be rejected");
    } catch (error) {
      expect(String(error)).to.contain("SlippageExceeded");
    }
    expect((await getAccount(provider.connection, userShare)).amount).to.equal(sharesBeforeRejectedWithdrawal);

    const unrelatedWallet = Keypair.generate();
    const unrelatedShareAccount = (await getOrCreateAssociatedTokenAccount(
      provider.connection,
      (provider.wallet as Wallet).payer,
      shareMint,
      unrelatedWallet.publicKey,
    )).address;
    try {
      await program.methods.withdraw(new anchor.BN(1), new anchor.BN(1)).accountsPartial({
        vault,
        shareMint,
        vaultToken,
        assetMint,
        userAssetAccount: userAsset,
        userShareAccount: unrelatedShareAccount,
        position,
        owner: admin,
        tokenProgram: TOKEN_PROGRAM_ID,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        systemProgram: anchor.web3.SystemProgram.programId,
      }).rpc();
      expect.fail("a wallet must not withdraw shares owned by another wallet");
    } catch (error) {
      expect(String(error)).to.match(/Constraint/);
    }

    const userBalanceBefore = (await getAccount(provider.connection, userAsset)).amount;
    await program.methods.withdraw(new anchor.BN(1_100_000_000), new anchor.BN(1_197_900_000)).accountsPartial({
      vault,
      shareMint,
      vaultToken,
      assetMint,
      userAssetAccount: userAsset,
      userShareAccount: userShare,
      position,
      owner: admin,
      tokenProgram: TOKEN_PROGRAM_ID,
      associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
      systemProgram: anchor.web3.SystemProgram.programId,
    }).rpc();

    expect((await getAccount(provider.connection, userShare)).amount).to.equal(0n);
    expect((await getAccount(provider.connection, vaultToken)).amount).to.equal(0n);
    expect((await getAccount(provider.connection, userAsset)).amount - userBalanceBefore).to.equal(1_210_000_000n);
    const record = await program.account.userPosition.fetch(position);
    expect(record.totalDeposited.toString()).to.equal("1110000000");
    expect(record.totalWithdrawn.toString()).to.equal("1210000000");
  });

  it("rejects a zero deposit", async () => {
    try {
      await program.methods.deposit(new anchor.BN(0), new anchor.BN(0)).accountsPartial({
        vault,
        shareMint,
        vaultToken,
        assetMint,
        userAssetAccount: userAsset,
        userShareAccount: userShare,
        position,
        depositor: admin,
        tokenProgram: TOKEN_PROGRAM_ID,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        systemProgram: anchor.web3.SystemProgram.programId,
      }).rpc();
      expect.fail("zero deposit should be rejected");
    } catch (error) {
      expect(String(error)).to.contain("ZeroAmount");
    }
  });

});
