/**
 * Seeds a local validator with a realistic demo state for Demo Day:
 *   platform + tUSD stablecoin, 3 creators, a fan who tips in SOL and tUSD.
 *
 *   solana-test-validator --reset --quiet --bpf-program Fv3WvmspvcUCd7HJ8Kb2NeNvmTXmuEFvF2qVZqBsRQkV target/deploy/creator_pay.so
 *   npx tsx scripts/seed_demo.ts
 *
 * Writes app/public/demo.json so the web app knows the stablecoin and demo links.
 */
import * as anchor from "@coral-xyz/anchor";
import { Connection, Keypair, LAMPORTS_PER_SOL, PublicKey, SystemProgram } from "@solana/web3.js";
import { TOKEN_PROGRAM_ID } from "@solana/spl-token";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { createStablecoin, creatorPda, fundStable, pdas, registerAccounts, tipSolAccounts, tipStableAccounts } from "./client";

const ROOT = path.join(__dirname, "..");
const IDL = JSON.parse(fs.readFileSync(path.join(ROOT, "target", "idl", "creator_pay.json"), "utf-8"));

const CREATORS = [
  { handle: "alice", bio: "Rust & Solana tutorials. Новые уроки каждую неделю." },
  { handle: "bob-music", bio: "Lo-fi beats for coding sessions" },
  { handle: "aru-art", bio: "Digital art inspired by the steppe" },
];

async function main() {
  const rpc = process.env.SOLANA_RPC_URL || "http://127.0.0.1:8899";
  const connection = new Connection(rpc, "confirmed");
  const admin = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(path.join(os.homedir(), ".config/solana/id.json"), "utf-8"))));
  const provider = new anchor.AnchorProvider(connection, new anchor.Wallet(admin), { commitment: "confirmed" });
  const program = new anchor.Program(IDL, provider) as anchor.Program<any>;
  if (!(await connection.getAccountInfo(program.programId))) throw new Error(`creator_pay is not deployed on ${rpc}`);

  const airdrop = async (to: PublicKey, sol: number) => {
    const sig = await connection.requestAirdrop(to, sol * LAMPORTS_PER_SOL);
    await connection.confirmTransaction({ signature: sig, ...(await connection.getLatestBlockhash()) }, "confirmed");
  };
  if ((await connection.getBalance(admin.publicKey)) < 10 * LAMPORTS_PER_SOL) await airdrop(admin.publicKey, 100);

  // Platform (idempotent)
  const { platform, rewardMint, mintAuthority } = pdas(program.programId);
  let stableMint: PublicKey;
  const existing = await connection.getAccountInfo(platform);
  if (existing) {
    stableMint = ((await program.account.platform.fetch(platform)) as any).stableMint;
    console.log(`Platform already initialized, stablecoin ${stableMint.toBase58()}`);
  } else {
    stableMint = await createStablecoin(connection, admin);
    await program.methods
      .initPlatform()
      .accountsStrict({ platform, rewardMint, mintAuthority, stableMint, admin: admin.publicKey, tokenProgram: TOKEN_PROGRAM_ID, systemProgram: SystemProgram.programId })
      .rpc();
    console.log(`Platform initialized, stablecoin tUSD ${stableMint.toBase58()}`);
  }

  // Demo identities are kept locally (gitignored *-keypair.json) so the demo can be re-run.
  const keyDir = path.join(ROOT, ".demo");
  fs.mkdirSync(keyDir, { recursive: true });
  const loadOrCreate = (name: string) => {
    const f = path.join(keyDir, `${name}-keypair.json`);
    if (fs.existsSync(f)) return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(f, "utf-8"))));
    const kp = Keypair.generate();
    fs.writeFileSync(f, JSON.stringify(Array.from(kp.secretKey)), { mode: 0o600 });
    return kp;
  };

  const fan = loadOrCreate("fan");
  await airdrop(fan.publicKey, 20);
  await fundStable(connection, admin, stableMint, fan.publicKey, 500_000_000n);

  const creators: { handle: string; authority: string }[] = [];
  for (const c of CREATORS) {
    const kp = loadOrCreate(c.handle);
    await airdrop(kp.publicKey, 2);
    await fundStable(connection, admin, stableMint, kp.publicKey, 0n); // KYC so the creator can receive tUSD
    if (!(await connection.getAccountInfo(creatorPda(program.programId, kp.publicKey)))) {
      await program.methods.registerCreator(c.handle, c.bio).accountsStrict(registerAccounts(program.programId, kp.publicKey)).signers([kp]).rpc();
    }
    creators.push({ handle: c.handle, authority: kp.publicKey.toBase58() });
    console.log(`Creator @${c.handle}: ${kp.publicKey.toBase58()}`);
  }

  const tips: [number, "sol" | "stable", number, string][] = [
    [0, "sol", 0.25, "Thanks for the PDA lesson!"],
    [0, "stable", 15, "CPI explained perfectly"],
    [1, "sol", 0.1, "this track slaps"],
    [2, "stable", 40, "Bought a print, keep going 🎨"],
    [0, "sol", 0.5, "Capstone saved by your video"],
  ];
  for (const [i, asset, amount, message] of tips) {
    const authority = new PublicKey(creators[i].authority);
    if (asset === "sol") {
      await program.methods
        .tipSol(new anchor.BN(amount * LAMPORTS_PER_SOL), message)
        .accountsStrict(tipSolAccounts(program.programId, authority, fan.publicKey))
        .signers([fan])
        .rpc();
    } else {
      await program.methods
        .tipStable(new anchor.BN(amount * 1_000_000), message)
        .accountsStrict(tipStableAccounts(program.programId, authority, fan.publicKey, stableMint))
        .signers([fan])
        .rpc();
    }
    console.log(`  tip ${amount} ${asset === "sol" ? "SOL" : "tUSD"} → @${creators[i].handle}`);
  }

  const demo = { rpc, program_id: program.programId.toBase58(), stable_mint: stableMint.toBase58(), creators, fan: fan.publicKey.toBase58() };
  fs.mkdirSync(path.join(ROOT, "app", "public"), { recursive: true });
  fs.writeFileSync(path.join(ROOT, "app", "public", "demo.json"), JSON.stringify(demo, null, 2));
  console.log(`\n✓ Demo seeded. Open http://localhost:5174/#/c/${creators[0].authority}`);
}

main().catch((e) => {
  console.error(e.message ?? e, e.logs ?? "");
  process.exit(1);
});
