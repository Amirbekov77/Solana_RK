/** Reworked DeFi helpers. Public API and behavior stay compatible. */
import { Connection, PublicKey } from "@solana/web3.js";

export const PYTH_RECEIVER_PROGRAM = new PublicKey("rec5EKMGg6MxZYaMdyBfgwp4d5rB9T1VQH5pJv5LtFJ");
export const PYTH_SOL_USD_ACCOUNT = new PublicKey("7UVimffxr9ow1uXYxsr4LHAcV58mLzhmwaeKvJ1pjLiE");
export const PYTH_SOL_USD_FEED_ID = "ef0d8b6fda2ceba41da15d4095d1da392a0d2f8ed0c6c7bc0f4cfac8c280b56d";
export const WSOL_MINT = "So11111111111111111111111111111111111111112";
export const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
export const JUPITER_QUOTE_URL = "https://lite-api.jup.ag/swap/v1/quote";
export const LAMPORTS_PER_SOL = 1_000_000_000n;

export interface OracleSnapshot { feedId:string; price:bigint; conf:bigint; exponent:number; publishTime:number; verification:"Full"|"Partial"; usd:number }
export function decodeOracleSnapshot(data: Buffer): OracleSnapshot {
  const verifyOffset = 40;
  const tag = data.readUInt8(verifyOffset);
  if (tag !== 0 && tag !== 1) throw new Error(`Unknown verification level tag ${tag}`);
  let position = verifyOffset + (tag === 0 ? 2 : 1);
  const feedId = data.subarray(position, position + 32).toString("hex");
  position += 32;
  const price = data.readBigInt64LE(position); position += 8;
  const conf = data.readBigUInt64LE(position); position += 8;
  const exponent = data.readInt32LE(position); position += 4;
  const publishTime = Number(data.readBigInt64LE(position));
  return { feedId, price, conf, exponent, publishTime, verification: tag === 1 ? "Full" : "Partial", usd:Number(price)*10**exponent };
}

export interface PriceChecks { maxAgeSeconds:number; maxConfidenceRatio:number; nowSeconds?:number }
export function verifyOracleSnapshot(price:OracleSnapshot, expectedFeed:string, checks:PriceChecks):void {
  const now = checks.nowSeconds ?? Math.floor(Date.now()/1000);
  if (price.feedId !== expectedFeed) throw new Error(`Wrong feed: ${price.feedId}`);
  if (price.verification !== "Full") throw new Error("Price update is only partially verified");
  if (price.price <= 0n) throw new Error("Non-positive price");
  if (now-price.publishTime > checks.maxAgeSeconds) throw new Error(`Stale price: ${now-price.publishTime}s old`);
  const confidence = Number(price.conf)/Number(price.price);
  if (confidence > checks.maxConfidenceRatio) throw new Error(`Confidence too wide: ${(confidence*100).toFixed(3)}%`);
}
export async function fetchSolOracle(mainnet:Connection, checks:PriceChecks):Promise<OracleSnapshot> {
  const account = await mainnet.getAccountInfo(PYTH_SOL_USD_ACCOUNT);
  if (!account) throw new Error("Pyth SOL/USD account not found");
  if (!account.owner.equals(PYTH_RECEIVER_PROGRAM)) throw new Error(`Unexpected owner ${account.owner.toBase58()}`);
  const decoded = decodeOracleSnapshot(account.data);
  verifyOracleSnapshot(decoded,PYTH_SOL_USD_FEED_ID,checks);
  return decoded;
}

export interface MarketQuote { inAmount:string; outAmount:string; otherAmountThreshold:string; priceImpactPct:string; slippageBps:number; routePlan:{percent:number;swapInfo:{label:string;ammKey:string}}[] }
export async function fetchMarketQuote(input:string, output:string, amount:bigint, slippageBps=50):Promise<MarketQuote> {
  const query = `${JUPITER_QUOTE_URL}?inputMint=${input}&outputMint=${output}&amount=${amount}&slippageBps=${slippageBps}`;
  const response = await fetch(query);
  if (!response.ok) throw new Error(`Jupiter quote HTTP ${response.status}: ${await response.text()}`);
  return await response.json() as MarketQuote;
}
export function marketSolPrice(quote:MarketQuote):number { return Number(quote.outAmount)/1e6/(Number(quote.inAmount)/1e9); }
export function routeLabels(quote:MarketQuote):string[] { return quote.routePlan.map(route=>route.swapInfo.label); }
export function dollarsToLamports(dollars:number, oracle:Pick<OracleSnapshot,"price"|"exponent">):bigint {
  if (!(dollars>0)) throw new Error("USD amount must be positive");
  const cents=BigInt(Math.round(dollars*100));
  const scale=10n**BigInt(-oracle.exponent);
  return cents*LAMPORTS_PER_SOL*scale/(oracle.price*100n);
}
export function deviation(left:number,right:number):number { return Math.abs(left-right)/right; }
export function maxLamportsWithSlippage(lamports:bigint,bps:number):bigint { return lamports*BigInt(10000+bps)/10000n; }
