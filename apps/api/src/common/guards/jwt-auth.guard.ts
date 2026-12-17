import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from "@nestjs/common";
import { enrichRequestContext } from "../logging/request-context";
import { SessionService } from "../session/session.service";

/**
 * Requires a live opaque session token (cookie or Bearer) and puts the authenticated user on the
 * request. Revocation, idle/absolute expiry and account status are all enforced by the session
 * lookup, so a revoked or deactivated account is rejected on the very next request.
 */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(private readonly sessions: SessionService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest();
    const token = this.sessions.extractToken(request);

    if (!token) {
      throw new UnauthorizedException("unauthorized");
    }

    const session = await this.sessions.resolveActive(token);
    if (!session) {
      throw new UnauthorizedException("unauthorized");
    }

    request.user = { userId: session.userId };
    enrichRequestContext({ userId: session.userId, role: session.role });
    return true;
  }
}
