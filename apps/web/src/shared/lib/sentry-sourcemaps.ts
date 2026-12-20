export type SentryApp = "web" | "admin";

export type SentryBuildConfig = {
  authToken: string;
  org: string;
  project: string;
  release: string;
  url?: string;
};

/** Builds see these runtime defaults; they must not create releases with a placeholder name. */
const PLACEHOLDER_RELEASES = new Set(["development", "local-compose"]);

/**
 * Resolves the Sentry source-map upload settings for an SPA build from the build environment.
 * Upload is skipped unless the auth token, org, project and a real release are all configured;
 * the auth token is read from the build environment only and is never exposed through `VITE_*`.
 */
export function resolveSentryBuildConfig(
  env: Readonly<Record<string, string | undefined>>,
  app: SentryApp,
): SentryBuildConfig | undefined {
  const authToken = env.SENTRY_AUTH_TOKEN?.trim();
  const org = env.SENTRY_ORG?.trim();
  const release = env.VITE_APP_RELEASE?.trim();
  const projectKey = `SENTRY_PROJECT_${app.toUpperCase()}`;
  const project = (env[projectKey] ?? env.SENTRY_PROJECT)?.trim();
  if (!authToken || !org || !project || !release || PLACEHOLDER_RELEASES.has(release)) {
    return undefined;
  }
  const url = env.SENTRY_URL?.trim();
  return {
    authToken,
    org,
    project,
    release,
    ...(url ? { url } : {}),
  };
}
