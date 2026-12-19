import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from "@nestjs/common";
import { ApiResponse } from "@nestjs/swagger";
import { Throttle } from "@nestjs/throttler";
import { Request, Response } from "express";
import { ZodResponse } from "nestjs-zod";
import { CurrentUser } from "../../common/decorators/current-user.decorator";
import { JwtAuthGuard } from "../../common/guards/jwt-auth.guard";
import { authRateLimit } from "../../common/security/auth-rate-limit";
import { SessionService } from "../../common/session/session.service";
import type { AuthenticatedUser } from "../../common/types/jwt-payload.interface";
import { AuthService } from "./auth.service";
import { LoginResponseDto } from "./dto/auth-response.dto";
import { ForgotPasswordDto, ForgotPasswordResponseDto } from "./dto/forgot-password.dto";
import { LoginDto } from "./dto/login.dto";
import { ResetPasswordDto, ResetPasswordResponseDto } from "./dto/reset-password.dto";
import { VerifyEmailDto, VerifyEmailResponseDto } from "./dto/verify-email.dto";
import { GoogleOAuthService } from "./google-oauth.service";

/** A query value is text when it is a string; anything else (an array, an object) is ignored. */
const asText = (value: unknown): string | undefined =>
  typeof value === "string" && value.length > 0 ? value : undefined;

const requestMeta = (req: Request) => ({
  userAgent: req.get("user-agent") ?? undefined,
  ip: req.ip,
});

@Controller("auth")
export class AuthController {
  constructor(
    private readonly authService: AuthService,
    private readonly googleOAuth: GoogleOAuthService,
    private readonly sessions: SessionService,
  ) {}

  @Get("oauth/google/authorize")
  @ApiResponse({
    status: HttpStatus.FOUND,
    description: "Redirects the browser to Google's consent screen and sets the OAuth state cookie",
    headers: {
      Location: {
        description: "Google's authorization URL",
        schema: { type: "string" },
      },
    },
  })
  google(@Res() res: Response) {
    const { url, stateToken } = this.googleOAuth.buildAuthRequest();
    res.cookie(
      this.sessions.oauthStateCookieName,
      stateToken,
      this.sessions.oauthStateCookieOptions(),
    );
    res.redirect(url);
  }

  @Get("oauth/google/callback")
  @ApiResponse({
    status: HttpStatus.FOUND,
    description:
      "Redirects to the web app, setting the session cookie on success and an error reason on failure",
    headers: {
      Location: {
        description: "The web app URL to return to",
        schema: { type: "string" },
      },
    },
  })
  async googleCallback(
    @Query("code") code: unknown,
    @Query("error") error: unknown,
    @Query("state") state: unknown,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    const result = await this.googleOAuth.handleCallback({
      code: asText(code),
      error: asText(error),
      state: asText(state),
      stateToken: asText(req.cookies?.[this.sessions.oauthStateCookieName]),
      ...requestMeta(req),
    });

    // The state cookie is good for one attempt, whatever the outcome.
    res.clearCookie(
      this.sessions.oauthStateCookieName,
      this.sessions.clearOauthStateCookieOptions(),
    );

    if (result.token) {
      this.sessions.setCookie(res, result.token);
    }

    res.redirect(result.url);
  }

  @Post("login")
  @Throttle(authRateLimit)
  @HttpCode(HttpStatus.OK)
  @ZodResponse({
    type: LoginResponseDto,
    status: 200,
    description: "The signed-in account; the opaque session token is set as a cookie",
  })
  async login(
    @Body() dto: LoginDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { token, ...payload } = await this.authService.login(dto, requestMeta(req));
    this.sessions.setCookie(res, token);
    return payload;
  }

  @Post("logout")
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiResponse({
    status: HttpStatus.NO_CONTENT,
    description: "The presented session is revoked and the session cookie is cleared",
  })
  async logout(@Req() req: Request, @Res() res: Response) {
    const token = this.sessions.extractToken(req);
    await this.authService.logout(token);
    this.sessions.clearCookie(res);
    // 204: logout has no response body
    res.status(HttpStatus.NO_CONTENT).send();
  }

  @Post("logout-all")
  @UseGuards(JwtAuthGuard)
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiResponse({
    status: HttpStatus.NO_CONTENT,
    description: "Every session for the signed-in account is revoked and the cookie is cleared",
  })
  async logoutAll(
    @CurrentUser() user: AuthenticatedUser,
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    await this.authService.logoutAll(user.userId);
    this.sessions.clearCookie(res);
  }

  @Post("forgot-password")
  @Throttle(authRateLimit)
  @HttpCode(HttpStatus.ACCEPTED)
  @ZodResponse({
    type: ForgotPasswordResponseDto,
    status: 202,
    description: "Generic acknowledgement; a reset link is emailed only when the address applies",
  })
  forgotPassword(@Body() dto: ForgotPasswordDto) {
    return this.authService.forgotPassword(dto);
  }

  @Post("reset-password")
  @Throttle(authRateLimit)
  @HttpCode(HttpStatus.OK)
  @ZodResponse({
    type: ResetPasswordResponseDto,
    status: 200,
    description: "The password is replaced and every existing session is revoked",
  })
  async resetPassword(@Body() dto: ResetPasswordDto, @Res({ passthrough: true }) res: Response) {
    const result = await this.authService.resetPassword(dto);
    this.sessions.clearCookie(res);
    return result;
  }

  @Post("verify-email")
  @Throttle(authRateLimit)
  @HttpCode(HttpStatus.OK)
  @ZodResponse({
    type: VerifyEmailResponseDto,
    status: 200,
    description: "The email address is now verified",
  })
  verifyEmail(@Body() dto: VerifyEmailDto) {
    return this.authService.verifyEmail(dto);
  }
}
