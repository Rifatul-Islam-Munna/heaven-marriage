import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PlatformService } from './platform.service';

@Injectable()
export class EpsReconciliationService implements OnModuleInit, OnModuleDestroy {
  private timer?: ReturnType<typeof setTimeout>;
  private stopped = false;
  private readonly logger = new Logger(EpsReconciliationService.name);
  constructor(private readonly platform: PlatformService) {}

  onModuleInit() { this.schedule(1000); }
  onModuleDestroy() { this.stopped = true; if (this.timer) clearTimeout(this.timer); }

  private schedule(delay: number) {
    this.timer = setTimeout(() => { void this.run(); }, delay);
    this.timer.unref();
  }

  private async run() {
    try { await this.platform.reconcileEpsPayments(); }
    catch { this.logger.warn('EPS reconciliation unavailable; will retry'); }
    finally { if (!this.stopped) this.schedule(60000); }
  }
}
