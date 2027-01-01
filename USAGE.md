# Usage

## Address: Derive

Use **Address > Derive** when you need an address/public key from a mnemonic or private key. This operation can run without Atto node credentials if **Secret Source** is set to **Node Parameters**.

Output includes `address`, `publicKey`, `keyIndex`, and `secretType`. It does not include the mnemonic, seed, or private key.

Use encrypted credentials for real wallet material. Node-parameter secrets are intended for local derivation, tests, or controlled workflows where n8n execution-record redaction is configured appropriately.

Credential testing only checks reachability with `GET /` against the configured Node Base URL. It does not send the mnemonic or private key.

## Account: Get

Use **Account > Get** with an Atto address and an **Atto API** credential containing `Node Base URL`.

Output includes whether the account was found plus balance, representative address, height, and frontier hash.

## Receivable: Get

Use **Receivable > Get** to collect receivable entries for the credentials-derived address or manual addresses. The operation reads the Atto NDJSON endpoint through n8n's HTTP helpers and returns when either **Max Items** is reached or **Timeout** expires.

## Transaction: Get

Use **Transaction > Get** to fetch a transaction by hash or collect a bounded transaction stream for the credentials-derived address, manual addresses, or all transactions.

For a Send, **Transaction > Get** and **Atto Trigger** transaction events return the sender in `address`, the recipient in `destinationAddress`, and the amount in `amount.raw` and `amount.atto`. Both amounts are strings. Compare the recipient and exact raw amount before matching a Send to an expected payment. A Send alone does not show that the recipient has received the funds.

To match a credit to a particular Send, compare the full Send hash with `sendHash` on the receiving account's Open or Receive. `hash` identifies the Open or Receive itself. Two payments from the same sender for the same amount can have different Send hashes.

**Transaction > Get** and **Atto Trigger** transaction events return `sendHash` only for Open and Receive blocks. The genesis Open has an all-zero `sendHash`, not a payment. Query Mode **Hash** still looks up a transaction by its own `hash`.

## Account Entry: Get

Use **Account Entry > Get** to fetch an account entry by hash or collect a bounded account-entry stream for the credentials-derived address, manual addresses, or all account entries.

Both **Account Entry > Get** and **Atto Trigger** account entry events include `timestamp`, the entry's UTC time as an ISO 8601 string. To group by UTC day, use `{{ $json.timestamp.slice(0, 10) }}` as the group key. For `2026-12-24T23:59:59.999Z` this returns `2026-12-24` even if the workflow replays the entry on December 25.

## Transaction: Send

Use **Transaction > Send** with:

- wallet secret from credentials or node parameters
- Node Base URL and Worker Base URL
- Destination Address
- Amount and Amount Unit

The source address is derived from the wallet secret and key index. The node signs through Atto Commons wallet APIs and returns the published transaction hash, status, source address, destination address, and amount.

## Exact amounts

Use decimal text in **Amount** or **Minimum Amount** when every raw unit must be exact. In an n8n expression, return a string such as `{{ "10000000.000000001" }}` for ATTO or `{{ "9007199254740993" }}` for RAW. A numeric expression can round before the node reads it.

## Receivable: Receive

Use **Receivable > Receive** with a signing wallet, Node Base URL, and Worker Base URL after an **Atto Trigger** receivable event or **Receivable > Get** node. The receiving address is derived from the wallet secret and key index. The node publishes the receive and returns the transaction hash, amount, and the receiving account's representative address. The input receivable's `hash` becomes `sendHash` in the result.

**Representative Address** sets the representative when the receive opens an account. Leave it empty to use the receiving address itself. The node validates any supplied address before receiving. Leave the field blank for an open account, which keeps its current representative. Use **Representative > Change** to update it.

## Representative: Change

Use **Representative > Change** with a signing wallet, Node Base URL, Worker Base URL, and representative address. The source address is derived from the wallet secret and key index. The node signs through Atto Commons and returns the change transaction hash and status.

## Atto Trigger

Use **Atto Trigger** for receivables, account updates, transactions, and account entries. Triggers require the Node Base URL. Filters can use the credentials-derived address, manual addresses, all supported stream items, or a hash where supported. Credential-derived filters also require wallet material. The trigger reconnects automatically when its Atto NDJSON stream closes.

To run a workflow when one specific transaction or account entry appears, choose **Query Mode → Hash**. The trigger retries until it delivers the matching event, then stops listening for the rest of that activation. Reactivating the workflow starts a new subscription.

## Private Keys

Private-key input must be a hex string parseable by Atto Commons `AttoPrivateKey.Companion.parse`. For generated keys in JavaScript, Atto Commons `toHex(privateKey.value)` produces the expected format.

Mnemonic input must be a 24-word Atto Commons mnemonic phrase.
