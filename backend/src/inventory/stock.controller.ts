import { Body, Controller, Delete, Get, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { Role } from '@prisma/client';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { StockService } from './stock.service';
import { CreatePurchaseDto, StockAdjustDto, SupplierDto, UpdateSupplierDto } from './dto/stock.dto';

const STOCK_ROLES = [Role.SUPER_ADMIN, Role.STORE_MANAGER, Role.INVENTORY_MANAGER];

// Suppliers, purchases (stock in), stock corrections and product history.
@Controller('inventory')
@UseGuards(JwtAuthGuard, RolesGuard)
export class StockController {
  constructor(private stock: StockService) {}

  @Get('suppliers')
  @Roles(...STOCK_ROLES)
  listSuppliers(@CurrentUser('storeId') storeId: string, @Query('all') all?: string) {
    return this.stock.listSuppliers(storeId, all === '1' || all === 'true');
  }

  @Post('suppliers')
  @Roles(...STOCK_ROLES)
  createSupplier(@Body() dto: SupplierDto) {
    return this.stock.createSupplier(dto);
  }

  @Patch('suppliers/:id')
  @Roles(...STOCK_ROLES)
  updateSupplier(@Param('id') id: string, @Body() dto: UpdateSupplierDto) {
    return this.stock.updateSupplier(id, dto);
  }

  @Delete('suppliers/:id')
  @Roles(Role.SUPER_ADMIN, Role.STORE_MANAGER)
  deleteSupplier(@Param('id') id: string) {
    return this.stock.deleteSupplier(id);
  }

  @Post('purchases')
  @Roles(...STOCK_ROLES)
  createPurchase(@Body() dto: CreatePurchaseDto, @CurrentUser() user: any) {
    return this.stock.createPurchase(user.storeId, user.id, dto);
  }

  @Get('purchases')
  @Roles(...STOCK_ROLES)
  listPurchases(
    @CurrentUser('storeId') storeId: string,
    @Query('supplierId') supplierId?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('skuId') skuId?: string,
  ) {
    return this.stock.listPurchases(storeId, { supplierId, from, to, skuId });
  }

  @Get('purchases/:id')
  @Roles(...STOCK_ROLES)
  getPurchase(@Param('id') id: string, @CurrentUser('storeId') storeId: string) {
    return this.stock.getPurchase(storeId, id);
  }

  @Patch('purchases/:id/cancel')
  @Roles(Role.SUPER_ADMIN, Role.STORE_MANAGER)
  cancelPurchase(@Param('id') id: string, @CurrentUser() user: any) {
    return this.stock.cancelPurchase(user.storeId, user.id, id);
  }

  @Post('stock-adjust')
  @Roles(...STOCK_ROLES)
  adjustStock(@Body() dto: StockAdjustDto, @CurrentUser() user: any) {
    return this.stock.adjustStock(user.storeId, user.id, dto);
  }

  @Get('skus/:skuId/units')
  @Roles(...STOCK_ROLES)
  inStockUnits(@Param('skuId') skuId: string, @CurrentUser('storeId') storeId: string) {
    return this.stock.inStockUnits(storeId, skuId);
  }

  @Get('products/:id/history')
  @Roles(...STOCK_ROLES, Role.BILLING_CLERK)
  productHistory(
    @Param('id') id: string,
    @CurrentUser('storeId') storeId: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('skuId') skuId?: string,
  ) {
    return this.stock.productHistory(storeId, id, { from, to, skuId });
  }
}
