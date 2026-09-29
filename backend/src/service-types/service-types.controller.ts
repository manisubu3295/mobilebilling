import { BadRequestException, Body, Controller, Delete, Get, NotFoundException, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { IsBoolean, IsInt, IsNotEmpty, IsOptional, IsString, MaxLength, Min } from 'class-validator';
import { Role } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { ensureDefaultServiceTypes } from './service-types';

class CreateServiceTypeDto {
  @IsString() @IsNotEmpty() @MaxLength(60) name: string;
}

class UpdateServiceTypeDto {
  @IsOptional() @IsString() @IsNotEmpty() @MaxLength(60) name?: string;
  @IsOptional() @IsBoolean() isActive?: boolean;
  @IsOptional() @IsInt() @Min(0) sortOrder?: number;
}

// Settings → Service types: the choices on service bills and visits.
@Controller('service-types')
@UseGuards(JwtAuthGuard, RolesGuard)
export class ServiceTypesController {
  constructor(private prisma: PrismaService) {}

  // Everyone who makes service bills / visits reads the list; hidden types
  // are included only with ?all=1 (Settings, and labels on older records).
  @Get()
  @Roles(Role.SUPER_ADMIN, Role.STORE_MANAGER, Role.BILLING_CLERK, Role.SERVICE_STAFF)
  async list(@CurrentUser('storeId') storeId: string, @Query('all') all?: string) {
    await ensureDefaultServiceTypes(this.prisma, storeId);
    return this.prisma.serviceType.findMany({
      where: { storeId, ...(all === '1' || all === 'true' ? {} : { isActive: true }) },
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      select: { id: true, key: true, name: true, sortOrder: true, isActive: true },
    });
  }

  @Post()
  @Roles(Role.SUPER_ADMIN, Role.STORE_MANAGER)
  async create(@CurrentUser('storeId') storeId: string, @Body() dto: CreateServiceTypeDto) {
    await ensureDefaultServiceTypes(this.prisma, storeId);
    const name = dto.name.trim();
    await this.assertNameFree(storeId, name);
    const last = await this.prisma.serviceType.aggregate({ where: { storeId }, _max: { sortOrder: true } });
    return this.prisma.serviceType.create({
      data: { storeId, key: 'T' + Date.now().toString(36).toUpperCase(), name, sortOrder: (last._max.sortOrder ?? 0) + 1 },
    });
  }

  @Patch(':id')
  @Roles(Role.SUPER_ADMIN, Role.STORE_MANAGER)
  async update(@CurrentUser('storeId') storeId: string, @Param('id') id: string, @Body() dto: UpdateServiceTypeDto) {
    const type = await this.prisma.serviceType.findFirst({ where: { id, storeId } });
    if (!type) throw new NotFoundException('Service type not found');
    if (dto.name !== undefined) await this.assertNameFree(storeId, dto.name.trim(), id);
    return this.prisma.serviceType.update({
      where: { id },
      data: {
        ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
        ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
        ...(dto.sortOrder !== undefined ? { sortOrder: dto.sortOrder } : {}),
      },
    });
  }

  // Only a type never used on a bill or visit can be deleted; others are hidden.
  @Delete(':id')
  @Roles(Role.SUPER_ADMIN, Role.STORE_MANAGER)
  async remove(@CurrentUser('storeId') storeId: string, @Param('id') id: string) {
    const type = await this.prisma.serviceType.findFirst({ where: { id, storeId } });
    if (!type) throw new NotFoundException('Service type not found');
    const [bills, visits] = await Promise.all([
      this.prisma.invoice.count({ where: { storeId, serviceCategory: type.key } }),
      this.prisma.serviceJob.count({ where: { storeId, serviceCategory: type.key } }),
    ]);
    if (bills + visits > 0) {
      throw new BadRequestException(`"${type.name}" is used on ${bills} bill(s) and ${visits} visit(s) — hide it instead`);
    }
    await this.prisma.serviceType.delete({ where: { id } });
    return { ok: true };
  }

  private async assertNameFree(storeId: string, name: string, exceptId?: string) {
    const clash = await this.prisma.serviceType.findFirst({
      where: { storeId, name: { equals: name, mode: 'insensitive' }, ...(exceptId ? { id: { not: exceptId } } : {}) },
    });
    if (clash) throw new BadRequestException(`"${name}" already exists`);
  }
}
