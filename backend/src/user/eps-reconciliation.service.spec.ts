import { Logger } from '@nestjs/common';
import { EpsReconciliationService } from './eps-reconciliation.service';

describe('EPS automatic reconciliation lifecycle', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => { jest.useRealTimers(); jest.restoreAllMocks(); });

  it('runs after startup, retries failures and stops at shutdown', async () => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
    const platform = { reconcileEpsPayments: jest.fn().mockRejectedValueOnce(new Error('DB unavailable')).mockResolvedValue(undefined) };
    const worker = new EpsReconciliationService(platform as any);
    worker.onModuleInit();
    await jest.advanceTimersByTimeAsync(1000);
    expect(platform.reconcileEpsPayments).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(60000);
    expect(platform.reconcileEpsPayments).toHaveBeenCalledTimes(2);
    worker.onModuleDestroy();
    await jest.advanceTimersByTimeAsync(120000);
    expect(platform.reconcileEpsPayments).toHaveBeenCalledTimes(2);
  });

  it('does not overlap slow batches', async () => {
    let finish!: () => void;
    const platform = { reconcileEpsPayments: jest.fn(() => new Promise<void>(resolve => { finish = resolve; })) };
    const worker = new EpsReconciliationService(platform as any);
    worker.onModuleInit();
    await jest.advanceTimersByTimeAsync(180000);
    expect(platform.reconcileEpsPayments).toHaveBeenCalledTimes(1);
    worker.onModuleDestroy();
    finish();
    await jest.advanceTimersByTimeAsync(60000);
    expect(platform.reconcileEpsPayments).toHaveBeenCalledTimes(1);
  });
});
