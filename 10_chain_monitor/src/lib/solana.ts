/** Reworked dashboard data layer with the same public behavior. */
import { Connection, PublicKey, type ConfirmedSignatureInfo } from "@solana/web3.js";
export const TOKEN_PROGRAM_ID=new PublicKey("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
export const TOKEN_2022_PROGRAM_ID=new PublicKey("TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb");
export const LAMPORTS_PER_SOL=1_000_000_000;
export const CLUSTERS:Record<string,string>={localnet:"http://127.0.0.1:8899",devnet:"https://api.devnet.solana.com","mainnet-beta":"https://api.mainnet-beta.solana.com"};
export function explorerUrl(kind:"tx"|"address",value:string,cluster:string,rpcUrl:string):string {
  const base=`https://explorer.solana.com/${kind}/${value}`;
  if(cluster==="mainnet-beta") return base;
  if(cluster==="devnet") return `${base}?cluster=devnet`;
  return `${base}?cluster=custom&customUrl=${encodeURIComponent(rpcUrl)}`;
}
export interface TokenHolding {mint:string;account:string;amount:number;decimals:number;program:"SPL Token"|"Token-2022"}
export function normalizeHoldings(accounts:{pubkey:{toBase58():string}|string;account:{data:any}}[],program:TokenHolding["program"]):TokenHolding[] {
  return accounts.reduce<TokenHolding[]>((list,item)=>{
    const info=item.account.data?.parsed?.info;
    if(!info||Number(info.tokenAmount?.decimals??0)<0||!(Number(info.tokenAmount?.uiAmountString??0)>0)) return list;
    list.push({mint:info.mint,account:typeof item.pubkey==="string"?item.pubkey:item.pubkey.toBase58(),amount:Number(info.tokenAmount.uiAmountString),decimals:Number(info.tokenAmount.decimals),program});
    return list;
  },[]).sort((a,b)=>b.amount-a.amount);
}
export interface ActivityBucket {start:number;ok:number;failed:number}
export function groupTransactions(rows:Pick<ConfirmedSignatureInfo,"blockTime"|"err">[],step:number):ActivityBucket[] {
  const dated=rows.flatMap(row=>typeof row.blockTime==="number"?[{time:row.blockTime,errored:Boolean(row.err)}]:[]);
  if(dated.length===0)return [];
  const floor=(value:number)=>Math.floor(value/step)*step;
  const low=floor(Math.min(...dated.map(row=>row.time))), high=floor(Math.max(...dated.map(row=>row.time)));
  const output=new Map<number,ActivityBucket>();
  for(let point=low;point<=high;point+=step)output.set(point,{start:point,ok:0,failed:0});
  for(const row of dated){const bucket=output.get(floor(row.time))!;row.errored?bucket.failed++:bucket.ok++;}
  return [...output.values()];
}
export function chooseBucketSize(rows:Pick<ConfirmedSignatureInfo,"blockTime">[]):number {
  const stamps=rows.flatMap(row=>typeof row.blockTime==="number"?[row.blockTime]:[]);
  if(stamps.length<2)return 3600;
  const span=Math.max(...stamps)-Math.min(...stamps);
  return [60,300,900,3600,21600,86400,604800].find(step=>span/step<=48)??604800;
}
export function calculateSuccessRatio(rows:Pick<ConfirmedSignatureInfo,"err">[]):number{return rows.length?rows.filter(row=>!row.err).length/rows.length:0}
export function formatTimeBucket(start:number,step:number):string{const d=new Date(start*1000),p=(n:number)=>String(n).padStart(2,"0");return step>=86400?`${p(d.getDate())}.${p(d.getMonth()+1)}`:`${p(d.getHours())}:${p(d.getMinutes())}`}
export const shorten=(value:string,length=4)=>value.length>2*length+1?`${value.slice(0,length)}…`:value;
export interface WalletOverview {address:string;lamports:number;executable:boolean;owner:string|null;holdings:TokenHolding[];signatures:ConfirmedSignatureInfo[]}
export async function loadWalletSnapshot(connection:Connection,address:PublicKey,limit=50):Promise<WalletOverview>{const[info,spl,t22,signatures]=await Promise.all([connection.getAccountInfo(address),connection.getParsedTokenAccountsByOwner(address,{programId:TOKEN_PROGRAM_ID}),connection.getParsedTokenAccountsByOwner(address,{programId:TOKEN_2022_PROGRAM_ID}),connection.getSignaturesForAddress(address,{limit})]);return{address:address.toBase58(),lamports:info?.lamports??0,executable:info?.executable??false,owner:info?.owner.toBase58()??null,holdings:[...normalizeHoldings(spl.value,"SPL Token"),...normalizeHoldings(t22.value,"Token-2022")],signatures}}
export async function loadProgramSignatures(connection:Connection,programId:PublicKey,limit=200){return connection.getSignaturesForAddress(programId,{limit})}
