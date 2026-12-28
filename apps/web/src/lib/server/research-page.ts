import { createPlaywrightFetcher } from '@buybox/adapters';
import { BootstrapEnvSchema } from '@buybox/shared';

// Reuse the reporting adapter only during an interactive batch. No worker,
// authenticated browser or user-supplied origin is involved.
let reader: ReturnType<typeof createPlaywrightFetcher> | undefined;
let closeTimer: ReturnType<typeof setTimeout> | undefined;
let inFlight = 0;
const origin = 'https://www.trendyol.com';

export async function readResearchPage(path: string) {
  const url = new URL(path, origin);
  if (url.origin !== origin || !path.startsWith('/') || path.startsWith('//'))
    throw Error('Invalid research path');
  const current = (reader ??= createPlaywrightFetcher());
  clearTimeout(closeTimer);
  inFlight++;
  try {
    const response = await current.fetch(url.href, {
      headers: {
        'User-Agent': BootstrapEnvSchema.shape.SCRAPER_BROWSER_USER_AGENT.parse(
          process.env.SCRAPER_BROWSER_USER_AGENT,
        ),
        Accept: 'text/html',
      },
      redirect: 'follow',
      timeoutMs: 20000,
      signal: AbortSignal.timeout(20000),
    });
    if (new URL(response.url).origin !== origin) throw Error('Unexpected destination');
    return response;
  } finally {
    if (--inFlight === 0) {
      closeTimer = setTimeout(() => {
        reader = undefined;
        void current.close().catch(() => undefined);
      }, 45000);
      closeTimer.unref();
    }
  }
}
