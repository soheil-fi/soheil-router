// A leveraged trade on Hyperliquid through Soheil Router, signed with a key that never leaves this process.
//   npm install github:soheil-fi/soheil-router viem
//   SOHEIL_ROUTER_KEY=sk_… TRADING_KEY=0x… npx tsx examples/perps-viem.ts
// TRADING_KEY is the account's own key, or better a trading key the account approved (see approveTradingKey below):
// such a key can place and cancel orders but can never move funds out. The account must hold USDC on Hyperliquid
// (bring it with getQuote to chain 1337) and approve Soheil.fi's 0.03% fee once (trading_approve_fee).
import { privateKeyToAccount } from "viem/accounts";
import { SoheilRouter, type PreparedTrade } from "@soheil-fi/router";

const router = new SoheilRouter({ apiKey: process.env.SOHEIL_ROUTER_KEY });
const key = privateKeyToAccount(process.env.TRADING_KEY as `0x${string}`);
const account = (process.env.ACCOUNT ?? key.address) as `0x${string}`; // the Hyperliquid account traded for

/** Signs every message of a prepared action as it is and sends it. */
async function signAndSend(prepared: PreparedTrade) {
  console.log(prepared.summary);
  const signatures: string[] = [];
  for (const step of prepared.sign) {
    signatures.push(await key.signTypedData(step.typedData as Parameters<typeof key.signTypedData>[0]));
  }
  const sent = await router.sendTrade(prepared.id, signatures);
  for (const r of sent.results) console.log(r.status, r.what, r.error ?? "", JSON.stringify(r.orders ?? []));
  return sent;
}

// What trades, and the account as it is
const markets = await router.trading<{ markets: { coin: string; price: string; maxLeverage: number }[] }>("perps_markets", { query: "btc" });
console.log(markets.markets[0]);
const before = await router.trading<{ exists: boolean; feeApproved: boolean; perps: { availableUsd: string } }>("trading_account", { account });
if (!before.exists) throw new Error("Send USDC to this account on Hyperliquid first (getQuote with toChainId 1337).");

// Once per account, signed by the account's own key: allow the fee
if (!before.feeApproved) await signAndSend(await router.prepareTrade("trading_approve_fee", { account }));

// A $20 long on BTC at the market, 3x isolated, with a stop-loss 5% below the price
const price = Number(markets.markets[0].price);
await signAndSend(await router.prepareTrade("perps_open", {
  account, coin: "BTC", side: "long", sizeUsd: "20", leverage: 3, margin: "isolated", stopLoss: String(Math.round(price * 0.95)),
}));

// The position, then close all of it
const now = await router.trading<{ perps: { positions: unknown[] } }>("trading_account", { account });
console.log(now.perps.positions);
await signAndSend(await router.prepareTrade("perps_close", { account, coin: "BTC" }));

/** Once: have the account allow a separate trading key (run with the account's own key as TRADING_KEY). */
export async function approveTradingKey(keyAddress: string) {
  return signAndSend(await router.prepareTrade("trading_approve_key", { account, keyAddress, days: 30 }));
}
