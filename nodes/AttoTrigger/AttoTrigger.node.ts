import {
	NodeConnectionTypes,
	NodeApiError,
	NodeOperationError,
	type INodeType,
	type INodeTypeDescription,
	type IRun,
	type ITriggerFunctions,
	type ITriggerResponse,
} from 'n8n-workflow';
import {
	addressSource,
	queryMode,
	startAttoEventStream,
	type AttoParameters,
	type AttoTriggerEvent,
} from '../Atto/operations';

function triggerParameters(context: ITriggerFunctions, event: AttoTriggerEvent): AttoParameters {
	const parameters: AttoParameters = {};
	if (event === 'account' || event === 'receivable') {
		const source = addressSource(context.getNodeParameter('addressSource', 'credentials'), event === 'account');
		parameters.addressSource = source;
		if (source === 'manual') parameters.addresses = context.getNodeParameter('addresses', '');
		if (event === 'receivable') {
			parameters.minAmount = context.getNodeParameter('minAmount', '1');
			parameters.minAmountUnit = context.getNodeParameter('minAmountUnit', 'RAW');
		}
	} else {
		const mode = queryMode(context.getNodeParameter('queryMode', 'credentials'));
		parameters.queryMode = mode;
		if (mode === 'hash') parameters.hash = context.getNodeParameter('hash', '');
		if (mode === 'manual') parameters.addresses = context.getNodeParameter('addresses', '');
		if (mode === 'manual' || mode === 'credentials') {
			parameters.fromHeight = context.getNodeParameter('fromHeight', '');
			parameters.toHeight = context.getNodeParameter('toHeight', '');
			parameters.resumeOnActivation = context.getNodeParameter('resumeOnActivation', false);
		}
	}
	return parameters;
}

const AMOUNT_UNITS = [
	{
		name: 'ATTO',
		value: 'ATTO',
	},
	{
		name: 'Raw',
		value: 'RAW',
	},
];

// Trigger nodes cannot be invoked as AI tools.
// eslint-disable-next-line @n8n/community-nodes/node-usable-as-tool
export class AttoTrigger implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'Atto Trigger',
		name: 'attoTrigger',
		icon: {
			light: 'file:atto.svg',
			dark: 'file:atto.dark.svg',
		},
		group: ['trigger'],
		version: 1,
		subtitle: '={{$parameter["event"]}}',
		description: 'Trigger workflows from Atto receivables, account updates, transactions, and account entries',
		defaults: {
			name: 'Atto Trigger',
		},
		inputs: [],
		outputs: [NodeConnectionTypes.Main],
		credentials: [
			{
				name: 'attoApi',
				required: true,
			},
		],
		properties: [
			{
				displayName: 'Event',
				name: 'event',
				type: 'options',
				noDataExpression: true,
				options: [
					{
						name: 'Account Entry',
						value: 'accountEntry',
					},
					{
						name: 'Account Update',
						value: 'account',
					},
					{
						name: 'Receivable',
						value: 'receivable',
					},
					{
						name: 'Transaction',
						value: 'transaction',
					},
				],
				default: 'receivable',
			},
			{
				displayName: 'Address Source',
				name: 'addressSource',
				type: 'options',
				options: [
					{
						name: 'Credentials',
						value: 'credentials',
					},
					{
						name: 'Manual Addresses',
						value: 'manual',
					},
				],
				default: 'credentials',
				displayOptions: {
					show: {
						event: ['receivable'],
					},
				},
				description: 'Where receivable addresses come from',
			},
			{
				displayName: 'Address Source',
				name: 'addressSource',
				type: 'options',
				options: [
					{
						name: 'All',
						value: 'all',
					},
					{
						name: 'Credentials',
						value: 'credentials',
					},
					{
						name: 'Manual Addresses',
						value: 'manual',
					},
				],
				default: 'credentials',
				displayOptions: {
					show: {
						event: ['account'],
					},
				},
				description: 'Where account update addresses come from',
			},
			{
				displayName: 'Query Mode',
				name: 'queryMode',
				type: 'options',
				options: [
					{
						name: 'All',
						value: 'all',
					},
					{
						name: 'Credentials Address',
						value: 'credentials',
					},
					{
						name: 'Hash',
						value: 'hash',
					},
					{
						name: 'Manual Addresses',
						value: 'manual',
					},
				],
				default: 'credentials',
				displayOptions: {
					show: {
						event: ['transaction', 'accountEntry'],
					},
				},
				description: 'How to select transactions or account entries',
			},
			{
				displayName: 'Addresses',
				name: 'addresses',
				type: 'string',
				typeOptions: {
					rows: 3,
				},
				default: '',
				displayOptions: {
					show: {
						event: ['receivable', 'account'],
						addressSource: ['manual'],
					},
				},
				description: 'Comma-separated or newline-separated Atto addresses',
			},
			{
				displayName: 'Addresses',
				name: 'addresses',
				type: 'string',
				typeOptions: {
					rows: 3,
				},
				default: '',
				displayOptions: {
					show: {
						event: ['transaction', 'accountEntry'],
						queryMode: ['manual'],
					},
				},
				description: 'Comma-separated or newline-separated Atto addresses',
			},
			{
				displayName: 'Hash',
				name: 'hash',
				type: 'string',
				required: true,
				default: '',
				displayOptions: {
					show: {
						event: ['transaction', 'accountEntry'],
						queryMode: ['hash'],
					},
				},
				description: 'Transaction or account entry hash',
			},
			{
				displayName: 'From Height',
				name: 'fromHeight',
				type: 'string',
				default: '',
				displayOptions: {
					show: {
						event: ['transaction', 'accountEntry'],
						queryMode: ['credentials', 'manual'],
					},
				},
				description: 'Optional first account height to include',
			},
			{
				displayName: 'To Height',
				name: 'toHeight',
				type: 'string',
				default: '',
				displayOptions: {
					show: {
						event: ['transaction', 'accountEntry'],
						queryMode: ['credentials', 'manual'],
					},
				},
				description: 'Optional last account height to include',
			},
			{
				displayName: 'Resume on Reactivation',
				name: 'resumeOnActivation',
				type: 'boolean',
				default: false,
				displayOptions: {
					show: {
						event: ['transaction', 'accountEntry'],
						queryMode: ['credentials', 'manual'],
					},
				},
				description: 'Whether to use heights saved in n8n node static data when the production trigger starts again. Manual tests always start at From Height.',
			},
			{
				displayName: 'Minimum Amount',
				name: 'minAmount',
				type: 'string',
				default: '1',
				displayOptions: {
					show: {
						event: ['receivable'],
					},
				},
				description: 'Smallest receivable amount to match. Use decimal text for exact amounts in ATTO or RAW.',
			},
			{
				displayName: 'Minimum Amount Unit',
				name: 'minAmountUnit',
				type: 'options',
				options: AMOUNT_UNITS,
				default: 'RAW',
				displayOptions: {
					show: {
						event: ['receivable'],
					},
				},
				description: 'Unit used for Minimum Amount',
			},
		],
	};

	async trigger(this: ITriggerFunctions): Promise<ITriggerResponse> {
		try {
			const credentials = await this.getCredentials('attoApi');
			const event = this.getNodeParameter('event', 'receivable') as AttoTriggerEvent;
			const stream = await startAttoEventStream(
				this,
				event,
				triggerParameters(this, event),
				credentials,
				(json, completed) => {
					if (!completed) return this.emit([[{ json }]]);
					const done = this.helpers.createDeferredPromise<IRun>();
					void done.promise.then((run) => completed(run?.status === 'success'), () => completed(false));
					this.emit([[{ json }]], undefined, done);
				},
			);
			return {
				closeFunction: async () => stream.close(),
			};
		} catch (error) {
			const nodeError =
				error instanceof NodeApiError || error instanceof NodeOperationError
					? error
					: new NodeOperationError(this.getNode(), error as Error);
			throw nodeError;
		}
	}
}
