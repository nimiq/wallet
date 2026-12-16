import type { StateTree } from 'pinia';

/**
 * Apply many in-place changes to a store's state at once. Every single change to the state synchronously triggers
 * pinia's deep watcher, which traverses the entire state, such that individually changing many entries of a large
 * dictionary, like transactions, takes quadratic time. Therefore, detach the state from the store while changing it,
 * such that pinia only traverses it once, when it's re-attached. Components still get notified of the changes.
 *
 * Store subscriptions are not triggered by the changes, and need to be notified manually via store.patch({}).
 * The changes must be synchronous, and must access the state via the passed parameter, not via the store.
 *
 * TODO this is likely not necessary in newer pinia versions, which don't watch the state synchronously.
 */
export function batchStateChanges<State extends StateTree>(store: { state: State }, change: (state: State) => void) {
    const { state } = store;
    store.state = {} as State; // Replacing the entire state does not trigger store subscriptions.
    try {
        change(state);
    } finally {
        store.state = state;
    }
}
