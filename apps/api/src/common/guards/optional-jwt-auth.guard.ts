import { CanActivate, ExecutionContext, Injectable } from "@nestjs/common";
import { JwtService } from "@nestjs/jwt";
import { UsersRepository } from "../../database/repositories/users.repository";
import { enrichRequestContext } from "../logging/request-context";
import { activeUserFromToken, extractToken } from "./jwt-auth.guard";

/**
 * For public routes whose response depends on who is asking. It identifies the caller when a valid
 * session of an active account is present and never rejects: a missing, invalid or deactivated
 * session is simply anonymous.
 */
@Injectable()
export class OptionalJwtAuthGuard implements CanActivate {
  constructor(
    private readonly jwtService: JwtService,
    private readonly users: UsersRepository,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest();
    const token = extractToken(request);

    if (token) {
      const user = await activeUserFromToken(this.jwtService, this.users, token);
      if (user) {
        request.user = { userId: user.id };
        enrichRequestContext({ userId: user.id, role: user.role });
      }
    }

    return true;
  }
}
