import Vue from 'vue';
import { createStore } from 'pinia';
import type { TransferRequest, TransferVersion } from '@nimiq/gasless-sdk/core';
import { getGaslessDeploymentOfRelay } from '../lib/usdc/GaslessDeployments';

/**
 * Gasless USDC/USDT0 payments whose outcome is not final yet.
 *
 * Every version of a payment (e.g. re-signed with a higher fee) keeps the payment's intent nonce, so that at most one
 * version executes. To never let the user pay twice, each version is recorded as soon as it is signed, before it is
 * submitted, and kept until the chain shows at the finalized block that the payment either executed or can no longer
 * execute. Only the signed fields and the hash of the token permit are stored (`TransferVersion`), never signatures.
 *
 * A new payment takes the sender's on-chain `nonces(from)` of the deployment's contract, which stays at the nonce of an
 * open payment until that one is decided. There is therefore at most one open payment per sender and deployment.
 */
export enum GaslessPaymentStatus {
    /** Signed, but not (yet) known to be stored by the relay. */
    SIGNED = 'signed',
    /** Stored by the relay, and on its way to be executed. */
    SUBMITTED = 'submitted',
    /**
     * Sending this version failed, as far as the user was told. It might still execute, though. The next send of the
     * same token to the same recipient is therefore a correction of it, with the same nonce.
     */
    FAILED = 'failed',
}

export interface GaslessPayment {
    /** The payment's latest signed version, the one with the latest deadline. */
    latest: TransferVersion;
    /** Every version signed for the payment, including `latest`. */
    versions: TransferVersion[];
    /** EIP-712 digest of `latest`, the relay request id. */
    id: string;
    status: GaslessPaymentStatus;
    /** Unix milliseconds */
    signedAt: number;
}

/** Identifies a sender on a deployment, whose transfer contract counts the sender's intent nonces. */
export function gaslessSenderKey(transferContract: string, from: string) {
    return `${transferContract.toLowerCase()}-${from.toLowerCase()}`;
}

/**
 * The sender key of a request. The relay selects the deployment; a relay that is no longer configured stands for its
 * own, unknown deployment.
 */
function requestSenderKey(request: Pick<TransferRequest, 'from' | 'relay'>) {
    const deployment = getGaslessDeploymentOfRelay(request.relay);
    return gaslessSenderKey(deployment ? deployment.transferContract : request.relay, request.from);
}

/** Keyed by deployment, sender and intent nonce, which identify a payment. */
export function gaslessPaymentKey(request: Pick<TransferRequest, 'from' | 'relay' | 'nonce'>) {
    return `${requestSenderKey(request)}-${request.nonce}`;
}

export type GaslessPaymentsState = {
    payments: Record<string, GaslessPayment>,
    minNonces: Record<string, string>,
};

/**
 * Moves stored state from before there was more than one deployment to the current keys. Payments are keyed anew by
 * their relay's deployment. The `minNonces` of then do not tell their deployment and are dropped: they only guard
 * against RPC nodes behind the chain, right after a payment.
 */
export function migrateGaslessPaymentsState(state: GaslessPaymentsState): GaslessPaymentsState {
    return {
        payments: Object.fromEntries(Object.values(state.payments || {})
            .map((payment) => [gaslessPaymentKey(payment.latest.request), payment])),
        minNonces: Object.fromEntries(Object.entries(state.minNonces || {})
            // Current keys are `${contract}-${sender}`, the former ones just the sender
            .filter(([key]) => key.includes('-'))),
    };
}

export const useGaslessPaymentsStore = createStore({
    id: 'gaslessPayments',
    state: () => ({
        payments: {} as Record<string, GaslessPayment>,
        /**
         * The lowest intent nonce a new payment of a sender may take, by `gaslessSenderKey`: the nonce after its last
         * decided payment, or that payment's nonce if it expired. Guards against an RPC node behind the chain.
         */
        minNonces: {} as Record<string, string>,
    }),
    getters: {
        payments: (state): Readonly<Record<string, GaslessPayment>> => state.payments,
    },
    actions: {
        /** Records a newly signed version of a payment as its latest, keeping its earlier versions. */
        recordSigned(version: TransferVersion, id: string) {
            const key = gaslessPaymentKey(version.request);
            const earlier = this.state.payments[key]?.versions || [];
            Vue.set(this.state.payments, key, {
                latest: version,
                versions: [...earlier, version],
                id,
                status: GaslessPaymentStatus.SIGNED,
                signedAt: Date.now(),
            });
        },
        setStatus(request: Pick<TransferRequest, 'from' | 'relay' | 'nonce'>, status: GaslessPaymentStatus) {
            const payment = this.state.payments[gaslessPaymentKey(request)];
            if (!payment) return;
            Vue.set(this.state.payments, gaslessPaymentKey(request), { ...payment, status });
        },
        /** Removes a payment whose deployment is no longer configured. Its outcome cannot be checked anymore. */
        forget(request: Pick<TransferRequest, 'from' | 'relay' | 'nonce'>) {
            Vue.delete(this.state.payments, gaslessPaymentKey(request));
        },
        /**
         * Removes a payment once its outcome is final. `nextNonce` is the lowest nonce a new payment of the sender may
         * take afterwards.
         */
        settle(request: Pick<TransferRequest, 'from' | 'relay' | 'nonce'>, nextNonce: bigint) {
            Vue.delete(this.state.payments, gaslessPaymentKey(request));
            const sender = requestSenderKey(request);
            if (BigInt(this.state.minNonces[sender] || '0') < nextNonce) {
                Vue.set(this.state.minNonces, sender, nextNonce.toString());
            }
        },
    },
});
