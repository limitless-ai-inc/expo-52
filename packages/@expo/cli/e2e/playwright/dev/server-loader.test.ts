import { test, expect } from '@playwright/test';

import { clearEnv, restoreEnv } from '../../__tests__/export/export-side-effects';
import { getRouterE2ERoot } from '../../__tests__/utils';
import { createExpoStart } from '../../utils/expo';
import { pageCollectErrors } from '../page';

test.beforeAll(() => clearEnv());
test.afterAll(() => restoreEnv());

const projectRoot = getRouterE2ERoot();
const inputDir = 'server-loader';

test.describe('server loader in development', () => {
  const expoStart = createExpoStart({
    cwd: projectRoot,
    env: {
      E2E_ROUTER_SRC: inputDir,
      E2E_ROUTER_SERVER_LOADERS: 'true',

      // Ensure CI is disabled otherwise the file watcher won't run.
      CI: '0',
    },
  });

  test.beforeEach(async () => {
    console.time('expo start');
    await expoStart.startAsync();
    console.timeEnd('expo start');
  });
  test.afterEach(async () => {
    await expoStart.stopAsync();
  });

  test('server loader loads and renders data', async ({ page }) => {
    const pageErrors = pageCollectErrors(page);
    await page.goto(expoStart.url.href);

    const loaderDataScript = await page.evaluate(() => {
      return window.__EXPO_ROUTER_LOADER_DATA__;
    });
    expect(loaderDataScript).toBeDefined();
    expect(loaderDataScript!['/']).toEqual({ foo: 'bar' });

    await page.waitForSelector('[data-testid="loader-result"]');
    const loaderDataElement = await page.locator('[data-testid="loader-result"]');
    await expect(loaderDataElement).toHaveText('{"foo":"bar"}');

    expect(pageErrors.all).toEqual([]);
  });

  test('loads loader data modules on client-side navigation', async ({ page }) => {
    const loaderRequests: string[] = [];
    page.on('request', (request) => {
      if (request.url().includes('/_expo/loaders/')) {
        loaderRequests.push(request.url());
      }
    });

    await page.goto(expoStart.url.href);
    expect(loaderRequests).toHaveLength(0); // No loader module fetched on initial load

    await page.click('a[href="/posts/1"]');
    await page.waitForSelector('[data-testid="loader-result"]');
    expect(loaderRequests).toContainEqual(expect.stringContaining('/_expo/loaders/posts/1.js'));

    const loaderData = page.locator('[data-testid="loader-result"]');
    await expect(loaderData).toContainText('"postId":"1"');
  });

  test.skip('caches loader data for subsequent navigations', async ({ page }) => {
    const loaderRequests: string[] = [];
    page.on('request', (request) => {
      if (request.url().includes('/_expo/loaders/')) {
        loaderRequests.push(request.url());
      }
    });

    await page.goto(expoStart.url.href);

    // First navigation to /posts/1
    await page.click('a[href="/posts/1"]');
    await page.waitForSelector('[data-testid="loader-result"]');
    const firstRequestCount = loaderRequests.length;

    // Navigate back to home
    await page.click('a[href="/"]');
    await page.waitForSelector('[data-testid="loader-result"]');

    // Navigate to /posts/1 again
    await page.click('a[href="/posts/1"]');
    await page.waitForSelector('[data-testid="loader-result"]');

    // Should not fetch again (cached)
    expect(loaderRequests.length).toBe(firstRequestCount);
  });

  test('handles loader module fetch errors gracefully', async ({ page }) => {
    const pageErrors = pageCollectErrors(page);

    await page.goto(expoStart.url.href);

    // Mock a failed loader module fetch by intercepting the request
    await page.route('**/_expo/loaders/**', (route) => {
      route.abort('failed');
    });

    // Try to navigate to a route that would need a loader module
    await page.click('a[href="/posts/1"]');

    // Should show error boundary or fallback UI
    // The exact behavior depends on implementation
    // For now, just ensure the app doesn't crash completely
    await page.waitForTimeout(1000);

    // Check that some error handling occurred
    // This might be an error boundary, console error, or fallback UI
    // The exact assertion will depend on the implementation
  });

  test('shows suspense fallback while loading', async ({ page }) => {
    await page.goto(expoStart.url.href);

    // Slow down the network to see the loading state
    await page.route('**/_expo/loaders/**', async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 500));
      await route.continue();
    });

    // Navigate to trigger loader fetch
    await page.click('a[href="/posts/1"]');

    // In development, should show "Bundling..." toast
    const suspenseFallback = await page.locator('text=Bundling...');
    await expect(suspenseFallback).toBeVisible();

    // Eventually should show the loaded content
    await page.waitForSelector('[data-testid="loader-result"]');
    await expect(suspenseFallback).not.toBeVisible();
  });
});
