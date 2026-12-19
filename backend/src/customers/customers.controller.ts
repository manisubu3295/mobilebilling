import {
  Controller,
  Get,
  Post,
  Put,
  Patch,
  Body,
  Param,
  Query,
  UseGuards,
} from '@nestjs/common';
import { CustomersService } from './customers.service';
import { CreateCustomerDto } from './dto/create-customer.dto';
import { CreateCustomerProductDto, UpdateCustomerProductDto } from './dto/customer-product.dto';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { Role } from '@prisma/client';
import { CurrentUser } from '../common/decorators/current-user.decorator';

@Controller('customers')
@UseGuards(JwtAuthGuard, RolesGuard)
// SERVICE_STAFF can look up and add customers so technicians can raise
// service bills themselves; editing/deactivating stays with office roles.
@Roles(Role.SUPER_ADMIN, Role.STORE_MANAGER, Role.BILLING_CLERK, Role.SERVICE_STAFF)
export class CustomersController {
  constructor(private customersService: CustomersService) {}

  @Post()
  create(@Body() dto: CreateCustomerDto, @CurrentUser('storeId') storeId: string) {
    return this.customersService.create(dto, storeId);
  }

  @Post('assign-card-numbers')
  @Roles(Role.SUPER_ADMIN)
  assignCardNumbers(@CurrentUser('storeId') storeId: string) {
    return this.customersService.assignMissingCardNumbers(storeId);
  }

  @Get()
  findAll(
    @Query('search') search?: string,
    @Query('includeInactive') includeInactive?: string,
    @Query('withProducts') withProducts?: string,
    @Query('paged') paged?: string,
    @Query('sort') sort?: string,
    @Query('offset') offset?: string,
    @Query('limit') limit?: string,
  ) {
    // paged=true → { items, total } (Customers page); otherwise the quick
    // 20-row search used by billing.
    const list = paged === 'true'
      ? {
          sort: (sort === 'name' ? 'name' : 'card') as 'card' | 'name',
          offset: Math.max(0, parseInt(offset ?? '0', 10) || 0),
          limit: Math.min(500, Math.max(1, parseInt(limit ?? '50', 10) || 50)),
        }
      : undefined;
    return this.customersService.findAll(search, includeInactive === 'true', withProducts === 'true', list);
  }

  @Get('next-card-no')
  nextCardNo(@CurrentUser('storeId') storeId: string) {
    return this.customersService.nextCardNo(storeId);
  }

  // Who already has this number — the customer form checks it as it is typed.
  @Get('by-phone')
  async byPhone(@Query('phone') phone?: string) {
    return { customer: await this.customersService.findByPhone(phone ?? '') };
  }

  @Get(':id/history')
  @Roles(Role.SUPER_ADMIN, Role.STORE_MANAGER, Role.BILLING_CLERK)
  history(@Param('id') id: string) {
    return this.customersService.history(id);
  }

  // Products the customer already has, recorded without a bill.
  @Post(':id/products')
  @Roles(Role.SUPER_ADMIN, Role.STORE_MANAGER)
  addProduct(@Param('id') id: string, @Body() dto: CreateCustomerProductDto, @CurrentUser() user: any) {
    return this.customersService.addProduct(id, user.storeId, user.id, dto);
  }

  @Patch(':id/products/:productId')
  @Roles(Role.SUPER_ADMIN, Role.STORE_MANAGER)
  updateProduct(
    @Param('id') id: string,
    @Param('productId') productId: string,
    @Body() dto: UpdateCustomerProductDto,
    @CurrentUser('storeId') storeId: string,
  ) {
    return this.customersService.updateProduct(id, productId, storeId, dto);
  }

  @Get(':id')
  findOne(@Param('id') id: string) {
    return this.customersService.findOne(id);
  }

  @Put(':id')
  @Roles(Role.SUPER_ADMIN, Role.STORE_MANAGER, Role.BILLING_CLERK)
  update(@Param('id') id: string, @Body() dto: Partial<CreateCustomerDto>) {
    return this.customersService.update(id, dto);
  }

  @Patch(':id/toggle')
  @Roles(Role.SUPER_ADMIN, Role.STORE_MANAGER, Role.BILLING_CLERK)
  toggleActive(@Param('id') id: string) {
    return this.customersService.toggleActive(id);
  }
}
