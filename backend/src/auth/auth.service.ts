import {
  Injectable,
  UnauthorizedException,
  ForbiddenException,
  ConflictException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as argon2 from 'argon2';
import { v4 as uuidv4 } from 'uuid';
import { Role, PrismaClient } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { MasterPrismaService } from '../master-prisma/master-prisma.service';
import { TenantConnectionManager } from '../prisma/tenant-connection.manager';
import { TenantProvisioningService } from '../tenancy/tenant-provisioning.service';
import { LoginDto } from './dto/login.dto';
import { SignupDto } from './dto/signup.dto';
import { ForgotPasswordDto } from './dto/forgot-password.dto';
import { ChangePasswordDto } from './dto/change-password.dto';
import { MailerService } from '../mailer/mailer.service';
import { accountAllowed, onlyAccountId } from '../common/single-tenant';

@Injectable()
export class AuthService {
  constructor(
    private prisma: PrismaService,
    private master: MasterPrismaService,
    private tenantConnections: TenantConnectionManager,
    private tenantProvisioning: TenantProvisioningService,
    private jwtService: JwtService,
    private mailer: MailerService,
  ) {}

  async signup(dto: SignupDto) {
    if (onlyAccountId()) throw new ForbiddenException('New sign-ups are closed on this server');
    const existing = await this.master.platformAccount.findFirst({
      where: { OR: [{ email: dto.email }, { phone: dto.phone }] },
    });
    if (existing) {
      const field = existing.email === dto.email ? 'email' : 'phone';
      throw new ConflictException(`An account with this ${field} already exists`);
    }
    // Also reject an email already claimed by some other tenant's staff user
    // (added via User Management, not necessarily that tenant's own signup
    // email) — otherwise we'd provision a whole new tenant DB before finding
    // out the PlatformUserEmail insert below can never succeed.
    const emailTaken = await this.master.platformUserEmail.findUnique({ where: { email: dto.email } });
    if (emailTaken) throw new ConflictException('An account with this email already exists');

    const accountId = uuidv4().replace(/-/g, '');
    const { dbName, dbUrl } = await this.tenantProvisioning.provisionTenantDatabase(accountId);
    const tenantClient = this.tenantConnections.registerClient(accountId, dbUrl);

    const passwordHash = await argon2.hash(dto.password);
    const store = await tenantClient.store.create({ data: { name: dto.businessName } });
    const user = await tenantClient.user.create({
      data: {
        email: dto.email,
        phone: dto.phone,
        passwordHash,
        name: dto.ownerName,
        role: Role.SUPER_ADMIN,
        storeId: store.id,
      },
    });

    await this.master.platformAccount.create({
      data: {
        id: accountId,
        businessName: dto.businessName,
        ownerName: dto.ownerName,
        email: dto.email,
        phone: dto.phone,
        tenantDbName: dbName,
        tenantDbUrl: dbUrl,
      },
    });
    // Login resolves a tenant purely from email -> PlatformUserEmail -> accountId,
    // so the owner's own login email needs a row here too (see UsersService.createUser
    // for how every other staff login gets registered the same way).
    await this.master.platformUserEmail.create({ data: { email: dto.email, accountId } });

    const tokens = await this.generateTokens(user.id, user.role, user.storeId, accountId);
    await this.storeRefreshToken(tenantClient, user.id, tokens.refreshToken);

    return { user: { id: user.id, name: user.name, role: user.role, store }, ...tokens };
  }

  async login(dto: LoginDto, ipAddress: string) {
    // PlatformAccount.email is only the original signer-upper — any user
    // (including staff added later via User Management) resolves their
    // tenant through PlatformUserEmail instead.
    const userEmail = await this.master.platformUserEmail.findUnique({
      where: { email: dto.email },
      include: { account: true },
    });
    const account = userEmail?.account;
    if (!account || account.status !== 'ACTIVE' || !accountAllowed(account.id)) {
      throw new UnauthorizedException('Invalid credentials');
    }

    const tenantClient = await this.tenantConnections.getClientForAccount(account.id);
    const user = await tenantClient.user.findUnique({
      where: { email: dto.email },
      include: { store: true },
    });

    if (!user || !user.isActive) {
      throw new UnauthorizedException('Invalid credentials');
    }

    const pwMatch = await argon2.verify(user.passwordHash, dto.password);
    if (!pwMatch) throw new UnauthorizedException('Invalid credentials');

    const tokens = await this.generateTokens(user.id, user.role, user.storeId, account.id);
    await this.storeRefreshToken(tenantClient, user.id, tokens.refreshToken);

    return {
      user: { id: user.id, name: user.name, role: user.role, store: user.store },
      account: {
        licenseExpiresAt: account.licenseExpiresAt,
        serviceModuleEnabled: account.serviceModuleEnabled,
        websiteEnabled: account.websiteEnabled,
        siteKey: account.siteKey,
      },
      ...tokens,
    };
  }

  async refresh(refreshToken: string) {
    if (!refreshToken) throw new ForbiddenException('Refresh token invalid or expired');

    let payload: { sub: string; role: string; storeId: string; accountId: string };
    try {
      payload = this.jwtService.verify(refreshToken, { secret: process.env.JWT_REFRESH_SECRET });
    } catch {
      throw new ForbiddenException('Refresh token invalid or expired');
    }

    const tenantClient = await this.tenantConnections.getClientForAccount(payload.accountId);
    const stored = await tenantClient.refreshToken.findUnique({
      where: { token: refreshToken },
      include: { user: true },
    });

    if (!stored || stored.expiresAt < new Date()) {
      throw new ForbiddenException('Refresh token invalid or expired');
    }

    // Rotate: delete old, issue new
    await tenantClient.refreshToken.delete({ where: { id: stored.id } });

    const tokens = await this.generateTokens(
      stored.user.id,
      stored.user.role,
      stored.user.storeId,
      payload.accountId,
    );
    await this.storeRefreshToken(tenantClient, stored.user.id, tokens.refreshToken);
    return tokens;
  }

  async forgotPassword(dto: ForgotPasswordDto) {
    // Always return the same generic response regardless of whether the account
    // exists — avoids leaking which emails are registered. Resolved the same way
    // login resolves a tenant: via PlatformUserEmail, not just the account owner.
    const userEmail = await this.master.platformUserEmail.findUnique({
      where: { email: dto.email },
      include: { account: true },
    });
    const account = userEmail?.account;
    if (account && account.status === 'ACTIVE' && accountAllowed(account.id)) {
      await this.master.passwordResetRequest.create({
        data: { accountId: account.id, requestedEmail: dto.email },
      });

      const adminEmail = await this.mailer.getAdminNotifyEmail();
      if (adminEmail) {
        await this.mailer.send(
          adminEmail,
          'Password reset requested',
          `Business: ${account.businessName}\nOwner: ${account.ownerName}\nEmail: ${account.email}\n\nReset it from the platform admin console.`,
        );
      }
    }

    return { message: 'If an account exists for this email, a reset request has been sent to the admin.' };
  }

  async logout(refreshToken: string) {
    if (!refreshToken) return;
    await this.prisma.refreshToken.deleteMany({ where: { token: refreshToken } });
  }

  // Self-service change for the logged-in user — distinct from forgotPassword
  // (which escalates to the platform admin) and from UsersService.resetPassword
  // (an admin resetting someone else's). Invalidates other sessions so a
  // stolen old password stops working immediately.
  async changePassword(userId: string, dto: ChangePasswordDto) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new UnauthorizedException('User not found');

    const pwMatch = await argon2.verify(user.passwordHash, dto.currentPassword);
    if (!pwMatch) throw new UnauthorizedException('Current password is incorrect');

    const passwordHash = await argon2.hash(dto.newPassword);
    await this.prisma.$transaction([
      this.prisma.user.update({ where: { id: userId }, data: { passwordHash } }),
      this.prisma.refreshToken.deleteMany({ where: { userId } }),
    ]);

    return { message: 'Password changed successfully' };
  }

  private async generateTokens(userId: string, role: string, storeId: string, accountId: string) {
    const payload = { sub: userId, role, storeId, accountId };

    const [accessToken, refreshToken] = await Promise.all([
      this.jwtService.signAsync(payload, {
        secret: process.env.JWT_ACCESS_SECRET,
        expiresIn: '15m',
      }),
      // jwtid makes every refresh token unique — without it, two logins by
      // the same user within one second (same iat) signed identical tokens
      // and the second hit the refresh_tokens.token unique constraint (500).
      this.jwtService.signAsync(payload, {
        secret: process.env.JWT_REFRESH_SECRET,
        expiresIn: '7d',
        jwtid: uuidv4(),
      }),
    ]);

    return { accessToken, refreshToken };
  }

  private async storeRefreshToken(
    tenantClient: PrismaClient,
    userId: string,
    token: string,
  ) {
    const expiresAt = new Date();
    expiresAt.setDate(expiresAt.getDate() + 7);

    await tenantClient.refreshToken.create({
      data: { token, userId, expiresAt },
    });
  }
}
