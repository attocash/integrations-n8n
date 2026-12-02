import test from 'node:test';
import assert from 'node:assert/strict';
import { attoHttpStreamRequest, attoStreamRequest } from '../dist/nodes/Atto/operations.js';
import { addressFromPublicKey, parseAmount } from '../dist/nodes/Atto/protocol.js';

test('accepts small numeric ATTO expressions without rounding them', async () => {
	assert.equal(parseAmount(1e-9, 'ATTO', 'Amount').toString(), '1');
	assert.equal(parseAmount(1.23e-7, 'ATTO', 'Amount').toString(), '123');
	assert.throws(() => parseAmount(1e-10, 'ATTO', 'Amount'), /exceeds 9 decimal places/);
	assert.throws(() => parseAmount('1e-9', 'ATTO', 'Amount'), /non-decimal characters/);

	const address = addressFromPublicKey('11'.repeat(32)).value;
	const request = attoHttpStreamRequest(await attoStreamRequest('receivable', {
		addressSource: 'manual', addresses: address, minAmount: 1e-8, minAmountUnit: 'ATTO',
	}, { nodeUrl: 'http://localhost' }));
	assert.equal(new URL(request.path, 'http://localhost').searchParams.get('minAmount'), '10');
});

test('requires decimal text for RAW amounts outside the safe integer range', () => {
	assert.equal(parseAmount(Number.MAX_SAFE_INTEGER, 'RAW', 'Amount').toString(), '9007199254740991');
	assert.throws(() => parseAmount(Number.MAX_SAFE_INTEGER + 1, 'RAW', 'Amount'), /enter large amounts as text/i);
	assert.equal(parseAmount('9007199254740993', 'RAW', 'Amount').toString(), '9007199254740993');
});
