import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { formatIsoVn } from '../../common/utils/timezone.util';
import { decimalToNumber, toNumber } from '../../common/utils/money.util';
import { CreateFeeConfigDto } from './dto/fee-settings.dto';

@Injectable()
export class SettingsService {
  constructor(private readonly prisma: PrismaService) {}

  async getFeeSettings() {
    const configs = await this.prisma.feeConfig.findMany({
      orderBy: { version: 'desc' },
      include: {
        createdBy: { select: { id: true, username: true, fullName: true } },
        commissionRates: {
          include: {
            category: { select: { id: true, code: true, name: true } },
          },
          orderBy: { category: { name: 'asc' } },
        },
      },
    });

    const formatted = configs.map((c) => this.formatFeeConfig(c));
    const active = formatted.find((c) => c.is_active) ?? null;

    return {
      active,
      history: formatted,
    };
  }

  async getActiveFeeConfigRaw() {
    const active = await this.prisma.feeConfig.findFirst({
      where: { isActive: true },
      include: { commissionRates: true },
      orderBy: { version: 'desc' },
    });
    if (!active) {
      throw new NotFoundException('No active fee configuration found. Please configure fees first.');
    }
    return active;
  }

  async createFeeConfig(dto: CreateFeeConfigDto, userId: string) {
    // Validate unique category_ids and existence
    const categoryIds = dto.commission_rates.map((r) => r.category_id);
    const uniqueCategoryIds = new Set(categoryIds);
    if (uniqueCategoryIds.size !== categoryIds.length) {
      throw new BadRequestException('Duplicate category_id in commission_rates');
    }

    if (categoryIds.length > 0) {
      const existingCount = await this.prisma.productCategory.count({
        where: { id: { in: categoryIds } },
      });
      if (existingCount !== categoryIds.length) {
        throw new BadRequestException('One or more category_id values do not exist');
      }
    }

    const created = await this.prisma.$transaction(async (tx) => {
      const latest = await tx.feeConfig.findFirst({
        orderBy: { version: 'desc' },
        select: { version: true },
      });
      const nextVersion = (latest?.version ?? 0) + 1;

      await tx.feeConfig.updateMany({
        where: { isActive: true },
        data: { isActive: false },
      });

      return tx.feeConfig.create({
        data: {
          version: nextVersion,
          isActive: true,
          transactionFeeRate: new Prisma.Decimal(dto.transaction_fee_rate.toFixed(4)),
          processingFee: BigInt(dto.processing_fee),
          packagingFee: BigInt(dto.packaging_fee),
          otherProgramRate: new Prisma.Decimal((dto.other_program_rate ?? 0).toFixed(4)),
          otherProgramFixed: BigInt(dto.other_program_fixed ?? 0),
          effectiveFrom: dto.effective_from ? new Date(dto.effective_from) : new Date(),
          note: dto.note ?? null,
          createdById: userId,
          commissionRates: {
            create: dto.commission_rates.map((r) => ({
              categoryId: r.category_id,
              commissionRate: new Prisma.Decimal(r.commission_rate.toFixed(4)),
            })),
          },
        },
        include: {
          createdBy: { select: { id: true, username: true, fullName: true } },
          commissionRates: {
            include: {
              category: { select: { id: true, code: true, name: true } },
            },
          },
        },
      });
    });

    return this.formatFeeConfig(created);
  }

  private formatFeeConfig(c: any) {
    return {
      id: c.id,
      version: c.version,
      is_active: c.isActive,
      transaction_fee_rate: decimalToNumber(c.transactionFeeRate),
      processing_fee: toNumber(c.processingFee),
      packaging_fee: toNumber(c.packagingFee),
      other_program_rate: decimalToNumber(c.otherProgramRate),
      other_program_fixed: toNumber(c.otherProgramFixed),
      effective_from: formatIsoVn(c.effectiveFrom),
      note: c.note,
      created_by: c.createdBy
        ? {
            id: c.createdBy.id,
            username: c.createdBy.username,
            full_name: c.createdBy.fullName,
          }
        : null,
      commission_rates: c.commissionRates.map((cr: any) => ({
        category_id: cr.categoryId,
        category_code: cr.category?.code ?? null,
        category_name: cr.category?.name ?? null,
        commission_rate: decimalToNumber(cr.commissionRate),
      })),
      created_at: formatIsoVn(c.createdAt),
    };
  }
}
