import { Body, Controller, HttpCode, HttpStatus, Post, Req, Res } from "@nestjs/common";
import { Throttle } from "@nestjs/throttler";
import { Request, Response } from "express";
import { ZodResponse } from "nestjs-zod";
import { authRateLimit } from "../../common/security/auth-rate-limit";
import { SessionService } from "../../common/session/session.service";
import { RegisterDto } from "./dto/register.dto";
import { PublicUserDto } from "./dto/user-response.dto";
import { UsersService } from "./users.service";

@Controller("auth")
export class RegistrationController {
  constructor(
    private readonly usersService: UsersService,
    private readonly sessions: SessionService,
  ) {}

  @Post("register")
  @Throttle(authRateLimit)
  @HttpCode(HttpStatus.CREATED)
  @ZodResponse({
    type: PublicUserDto,
    status: 201,
    description: "The created account; the opaque session token is set as a cookie",
  })
  async register(
    @Body() dto: RegisterDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { token, user } = await this.usersService.register(dto, {
      userAgent: req.get("user-agent") ?? undefined,
      ip: req.ip,
    });
    this.sessions.setCookie(res, token);
    res.setHeader("Location", "/api/v1/me");
    return user;
  }
}
