import { Module } from '@nestjs/common';
import { BillingController } from './billing.controller';
import { BillingService } from './billing.service';
import { PublicBillController } from './public-bill.controller';

@Module({
  controllers: [BillingController, PublicBillController],
  providers: [BillingService],
  exports: [BillingService],
})
export class BillingModule {}
