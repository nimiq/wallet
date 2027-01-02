import { computed, Ref } from 'vue';
import { useSettingsStore } from '../stores/Settings';
import { twoDigit } from '../lib/NumberFormatting';

// Shared between all usages. Must not be created within a component's setup, as Vue would then stop updating it once
// that component gets unmounted.
const monthFormatter = computed(() => new Intl.DateTimeFormat(useSettingsStore().language, { month: 'short' }));

/**
 * @param timestamp - timestamp in milliseconds
 */
export function useFormattedDate(timestamp: Ref<number | undefined>) {
    const date = computed(() => timestamp.value && new Date(timestamp.value));
    const dateDay = computed(() => date.value && twoDigit(date.value.getDate()));
    const dateMonth = computed(() => date.value && monthFormatter.value.format(date.value));
    const dateTime = computed(() => date.value
        && `${twoDigit(date.value.getHours())}:${twoDigit(date.value.getMinutes())}`);

    return {
        dateDay,
        dateMonth,
        dateTime,
    };
}
