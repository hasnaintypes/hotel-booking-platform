import { Body, Controller, HttpCode, HttpStatus, Post, UseGuards } from "@nestjs/common";
import { Throttle } from "@nestjs/throttler";
import { ZodResponse } from "nestjs-zod";
import { CurrentUser } from "../../common/decorators/current-user.decorator";
import { JwtAuthGuard } from "../../common/guards/jwt-auth.guard";
import { OFFER_RATE_LIMIT } from "../../common/security/auth-rate-limit";
import { AuthenticatedUser } from "../../common/types/jwt-payload.interface";
import { CreateQuoteDto } from "./dto/create-quote.dto";
import { QuoteResponseDto } from "./dto/quote-response.dto";
import { QuotesService } from "./quotes.service";

@Controller("quotes")
@UseGuards(JwtAuthGuard)
export class QuotesController {
  constructor(private readonly quotes: QuotesService) {}

  /**
   * Revalidates an existing quote with its provider. Price changes come back as `price_changed`
   * with a `proposedOffer`; repeating with `acceptPriceChange: true` confirms the new price.
   */
  @Post()
  @HttpCode(HttpStatus.OK)
  @Throttle(OFFER_RATE_LIMIT)
  @ZodResponse({
    type: QuoteResponseDto,
    status: 200,
    description: "The checked quote and, for a price change, the proposed new terms",
  })
  check(@Body() dto: CreateQuoteDto, @CurrentUser() user: AuthenticatedUser) {
    return this.quotes.checkQuote(dto.offerId, user.userId, dto.acceptPriceChange ?? false);
  }
}
