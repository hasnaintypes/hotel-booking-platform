import { ConfigService } from "@nestjs/config";

const LOCAL_ORIGINS = ["http://localhost:5173", "http://localhost:5174", "http://localhost:5175"];

/**
 * The configured web, admin and API origins are always allowed. The conventional localhost ports
 * are a development convenience only: a production deployment must list its real origins, so a
 * localhost origin can never be accepted by a deployed API.
 */
export const getAllowedOrigins = (config: ConfigService): string[] => {
  const configured = [
    config.get<string>("frontendUrl"),
    config.get<string>("adminUrl"),
    config.get<string>("backendUrl"),
  ].filter((origin): origin is string => Boolean(origin));

  const local = config.get<string>("nodeEnv") === "production" ? [] : LOCAL_ORIGINS;

  return [...configured, ...local];
};

export const isAllowedOrigin = (origin: string, config: ConfigService): boolean =>
  getAllowedOrigins(config).includes(origin);
