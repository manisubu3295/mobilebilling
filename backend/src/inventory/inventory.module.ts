import { Module } from '@nestjs/common';
import { InventoryController } from './inventory.controller';
import { InventoryService } from './inventory.service';
import { StockController } from './stock.controller';
import { StockService } from './stock.service';

@Module({
  controllers: [InventoryController, StockController],
  providers: [InventoryService, StockService],
  exports: [InventoryService],
})
export class InventoryModule {}
