import { resolve } from "node:path";
import { resolveApiSentryUploadConfig, uploadApiSourcemaps } from "./sentry-upload-config";

async function main(): Promise<void> {
  const config = resolveApiSentryUploadConfig(process.env, resolve(process.cwd(), "dist"));
  if (!config) {
    process.stdout.write(
      "Sentry source-map upload skipped: set SENTRY_AUTH_TOKEN, SENTRY_ORG, SENTRY_PROJECT_API (or SENTRY_PROJECT) and a non-placeholder APP_RELEASE to upload.\n",
    );
    return;
  }
  await uploadApiSourcemaps(config);
  process.stdout.write(
    `Uploaded API source maps for ${config.org}/${config.project} release ${config.release}.\n`,
  );
}

main().catch((error: unknown) => {
  process.stderr.write(
    `Sentry source-map upload failed: ${error instanceof Error ? error.message : String(error)}\n`,
  );
  process.exitCode = 1;
});
