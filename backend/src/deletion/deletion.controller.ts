import { Controller, Delete, Get, Param, Query, UseGuards } from '@nestjs/common';
import { Role } from '@prisma/client';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { DeletionService } from './deletion.service';

const ADMIN = [Role.SUPER_ADMIN, Role.STORE_MANAGER];

// Permanent deletes. Each has a preview (what goes with it) for the
// confirmation pop-up; the delete itself needs ?confirm=DELETE.
@Controller()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(...ADMIN)
export class DeletionController {
  constructor(private deletion: DeletionService) {}

  @Get('billing/invoices/:id/delete-preview')
  billPreview(@Param('id') id: string, @CurrentUser('storeId') storeId: string) {
    return this.deletion.billPreview(storeId, id);
  }

  @Delete('billing/invoices/:id')
  deleteBill(@Param('id') id: string, @CurrentUser() user: any, @Query('confirm') confirm?: string) {
    this.deletion.assertConfirmed(confirm);
    return this.deletion.deleteBill(user.storeId, user.id, id);
  }

  @Get('customers/:id/delete-preview')
  customerPreview(@Param('id') id: string, @CurrentUser('storeId') storeId: string) {
    return this.deletion.customerPreview(storeId, id);
  }

  @Delete('customers/:id')
  deleteCustomer(
    @Param('id') id: string,
    @CurrentUser() user: any,
    @Query('confirm') confirm?: string,
    @Query('deleteBills') deleteBills?: string,
  ) {
    this.deletion.assertConfirmed(confirm);
    return this.deletion.deleteCustomer(user.storeId, user.id, id, deleteBills === 'true' || deleteBills === '1');
  }

  @Get('customers/:id/products/:productId/delete-preview')
  customerProductPreview(@Param('id') id: string, @Param('productId') productId: string, @CurrentUser('storeId') storeId: string) {
    return this.deletion.customerProductPreview(storeId, id, productId);
  }

  @Delete('customers/:id/products/:productId')
  deleteCustomerProduct(@Param('id') id: string, @Param('productId') productId: string, @CurrentUser() user: any, @Query('confirm') confirm?: string) {
    this.deletion.assertConfirmed(confirm);
    return this.deletion.deleteCustomerProduct(user.storeId, user.id, id, productId);
  }

  @Get('inventory/products/:id/delete-preview')
  productPreview(@Param('id') id: string, @CurrentUser('storeId') storeId: string) {
    return this.deletion.productPreview(storeId, id);
  }

  @Delete('inventory/products/:id')
  deleteProduct(@Param('id') id: string, @CurrentUser() user: any, @Query('confirm') confirm?: string) {
    this.deletion.assertConfirmed(confirm);
    return this.deletion.deleteProduct(user.storeId, user.id, id);
  }
}
