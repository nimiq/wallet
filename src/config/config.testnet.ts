import { SwapAsset } from '@nimiq/fastspot-api';
import { ENV_TEST } from '../lib/Constants';

// Note: you'll usually want to use the reactive variant exported by useConfig instead of the plain Config, especially
// in component templates (where the reactive config is also available as $config), computed props and watchers. Use of
// the reactive config is not possible in Vue 2 before the composition-api plugin has been registered.
//
// On this branch, the testnet config is for the public devnet of the NIM bridge, which runs the albatross-next-devnet
// branch of core-rs-albatross. Only NIM is enabled, and services that don't exist for the devnet are disabled.
export default {
    hubEndpoint: 'https://hub.bridge.nimiq-testnet.com',
    environment: ENV_TEST,
    nimiqNetwork: 'devalbatross',
    nimiqSeeds: [
        '/dns4/seed1.bridge.nimiq-testnet.com/tcp/8443/wss',
        '/dns4/seed2.bridge.nimiq-testnet.com/tcp/8443/wss',
        '/dns4/seed3.bridge.nimiq-testnet.com/tcp/8443/wss',
        '/dns4/seed4.bridge.nimiq-testnet.com/tcp/8443/wss',
    ],
    // Whether nimiq.watch, which provides the block explorer and the data for the history export, covers the network.
    nimiqExplorer: false,
    disableNetworkInteraction: false,
    showHelpButton: true,
    faucetEndpoint: 'https://faucet.bridge.nimiq-testnet.com',
    reportToSentry: false,
    enableBitcoin: false,
    pageVisibilityTxRefreshInterval: 2 * 60e3, // 2 minutes

    staking: {
        // Disabled, as there is no validators API, staking events API and watchtower for the devnet.
        enabled: false,
        prestakingStartBlock: 0,
        prestakingEndBlock: 0,
        transitionBlock: 0,
        validatorsApiBase: '',
        validatorsPath: '',
        stakeEventsEndpoint: '',
        // eslint-disable-next-line max-len
        // See https://github.com/nimiq/core-rs-albatross/blob/albatross-next-devnet/genesis/src/genesis/dev-albatross.toml
        genesis: {
            height: 21600,
            date: new Date('2026-12-15T22:04:43Z'),
            supply: 1_000_600_060_00000, // including the validator deposits
        },
    },

    albatrossWatchtower: {
        endpoint: '',
        username: '',
        password: '',
    },

    polygon: {
        enabled: false,
        // Set a feature to true to keep it visible, but show a maintenance warning instead.
        maintenance: {
            // Sending and receiving USDC and USDT, including Moonpay
            transfers: false,
            // Stablecoin swaps and refunds of their HTLCs
            swaps: true,
        },
        networkId: 80002,
        rpcEndpoint: '',
        rpcMaxBlockRange: 648_000, // 15 days - Maximum supported range by Alchemy?
        usdc_bridged: {
            tokenContract: '',
            transferContract: '', // v3
            htlcContract: '', // v3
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
        // Ethereum RPC endpoint for resolving Unstoppable Domains. Empty to not resolve domains.
        ethereumRpcEndpoint: '',
    },

    fastspot: {
        enabled: false, // Set to false to hide the swap feature.
        // List all assets that are supported and not currently under maintenance. Set to an empty list to keep the swap
        // feature visible, but show a maintenance warning.
        enabledSwapAssets: [] as SwapAsset[],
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
        feePercentage: 0.01, // 1%
        minFee: 0.50, // Euro
        minBuyAmount: 35, // Euro
        maxFreeAmount: 999, // Euro
        maxKycAmount: 4999, // Euro
    },

    ten31Pass: {
        enabled: false,
        apiEndpoint: 'https://test.pass.ten31.com',
        appId: 'e0d5cdbe-bdb6-41a1-83bf-72cf72dc48ac',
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
        splxScriptUrl: null,
        apiKey: 'pk_test_4cc61433-31dc-4020-b442-ba7b77cc9fa7',
    },

    coinify: {
        enabled: false,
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
