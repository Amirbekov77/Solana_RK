/** Reworked Solana Pay codec and verifier; wire format stays identical. */
import {PublicKey,type ParsedTransactionWithMeta} from "@solana/web3.js";
export interface InvoiceTransferRequest {recipient:PublicKey;amount:string;splToken?:PublicKey;reference?:PublicKey[];label?:string;message?:string;memo?:string}
const DECIMAL=/^\d+(\.\d+)?$/;
export function encodeInvoiceTransferRequest(request:InvoiceTransferRequest):string {
  if(!DECIMAL.test(request.amount)) throw new Error(`Invalid amount "${request.amount}"`);
  const fields=new URLSearchParams();
  fields.set("amount",request.amount);
  if(request.splToken) fields.set("spl-token",request.splToken.toBase58());
  request.reference?.forEach((key)=>fields.append("reference",key.toBase58()));
  if(request.label) fields.set("label",request.label);
  if(request.message) fields.set("message",request.message);
  if(request.memo) fields.set("memo",request.memo);
  return `solana:${request.recipient.toBase58()}?${fields.toString().replace(/\+/g,"%20")}`;
}
export function parseInvoiceTransferRequest(url:string):InvoiceTransferRequest {
  if(!url.startsWith("solana:")) throw new Error("Not a solana: URL");
  const split=url.slice(7).split("?");
  const recipientText=split[0]; const params=new URLSearchParams(split[1]??"");
  const amount=params.get("amount")??"";
  if(!DECIMAL.test(amount)) throw new Error(`Invalid amount "${amount}"`);
  return {recipient:new PublicKey(decodeURIComponent(recipientText)),amount,splToken:params.has("spl-token")?new PublicKey(params.get("spl-token")!):undefined,
    reference:params.getAll("reference").map((key)=>new PublicKey(key)),label:params.get("label")??undefined,message:params.get("message")??undefined,memo:params.get("memo")??undefined};
}
export function convertToTokenUnits(amount:string,decimals:number):bigint {
  if(!DECIMAL.test(amount)) throw new Error(`Invalid amount "${amount}"`);
  const [whole,fraction=""]=amount.split(".");
  if(fraction.length>decimals) throw new Error(`Too many decimals: ${amount} (max ${decimals})`);
  return BigInt(whole)*10n**BigInt(decimals)+BigInt(fraction.padEnd(decimals,"0")||"0");
}
export interface PaymentCheck {ok:boolean;received:bigint;reasons:string[]}
export function verifyInvoicePayment(tx:ParsedTransactionWithMeta,request:InvoiceTransferRequest,recipientAccount:PublicKey,decimals:number):PaymentCheck {
  const findings:string[]=[];
  if(!tx.meta)return{ok:false,received:0n,reasons:["missing meta"]};
  if(tx.meta.err)findings.push(`transaction failed: ${JSON.stringify(tx.meta.err)}`);
  const keys=tx.transaction.message.accountKeys.map((entry)=>entry.pubkey.toBase58());
  for(const key of request.reference??[])if(!keys.includes(key.toBase58()))findings.push(`reference ${key.toBase58()} not in tx`);
  const recipientIndex=keys.indexOf(recipientAccount.toBase58());
  const locate=(balances:any[])=>balances?.find((balance)=>balance.accountIndex===recipientIndex);
  const before=locate(tx.meta.preTokenBalances??[]), after=locate(tx.meta.postTokenBalances??[]);
  if(recipientIndex<0||!after)findings.push("recipient token account not credited");
  if(request.splToken&&after&&after.mint!==request.splToken.toBase58())findings.push(`wrong mint ${after.mint}`);
  const received=BigInt(after?.uiTokenAmount.amount??"0")-BigInt(before?.uiTokenAmount.amount??"0");
  const expected=convertToTokenUnits(request.amount,decimals);
  if(received!==expected)findings.push(`amount mismatch: received ${received}, expected ${expected}`);
  return{ok:findings.length===0,received,reasons:findings};
}
