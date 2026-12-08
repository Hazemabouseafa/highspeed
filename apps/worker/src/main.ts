import { sanitizeErrorMessage } from './common/redact';
import { bootstrapWorker } from './worker.runtime';

export { bootstrapWorker, createWorkerRuntime } from './worker.runtime';

const isDryRun =
  process.argv.includes('--dry-run') ||
  process.env.WORKER_DRY_RUN === 'true';

if (require.main === module) {
  void bootstrapWorker({
    dryRun: isDryRun,
    registerSignalHandlers: !isDryRun,
  }).catch((error: unknown) => {
    const msg = error instanceof Error ? error.message : 'Fatal worker startup error';
    console.error(`Worker failed to start: ${sanitizeErrorMessage(msg)}`);
    process.exit(1);
  });
}
