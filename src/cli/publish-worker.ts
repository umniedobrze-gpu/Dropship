import { parseArgs } from 'node:util';
import { initLogFile, logger } from '../core/logger.js';
import { state } from '../core/state.js';
import { runPublishWorker } from '../stages/publish.js';

// Processes the publish queue from state.json. --no-wait: publish what is due now and exit
// (suitable for Windows Task Scheduler every 15–30 min).
const { values } = parseArgs({ options: { 'no-wait': { type: 'boolean', default: false }, 'retry-failed': { type: 'boolean', default: false } } });
initLogFile('publish');
await state.recoverInterrupted();
if (values['retry-failed']) await state.resetFailed();
try {
  await runPublishWorker({ wait: !values['no-wait'] });
} catch (e) {
  logger('publish').error((e as Error).message);
  process.exit(1);
}
