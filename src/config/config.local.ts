import { SwapAsset } from '@nimiq/fastspot-api';
import { ENV_DEV } from '../lib/Constants';

// Note: you'll usually want to use the reactive variant exported by useConfig instead of the plain Config, especially
// in component templates (where the reactive config is also available as $config), computed props and watchers. Use of
// the reactive config is not possible in Vue 2 before the composition-api plugin has been registered.
export default {
    hubEndpoint: `${window.location.protocol}//${window.location.hostname}:8080`,
    environment: ENV_DEV,
    nimiqNetwork: 'testalbatross',
    nimiqSeeds: [
        '/dns4/seed1.pos.nimiq-testnet.com/tcp/8443/wss',
        '/dns4/seed2.pos.nimiq-testnet.com/tcp/8443/wss',
        '/dns4/seed3.pos.nimiq-testnet.com/tcp/8443/wss',
        '/dns4/seed4.pos.nimiq-testnet.com/tcp/8443/wss',
    ],
    // Whether nimiq.watch, which provides the block explorer and the data for the history export, covers the network.
    nimiqExplorer: true,
    disableNetworkInteraction: false,
    showHelpButton: true,
    faucetEndpoint: 'https://faucet.pos.nimiq-testnet.com',
    reportToSentry: false,
    enableBitcoin: true,
    pageVisibilityTxRefreshInterval: 1 * 60e3, // 1 minute

    staking: {
        enabled: true,
        // The block heights determining the on-chain pre-staking window. All transactions inside this window count
        // for pre-staking.
        prestakingStartBlock: 3_023_730,
        prestakingEndBlock: 3_028_050,
        transitionBlock: 3_032_010,
        validatorsApiBase: 'https://validators-api-test.je-cf9.workers.dev',
        validatorsPath: '/api/v1/validators',
        stakeEventsEndpoint: 'https://v2.test.nimiqwatch.com/api/v2/staker/ADDRESS/events/restake-grouped',
        // See https://github.com/nimiq/core-rs-albatross/blob/albatross/genesis/src/genesis/test-albatross.toml
        genesis: {
            height: 3032010,
            date: new Date('2026-06-10T05:00:00Z'),
            supply: 12_030_755_339_52899,
        },
    },

    albatrossWatchtower: {
        endpoint: 'https://watchtower.pos.nimiq-testnet.com',
        username: 'nimiq',
        password: ALBATROSS_WATCHTOWER_PASSWORD_LOCAL, // injected in vue.config.js
    },

    polygon: {
        enabled: true,
        // Set a feature to true to keep it visible, but show a maintenance warning instead.
        maintenance: {
            // Sending and receiving USDC and USDT, including Moonpay
            transfers: false,
            // Stablecoin swaps and refunds of their HTLCs
            swaps: false,
        },
        networkId: 80002,
        rpcEndpoint: `wss://polygon-amoy.g.alchemy.com/v2/${ALCHEMY_API_KEY_LOCAL}`, // injected in vue.config.js
        rpcMaxBlockRange: 648_000, // 15 days - Maximum supported range by Alchemy?
        // eslint-disable-next-line max-len
        // rpcEndpoint: 'wss://shy-sparkling-wind.matic-testnet.discover.quiknode.pro/4461ca78cea96dd6a168a58d8fc30a021cabf01d/',
        usdc_bridged: {
            /** @deprecated */
            tokenContract: '',
            /** @deprecated */
            transferContract: '', // v3
            /** @deprecated */
            htlcContract: '', // v3
            /**
             * **At which block to stop the reverse transaction-history scan**
             *
             * Address history is looked up in reverse, stopping when both the address's nonce and balance become zero.
             * To limit the duration and number of blocks that need to be scanned, we configure this number as the block
             * height at which the Wallet's USDC-integration was launched in the network that this config is for.
             *
             * This means, if an address was already used for USDC-on-Polygon before we launched the USDC-integration,
             * those transfers will not show up in the transaction history. That should not matter for almost all our
             * users. Most likely users to encounter missing txs could be Ledger users who used their USDC account
             * before. This is a trade-off we have to make for performance. The balance displayed for all users will be
             * correct, however.
             *
             * Set to `0` to disable early stopping.
             */
            earliestHistoryScanHeight: 13320830, // Block when Wallet was switched to Amoy testnet
        },
        usdc: {
            tokenContract: '0x41E94Eb019C0762f9Bfcf9Fb1E58725BfB0e7582',
            transferContract: '', // v1
            htlcContract: '',
            earliestHistoryScanHeight: 13320830, // Block when Wallet was switched to Amoy testnet
        },
        usdt_bridged: {
            tokenContract: '0x1616d425Cd540B256475cBfb604586C8598eC0FB',
            transferContract: '',
            htlcContract: '',
            earliestHistoryScanHeight: 13320830, // Block when USDT was added to the Wallet
        },
        // Gasless USDC transfers on the Amoy deployment of https://github.com/NimiqToolbox/gas-abstraction
        gasless: {
            /**
             * The GaslessTransfer deployments, as in the Keyguard. New payments go through the first one. The others
             * stay for the transaction history, and to decide payments signed for them. Each relay submits to the
             * contract of its deployment only, so the relay of a request selects its deployment, and a relay must not
             * be in more than one deployment. More than one relay of a deployment allows a relay key rotation.
             */
            deployments: [{
                transferContract: '0xe5D40efb4a89F6D3aDd07D8881F4b372f02c8075',
                relayUrl: 'https://relayer76578h-productionsada-a8e3.up.railway.app',
                relays: ['0x6465e47837DB340D8Ac465E2F58cD6c08b275965'],
                deployBlock: 51892077,
            }],
            maxAcceptableFee: 0.5e6,
            // The tokens of the test deployment, which the relay has to list exactly. Mainnet pins the SDK's
            // POLYGON_TOKENS instead.
            testTokens: {
                // Circle's test USDC (`usdc.tokenContract`), whose EIP-712 domain is named `USDC`, unlike on mainnet
                usdcDomainName: 'USDC',
                // The deployment's mock USDT0. It is not the Wallet's USDT (`usdt_bridged.tokenContract`), which
                // therefore cannot be sent, and which the Keyguard rejects on this network.
                usdt0Contract: '0xfA9Dabbf3C68a126a627ad48098700DFc6F27c82',
            } as { usdcDomainName: string, usdt0Contract: string } | null,
            // Contracts that cannot move tokens sent to them, in addition to the ones in this config
            deniedRecipients: [] as string[],
        },
        // The former USDC.e to USDC conversion, for the transaction history
        usdcConversion: {
            swapContract: '',
        },
    },

    unstoppableDomains: {
        // Ethereum RPC endpoint for resolving Unstoppable Domains. The API key is injected in vue.config.js.
        ethereumRpcEndpoint: `https://eth-goerli.g.alchemy.com/v2/${ALCHEMY_ETH_API_KEY_LOCAL}`,
    },

    fastspot: {
        enabled: true, // Set to false to hide the swap feature.
        // List all assets that are supported and not currently under maintenance. Set to an empty list to keep the swap
        // feature visible, but show a maintenance warning.
        enabledSwapAssets: [SwapAsset.NIM, SwapAsset.BTC] as SwapAsset[],
        apiEndpoint: 'https://api.test.fastspot.io/fast/v1',
        // This is a publishable key
        apiKey: 'd011aeea-41cf-4c05-a31d-436495bed9b7',
        watchtowerEndpoint: 'https://watch.fastspot.io/test',
        feePercentage: 0.0025, // 0.25%
        sepaFee: 0, // Euro
    },

    oasis: {
        underMaintenance: true,
        apiEndpoint: 'https://api-sandbox.nimiqoasis.com/v1',
        feePercentage: 0.01, // 1% - only used for estimate creation
        minFee: 0.50, // Euro
        minBuyAmount: 35, // Euro
        maxFreeAmount: 999, // Euro
        maxKycAmount: 4999, // Euro
    },

    ten31Pass: {
        enabled: false,
        apiEndpoint: window.sessionStorage['use-local-kyc-server'] // switch that can be set to use local kyc server
            // Note that locally signed grants are not actually eligible for higher limits on the deployed Fastspot and
            // OASIS test instances because they don't exist in the deployed TEN31 Pass's database.
            ? `http://${window.location.hostname}:8082`
            : 'https://test.pass.ten31.com',
        appId: window.location.protocol === 'https:'
            ? 'ecf6f03e-7af0-4af8-a4a8-c3a8cc16e168'
            : 'acd38dfa-f77b-4c40-b6b1-f461bf47f9d4',
        services: {
            s3: {
                // Fastspot test instance
                serviceId: '6cc93627-6b35-4c3f-9763-f03fe749631c',
                usageIds: {
                    swap: '2b099ff4-6ab8-45f4-a872-af8a321790a8',
                },
            },
            oasis: {
                // OASIS sandbox
                serviceId: '1bb1475f-4535-4019-b0a8-7e07486e9b6a',
                usageIds: {
                    clearing: 'fb4f315c-15d0-4b78-8f63-6838de698e96',
                    settling: '016db75e-b86e-4a8d-83aa-74cc7d80dc03',
                },
            },
        },
    },

    moonpay: {
        enabled: false,
        // This is a publishable key
        clientApiKey: 'pk_test_N3px5sgYEnrWtGxAkXHNoVno3At9ZYO',
        signatureEndpoint: 'https://moosign.nimiq.network',
    },

    simplex: {
        enabled: false,
        formScriptUrl: 'https://iframe.sandbox.test-simplexcc.com/form-sdk.js',
        sdkScriptUrl: 'https://cdn.test-simplexcc.com/sdk/v1/js/sdk.js',
        splxScriptUrl: null as string | null,
        apiKey: 'pk_test_0c3e2ecd-1546-4068-ae01-d49382e1266a',
    },

    coinify: {
        enabled: true,
        widgetUrl: 'https://trade-ui.sandbox.coinify.com',
        partnerId: '39f9f437-44b7-4a8b-a858-f512d14ec9c5', // sandbox partner ID
    },

    nimiqPay: {
        cosignerPublicKeys: [
            'c1534c708122968212c6709526801d18218ce9303590f2bca473213d99b24aaf',
            '1a0fc4eb1376b604c7df66d098b29bbb2fcfd68ef328ce98ae0f7d19f4f6d456',
        ],
    },

    matomo: {
        enabled: false,
        host: '',
        siteId: 0,
    },
};
