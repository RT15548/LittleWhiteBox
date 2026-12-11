import { ECONOMY_READ_CAPABILITY, ECONOMY_TRANSACTION_CAPABILITY } from '../../capabilities/economy/index.js';
import type { XiaobaiOsAppModule } from '../../kernel/app-registry.js';
import type { PartitionStore } from '../../kernel/contracts.js';
import type { TradingData } from '../../domains/crypto-trading/types.js';
import { CRYPTO_APP } from './descriptor.js';
import { CRYPTO_PARTITION } from './partition.js';
import { createTradingService } from './application/service.js';
import { createTradingRuntime } from './host/runtime.js';
export function createCryptoTradingModule(): XiaobaiOsAppModule {
    return { descriptor: CRYPTO_APP, partition: CRYPTO_PARTITION,
        capabilities: [ECONOMY_READ_CAPABILITY, ECONOMY_TRANSACTION_CAPABILITY],
        async install(context) {
            const service = createTradingService(context.partition as PartitionStore<TradingData>, context.files, context.useCapability(ECONOMY_READ_CAPABILITY));
            const runtime = createTradingRuntime(service);
            return { ...runtime, dispose: async () => { await runtime.stopBackground?.(); service.dispose(); } };
        },
        async dispose(runtime) { await (runtime as typeof runtime & { dispose(): Promise<void> }).dispose(); },
    };
}
