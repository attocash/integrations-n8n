import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { Readable } from 'node:stream';
import { setTimeout as delay } from 'node:timers/promises';

import {
	AttoMnemonic,
} from '@attocash/commons-core';

import { AttoTrigger } from '../dist/nodes/AttoTrigger/AttoTrigger.node.js';
import {
	attoHttpStreamRequest,
	attoStreamRequest,
	startAttoEventStream,
} from '../dist/nodes/Atto/operations.js';
import {
	addressFromPublicKey,
	streamEventOutput,
} from '../dist/nodes/Atto/protocol.js';

const PUBLIC_KEY = '45B3B58C26181580EEAFC1791046D54EEC2854BF550A211E2362761077D6590C';
const OTHER_PUBLIC_KEY = '99E439410A4DDD2A3A8D0B667C7A090286B8553378CF3C7AA806C3E60B6C4CBE';
const THIRD_PUBLIC_KEY = '0C400961629D759176F009249A33899440900ABCE275F6C5C01C6F7F37A2C59A';
const HASH = '70F9406609BCB2E3E18F22BD0839C95E5540E95489DC6F24DBF6A1F7CFD83A92';
const OTHER_HASH = '0AF0F63BFE4DBC588F95FC3B154DE848AA9A5DD5604BAC99AE9E21C5EA8B4F64';

const ACCOUNT = {
	publicKey: PUBLIC_KEY,
	network: 'LOCAL',
	version: 0,
	algorithm: 'V1',
	height: '1',
	balance: '18000000000000000000',
	lastTransactionHash: HASH,
	lastTransactionTimestamp: 1705517157478,
	representativeAlgorithm: 'V1',
	representativePublicKey: OTHER_PUBLIC_KEY,
};

const RECEIVABLE = {
	network: 'LOCAL',
	hash: OTHER_HASH,
	version: 0,
	algorithm: 'V1',
	publicKey: PUBLIC_KEY,
	timestamp: 1705517157478,
	receiverAlgorithm: 'V1',
	receiverPublicKey: THIRD_PUBLIC_KEY,
	amount: '18000000000000000000',
};

const ACCOUNT_ENTRY = {
	hash: OTHER_HASH,
	algorithm: 'V1',
	publicKey: PUBLIC_KEY,
	height: '1',
	blockType: 'RECEIVE',
	subjectAlgorithm: 'V1',
	subjectPublicKey: THIRD_PUBLIC_KEY,
	previousBalance: '0',
	balance: '100',
	timestamp: 1704616009211,
};

const TRANSACTION = {
	block: {
		network: 'LOCAL',
		version: 0,
		algorithm: 'V1',
		publicKey: PUBLIC_KEY,
		type: 'SEND',
		height: '2',
		balance: '12000000000',
		timestamp: 1705517157478,
		previous: HASH,
		receiverAlgorithm: 'V1',
		receiverPublicKey: THIRD_PUBLIC_KEY,
		amount: '1000000000',
	},
	signature: '00'.repeat(64),
	work: '00'.repeat(8),
};

function model(value) {
	return {
		toJson: () => JSON.stringify(value),
	};
}

function requestView(request) {
	return {
		event: request.event,
		route: request.route,
		addresses: request.addresses?.map((address) => address.value),
		hash: request.hash,
		fromHeight: request.fromHeight,
		toHeight: request.toHeight,
		minAmount: request.minAmount,
	};
}

test('selects every trigger stream route and preserves filter parameters', async () => {
	const mnemonic = await AttoMnemonic.generate();
	const credentials = {
		nodeUrl: 'http://localhost:8080',
		walletMaterialType: 'mnemonic',
		walletSecret: mnemonic.phrase,
		keyIndex: 0,
	};
	const address = addressFromPublicKey(PUBLIC_KEY).value;
	const otherAddress = addressFromPublicKey(OTHER_PUBLIC_KEY).value;
	const manualAddresses = `${address}\n${otherAddress}`;

	assert.deepEqual(
		requestView(await attoStreamRequest('account', { addressSource: 'all' }, credentials)),
		{
			event: 'account',
			route: 'all',
			addresses: undefined,
			hash: undefined,
			fromHeight: undefined,
			toHeight: undefined,
			minAmount: undefined,
		},
	);

	const accountCredentials = requestView(
		await attoStreamRequest('account', { addressSource: 'credentials' }, credentials),
	);
	assert.equal(accountCredentials.route, 'publicKey');
	assert.equal(accountCredentials.addresses.length, 1);

	assert.deepEqual(
		requestView(
			await attoStreamRequest(
				'account',
				{ addressSource: 'manual', addresses: manualAddresses },
				credentials,
			),
		),
		{
			event: 'account',
			route: 'addresses',
			addresses: [address, otherAddress],
			hash: undefined,
			fromHeight: undefined,
			toHeight: undefined,
			minAmount: undefined,
		},
	);

	const receivableCredentials = requestView(
		await attoStreamRequest(
			'receivable',
			{ addressSource: 'credentials', minAmount: '2', minAmountUnit: 'ATTO' },
			credentials,
		),
	);
	assert.equal(receivableCredentials.route, 'publicKey');
	assert.equal(receivableCredentials.addresses.length, 1);
	assert.equal(receivableCredentials.minAmount, '2000000000');

	assert.deepEqual(
		requestView(
			await attoStreamRequest(
				'receivable',
				{
					addressSource: 'manual',
					addresses: manualAddresses,
					minAmount: '7',
					minAmountUnit: 'RAW',
				},
				credentials,
			),
		),
		{
			event: 'receivable',
			route: 'addresses',
			addresses: [address, otherAddress],
			hash: undefined,
			fromHeight: undefined,
			toHeight: undefined,
			minAmount: '7',
		},
	);

	for (const event of ['transaction', 'accountEntry']) {
		assert.deepEqual(
			requestView(await attoStreamRequest(event, { queryMode: 'all' }, credentials)),
			{
				event,
				route: 'all',
				addresses: undefined,
				hash: undefined,
				fromHeight: undefined,
				toHeight: undefined,
				minAmount: undefined,
			},
		);

		assert.deepEqual(
			requestView(
				await attoStreamRequest(event, { queryMode: 'hash', hash: HASH }, credentials),
			),
			{
				event,
				route: 'hash',
				addresses: undefined,
				hash: HASH,
				fromHeight: undefined,
				toHeight: undefined,
				minAmount: undefined,
			},
		);

		const credentialsRequest = requestView(
			await attoStreamRequest(
				event,
				{ queryMode: 'credentials', fromHeight: '2', toHeight: '9' },
				credentials,
			),
		);
		assert.equal(credentialsRequest.route, 'publicKey');
		assert.equal(credentialsRequest.addresses.length, 1);
		assert.equal(credentialsRequest.fromHeight, '2');
		assert.equal(credentialsRequest.toHeight, '9');

		assert.deepEqual(
			requestView(
				await attoStreamRequest(
					event,
					{
						queryMode: 'manual',
						addresses: manualAddresses,
						fromHeight: '3',
						toHeight: '11',
					},
					credentials,
				),
			),
			{
				event,
				route: 'addresses',
				addresses: [address, otherAddress],
				hash: undefined,
				fromHeight: '3',
				toHeight: '11',
				minAmount: undefined,
			},
		);
	}
});

test('maps every trigger route to the Commons NDJSON endpoint contract', () => {
	const address = addressFromPublicKey(PUBLIC_KEY);
	const otherAddress = addressFromPublicKey(OTHER_PUBLIC_KEY);
	const addresses = [address, otherAddress];

	assert.deepEqual(
		attoHttpStreamRequest({ event: 'account', route: 'all' }),
		{ method: 'GET', path: 'accounts/stream' },
	);
	assert.deepEqual(
		attoHttpStreamRequest({ event: 'account', route: 'publicKey', addresses: [address] }),
		{ method: 'GET', path: `accounts/${PUBLIC_KEY}/stream` },
	);
	assert.deepEqual(
		attoHttpStreamRequest({ event: 'account', route: 'addresses', addresses }),
		{
			method: 'POST',
			path: 'accounts/stream',
			body: { addresses: addresses.map((item) => item.value) },
		},
	);

	assert.deepEqual(
		attoHttpStreamRequest({
			event: 'receivable',
			route: 'publicKey',
			addresses: [address],
			minAmount: '7',
		}),
		{
			method: 'GET',
			path: `accounts/${PUBLIC_KEY}/receivables/stream?minAmount=7`,
		},
	);
	assert.deepEqual(
		attoHttpStreamRequest({
			event: 'receivable',
			route: 'addresses',
			addresses,
			minAmount: '7',
		}),
		{
			method: 'POST',
			path: 'accounts/receivables/stream?minAmount=7',
			body: { addresses: addresses.map((item) => item.value) },
		},
	);

	for (const [event, allPath, hashPath, addressSuffix, multiPath] of [
		[
			'transaction',
			'transactions/stream',
			`transactions/${HASH}/stream`,
			'transactions',
			'accounts/transactions/stream',
		],
		[
			'accountEntry',
			'accounts/entries/stream',
			`accounts/entries/${HASH}/stream`,
			'entries',
			'accounts/entries/stream',
		],
	]) {
		assert.deepEqual(
			attoHttpStreamRequest({ event, route: 'all' }),
			{ method: 'GET', path: allPath },
		);
		assert.deepEqual(
			attoHttpStreamRequest({ event, route: 'hash', hash: HASH }),
			{ method: 'GET', path: hashPath },
		);
		assert.deepEqual(
			attoHttpStreamRequest({
				event,
				route: 'publicKey',
				addresses: [address],
				fromHeight: '2',
				toHeight: '9',
			}),
			{
				method: 'GET',
				path: `accounts/${PUBLIC_KEY}/${addressSuffix}/stream?fromHeight=2&toHeight=9`,
			},
		);
		assert.deepEqual(
			attoHttpStreamRequest({
				event,
				route: 'addresses',
				addresses,
				fromHeight: '3',
				toHeight: '11',
			}),
			{
				method: 'POST',
				path: multiPath,
				body: {
					search: addresses.map((item) => ({
						address: item.value,
						fromHeight: '3',
						toHeight: '11',
					})),
				},
			},
		);
	}
});

test('converts every Commons stream model to the stable n8n output shape', () => {
	const account = streamEventOutput('account', model(ACCOUNT));
	const receivable = streamEventOutput('receivable', model(RECEIVABLE));
	const transaction = streamEventOutput('transaction', model(TRANSACTION));
	const accountEntry = streamEventOutput('accountEntry', model(ACCOUNT_ENTRY));

	assert.deepEqual(account, {
		found: true,
		address: addressFromPublicKey(PUBLIC_KEY).value,
		publicKey: PUBLIC_KEY,
		balance: { raw: '18000000000000000000', atto: '18000000000' },
		representativeAddress: addressFromPublicKey(OTHER_PUBLIC_KEY).value,
		height: '1',
		frontier: HASH,
	});
	assert.deepEqual(receivable, {
		hash: OTHER_HASH,
		address: addressFromPublicKey(THIRD_PUBLIC_KEY).value,
		fromAddress: addressFromPublicKey(PUBLIC_KEY).value,
		amount: { raw: '18000000000000000000', atto: '18000000000' },
	});
	assert.deepEqual(Object.keys(transaction).sort(), ['address', 'amount', 'destinationAddress', 'hash', 'height']);
	assert.equal(transaction.address, addressFromPublicKey(PUBLIC_KEY).value);
	assert.equal(transaction.destinationAddress, addressFromPublicKey(THIRD_PUBLIC_KEY).value);
	assert.deepEqual(transaction.amount, { raw: '1000000000', atto: '1' });
	assert.equal(transaction.height, '2');
	assert.deepEqual(accountEntry, {
		hash: OTHER_HASH,
		address: addressFromPublicKey(PUBLIC_KEY).value,
		subjectAddress: addressFromPublicKey(THIRD_PUBLIC_KEY).value,
		height: '1',
		blockType: 'RECEIVE',
		previousBalance: { raw: '0', atto: '0' },
		balance: { raw: '100', atto: '0.0000001' },
	});
});

function fakeRuntime({ connectionFailures = 0 } = {}) {
	const subscriptions = [];
	const timers = [];
	const clearedTimers = [];
	let attempts = 0;

	function subscription(request, signal) {
		const values = [];
		const waiters = [];
		let ended = false;
		let failure;

		const settle = () => {
			while (waiters.length > 0 && (values.length > 0 || ended)) {
				const waiter = waiters.shift();
				if (values.length > 0) {
					waiter.resolve({ value: values.shift(), done: false });
				} else if (failure) {
					waiter.reject(failure);
				} else {
					waiter.resolve({ value: undefined, done: true });
				}
			}
		};
		const result = {
			request,
			signal,
			emit(...items) {
				if (ended) return;
				values.push(items.map((item) => `${JSON.stringify(item)}\n`).join(''));
				settle();
			},
			close(error) {
				if (ended) return;
				ended = true;
				failure = error;
				settle();
			},
			iterable: {
				[Symbol.asyncIterator]() {
					return this;
				},
				next() {
					if (values.length > 0) return Promise.resolve({ value: values.shift(), done: false });
					if (ended) {
						return failure
							? Promise.reject(failure)
							: Promise.resolve({ value: undefined, done: true });
					}
					return new Promise((resolve, reject) => waiters.push({ resolve, reject }));
				},
			},
		};
		signal.addEventListener('abort', () => result.close(), { once: true });
		return result;
	}

	return {
		runtime: {
			async open(_context, _credentials, request, signal) {
				attempts++;
				if (attempts <= connectionFailures) throw new Error('connection failed');
				const result = subscription(request, signal);
				subscriptions.push(result);
				return result.iterable;
			},
			setTimeout(callback, delayMs) {
				const timer = { callback, delayMs, cleared: false };
				timers.push(timer);
				return timer;
			},
			clearTimeout(timer) {
				timer.cleared = true;
				clearedTimers.push(timer);
			},
		},
		subscriptions,
		timers,
		clearedTimers,
			get attempts() {
				return attempts;
			},
			runNextTimer() {
				const timer = timers.find((candidate) => !candidate.cleared && !candidate.ran);
				assert.ok(timer, 'expected a pending reconnect timer');
			timer.ran = true;
			timer.callback();
			return timer;
		},
	};
}

test('retries normal and erroneous closures with capped backoff, resets on events, and never overlaps subscriptions', async () => {
	const fake = fakeRuntime();
	const output = [];
	const stream = await startAttoEventStream(
		{},
		'account',
		{ addressSource: 'all' },
		{ nodeUrl: 'http://localhost' },
		(item) => output.push(item),
		fake.runtime,
	);

	assert.equal(fake.subscriptions.length, 1);
	fake.subscriptions[0].close();
	fake.subscriptions[0].close(new Error('duplicate close'));
	await delay(0);
	assert.deepEqual(fake.timers.map((timer) => timer.delayMs), [1000]);

	for (const expectedDelay of [2000, 4000, 8000, 16000, 30000, 30000]) {
		fake.runNextTimer();
		await delay(0);
		const current = fake.subscriptions.at(-1);
		current.close(new Error('stream closed'));
		await delay(0);
		assert.equal(fake.timers.at(-1).delayMs, expectedDelay);
	}

	fake.runNextTimer();
	await delay(0);
	const current = fake.subscriptions.at(-1);
	current.emit(ACCOUNT);
	await delay(0);
	assert.equal(output.length, 1);
	current.close();
	await delay(0);
	assert.equal(fake.timers.at(-1).delayMs, 1000);

	fake.runNextTimer();
	await delay(0);
	const active = fake.subscriptions.at(-1);
	await stream.close();
	assert.equal(active.signal.aborted, true);
});

for (const [event, item] of [['transaction', TRANSACTION], ['accountEntry', ACCOUNT_ENTRY]]) {
	test(`retries an empty ${event} hash stream and completes after one matching event`, async () => {
		const fake = fakeRuntime();
		const hash = streamEventOutput(event, model(item)).hash;
		const output = [];
		const stream = await startAttoEventStream(
			{}, event, { queryMode: 'hash', hash }, { nodeUrl: 'http://localhost' },
			(result) => output.push(result.hash), fake.runtime,
		);
		try {
			fake.subscriptions[0].close();
			await delay(0);
			fake.runNextTimer();
			await delay(0);
			const current = fake.subscriptions[1];
			current.emit(item);
			current.close();
			await delay(0);
			assert.deepEqual(output, [hash]);
			assert.equal(fake.timers.length, 1);
			assert.equal(current.signal.aborted, true);
		} finally {
			await stream.close();
		}
	});
}

test('a hash trigger completes only after delivering the requested entry', async () => {
	const fake = fakeRuntime();
	const output = [];
	let attempts = 0;
	const stream = await startAttoEventStream(
		{}, 'accountEntry', { queryMode: 'hash', hash: OTHER_HASH }, { nodeUrl: 'http://localhost' },
		(result) => {
			if (++attempts === 1) throw new Error('delivery failed');
			output.push(result.hash);
		}, fake.runtime,
	);
	try {
		fake.subscriptions[0].emit({ ...ACCOUNT_ENTRY, hash: HASH }, ACCOUNT_ENTRY);
		await delay(0);
		fake.runNextTimer();
		await delay(0);
		fake.subscriptions[1].emit({ ...ACCOUNT_ENTRY, hash: HASH }, ACCOUNT_ENTRY, ACCOUNT_ENTRY);
		await delay(0);
		assert.deepEqual(output, [OTHER_HASH]);
		assert.equal(attempts, 2);
		assert.equal(fake.timers.length, 1);
	} finally {
		await stream.close();
	}
});

test('opted-in account-entry triggers resume independently after reactivation', async () => {
	const addresses = [PUBLIC_KEY, OTHER_PUBLIC_KEY].map((key) => addressFromPublicKey(key).value);
	let saved = {};
	const emitted = [];
	async function activate() {
		const fake = fakeRuntime();
		const stream = await startAttoEventStream(
			{ getWorkflowStaticData: () => saved, getMode: () => 'trigger' },
			'accountEntry',
			{ queryMode: 'manual', addresses: addresses.join(','), resumeOnActivation: true },
			{ nodeUrl: 'http://localhost' },
			(item, completed) => {
				emitted.push(item.height);
				queueMicrotask(() => completed(true));
			},
			fake.runtime,
		);
		return { stream, subscription: fake.subscriptions[0] };
	}
	const first = await activate();
	try {
		first.subscription.emit(ACCOUNT_ENTRY);
		first.subscription.emit({ ...ACCOUNT_ENTRY, publicKey: OTHER_PUBLIC_KEY, height: '3' });
		await delay(0);
	} finally {
		await first.stream.close();
	}
	saved = JSON.parse(JSON.stringify(saved));
	const second = await activate();
	try {
		second.subscription.emit(ACCOUNT_ENTRY);
		second.subscription.emit({ ...ACCOUNT_ENTRY, height: '2' });
		await delay(0);
		assert.deepEqual(emitted, ['1', '3', '2']);
		assert.deepEqual(second.subscription.request.body.search, [
			{ address: addresses[0], fromHeight: '2' },
			{ address: addresses[1], fromHeight: '4' },
		]);
	} finally {
		await second.stream.close();
	}
});

test('out-of-order runs preserve each address\'s successful prefix, including across failures and close', async () => {
	const [a, b] = [PUBLIC_KEY, OTHER_PUBLIC_KEY].map((key) => addressFromPublicKey(key).value);
	const saved = {};
	const completions = new Map();
	const fake = fakeRuntime();
	const stream = await startAttoEventStream(
		{ getWorkflowStaticData: () => saved, getMode: () => 'trigger' }, 'accountEntry',
		{ queryMode: 'manual', addresses: [a, b].join(','), resumeOnActivation: true },
		{ nodeUrl: 'http://localhost' },
		(item, completed) => completions.set(item.address + item.height, completed), fake.runtime,
	);
	try {
		for (const height of ['1', '2', '3', '4']) fake.subscriptions[0].emit({ ...ACCOUNT_ENTRY, height });
		fake.subscriptions[0].emit({ ...ACCOUNT_ENTRY, publicKey: OTHER_PUBLIC_KEY, height: '1' });
		await delay(0);
		completions.get(a + '2')(true);
		assert.equal(saved.attoCursor, undefined);
		completions.get(b + '1')(true);
		assert.deepEqual(saved.attoCursor.heights, { [b]: '1' });
		completions.get(a + '1')(true);
		assert.deepEqual(saved.attoCursor.heights, { [b]: '1', [a]: '2' });
		completions.get(a + '3')(false);
		completions.get(a + '4')(true);
		assert.equal(saved.attoCursor.heights[a], '2');
		fake.subscriptions[0].emit({ ...ACCOUNT_ENTRY, publicKey: OTHER_PUBLIC_KEY, height: '2' });
		await delay(0);
	} finally {
		await stream.close();
	}
	completions.get(b + '2')(true);
	assert.equal(saved.attoCursor.heights[b], '1');
});

test('production emissions flush only earlier successes; manual runs and new ranges start independently', async () => {
	const { Workflow } = createRequire(import.meta.url)('n8n-workflow');
	const trigger = new AttoTrigger();
	const address = addressFromPublicKey(PUBLIC_KEY).value;
	const node = {
		name: 'Atto Trigger',
		type: '@attocash/n8n-nodes-atto.attoTrigger',
		typeVersion: 1,
		parameters: {},
	};
	let stored = {};
	const height = '9007199254740993';
	async function activate({ mode = 'trigger', nodeUrl = 'https://node.example', ...extra } = {}) {
		const workflow = new Workflow({
			nodes: [node], connections: {}, active: true, staticData: JSON.parse(JSON.stringify(stored)),
			nodeTypes: { getByNameAndVersion: () => trigger },
		});
		const parameters = {
			event: 'accountEntry', queryMode: 'manual', addresses: address, resumeOnActivation: true, ...extra,
		};
		let from;
		const stream = await trigger.trigger.call({
			getNode: () => node,
			getMode: () => mode,
			getCredentials: async () => ({ nodeUrl }),
			getNodeParameter: (name, fallback) => parameters[name] ?? fallback,
			getWorkflowStaticData: (type) => workflow.getStaticData(type, node),
			helpers: {
				httpRequest: async ({ url }) => {
					from = new URL(url).searchParams.get('fromHeight');
					const next = (BigInt(height) + 1n).toString();
					async function* entries() {
						yield JSON.stringify({ ...ACCOUNT_ENTRY, height }) + '\n';
						await delay(0);
						yield JSON.stringify({ ...ACCOUNT_ENTRY, height: next }) + '\n';
					}
					return Readable.from(entries());
				},
				createDeferredPromise() {
					let resolve;
					const promise = new Promise((done) => { resolve = done; });
					return { promise, resolve };
				},
			},
			emit(_items, _response, done) {
				stored = JSON.parse(JSON.stringify(workflow.staticData));
				done?.resolve({ status: 'success' });
			},
		});
		await delay(20);
		await stream.closeFunction();
		return from;
	}
	assert.equal(await activate(), '1');
	assert.equal(await activate(), '9007199254740994');
	assert.equal(await activate({ toHeight: height }), undefined);
	const checkpoint = stored;
	assert.equal(await activate({ mode: 'manual' }), '1');
	assert.equal(await activate({ resumeOnActivation: false }), '1');
	assert.deepEqual(stored, checkpoint);
	assert.equal(await activate({ fromHeight: '10' }), '10');
	assert.equal(await activate({ nodeUrl: 'https://other.example', fromHeight: '10' }), '10');
});

const UPGRADE_HEIGHT = '9007199254740993';
const UPGRADE_NEXT = '9007199254740994';
const UPGRADE_LAST = '9007199254740995';
const UPGRADE_URL = 'https://node.example';

async function activateUpgradeTrigger({ addresses, staticData = {}, entries = [], failedHeight, waitForReconnect = false }) {
	const { Workflow } = createRequire(import.meta.url)('n8n-workflow');
	const trigger = new AttoTrigger();
	const parameters = {
		event: 'accountEntry', queryMode: 'manual', addresses,
		fromHeight: UPGRADE_HEIGHT, toHeight: UPGRADE_LAST, resumeOnActivation: true,
	};
	const node = {
		name: 'Atto Trigger', type: '@attocash/n8n-nodes-atto.attoTrigger', typeVersion: 1, parameters,
	};
	const workflow = new Workflow({
		nodes: [node], connections: {}, active: true, staticData: JSON.parse(JSON.stringify(staticData)),
		nodeTypes: { getByNameAndVersion: () => trigger },
	});
	const requests = [];
	const emitted = [];
	let resolveDrained;
	const drained = new Promise((resolve) => { resolveDrained = resolve; });
	const stream = await trigger.trigger.call({
		getCredentials: async () => ({ nodeUrl: UPGRADE_URL }),
		getNodeParameter: (name, fallback) => parameters[name] ?? fallback,
		getNode: () => node,
		getMode: () => 'trigger',
		getWorkflowStaticData: (type) => workflow.getStaticData(type, node),
		helpers: {
			httpRequest: async ({ method, url, body }) => {
				requests.push({ method, url, body: body === undefined ? undefined : JSON.parse(body) });
				return (async function* () {
					try {
						for (const entry of entries) yield `${JSON.stringify(entry)}\n`;
					} finally {
						resolveDrained();
					}
				})();
			},
			createDeferredPromise() {
				let resolve;
				const promise = new Promise((done) => { resolve = done; });
				return { promise, resolve };
			},
		},
		emit([[{ json }]], _response, done) {
			emitted.push({ address: json.address, height: json.height, tracked: Boolean(done) });
			done?.resolve({ status: json.height === failedHeight ? 'error' : 'success' });
		},
	});
	try {
		if (requests.length) await drained;
		// Allow deferred workflow completions and the connection's finally block to settle.
		await delay(waitForReconnect ? 1100 : 0);
		return { requests, emitted, staticData: JSON.parse(JSON.stringify(workflow.staticData)) };
	} finally {
		await stream.closeFunction();
	}
}

// Captured from AttoTrigger.trigger at release 0b4465824e22708a1e4e8ed366b5c6f3d9f34415:
// one POST containing three aliases of the same address, with the first workflow
// run successful and the next failed, then a JSON round trip of Workflow.staticData.
const LEGACY_UPGRADE_STATIC_DATA = {
	'node:Atto Trigger': {
		attoCursor: {
			scope: 'f51b64a42131dc3d814622498e90ecd6d1482f4d14999af8b25b635763c72828',
			heights: {
				'atto://abc3hnmmeymblahov7axsecg2vhoykcux5kquii6enrhmedx2zmqzgttv633e': UPGRADE_HEIGHT,
			},
		},
	},
};

test('deduplicated manual aliases resume a legacy POST cursor through GET', { timeout: 5000 }, async () => {
	const first = addressFromPublicKey(PUBLIC_KEY);
	const addresses = `${first.value}, ${first.path.toUpperCase()}\n${first.value.toUpperCase()}`;
	const resumed = await activateUpgradeTrigger({
		addresses, staticData: LEGACY_UPGRADE_STATIC_DATA, waitForReconnect: true,
		entries: [UPGRADE_HEIGHT, UPGRADE_NEXT, UPGRADE_NEXT, UPGRADE_LAST, UPGRADE_LAST]
			.map((height) => ({ ...ACCOUNT_ENTRY, height })),
	});
	assert.deepEqual(resumed.requests, [{
		method: 'GET', url: `${UPGRADE_URL}/accounts/${PUBLIC_KEY}/entries/stream?fromHeight=${UPGRADE_NEXT}&toHeight=${UPGRADE_LAST}`,
		body: undefined,
	}]);
	assert.deepEqual(resumed.emitted, [UPGRADE_NEXT, UPGRADE_LAST].map((height) => ({
		address: first.value, height, tracked: true,
	})));
	const cursor = resumed.staticData['node:Atto Trigger'].attoCursor;
	assert.equal(cursor.scope, LEGACY_UPGRADE_STATIC_DATA['node:Atto Trigger'].attoCursor.scope);
	assert.deepEqual(cursor.heights, { [first.value]: UPGRADE_LAST });
	const completed = await activateUpgradeTrigger({ addresses, staticData: resumed.staticData });
	assert.deepEqual(completed.requests, []);
	assert.deepEqual(completed.emitted, []);
	assert.deepEqual(completed.staticData, resumed.staticData);
});

test('deduplicated manual aliases retain independent POST resume ranges for distinct accounts', { timeout: 5000 }, async () => {
	const first = addressFromPublicKey(PUBLIC_KEY);
	const second = addressFromPublicKey(OTHER_PUBLIC_KEY);
	const addresses = `${first.value}, ${first.path.toUpperCase()}\n${second.value}\n${second.path.toUpperCase()}`;
	const resumed = await activateUpgradeTrigger({ addresses, staticData: LEGACY_UPGRADE_STATIC_DATA });
	assert.deepEqual(resumed.requests, [{
		method: 'POST', url: `${UPGRADE_URL}/accounts/entries/stream`, body: { search: [
			{ address: first.value, fromHeight: UPGRADE_NEXT, toHeight: UPGRADE_LAST },
			{ address: second.value, fromHeight: UPGRADE_HEIGHT, toHeight: UPGRADE_LAST },
		] },
	}]);
	assert.deepEqual(resumed.staticData, LEGACY_UPGRADE_STATIC_DATA);
});

test('a synchronous emission failure leaves the transaction eligible for retry', async () => {
	const fake = fakeRuntime();
	const address = addressFromPublicKey(PUBLIC_KEY).value;
	const saved = {};
	let attempts = 0;
	const stream = await startAttoEventStream(
		{ getWorkflowStaticData: () => saved, getMode: () => 'trigger' },
		'transaction',
		{ queryMode: 'manual', addresses: address, resumeOnActivation: true },
		{ nodeUrl: 'http://localhost' },
		(_item, completed) => {
			if (++attempts === 1) throw new Error('emit failed');
			queueMicrotask(() => completed(true));
		},
		fake.runtime,
	);
	try {
		fake.subscriptions[0].emit(TRANSACTION);
		await delay(0);
		assert.deepEqual(saved, {});
		fake.runNextTimer();
		await delay(0);
		fake.subscriptions[1].emit(TRANSACTION);
		await delay(0);
		assert.equal(attempts, 2);
		assert.equal(saved.attoCursor.heights[address], '2');
	} finally {
		await stream.close();
	}
});

test('resumes an account-entry trigger after its last emitted height on reconnect', async () => {
	const fake = fakeRuntime();
	const output = [];
	const stream = await startAttoEventStream(
		{},
		'accountEntry',
		{ queryMode: 'manual', addresses: addressFromPublicKey(PUBLIC_KEY).value, fromHeight: '1' },
		{ nodeUrl: 'http://localhost' },
		(item) => output.push(item),
		fake.runtime,
	);
	try {
		assert.match(fake.subscriptions[0].request.path, /fromHeight=1/);
		fake.subscriptions[0].emit(ACCOUNT_ENTRY);
		await delay(0);
		assert.equal(output.length, 1);

		fake.subscriptions[0].close();
		await delay(0);
		fake.runNextTimer();
		await delay(0);

		assert.match(fake.subscriptions[1].request.path, /fromHeight=2/);
		fake.subscriptions[1].emit(ACCOUNT_ENTRY);
		await delay(0);
		assert.equal(output.length, 1);
	} finally {
		await stream.close();
	}
});

test('resumes each manually selected account from its own last emitted height', async () => {
	const fake = fakeRuntime();
	const output = [];
	const addresses = [PUBLIC_KEY, OTHER_PUBLIC_KEY].map((key) => addressFromPublicKey(key).value);
	const stream = await startAttoEventStream(
		{},
		'accountEntry',
		{ queryMode: 'manual', addresses: addresses.join(','), fromHeight: '1' },
		{ nodeUrl: 'http://localhost' },
		(item) => output.push(item),
		fake.runtime,
	);
	try {
		fake.subscriptions[0].emit(ACCOUNT_ENTRY);
		fake.subscriptions[0].emit({ ...ACCOUNT_ENTRY, publicKey: OTHER_PUBLIC_KEY, height: '3' });
		await delay(0);
		assert.equal(output.length, 2);

		fake.subscriptions[0].close();
		await delay(0);
		fake.runNextTimer();
		await delay(0);

		assert.deepEqual(fake.subscriptions[1].request.body.search, [
			{ address: addresses[0], fromHeight: '2' },
			{ address: addresses[1], fromHeight: '4' },
		]);
	} finally {
		await stream.close();
	}
});

test('resumes a transaction trigger from the next account height', async () => {
	const fake = fakeRuntime();
	const output = [];
	const stream = await startAttoEventStream(
		{},
		'transaction',
		{ queryMode: 'manual', addresses: addressFromPublicKey(PUBLIC_KEY).value, fromHeight: '2' },
		{ nodeUrl: 'http://localhost' },
		(item) => output.push(item),
		fake.runtime,
	);
	try {
		fake.subscriptions[0].emit(TRANSACTION);
		await delay(0);
		assert.equal(output.length, 1);
		fake.subscriptions[0].close();
		await delay(0);
		fake.runNextTimer();
		await delay(0);
		assert.match(fake.subscriptions[1].request.path, /fromHeight=3/);
	} finally {
		await stream.close();
	}
});

test('stops reconnecting after the requested last account height is emitted', async () => {
	const fake = fakeRuntime();
	const stream = await startAttoEventStream(
		{},
		'accountEntry',
		{ queryMode: 'manual', addresses: addressFromPublicKey(PUBLIC_KEY).value, fromHeight: '1', toHeight: '1' },
		{ nodeUrl: 'http://localhost' },
		() => {},
		fake.runtime,
	);
	try {
		fake.subscriptions[0].emit(ACCOUNT_ENTRY);
		await delay(0);
		fake.subscriptions[0].close();
		await delay(0);
		assert.equal(fake.timers.length, 0);
	} finally {
		await stream.close();
	}
});

test('ends a bounded transaction stream at the final height without waiting for EOF', async () => {
	const fake = fakeRuntime();
	const output = [];
	const stream = await startAttoEventStream(
		{},
		'transaction',
		{ queryMode: 'manual', addresses: addressFromPublicKey(PUBLIC_KEY).value, fromHeight: '2', toHeight: '2' },
		{ nodeUrl: 'http://localhost' },
		(item) => output.push(item.height),
		fake.runtime,
	);
	try {
		const subscription = fake.subscriptions[0];
		subscription.emit(TRANSACTION);
		await delay(0);
		assert.deepEqual(output, ['2']);
		assert.equal(subscription.signal.aborted, true);
		assert.equal(fake.timers.length, 0);
	} finally {
		await stream.close();
	}
});

test('keeps only in-range entries until every address reaches the final height', async () => {
	const fake = fakeRuntime();
	const addresses = [PUBLIC_KEY, OTHER_PUBLIC_KEY].map((key) => addressFromPublicKey(key).value);
	const output = [];
	const stream = await startAttoEventStream(
		{},
		'accountEntry',
		{ queryMode: 'manual', addresses: addresses.join(','), fromHeight: '2', toHeight: '2' },
		{ nodeUrl: 'http://localhost' },
		(item) => output.push([item.address, item.height]),
		fake.runtime,
	);
	try {
		const subscription = fake.subscriptions[0];
		subscription.emit(ACCOUNT_ENTRY, { ...ACCOUNT_ENTRY, height: '2' }, { ...ACCOUNT_ENTRY, height: '3' });
		await delay(0);
		assert.deepEqual(output, [[addresses[0], '2']]);
		assert.equal(subscription.signal.aborted, false);
		subscription.emit({ ...ACCOUNT_ENTRY, publicKey: OTHER_PUBLIC_KEY, height: '2' });
		await delay(0);
		assert.deepEqual(output, [[addresses[0], '2'], [addresses[1], '2']]);
		assert.equal(subscription.signal.aborted, true);
		assert.equal(fake.timers.length, 0);
	} finally {
		await stream.close();
	}
});

test('omits completed addresses when reconnecting a bounded account-entry stream', async () => {
	const fake = fakeRuntime();
	const addresses = [PUBLIC_KEY, OTHER_PUBLIC_KEY].map((key) => addressFromPublicKey(key).value);
	const stream = await startAttoEventStream(
		{},
		'accountEntry',
		{ queryMode: 'manual', addresses: addresses.join(','), fromHeight: '1', toHeight: '3' },
		{ nodeUrl: 'http://localhost' },
		() => {},
		fake.runtime,
	);
	try {
		fake.subscriptions[0].emit({ ...ACCOUNT_ENTRY, height: '3' });
		fake.subscriptions[0].emit({ ...ACCOUNT_ENTRY, publicKey: OTHER_PUBLIC_KEY, height: '1' });
		await delay(0);
		fake.subscriptions[0].close();
		await delay(0);
		fake.runNextTimer();
		await delay(0);
		assert.deepEqual(fake.subscriptions[1].request.body.search, [
			{ address: addresses[1], fromHeight: '2', toHeight: '3' },
		]);
	} finally {
		await stream.close();
	}
});

test('connection failures retry without failing startup and close cancels a pending reconnect', async () => {
	const fake = fakeRuntime({ connectionFailures: 1 });
	const stream = await startAttoEventStream(
		{},
		'account',
		{ addressSource: 'all' },
		{ nodeUrl: 'http://localhost' },
		() => {},
		fake.runtime,
	);

	await delay(0);
	assert.equal(fake.attempts, 1);
	assert.equal(fake.timers[0].delayMs, 1000);
	fake.runNextTimer();
	await delay(0);
	assert.equal(fake.attempts, 2);
	assert.equal(fake.subscriptions.length, 1);
	fake.subscriptions[0].close(new Error('disconnect'));
	await delay(0);

	const reconnect = fake.timers.at(-1);
	await stream.close();
	assert.equal(reconnect.cleared, true);
});

test('n8n trigger reconnects after forced NDJSON disconnection and emits the next account event', async () => {
	let requests = 0;
	const server = createServer((_request, response) => {
		requests++;
		if (requests === 1) {
			response.destroy();
			return;
		}
		response.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
		response.end(`${JSON.stringify(ACCOUNT)}\n`);
	});
	await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));

	const address = server.address();
	assert.ok(address && typeof address === 'object');
	const emitted = [];
	let resolveEmission;
	const emission = new Promise((resolve) => {
		resolveEmission = resolve;
	});
	const params = { event: 'account', addressSource: 'all' };
	const context = {
		getCredentials: async () => ({ nodeUrl: `http://127.0.0.1:${address.port}` }),
		getNodeParameter: (name, fallbackValue) => params[name] ?? fallbackValue,
		getNode: () => ({
			name: 'Atto Trigger',
			type: '@attocash/n8n-nodes-atto.attoTrigger',
			typeVersion: 1,
			parameters: params,
		}),
		helpers: {
			httpRequest: async (options) => {
				const response = await fetch(options.url, {
					method: options.method,
					headers: options.headers,
					body: options.body,
					signal: options.abortSignal,
				});
				if (!response.ok) throw new Error(`HTTP ${response.status}`);
				return response.body;
			},
		},
		emit(data) {
			emitted.push(data);
			resolveEmission();
		},
	};

	const trigger = new AttoTrigger();
	const response = await trigger.trigger.call(context);
	try {
		await Promise.race([
			emission,
			delay(6000).then(() => {
				throw new Error('Timed out waiting for the reconnected Atto stream');
			}),
		]);
		assert.equal(requests, 2);
		assert.equal(emitted.length, 1);
		assert.equal(
			emitted[0][0][0].json.address,
			addressFromPublicKey(PUBLIC_KEY).value,
		);
	} finally {
		await response.closeFunction();
		await new Promise((resolve) => server.close(resolve));
	}
});
