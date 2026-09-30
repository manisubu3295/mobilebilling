import { Controller, Get, NotFoundException, Param } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { MasterPrismaService } from '../master-prisma/master-prisma.service';
import { TenantConnectionManager } from '../prisma/tenant-connection.manager';
import { readBillToken } from './bill-link';
import { printableBill } from './printable-bill';

// The bill a customer opens from WhatsApp — no login; the signed token in the
// link says which shop and which bill (see bill-link.ts).
@Controller('public/bill')
export class PublicBillController {
  constructor(private master: MasterPrismaService, private tenants: TenantConnectionManager) {}

  @Get(':token')
  @Throttle({ default: { ttl: 60000, limit: 60 } })
  async bill(@Param('token') token: string) {
    const ref = readBillToken(token);
    if (!ref) throw new NotFoundException('Bill not found');
    const account = await this.master.platformAccount.findUnique({ where: { id: ref.accountId }, select: { status: true } });
    if (!account || account.status !== 'ACTIVE') throw new NotFoundException('Bill not found');
    const db = await this.tenants.getClientForAccount(ref.accountId);
    const bill = await printableBill(db, ref.invoiceId);
    if (!bill) throw new NotFoundException('Bill not found');
    return bill;
  }
}
