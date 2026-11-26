<template>
    <div class="staking-info-page flex-column" ref="root$">
        <PageHeader :backArrow="false">
            <template v-if="validator">
                {{ $t('Staking overview') }}
            </template>
            <template v-else>
                {{ $t('Staking') }}
            </template>
            <template #more>
                <div class="validator-info-bar flex-row" v-if="validator">
                    <ValidatorInfoBar :validator="validator" @click="$emit('selectValidator', validator)" />
                </div>
            </template>
        </PageHeader>
        <PageBody class="flex-column">
            <div class="flex-row amounts" v-if="stake">
                <RoundStakingIcon color="green" />
                <div class="flex-column flex-grow" v-if="stakedBalance">
                    <div class="amount-staked">
                        <Amount :amount="stakedBalance" value-mask />
                        <span class="sm-hidden">&nbsp;{{ $t('staked') }}</span>
                    </div>
                    <div class="amount-staked-fiat flex-row">
                        <FiatConvertedAmount :amount="stakedBalance" value-mask />
                        <span class="dot"></span>
                        <span>{{ percentage }}%</span>
                    </div>
                </div>
                <div class="flex-column">
                    <Tooltip
                        :disabled="!isStakeDeactivating && !pendingOperation"
                        preferredPosition="bottom left"
                        :container="root$"
                        class="adjust-stake"
                    >
                        <template #trigger>
                            <button
                                class="nq-button-s"
                                @click="$emit('adjust-stake')"
                                :disabled="isStakeDeactivating || !!pendingOperation"
                            >
                                <span class="sm-hidden">{{ $t('Adjust Stake') }}</span>
                                <span class="hidden sm-visible">{{ $t('Adjust') }}</span>
                            </button>
                        </template>
                        <span v-if="isSwitchingValidator">
                            {{ $t("You can't adjust your stake during a validator switch") }}
                        </span>
                        <span v-else>{{ $t("You can't adjust your stake while you're unstaking") }}</span>
                    </Tooltip>
                </div>
            </div>
            <div class="flex-row rewards-and-chart" v-if="stake">
                <div class="flex-column nq-green-bg rewards">
                    <h2 class="flex-row nq-label flex-grow">{{ $t('Rewards') }}</h2>
                    <div class="amount-row flex-row row">
                        <template v-if="restakingRewards !== null && restakingRewards !== undefined">
                            +<Amount :amount="restakingRewards" value-mask />
                        </template>
                        <div v-else class="amount-loading-placeholder"></div>
                    </div>
                    <div class="details-row flex-row row">
                        <div
                            v-if="totalRewardsFiatValue === null || totalRewardsFiatValue === undefined"
                            class="amount-loading-placeholder"
                        ></div>
                        <FiatAmount
                            v-else-if="totalRewardsFiatValue !== Constants.FIAT_PRICE_UNAVAILABLE"
                            :amount="totalRewardsFiatValue"
                            :currency="fiatCurrency"
                            value-mask
                        />
                        <span v-else class="fiat-unavailable">{{ $t('Fiat value unavailable') }}</span>
                    </div>
                </div>
                <div class="flex-column flex-grow chart">
                    <h2 class="nq-label title">{{ $t('Reward History') }}</h2>
                    <StakingRewardsChart class="flex-grow" />
                </div>
            </div>
            <div class="flex-row flex-grow history">
                <div class="scroll-mask top"></div>
                <RecycleScroller
                    :items="rewards"
                    :item-size="itemSize"
                    key-field="month"
                    :buffer="scrollerBuffer"
                    ref="scroller"
                >
                    <template v-slot:default="{ item, index }">
                        <LoadingList v-if="item.loading" :delay="index * 100" :type="LoadingListType.TRANSACTION" />
                        <div v-else class="list-element" :data-id="index" :data-hash="item.id">
                            <StakingRewardsListItem
                                :monthly-reward="item.total"
                                :month="item.month"
                                :validators-addresses="item.validators"
                                hideIcon
                            />
                        </div>
                    </template>
                </RecycleScroller>
                <div class="scroll-mask bottom" v-if="stake && !stake.inactiveBalance && !stake.retiredBalance"></div>
            </div>
        </PageBody>
        <!-- Both stalled-switch footers come ahead of the pay-out footer: the same state would otherwise
             offer "Unstake rest" or "Pay out", both of which abandon the switch and withdraw the stake. -->
        <PageFooter v-if="switchStall === 'activation'">
            <div class="flex-row manual-activate">
                <CircleExclamationMarkIcon />
                <span class="flex-grow message">
                    <template v-if="switchTargetStatus === 'unknown'">
                        {{ $t('Choose a validator to re-activate staking.') }}
                    </template>
                    <template v-else-if="switchTargetStatus === 'inactive'">
                        {{
                            $t(
                                '{validator} is no longer an active validator. '
                                    + 'Choose another one to re-activate staking.',
                                { validator: switchTargetLabel },
                            )
                        }}
                    </template>
                    <template v-else>
                        {{ $t('Manually activate the validator to re-activate staking.') }}
                    </template>
                </span>
                <button
                    v-if="switchTargetStatus === 'active'"
                    class="nq-button-pill light-blue"
                    :disabled="!!networkNotice"
                    @click="manualActivateSwitch"
                >
                    {{ $t('Activate validator') }}
                </button>
                <button
                    v-else-if="choosesValidator"
                    class="nq-button-pill light-blue"
                    @click="$emit('switch-validator')"
                >
                    {{ $t('Choose validator') }}
                </button>
            </div>
            <div v-if="networkNotice && switchTargetStatus === 'active'" class="footer-notice network-notice flex-row">
                <CircleSpinner />
                {{ networkNotice }}
            </div>
        </PageFooter>
        <PageFooter v-else-if="switchStall === 'interrupted'">
            <div class="flex-column footer-content">
                <div class="flex-row unstaking nq-light-blue">
                    <CircleExclamationMarkIcon />
                    <span class="flex-grow">{{ $t('Validator switch interrupted') }}</span>
                    <button
                        v-if="switchTargetStatus === 'active'"
                        class="nq-button-pill light-blue"
                        :disabled="!!networkNotice"
                        @click="resumeSwitch"
                    >
                        {{ $t('Restart switch') }} <ArrowRightSmallIcon />
                    </button>
                    <button
                        v-else-if="choosesValidator && canReplaceStalledSwitch"
                        class="nq-button-pill light-blue"
                        @click="$emit('switch-validator')"
                    >
                        {{ $t('Choose validator') }} <ArrowRightSmallIcon />
                    </button>
                </div>

                <div class="footer-notice">
                    <template v-if="switchTargetStatus === 'unknown'">
                        {{ $t('New staking rewards arrived before the validator switch could complete.') }}
                    </template>
                    <template v-else-if="switchTargetStatus === 'inactive'">
                        {{
                            $t(
                                'New staking rewards arrived before the switch to {validator} could complete, '
                                    + 'and it is no longer an active validator.',
                                { validator: switchTargetLabel },
                            )
                        }}
                    </template>
                    <template v-else>
                        {{
                            $t('New staking rewards arrived before the switch to {validator} could complete.', {
                                validator: switchTargetLabel,
                            })
                        }}
                    </template>
                    <!-- Before the stake's election block (see `canReplaceStalledSwitch`) a restart keeps the release
                         and the watchtower job, while choosing another validator would race them -->
                    <br />
                    <template v-if="!choosesValidator && !canReplaceStalledSwitch">
                        {{ $t('Restart it now to switch on the original schedule.') }}
                    </template>
                    <template v-else-if="!choosesValidator">
                        {{ $t('Restart it to switch after another cooldown.') }}
                    </template>
                    <template v-else-if="canReplaceStalledSwitch">
                        {{ $t('Choose a validator to switch after another cooldown.') }}
                    </template>
                    <template v-else>
                        {{ $t('You can choose another validator in {time}.', { time: replaceableTime }) }}
                    </template>
                </div>
                <div
                    v-if="networkNotice && switchTargetStatus === 'active'"
                    class="footer-notice network-notice flex-row"
                >
                    <CircleSpinner />
                    {{ networkNotice }}
                </div>
            </div>
        </PageFooter>
        <PageFooter v-else-if="stake && ((stake.inactiveBalance && hasUnstakableStake) || stake.retiredBalance)">
            <div class="flex-column footer-content">
                <div class="flex-row unstaking nq-light-blue">
                    <CircleExclamationMarkIcon />
                    <Amount :amount="stake.retiredBalance || stake.inactiveBalance" value-mask />
                    <span class="flex-grow">{{ $t('ready for pay out') }}</span>

                    <!-- Show "Unstake rest" if there's blocking sub-minimum stake -->
                    <button
                        v-if="hasSubMinimumStakeBlockingPayout"
                        class="nq-button-pill light-blue"
                        :disabled="!!networkNotice"
                        @click="unstakeRest"
                    >
                        {{ $t('Unstake rest') }} <ArrowRightSmallIcon />
                    </button>

                    <!-- Otherwise show normal "Pay out" button -->
                    <button
                        v-else
                        class="nq-button-pill light-blue"
                        :disabled="!!networkNotice"
                        @click="() => unstakeAll(!!stake.retiredBalance)"
                    >
                        {{ $t('Pay out') }} <ArrowRightSmallIcon />
                    </button>
                </div>

                <!-- Explanatory message when "Unstake rest" is shown -->
                <div v-if="hasSubMinimumStakeBlockingPayout" class="footer-notice">
                    {{ $t('You got some new rewards since you unstaked your funds.') }}
                    <br />
                    {{ $t('In order to pay out, unstake all.') }}
                </div>
                <div v-if="networkNotice" class="footer-notice network-notice flex-row">
                    <CircleSpinner />
                    {{ networkNotice }}
                </div>
            </div>
        </PageFooter>
        <PageFooter v-else-if="stake && stake.inactiveBalance">
            <div class="flex-column footer-content">
                <div class="flex-row unstaking nq-light-blue">
                    <CircleArrowDownIcon />
                    <!-- A switch only known from the watchtower (started in another browser) has no target -->
                    <span v-if="isSwitchingValidator && switchTargetLabel" class="flex-grow">
                        {{ $t('Switching to {validator}', { validator: switchTargetLabel }) }}
                    </span>
                    <span v-else-if="isSwitchingValidator" class="flex-grow">{{ $t('Switching validator') }}</span>
                    <template v-else>
                        {{ $t('Unstaking') }}
                        <Amount :amount="stake.inactiveBalance" value-mask class="flex-grow" />
                    </template>
                    <button class="nq-button-s unstaking-progress">
                        {{ inactiveReleaseTime }}
                        <!-- <span>Cancel</span> -->
                        <!-- TODO: Add cancel function -->
                    </button>
                </div>

                <!-- Without a known, active switch target there is nothing to activate: the user chooses one -->
                <div v-if="pendingOperationNeedsManualStep" class="footer-notice nq-orange">
                    <template v-if="!isSwitchingValidator">
                        {{ $t('Automatic payout is not scheduled. Pay out manually once the countdown has ended.') }}
                    </template>
                    <template v-else-if="choosesValidator">
                        {{
                            $t(
                                'Automatic activation is not scheduled. '
                                    + 'Choose a validator once the countdown has ended.',
                            )
                        }}
                    </template>
                    <template v-else>
                        {{
                            $t(
                                'Automatic activation is not scheduled. '
                                    + 'Activate the validator manually once the countdown has ended.',
                            )
                        }}
                    </template>
                </div>
            </div>
        </PageFooter>
    </div>
</template>

<script lang="ts">
import { storeToRefs } from 'pinia';
import { computed, defineComponent, ref } from 'vue';
import CircleSpinner from '../CircleSpinner.vue';
import FiatAmount from '../FiatAmount.vue';
import ArrowRightSmallIcon from '../icons/ArrowRightSmallIcon.vue';
import PageBody from '../PageBody.vue';
import PageFooter from '../PageFooter.vue';
import PageHeader from '../PageHeader.vue';
import Tooltip from '../Tooltip.vue';

import { useWindowSize } from '@/composables/useWindowSize';
import { useI18n } from '@/lib/useI18n';
import { useTotalRewardsFiatValue } from '../../composables/useTotalRewardsFiatValue';
import * as Constants from '../../lib/Constants';
import { MIN_STAKE } from '../../lib/Constants';
import { useAddressStore } from '../../stores/Address';
import { useStakingStore } from '../../stores/Staking';

import { StakingOperationType, stakingErrorMessage, toValidatorRef, validatorLabel } from '../../lib/StakingUtils';
import Amount from '../Amount.vue';
import FiatConvertedAmount from '../FiatConvertedAmount.vue';
import RoundStakingIcon from '../icons/Staking/RoundStakingIcon.vue';
import { SUCCESS_REDIRECT_DELAY, State } from '../StatusScreen.vue';
import StakingRewardsChart from './StakingRewardsChart.vue';
import ValidatorInfoBar from './tooltips/ValidatorInfoBar.vue';

import { sendStaking } from '../../hub';
import { reportToSentry } from '../../lib/Sentry';
import { sendImmediateValidatorSwitch } from '../../lib/SwitchValidator';
import { startWatchtowerSwitch, startWatchtowerUnstaking } from '../../lib/WatchtowerOperations';
import { getNetworkClient, getValidityStartHeight, nimiqNetworkNotice, updateValidators } from '../../network';
import { useNetworkStore } from '../../stores/Network';
import CircleArrowDownIcon from '../icons/Staking/CircleArrowDownIcon.vue';
import CircleExclamationMarkIcon from '../icons/Staking/CircleExclamationMarkIcon.vue';
import LoadingList, { LoadingListType } from '../LoadingList.vue';
import StakingRewardsListItem from './StakingRewardsListItem.vue';

type Reward = {
    total: number;
    month: string;
    validators: string[];
    loading: boolean;
};

export default defineComponent({
    emits: ['selectValidator', 'adjust-stake', 'switch-validator', 'statusChange'],
    setup(props, context) {
        const root$ = ref<HTMLDivElement | null>(null);
        const { $t } = useI18n();
        const { activeAddress, activeAddressInfo } = storeToRefs(useAddressStore());
        const {
            activeStake: stake,
            activeValidator: validator,
            canReplaceStalledSwitch,
            isSwitchingValidator,
            pendingOperation,
            pendingOperationNeedsManualStep,
            switchStall,
            switchTarget,
            switchTargetLabel,
            switchTargetStatus,
            validatorsList,
            restakingRewards,
            monthlyRewards,
            stakingEvents,
        } = storeToRefs(useStakingStore());
        const { clearSwitchOperation } = useStakingStore();
        const { height, effectiveConsensus: consensus } = storeToRefs(useNetworkStore());
        const networkNotice = computed(nimiqNetworkNotice);
        const { isMobile } = useWindowSize();

        // Height of items in pixel
        const itemSize = computed(() => (isMobile.value ? 68 : 72)); // mobile: 64px + 4px margin between items
        const scrollerBuffer = 300;

        // Calculate total rewards fiat value using month-based logic via composable
        const { totalRewardsFiatValue, fiatCurrency } = useTotalRewardsFiatValue(monthlyRewards, stakingEvents);

        const graphUpdate = ref(0);
        const availableBalance = computed(() => activeAddressInfo.value?.balance || 0);
        const stakedBalance = computed(() =>
            stake.value ? stake.value.activeBalance + stake.value.inactiveBalance + stake.value.retiredBalance : 0,
        );

        const percentage = computed(() => {
            const total = availableBalance.value + stakedBalance.value;
            return total > 0 ? Math.round((stakedBalance.value / total) * 100) : 0;
        });

        // Blocks come about a second apart, so the blocks left until `block` read as hours, minutes and seconds.
        function timeUntil(block: number | undefined) {
            if (!block) return '00:00';
            const secondsRemaining = Math.max(0, block - height.value);
            const date = new Date(Date.UTC(0, 0, 0, 0, 0, secondsRemaining));
            const hours = date.getUTCHours().toString().padStart(2, '0');
            const minutes = date.getUTCMinutes().toString().padStart(2, '0');
            const seconds = date.getUTCSeconds().toString().padStart(2, '0');
            return [...(hours !== '' ? [hours] : []), minutes, seconds].join(':');
        }

        // TODO: Take validator jail release into account
        const inactiveReleaseTime = computed(() => timeUntil(stake.value?.inactiveRelease));
        // Until another validator can be chosen for an interrupted switch (see `canReplaceStalledSwitch`).
        const replaceableTime = computed(() => timeUntil(stake.value?.inactiveFrom));

        const rewards = computed(() => {
            const rew: Reward[] = [];

            // Display loading placeholders while staking events are still loading
            if (!monthlyRewards.value.size && stakingEvents.value === null) {
                // create just as many placeholders that the scroller doesn't start recycling them because the loading
                // animation breaks for recycled entries due to the animation delay being off.
                const listHeight = window.innerHeight - 220; // approximated to avoid enforced layouting by offsetHeight
                const placeholderCount = Math.floor((listHeight + scrollerBuffer) / itemSize.value);
                for (let i = 0; i < placeholderCount; i++) {
                    rew.push({ total: 0, month: i.toString(), validators: [], loading: true });
                }
                return rew;
            }

            monthlyRewards.value.forEach((r, m) => {
                rew.push({ total: r.total, month: m, validators: r.validators, loading: false });
            });
            return rew.reverse();
        });

        const hasUnstakableStake = computed(() => {
            if (!stake.value?.inactiveBalance || !stake.value.inactiveRelease) return false;
            return height.value > stake.value.inactiveRelease;
        });

        const hasSubMinimumStakeBlockingPayout = computed(() => {
            if (!stake.value) return false;

            // Check if there are funds ready for payout (either retired or inactive that's ready)
            const hasReadyFunds =
                stake.value.retiredBalance > 0 || (stake.value.inactiveBalance > 0 && hasUnstakableStake.value);

            // Check if active balance is blocking the final payout (> 0 but < MIN_STAKE)
            const hasBlockingStake = stake.value.activeBalance > 0 && stake.value.activeBalance < MIN_STAKE;

            return hasReadyFunds && hasBlockingStake;
        });

        // A stalled switch the user finishes by choosing a validator (see `switchTargetStatus`).
        const choosesValidator = computed(
            () => switchTargetStatus.value === 'unknown' || switchTargetStatus.value === 'inactive',
        );

        const isStakeDeactivating = computed(() => !!(stake.value?.inactiveBalance && stake.value.inactiveBalance > 0));

        const canSwitchValidator = computed(
            () =>
                stake.value?.activeBalance === 0
                && stake.value.inactiveBalance > 0
                && stake.value.inactiveRelease
                && stake.value.inactiveRelease < height.value,
        );

        const showDeactivateAll = computed(() => {
            if (!stake.value) return false;
            // A second deactivate would orphan the watchtower's pending update-staker.
            if (isSwitchingValidator.value) return false;
            if (stake.value?.activeBalance) return true;

            if (
                stake.value?.inactiveBalance
                && stake.value.inactiveRelease
                && stake.value.inactiveRelease > height.value
            ) {
                return false;
            }

            return true;
        });

        const selectedRange = ref<'ALL' | 'Y1' | 'M6' | 'M3'>('ALL');

        async function deactivateAll() {
            if (stake.value?.activeBalance) {
                context.emit('statusChange', {
                    type: StakingOperationType.VALIDATOR,
                    state: State.LOADING,
                    title: $t('Deactivating Stake') as string,
                });

                try {
                    const { Address, TransactionBuilder } = await import('@nimiq/core');
                    const client = await getNetworkClient();

                    const transaction = TransactionBuilder.newSetActiveStake(
                        Address.fromUserFriendlyAddress(activeAddress.value!),
                        BigInt(0),
                        BigInt(0),
                        getValidityStartHeight(),
                        await client.getNetworkId(),
                    );

                    const deactivatedAmount = stake.value!.activeBalance;
                    const validatorRef = toValidatorRef(validator.value!);

                    const txs = await sendStaking({
                        transaction: transaction.serialize(),
                        recipientLabel: validatorLabel(validatorRef),
                        validatorAddress: validatorRef.address,
                        validatorImageUrl: validatorRef.logo,
                        amount: Math.abs(stake.value.activeBalance),
                    });

                    if (!txs) {
                        context.emit('statusChange', {
                            type: StakingOperationType.NONE,
                        });
                        return;
                    }

                    if (txs.some((tx) => tx.executionResult === false)) {
                        throw new Error('The transaction did not succeed');
                    }

                    context.emit('statusChange', {
                        state: State.SUCCESS,
                        title: $t('Successfully deactivated {amount} NIM', {
                            amount: deactivatedAmount / 1e5,
                        }),
                    });

                    // // Close staking modal
                    // router.back();
                    context.emit('statusChange', {
                        type: StakingOperationType.NONE,
                        timeout: SUCCESS_REDIRECT_DELAY,
                    });
                } catch (error: any) {
                    reportToSentry(error);

                    context.emit('statusChange', {
                        state: State.WARNING,
                        title: $t('Something went wrong') as string,
                        message: stakingErrorMessage(error),
                    });
                }
            } else {
                unstakeAll(!stake.value?.inactiveBalance);
            }
        }

        async function unstakeAll(removeOnly = false) {
            context.emit('statusChange', {
                type: StakingOperationType.UNSTAKING,
                state: State.LOADING,
                title: $t('Sending Unstaking Transaction') as string,
            });

            try {
                const { Address, TransactionBuilder } = await import('@nimiq/core');
                const client = await getNetworkClient();
                const validityStartHeight = getValidityStartHeight();

                const transactions = [
                    ...(removeOnly
                        ? []
                        : [
                              TransactionBuilder.newRetireStake(
                                  Address.fromUserFriendlyAddress(activeAddress.value!),
                                  BigInt(stake.value!.inactiveBalance),
                                  BigInt(0),
                                  validityStartHeight,
                                  await client.getNetworkId(),
                              ),
                          ]),
                    // It is only allowed to remove the complete retired balance, not only parts of it.
                    TransactionBuilder.newRemoveStake(
                        Address.fromUserFriendlyAddress(activeAddress.value!),
                        BigInt(
                            removeOnly
                                ? stake.value!.retiredBalance
                                : stake.value!.retiredBalance + stake.value!.inactiveBalance,
                        ),
                        BigInt(0),
                        validityStartHeight,
                        await client.getNetworkId(),
                    ),
                ];

                const unstakedAmount = removeOnly
                    ? stake.value!.retiredBalance
                    : stake.value!.retiredBalance + stake.value!.inactiveBalance;

                const validatorRef = toValidatorRef(validator.value!);
                const txs = await sendStaking({
                    transaction: transactions.map((tx) => tx.serialize()),
                    senderLabel: validatorLabel(validatorRef),
                    validatorAddress: validatorRef.address,
                    validatorImageUrl: validatorRef.logo,
                });

                if (!txs) {
                    context.emit('statusChange', {
                        type: StakingOperationType.NONE,
                    });
                    return;
                }

                if (txs.some((tx) => tx.executionResult === false)) {
                    throw new Error('The transaction did not succeed');
                }

                context.emit('statusChange', {
                    state: State.SUCCESS,
                    title: $t('Successfully unstaked {amount} NIM', { amount: unstakedAmount / 1e5 }),
                });

                // // Close staking modal
                // router.back();
                context.emit('statusChange', {
                    type: StakingOperationType.NONE,
                    timeout: SUCCESS_REDIRECT_DELAY,
                });
            } catch (error: any) {
                reportToSentry(error);

                context.emit('statusChange', {
                    state: State.WARNING,
                    title: $t('Something went wrong') as string,
                    message: stakingErrorMessage(error),
                });
            }
        }

        async function manualActivateSwitch() {
            const address = activeAddress.value;
            const target = switchTarget.value;
            if (!address || !target || !stake.value || !validator.value) return;

            context.emit('statusChange', {
                type: StakingOperationType.VALIDATOR,
                state: State.LOADING,
                title: $t('Activating validator') as string,
            });
            if (!(await ensureTargetActive(address))) return;

            try {
                const txs = await sendImmediateValidatorSwitch({
                    stakerAddress: address,
                    amount: stake.value.inactiveBalance,
                    target,
                    from: toValidatorRef(validator.value),
                });

                if (!txs) {
                    context.emit('statusChange', { type: StakingOperationType.NONE });
                    return;
                }

                if (txs.some((tx) => tx.executionResult === false)) {
                    throw new Error('The transaction did not succeed');
                }

                clearSwitchOperation(address);

                context.emit('statusChange', {
                    state: State.SUCCESS,
                    title: $t('Successfully changed validator to {validator}', { validator: validatorLabel(target) }),
                });

                context.emit('statusChange', {
                    type: StakingOperationType.NONE,
                    timeout: SUCCESS_REDIRECT_DELAY,
                });
            } catch (error: any) {
                reportToSentry(error);
                context.emit('statusChange', {
                    state: State.WARNING,
                    title: $t('Something went wrong') as string,
                    message: stakingErrorMessage(error),
                });
            }
        }

        // The flows below name the current validator to the Hub, so without one there is nothing to sign.
        function ensureValidator(operation: string) {
            if (validator.value) return validator.value;
            reportToSentry(new Error(`Attempted ${operation} without validator`));
            context.emit('statusChange', {
                type: StakingOperationType.VALIDATOR,
                state: State.WARNING,
                title: $t('Something went wrong') as string,
                message: $t('Validator information not available') as string,
            });
            return null;
        }

        // Re-delegating to a jailed validator would lock the stake until its jail ends, and only the validator
        // list tells an active target from a jailed one. A list that has not loaded, or failed to, is loaded
        // first. Called with the loading status up; resolves whether to go on and sign, and otherwise closes or
        // replaces that status: not for a target the list shows inactive (the footer then offers "Choose
        // validator"), not without the list, and not once the user has moved to another address meanwhile.
        async function ensureTargetActive(address: string) {
            if (!validatorsList.value.length) {
                try {
                    await updateValidators(await getNetworkClient());
                } catch {
                    // A list that fails to load stays empty, which the warning below reports.
                }
            }
            const sameAddress = activeAddress.value === address;
            if (sameAddress && validatorsList.value.length && switchTargetStatus.value === 'active') return true;
            if (sameAddress && !validatorsList.value.length) {
                context.emit('statusChange', {
                    state: State.WARNING,
                    title: $t('Something went wrong') as string,
                    message: $t('Validator information not available') as string,
                });
            } else {
                context.emit('statusChange', { type: StakingOperationType.NONE });
            }
            return false;
        }

        // The remaining active stake is below the minimum, so the retire that would pay the rest out is
        // rejected until it is deactivated. Deactivating on its own would leave the user to come back a
        // cooldown later and finish by hand, so the whole payout goes through the watchtower — the same
        // three signed transactions the staking graph's unstaking uses.
        async function unstakeRest() {
            const currentStake = stake.value;
            if (!currentStake?.activeBalance) return;
            const currentValidator = ensureValidator('unstakeRest');
            if (!currentValidator) return;

            context.emit('statusChange', {
                type: StakingOperationType.DEACTIVATING,
                state: State.LOADING,
                title: $t('Deactivating remaining stake') as string,
            });

            try {
                const result = await startWatchtowerUnstaking({
                    stake: currentStake,
                    validator: toValidatorRef(currentValidator),
                    activeBalanceAfter: 0,
                });

                if (result === 'cancelled') {
                    context.emit('statusChange', {
                        type: StakingOperationType.NONE,
                    });
                    return;
                }

                if (result === 'manual') {
                    // The countdown footer repeats this notice. No success redirect: the warning stays
                    // until the user closes it.
                    context.emit('statusChange', {
                        state: State.WARNING,
                        title: $t('Automatic payout could not be scheduled') as string,
                        message: $t(
                            'The unstaking has started, but the automatic payout could not be scheduled. '
                                + 'Come back once the countdown has ended and pay out manually.',
                        ) as string,
                    });
                    return;
                }

                context.emit('statusChange', {
                    state: State.SUCCESS,
                    title: $t('Successfully deactivated {amount} NIM', {
                        amount: currentStake.activeBalance / 1e5,
                    }),
                });

                context.emit('statusChange', {
                    type: StakingOperationType.NONE,
                    timeout: SUCCESS_REDIRECT_DELAY,
                });
            } catch (error: any) {
                reportToSentry(error);

                context.emit('statusChange', {
                    state: State.WARNING,
                    title: $t('Something went wrong') as string,
                    message: stakingErrorMessage(error),
                });
            }
        }

        // Deactivate the stake that came back and sign the switch again. While active stake sits at the old
        // validator, the update-staker the watchtower holds is rejected (see `switchStall`). A restart within the
        // epoch of the deactivation it replaces leaves the release height unchanged, so that transaction is valid
        // again and its job is kept (see `startWatchtowerSwitch`); a later one gets a job of its own. Either way
        // the new record supersedes the old one.
        async function resumeSwitch() {
            const address = activeAddress.value;
            const target = switchTarget.value;
            if (!address || !target) return;
            const currentValidator = ensureValidator('resumeSwitch');
            if (!currentValidator) return;

            context.emit('statusChange', {
                type: StakingOperationType.VALIDATOR,
                state: State.LOADING,
                title: $t('Switching validator') as string,
            });
            if (!(await ensureTargetActive(address))) return;

            try {
                const result = await startWatchtowerSwitch({
                    stakerAddress: address,
                    from: toValidatorRef(currentValidator),
                    target,
                });

                if (result === 'cancelled') {
                    context.emit('statusChange', { type: StakingOperationType.NONE });
                    return;
                }

                if (result === 'manual') {
                    context.emit('statusChange', {
                        state: State.WARNING,
                        title: $t('Validator switch needs a manual step') as string,
                        message: $t(
                            'Your stake has been deactivated, but the automatic switch could not be scheduled. '
                                + 'Come back once the countdown has ended and activate the validator manually.',
                        ) as string,
                    });
                    return;
                }

                context.emit('statusChange', {
                    state: State.SUCCESS,
                    title: $t('Validator switch initiated') as string,
                });

                context.emit('statusChange', {
                    type: StakingOperationType.NONE,
                    timeout: SUCCESS_REDIRECT_DELAY,
                });
            } catch (error: any) {
                reportToSentry(error);

                context.emit('statusChange', {
                    state: State.WARNING,
                    title: $t('Something went wrong') as string,
                    message: stakingErrorMessage(error),
                });
            }
        }

        return {
            root$,
            // NOW,
            // MONTH,
            graphUpdate,
            stake,
            validator,
            restakingRewards,
            stakedBalance,
            percentage,
            inactiveReleaseTime,
            replaceableTime,
            hasUnstakableStake,
            hasSubMinimumStakeBlockingPayout,
            isStakeDeactivating,
            showDeactivateAll,
            deactivateAll,
            unstakeAll,
            unstakeRest,
            resumeSwitch,
            canReplaceStalledSwitch,
            canSwitchValidator,
            choosesValidator,
            isSwitchingValidator,
            pendingOperation,
            pendingOperationNeedsManualStep,
            switchStall,
            switchTargetLabel,
            switchTargetStatus,
            manualActivateSwitch,
            consensus,
            networkNotice,
            selectedRange,
            rewards,
            itemSize,
            scrollerBuffer,
            LoadingListType,
            totalRewardsFiatValue,
            fiatCurrency,
            Constants,
        };
    },
    components: {
        PageBody,
        PageFooter,
        PageHeader,
        RoundStakingIcon,
        Amount,
        Tooltip,
        CircleArrowDownIcon,
        CircleExclamationMarkIcon,
        ArrowRightSmallIcon,
        CircleSpinner,
        ValidatorInfoBar,
        FiatConvertedAmount,
        FiatAmount,
        StakingRewardsChart,
        StakingRewardsListItem,
        LoadingList,
    },
});
</script>

<style lang="scss" scoped>
@use '../../scss/mixins.scss' as *;
@use '../../scss/variables.scss' as *;

@include scroll-mask(false, true, true);

.staking-info-page {
    flex-grow: 1;
}

.page-header {
    padding-bottom: 3rem;

    :deep(h1) {
        display: flex;
        justify-content: center;
        gap: 0.25em;
        flex-wrap: wrap;
    }

    .short-address {
        display: inline-flex;

        :deep(.address) {
            line-height: inherit;
            font-family: inherit;
            font-weight: inherit;
        }
    }

    .validator-info-bar {
        justify-content: center;
        margin-top: 1rem;
    }
}

.page-body {
    padding: 0 2rem;
    position: relative;
    justify-content: space-between;
    flex-grow: 1;
    overflow: hidden;
}

.amounts {
    margin-bottom: 2rem;

    .round-staking-icon {
        width: 6rem;
        height: 6rem;
        margin-right: 1rem;
        flex-shrink: 0;
    }

    > * {
        justify-content: center;
    }
}

.rewards-and-chart {
    gap: 1rem;
    overflow-x: auto;
    margin-bottom: 1rem;

    @extend %custom-scrollbar;

    @media (max-width: $tabletBreakpoint) {
        padding: 0 2rem;
        margin: 0 -2rem;
    }

    h2 {
        margin: 2rem;
        font-size: 1.5rem;
    }

    .rewards {
        border-radius: 0.75rem;
        justify-items: left;
        padding-bottom: 2rem;
        flex-shrink: 0;

        h2 {
            color: white;
            opacity: 70%;
        }

        .amount-row {
            font-size: var(--body-size);
            font-weight: bold;
            line-height: 2.5rem;
            align-items: center;
            gap: 0.5rem;

            .amount-loading-placeholder {
                @include amount-loading-placeholder(12rem, 2.5rem, rgba(255, 255, 255, 0.3));
            }
        }

        .details-row {
            font-size: var(--small-size);
            font-weight: 600;
            line-height: 2.5rem;
            opacity: 0.7;
            align-items: center;
            gap: 0.75rem;

            .amount-loading-placeholder {
                @include amount-loading-placeholder(6rem, 2rem, rgba(255, 255, 255, 0.3));
                margin-top: 0.25rem;
                margin-bottom: 0.25rem;
            }

            .fiat-unavailable {
                opacity: 0.5;
            }
        }
    }

    .chart {
        position: relative;
        min-width: 200px;

        h2 {
            position: absolute;
            z-index: 2;
        }
    }
}

.history {
    position: relative;
    overflow: hidden;
    margin: 0 -2rem;

    .scroll-mask {
        position: absolute;
        width: calc(100% - 1rem);
        left: 0;
    }

    .vue-recycle-scroller {
        position: absolute;
        left: 0;
        top: 0;
        width: 100%;
        height: 100%;
        padding-right: calc(2rem - 6px);
        padding-left: 2rem;
        padding-top: 2rem;

        touch-action: pan-y;

        @extend %custom-scrollbar;
    }
}

.page-footer {
    padding: 3rem;
    box-shadow: 0 -3rem 2rem -1rem rgba(0, 0, 0, 0.05);

    .footer-content {
        gap: 1rem;
    }

    .unstaking {
        align-items: center;
        color: var(--nimiq-light-blue);
        font-size: 2rem;
        font-weight: 600;
        gap: 0.75rem;

        svg {
            flex-shrink: 0;
        }

        .amount {
            text-overflow: ellipsis;
            overflow: hidden;
        }
    }

    .footer-notice {
        font-size: var(--small-size);
        font-weight: 600;
        color: var(--text-50);
        text-align: left;
        line-height: 1.4;
    }

    .network-notice {
        margin-top: 1rem;
        align-items: center;
        color: var(--nimiq-light-blue);

        :deep(.circle-spinner) {
            margin-right: 0.5rem;
        }
    }

    .manual-activate + .network-notice {
        margin-top: 2rem;

        :deep(.circle-spinner) {
            margin-right: 0.75rem;
        }
    }

    .manual-activate {
        align-items: flex-start;
        gap: 0.75rem;
        color: var(--nimiq-orange);
        font-size: 2rem;
        font-weight: 600;
        line-height: 1.2;

        svg {
            flex-shrink: 0;
            width: 2.25rem;
            height: 2.25rem;
            margin-top: 0.125rem;
        }

        .message {
            margin-top: 0.125rem;
        }

        .nq-button-pill {
            flex-shrink: 0;
            align-self: flex-start;
        }
    }
}

.section-title {
    padding-left: 2rem;
    align-items: center;

    .nq-icon {
        font-size: 3.25rem;
        margin: -0.5rem 0.25rem 0 -0.75rem;

        :deep(path) {
            stroke-width: 1;
        }
    }
}

.amount-staked {
    --size: var(--h2-size);
    font-size: var(--size);
    font-weight: bold;
    line-height: 1;
    margin-bottom: 0.5rem;
}

.adjust-stake {
    // margin-right: 2rem;
    :deep(.tooltip-box) {
        width: 25.75rem;
    }
}

.nq-button-pill:disabled {
    opacity: 0.5;
    cursor: not-allowed;
    // pointer-events: none;
}

.amount-staked-fiat {
    --size: var(--small-size);
    font-size: var(--size);
    font-weight: 600;
    color: var(--text-50);
    line-height: 1;
    gap: 0.5rem;
    flex-wrap: wrap;
    align-items: center;
}

.horizontal-separator {
    width: 100%;
    height: 0.1875rem;
    border-top: 0.1875rem solid var(--nimiq-blue);
    opacity: 0.2;

    margin-top: 1rem;
    margin-bottom: 1rem;
}

.rewards-history {
    align-self: center;
}

.row {
    padding: 0 2rem;

    button + button {
        margin-left: 2rem;
    }

    // @media (max-width: 700px) { // Full mobile breakpoint
    //     &.flex-row {
    //         flex-direction: column;
    //         align-items: flex-start;
    //         gap: 1.75rem;
    //     }
    // }
}

.switch-validator {
    font-size: var(--small-size);
    font-weight: 600;
    color: var(--text-40);
    align-self: center;
    padding: 0 2rem;

    a {
        color: inherit;
        text-decoration: underline;
        transition: color 200ms var(--nimiq-ease);

        &:hover {
            color: var(--text-60);
        }
    }
}

.dot {
    width: 3px;
    height: 3px;
    border-radius: 50%;
    background-color: currentColor;
    margin: 0 0.25rem;
}

.hidden {
    display: none;
    visibility: unset;
}

@media (max-width: $mobileBreakpoint) {
    .sm-hidden {
        display: none;
    }
    .sm-visible {
        display: block;
    }
}

// @media (max-width: 375px) {
// }
</style>
