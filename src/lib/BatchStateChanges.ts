import type { StateTree } from 'pinia';
import { pinia } from '../pinia';

/**
 * Apply many in-place changes to a store's state at once. Every single change to the state synchronously triggers the
 * deep watcher of sync store subscriptions, like the ones persisting the stores (see storage.ts), which traverses the
 * entire state, such that individually changing many entries of a large dictionary, like transactions, takes quadratic
 * time. This is also the case within $patch, which only mutes the subscriptions, but not their watchers. Therefore,
 * detach the state from pinia while changing it, such that the state is only traversed once, when it's re-attached.
 * Components still get notified of the changes.
 *
 * Store subscriptions are called once, after all changes, and never with the detached state, as $patch mutes them.
 * The changes must be synchronous, and must access the state via the passed parameter, not via store.$state.
 */
export function batchStateChanges<State extends StateTree>(
    store: { $id: string, $patch(mutator: ((state: any) => void) | Record<string, never>): void },
    change: (state: State) => void,
) {
    try {
        store.$patch((state: State) => {
            // Not via store.$state, as assigning to that merges into the current state instead of replacing it.
            pinia.state.value[store.$id] = {};
            try {
                change(state);
            } finally {
                pinia.state.value[store.$id] = state;
            }
        });
    } catch (error) {
        store.$patch({}); // $patch leaves subscriptions muted if the mutator throws. A successful $patch unmutes them.
        throw error;
    }
}
