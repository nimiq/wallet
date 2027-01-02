/* eslint-disable max-classes-per-file */

import { get as idbGet, set as idbSet, del as idbDel } from 'idb-keyval';
import idbReady from 'safari-14-idb-fix';
import { set } from 'vue';
import type { WatchOptionsBase } from 'vue';
import type { Store, StateTree } from 'pinia';
import { useTransactionsStore } from './stores/Transactions';
import { useAddressStore } from './stores/Address';
import { useAccountStore } from './stores/Account';
import { useSettingsStore } from './stores/Settings';
import { useAccountSettingsStore } from './stores/AccountSettings';
import { useContactsStore } from './stores/Contacts';
import { useFiatStore, guessUserCurrency } from './stores/Fiat';
import { useProxyStore } from './stores/Proxy';
import { useBtcAddressStore } from './stores/BtcAddress';
import { useBtcTransactionsStore } from './stores/BtcTransactions';
import { useBtcLabelsStore } from './stores/BtcLabels';
import { usePolygonAddressStore } from './stores/PolygonAddress';
import { useUsdcContactsStore } from './stores/UsdcContacts';
import { useUsdcTransactionsStore } from './stores/UsdcTransactions';
import { useUsdtContactsStore } from './stores/UsdtContacts';
import { useUsdtTransactionsStore } from './stores/UsdtTransactions';
import { useSwapsStore } from './stores/Swaps';
import {
    useGaslessPaymentsStore,
    GaslessPaymentsState,
    migrateGaslessPaymentsState,
} from './stores/GaslessPayments';
import { useBankStore } from './stores/Bank';
import { useKycStore } from './stores/Kyc';
import { useStakingStore } from './stores/Staking';
import { useConfig } from './composables/useConfig';
import { useGeoIp } from './composables/useGeoIp';
import { ENV_TEST, ENV_DEV } from './lib/Constants';
import { reportToSentry } from './lib/Sentry';

const StorageKeys = {
    TRANSACTIONS: 'wallet_transactions_v01',
    ACCOUNTINFOS: 'wallet_accounts_v01',
    ADDRESSINFOS: 'wallet_addresses_v01',
    SETTINGS: 'wallet_settings_v01',
    ACCOUNTSETTINGS: 'wallet_accountsettings_v00',
    FIAT: 'wallet_exchange-rates_v01',
    DEPRECATED_CASHLINKS: 'wallet_cashlinks_v01', // TODO deprecated; remove in the future
    PROXIES: 'wallet_proxies_v01',
    BTCTRANSACTIONS: 'wallet_btctransactions_v01',
    BTCADDRESSINFOS: 'wallet_btcaddresses_v01',
    POLYGONADDRESSINFOS: 'wallet_usdcaddresses_v01', // Legacy value to not delete all user's Polygon addresses
    USDCTRANSACTIONS: 'wallet_usdctransactions_v01',
    USDTTRANSACTIONS: 'wallet_usdttransactions_v01',
    SWAPS: 'wallet_swaps_v01',
    GASLESSPAYMENTS: 'wallet_gaslesspayments_v00',
    BANK: 'wallet_bank_v01',
    KYC: 'wallet_kyc_v00',
    STAKING: 'wallet_staking_v00',
};

const PersistentStorageKeys = {
    CONTACTS: 'wallet_contacts_v01',
    BTCLABELS: 'wallet_btclabels_v01',
    USDCCONTACTS: 'wallet_usdccontacts_v01',
    USDTCONTACTS: 'wallet_usdtcontacts_v01',
};

// Testnet version, identified by genesis date encoded as ISO string.
const TESTNET_VERSION_LOCALSTORAGE_KEY = 'testnet-version';

const unsubscriptions: (() => void)[] = [];

interface StorageBackend {
    get<ResultType>(key: string): Promise<ResultType | undefined>;
    set(key: string, value: any): Promise<void>;
    del(key: string): Promise<void>;
}

class IndexedDBStorage {
    private static lastError = '';

    static async get<ResultType>(key: string) {
        return idbGet<ResultType>(key);
    }

    static async set(key: string, value: any) {
        try {
            return await idbSet(key, value);
        } catch (error) {
            // TODO: Handle quota-errors with a user notification
            const message = error instanceof Error ? error.message : error as string;

            if (this.lastError !== message) {
                this.lastError = message;
                throw error;
            }
            return undefined;
        }
    }

    static async del(key: string) {
        return idbDel(key);
    }
}

class LocalStorageStorage {
    private static lastError = '';

    static async get<ResultType>(key: string) {
        const stored = localStorage.getItem(key);
        if (!stored) return undefined;
        return JSON.parse(stored) as ResultType;
    }

    static async set(key: string, value: any) {
        try {
            return localStorage.setItem(key, JSON.stringify(value));
        } catch (error) {
            // TODO: Handle quota-errors with a user notification
            const message = error instanceof Error ? error.message : error as string;

            if (this.lastError !== message) {
                this.lastError = message;
                throw error;
            }
            return undefined;
        }
    }

    static async del(key: string) {
        return localStorage.removeItem(key);
    }
}

let Storage: StorageBackend;

export async function initStorage() {
    const { config } = useConfig();

    try {
        await idbReady();
        await migrateToIdb();
        Storage = IndexedDBStorage;
    } catch (error) {
        reportToSentry(error);
        Storage = LocalStorageStorage;
    }

    const transactionsStore = useTransactionsStore();
    const btcTransactionsStore = useBtcTransactionsStore();
    const usdcTransactionsStore = useUsdcTransactionsStore();
    const usdtTransactionsStore = useUsdtTransactionsStore();
    const proxyStore = useProxyStore();
    const stakingStore = useStakingStore();

    await Promise.all([
        initStoreStore(
            useSettingsStore(),
            StorageKeys.SETTINGS,
            (state) => state, // this is the default, but we still provide it for ts type inference
            (storedSettings) => ({
                ...storedSettings,
                updateAvailable: false,
                btcDecimals: storedSettings.btcDecimals === 3 ? 5 : storedSettings.btcDecimals,
            }),
        ),
        initStoreStore(
            useAccountSettingsStore(),
            StorageKeys.ACCOUNTSETTINGS,
            (state) => state.settings,
            (storedAccountSettings) => ({ settings: storedAccountSettings }),
        ),
        initStoreStore(
            useFiatStore(),
            StorageKeys.FIAT,
            (state) => state, // this is the default, but we still provide it for ts type inference
            (storedFiatState) => {
                if (storedFiatState.timestamp && Math.abs(Date.now() - storedFiatState.timestamp) > 10 * 60 * 1000) {
                    // Discard stored exchange rates if they're older than 10 minutes.
                    storedFiatState.timestamp = 0;
                    storedFiatState.exchangeRates = {};
                }
                return storedFiatState;
            },
        ).then((storedFiatState) => {
            if (storedFiatState) return;
            // Get location from GeoIP service to set initial fiat currency. We do this in the background to not block
            // app startup. There is theoretically a race condition between the geo ip check and the Wallet redirecting
            // to the Hub Onboarding if there are no accounts present. However, the accounts are fetched in syncFromHub
            // which is only started after the storages are initialized (see main.ts), and involves loading the Hub
            // iframe, such that we can expect the geo ip check to resolve before that.
            useGeoIp().locate().then((location) => {
                if (!location.country) return;
                useFiatStore().$state.currency = guessUserCurrency(location.country);
            }).catch((error) => {
                // eslint-disable-next-line no-console
                console.debug(`Failed to locate user for fiat currency: ${error.message || error}`);
            });
        }),
        initStoreStore(useSwapsStore(), StorageKeys.SWAPS),
        initStoreStore(
            useGaslessPaymentsStore(),
            StorageKeys.GASLESSPAYMENTS,
            (state) => state,
            (storedState: GaslessPaymentsState) => migrateGaslessPaymentsState(storedState),
        ),
        initStoreStore(useBankStore(), StorageKeys.BANK),
        initStoreStore(
            useKycStore(),
            StorageKeys.KYC,
            (state) => state, // this is the default, but we still provide it for ts type inference
            (storedKycState) => ({
                ...storedKycState,
                kycLimits: null,
            }),
        ),
        initStoreStore(useAccountStore(), StorageKeys.ACCOUNTINFOS),
        initStoreStore(useAddressStore(), StorageKeys.ADDRESSINFOS),
        initStoreStore(
            transactionsStore,
            StorageKeys.TRANSACTIONS,
            (state) => state.transactions,
            (storedTransactions) => ({ transactions: storedTransactions }),
        ),
        initStoreStore(
            useContactsStore(),
            PersistentStorageKeys.CONTACTS,
            (state) => state.contacts,
            (storedContacts) => ({ contacts: storedContacts }),
        ),
        initStoreStore(proxyStore, StorageKeys.PROXIES).then((storedProxies) => {
            if (!storedProxies) {
                // Migrate proxies over from deprecated Cashlink store, if it exists.
                return initStoreStore(proxyStore, StorageKeys.DEPRECATED_CASHLINKS);
            }
            // Proxies have already been migrated. Delete deprecated Cashlink store if it still exists.
            Storage.del(StorageKeys.DEPRECATED_CASHLINKS); // no need to await this
            return storedProxies;
        }),
        initStoreStore(useBtcAddressStore(), StorageKeys.BTCADDRESSINFOS),
        initStoreStore(useBtcLabelsStore(), PersistentStorageKeys.BTCLABELS),
        initStoreStore(
            btcTransactionsStore,
            StorageKeys.BTCTRANSACTIONS,
            (state) => state.transactions,
            (storedBtcTransactions) => ({ transactions: storedBtcTransactions }),
        ),
        initStoreStore(
            usePolygonAddressStore(),
            StorageKeys.POLYGONADDRESSINFOS,
            (state) => state, // this is the default, but we still provide it for ts type inference
            ({ addressInfos }) => {
                const mapped = Object.entries(addressInfos).map(([id, ai]) => [id, {
                    address: ai.address,
                    // Map old properties to new properties
                    // @ts-expect-error Old property no longer typed
                    balanceUsdcBridged: ai.balanceUsdcBridged ?? ai.balance ?? null,
                    // @ts-expect-error Old property no longer typed
                    balanceUsdc: ai.balanceUsdc ?? ai.nativeBalance ?? null,
                    balanceUsdtBridged: ai.balanceUsdtBridged ?? null,
                    // @ts-expect-error Old property no longer typed
                    pol: ai.pol ?? ai.matic ?? null,
                }] as [string, typeof ai]);
                return {
                    addressInfos: Object.fromEntries(mapped),
                };
            },
        ),
        initStoreStore(
            usdcTransactionsStore,
            StorageKeys.USDCTRANSACTIONS,
            (store) => store.transactions,
            (storedUsdcTransactions) => ({ transactions: storedUsdcTransactions }),
        ),
        initStoreStore(
            useUsdcContactsStore(),
            PersistentStorageKeys.USDCCONTACTS,
            (state) => state.contacts,
            (storedContacts) => ({ contacts: storedContacts }),
        ),
        initStoreStore(
            usdtTransactionsStore,
            StorageKeys.USDTTRANSACTIONS,
            (store) => store.transactions,
            (storedUsdtTransactions) => ({ transactions: storedUsdtTransactions }),
        ),
        initStoreStore(
            useUsdtContactsStore(),
            PersistentStorageKeys.USDTCONTACTS,
            (state) => state.contacts,
            (storedContacts) => ({ contacts: storedContacts }),
        ),
        initStoreStore(
            stakingStore,
            StorageKeys.STAKING,
            (state) => ({
                // Only serialize persistable state (avoid markRaw data)
                stakeByAddress: state.stakeByAddress,
                cachedMonthlyRewardsByAddress: Object.fromEntries(
                    Object.entries(state.cachedMonthlyRewardsByAddress).map(([address, rewardsMap]) => [
                        address,
                        Array.from(rewardsMap.entries()),
                    ]),
                ),
            }),
            (storedStakingState) => ({
                ...storedStakingState,
                // Convert Record<string, Array> back to Record<string, Map> after deserialization
                cachedMonthlyRewardsByAddress: Object.fromEntries(
                    Object.entries(storedStakingState.cachedMonthlyRewardsByAddress || {}).map(
                        ([address, rewardsArray]) => [
                            address,
                            new Map(rewardsArray as Array<[string, any]>),
                        ],
                    ),
                ) as Record<string, Map<string, any>>,
                // Reset non-persisted state
                chainValidators: {},
                apiValidators: {},
                stakingEventsByAddress: {},
                watchtowerJobByAddress: {},
            }),
        ),
    ]);

    // The account store and the address store have been loaded independently of each other. Ensure they are in a
    // consistent state.
    useAddressStore().ensureActiveAddressInActiveAccount();

    // Delete state related to outdated testnet versions that have been reset to a new genesis block.
    const isTestnet = config.environment === ENV_TEST || config.environment === ENV_DEV;
    const storedTestnetVersion = isTestnet ? localStorage.getItem(TESTNET_VERSION_LOCALSTORAGE_KEY) : null;
    const currentGenesis = config.staking.genesis;
    const currentTestnetVersion = currentGenesis.date.toISOString();
    if (isTestnet && storedTestnetVersion !== currentTestnetVersion) {
        // Outdated data is data later than the new genesis block's height, which is the height to which the testnet was
        // reset via the new genesis block.
        const hasOutdatedTransaction = Object.values(transactionsStore.$state.transactions).some((transaction) =>
            (transaction.blockHeight || transaction.validityStartHeight) > currentGenesis.height);

        if (hasOutdatedTransaction) {
            // While it would be sufficient to only delete data since the new genesis block height, we clear all storage
            // nonetheless. Clearing only select data would not only require clearing the transactions after the genesis
            // block height, but also associated swaps, staking events, cached balances, and the like, such that it's
            // easier to simply clear and re-sync all data. It's also just testnet data after all.
            // eslint-disable-next-line no-console
            console.log(`Reset outdated testnet data for version ${storedTestnetVersion}`);
            if (await clearStorage()) {
                // Ready for the new testnet version, if clearing succeeded.
                localStorage.setItem(TESTNET_VERSION_LOCALSTORAGE_KEY, currentTestnetVersion);
            }
            window.location.reload(); // re-sync new testnet, or retry clearing storage if failed
            return;
        }

        localStorage.setItem(TESTNET_VERSION_LOCALSTORAGE_KEY, currentTestnetVersion);
    }

    // Fetch missing exchange rates.
    transactionsStore.calculateFiatAmounts();
    btcTransactionsStore.calculateFiatAmounts();
    usdcTransactionsStore.calculateFiatAmounts();
    usdtTransactionsStore.calculateFiatAmounts();
    stakingStore.calculateMonthlyFiatValues();
}

async function initStoreStore<State extends StateTree, StoredState>(
    store: Store<string, State>,
    storageKey: string,
    writeTransform: (state: State) => StoredState = (state: State) => state,
    // By default, the state is stored as is, i.e. StoredState is State.
    readTransform: (storedState: StoredState) => Partial<State> = (storedState) => storedState as Partial<State>,
): Promise<StoredState | undefined> {
    const storedState = await Storage.get<StoredState>(storageKey);
    if (storedState) {
        // Not store.$patch, which adds keys that are new to the state, like the entries of stored dictionaries such as
        // addressInfos, by plain assignment. In Vue 2, that leaves them non-reactive, such that changes to them, like
        // balance updates, neither updated the UI nor triggered the subscription below.
        mergeReactively(store.$state, readTransform(storedState));
    }
    unsubscriptions.push(
        // Write state back to storage on changes. Sync flush, to persist every change immediately, and because pinia
        // pauses subscriptions with the default flush after $patch calls, until the next tick. The cast is necessary
        // because pinia's types pick up Vue 2.7's options API WatchOptions, which do not include flush.
        store.$subscribe(
            () => Storage.set(storageKey, writeTransform(store.$state as State)),
            { flush: 'sync' } as WatchOptionsBase & { detached?: boolean },
        ),
    );
    return storedState;
}

// Merges like pinia's patch, recursing into plain objects and replacing other values, but adds new keys reactively.
function mergeReactively(state: Record<string, any>, patch: Record<string, any>) {
    for (const [key, value] of Object.entries(patch)) {
        // Set each entry of the state only once, with the fully merged value, instead of setting nested keys one by
        // one. Every change to the state synchronously triggers the deep watchers of sync subscriptions, which traverse
        // the entire state, such that adding entries of large dictionaries, like transactions, individually would take
        // quadratic time if the store is already subscribed to.
        set(state, key, mergeValues(state[key], value));
    }
}

// Returns the merged value as a new object, without modifying current.
function mergeValues(current: unknown, patch: unknown): unknown {
    if (!isPlainObject(current) || !isPlainObject(patch)) return patch;
    const merged = { ...current };
    for (const [key, value] of Object.entries(patch)) {
        merged[key] = mergeValues(current[key], value);
    }
    return merged;
}

function isPlainObject(value: unknown): value is Record<string, any> {
    return Object.prototype.toString.call(value) === '[object Object]'
        && typeof (value as { toJSON?: unknown }).toJSON !== 'function';
}

export async function clearStorage(): Promise<boolean> {
    for (const unsub of unsubscriptions) {
        unsub();
    }
    // Delete transactions last, as initStorage's testnet reset detection is based on stored transactions, such that
    // an interrupted or failed clearing still gets detected and retried on the next app start.
    const keys = [
        ...Object.values(StorageKeys).filter((key) => key !== StorageKeys.TRANSACTIONS),
        StorageKeys.TRANSACTIONS,
    ];
    try {
        for (const key of keys) {
            await Storage.del(key); // eslint-disable-line no-await-in-loop
        }
        return true;
    } catch (error) {
        // eslint-disable-next-line no-console
        console.error('Failed to clear storage:', error);
        reportToSentry(error);
        return false;
    }
}

async function migrateToIdb() {
    if (!localStorage.getItem(StorageKeys.ACCOUNTINFOS)) return;

    const keys = Object.values(StorageKeys).concat(Object.values(PersistentStorageKeys));

    for (const key of keys) {
        const localState = localStorage.getItem(key);
        if (!localState) continue;
        await idbSet(key, JSON.parse(localState)); // eslint-disable-line no-await-in-loop
    }

    // Only remove localstorage items when all items have been migrated successfully.
    for (const key of keys) {
        localStorage.removeItem(key);
    }
}
