import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { Readable } from 'node:stream';
import { setTimeout as delay } from 'node:timers/promises';

import {
	AttoAlgorithm,
	AttoMnemonic,
	AttoPrivateKey,
	toAttoIndex,
	toHex,
	toPrivateKey,
	toPublicKey,
	toSeedAsync,
} from '@attocash/commons-core';

const require = createRequire(import.meta.url);
const { NodeApiError, NodeOperationError, Workflow } = require('n8n-workflow');

import { Atto } from '../dist/nodes/Atto/Atto.node.js';
import { AttoTrigger } from '../dist/nodes/AttoTrigger/AttoTrigger.node.js';
import { attoHttpStreamRequest, attoStreamRequest, executeAttoOperation } from '../dist/nodes/Atto/operations.js';
import {
	accountModel,
	addressFromPublicKey,
	blockHash,
	createSendBlock,
	deriveAddressFromSecret,
	parseAddress,
	parseAmount,
	parseAttoJson,
	streamEventOutput,
	stringifyAttoJson,
} from '../dist/nodes/Atto/protocol.js';

test('derives the same mnemonic key and address as Atto Commons', async () => {
	const phrase = 'edge defense waste choose enrich upon flee junk siren film clown finish luggage leader kid quick brick print evidence swap drill paddle truly occur';
	const mnemonic = await AttoMnemonic.fromPhrase(phrase);
	const seed = await toSeedAsync(mnemonic);
	const expectedPrivateKey = await toPrivateKey(seed, toAttoIndex(0));
	const expectedPublicKey = await toPublicKey(expectedPrivateKey);
	const expectedAddress = addressFromPublicKey(expectedPublicKey.toString());

	const result = await deriveAddressFromSecret({
		secretSource: 'node',
		walletSecretType: 'mnemonic',
		walletSecret: phrase,
		keyIndex: 0,
	});

	assert.equal(result.signer.publicKey.toString(), expectedPublicKey.toString());
	assert.equal(result.publicKey, expectedPublicKey.toString());
	assert.equal(result.value, expectedAddress.value);
	assert.equal(parseAddress(result.value).publicKey, result.publicKey);
	assert.equal('privateKey' in result, false);
});

test('derives a private-key address without returning the secret', async () => {
	const privateKey = AttoPrivateKey.Companion.generate();
	const privateKeyHex = toHex(privateKey.value);
	const result = await executeAttoOperation(
		undefined,
		'deriveAddress',
		{
			secretSource: 'node',
			walletSecretType: 'privateKey',
			walletSecret: privateKeyHex,
		},
	);

	assert.equal(result.secretType, 'privateKey');
	assert.match(result.address, /^atto:\/\//);
	assert.equal(result.publicKey, (await toPublicKey(privateKey)).toString());
	assert.doesNotMatch(JSON.stringify(result), new RegExp(privateKeyHex));
});

function exampleBlocks() {
	const common = {
		network: 'LOCAL',
		version: 0,
		algorithm: 'V1',
		publicKey: '9979705D9F9588F46667697329947688E5FFC4DF36F5D0C6A4E29D023E7BF2CE',
		balance: '12000000000',
		timestamp: 1705517157478,
	};
	const previous = '0AF0F63BFE4DBC588F95FC3B154DE848AA9A5DD5604BAC99AE9E21C5EA8B4F64';
	const otherPublicKey = '0C400961629D759176F009249A33899440900ABCE275F6C5C01C6F7F37A2C59A';
	return [
		{
			...common,
			type: 'OPEN',
			sendHashAlgorithm: 'V1',
			sendHash: previous,
			representativeAlgorithm: 'V1',
			representativePublicKey: otherPublicKey,
		},
		{
			...common,
			type: 'RECEIVE',
			height: '2',
			previous,
			sendHashAlgorithm: 'V1',
			sendHash: previous,
		},
		{
			...common,
			type: 'SEND',
			height: '2',
			previous,
			receiverAlgorithm: 'V1',
			receiverPublicKey: otherPublicKey,
			amount: '1000000000',
		},
		{
			...common,
			type: 'CHANGE',
			height: '2',
			previous,
			representativeAlgorithm: 'V1',
			representativePublicKey: otherPublicKey,
		},
	];
}

test('serializes every Atto block type with hashes matching Atto Commons', () => {
	const expectedHashes = [
		'0ECEF1E379CB300961966CF96DA4C95BD3AADEEED7DA109160BD3951695A37F0',
		'729C468816C5570A9C4D51150E24EFB5F4E8C440AEB7033CC0BE3086AAF54A98',
		'B3507515BD5399EE4788AD8396C070521BF6A767227AFF71DA679695A8FCA90C',
		'D8BE2F658BAA4B2E96C19915225F2264FFE7A0E48D263DF716E4765E5B6EA339',
	];
	assert.deepEqual(exampleBlocks().map(blockHash), expectedHashes);
});

test('transaction lookups and trigger events expose payment details only for the relevant block type', async () => {
	const [open, receive, send, change] = exampleBlocks();
	// The source Send is not the previous transaction on the receiving account.
	receive.sendHash = 'AB'.repeat(32);
	for (const block of [open, receive, send, change]) {
		const hash = blockHash(block);
		const transaction = { block, signature: '00'.repeat(64), work: '00'.repeat(8) };
		const expected = {
			hash,
			address: addressFromPublicKey(block.publicKey).value,
			height: block.height ?? '1',
			...(block.sendHash ? { sendHash: block.sendHash } : {}),
			...(block.type === 'SEND' ? {
				destinationAddress: addressFromPublicKey(send.receiverPublicKey).value,
				amount: { raw: '1000000000', atto: '1' },
			} : {}),
		};
		const context = { helpers: { httpRequest: async () => JSON.stringify(transaction) } };
		const result = await executeAttoOperation(context, 'getTransactions', {
			queryMode: 'hash', hash,
		}, { nodeUrl: 'http://localhost' });
		assert.deepEqual(result, [expected]);
		assert.deepEqual(streamEventOutput('transaction', transaction), expected);
	}
});

test('a transaction stream preserves the exact Send amount and destination for each row', async () => {
	const [, , send] = exampleBlocks();
	send.balance = '9007199254740994';
	const second = {
		...send, height: '3', previous: blockHash(send), receiverPublicKey: '22'.repeat(32),
		amount: '9007199254740993', balance: '1',
	};
	const lines = [send, second].map((block) =>
		stringifyAttoJson({ block, signature: '00'.repeat(64), work: '00'.repeat(8) }),
	);
	const context = { helpers: { httpRequest: async () => Readable.from([lines.join('\n')]) } };
	const rows = await executeAttoOperation(context, 'getTransactions', {
		queryMode: 'all', maxItems: 2,
	}, { nodeUrl: 'http://localhost' });
	assert.deepEqual(rows.map((row) => row.destinationAddress), [
		addressFromPublicKey(send.receiverPublicKey).value,
		addressFromPublicKey(second.receiverPublicKey).value,
	]);
	assert.deepEqual(rows[1].amount, { raw: '9007199254740993', atto: '9007199.254740993' });
});

test('preserves protocol-sized integers while parsing API JSON', () => {
	const parsed = parseAttoJson('{"height":18446744073709551615,"balance":18000000000000000000,"timestamp":1705517157478}');
	assert.equal(parsed.height, '18446744073709551615');
	assert.equal(parsed.balance, '18000000000000000000');
	assert.equal(parsed.timestamp, 1705517157478);
});

test('returns the stable account output without a raw-output option', async () => {
	const account = {
		publicKey: '9979705D9F9588F46667697329947688E5FFC4DF36F5D0C6A4E29D023E7BF2CE',
		network: 'LOCAL',
		version: 0,
		algorithm: 'V1',
		height: '2',
		balance: '12000000000',
		lastTransactionHash: '0AF0F63BFE4DBC588F95FC3B154DE848AA9A5DD5604BAC99AE9E21C5EA8B4F64',
		lastTransactionTimestamp: 1705517157478,
		representativeAlgorithm: 'V1',
		representativePublicKey: '0C400961629D759176F009249A33899440900ABCE275F6C5C01C6F7F37A2C59A',
		serverMetadata: 'preserved',
	};
	const address = addressFromPublicKey(account.publicKey).value;
	const credentials = { nodeUrl: 'http://localhost' };
	const expected = {
		found: true,
		address,
		publicKey: account.publicKey,
		balance: { raw: '12000000000', atto: '12' },
		representativeAddress: addressFromPublicKey(account.representativePublicKey).value,
		height: '2',
		frontier: account.lastTransactionHash,
	};
	const body = JSON.stringify(account);
	for (const response of [body, { statusCode: 200, body }, { status: 200, body }, { status: null, body }, { statusCode: '', body }]) {
		const context = {
			getNode: () => ({ name: 'Atto', type: '@attocash/n8n-nodes-atto.atto', typeVersion: 1, parameters: {} }),
			helpers: { httpRequest: async () => response },
		};
		assert.deepEqual(await executeAttoOperation(context, 'getAccount', { address }, credentials), expected);
	}
});

function assertRedactedAccountError(error, message) {
	assert.ok(error instanceof NodeApiError);
	assert.match(error.message, message);
	assert.doesNotMatch(JSON.stringify({
		message: error.message,
		description: error.description,
		messages: error.messages,
		errorResponse: error.errorResponse,
	}), /fixture-body-marker/);
}

test('Account Get distinguishes an explicit 404 from an unusable successful response', async (t) => {
	const publicKey = '11'.repeat(32);
	const address = addressFromPublicKey(publicKey).value;
	const nodeUrl = 'http://localhost';
	const node = new Atto();
	const parameters = { resource: 'account', operation: 'getAccount', address };
	for (const [label, response, errorMessage, description] of [
		['explicit 404', { statusCode: 404, body: '' }],
		['empty 200', { statusCode: 200, body: '' }, /invalid JSON/],
		['whitespace 200', { statusCode: 200, body: '  \n' }, /invalid JSON/],
		['missing body 204', { statusCode: 204 }, /invalid JSON/],
		['undefined body 204', { statusCode: 204, body: undefined }, /invalid JSON/],
		['non-JSON 200', { statusCode: 200, body: 'fixture-body-marker' }, /invalid JSON/],
		['JSON null 200', { statusCode: 200, body: 'null' }, /expected an account object/],
		['JSON false 200', { statusCode: 200, body: 'false' }, /expected an account object/],
		['JSON array 200', { statusCode: 200, body: '[]' }, /expected an account object/],
		['empty JSON object 200', { statusCode: 200, body: '{}' }, /expected valid account fields/],
		['JSON error object 200', { statusCode: 200, body: '{"error":"bad account"}' }, /expected valid account fields/],
		['malformed known field 200', { statusCode: 200, body: '{"version":"fixture-body-marker"}' }, /expected valid account fields/],
		['unexpected 304', { statusCode: 304, body: '' }, /API request failed/, /HTTP 304/],
		['upstream 503', { statusCode: 503, body: '' }, /API request failed/, /HTTP 503/],
	]) {
		await t.test(label, async () => {
			const requests = [];
			const context = {
				getInputData: () => [{ json: {} }],
				getNode: () => ({ name: 'Atto', type: node.description.name, typeVersion: 1, parameters }),
				getNodeParameter: (name, _itemIndex, fallback) => parameters[name] ?? fallback,
				getCredentials: async () => ({ nodeUrl }),
				continueOnFail: () => false,
				helpers: { httpRequest: async (request) => { requests.push(request); return response; } },
			};
			if (errorMessage) {
				await assert.rejects(() => node.execute.call(context), (error) => {
					assertRedactedAccountError(error, errorMessage);
					if (description) assert.match(error.description, description);
					assert.equal(error.context.itemIndex, 0);
					return true;
				});
			} else {
				const [output] = await node.execute.call(context);
				assert.deepEqual(output, [{ json: { found: false, address }, pairedItem: { item: 0 } }]);
			}
			assert.equal(requests.length, 1);
			assert.equal(requests[0].url, `${nodeUrl}/accounts/${publicKey}`);
			assert.equal(requests[0].method, 'GET');
			assert.equal(requests[0].returnFullResponse, true);
		});
	}
});

test('operations stop at a malformed account lookup before making follow-up requests', async (t) => {
	const privateKey = AttoPrivateKey.Companion.generate();
	const publicKey = (await toPublicKey(privateKey)).toString();
	const nodeUrl = 'http://node.invalid';
	const address = addressFromPublicKey('11'.repeat(32)).value;
	for (const operation of ['sendTransaction', 'receivePending', 'changeRepresentative']) {
		await t.test(operation, async () => {
			const requests = [];
			const context = {
				getNode: () => ({ name: 'Atto', type: '@attocash/n8n-nodes-atto.atto', typeVersion: 1, parameters: {} }),
				helpers: {
					async httpRequest({ url, method }) {
						requests.push([method, url]);
						assert.equal(url, `${nodeUrl}/accounts/${publicKey}`, 'No request should follow an invalid account');
						return { statusCode: 200, body: '{"version":"fixture-body-marker"}' };
					},
				},
			};
			await assert.rejects(() => executeAttoOperation(context, operation, {
				secretSource: 'node', walletSecretType: 'privateKey', walletSecret: toHex(privateKey.value),
				destinationAddress: address, representativeAddress: address, amount: '1', amountUnit: 'ATTO',
				inputItem: { hash: 'BB'.repeat(32) },
			}, { nodeUrl }), (error) => {
				assertRedactedAccountError(error, /expected valid account fields/);
				return true;
			});
			assert.deepEqual(requests, [['GET', `${nodeUrl}/accounts/${publicKey}`]]);
		});
	}
});

test('a receive reports the representative that is actually in effect', async () => {
	const privateKey = AttoPrivateKey.Companion.generate();
	const publicKey = (await toPublicKey(privateKey)).toString();
	const oldRepresentative = addressFromPublicKey('11'.repeat(32));
	const newRepresentative = addressFromPublicKey('22'.repeat(32));
	const timestamp = 1705517157478;
	const account = {
		publicKey, network: 'LOCAL', version: 0, algorithm: 'V1', height: '2', balance: '1200',
		lastTransactionHash: 'AA'.repeat(32), lastTransactionTimestamp: timestamp,
		representativeAlgorithm: 'V1', representativePublicKey: oldRepresentative.publicKey,
	};
	const receivable = {
		hash: 'BB'.repeat(32), network: 'LOCAL', version: 0, algorithm: 'V1',
		publicKey: newRepresentative.publicKey, timestamp, receiverAlgorithm: 'V1',
		receiverPublicKey: publicKey, amount: '100',
	};
	const credentials = { nodeUrl: 'http://node.invalid', workerUrl: 'http://worker.invalid' };
	const cases = [
		{ opened: true, input: '', expected: oldRepresentative.value, blockType: 'RECEIVE' },
		{ opened: true, input: newRepresentative.value, expected: oldRepresentative.value, blockType: 'RECEIVE' },
		{ opened: false, input: newRepresentative.value, expected: newRepresentative.value, blockType: 'OPEN' },
		{ opened: false, input: '', expected: addressFromPublicKey(publicKey).value, blockType: 'OPEN' },
	];
	for (const { opened, input, expected, blockType } of cases) {
		const context = {
			helpers: {
				async httpRequest({ url, body }) {
					const { pathname } = new URL(url);
					if (pathname === `/accounts/${publicKey}`) {
						return opened ? { body: JSON.stringify(account) } : { statusCode: 404 };
					}
					if (pathname.startsWith('/instants/')) return '{"differenceMillis":0}';
					if (pathname === '/works') return JSON.stringify({ work: '00'.repeat(8) });
					if (pathname === '/transactions/stream') {
						assert.equal(JSON.parse(body).block.type, blockType);
						return Readable.from([`${body}\n`]);
					}
					throw new Error(`Unexpected request path: ${pathname}`);
				},
			},
		};
		const result = await executeAttoOperation(context, 'receivePending', {
			secretSource: 'node', walletSecretType: 'privateKey', walletSecret: toHex(privateKey.value),
			representativeAddress: input, inputItem: { receivable },
		}, credentials);
		assert.equal(result.representativeAddress, expected);
		assert.equal(result.sendHash, receivable.hash);
	}
});

test('transaction hash lookups pass the configured timeout to n8n', async () => {
	const hash = 'AB'.repeat(32);
	const publicKey = '11'.repeat(32);
	const transaction = {
		block: {
			type: 'SEND', network: 'LOCAL', version: 0, algorithm: 'V1', publicKey,
			height: '2', balance: '900', timestamp: 1705517157478, previous: hash,
			receiverAlgorithm: 'V1', receiverPublicKey: '22'.repeat(32), amount: '100',
		},
		signature: '00'.repeat(64),
		work: '00'.repeat(8),
	};
	const requests = [];
	const context = {
		helpers: {
			httpRequest: async (options) => {
				requests.push(options);
				return JSON.stringify(transaction);
			},
		},
	};
	const credentials = { nodeUrl: 'http://localhost' };
	const result = await executeAttoOperation(context, 'getTransactions', {
		queryMode: 'hash', hash, timeoutMs: 125,
	}, credentials);
	assert.equal(requests[0].url, `${credentials.nodeUrl}/transactions/${hash}`);
	assert.equal(requests[0].timeout, 125);
	assert.equal(result.length, 1);
	assert.equal(result[0].height, '2');
});

const streamEntry = {
	hash: 'AB'.repeat(32), algorithm: 'V1', publicKey: '11'.repeat(32), height: '1',
	blockType: 'OPEN', subjectAlgorithm: 'V1', subjectPublicKey: '22'.repeat(32),
	previousBalance: '0', balance: '100', timestamp: 1705517157478,
};

test('a reset during a finite read is not an empty or partial success', async (t) => {
	for (const queryMode of ['hash', 'all']) {
		await t.test(queryMode, async () => {
			const context = {
				getNode: () => ({ name: 'Atto', type: '@attocash/n8n-nodes-atto.atto', typeVersion: 1, parameters: {} }),
				helpers: {
					httpRequest: async function* ({ abortSignal }) {
						if (queryMode === 'all') yield `${JSON.stringify(streamEntry)}\n`;
						yield '{"hash":"';
						assert.equal(abortSignal.aborted, false);
						throw Object.assign(new Error('aborted'), { code: 'ECONNRESET' });
					},
				},
			};
			await assert.rejects(executeAttoOperation(context, 'getAccountEntries', {
				queryMode, hash: streamEntry.hash, maxItems: 3,
			}, { nodeUrl: 'http://localhost' }), {
				name: 'NodeApiError',
				message: /Atto API stream failed: GET \/accounts\/entries\//,
				description: /ECONNRESET/,
			});
		});
	}
});

test('a finite read stops at its deadline and keeps entries collected so far', async () => {
	let streamSignal;
	const context = {
		helpers: {
			// Model a helper that returns immediately once the response headers arrive.
			httpRequest: async function* ({ abortSignal }) {
				streamSignal = abortSignal;
				yield `${JSON.stringify(streamEntry)}\n`;
				await delay(300, undefined, { signal: abortSignal });
				yield `${JSON.stringify({ ...streamEntry, hash: 'CD'.repeat(32), height: '2' })}\n`;
			},
		},
	};
	const result = await executeAttoOperation(context, 'getAccountEntries', {
		queryMode: 'all', maxItems: 3, timeoutMs: 50,
	}, { nodeUrl: 'http://localhost' });
	assert.equal(streamSignal.aborted, true);
	assert.deepEqual(result.map((item) => item.height), ['1']);
});

test('finite reads reject timeouts above the Node timer limit before sending a request', async () => {
	const maximumTimeout = 2_147_483_647;
	const requests = [];
	const context = {
		helpers: {
			httpRequest: async function* (options) {
				requests.push(options);
			},
		},
	};
	const credentials = { nodeUrl: 'http://localhost' };

	await assert.rejects(executeAttoOperation(context, 'getAccountEntries', {
		queryMode: 'all', timeoutMs: maximumTimeout + 1,
	}, credentials), /Timeout must be at most 2147483647 milliseconds/);
	assert.equal(requests.length, 0);

	assert.deepEqual(await executeAttoOperation(context, 'getAccountEntries', {
		queryMode: 'all', timeoutMs: maximumTimeout,
	}, credentials), []);
	assert.equal(requests[0].timeout, maximumTimeout);
});

const receivableMinimumCases = [
	{ label: 'numeric raw', minAmount: 7, minAmountUnit: 'RAW', expected: '7' },
	{ label: 'numeric ATTO', minAmount: 0.125, minAmountUnit: 'ATTO', expected: '125000000' },
	{ label: 'exact raw text', minAmount: '9007199254740993', minAmountUnit: 'RAW', expected: '9007199254740993' },
	{ label: 'blank', minAmount: '', expected: '0' },
	{ label: 'whitespace', minAmount: '  ', expected: '0' },
	{ label: 'zero as raw number', minAmount: 0, minAmountUnit: 'RAW' },
	{ label: 'zero as ATTO number', minAmount: 0, minAmountUnit: 'ATTO' },
	{ label: 'zero as raw text', minAmount: '0', minAmountUnit: 'RAW' },
	{ label: 'zero as ATTO text', minAmount: '0.000000000', minAmountUnit: 'ATTO' },
];

test('Get Receivables applies numeric minimums without treating explicit zero as blank', async () => {
	const address = addressFromPublicKey('11'.repeat(32)).value;
	const node = new Atto();
	for (const { label, expected, ...minimum } of [
		...receivableMinimumCases,
		{ label: 'omitted (node default)', expected: '1' },
	]) {
		const requests = [];
		const params = {
			resource: 'receivable', operation: 'getReceivables', addressSource: 'manual', addresses: address, ...minimum,
		};
		const context = {
			getInputData: () => [{ json: {} }],
			getCredentials: async () => ({ nodeUrl: 'http://localhost' }),
			getNodeParameter: (name, _itemIndex, fallbackValue) => params[name] ?? fallbackValue,
			getNode: () => ({ name: 'Atto', type: '@attocash/n8n-nodes-atto.atto', typeVersion: 1, parameters: params }),
			continueOnFail: () => false,
			helpers: {
				httpRequest: async ({ url }) => {
					requests.push(new URL(url).searchParams.get('minAmount'));
					return Readable.from([]);
				},
			},
		};
		if (expected === undefined) {
			await assert.rejects(() => node.execute.call(context), /Minimum Amount must be a positive Atto amount/, label);
			assert.deepEqual(requests, [], label);
		} else {
			await node.execute.call(context);
			assert.deepEqual(requests, [expected], label);
		}
	}
});

test('receivable trigger routes apply numeric minimums without treating explicit zero as blank', async () => {
	const address = addressFromPublicKey('11'.repeat(32)).value;
	const otherAddress = addressFromPublicKey('22'.repeat(32)).value;
	for (const [addresses, method] of [[address, 'GET'], [`${address}\n${otherAddress}`, 'POST']]) {
		for (const { label, expected, ...minimum } of receivableMinimumCases) {
			const read = () => attoStreamRequest('receivable', {
				addressSource: 'manual', addresses, ...minimum,
			}, { nodeUrl: 'http://localhost' });
			if (expected === undefined) {
				await assert.rejects(read, /Minimum Amount must be a positive Atto amount/, label);
			} else {
				const request = attoHttpStreamRequest(await read());
				assert.equal(request.method, method, label);
				assert.equal(new URL(request.path, 'http://localhost').searchParams.get('minAmount'), expected, label);
			}
		}
	}
});

test('preserves numeric height expressions and exact text heights in reads and triggers', async () => {
	const address = addressFromPublicKey('11'.repeat(32)).value;
	const otherAddress = addressFromPublicKey('22'.repeat(32)).value;
	const credentials = { nodeUrl: 'http://localhost' };
	const toHeight = '18446744073709551615';
	const parameters = { queryMode: 'manual', addresses: address, fromHeight: 7, toHeight };
	const requests = [];
	const context = { helpers: { httpRequest: async (request) => {
		requests.push(request);
		return Readable.from([]);
	} } };

	await executeAttoOperation(context, 'getTransactions', parameters, credentials);
	assert.equal(new URL(requests[0].url).searchParams.get('fromHeight'), '7');
	assert.equal(new URL(requests[0].url).searchParams.get('toHeight'), toHeight);

	const multiAddress = { ...parameters, addresses: `${address}\n${otherAddress}`, fromHeight: toHeight };
	await executeAttoOperation(context, 'getAccountEntries', multiAddress, credentials);
	const range = { fromHeight: toHeight, toHeight };
	const search = [address, otherAddress].map((address) => ({ address, ...range }));
	assert.deepEqual(JSON.parse(requests[1].body), { search });
	const trigger = await attoStreamRequest('accountEntry', multiAddress, credentials);
	assert.deepEqual(attoHttpStreamRequest(trigger).body, { search });
});

test('manual stream address aliases use one canonical range per address', async () => {
	const first = addressFromPublicKey('11'.repeat(32));
	const second = addressFromPublicKey('22'.repeat(32));
	const credentials = { nodeUrl: 'http://localhost' };
	const aliases = `${first.value}, ${first.path.toUpperCase()}\n${second.value}\n${first.value.toUpperCase()}`;
	const params = { queryMode: 'manual', addressSource: 'manual', addresses: aliases, fromHeight: '1', toHeight: '2', maxItems: 2 };
	const expectedSearch = [first, second].map(({ value: address }) => ({ address, fromHeight: '1', toHeight: '2' }));
	for (const [operation, event, endpoint] of [
		['getTransactions', 'transaction', '/accounts/transactions/stream'],
		['getAccountEntries', 'accountEntry', '/accounts/entries/stream'],
	]) {
		const requests = [];
		const context = { helpers: { httpRequest: async (request) => {
			requests.push(request);
			return Readable.from([]);
		} } };
		await executeAttoOperation(context, operation, params, credentials);
		assert.equal(requests.length, 1);
		assert.equal(requests[0].method, 'POST');
		assert.equal(new URL(requests[0].url).pathname, endpoint);
		assert.deepEqual(JSON.parse(requests[0].body), { search: expectedSearch });
		const request = attoHttpStreamRequest(await attoStreamRequest(event, params, credentials));
		assert.equal(request.method, 'POST');
		assert.deepEqual(request.body, { search: expectedSearch });
		const single = attoHttpStreamRequest(await attoStreamRequest(event, {
			...params, addresses: [first.value, first.path.toUpperCase(), first.value],
		}, credentials));
		assert.equal(single.method, 'GET');
		assert.match(single.path, new RegExp(`^accounts/${first.publicKey}/`));
	}
	for (const event of ['account', 'receivable']) {
		const request = attoHttpStreamRequest(await attoStreamRequest(event, params, credentials));
		assert.deepEqual(request.body, { addresses: [first.value, second.value] });
	}
	await assert.rejects(() => attoStreamRequest('accountEntry', { ...params, addresses: `${first.value},invalid-address` }, credentials));
});

test('duplicate aliases cannot exhaust an account-entry read before the next account', async () => {
	const first = addressFromPublicKey('11'.repeat(32));
	const second = addressFromPublicKey('22'.repeat(32));
	const entry = { algorithm: 'V1', height: '1', blockType: 'OPEN', subjectAlgorithm: 'V1', subjectPublicKey: '33'.repeat(32), previousBalance: '0', balance: '100', timestamp: 1705517157478 };
	const context = { helpers: { httpRequest: async ({ body }) => {
		// The upstream node creates one independent history stream per requested range.
		// Model one row per range so duplicate ranges consume the finite result budget.
		const rows = JSON.parse(body).search.map(({ address }) => {
			const publicKey = parseAddress(address).publicKey;
			return `${JSON.stringify({ ...entry, publicKey, hash: publicKey })}\n`;
		});
		return Readable.from(rows);
	} } };
	const rows = await executeAttoOperation(context, 'getAccountEntries', {
		queryMode: 'manual', addresses: `${first.value}, ${first.path}\n${second.value}`, maxItems: 2, timeoutMs: 1000,
	}, { nodeUrl: 'http://localhost' });
	assert.deepEqual(rows.map(({ address }) => address), [first.value, second.value]);
});

test('aliases and out-of-range rows cannot crowd the second address out of a transaction read', async () => {
	const [, , send] = exampleBlocks();
	const first = addressFromPublicKey(send.publicKey);
	const second = addressFromPublicKey('22'.repeat(32));
	const destination = '33'.repeat(32);
	const context = { helpers: { httpRequest: async ({ body }) => {
		const blocks = JSON.parse(body).search.map(({ address }) => ({
			...send, height: '3', publicKey: parseAddress(address).publicKey,
			...(address === second.value ? { receiverPublicKey: destination, amount: '9007199254740993' } : {}),
		}));
		const lines = [send, ...blocks].map((block) =>
			stringifyAttoJson({ block, signature: '00'.repeat(64), work: '00'.repeat(8) }),
		);
		return Readable.from([lines.join('\n')]);
	} } };
	const rows = await executeAttoOperation(context, 'getTransactions', {
		queryMode: 'manual', addresses: [first.value, first.path.toUpperCase(), second.value],
		fromHeight: '3', toHeight: '3', maxItems: 2,
	}, { nodeUrl: 'http://localhost' });
	assert.deepEqual(rows.map((row) => row.height), ['3', '3']);
	assert.deepEqual(rows.map((row) => row.destinationAddress), [
		addressFromPublicKey(send.receiverPublicKey).value, addressFromPublicKey(destination).value,
	]);
	assert.equal(rows[1].amount.raw, '9007199254740993');
});

test('finite entry reads apply Max Items after filtering heights across addresses', async () => {
	const first = '11'.repeat(32);
	const second = '22'.repeat(32);
	const entry = (publicKey, height) => JSON.stringify({
		hash: 'AB'.repeat(32), algorithm: 'V1', publicKey, height,
		blockType: 'RECEIVE', subjectAlgorithm: 'V1', subjectPublicKey: '33'.repeat(32),
		previousBalance: '0', balance: '100', timestamp: 1705517157478,
	});
	const addresses = [first, second].map((key) => addressFromPublicKey(key).value);
	const lines = [entry(first, '1'), entry(first, '2'), entry(first, '4'), entry(second, '3')];
	for (const last of ['', '\n']) {
		const context = { helpers: { httpRequest: async () => Readable.from([lines.join('\n') + last]) } };
		const result = await executeAttoOperation(context, 'getAccountEntries', {
			queryMode: 'manual', addresses, fromHeight: '2', toHeight: '3', maxItems: 2,
		}, { nodeUrl: 'http://localhost' });
		assert.deepEqual(result.map(({ address, height }) => [address, height]), [[addresses[0], '2'], [addresses[1], '3']]);
	}
});

test('finite reads reject invalid rows even when the block type sounds like a timeout', async () => {
	const publicKey = '11'.repeat(32);
	const entry = {
		hash: 'AB'.repeat(32), algorithm: 'V1', publicKey, height: '2',
		blockType: 'RECEIVE', subjectAlgorithm: 'V1', subjectPublicKey: '33'.repeat(32),
		previousBalance: '0', balance: '100', timestamp: 1705517157478,
	};
	const invalid = JSON.stringify({ ...entry, height: '3', blockType: 'TIMEOUT' });
	for (const last of ['', '\n']) {
		const context = {
			getNode: () => ({ name: 'Atto', type: 'atto', typeVersion: 1, parameters: {} }),
			helpers: { httpRequest: async () => Readable.from([JSON.stringify(entry) + '\n', invalid + last]) },
		};
		await assert.rejects(executeAttoOperation(context, 'getAccountEntries', {
			queryMode: 'manual', addresses: addressFromPublicKey(publicKey).value,
			fromHeight: '2', toHeight: '3', maxItems: 2,
		}, { nodeUrl: 'http://localhost' }), /Atto API stream failed/);
	}
});

test('finite transaction reads filter the final line without LF using exact heights', async () => {
	const hash = 'AB'.repeat(32);
	const publicKey = '11'.repeat(32);
	const transaction = {
		block: {
			type: 'SEND', network: 'LOCAL', version: 0, algorithm: 'V1', publicKey,
			height: '2', balance: '900', timestamp: 1705517157478, previous: hash,
			receiverAlgorithm: 'V1', receiverPublicKey: '22'.repeat(32), amount: '100',
		},
		signature: '00'.repeat(64),
		work: '00'.repeat(8),
	};
	const height = '9007199254740992';
	const body = [height, '9007199254740993'].map((value) => JSON.stringify({
		...transaction, block: { ...transaction.block, height: value },
	})).join('\n');
	const context = { helpers: { httpRequest: async () => Readable.from([body]) } };
	const result = await executeAttoOperation(context, 'getTransactions', {
		queryMode: 'manual', addresses: addressFromPublicKey(publicKey).value, toHeight: height,
	}, { nodeUrl: 'http://localhost' });
	assert.deepEqual(result.map((item) => item.height), [height]);
});

test('preserves zero-padded exact height values in reads and triggers', async () => {
	const address = addressFromPublicKey('11'.repeat(32)).value;
	const otherAddress = addressFromPublicKey('22'.repeat(32)).value;
	const credentials = { nodeUrl: 'http://localhost' };
	const maximum = '18446744073709551615';
	const parameters = {
		queryMode: 'manual', addresses: address,
		fromHeight: '000000000000000000007', toHeight: `000${maximum}`,
	};
	const context = { helpers: { httpRequest: async (request) => {
		const query = new URL(request.url).searchParams;
		assert.equal(query.get('fromHeight'), '7');
		assert.equal(query.get('toHeight'), maximum);
		return Readable.from([]);
	} } };

	await executeAttoOperation(context, 'getTransactions', parameters, credentials);
	const trigger = await attoStreamRequest('accountEntry', {
		...parameters, addresses: `${address}\n${otherAddress}`,
	}, credentials);
	assert.deepEqual(attoHttpStreamRequest(trigger).body, {
		search: [address, otherAddress].map((address) => ({ address, fromHeight: '7', toHeight: maximum })),
	});
});

test('rejects invalid address stream heights before opening a read or a trigger', async () => {
	const address = addressFromPublicKey('11'.repeat(32)).value;
	const credentials = { nodeUrl: 'http://localhost' };
	const context = { helpers: { httpRequest: async () => assert.fail('Unexpected HTTP request') } };
	for (const [heights, message] of [
		[{ fromHeight: 0 }, /From Height/],
		[{ fromHeight: '000000000000000000000' }, /From Height/],
		[{ fromHeight: Number.MAX_SAFE_INTEGER + 1 }, /From Height/],
		[{ toHeight: '18446744073709551616' }, /To Height/],
		[{ toHeight: '00018446744073709551616' }, /To Height/],
		[{ fromHeight: '9007199254740993', toHeight: '9007199254740992' }, /To Height.*From Height/],
	]) {
		const parameters = { queryMode: 'manual', addresses: address, ...heights };
		await assert.rejects(() => executeAttoOperation(context, 'getTransactions', parameters, credentials), message);
		await assert.rejects(() => attoStreamRequest('accountEntry', parameters, credentials), message);
	}
});

test('keeps field-specific amount and send validation around Commons', () => {
	const account = {
		publicKey: '9979705D9F9588F46667697329947688E5FFC4DF36F5D0C6A4E29D023E7BF2CE',
		network: 'LOCAL',
		version: 0,
		algorithm: 'V1',
		height: '2',
		balance: '12000000000',
		lastTransactionHash: '0AF0F63BFE4DBC588F95FC3B154DE848AA9A5DD5604BAC99AE9E21C5EA8B4F64',
		lastTransactionTimestamp: 1705517157478,
		representativeAlgorithm: 'V1',
		representativePublicKey: '0C400961629D759176F009249A33899440900ABCE275F6C5C01C6F7F37A2C59A',
	};

	assert.throws(() => parseAmount('0', 'ATTO', 'Amount'), /positive Atto amount/);
	assert.throws(() => parseAmount('0.0000000001', 'ATTO', 'Amount'), /exceeds 9 decimal places/);
	assert.throws(
		() => createSendBlock(accountModel(account), addressFromPublicKey(account.publicKey), parseAmount('1', 'ATTO', 'Amount'), 1705517158478),
		/Destination Address must differ/,
	);
	assert.throws(
		() => createSendBlock(accountModel(account), addressFromPublicKey(account.representativePublicKey), parseAmount('13', 'ATTO', 'Amount'), 1705517158478),
		/Account balance 12000000000 is not enough to send 13000000000/,
	);
});

test('node execute passes resolved parameters and supports n8n defaults', async () => {
	const mnemonic = await AttoMnemonic.generate();
	const params = {
		resource: 'address',
		secretSource: 'node',
		walletSecretType: 'mnemonic',
		walletSecret: mnemonic.phrase,
		keyIndex: 0,
	};
	const requestedParameters = [];
	const node = new Atto();
	const context = {
		getInputData: () => [{ json: {} }],
		getCredentials: async () => ({}),
		getNodeParameter: (name, _itemIndex, fallbackValue) => {
			requestedParameters.push(name);
			if (name in params) return params[name];
			if (fallbackValue !== undefined) return fallbackValue;
			throw new Error(`Could not get parameter ${name}`);
		},
		getNode: () => ({ name: 'Atto', type: '@attocash/n8n-nodes-atto.atto', typeVersion: 1, parameters: params }),
		continueOnFail: () => false,
		helpers: {},
	};

	const output = await node.execute.call(context);

	assert.match(output[0][0].json.address, /^atto:\/\//);
	assert.deepEqual(output[0][0].pairedItem, { item: 0 });
	assert.deepEqual(requestedParameters, ['resource', 'operation', 'secretSource', 'walletSecretType', 'walletSecret', 'keyIndex']);
});

test('batch account lookups use the node URL resolved for each input item', async () => {
	const items = [
		{ json: { nodeUrl: 'https://first.example' } },
		{ json: { nodeUrl: 'https://second.example' } },
	];
	const publicKey = '11'.repeat(32);
	const address = addressFromPublicKey(publicKey).value;
	const params = { resource: 'account', operation: 'getAccount', address };
	const requests = [];
	const node = new Atto();
	const context = {
		getInputData: () => items,
		getNode: () => ({ name: 'Atto', type: node.description.name, typeVersion: 1, parameters: params }),
		getNodeParameter: (name, _itemIndex, fallback) => params[name] ?? fallback,
		getCredentials: async (_type, itemIndex = 0) => ({ nodeUrl: items[itemIndex].json.nodeUrl }),
		continueOnFail: () => false,
		helpers: {
			httpRequest: async ({ url }) => {
				requests.push(url);
				return { statusCode: 404, body: '' };
			},
		},
	};

	const [output] = await node.execute.call(context);
	assert.deepEqual(requests, items.map(({ json }) => `${json.nodeUrl}/accounts/${publicKey}`));
	assert.deepEqual(output.map((item) => item.pairedItem), [{ item: 0 }, { item: 1 }]);
});

test('node wraps Commons validation failures with the failing item index', async () => {
	const params = {
		resource: 'account',
		operation: 'getAccount',
		address: 'not-an-address',
	};
	const node = new Atto();
	const context = {
		getInputData: () => [{ json: {} }],
		getCredentials: async () => ({}),
		getNodeParameter: (name, _itemIndex, fallbackValue) => params[name] ?? fallbackValue,
		getNode: () => ({ name: 'Atto', type: '@attocash/n8n-nodes-atto.atto', typeVersion: 1, parameters: params }),
		continueOnFail: () => false,
		helpers: {},
	};

	await assert.rejects(
		() => node.execute.call(context),
		(error) => {
			assert.equal(error instanceof NodeOperationError, true);
			assert.equal(error.context.itemIndex, 0);
			assert.match(error.message, /invalid/);
			return true;
		},
	);
});

test('node preserves API errors and adds the failing item index', async () => {
	const publicKey = '9979705D9F9588F46667697329947688E5FFC4DF36F5D0C6A4E29D023E7BF2CE';
	const params = {
		resource: 'account',
		operation: 'getAccount',
		address: addressFromPublicKey(publicKey).value,
		simplify: true,
	};
	const nodeDescription = {
		name: 'Atto',
		type: '@attocash/n8n-nodes-atto.atto',
		typeVersion: 1,
		parameters: params,
	};
	const expectedError = new NodeApiError(nodeDescription, {
		message: 'Upstream request failed',
		statusCode: 503,
	});
	const node = new Atto();
	const context = {
		getInputData: () => [{ json: {} }],
		getCredentials: async () => ({ nodeUrl: 'http://localhost' }),
		getNodeParameter: (name, _itemIndex, fallbackValue) => params[name] ?? fallbackValue,
		getNode: () => nodeDescription,
		continueOnFail: () => false,
		helpers: {
			httpRequest: async () => {
				throw expectedError;
			},
		},
	};

	await assert.rejects(
		() => node.execute.call(context),
		(error) => {
			assert.equal(error, expectedError);
			assert.equal(error.context.itemIndex, 0);
			return true;
		},
	);
});

test('node continue-on-fail returns the original Commons message', async () => {
	const params = {
		resource: 'account',
		operation: 'getAccount',
		address: 'not-an-address',
	};
	const node = new Atto();
	const context = {
		getInputData: () => [{ json: {} }],
		getCredentials: async () => ({}),
		getNodeParameter: (name, _itemIndex, fallbackValue) => params[name] ?? fallbackValue,
		getNode: () => ({ name: 'Atto', type: '@attocash/n8n-nodes-atto.atto', typeVersion: 1, parameters: params }),
		continueOnFail: () => true,
		helpers: {},
	};

	const output = await node.execute.call(context);

	assert.match(output[0][0].json.error, /invalid/);
	assert.deepEqual(output[0][0].pairedItem, { item: 0 });
});

test('node descriptions keep triggers out of AI tools without raw-output or polling controls', () => {
	const node = new Atto();
	const trigger = new AttoTrigger();
	const simplify = node.description.properties.find((property) => property.name === 'simplify');
	const pollTimes = trigger.description.properties.find((property) => property.name === 'pollTimes');

	assert.equal(node.description.usableAsTool, true);
	assert.equal(Object.hasOwn(trigger.description, 'usableAsTool'), false);
	assert.equal(simplify, undefined);
	assert.equal(trigger.description.polling, undefined);
	assert.equal(pollTimes, undefined);
	assert.equal(typeof trigger.trigger, 'function');
});

test('stream reads evaluate only the filters selected for each input item', async () => {
	const atto = new Atto();
	const address = addressFromPublicKey('11'.repeat(32)).value;
	for (const [resource, operation, path] of [
		['transaction', 'getTransactions', '/transactions/stream'],
		['accountEntry', 'getAccountEntries', '/accounts/entries/stream'],
	]) {
		const node = {
			id: 'read', name: 'Atto', type: atto.description.name, typeVersion: 1, position: [0, 0],
			parameters: {
				resource, operation, queryMode: '={{ $json.mode }}',
				addresses: address, fromHeight: '7', hash: '={{ $("Missing").first().json.hash }}',
			},
		};
		const workflow = new Workflow({
			nodes: [node], connections: {}, active: false, nodeTypes: { getByNameAndVersion: () => atto },
		});
		const items = ['all', 'manual', 'hash'].map((mode) => ({ json: { mode } }));
		const urls = [];
		const [output] = await atto.execute.call({
			getInputData: () => items,
			getNode: () => node,
			getCredentials: async () => ({ nodeUrl: 'https://node.example' }),
			getNodeParameter: (name, index, fallback) => workflow.expression.getParameterValue(
				node.parameters[name] ?? fallback, null, 0, index, node.name, items, 'manual', {},
			),
			continueOnFail: () => true,
			helpers: {
				httpRequest: async ({ url }) => {
					urls.push(new URL(url));
					return Readable.from([]);
				},
			},
		});
		assert.equal(urls.length, 2);
		assert.equal(urls[0].pathname, path);
		assert.equal(urls[1].searchParams.get('fromHeight'), '7');
		assert.equal(output.length, 1);
		assert.deepEqual(output[0].pairedItem, { item: 2 });
		assert.match(output[0].json.error, /Referenced node doesn't exist/);
	}
});

test('a credentials-based receivable lookup ignores the manual address expression', async () => {
	const atto = new Atto();
	const params = { resource: 'receivable', operation: 'getReceivables', addressSource: 'credentials' };
	const requests = [];
	await atto.execute.call({
		getInputData: () => [{ json: {} }],
		getNode: () => ({ name: 'Atto', type: atto.description.name, typeVersion: 1, parameters: params }),
		getCredentials: async () => ({
			nodeUrl: 'https://node.example', walletMaterialType: 'mnemonic', walletSecret: (await AttoMnemonic.generate()).phrase,
		}),
		getNodeParameter: (name, _index, fallback) => {
			assert.notEqual(name, 'addresses');
			return params[name] ?? fallback;
		},
		continueOnFail: () => false,
		helpers: {
			httpRequest: async ({ body }) => {
				requests.push(JSON.parse(body));
				return Readable.from([]);
			},
		},
	});
	assert.equal(requests.length, 1);
	assert.match(requests[0].addresses[0], /^atto:\/\//);
});

test('trigger uses only the parameters of the resolved stream mode', async () => {
	const trigger = new AttoTrigger();
	const node = {
		id: 'trigger', name: 'Atto Trigger', type: trigger.description.name, typeVersion: 1,
		position: [0, 0],
		parameters: {
			event: 'transaction',
			queryMode: '={{ "all" }}',
			hash: '={{ $("Hash source").first().json.hash }}',
		},
	};
	const workflow = new Workflow({
		nodes: [node], connections: {}, active: false, nodeTypes: { getByNameAndVersion: () => trigger },
	});
	const paths = [];
	const context = {
		getCredentials: async () => ({ nodeUrl: 'https://node.example' }),
		getNodeParameter: (name, fallback) => workflow.expression.getParameterValue(
			node.parameters[name] ?? fallback, node.parameters, null, 0, 0, node.name, [], 'trigger', {},
		),
		getNode: () => node,
		helpers: {
			httpRequest: async ({ url }) => {
				paths.push(new URL(url).pathname);
				return Readable.from([]);
			},
		},
		emit: () => {},
	};

	const response = await trigger.trigger.call(context);
	await response.closeFunction();
	assert.deepEqual(paths, ['/transactions/stream']);

	node.parameters.queryMode = '={{ "hash" }}';
	await assert.rejects(() => trigger.trigger.call(context), /Referenced node doesn't exist/);
	assert.equal(paths.length, 1);
});

test('trigger startup supplies defaults for the active receivable parameters', async () => {
	const requestedParameters = [];
	const trigger = new AttoTrigger();
	const context = {
		getCredentials: async () => ({ nodeUrl: 'http://localhost' }),
		getNodeParameter: (name, fallbackValue) => {
			requestedParameters.push(name);
			if (fallbackValue !== undefined) return fallbackValue;
			throw new Error(`Could not get parameter ${name}`);
		},
		getNode: () => ({ name: 'Atto Trigger', type: '@attocash/n8n-nodes-atto.attoTrigger', typeVersion: 1, parameters: {} }),
		emit: () => {},
	};

	await assert.rejects(() => trigger.trigger.call(context), /Wallet Secret/);
	assert.deepEqual(requestedParameters, [
		'event',
		'addressSource',
		'minAmount',
		'minAmountUnit',
	]);
});

test('trigger fails startup for invalid configuration', async () => {
	const params = {
		event: 'account',
		addressSource: 'all',
	};
	const nodeDescription = {
		name: 'Atto Trigger',
		type: '@attocash/n8n-nodes-atto.attoTrigger',
		typeVersion: 1,
		parameters: params,
	};
	const trigger = new AttoTrigger();
	const context = {
		getCredentials: async () => ({ nodeUrl: 'not-a-url' }),
		getNodeParameter: (name, fallbackValue) => params[name] ?? fallbackValue,
		getNode: () => nodeDescription,
		emit: () => {},
	};

	await assert.rejects(
		() => trigger.trigger.call(context),
		(error) => {
			assert.equal(error instanceof NodeOperationError, true);
			assert.match(error.message, /valid HTTP Node Base URL/);
			return true;
		},
	);
});

test('rejects malformed addresses and mnemonic input', async () => {
	assert.throws(() => parseAddress('not-an-address'), /invalid/);
	await assert.rejects(
		() => deriveAddressFromSecret({ secretSource: 'node', walletSecretType: 'mnemonic', walletSecret: 'too short', keyIndex: 0 }),
		/24 words/,
	);
	assert.equal(AttoAlgorithm.V1.name, 'V1');
});
