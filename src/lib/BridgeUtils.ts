import type { Transaction } from '../stores/Transactions';
import { i18n } from '../i18n/i18n-setup';

/**
 * Detection and decoding of transactions with the NIM bridge, which locks NIM in a bridge contract on the Nimiq chain
 * to mint them as wrapped NIM on an EVM chain, and releases them again after the wrapped NIM were burned. For the data
 * formats, see docs/bridge-architecture.md in github.com/nimiq/interoperability.
 */

export enum BridgeTransactionType {
    CREATION = 'creation',
    LOCK = 'lock',
    RELEASE = 'release',
}

export type BridgeTransactionInfo = {
    type: BridgeTransactionType,
    // The following are only set if the transaction's data could be decoded.
    chain?: string,
    nonce?: string, // As string, because it can exceed the safe integers.
    evmRecipient?: string, // Only for locks. Releases don't include who burned the wrapped NIM.
};

const FLAG_CONTRACT_CREATION = 1;

const EVM_CHAINS: Record<string, string> = {
    1: 'Ethereum',
    137: 'Polygon',
    80002: 'Polygon Amoy',
    11155111: 'Ethereum Sepolia',
};

// nonce (u64) ++ EVM recipient (20) ++ EVM chain id (u64) ++ EVM bridge (20), all big-endian
const LOCK_DATA_REGEX = /^([\da-f]{16})([\da-f]{40})([\da-f]{16})[\da-f]{40}$/i;

// The sender data of a release is: burn record ++ merkle proof ++ oracle state index ++ signature. The burn record is
// prefixed by its length, 156 encoded as varint, and consists of:
// EVM bridge (20) ++ target (20) ++ nonce (u256) ++ amount (u256) ++ EVM chain id (u256) ++ Nimiq bridge (20), all
// big-endian
const RELEASE_DATA_REGEX = /^9c01[\da-f]{40}[\da-f]{40}([\da-f]{64})[\da-f]{64}([\da-f]{64})[\da-f]{40}/i;

/**
 * Get the bridge specific information of a transaction, or null if it's not a transaction with a bridge contract.
 */
export function getBridgeTransactionInfo(
    transaction: Pick<Transaction, 'senderType' | 'recipientType' | 'senderData' | 'data' | 'flags'>,
): BridgeTransactionInfo | null {
    // Core's types don't include the bridge account type yet.
    const { senderType, recipientType }: { senderType: string, recipientType: string } = transaction;

    if (senderType === 'bridge') {
        const [, nonce, chainId] = transaction.senderData?.raw.match(RELEASE_DATA_REGEX) || [];
        return {
            type: BridgeTransactionType.RELEASE,
            ...(nonce && chainId ? { chain: getChainName(chainId), nonce: hexToDecimal(nonce) } : {}),
        };
    }

    if (recipientType !== 'bridge') return null;

    // eslint-disable-next-line no-bitwise
    if (transaction.flags & FLAG_CONTRACT_CREATION) return { type: BridgeTransactionType.CREATION };

    const [, nonce, evmRecipient, chainId] = transaction.data.raw.match(LOCK_DATA_REGEX) || [];
    return {
        type: BridgeTransactionType.LOCK,
        ...(nonce && evmRecipient && chainId ? {
            chain: getChainName(chainId),
            nonce: hexToDecimal(nonce),
            evmRecipient: `0x${evmRecipient.toLowerCase()}`,
        } : {}),
    };
}

export function getBridgeTransactionMeaning({ type, chain }: BridgeTransactionInfo): string {
    switch (type) {
        case BridgeTransactionType.CREATION:
            return i18n.t('Bridge creation') as string;
        case BridgeTransactionType.LOCK:
            return (chain ? i18n.t('Lock for {chain}', { chain }) : i18n.t('Lock')) as string;
        case BridgeTransactionType.RELEASE:
            return (chain ? i18n.t('Release from {chain}', { chain }) : i18n.t('Release')) as string;
        default:
            throw new Error(`Unknown bridge transaction type: ${type}`);
    }
}

function hexToDecimal(hex: string): string {
    return BigInt(`0x${hex}`).toString();
}

function getChainName(chainIdHex: string): string {
    const id = hexToDecimal(chainIdHex);
    return EVM_CHAINS[id] || i18n.t('EVM chain {id}', { id }) as string;
}
