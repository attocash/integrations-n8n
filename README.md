<p align="center">
  <img src="https://raw.githubusercontent.com/attocash/integrations-n8n/main/docs/images/atto-n8n-banner.png" alt="Atto nodes for n8n: payments, accounts, receivables, and live network events" width="100%">
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/@attocash/n8n-nodes-atto"><img src="https://img.shields.io/npm/v/@attocash/n8n-nodes-atto.svg" alt="npm version"></a>
  <a href="https://www.npmjs.com/package/@attocash/n8n-nodes-atto"><img src="https://img.shields.io/npm/dw/@attocash/n8n-nodes-atto.svg" alt="npm weekly downloads"></a>
  <a href="https://github.com/attocash/integrations-n8n/actions/workflows/n8n-node-package.yml"><img src="https://github.com/attocash/integrations-n8n/actions/workflows/n8n-node-package.yml/badge.svg" alt="Pipeline status"></a>
  <a href="https://atto.cash"><img src="https://img.shields.io/badge/website-atto.cash-FAB005.svg" alt="Atto website"></a>
  <a href="./LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue.svg" alt="MIT license"></a>
</p>

# Atto for n8n

Use Atto in n8n workflows. The package can derive wallet addresses, read network data, sign payments, receive funds, change representatives, and start workflows from live Atto events.

It includes two nodes:

- **Atto** runs wallet, account, receivable, transaction, account-entry, and representative operations.
- **Atto Trigger** listens to receivable, account, transaction, and account-entry streams.

## Contents

- [Installation](#installation)
- [Quick start](#quick-start)
- [Credentials](#credentials)
- [Nodes](#nodes)
- [Example workflows](#example-workflows)
- [Security](#security)
- [Compatibility](#compatibility)
- [Development](#development)
- [How Commons is used](#how-commons-is-used)
- [Support](#support)

## Installation

### Install from the n8n canvas

Atto maintains this [verified n8n community integration](https://n8n.io/integrations/atto/). On n8n Cloud and self-hosted n8n, an instance owner or admin can install it when verified community nodes are enabled.

1. Open a workflow canvas and select **+** to open the nodes panel.
2. Search for **Atto** and select the verified result under **More from the community**.
3. Select **Install**. Once installed, all instance members can add **Atto** and **Atto Trigger** to their workflows.

See the [n8n verified community node installation guide](https://docs.n8n.io/integrations/community-nodes/installation/verified-install/) for the feature settings on Cloud and self-hosted instances.

### Install from npm on self-hosted n8n

1. Open **Settings > Community Nodes**.
2. Select **Install**.
3. Enter `@attocash/n8n-nodes-atto`.
4. Confirm the community-node warning and install the package.

Restart n8n if the nodes do not appear in the node picker. The [n8n community-node installation guide](https://docs.n8n.io/integrations/community-nodes/installation/) covers other self-hosted installation methods.

## Quick start

Start with a read so you can check that the node is installed and can reach the Atto API without setting up a wallet.

1. Download [`examples/read-account.json`](./examples/read-account.json). On the n8n canvas, open the workflow menu and choose **Import → From file** (or **Import from File** if shown). If n8n prompts you to connect its MCP connector, choose **Skip**. This workflow does not need it.
2. In **Read Atto Account**, create an **Atto API** credential with `https://gatekeeper.live.application.atto.cash` as the **Node Base URL**. Leave **API Key** and **Wallet Secret** blank for this public lookup.
3. Execute the workflow. It reads the prefilled public Atto Genesis address. Expect one item with `found: true`, `balance`, `representativeAddress`, `height`, and `frontier`. A valid address that hasn't been opened returns `found: false`.

This workflow only reads an account. It doesn't use the **Worker Base URL**, sign anything, or publish a transaction. Sending, receiving, and changing representatives also require a worker and wallet material.

## Credentials

Create an **Atto API** credential in n8n.

| Field | When it is needed |
| --- | --- |
| Node Base URL | Network reads, transaction publication, and triggers |
| Worker Base URL | Send, receive, and representative-change operations |
| API Key, Header, and Prefix | Optional authentication for Node and Worker requests |
| Wallet Secret Type and Wallet Secret | Signing and filters that derive an address from credentials |
| Key Index | Mnemonic-derived addresses; defaults to `0` |

The wallet secret can be a 24-word Atto mnemonic or a compatible hex private key. n8n encrypts credential values at rest.

The credential test sends `GET /` to the Node Base URL. It does not send the wallet secret or call the Worker Base URL.

## Nodes

### Atto

| Resource | Operations | What it does |
| --- | --- | --- |
| Address | Derive | Derives an address and public key from a mnemonic or private key |
| Account | Get | Reads balance, representative, height, and frontier |
| Receivable | Get, Receive | Lists pending receivables or publishes a receive transaction |
| Transaction | Get, Send | Reads transaction streams or publishes a send transaction |
| Account Entry | Get | Fetches entries by hash or reads a bounded entry stream |
| Representative | Change | Publishes a representative-change transaction |

Send and receive wait up to 60 seconds for publication by default. Stream reads stop when they reach **Max Items** or **Timeout**.

<p align="center">
  <img src="https://raw.githubusercontent.com/attocash/integrations-n8n/main/docs/images/atto-node-operations.png" alt="The Atto node resource and operation controls in n8n" width="900">
</p>

### Atto Trigger

| Event | Filters |
| --- | --- |
| Receivable | Credential-derived address, manual addresses, and minimum amount |
| Account Update | Credential-derived address, manual addresses, or all accounts |
| Transaction | Hash, credential-derived address, manual addresses, or all transactions |
| Account Entry | Hash, credential-derived address, manual addresses, or all entries |

Triggers use Atto's NDJSON endpoints. When a stream closes or fails, the node reconnects with exponential backoff from 1 to 30 seconds. Receiving an event resets the delay. Address-filtered transaction and account-entry triggers resume after the last emitted height for each address; a configured To Height ends reconnection after every selected address reaches it. By default, the resume positions are held in memory for the life of the trigger.

To resume after a workflow restart, enable **Resume on Reactivation** on an address-filtered Transaction or Account Entry trigger. After a successful workflow run, the trigger advances that address's checkpoint through the last uninterrupted sequence of successful runs. A failed or unfinished lower event keeps its place even if later runs succeed. Other addresses advance independently. On activation the trigger requests the next height after each saved checkpoint. New addresses start at **From Height**.

The trigger uses the workflow's result in n8n, not confirmation of a downstream write. If a node uses **On Error → Continue**, n8n can mark the run successful and the trigger can advance past an event whose write failed. For a required write, use **Stop Workflow** or route the node's error output to [Stop And Error](https://docs.n8n.io/integrations/builtin/core-nodes/n8n-nodes-base.stopanderror/) if the error branch cannot complete the write.

Completion updates n8n's in-memory static data. The next production emission lets n8n save it. A restart before that save can replay a successful event, including the final event in a bounded range. Deduplicate downstream writes by address and height. Manual tests and runs with the option off ignore the saved positions. Changing the node URL, event or **From Height** starts a separate range. Checkpoints created by the earlier pre-release implementation are ignored because they may include unsuccessful runs.

## Example workflows

The [`examples`](./examples) directory contains importable workflows:

- [`read-account.json`](./examples/read-account.json) reads a public account without wallet material.
- [`send-transaction.json`](./examples/send-transaction.json) sends Atto from a manual trigger.
- [`incoming-to-receive.json`](./examples/incoming-to-receive.json) receives an incoming receivable.
- [`ping-pong-receivable.json`](./examples/ping-pong-receivable.json) receives a payment and sends the same raw amount back.
- [`receivable-trigger.json`](./examples/receivable-trigger.json) starts a workflow when a receivable appears.

Attach your **Atto API** credential after importing a workflow. Replace placeholder addresses before running a transaction operation.

<p align="center">
  <img src="https://raw.githubusercontent.com/attocash/integrations-n8n/main/docs/images/receivable-workflow.png" alt="An n8n workflow that receives an Atto receivable" width="900">
</p>

The screenshot shows `incoming-to-receive.json`: the trigger passes a receivable to **Receivable > Receive**, which signs and publishes a transaction.

## Security

Store wallet material in n8n credentials when working with real funds. The node also accepts wallet material as password-type node parameters for local derivation and controlled testing, but your n8n instance may retain node parameters in workflow or execution records.

The node does not log or return wallet secrets, seeds, private keys, or API keys. Review n8n execution-data retention and access controls before using signing operations in production.

## Compatibility

| Component | Requirement |
| --- | --- |
| n8n node metadata | Nodes API v1 |
| Node.js for self-hosted n8n and development | 22.22.0 or newer |
| Package manager for manual installation and development | npm |
| Container integration tests | Docker or a local Podman socket |

For self-hosting, use a current official n8n container image or provide Node.js 22.22.0 or newer in your custom installation.

## Development

Install dependencies and run the checks:

```bash
npm ci --ignore-scripts
npm run build
npm run lint
npm test
```

`npm test` runs the integration, smoke, trigger, and unit test files in sequence. The integration file records a skip when neither Docker nor a local Podman socket is available. Require the container path with:

```bash
ATTO_TEST_INTEGRATION=1 npm run test:integration
```

Start the n8n development environment with:

```bash
npm run dev
```

### Install from a checkout

If you have shell access inside an n8n container:

```bash
cd /tmp
git clone https://github.com/attocash/integrations-n8n.git
cd integrations-n8n
npm run install:n8n
```

The installer builds, validates, packs, and installs the generated tarball. It uses these locations in order:

1. `N8N_NODES_DIR`, when set.
2. `${N8N_USER_FOLDER}/.n8n/nodes`, when `N8N_USER_FOLDER` is set.
3. `${HOME}/.n8n/nodes`.

Set `RUN_TESTS=1` to run the full test suite before installation. Restart n8n when the installer finishes.

See [CONTRIBUTING.md](./CONTRIBUTING.md) for the release process and maintainer setup.

## How Commons is used

Atto Commons supplies the protocol models, address derivation, block construction, hashing, and signing.

| Package | Role in this repository | Published package |
| --- | --- | --- |
| `@attocash/commons-core` | Runtime protocol implementation | Bundled into the built protocol adapter |
| `@attocash/commons-test` | Node and Worker mocks for integration tests | Not used or installed at runtime |
| `n8n-workflow` | n8n types and runtime APIs | Provided by n8n as a peer dependency |

Network requests go through n8n's HTTP helpers. The npm package has no production dependencies; Commons Core is bundled once so n8n does not need a separate Commons installation.

## Support

- Read the operation notes in [USAGE.md](./USAGE.md).
- Open a bug or feature request in [GitHub Issues](https://github.com/attocash/integrations-n8n/issues).
- See the [n8n community-node documentation](https://docs.n8n.io/integrations/community-nodes/).

This package is available under the [MIT License](./LICENSE).
