import { useConfig } from '../../composables/useConfig';

export type GaslessDeployment = ReturnType<typeof useConfig>['config']['polygon']['gasless']['deployments'][number];

/** Every GaslessTransfer deployment the Wallet accepts, see `polygon.gasless.deployments` in the config. */
export function getGaslessDeployments(): GaslessDeployment[] {
    return useConfig().config.polygon.gasless.deployments;
}

/** The deployment new payments go through, if any is configured. */
export function getCurrentGaslessDeployment(): GaslessDeployment | undefined {
    return getGaslessDeployments()[0];
}

/** The deployment of a relay address. Each relay submits to the contract of its deployment only. */
export function getGaslessDeploymentOfRelay(relay: string): GaslessDeployment | undefined {
    return getGaslessDeployments().find(({ relays }) => relays.some(
        (address) => address.toLowerCase() === relay.toLowerCase(),
    ));
}

export function isSameGaslessDeployment(a: GaslessDeployment | undefined, b: GaslessDeployment | undefined) {
    return !!a && !!b && a.transferContract.toLowerCase() === b.transferContract.toLowerCase();
}

export function isGaslessRelay(address: string) {
    return !!getGaslessDeploymentOfRelay(address);
}
