/* eslint-disable no-console */
import type { Contract, providers } from 'ethers';
import type { Client } from 'viem';
import type { ChainPins, TransferRequest, TokenAuthorization } from '@nimiq/gasless-sdk/core';
import type { FeeResponse, RelayClient, SubmitTransferBody } from '@nimiq/gasless-sdk/relay';
import type { TransferOutcome } from '@nimiq/gasless-sdk/viem';
import type { SignedPolygonGaslessTransfer, SignPolygonGaslessTransferRequest } from '@nimiq/hub-api';
import { useConfig } from '../../composables/useConfig';
import { ENV_MAIN } from '../Constants';
import { getPolygonClient, gaslessReceiptToTransaction, updatePolygonBalances } from '../../ethers';
import {
    useGaslessPaymentsStore,
    GaslessPayment,
    GaslessPaymentStatus,
    gaslessPaymentKey,
    gaslessSenderKey,
} from '../../stores/GaslessPayments';
import { usePolygonAddressStore } from '../../stores/PolygonAddress';
import {
    GaslessDeployment,
    getCurrentGaslessDeployment,
    getGaslessDeploymentOfRelay,
    getGaslessDeployments,
    isSameGaslessDeployment,
} from './GaslessDeployments';
import { Transaction, useUsdcTransactionsStore } from '../../stores/UsdcTransactions';
import { useUsdtTransactionsStore } from '../../stores/UsdtTransactions';

/**
 * Gasless USDC and USDT0 transfers through the GaslessTransfer contract and the Nimiq relay, see
 * https://github.com/NimiqToolbox/gas-abstraction. The user signs a token permit and a transfer intent over it in the
 * Keyguard (via the Hub), the relay submits it and pays the gas in POL, and receives its fee in the transferred token.
 * New payments go through the current deployment (`polygon.gasless.deployments` in the config), and payments signed for
 * an earlier deployment are still decided through theirs.
 *
 * Rules followed here to never let the user pay twice (sdk/README.md, "Failures, retries and replacements"):
 * - One payment, one intent nonce. A new payment takes the sender's on-chain `nonces(from)`, and only once the
 *   sender's previous payment on the deployment is decided or its nonce is used. A retry of a payment is a correction
 *   that keeps the nonce (`corrects`), so that at most one version executes. A failed payment on an earlier deployment
 *   cannot be corrected anymore: sending again waits until it is decided.
 * - Every signed version of a payment is recorded before it is submitted, and kept until the payment's outcome is
 *   final.
 * - Before a correction is signed, the chain is checked for whether the payment's nonce was used already. The Hub and
 *   Keyguard do not know about earlier versions of a payment, so a signed correction is checked against the version it
 *   corrects here (`checkCorrection`) before it is recorded.
 */

export type GaslessFeeQuote = Pick<FeeResponse, 'token' | 'fee' | 'relay' | 'quoteId' | 'expiresAt'>;

export class GaslessTransferError extends Error {
    /**
     * The payment's latest signed version. A retry of this payment must pass it as `corrects`, to keep the payment's
     * nonce, instead of starting a new payment.
     */
    public readonly payment: TransferRequest | null;
    /**
     * Whether a retry replaces the failed attempt (a correction). False if the retry instead waits until the payment is
     * decided, and then is a new payment.
     */
    public readonly retryReplaces: boolean;
    /**
     * Set if the cause is known to need action by the user outside the Wallet:
     * - `eip7702-delegation`: the relay refused a USDC permit because the sender's address has an EIP-7702 delegation
     *   that the relay does not accept. USDC checks permits of addresses with code through ERC-1271 of the delegate
     *   instead of ECDSA.
     */
    public readonly reason?: 'eip7702-delegation';

    constructor(message: string, payment: TransferRequest | null, { retryReplaces = !!payment, reason }: {
        retryReplaces?: boolean,
        reason?: 'eip7702-delegation',
    } = {}) {
        super(message);
        this.name = 'GaslessTransferError';
        this.payment = payment;
        this.retryReplaces = retryReplaces;
        this.reason = reason;
    }
}

const TOKEN_ABI = [
    'function nonces(address owner) view returns (uint256)',
    'function DOMAIN_SEPARATOR() view returns (bytes32)',
];

async function loadSdk() {
    const [core, relay, viem] = await Promise.all([
        // The package's subpath exports are not supported by the eslint import resolver
        // eslint-disable-next-line import/no-unresolved, import/extensions
        import(/* webpackChunkName: "gasless-sdk" */ '@nimiq/gasless-sdk/core'),
        // eslint-disable-next-line import/no-unresolved, import/extensions
        import(/* webpackChunkName: "gasless-sdk" */ '@nimiq/gasless-sdk/relay'),
        // eslint-disable-next-line import/no-unresolved, import/extensions
        import(/* webpackChunkName: "gasless-sdk" */ '@nimiq/gasless-sdk/viem'),
    ]);
    return { core, relay, viem };
}

export function isGaslessTransferConfigured() {
    const deployment = getCurrentGaslessDeployment();
    return !!deployment && !!deployment.relayUrl && !!deployment.transferContract && deployment.relays.length > 0;
}

/**
 * Whether tokens sent to the address would be lost, as it is the zero address, a token or a Nimiq contract that cannot
 * move them. The Keyguard refuses to sign transfers to them.
 */
export function isDeniedGaslessRecipient(address: string) {
    const { config } = useConfig();
    const { polygon } = config;
    return [
        '0x0000000000000000000000000000000000000000',
        ...[polygon.usdc_bridged, polygon.usdc, polygon.usdt_bridged].flatMap((token) => [
            token.tokenContract,
            token.transferContract,
            token.htlcContract,
        ]),
        ...getGaslessDeployments().map(({ transferContract }) => transferContract),
        polygon.gasless.testTokens?.usdt0Contract || '',
        polygon.usdcConversion.swapContract,
        ...polygon.gasless.deniedRecipients,
    ].some((denied) => !!denied && denied.toLowerCase() === address.toLowerCase());
}

function requireCurrentGaslessDeployment(): GaslessDeployment {
    const deployment = getCurrentGaslessDeployment();
    if (!deployment) throw new Error('Gasless Polygon transfers are not configured');
    return deployment;
}

/** A promise per deployment, by lowercase contract address */
function cachedPerDeployment<T>(create: (deployment: GaslessDeployment) => Promise<T>) {
    const promises = new Map<string, Promise<T>>();
    return (deployment: GaslessDeployment): Promise<T> => {
        const key = deployment.transferContract.toLowerCase();
        let promise = promises.get(key);
        if (!promise) {
            promise = create(deployment);
            promises.set(key, promise);
            promise.catch(() => promises.delete(key));
        }
        return promise;
    };
}

/** The deployment of a signed request, by its relay */
function deploymentOfRequest(request: Pick<TransferRequest, 'relay'>): GaslessDeployment {
    const deployment = getGaslessDeploymentOfRelay(request.relay);
    if (!deployment) throw new Error(`Relay ${request.relay} is not configured for gasless transfers`);
    return deployment;
}

/**
 * A deployment the Wallet trusts: contract, relay addresses and token domains. The relay's /v1/info must match them.
 * The Keyguard pins the same deployments independently.
 */
const getGaslessPins = cachedPerDeployment(async (deployment): Promise<ChainPins> => {
    if (!deployment.transferContract || !deployment.relays.length) {
        throw new Error('Gasless Polygon transfers are not configured');
    }
    const { core } = await loadSdk();
    const { config } = useConfig();
    const chainId = config.polygon.networkId;
    const { testTokens } = config.polygon.gasless;
    if (config.environment !== ENV_MAIN && !testTokens) throw new Error('No gasless test tokens configured');
    return core.definePins({
        chainId,
        transfer: deployment.transferContract,
        relays: deployment.relays,
        tokens: config.environment === ENV_MAIN
            // On Polygon mainnet, definePins also checks the tokens against these frozen, verified constants.
            ? core.POLYGON_TOKENS
            : [{
                symbol: 'USDC',
                address: config.polygon.usdc.tokenContract,
                decimals: 6,
                authModes: ['permit', 'none'],
                domain: {
                    name: testTokens!.usdcDomainName,
                    version: '2',
                    chainId,
                    verifyingContract: config.polygon.usdc.tokenContract as `0x${string}`,
                },
            }, {
                // Not the Wallet's USDT on test networks, see `gasless.testTokens` in the config. Sending USDT
                // there fails, as it is not pinned.
                symbol: 'USDT0',
                address: testTokens!.usdt0Contract,
                decimals: 6,
                authModes: ['permit', 'metaTxApprove', 'none'],
                domain: {
                    name: 'USDT0',
                    version: '1',
                    verifyingContract: testTokens!.usdt0Contract as `0x${string}`,
                    salt: core.chainIdSalt(chainId),
                },
            }],
        deployBlock: deployment.deployBlock,
    });
});

const getRelayClient = cachedPerDeployment(async (deployment): Promise<RelayClient> => {
    if (!deployment.relayUrl) throw new Error('Gasless Polygon transfers are not configured');
    const [{ relay }, pins] = await Promise.all([loadSdk(), getGaslessPins(deployment)]);
    return new relay.RelayClient(deployment.relayUrl, { pins });
});

const getTransferContract = cachedPerDeployment(async (deployment): Promise<Contract> => {
    const [{ core }, pins, client] = await Promise.all([loadSdk(), getGaslessPins(deployment), getPolygonClient()]);
    return new client.ethers.Contract(
        pins.transfer.address,
        core.gaslessTransferAbi as unknown as string[],
        client.provider,
    );
});

let viemClient: Client | null = null;
/** A viem client for the SDK's outcome check, on top of the Wallet's ethers provider. */
async function getViemClient(): Promise<Client> {
    if (viemClient) return viemClient;
    // eslint-disable-next-line import/no-unresolved, import/extensions
    const { createClient, custom } = await import(/* webpackChunkName: "gasless-sdk" */ 'viem');
    viemClient = createClient({
        transport: custom({
            async request({ method, params }) {
                // The provider is either a StaticJsonRpcProvider or a WebSocketProvider, see getPolygonClient
                const provider = (await getPolygonClient()).provider as providers.JsonRpcProvider;
                return provider.send(method, (params as unknown[] | undefined) || []);
            },
        }, {
            // The outcome check polls by itself, and expects refused reads (e.g. of old state) to fail right away
            retryCount: 0,
        }),
    });
    return viemClient;
}

/** The sender's next intent nonce on the deployment, `nonces(from)` at the latest block. */
async function readIntentNonce(deployment: GaslessDeployment, from: string): Promise<bigint> {
    const contract = await getTransferContract(deployment);
    return BigInt((await contract.nonces(from)).toString());
}

/**
 * The current relay's fee for a permit transfer of the given token, in token units. Refuses quotes above the Wallet's
 * `maxAcceptableFee`; the Keyguard applies the same limit when signing.
 */
export async function quoteGaslessFee(token: string): Promise<GaslessFeeQuote> {
    const deployment = requireCurrentGaslessDeployment();
    const [{ core }, pins, relay] = await Promise.all([
        loadSdk(),
        getGaslessPins(deployment),
        getRelayClient(deployment),
    ]);
    // E.g. USDT on test networks, see `gasless.testTokens` in the config
    if (!core.findPinnedToken(pins, token)) throw new Error('This token cannot be sent on this network');
    const { config } = useConfig();
    const quote = await relay.fee({
        token: token as `0x${string}`,
        authMode: 'permit',
        maxAcceptableFee: BigInt(config.polygon.gasless.maxAcceptableFee),
    });
    return {
        token: quote.token,
        fee: quote.fee,
        relay: quote.relay,
        quoteId: quote.quoteId,
        expiresAt: quote.expiresAt,
    };
}

async function readPermitNonceAndCheckDomain(
    deployment: GaslessDeployment,
    token: string,
    owner: string,
): Promise<number> {
    const [{ core }, pins, client] = await Promise.all([loadSdk(), getGaslessPins(deployment), getPolygonClient()]);
    const pinned = core.findPinnedToken(pins, token);
    if (!pinned) throw new Error(`Token ${token} is not supported for gasless transfers`);
    const tokenContract = new client.ethers.Contract(pinned.address, TOKEN_ABI, client.provider);
    const [nonce, domainSeparator] = await Promise.all([
        tokenContract.nonces(owner),
        tokenContract.DOMAIN_SEPARATOR() as Promise<string>,
    ]);
    // USDT0's admin can rename the token, which changes its domain. A permit signed with the pinned domain would then
    // be invalid.
    if (domainSeparator.toLowerCase() !== pinned.domainSeparator.toLowerCase()) {
        throw new Error(`The ${pinned.symbol} token domain changed, gasless transfers are unavailable`);
    }
    return nonce.toNumber();
}

function tokenTransactionsStore(token: string) {
    const { config } = useConfig();
    return token.toLowerCase() === config.polygon.usdc.tokenContract.toLowerCase()
        ? useUsdcTransactionsStore()
        : useUsdtTransactionsStore();
}

async function transactionFromOutcome(outcome: TransferOutcome): Promise<Transaction | null> {
    if (!outcome.txHash || !outcome.executedTransfer) return null;
    const client = await getPolygonClient();
    const receipt = await client.provider.getTransactionReceipt(outcome.txHash);
    if (!receipt) return null;
    return gaslessReceiptToTransaction(receipt, outcome.executedTransfer.request);
}

function wentThrough(outcome: TransferOutcome) {
    return outcome.status === 'executed' || outcome.status === 'other_version_executed';
}

/**
 * Waits until the payment's outcome is final at the finalized block, then forgets the payment. An execution that the
 * Wallet did not see yet (e.g. after a reload) gets added to the transaction history. Resolves to null if a later
 * version of the payment was signed meanwhile, whose own check decides.
 */
async function decidePayment(payment: GaslessPayment, timeoutMs?: number): Promise<TransferOutcome | null> {
    const store = useGaslessPaymentsStore();
    const { latest, versions } = payment;
    const deployment = deploymentOfRequest(latest.request);
    const [{ viem }, pins, client, relay] = await Promise.all([
        loadSdk(),
        getGaslessPins(deployment),
        getViemClient(),
        getRelayClient(deployment),
    ]);
    const outcome = await viem.waitForTransferOutcome(client, pins, { ...latest, versions }, { relay, timeoutMs });
    const nonce = BigInt(latest.request.nonce);
    if (wentThrough(outcome)) {
        const tx = await transactionFromOutcome(outcome);
        if (tx) tokenTransactionsStore(tx.token!).addTransactions([tx]);
    } else if (outcome.status === 'expired') {
        // Only this version expired. If a later version of the payment was signed meanwhile, its own check decides.
        const stored = store.state.payments[gaslessPaymentKey(latest.request)];
        if (stored && stored.id !== payment.id) return null;
        // No version can execute anymore, and the nonce is still unused: the next payment takes it again.
        store.settle(latest.request, nonce);
        return outcome;
    }
    // Executed, or the nonce was used by another payment of the sender or invalidated
    store.settle(latest.request, nonce + BigInt(1));
    return outcome;
}

const settling = new Set<string>();
function settleInBackground(request: Pick<TransferRequest, 'from' | 'relay' | 'nonce'>) {
    const store = useGaslessPaymentsStore();
    const payment = store.state.payments[gaslessPaymentKey(request)];
    if (!payment || settling.has(payment.id)) return;
    if (!getGaslessDeploymentOfRelay(payment.latest.request.relay)) {
        // Its outcome cannot be checked anymore. A deployment is only removed from the config long after the deadlines
        // of all payments signed for it passed, so no version can execute anymore.
        store.forget(payment.latest.request);
        return;
    }
    settling.add(payment.id);
    decidePayment(payment).catch((error) => {
        // Not final yet, or the chain could not be read. Keep the payment and check again on the next launch.
        console.warn('Gasless payment outcome not final yet', payment.id, error);
    }).finally(() => settling.delete(payment.id));
}

let resumed = false;
/** Resumes the outcome checks of payments that were pending when the Wallet was closed. */
export function resumePendingGaslessPayments() {
    if (resumed || !isGaslessTransferConfigured()) return;
    resumed = true;
    for (const payment of Object.values(useGaslessPaymentsStore().state.payments)) {
        settleInBackground(payment.latest.request);
    }
}

/**
 * Relay error codes after which the relay did not store the version and the same body can be posted again later
 * (sdk/README.md "What to do"). `conflict` and `nonce_used` are not among them: another version of the payment, or
 * another payment, may execute.
 */
const RETRYABLE_RELAY_ERRORS = ['rate_limited', 'unavailable', 'internal_error', 'sender_busy', 'nonce_too_high'];
const MAX_SUBMIT_ATTEMPTS = 4;
/** How long to wait for the outcome of the sender's previous payment before a new signature, once its nonce is used. */
const DECIDE_TIMEOUT_MS = 3 * 60e3;
/**
 * After how long a payment whose nonce is used, but whose outcome cannot be determined (e.g. the SDK reports it as
 * `unresolved`), stops blocking new payments. The user is then asked to check the transaction history instead.
 */
const UNDECIDABLE_AFTER_MS = 60 * 60e3;
/** How long a fee quote must still be valid before asking the user to sign with it. */
const QUOTE_MIN_VALIDITY_SECONDS = 90;

/**
 * Waits for the outcome of a failed payment whose intent nonce is used, before the user sends to the same recipient
 * again. Throws if the payment went through after all, or if its outcome is not known yet.
 *
 * @param nextNonce - The sender's current intent nonce on the payment's deployment.
 */
async function decideBeforeSendingAgain(payment: GaslessPayment, nextNonce: bigint) {
    let outcome: TransferOutcome | null;
    try {
        outcome = await decidePayment(payment, DECIDE_TIMEOUT_MS);
    } catch (error) {
        if (Date.now() - payment.signedAt > UNDECIDABLE_AFTER_MS) {
            // The outcome cannot be determined, e.g. as the RPC node does not serve the history of the block that used
            // the nonce. Stop blocking new payments, but let the user check whether it went through first.
            useGaslessPaymentsStore().settle(payment.latest.request, nextNonce);
            throw new GaslessTransferError(
                'It could not be determined whether your earlier payment to this recipient went through. Please '
                    + 'check your transaction history before sending again.',
                null,
            );
        }
        throw new GaslessTransferError(
            'Your previous payment is still being confirmed. Please try again in a few minutes.',
            payment.latest.request,
            // The nonce is used: a retry is never a correction
            { retryReplaces: false },
        );
    }
    if (outcome && wentThrough(outcome)) {
        // The payment went through after all. Never sign again for it.
        throw new GaslessTransferError(
            'Your earlier payment to this recipient went through after all. No new payment was made.',
            null,
        );
    }
}

/**
 * Sends a gasless transfer from the active Polygon address, through the current deployment.
 *
 * @param sign - Asks the user to sign the transfer, via the Hub and Keyguard. Resolves to null if the user cancels.
 * @param corrects - When retrying a payment that failed (`GaslessTransferError.payment`), its latest signed version.
 * @returns The mined transaction, or null if the user cancelled.
 */
export async function sendGaslessTransfer({ token, to, amount, recipientLabel, quote, corrects, sign }: {
    token: string,
    to: string,
    amount: number,
    recipientLabel?: string,
    quote?: GaslessFeeQuote,
    corrects?: TransferRequest,
    sign: (request: Omit<SignPolygonGaslessTransferRequest, 'appName'>)
        => Promise<SignedPolygonGaslessTransfer | null | void>,
}): Promise<Transaction | null> {
    const addressInfo = usePolygonAddressStore().addressInfo.value;
    if (!addressInfo) throw new Error('No active Polygon address');
    const from = addressInfo.address;

    const deployment = requireCurrentGaslessDeployment();
    const [{ core, relay: relayModule }, pins, relay] = await Promise.all([
        loadSdk(),
        getGaslessPins(deployment),
        getRelayClient(deployment),
    ]);
    const client = await getPolygonClient();
    const store = useGaslessPaymentsStore();

    // A payment of the same token to the same recipient that failed as far as the user was told (`corrects`, or as
    // recorded in the store) might still execute. Sending again is therefore a correction of its latest version, which
    // keeps its nonce, not a new payment. A payment that was settled already is decided, and a new payment is safe.
    const isFailedPaymentToRecipient = ({ latest, status }: GaslessPayment) =>
        core.sameAddress(latest.request.token, token)
        && core.sameAddress(latest.request.to, to)
        && (status !== GaslessPaymentStatus.SUBMITTED
            || (!!corrects && gaslessPaymentKey(corrects) === gaslessPaymentKey(latest.request)));
    const getSenderPayments = () => Object.values(store.state.payments)
        .filter(({ latest }) => core.sameAddress(latest.request.from, from));

    // Open payments on earlier deployments, signed before the switch to the current one. Their intent nonces are
    // independent of the current deployment's, but a failed payment to this recipient cannot be corrected through the
    // current deployment anymore: it has to be decided before sending again.
    for (const open of getSenderPayments()) {
        const openDeployment = getGaslessDeploymentOfRelay(open.latest.request.relay);
        if (!openDeployment) {
            // A deployment that is no longer configured: the payment is past its deadline, and gets forgotten
            settleInBackground(open.latest.request);
            continue;
        }
        if (isSameGaslessDeployment(openDeployment, deployment)) continue;
        if (!isFailedPaymentToRecipient(open)) {
            // Not in the way of a new payment. It is decided in the background.
            settleInBackground(open.latest.request);
            continue;
        }
        const openDeploymentNonce = await readIntentNonce(openDeployment, from); // eslint-disable-line no-await-in-loop
        if (openDeploymentNonce <= BigInt(open.latest.request.nonce)) {
            settleInBackground(open.latest.request);
            throw new GaslessTransferError(
                'Your previous payment to this recipient might still go through. Please wait until it completed or '
                    + 'expired, which takes up to 15 minutes, before sending again.',
                open.latest.request,
                // It cannot be corrected through the current deployment
                { retryReplaces: false },
            );
        }
        await decideBeforeSendingAgain(open, openDeploymentNonce); // eslint-disable-line no-await-in-loop
    }

    // The sender's open payment on the current deployment. A new payment takes the sender's `nonces(from)`, which stays
    // at the open payment's nonce until that one is decided, so there is at most one. Read from the store again, as
    // payments may have been settled while waiting above.
    const open: GaslessPayment | undefined = getSenderPayments()
        .filter(({ latest }) => isSameGaslessDeployment(getGaslessDeploymentOfRelay(latest.request.relay), deployment))
        .sort((a, b) => b.signedAt - a.signedAt)[0];
    corrects = open && isFailedPaymentToRecipient(open) ? open.latest.request : undefined;

    let nonce = await readIntentNonce(deployment, from);
    if (open && nonce > BigInt(open.latest.request.nonce) && !corrects) {
        // The open payment's nonce is used, so none of its versions can execute anymore. A payment of another token or
        // to another recipient (or one the user was not told failed) is a new payment, which is safe to sign. The open
        // payment is decided in the background, once its block is final.
        settleInBackground(open.latest.request);
    } else if (open && nonce > BigInt(open.latest.request.nonce)) {
        // The open payment's nonce is used: it is decided once its block is final. Never sign a correction for it.
        await decideBeforeSendingAgain(open, nonce);
        corrects = undefined;
        nonce = await readIntentNonce(deployment, from);
    } else if (open && !corrects) {
        // The open payment might still execute, and a new payment would get the same nonce
        settleInBackground(open.latest.request);
        throw new GaslessTransferError(
            'Your previous payment is still pending. Please wait until it completed or expired, which takes up to '
                + '15 minutes, before sending another one.',
            null,
        );
    }
    const minNonce = store.state.minNonces[gaslessSenderKey(deployment.transferContract, from)];
    if (!corrects && nonce < BigInt(minNonce || '0')) {
        // An RPC node behind the chain could hand out a nonce that an earlier payment used
        throw new GaslessTransferError('The Polygon network is not up to date. Please try again shortly.', null);
    }
    const intentNonce = corrects ? corrects.nonce : nonce.toString();

    if (!quote || quote.token.toLowerCase() !== token.toLowerCase()
        || !isSameGaslessDeployment(getGaslessDeploymentOfRelay(quote.relay), deployment)
        || quote.expiresAt < Date.now() / 1000 + QUOTE_MIN_VALIDITY_SECONDS) {
        // Leave the user time to confirm in the Keyguard while the quote is still valid
        quote = await quoteGaslessFee(token);
    }
    const fee = Number(quote.fee);

    // Ensure to send only what is possible with the current fee
    const balance = (token.toLowerCase() === useConfig().config.polygon.usdc.tokenContract.toLowerCase()
        ? addressInfo.balanceUsdc
        : addressInfo.balanceUsdtBridged) || 0;
    amount = Math.min(amount, Math.max(balance - fee, 0));
    if (amount <= 0) throw new GaslessTransferError('Insufficient balance to pay the fee', corrects || null);

    const tokenNonce = await readPermitNonceAndCheckDomain(deployment, token, from);

    const signed = await sign({
        request: {
            token,
            from,
            to,
            amount: amount.toString(),
            fee: quote.fee,
            relay: quote.relay,
            nonce: intentNonce,
        },
        tokenNonce,
        recipientLabel,
    });
    if (!signed) return null;

    // Make sure the signed transfer is the one we asked for, and valid for our pins
    const request = core.normalizeTransferRequest(signed.request);
    if (!core.sameAddress(request.token, token) || !core.sameAddress(request.from, from)
        || !core.sameAddress(request.to, to) || request.amount !== amount.toString() || request.fee !== quote.fee
        || !core.sameAddress(request.relay, quote.relay) || request.nonce !== intentNonce) {
        throw new Error('The signed transfer does not match the requested transfer');
    }
    if (corrects) {
        // A correction keeps from, nonce, token and recipient, and a deadline at least as late as the version it
        // corrects, so that once the latest version expired, no version can execute anymore. The Keyguard does not
        // check this, as it does not know the earlier version. Discard the signature unsubmitted if it does not hold.
        const correction = core.checkCorrection(corrects, request);
        if (!correction.ok) {
            throw new GaslessTransferError(
                `The new signature cannot replace the failed attempt (${correction.message}). Please try again.`,
                corrects,
            );
        }
    }
    const authorization = core.normalizeTokenAuthorization(signed.authorization as TokenAuthorization);
    const body: SubmitTransferBody = core.buildSubmitTransferBody({
        request,
        signature: signed.signature,
        authorization,
        // The quote id is only a hint for the relay and not signed. Omit it once the quote expired, e.g. because the
        // user took long to confirm, so that the relay checks the fee against its current price instead.
        ...(quote.expiresAt > Date.now() / 1000 ? { quoteId: quote.quoteId } : {}),
    });
    const id = core.transferDigest(pins.chainId, pins.transfer.address, request, authorization);

    // Record the version as the payment's latest before submitting it
    store.recordSigned({ request, authHash: core.tokenAuthHash(authorization) }, id);

    try {
        // Submit. After an unclear answer, post the identical body again: the relay answers a body it stored with 200.
        let unclear = false;
        for (let attempt = 1; ; attempt++) {
            try {
                await relay.submitTransfer(body, { repost: unclear }); // eslint-disable-line no-await-in-loop
                store.setStatus(request, GaslessPaymentStatus.SUBMITTED);
                break;
            } catch (error) {
                if (error instanceof relayModule.RelayApiError) {
                    if (error.code === 'conflict' || error.code === 'nonce_used') {
                        // Another version of this payment is stored or executed. Its outcome decides.
                        settleInBackground(request);
                        throw new GaslessTransferError(
                            'Another version of this payment is pending. Please wait a few minutes before retrying.',
                            request,
                        );
                    }
                    if (!RETRYABLE_RELAY_ERRORS.includes(error.code)) {
                        // The relay refused this version and did not store it
                        settleInBackground(request);
                        // The relay answers a permit from an address with an EIP-7702 delegation it does not accept
                        // with this code, and names EIP-7702 in the message. The code alone also covers other bad
                        // permits, e.g. one for a used token nonce.
                        const isEip7702Delegation = error.code === 'invalid_token_authorization'
                            && error.message.includes('EIP-7702');
                        throw new GaslessTransferError(
                            `The relay refused the transfer: ${error.message}`,
                            request,
                            isEip7702Delegation ? { reason: 'eip7702-delegation' } : undefined,
                        );
                    }
                    if (error.code === 'internal_error') unclear = true;
                    if ((error.code === 'sender_busy' || error.code === 'nonce_too_high')
                        // eslint-disable-next-line no-await-in-loop
                        && await readIntentNonce(deployment, from) > BigInt(request.nonce)) {
                        // The nonce was used meanwhile: the payment is decided. Its outcome tells how.
                        settleInBackground(request);
                        throw new GaslessTransferError(
                            'Another payment from this address was executed meanwhile. Please wait a few minutes '
                                + 'before retrying.',
                            request,
                        );
                    }
                } else if (error instanceof relayModule.RelayClientError) {
                    if (error.code === 'pin_mismatch') {
                        settleInBackground(request);
                        throw new GaslessTransferError('The relay does not match the Wallet\'s configuration', request);
                    }
                    unclear = true;
                } else {
                    // Validation errors before sending: nothing was sent in this attempt
                    settleInBackground(request);
                    throw new GaslessTransferError(error instanceof Error ? error.message : String(error), request);
                }
                if (attempt >= MAX_SUBMIT_ATTEMPTS) {
                    settleInBackground(request);
                    throw new GaslessTransferError(`Could not reach the relay: ${(error as Error).message}`, request);
                }
                await new Promise((resolve) => { window.setTimeout(resolve, 2000 * attempt); }); // eslint-disable-line
            }
        }

        let txHash: string | null;
        try {
            const state = await relay.waitForRequest(id, { until: 'mined', timeoutMs: 3 * 60e3 });
            txHash = state.txHash;
        } catch (error) {
            settleInBackground(request);
            if (error instanceof relayModule.RelayRequestFailedError) {
                throw new GaslessTransferError(
                    `The transfer failed: ${error.state.error?.message || error.relayCode || error.message}`,
                    request,
                );
            }
            throw new GaslessTransferError(
                'The transfer is still pending. It shows up in your history once it is included.',
                request,
            );
        }

        // Settle the payment once its block is final
        settleInBackground(request);

        const receipt = txHash ? await client.provider.getTransactionReceipt(txHash) : null;
        if (!receipt) {
            throw new GaslessTransferError('The transfer was sent, but its receipt is not available yet', request);
        }
        updatePolygonBalances(token, [from]);
        return gaslessReceiptToTransaction(receipt, request);
    } catch (error) {
        if (error instanceof GaslessTransferError && error.payment) {
            store.setStatus(error.payment, GaslessPaymentStatus.FAILED);
        }
        throw error;
    }
}
