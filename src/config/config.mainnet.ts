import { SwapAsset } from '@nimiq/fastspot-api';
import { ENV_MAIN } from '../lib/Constants';

// Note: you'll usually want to use the reactive variant exported by useConfig instead of the plain Config, especially
// in component templates (where the reactive config is also available as $config), computed props and watchers. Use of
// the reactive config is not possible in Vue 2 before the composition-api plugin has been registered.
export default {
    hubEndpoint: 'https://hub.nimiq.com',
    environment: ENV_MAIN,
    nimiqNetwork: 'mainalbatross',
    nimiqSeeds: [
        '/dns4/aurora.seed.nimiq.com/tcp/443/wss',
        '/dns4/catalyst.seed.nimiq.network/tcp/443/wss',
        '/dns4/cipher.seed.nimiq-network.com/tcp/443/wss',
        '/dns4/eclipse.seed.nimiq.cloud/tcp/443/wss',
        '/dns4/lumina.seed.nimiq.systems/tcp/443/wss',
        '/dns4/nebula.seed.nimiq.com/tcp/443/wss',
        '/dns4/nexus.seed.nimiq.network/tcp/443/wss',
        '/dns4/polaris.seed.nimiq-network.com/tcp/443/wss',
        '/dns4/photon.seed.nimiq.cloud/tcp/443/wss',
        '/dns4/pulsar.seed.nimiq.systems/tcp/443/wss',
        '/dns4/quasar.seed.nimiq.com/tcp/443/wss',
        '/dns4/solstice.seed.nimiq.network/tcp/443/wss',
        '/dns4/vortex.seed.nimiq.cloud/tcp/443/wss',
        '/dns4/zenith.seed.nimiq.systems/tcp/443/wss',
    ],
    // Whether nimiq.watch, which provides the block explorer and the data for the history export, covers the network.
    nimiqExplorer: true,
    disableNetworkInteraction: false,
    showHelpButton: true,
    faucetEndpoint: '',
    reportToSentry: true,
    enableBitcoin: true,
    pageVisibilityTxRefreshInterval: 5 * 60e3, // 5 minutes

    staking: {
        enabled: true,
        // The block heights determining the on-chain pre-staking window. All transactions inside this window count
        // for pre-staking.
        prestakingStartBlock: 3_392_200, // 2024-10-06T02:53:18Z
        prestakingEndBlock: 3_456_000, // ~2024-11-19T16:00:00Z
        transitionBlock: 3_456_000,
        validatorsApiBase: 'https://validators-api-main.je-cf9.workers.dev',
        validatorsPath: '/api/v1/validators',
        stakeEventsEndpoint: 'https://v2.nimiqwatch.com/api/v2/staker/ADDRESS/events/restake-grouped',
        // See https://github.com/nimiq/core-rs-albatross/blob/albatross/genesis/src/genesis/main-albatross.toml
        genesis: {
            height: 3456000,
            date: new Date('2024-11-19T16:00:00Z'),
            supply: 12_893_109_654_06244,
        },
    },

    albatrossWatchtower: {
        endpoint: 'https://aegis.watchtower.nimiq.systems',
        username: 'watchtower',
        password: ALBATROSS_WATCHTOWER_PASSWORD_MAINNET, // injected in vue.config.js
    },

    polygon: {
        enabled: true,
        // Set a feature to true to keep it visible, but show a maintenance warning instead.
        maintenance: {
            // Sending and receiving USDC and USDT, including Moonpay
            transfers: false,
            // Stablecoin swaps and refunds of their HTLCs
            swaps: true,
        },
        networkId: 137,
        rpcEndpoint: `wss://polygon-mainnet.g.alchemy.com/v2/${ALCHEMY_API_KEY_MAINNET}`, // injected in vue.config.js
        rpcMaxBlockRange: 648_000, // 15 days - Maximum supported range by Alchemy?
        usdc_bridged: {
            tokenContract: '0x2791Bca1f2de4661ED88A30C99A7a9449Aa84174',
            transferContract: '0x98E69a6927747339d5E543586FC0262112eBe4BD',
            htlcContract: '0xF615bD7EA00C4Cc7F39Faad0895dB5f40891359f',
            earliestHistoryScanHeight: 39624290, // see config.local.ts
        },
        usdc: {
            tokenContract: '0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359',
            transferContract: '0x3157d422cd1be13AC4a7cb00957ed717e648DFf2',
            htlcContract: '0x0cFD862bE942846Cebad797d7c1BC6e47714959b',
            earliestHistoryScanHeight: 45319261, // Native USDC contract creation block
        },
        usdt_bridged: {
            tokenContract: '0xc2132D05D31c914a87C6611C10748AEb04B58e8F',
            transferContract: '0x98E69a6927747339d5E543586FC0262112eBe4BD',
            htlcContract: '0xF615bD7EA00C4Cc7F39Faad0895dB5f40891359f',
            earliestHistoryScanHeight: 63189500, // Block when USDT was added to the Wallet
        },
        // Gasless USDC/USDT0 transfers, see https://github.com/NimiqToolbox/gas-abstraction
        gasless: {
            /**
             * The GaslessTransfer deployments, as in the Keyguard. New payments go through the first one. The others
             * stay for the transaction history, and to decide payments signed for them. Each relay submits to the
             * contract of its deployment only, so the relay of a request selects its deployment, and a relay must not
             * be in more than one deployment. More than one relay of a deployment allows a relay key rotation.
             */
            deployments: [{
                transferContract: '0x7d049246587AB0f61C89482514e13cCE31AF89b3', // v3
                relayUrl: 'https://nim-gasless-relayer.up.railway.app',
                relays: ['0xc897f4060C77A0D5854346C64fC60FaC0f98D1bf'],
                deployBlock: 98752478,
            }, {
                transferContract: '0x5A3a650fCf35639153aA6bA9aa3e870DAED56199', // v3 preview
                relayUrl: 'https://relayer-polygon-production.up.railway.app',
                relays: ['0x6465e47837DB340D8Ac465E2F58cD6c08b275965'],
                deployBlock: 95893586,
            }],
            // The highest relay fee the user is asked to sign, same as in the Keyguard. The contract does not cap the
            // fee.
            maxAcceptableFee: 0.5e6,
            // Only for test deployments: mainnet pins the SDK's POLYGON_TOKENS
            testTokens: null as { usdcDomainName: string, usdt0Contract: string } | null,
            // Contracts that cannot move tokens sent to them, in addition to the ones in this config (as in the
            // Keyguard)
            deniedRecipients: [
                '0x3c870b039BF82D2F883b6E89D41d06d26b9F4486', // OpenGSN USDT cashlink, never used
                '0xbfbE31E6c57B09A8130d427B9E3E23ed5aB6cd1D', // GaslessTransfer v2
                '0xA0df3CdF124d7101a67ebE5b1b97D222505De9D6', // GaslessTransfer v1
            ] as string[],
        },
        // The former USDC.e to USDC conversion, for the transaction history
        usdcConversion: {
            swapContract: '0xfAbBed813017bF535b40013c13b8702638aC25CD',
        },
    },

    unstoppableDomains: {
        // Ethereum RPC endpoint for resolving Unstoppable Domains. The API key is injected in vue.config.js.
        ethereumRpcEndpoint: `https://eth-mainnet.g.alchemy.com/v2/${ALCHEMY_ETH_API_KEY_MAINNET}`,
    },

    fastspot: {
        enabled: true, // Set to false to hide the swap feature.
        // List all assets that are supported and not currently under maintenance. Set to an empty list to keep the swap
        // feature visible, but show a maintenance warning.
        enabledSwapAssets: [SwapAsset.NIM, SwapAsset.BTC] as SwapAsset[],
        apiEndpoint: 'https://api.go.fastspot.io/fast/v1',
        // This is a publishable key
        apiKey: 'c20d43d0-8f60-4fca-a298-85e80f64d042',
        watchtowerEndpoint: 'https://watch.fastspot.io/main',
        feePercentage: 0.0025, // 0.25%
        sepaFee: 0.25, // Euro
    },

    oasis: {
        underMaintenance: true,
        apiEndpoint: 'https://oasis.ten31.com/v1',
        feePercentage: 0.01, // 1%
        minFee: 1, // Euro
        minBuyAmount: 5, // Euro
        maxFreeAmount: 999, // Euro
        maxKycAmount: 4999, // Euro
    },

    ten31Pass: {
        enabled: false,
        apiEndpoint: 'https://pass.ten31.com',
        appId: '',
        services: {},
    },

    moonpay: {
        enabled: false,
        // This is a publishable key
        clientApiKey: 'pk_live_fBJsMWLtYLqqRR1mtw8mr4fQ7lCMakNL',
        signatureEndpoint: 'https://moosign.nimiq.network',
    },

    simplex: {
        enabled: true,
        formScriptUrl: 'https://iframe.simplex-affiliates.com/form-sdk.js',
        sdkScriptUrl: 'https://cdn.simplex.com/sdk/v1/js/sdk.js',
        splxScriptUrl: 'https://checkout.simplexcc.com/splx.js',
        apiKey: 'pk_live_c33fd2b9-39e7-472b-8330-f96a9ff07573',
    },

    coinify: {
        enabled: true,
        widgetUrl: 'https://trade-ui.coinify.com',
        partnerId: '39f9f437-44b7-4a8b-a858-f512d14ec9c5',
    },

    nimiqPay: {
        cosignerPublicKeys: [
            '91b21f4b100273bd7034f6369c29d1f7ba72dba7de6720ad3cd8b81916218913',
            '12636363d6bbaa599bef8997a2c8e20dd6464b635aba3e6fd8fafc55a58dba3a',
        ],
    },

    matomo: {
        enabled: true,
        host: 'https://stats.nimiq-network.com',
        siteId: 214,
    },
};
