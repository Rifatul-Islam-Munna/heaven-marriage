import { Controller, Get, Post, Param, Res, UseGuards } from '@nestjs/common';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import type { Response } from 'express';
import { PlatformService } from './platform.service';

@Controller('user/eps-payment-callback')
@UseGuards(ThrottlerGuard)
@Throttle({ default: { limit: 120, ttl: 60000 } })
export class EpsPaymentsController {
  constructor(private readonly platform: PlatformService) {}

  // EPS supplies browser redirects, not a signed webhook. Look up our order
  // using our fixed path, then verify server-to-server before crediting.
  @Get(':purpose/:orderId/:outcome')
  async get(@Param('orderId') orderId: string, @Param('purpose') purpose: string, @Res() res: Response) {
    res.redirect(303, await this.platform.epsCallback(orderId, purpose));
  }

  @Post(':purpose/:orderId/:outcome')
  async post(@Param('orderId') orderId: string, @Param('purpose') purpose: string, @Res() res: Response) {
    res.redirect(303, await this.platform.epsCallback(orderId, purpose));
  }
}
