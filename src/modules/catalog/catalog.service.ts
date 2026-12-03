import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { formatIsoVn } from '../../common/utils/timezone.util';
import { decimalToNumber, toNumber } from '../../common/utils/money.util';
import {
  AssignSkuCategoryDto,
  CreateCategoryDto,
  QuerySkusDto,
  UpdateCategoryDto,
  UpdateSkuCogsDto,
} from './dto/catalog.dto';

@Injectable()
export class CatalogService {
  constructor(private readonly prisma: PrismaService) { }

  // ---- Categories ----

  async listCategories() {
    const categories = await this.prisma.productCategory.findMany({
      orderBy: { name: 'asc' },
      include: {
        _count: { select: { skus: true, products: true } },
      },
    });

    return categories.map((c) => ({
      id: c.id,
      code: c.code,
      name: c.name,
      description: c.description,
      is_active: c.isActive,
      sku_count: c._count.skus,
      product_count: c._count.products,
      created_at: formatIsoVn(c.createdAt),
      updated_at: formatIsoVn(c.updatedAt),
    }));
  }

  async createCategory(dto: CreateCategoryDto) {
    const existing = await this.prisma.productCategory.findFirst({
      where: { OR: [{ code: dto.code }, { name: dto.name }] },
    });
    if (existing) {
      throw new ConflictException('Category code or name already exists');
    }

    const created = await this.prisma.productCategory.create({
      data: {
        code: dto.code.trim().toUpperCase(),
        name: dto.name.trim(),
        description: dto.description ?? null,
      },
    });

    return {
      id: created.id,
      code: created.code,
      name: created.name,
      description: created.description,
      is_active: created.isActive,
      sku_count: 0,
      created_at: formatIsoVn(created.createdAt),
      updated_at: formatIsoVn(created.updatedAt),
    };
  }

  async updateCategory(id: string, dto: UpdateCategoryDto) {
    const existing = await this.prisma.productCategory.findUnique({ where: { id } });
    if (!existing) {
      throw new NotFoundException(`Category ${id} not found`);
    }

    const updated = await this.prisma.productCategory.update({
      where: { id },
      data: {
        name: dto.name !== undefined ? dto.name.trim() : undefined,
        description: dto.description !== undefined ? dto.description : undefined,
        isActive: dto.is_active !== undefined ? dto.is_active : undefined,
      },
      include: {
        _count: { select: { skus: true } },
      },
    });

    return {
      id: updated.id,
      code: updated.code,
      name: updated.name,
      description: updated.description,
      is_active: updated.isActive,
      sku_count: updated._count.skus,
      created_at: formatIsoVn(updated.createdAt),
      updated_at: formatIsoVn(updated.updatedAt),
    };
  }

  // ---- Products ----

  async listProducts(search?: string) {
    const products = await this.prisma.product.findMany({
      where: search
        ? {
          OR: [
            { name: { contains: search, mode: 'insensitive' } },
            { platformProductId: { contains: search, mode: 'insensitive' } },
          ],
        }
        : undefined,
      orderBy: { createdAt: 'desc' },
      include: {
        category: { select: { id: true, code: true, name: true } },
        _count: { select: { skus: true } },
      },
    });

    return products.map((p) => ({
      id: p.id,
      platform_product_id: p.platformProductId,
      name: p.name,
      is_active: p.isActive,
      category: p.category,
      sku_count: p._count.skus,
      created_at: formatIsoVn(p.createdAt),
      updated_at: formatIsoVn(p.updatedAt),
    }));
  }

  // ---- SKUs ----

  async listSkus(query: QuerySkusDto) {
    const where: any = {};

    if (query.category_id) {
      where.categoryId = query.category_id;
    } else if (query.missing_category === 'true') {
      where.categoryId = null;
    }

    if (query.zero_cogs === 'true') {
      where.currentCogs = BigInt(0);
    }

    if (query.search) {
      where.OR = [
        { sellerSku: { contains: query.search, mode: 'insensitive' } },
        { platformSkuId: { contains: query.search, mode: 'insensitive' } },
        { variantName: { contains: query.search, mode: 'insensitive' } },
        { product: { name: { contains: query.search, mode: 'insensitive' } } },
      ];
    }

    const skus = await this.prisma.sku.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      include: {
        product: { select: { id: true, platformProductId: true, name: true, isActive: true } },
        category: { select: { id: true, code: true, name: true } },
      },
    });

    return skus.map((s) => ({
      id: s.id,
      product_id: s.productId,
      product_name: s.product.name,
      platform_product_id: s.product.platformProductId,
      platform_sku_id: s.platformSkuId,
      seller_sku: s.sellerSku,
      variant_name: s.variantName,
      variant_attributes: s.variantAttributes,
      listed_price: toNumber(s.listedPrice),
      current_cogs: toNumber(s.currentCogs),
      is_active: s.isActive,
      category_id: s.categoryId,
      category_name: s.category?.name ?? null,
      category: s.category,
      created_at: formatIsoVn(s.createdAt),
      updated_at: formatIsoVn(s.updatedAt),
    }));
  }

  async assignSkuCategory(skuId: string, dto: AssignSkuCategoryDto) {
    const [sku, category] = await Promise.all([
      this.prisma.sku.findUnique({ where: { id: skuId } }),
      this.prisma.productCategory.findUnique({ where: { id: dto.category_id } }),
    ]);

    if (!sku) throw new NotFoundException(`SKU ${skuId} not found`);
    if (!category) throw new NotFoundException(`Category ${dto.category_id} not found`);

    // Default apply_to_product = true so product-level sync resolves the assigned category automatically
    const applyToProduct = dto.apply_to_product ?? true;

    const updated = await this.prisma.$transaction(async (tx) => {
      if (applyToProduct) {
        await tx.product.update({
          where: { id: sku.productId },
          data: { categoryId: category.id },
        });
        await tx.sku.updateMany({
          where: { productId: sku.productId },
          data: { categoryId: category.id },
        });
      }

      return tx.sku.update({
        where: { id: skuId },
        data: { categoryId: category.id },
        include: {
          category: { select: { id: true, code: true, name: true } },
        },
      });
    });

    return {
      id: updated.id,
      seller_sku: updated.sellerSku,
      category_id: updated.categoryId,
      category: updated.category,
      applied_to_product: applyToProduct,
      updated_at: formatIsoVn(updated.updatedAt),
    };
  }

  async updateSkuCogs(skuId: string, dto: UpdateSkuCogsDto, userId: string) {
    const rawCogs = dto.cogs ?? dto.cogs_amount;
    if (rawCogs === undefined) {
      throw new BadRequestException('Either cogs or cogs_amount is required');
    }

    const sku = await this.prisma.sku.findUnique({ where: { id: skuId } });
    if (!sku) throw new NotFoundException(`SKU ${skuId} not found`);

    const cogsBigInt = BigInt(rawCogs);
    const effectiveFrom = dto.effective_from ? new Date(dto.effective_from) : new Date();

    const [updatedSku, historyEntry] = await this.prisma.$transaction([
      this.prisma.sku.update({
        where: { id: skuId },
        data: { currentCogs: cogsBigInt },
      }),
      this.prisma.cogsHistory.create({
        data: {
          skuId,
          cogs: cogsBigInt,
          effectiveFrom,
          note: dto.note ?? null,
          createdById: userId,
        },
      }),
    ]);

    return {
      sku_id: updatedSku.id,
      seller_sku: updatedSku.sellerSku,
      current_cogs: toNumber(updatedSku.currentCogs),
      history_entry: {
        id: historyEntry.id,
        cogs: toNumber(historyEntry.cogs),
        effective_from: formatIsoVn(historyEntry.effectiveFrom),
        note: historyEntry.note,
        created_at: formatIsoVn(historyEntry.createdAt),
      },
    };
  }

  async getSkuCogsHistory(skuId: string) {
    const sku = await this.prisma.sku.findUnique({
      where: { id: skuId },
      select: { id: true, sellerSku: true, variantName: true, currentCogs: true },
    });
    if (!sku) throw new NotFoundException(`SKU ${skuId} not found`);

    const history = await this.prisma.cogsHistory.findMany({
      where: { skuId },
      orderBy: [{ effectiveFrom: 'desc' }, { createdAt: 'desc' }],
      include: {
        createdBy: { select: { id: true, username: true, fullName: true } },
      },
    });

    return {
      sku_id: sku.id,
      seller_sku: sku.sellerSku,
      variant_name: sku.variantName,
      current_cogs: toNumber(sku.currentCogs),
      history: history.map((h) => ({
        id: h.id,
        cogs: toNumber(h.cogs),
        effective_from: formatIsoVn(h.effectiveFrom),
        note: h.note,
        created_by: h.createdBy
          ? {
            id: h.createdBy.id,
            username: h.createdBy.username,
            full_name: h.createdBy.fullName,
          }
          : null,
        created_at: formatIsoVn(h.createdAt),
      })),
    };
  }
}
