import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

type Db = Pick<Prisma.TransactionClient, 'serviceType'>;

// The fixed list the app started with; every store gets these.
export const DEFAULT_SERVICE_TYPES: Array<[string, string]> = [
  ['WARRANTY', 'Warranty'],
  ['OUT_OF_WARRANTY', 'Out of Warranty'],
  ['OTHER_SERVICE', 'Other Service'],
  ['IRF', 'IRF'],
  ['AMC', 'AMC'],
];

// Stores created after the migration start with the defaults too.
export async function ensureDefaultServiceTypes(db: Db, storeId: string) {
  const count = await db.serviceType.count({ where: { storeId } });
  if (count > 0) return;
  await db.serviceType.createMany({
    data: DEFAULT_SERVICE_TYPES.map(([key, name], i) => ({ storeId, key, name, sortOrder: i + 1 })),
    skipDuplicates: true,
  });
}

// A service type sent with a bill or visit must exist for the store (hidden
// ones are still accepted, so editing an older visit keeps its type).
export async function assertServiceType(db: Db, storeId: string, key: string | null | undefined) {
  if (!key) return;
  await ensureDefaultServiceTypes(db, storeId);
  const found = await db.serviceType.findUnique({ where: { storeId_key: { storeId, key } }, select: { id: true } });
  if (!found) throw new BadRequestException(`Unknown service type "${key}"`);
}
