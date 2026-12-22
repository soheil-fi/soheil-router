# Perps and Spot on Hyperliquid

Source: https://soheil.fi/developers/docs/trading/

Open, close and manage positions on Hyperliquid's perps and spot markets for a user: the API prepares each action, the user's key signs it, the API sends it. No key ever leaves the user.

`POST /v1/trading` (API key)

## How it works

-   These are the trades of [soheil.fi/perps](https://soheil.fi/perps/) and [soheil.fi/spot](https://soheil.fi/spot/), with the same settings, rounding and fee. They run on Hyperliquid, from the user's own account there (the same 0x… address as their wallet).
-   Reading needs nothing: markets, an account's balances, positions, orders and history.
-   Changing something is two calls. A tool **prepares** it and answers `sign`: one or two EIP-712 messages, each with a plain `what` and the exact `action` it stands for. Nothing has happened yet.
-   `trading_send` takes the `id` and the signatures, in order, and hands the actions to Hyperliquid. Its answer says what happened to each: filled, resting, or refused.
-   The same tools are on the [MCP server](https://soheil.fi/developers/docs/ai/#mcp), where they work without an API key at a low shared rate.

## The tools

One endpoint, with the tool's name and its arguments: `{"tool": "…", "args": { … }}`.

| Tool | What it does | Signed by |
| --- | --- | --- |
| `perps_markets` | The perps markets, busiest first: price, the day's change, volume, funding, the most leverage. query finds a coin by name. | – |
| `spot_markets` | The coins the spot market sells for USDC: price, the day's change, volume, market value. | – |
| `trading_account` | An account as it is now: balances, whether our fee is approved, positions (with take-profit and stop-loss), spot coins, open orders. | – |
| `trading_history` | The latest fills on perps or spot, with realised profit and fees. | – |
| `trading_approve_fee` | The one approval before an account's first trade here: our fee and nothing else. | the account |
| `trading_approve_key` | Allows a trading key: a second key that can trade for the account but never move funds out. | the account |
| `trading_transfer` | Moves USDC between the account's own Perps and Spot balances (accounts that keep them apart). | the account |
| `perps_open` | A long or short: market or limit, sized in the coin or in dollars, with leverage, margin mode, take-profit and stop-loss. | account or trading key |
| `perps_close` | Closes a position, all of it or a share, at the market or at a price. | account or trading key |
| `perps_set_tpsl` | Sets, changes or removes the take-profit and stop-loss on a position. | account or trading key |
| `spot_order` | Buys a coin with USDC or sells it for USDC: market or limit. | account or trading key |
| `trading_cancel` | Cancels one open order by its orderId. | account or trading key |
| `trading_send` | Sends a prepared action with its signatures. | – |

Each tool's arguments are in its description on the MCP server (`tools/list`) and in the examples below; a wrong or missing one is answered with what to send.

## Request

A $200 long on BTC at the market, 5x isolated, with a stop-loss:

```bash
curl -X POST "https://api.soheil.fi/v1/trading" -H "x-api-key: sk_xxxxxxxx_…" -H "content-type: application/json" \
  -d '{"tool":"perps_open","args":{"account":"0xYourUsersAccount","coin":"BTC","side":"long",
       "sizeUsd":"200","leverage":5,"margin":"isolated","stopLoss":"95000"}}'
```

- `account` (string, required): The user's Hyperliquid account (0x…). It must hold funds there and have approved our fee (`trading_approve_fee`, once).
- `coin` (string, required): The market's coin, from `perps_markets`.
- `side` (string, required): `long` or `short`.
- `size / sizeUsd` (number or string, required): One of them: the size in the coin, or the position's value in dollars (not the margin: margin = sizeUsd / leverage).
- `type, price` (string, number): `market` (default) trades now; `limit` rests on the book at `price`.
- `leverage, margin` (integer, string): 1 up to the market's most; `cross` or `isolated`. Left out, the account's own setting for this coin is kept.
- `takeProfit, stopLoss` (number or string): Prices that close the trade with a profit, or to limit the loss.
- `slippagePct` (number): A market order: how far the price may move against the trade before it is dropped. Default 0.5, at most 5.

## Response

```json
{
  "network": "Hyperliquid",
  "id": "3f9c1e0a7b2d4c6e8f00112233445566",
  "account": "0xyourusersaccount",
  "summary": "Long 0.00201 BTC at the market (now about 99328; not past 99825), stop-loss at 95000, 5x isolated.",
  "sign": [
    { "what": "Set BTC to 5x isolated",
      "signer": "the account's key, or a trading key it approved",
      "typedData": { "domain": { "name": "Exchange", "version": "1", "chainId": 1337, "verifyingContract": "0x0000…0000" },
                     "types": { "EIP712Domain": [ … ], "Agent": [ { "name": "source", "type": "string" }, { "name": "connectionId", "type": "bytes32" } ] },
                     "primaryType": "Agent",
                     "message": { "source": "a", "connectionId": "0x6c1f…" } },
      "action": { "type": "updateLeverage", "asset": 0, "isCross": false, "leverage": 5 },
      "nonce": 1766500000000 },
    { "what": "Long 0.00201 BTC at the market (now about 99328; not past 99825), stop-loss at 95000",
      "signer": "the account's key, or a trading key it approved",
      "typedData": { … "message": { "source": "a", "connectionId": "0x91ab…" } },
      "action": { "type": "order", "orders": [ … ], "grouping": "normalTpsl", "builder": { "b": "0x…", "f": 30 } },
      "nonce": 1766500000001 }
  ],
  "expiresAt": 1766500120000,
  "sizeUsd": "199.65", "marginUsd": "39.93", "soheilFeeUsd": "0.0599",
  "next": "Nothing has happened yet. Sign each typedData in order and call trading_send…"
}
```

Show `summary` to the person. Two messages here, because the account had another leverage set for BTC; when nothing needs changing there is one.

## Signing and sending

Sign every `typedData` as it is (EIP-712, `eth_signTypedData_v4`) and send the signatures in the same order:

JavaScript:

```js
import { privateKeyToAccount } from "viem/accounts";

// The key stays with you: the account's own key, or better a trading key the account approved (see below)
const key = privateKeyToAccount(process.env.TRADING_KEY);

async function trading(tool, args) {
  const res = await fetch("https://api.soheil.fi/v1/trading", {
    method: "POST",
    headers: { "x-api-key": process.env.SOHEIL_KEY, "content-type": "application/json" },
    body: JSON.stringify({ tool, args }),
  });
  const answer = await res.json();
  if (!res.ok) throw new Error(answer.error.message);
  return answer;
}

// 1. Prepare: nothing happens yet
const prepared = await trading("perps_open", {
  account: "0xYourUsersAccount", coin: "BTC", side: "long", sizeUsd: "200", leverage: 5, margin: "isolated", stopLoss: "95000",
});
console.log(prepared.summary); // show it to the person before signing

// 2. Sign every message as it is, in order
const signatures = [];
for (const step of prepared.sign) signatures.push(await key.signTypedData(step.typedData));

// 3. Send: an id works once, within two minutes
const done = await trading("trading_send", { id: prepared.id, signatures });
console.log(done.results); // filled (size, averagePrice), resting (orderId), or the refusal
```

Python:

```python
# pip install requests eth-account
import os, requests
from eth_account import Account
from eth_account.messages import encode_typed_data

key = Account.from_key(os.environ["TRADING_KEY"])  # stays with you

def trading(tool, args):
    r = requests.post("https://api.soheil.fi/v1/trading", json={"tool": tool, "args": args},
                      headers={"x-api-key": os.environ["SOHEIL_KEY"]}, timeout=30)
    answer = r.json()
    if not r.ok:
        raise RuntimeError(answer["error"]["message"])
    return answer

prepared = trading("spot_order", {"account": key.address, "coin": "HYPE", "side": "buy", "usd": "50"})
print(prepared["summary"])
signatures = ["0x" + key.sign_message(encode_typed_data(full_message=s["typedData"])).signature.hex().removeprefix("0x")
              for s in prepared["sign"]]
print(trading("trading_send", {"id": prepared["id"], "signatures": signatures})["results"])
```

Answer:

```json
{
  "network": "Hyperliquid",
  "account": "0xyourusersaccount",
  "done": true,
  "results": [
    { "what": "Set BTC to 5x isolated", "status": "ok" },
    { "what": "Long 0.00201 BTC at the market…", "status": "ok",
      "orders": [ { "result": "filled", "size": "0.00201", "averagePrice": "99330", "orderId": 91490942 },
                  { "result": "waitingForTrigger" } ] }
  ],
  "note": "Sent to Hyperliquid. trading_account shows the account as it is now."
}
```

-   A trading action's message carries only a hash of the action: `connectionId` = keccak256(msgpack(`action`) ‖ `nonce` as 8 bytes ‖ `0x00`). `action` and `nonce` are in the answer so your code can check it (Hyperliquid's own SDKs have this as `action_hash`).
-   These messages are signed for chain id 1337. A key held by your code signs them as they are; a browser wallet may refuse to sign for a chain it is not on, so trades from a browser are best signed with a trading key, as the page does.
-   The account's own actions (`trading_approve_fee`, `trading_approve_key`, `trading_transfer`) are readable messages. When a browser wallet signs them, pass the chain it is on as `signatureChainId`.
-   With ethers, leave `EIP712Domain` out of `types` when calling `signTypedData`.
-   When a step is refused, nothing after it is sent, and the answer says which steps went through.

## A trading key

Hyperliquid lets an account allow a second key (its "API wallet") that can place and cancel orders but can never withdraw or transfer. An agent or a server should trade with one, so the account's own key is used once and then put away:

```js
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";

// Once: make a trading key, keep it, and have the account allow its address
const tradingKey = generatePrivateKey();
const prepared = await trading("trading_approve_key", {
  account: owner.address, keyAddress: privateKeyToAccount(tradingKey).address, days: 30,
});
const signature = await owner.signTypedData(prepared.sign[0].typedData); // the account's own key, this one time
await trading("trading_send", { id: prepared.id, signatures: [signature] });
// From now on orders, closes and cancels are signed with tradingKey: it can never move funds out
```

> **Keys stay with you**The API takes addresses and signatures only. Never send a private key to it, and never ask a person to paste one into a chat with an assistant.

## Money in and out

-   In: a [quote](https://soheil.fi/developers/docs/quote/) with `toChainId=1337` and USDC pays a Hyperliquid account from any network (see [Bridging](https://soheil.fi/developers/docs/bridging/)), or by deposit address with nothing to sign.
-   Out: a quote with `fromChainId=1337`, signed and sent as in [Trades from Hyperliquid](https://soheil.fi/developers/docs/hyperliquid/).
-   An account either has one balance, or separate Perps and Spot balances (`trading_account` says which). With separate balances, perps trades use Perps, spot trades use Spot, money leaves from Perps, and `trading_transfer` moves USDC between the two.

## Fees

-   Soheil.fi's fee is 0.03% of a trade's size on perps, and 0.03% on spot sells (a spot buy carries none). Each prepared order says it as `soheilFeeUsd`.
-   Hyperliquid's own trading fee comes on top, as on its own app.
-   Hyperliquid pays one fee account per order, so an integrator fee of your own cannot be added to these trades. Your key's fee still applies to the swaps and transfers that bring the money in and out.

## Rules

-   An order is worth at least $10. A prepared action waits two minutes for its signatures and is sent once.
-   An account holds one position per coin: an order in the same direction adds to it (the entry price becomes the average), the other direction reduces it.
-   Leverage multiplies losses as well as gains, and the margin can be lost in full. Place what the person asked for and show them `summary` first.
-   A spot coin's name is written by whoever listed it. The tools go by the busiest USDC market of a name, as the page does.
-   Calls are limited per caller and in total (each asks Hyperliquid something): `429` or `503` means try again in a minute. A secret key (`sk_…`) is needed here; the MCP server takes the same tools without one.
-   Refusals are plain: `{"error": {"code": "INVALID", "message": "BTC allows leverage from 1 to 40."}}`. See [Errors](https://soheil.fi/developers/docs/errors/).
