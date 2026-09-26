import { Body, Controller, Get, HttpCode, HttpStatus, NotFoundException, Param, ParseIntPipe, Post, Res } from '@nestjs/common';
import { SkipThrottle, Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import { WebsiteService } from './website.service';
import { CreateLeadDto } from './dto/create-lead.dto';

// Unauthenticated on purpose — the marketing/ecommerce site (a separate
// domain/app) has no logged-in user. Tenant is resolved from `siteKey`
// (see WebsiteService.resolvePublicAccount), never a JWT.
@Controller('public/site/:siteKey')
export class WebsitePublicController {
  constructor(private websiteService: WebsiteService) {}

  @Get('products')
  @SkipThrottle()
  listProducts(@Param('siteKey') siteKey: string) {
    return this.websiteService.listPublicProducts(siteKey);
  }

  @Get('products/:id')
  @SkipThrottle()
  getProduct(@Param('siteKey') siteKey: string, @Param('id') id: string) {
    return this.websiteService.getPublicProduct(siteKey, id);
  }

  // One product photo as a real image file. The URL carries a hash of the
  // photo (?v=), so browsers may cache it for a year; a changed photo gets a
  // new URL.
  @Get('products/:id/images/:index')
  @SkipThrottle()
  async productImage(
    @Param('siteKey') siteKey: string,
    @Param('id') id: string,
    @Param('index', ParseIntPipe) index: number,
    @Res() res: Response,
  ) {
    const image = await this.websiteService.getPublicProductImage(siteKey, id, index);
    if (image.redirect) return res.redirect(image.redirect);
    if (!image.data) throw new NotFoundException('Image not found');
    res.set({
      'Content-Type': image.mime,
      'Cache-Control': 'public, max-age=31536000, immutable',
      // Shown on the shop's own domain, so allow cross-origin embedding
      // (helmet's default would block it).
      'Cross-Origin-Resource-Policy': 'cross-origin',
    });
    res.send(image.data);
  }

  @Get('categories')
  @SkipThrottle()
  listCategories(@Param('siteKey') siteKey: string) {
    return this.websiteService.listPublicCategories(siteKey);
  }

  @Post('leads')
  @Throttle({ default: { ttl: 60000, limit: 5 } })
  @HttpCode(HttpStatus.CREATED)
  createLead(@Param('siteKey') siteKey: string, @Body() dto: CreateLeadDto) {
    return this.websiteService.createPublicLead(siteKey, dto);
  }
}
