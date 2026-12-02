import { handle } from 'hono/aws-lambda';
import { app } from './app';
import { runScheduledSync } from './espn';

const http = handle(app);

/**
 * One function serves both the website's API (Function URL requests) and the EventBridge
 * schedule that runs the ESPN auto-sync every 15 minutes.
 */
export const handler = async (event: any, context: any) => {
  if (event?.source === 'aws.events' || event?.['detail-type'] === 'Scheduled Event') {
    const result = await runScheduledSync();
    console.log(`Scheduled ESPN sync: ${result}`);
    return { result };
  }
  return http(event, context);
};
