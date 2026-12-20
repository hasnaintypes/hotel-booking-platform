export type ApiSentryUploadConfig = {
  authToken: string;
  org: string;
  project: string;
  release: string;
  directory: string;
  url?: string;
};

/** Builds see these runtime defaults; they must not create releases with a placeholder name. */
const PLACEHOLDER_RELEASES = new Set(["development", "local-compose"]);

/**
 * Resolves the Sentry source-map upload settings from the API build environment.
 * Upload is skipped unless the auth token, org, project and a real release are all configured.
 */
export function resolveApiSentryUploadConfig(
  env: Readonly<Record<string, string | undefined>>,
  directory = "dist",
): ApiSentryUploadConfig | undefined {
  const authToken = env.SENTRY_AUTH_TOKEN?.trim();
  const org = env.SENTRY_ORG?.trim();
  const project = (env.SENTRY_PROJECT_API ?? env.SENTRY_PROJECT)?.trim();
  const release = env.APP_RELEASE?.trim();
  if (!authToken || !org || !project || !release || PLACEHOLDER_RELEASES.has(release)) {
    return undefined;
  }
  const url = env.SENTRY_URL?.trim();
  return {
    authToken,
    org,
    project,
    release,
    directory,
    ...(url ? { url } : {}),
  };
}

/** Uploads the built API source maps with the Sentry CLI (`sourcemap upload`). */
export async function uploadApiSourcemaps(config: ApiSentryUploadConfig): Promise<void> {
  const { default: createSentrySDK } = await import("sentry");
  const sdk = createSentrySDK({
    token: config.authToken,
    org: config.org,
    project: config.project,
    ...(config.url ? { url: config.url } : {}),
  });
  await sdk.sourcemap.upload({ directory: config.directory, release: config.release });
}
