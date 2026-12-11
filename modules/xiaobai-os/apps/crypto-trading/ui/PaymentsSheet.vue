<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import type { XiaobaiOsAppProps } from '../../../shell/app-contract.js';
import type { PaymentRecord } from '../../../domains/crypto-trading/types.js';
import { decimal, display, units } from '../../../domains/crypto-trading/money.js';
import { createStorageId } from '../../../kernel/identity.js';
import type { TradingView } from '../types.js';
import { accountId, parseAccountBackup, type RemoteTransfer } from '../payments/protocol.js';
import { COPY, errorText } from '../copy.js';
import TradeSheet from './TradeSheet.vue';
import TradeIcon from './TradeIcon.vue';
import './payments.css';

const props = defineProps<{ bridge: XiaobaiOsAppProps['bridge']; state: TradingView; initialMode: 'receive' | 'send' | 'records' }>();
const emit = defineEmits<{ update: [state: TradingView]; close: [] }>();
const mode = ref<'receive' | 'send' | 'records' | 'restore'>(props.initialMode);
const recipient = ref(''), amount = ref(''), id = ref(createStorageId()), error = ref(''), notice = ref(''), working = ref(false);
const backup = ref(''), backupName = ref(''), fileInput = ref<HTMLInputElement | null>(null), address = ref<HTMLTextAreaElement | null>(null);
const preservedAccount = ref('');
const selected = ref<PaymentRecord | null>(null), remote = ref<RemoteTransfer | null>(null);
let mounted = true;
const busy = computed(() => working.value || props.state.payments.busy);
const disabled = computed(() => busy.value || !props.state.ready || props.state.status !== 'ready');
const replacingAccount = computed(() => !!backup.value && !!props.state.payments.account && accountId(parseAccountBackup(backup.value)) !== props.state.payments.account);
const needsBackup = computed(() => replacingAccount.value && preservedAccount.value !== props.state.payments.account);
const current = computed(() => props.state.payments.items.find(p => p.id === id.value && p.direction === 'out'));
const detail = computed(() => selected.value && (props.state.payments.items.find(p => p.id === selected.value!.id && p.direction === selected.value!.direction) ?? selected.value));
const title = computed(() => detail.value ? COPY.paymentDetail : mode.value === 'restore' ? COPY.accountRestore : COPY.payments);
function time(at: number) { return new Date(at).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }); }
function status(p: PaymentRecord) { return p.direction === 'in' ? COPY.paymentReceived : p.confirmedAt === null ? COPY.paymentWaiting : COPY.paymentSent; }
function peer(p: PaymentRecord) { return p.direction === 'out' ? p.recipient : p.sender; }
function short(value: string) { return value.slice(0, 10) + '…' + value.slice(-8); }
function changeMode(next: 'receive' | 'send' | 'records') {
    selected.value = null; remote.value = null; error.value = ''; notice.value = ''; mode.value = next;
    if (next === 'send' && current.value && current.value.confirmedAt !== null) { id.value = createStorageId(); amount.value = ''; }
}
async function call<T>(type: string, payload: unknown = {}): Promise<T> {
    return (await props.bridge.request('crypto-trading/payments/' + type, payload, 60_000) as { result: T }).result;
}
async function update(type: string, payload: unknown = {}) {
    working.value = true; error.value = ''; if (type !== 'sync') { notice.value = ''; }
    try {
        const state = await call<TradingView>(type, payload);
        if (mounted) {
            emit('update', state);
            if (type === 'sync' && mode.value === 'send' && state.payments.items.some(p => p.id === id.value && p.direction === 'out' && p.confirmedAt !== null)) {
                mode.value = 'records'; notice.value = COPY.paymentSuccess;
            }
        }
        return state;
    } catch (caught) { if (mounted) { error.value = errorText(caught); } return null; }
    finally { working.value = false; }
}
async function send() {
    if (disabled.value || current.value) { return; }
    let quantity;
    try { quantity = units(amount.value); if (quantity <= 0n) { throw new Error('payment_amount'); } }
    catch { error.value = errorText('payment_amount'); return; }
    if (quantity > BigInt(props.state.free.usdt)) { error.value = errorText('trade_balance'); return; }
    const next = await update('send', { id: id.value, recipient: recipient.value.trim(), quantity: quantity.toString() });
    if (next && mounted) { mode.value = 'records'; notice.value = COPY.paymentSuccess; }
}
async function copy() {
    if (!props.state.payments.registered) { return; }
    error.value = '';
    try {
        if (navigator.clipboard?.writeText) { await navigator.clipboard.writeText(props.state.payments.account); }
        else { address.value?.select(); if (!document.execCommand('copy')) { throw new Error('copy'); } }
        notice.value = COPY.copied;
    } catch { error.value = COPY.paymentCopyFailed; }
}
async function exportAccount() {
    working.value = true; error.value = '';
    try {
        const result = await call<{ backup: string }>('backup');
        if (!mounted) { return; }
        const url = URL.createObjectURL(new Blob([result.backup], { type: 'application/json' }));
        const link = document.createElement('a'); link.href = url; link.download = COPY.backupFile; link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        preservedAccount.value = accountId(parseAccountBackup(result.backup)); notice.value = COPY.backupDownloaded;
    } catch (caught) { error.value = errorText(caught); }
    finally { working.value = false; }
}
async function chooseBackup(event: Event) {
    error.value = ''; backup.value = ''; backupName.value = '';
    const file = (event.target as HTMLInputElement).files?.[0];
    if (!file) { return; }
    try {
        if (file.size > 4096) { throw new Error('payment_backup'); }
        const text = await file.text(); parseAccountBackup(text);
        backup.value = text; backupName.value = file.name;
    } catch { error.value = errorText('payment_backup'); }
}
async function restore() {
    if (disabled.value || !backup.value || needsBackup.value) { return; }
    const next = await update('restore', { backup: backup.value, preservedAccount: preservedAccount.value });
    if (next && mounted) {
        backup.value = ''; backupName.value = ''; mode.value = 'receive'; notice.value = COPY.accountRestored;
        await update('sync');
    }
}
async function inspect(payment: PaymentRecord) {
    selected.value = payment; remote.value = null; error.value = ''; notice.value = '';
    if (payment.direction === 'out' && payment.confirmedAt === null) { return; }
    working.value = true;
    try {
        const result = await call<{ transfer: RemoteTransfer }>('inspect', { id: payment.id });
        if (mounted && selected.value?.id === payment.id) { remote.value = result.transfer; }
    } catch (caught) { if (mounted) { error.value = errorText(caught); } }
    finally { working.value = false; }
}
function back() {
    if (selected.value) { selected.value = null; remote.value = null; error.value = ''; }
    else if (mode.value === 'restore') { mode.value = 'receive'; error.value = ''; backup.value = ''; }
    else { emit('close'); }
}
onMounted(async () => { if (!props.state.payments.busy) { await update('sync'); } });
onBeforeUnmount(() => { mounted = false; });
</script>

<template>
    <TradeSheet :title="title" @close="back">
        <div class="ct-payments">
            <nav v-if="!detail && mode !== 'restore'" class="ct-payment-tabs" :aria-label="COPY.payments">
                <button v-for="item in ['receive', 'send', 'records'] as const" :key="item" type="button" :class="{ active: mode === item }" @click="changeMode(item)">{{ item === 'records' ? COPY.paymentRecords : COPY[item] }}</button>
            </nav>
            <p v-if="!detail && (mode === 'receive' || mode === 'send')" class="ct-decision-note">{{ COPY.paymentNetworkHint }}</p>
            <template v-if="detail">
                <div class="ct-payment-amount" :class="detail.direction === 'in' ? 'is-up' : ''">{{ detail.direction === 'in' ? '+' : '−' }}{{ decimal(BigInt(detail.quantity)) }} <small>USDT</small></div>
                <p class="ct-payment-status">{{ remote ? (remote.state === 'received' ? COPY.paymentDelivered : COPY.paymentUnclaimed) : status(detail) }}</p>
                <dl class="ct-details ct-payment-details"><div><dt>{{ detail.direction === 'out' ? COPY.paymentTo : COPY.paymentFrom }}</dt><dd>{{ peer(detail) }}</dd></div><div><dt>{{ COPY.paymentId }}</dt><dd>{{ detail.id }}</dd></div><div><dt>{{ COPY.records }}</dt><dd>{{ time(detail.at) }}</dd></div></dl>
                <button v-if="detail.direction === 'out' && detail.confirmedAt === null" class="ct-confirm" type="button" :disabled="busy" @click="update('sync')">{{ COPY.paymentRetry }}</button>
            </template>
            <template v-else-if="mode === 'receive'">
                <div class="ct-receive-token"><span>₮</span><strong>USDT</strong></div>
                <label class="ct-payment-label" for="ct-receive-account">{{ COPY.accountNumber }}</label>
                <textarea id="ct-receive-account" ref="address" class="ct-receive-address" :value="state.payments.registered ? state.payments.account : ''" :placeholder="busy ? COPY.accountRegistering : COPY.accountNotRegistered" readonly spellcheck="false" />
                <button class="ct-confirm" type="button" :disabled="!state.payments.registered" @click="copy">{{ COPY.copyAccount }}</button>
                <div class="ct-payment-tools"><button type="button" :disabled="disabled || !state.payments.account" @click="exportAccount">{{ COPY.accountBackup }}</button><button type="button" :disabled="busy" @click="mode = 'restore'; error = ''; notice = ''">{{ COPY.accountRestore }}</button></div>
                <p class="ct-decision-note">{{ COPY.backupWarning }}</p>
            </template>
            <form v-else-if="mode === 'send'" class="ct-payment-form" @submit.prevent="send">
                <label class="ct-payment-label" for="ct-payment-to">{{ COPY.recipient }}</label>
                <div class="ct-input"><input id="ct-payment-to" v-model="recipient" :disabled="!!current || busy" :placeholder="COPY.accountNumber" autocomplete="off" autocapitalize="none" spellcheck="false"></div>
                <label class="ct-payment-label" for="ct-payment-amount">{{ COPY.paymentAmount }}</label>
                <div class="ct-input"><input id="ct-payment-amount" v-model="amount" :disabled="!!current || busy" inputmode="decimal" placeholder="0.00"><span>USDT</span><button type="button" :disabled="!!current || busy" @click="amount = decimal(BigInt(state.free.usdt))">{{ COPY.maximum }}</button></div>
                <div class="ct-summary-row"><span>{{ COPY.available }}</span><b>{{ decimal(BigInt(state.free.usdt)) }} USDT</b></div>
                <p class="ct-payment-status">{{ COPY.paymentNoFee }}</p>
                <template v-if="current"><p class="ct-decision-note">{{ current.confirmedAt === null ? COPY.paymentPendingNote : COPY.paymentSuccess }}</p><button class="ct-confirm" type="button" :disabled="busy" @click="update('sync')">{{ COPY.paymentRetry }}</button></template>
                <button v-else class="ct-confirm" type="submit" :disabled="disabled || !recipient.trim() || !amount">{{ busy ? COPY.pending : COPY.sendNow }}</button>
            </form>
            <template v-else-if="mode === 'records'">
                <div class="ct-payment-history-head"><span>{{ COPY.paymentRecords }}</span><button type="button" :disabled="busy" @click="update('sync')"><TradeIcon name="refresh" />{{ COPY.paymentRetry }}</button></div>
                <p v-if="!state.payments.items.length" class="ct-empty">{{ COPY.noPayments }}</p>
                <button v-for="p in state.payments.items" :key="p.direction + p.id" class="ct-record ct-payment-record" type="button" @click="inspect(p)"><span><b>{{ p.direction === 'in' ? COPY.receive : COPY.send }} · {{ short(peer(p)) }}</b><small>{{ time(p.at) }} · {{ status(p) }}</small></span><span :class="p.direction === 'in' ? 'is-up' : ''">{{ p.direction === 'in' ? '+' : '−' }}{{ display(p.quantity, 2) }}<small>USDT</small></span></button>
            </template>
            <template v-else-if="mode === 'restore'">
                <p class="ct-decision-note">{{ COPY.restoreWarning }}</p>
                <input ref="fileInput" class="ct-payment-file" type="file" accept=".json,application/json" @change="chooseBackup">
                <button class="ct-payment-file-button" type="button" :disabled="busy" @click="fileInput?.click()">{{ backupName || COPY.chooseBackup }}</button>
                <template v-if="replacingAccount"><p class="ct-decision-note">{{ COPY.replaceAccountWarning }}</p><button class="ct-payment-backup" type="button" :disabled="disabled" @click="exportAccount">{{ COPY.backupCurrent }}</button></template>
                <button class="ct-confirm" type="button" :disabled="disabled || !backup || needsBackup" @click="restore">{{ COPY.accountRestoreConfirm }}</button>
            </template>
            <p v-if="notice" class="ct-payment-notice" role="status">{{ notice }}</p>
            <div v-if="error || state.payments.error" class="ct-payment-error"><p class="ct-error" role="alert">{{ error || state.payments.error }}</p><button v-if="(!detail && mode === 'receive') || (detail && detail.confirmedAt !== null)" type="button" :disabled="busy" @click="detail ? inspect(detail) : update('sync')">{{ COPY.paymentRetry }}</button></div>
            <p v-if="busy" class="ct-payment-status" role="status">{{ COPY.pending }}</p>
        </div>
    </TradeSheet>
</template>
