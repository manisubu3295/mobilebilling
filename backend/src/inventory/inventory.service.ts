import { Injectable, NotFoundException, ConflictException, BadRequestException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AuditAction, ProductType, StockMovementType } from '@prisma/client';
import { recordMovement } from './stock-movements';
import { CreateProductDto } from './dto/create-product.dto';
import { AddSerialUnitsDto } from './dto/add-serial-units.dto';
import { UpdateProductDto, UpdateSkuDto } from './dto/update-product.dto';
import { Decimal } from '@prisma/client/runtime/library';
import { unitAllowsDecimal } from '../common/units';

@Injectable()
export class InventoryService {
  constructor(private prisma: PrismaService) {}

  async createProduct(dto: CreateProductDto, userId: string, storeId: string) {
    const isService = dto.type === ProductType.SERVICE;

    for (const sku of dto.skus) {
      const unit = sku.unit || 'PCS';
      if (!isService && !sku.isSerialized && sku.stockQty != null && !unitAllowsDecimal(unit) && !Number.isInteger(sku.stockQty)) {
        throw new BadRequestException(`"${unit}" is stocked in whole numbers — opening stock must be a whole number`);
      }
    }

    const product = await this.prisma.product.create({
      data: {
        name: dto.name,
        brand: dto.brand || null,
        partNumber: dto.partNumber || null,
        categoryId: dto.categoryId,
        storeId,
        description: dto.description || null,
        hsnCode: dto.hsnCode || null,
        billNote: dto.billNote?.trim() || null,
        requiresService: dto.requiresService ?? false,
        type: dto.type ?? ProductType.PHYSICAL,
        customFields: dto.customFields ?? undefined,
        skus: {
          // A service has no physical stock — force these regardless of what
          // was submitted, rather than trusting the client to leave them out.
          create: dto.skus.map((sku) => ({
            variantName: sku.variantName,
            unit: sku.unit || 'PCS',
            isSerialized: isService ? false : (sku.isSerialized ?? false),
            stockQty: isService ? 0 : (sku.isSerialized ? 0 : (sku.stockQty ?? 0)),
            costPrice: new Decimal(sku.costPrice),
            sellingPrice: new Decimal(sku.sellingPrice),
            taxRate: new Decimal(sku.taxRate ?? 18),
            lowStockThreshold: sku.lowStockThreshold ?? 5,
            barcode: sku.barcode || null,
            storeId,
          })),
        },
      },
      include: { skus: true, category: true },
    });

    await this.prisma.auditLog.create({
      data: {
        storeId,
        userId,
        action: AuditAction.STOCK_IN,
        entityType: 'Product',
        entityId: product.id,
        newValues: { name: product.name, partNumber: product.partNumber },
      },
    });
    for (const s of product.skus) {
      if (!s.isSerialized) {
        await recordMovement(this.prisma, { storeId, skuId: s.id, type: StockMovementType.OPENING, quantity: s.stockQty, note: 'Opening stock', userId });
      }
    }

    return this._serializeProductStock(product);
  }

  // SKU.stockQty is a Decimal column (fractional stock for KG/LITER/METER) but
  // this module's response contract has always been a plain JSON number —
  // normalize it on the way out rather than pushing a Decimal-as-string onto
  // every consumer (inventory page, low-stock alerts, CSV export) the way
  // money fields already are.
  private _serializeProductStock<T extends { skus: Array<{ stockQty: any }> }>(product: T): T {
    return { ...product, skus: product.skus.map((s) => ({ ...s, stockQty: Number(s.stockQty) })) };
  }

  async listProducts(
    storeId: string,
    filters: { search?: string; categoryId?: string; lowStock?: boolean; includeInactive?: boolean },
  ) {
    const where: any = { storeId };
    if (!filters.includeInactive) where.isActive = true;
    if (filters.categoryId) where.categoryId = filters.categoryId;
    if (filters.search) {
      where.OR = [
        { name: { contains: filters.search, mode: 'insensitive' } },
        { brand: { contains: filters.search, mode: 'insensitive' } },
        { partNumber: { contains: filters.search, mode: 'insensitive' } },
      ];
    }

    const products = await this.prisma.product.findMany({
      where,
      include: {
        category: true,
        skus: {
          include: {
            _count: { select: { serialInventory: { where: { status: 'IN_STOCK' } } } },
          },
        },
      },
      orderBy: { updatedAt: 'desc' },
    });

    const filtered = filters.lowStock
      ? products.filter((p) =>
          p.skus.some((s) => {
            const effectiveStock = s.isSerialized ? s._count.serialInventory : Number(s.stockQty);
            return effectiveStock <= s.lowStockThreshold;
          }),
        )
      : products;

    return filtered.map((p) => this._serializeProductStock(p));
  }

  async getProduct(id: string, storeId: string) {
    const product = await this.prisma.product.findFirst({
      where: { id, storeId },
      include: {
        category: true,
        skus: {
          include: {
            serialInventory: { where: { status: 'IN_STOCK' } },
            _count: { select: { serialInventory: { where: { status: 'IN_STOCK' } } } },
          },
        },
      },
    });

    if (!product) throw new NotFoundException('Product not found');
    return this._serializeProductStock(product);
  }

  async updateProduct(id: string, dto: UpdateProductDto, storeId: string) {
    const product = await this.prisma.product.findFirst({ where: { id, storeId } });
    if (!product) throw new NotFoundException('Product not found');

    const updated = await this.prisma.product.update({
      where: { id },
      data: {
        ...(dto.name !== undefined && { name: dto.name }),
        ...(dto.brand !== undefined && { brand: dto.brand || null }),
        ...(dto.partNumber !== undefined && { partNumber: dto.partNumber || null }),
        ...(dto.categoryId !== undefined && { categoryId: dto.categoryId }),
        ...(dto.description !== undefined && { description: dto.description || null }),
        ...(dto.hsnCode !== undefined && { hsnCode: dto.hsnCode || null }),
        ...(dto.billNote !== undefined && { billNote: dto.billNote.trim() || null }),
        ...(dto.requiresService !== undefined && { requiresService: dto.requiresService }),
        ...(dto.type !== undefined && { type: dto.type }),
        ...(dto.customFields !== undefined && { customFields: dto.customFields }),
      },
      include: { skus: true, category: true },
    });

    // Switching to Service strips any real stock it was carrying — a
    // service has no physical inventory, regardless of what it had before.
    if (dto.type === ProductType.SERVICE) {
      await this.prisma.sKU.updateMany({
        where: { productId: id },
        data: { isSerialized: false, stockQty: 0 },
      });
      updated.skus = updated.skus.map((s) => ({ ...s, isSerialized: false, stockQty: new Decimal(0) }));
    }

    return this._serializeProductStock(updated);
  }

  async toggleProductActive(id: string, storeId: string) {
    const product = await this.prisma.product.findFirst({ where: { id, storeId } });
    if (!product) throw new NotFoundException('Product not found');
    const updated = await this.prisma.product.update({
      where: { id },
      data: { isActive: !product.isActive },
      include: { skus: true, category: true },
    });
    return this._serializeProductStock(updated);
  }

  async updateSku(skuId: string, dto: UpdateSkuDto, storeId: string) {
    const sku = await this.prisma.sKU.findFirst({ where: { id: skuId, storeId } });
    if (!sku) throw new NotFoundException('SKU not found');

    return this.prisma.sKU.update({
      where: { id: skuId },
      data: {
        ...(dto.variantName !== undefined && { variantName: dto.variantName }),
        ...(dto.unit !== undefined && { unit: dto.unit }),
        ...(dto.costPrice !== undefined && { costPrice: new Decimal(dto.costPrice) }),
        ...(dto.sellingPrice !== undefined && { sellingPrice: new Decimal(dto.sellingPrice) }),
        ...(dto.taxRate !== undefined && { taxRate: new Decimal(dto.taxRate) }),
        ...(dto.lowStockThreshold !== undefined && { lowStockThreshold: dto.lowStockThreshold }),
        ...(dto.barcode !== undefined && { barcode: dto.barcode || null }),
      },
    });
  }

  async addSerialUnits(dto: AddSerialUnitsDto, userId: string, storeId: string) {
    const sku = await this.prisma.sKU.findFirst({ where: { id: dto.skuId, storeId } });
    if (!sku) throw new NotFoundException('SKU not found');

    if (!sku.isSerialized) {
      // Non-serialized: bulk qty increment
      const qty = dto.bulkQty;
      if (!qty || qty <= 0) throw new BadRequestException('Provide bulkQty > 0 for non-serialized SKUs');
      if (!unitAllowsDecimal(sku.unit) && !Number.isInteger(qty)) {
        throw new BadRequestException(`"${sku.variantName}" is stocked in whole ${sku.unit} — bulkQty must be a whole number`);
      }

      await this.prisma.sKU.update({
        where: { id: sku.id },
        data: { stockQty: { increment: qty } },
      });
      await recordMovement(this.prisma, {
        storeId, skuId: sku.id, type: StockMovementType.STOCK_IN, quantity: qty, supplierId: dto.supplierId ?? null, userId,
      });

      await this.prisma.auditLog.create({
        data: {
          storeId,
          userId,
          action: AuditAction.STOCK_IN,
          entityType: 'SKU',
          entityId: dto.skuId,
          newValues: { addedQty: qty, newStockQty: Number(sku.stockQty) + qty },
        },
      });

      return { added: qty };
    }

    // Serialized: create individual serial inventory records
    const units = dto.units ?? [];
    if (units.length === 0) throw new BadRequestException('Provide units array for serialized SKUs');

    const serials = units.map((u) => u.serialNumber).filter(Boolean) as string[];
    if (serials.length > 0) {
      const existingSn = await this.prisma.serialInventory.findFirst({
        where: { serialNumber: { in: serials } },
      });
      if (existingSn) throw new ConflictException(`Serial number "${existingSn.serialNumber}" already exists`);
    }

    const created = await this.prisma.serialInventory.createMany({
      data: units.map((u) => ({
        skuId: dto.skuId,
        storeId,
        supplierId: dto.supplierId ?? null,
        serialNumber: u.serialNumber || null,
        batchNumber: u.batchNumber || null,
        purchasedAt: dto.purchasedAt ? new Date(dto.purchasedAt) : new Date(),
      })),
    });

    await this.prisma.auditLog.create({
      data: {
        storeId,
        userId,
        action: AuditAction.STOCK_IN,
        entityType: 'SerialInventory',
        entityId: dto.skuId,
        newValues: { count: created.count, skuId: dto.skuId },
      },
    });
    await recordMovement(this.prisma, {
      storeId, skuId: dto.skuId, type: StockMovementType.STOCK_IN, quantity: created.count, supplierId: dto.supplierId ?? null, userId,
    });

    return { added: created.count };
  }

  async listSerialUnits(storeId: string, filters: { status?: string; skuId?: string }) {
    const where: any = { storeId };
    if (filters.status) where.status = filters.status;
    if (filters.skuId) where.skuId = filters.skuId;

    return this.prisma.serialInventory.findMany({
      where,
      include: { sku: { include: { product: true } } },
      orderBy: { createdAt: 'desc' },
    });
  }

  async getLowStockAlerts(storeId: string) {
    const skus = await this.prisma.sKU.findMany({
      // Service items have no physical stock — nothing to alert on.
      where: { storeId, product: { type: { not: ProductType.SERVICE } } },
      include: {
        product: true,
        _count: { select: { serialInventory: { where: { status: 'IN_STOCK' } } } },
      },
    });

    return skus
      .map((s) => ({
        skuId: s.id,
        variantName: s.variantName,
        productName: s.product.name,
        partNumber: s.product.partNumber,
        isSerialized: s.isSerialized,
        unit: s.unit,
        // Decimal column now (fractional stock for KG/LITER/METER) — normalize
        // to a plain number, matching this endpoint's existing contract.
        currentStock: s.isSerialized ? s._count.serialInventory : Number(s.stockQty),
        threshold: s.lowStockThreshold,
      }))
      .filter((s) => s.currentStock <= s.threshold);
  }

  // productCount: how many products sit in each category (for Manage categories).
  async listCategories() {
    const cats = await this.prisma.category.findMany({
      orderBy: { name: 'asc' },
      include: { _count: { select: { products: true } } },
    });
    return cats.map(({ _count, ...c }) => ({ ...c, productCount: _count.products }));
  }

  // Names are matched ignoring case, so "irf" and "IRF" can't both exist.
  private async assertCategoryNameFree(name: string, exceptId?: string) {
    const clash = await this.prisma.category.findFirst({
      where: { name: { equals: name, mode: 'insensitive' }, ...(exceptId ? { id: { not: exceptId } } : {}) },
    });
    if (clash) throw new ConflictException(`Category "${clash.name}" already exists`);
  }

  async createCategory(name: string) {
    const trimmed = (name ?? '').trim();
    if (!trimmed) throw new BadRequestException('Category name is required');
    // Re-adding a hidden category's name brings it back instead of failing
    // with "already exists" for a name the person can't see in the list.
    const hidden = await this.prisma.category.findFirst({ where: { name: { equals: trimmed, mode: 'insensitive' }, isActive: false } });
    if (hidden) return this.prisma.category.update({ where: { id: hidden.id }, data: { isActive: true } });
    await this.assertCategoryNameFree(trimmed);
    return this.prisma.category.create({ data: { name: trimmed } });
  }

  // Rename and/or hide (isActive false) a category. A hidden category keeps
  // its products but isn't offered when adding or editing a product.
  async updateCategory(id: string, body: { name?: string; isActive?: boolean }) {
    const cat = await this.prisma.category.findUnique({ where: { id } });
    if (!cat) throw new NotFoundException('Category not found');
    const data: { name?: string; isActive?: boolean } = {};
    if (body?.name !== undefined) {
      const trimmed = String(body.name ?? '').trim();
      if (!trimmed) throw new BadRequestException('Category name is required');
      await this.assertCategoryNameFree(trimmed, id);
      data.name = trimmed;
    }
    if (typeof body?.isActive === 'boolean') data.isActive = body.isActive;
    if (!Object.keys(data).length) throw new BadRequestException('Nothing to change');
    return this.prisma.category.update({ where: { id }, data });
  }

  // Deletes a category. Every product needs a category, so one that still
  // has products must name where they move to (this is also how two
  // categories are merged).
  async deleteCategory(id: string, moveToId?: string) {
    const cat = await this.prisma.category.findUnique({
      where: { id },
      include: { _count: { select: { products: true } } },
    });
    if (!cat) throw new NotFoundException('Category not found');
    const count = cat._count.products;
    if (count > 0) {
      if (!moveToId) throw new BadRequestException(`"${cat.name}" has ${count} product(s) — choose a category to move them to`);
      if (moveToId === id) throw new BadRequestException('Choose a different category to move the products to');
      const target = await this.prisma.category.findUnique({ where: { id: moveToId } });
      if (!target) throw new NotFoundException('Category to move the products to was not found');
    }
    await this.prisma.$transaction(async (tx) => {
      if (count > 0) await tx.product.updateMany({ where: { categoryId: id }, data: { categoryId: moveToId! } });
      await tx.category.delete({ where: { id } });
    });
    return { deleted: true, moved: count };
  }

  async importProducts(
    rows: Array<{
      productName: string;
      brand?: string;
      partNumber?: string;
      notes?: string;
      categoryName: string;
      hsnCode?: string;
      variantName: string;
      unit?: string;
      sellingPrice: number;
      costPrice?: number;
      taxRate?: number;
      lowStockThreshold?: number;
      openingStock?: number;
    }>,
    userId: string,
    storeId: string,
  ) {
    const created: string[] = [];
    const errors: { row: number; reason: string }[] = [];

    // Cache categories to avoid repeated DB hits
    const categoryCache = new Map<string, string>();
    const allCategories = await this.prisma.category.findMany();
    allCategories.forEach((c) => categoryCache.set(c.name.toLowerCase(), c.id));

    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      try {
        if (!row.productName?.trim()) throw new Error('Product Name is required');
        if (!row.variantName?.trim()) throw new Error('Variant Name is required');
        if (!row.sellingPrice || isNaN(Number(row.sellingPrice))) throw new Error('Selling Price must be a number');

        // Find or create category
        const catKey = (row.categoryName || 'Other').toLowerCase().trim();
        let categoryId = categoryCache.get(catKey);
        if (!categoryId) {
          const newCat = await this.prisma.category.create({ data: { name: row.categoryName || 'Other' } });
          categoryId = newCat.id;
          categoryCache.set(catKey, categoryId);
        }

        const product = await this.prisma.product.create({
          data: {
            name: row.productName.trim(),
            brand: row.brand?.trim() || null,
            partNumber: row.partNumber?.trim() || null,
            customFields: row.notes?.trim()
              ? { notes: row.notes.trim() }
              : undefined,
            categoryId,
            hsnCode: row.hsnCode?.trim() || null,
            storeId,
            skus: {
              create: [{
                variantName: row.variantName.trim(),
                unit: (row.unit || 'PCS').toUpperCase(),
                isSerialized: false,
                stockQty: Number(row.openingStock) || 0,
                costPrice: new Decimal(Number(row.costPrice) || 0),
                sellingPrice: new Decimal(Number(row.sellingPrice)),
                taxRate: new Decimal(Number(row.taxRate) || 18),
                lowStockThreshold: Number(row.lowStockThreshold) || 5,
                storeId,
              }],
            },
          },
        });

        await this.prisma.auditLog.create({
          data: {
            storeId, userId,
            action: AuditAction.STOCK_IN,
            entityType: 'Product',
            entityId: product.id,
            newValues: { importedFrom: 'CSV', name: product.name },
          },
        });
        const importedSku = await this.prisma.sKU.findFirst({ where: { productId: product.id }, select: { id: true, stockQty: true } });
        if (importedSku) {
          await recordMovement(this.prisma, { storeId, skuId: importedSku.id, type: StockMovementType.OPENING, quantity: importedSku.stockQty, note: 'Imported', userId });
        }

        created.push(row.productName);
      } catch (err: any) {
        errors.push({ row: i + 2, reason: err.message });
      }
    }

    return { created: created.length, errors };
  }

  async updatePrice(
    skuId: string,
    data: { sellingPrice: number; costPrice?: number },
    userId: string,
    storeId: string,
  ) {
    const sku = await this.prisma.sKU.findFirst({ where: { id: skuId, storeId } });
    if (!sku) throw new NotFoundException('SKU not found');

    const oldValues = { sellingPrice: sku.sellingPrice, costPrice: sku.costPrice };

    const updated = await this.prisma.sKU.update({
      where: { id: skuId },
      data: {
        sellingPrice: new Decimal(data.sellingPrice),
        ...(data.costPrice != null && { costPrice: new Decimal(data.costPrice) }),
      },
    });

    await this.prisma.auditLog.create({
      data: {
        storeId,
        userId,
        action: AuditAction.PRICE_CHANGE,
        entityType: 'SKU',
        entityId: skuId,
        oldValues,
        newValues: { sellingPrice: data.sellingPrice },
      },
    });

    return { ...updated, stockQty: Number(updated.stockQty) };
  }
}
