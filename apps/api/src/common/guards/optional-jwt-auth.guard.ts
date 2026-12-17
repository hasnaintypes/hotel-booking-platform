import { CanActivate, ExecutionContext, Injectable } from "@nestjs/common";
import { enrichRequestContext } from "../logging/request-context";
import { SessionService } from "../session/session.service";

/**
 * For public routes whose response depends on who is asking. It identifies the caller when a live
 * session of an active account is present and never rejects: a missing, revoked, expired or
 * deactivated session is simply anonymous.
 */
@Injectable()
export class OptionalJwtAuthGuard implements CanActivate {
  constructor(private readonly sessions: SessionService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest();
    const token = this.sessions.extractToken(request);

    if (token) {
      const session = await this.sessions.resolveActive(token);
      if (session) {
        request.user = { userId: session.userId };
        enrichRequestContext({ userId: session.userId, role: session.role });
      }
    }

    return true;
  }
}
