import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Query,
  UseGuards,
} from "@nestjs/common";
import { Throttle } from "@nestjs/throttler";
import { ZodResponse } from "nestjs-zod";
import { CurrentUser } from "../../common/decorators/current-user.decorator";
import { JwtAuthGuard } from "../../common/guards/jwt-auth.guard";
import { OFFER_RATE_LIMIT, SEARCH_RATE_LIMIT } from "../../common/security/auth-rate-limit";
import { AuthenticatedUser } from "../../common/types/jwt-payload.interface";
import { CreateOfferDto } from "./dto/create-offer.dto";
import { OfferSearchResponseDto } from "./dto/offer-search-response.dto";
import { SearchOffersQueryDto } from "./dto/search-offers-query.dto";
import { OfferDto } from "./dto/offer-response.dto";
import { OfferSearchService } from "./offer-search.service";
import { toOfferResponse } from "./offer-response";
import { OffersService } from "./offers.service";

@Controller("offers")
@UseGuards(JwtAuthGuard)
export class OffersController {
  constructor(
    private readonly offers: OffersService,
    private readonly searchService: OfferSearchService,
  ) {}

  /**
   * Searches own inventory and eligible suppliers concurrently for a dated stay. Every returned
   * item is a persisted, guest-owned quote; its `id` can be passed to `POST /bookings` as `offerId`.
   */
  @Get()
  @Throttle(SEARCH_RATE_LIMIT)
  @ZodResponse({
    type: OfferSearchResponseDto,
    status: 200,
    description: "Dated offer search with per-supplier status and cursor pagination",
  })
  async search(@Query() query: SearchOffersQueryDto, @CurrentUser() user: AuthenticatedUser) {
    return this.searchService.search(query, user.userId);
  }

  /**
   * Freezes a provider quote for a stay. The returned `id` is passed to `POST /bookings` as
   * `offerId`; the price and cancellation terms can never be changed by the client.
   */
  @Post()
  @HttpCode(HttpStatus.CREATED)
  @Throttle(OFFER_RATE_LIMIT)
  @ZodResponse({
    type: OfferDto,
    status: 201,
    description: "The frozen quote; its id is passed to POST /api/v1/bookings as offerId",
  })
  async create(@Body() dto: CreateOfferDto, @CurrentUser() user: AuthenticatedUser) {
    const offer = await this.offers.createOffer(dto, user.userId);
    return toOfferResponse(offer);
  }
}
