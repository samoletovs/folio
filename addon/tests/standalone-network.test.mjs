import { test, expect } from '@playwright/test';

const appOrigin = 'http://127.0.0.1:4179';

async function guardNetwork(context) {
  const requests = [];
  await context.route('**/*', async (route) => {
    const origin = new URL(route.request().url()).origin;
    requests.push(origin);
    if (origin === appOrigin) await route.continue();
    else await route.abort();
  });
  await context.routeWebSocket('**/*', (socket) => {
    const url = new URL(socket.url());
    url.protocol = url.protocol === 'wss:' ? 'https:' : 'http:';
    requests.push(url.origin);
    if (url.origin === appOrigin) socket.connectToServer();
    else socket.close();
  });
  return requests;
}

function assertOnlyAppOrigin(requests) {
  expect(requests.filter((origin) => origin !== appOrigin)).toEqual([]);
}

async function createWorkspaceAndHolding(page) {
  await page.goto('/');
  await page.getByLabel('Choose a passphrase (at least 12 characters)').fill('generated test passphrase');
  await page.getByLabel('Confirm passphrase').fill('generated test passphrase');
  await page.getByRole('button', { name: 'Create encrypted portfolio' }).click();
  await page.getByLabel('New account name').fill('Generated account');
  await page.getByRole('button', { name: 'Add account' }).click();
  await page.getByRole('button', { name: 'Add holding or cash' }).click();
  await page.getByLabel('Holding name').fill('Generated holding');
  await page.getByLabel('Current value (EUR)').fill('100');
  await page.getByRole('button', { name: 'Save holding' }).click();
  await expect(page.getByRole('button', { name: 'Update Generated holding' })).toBeVisible();
}

test('creating a workspace and saving a holding stays on the standalone origin', async ({ context, page }) => {
  const requests = await guardNetwork(context);
  await createWorkspaceAndHolding(page);
  expect(requests).toContain(appOrigin);
  assertOnlyAppOrigin(requests);
});

test('the browser workflow fails on external and other loopback requests', async ({ context, page }) => {
  const requests = await guardNetwork(context);
  await createWorkspaceAndHolding(page);
  await page.evaluate(async () => {
    await Promise.all([
      fetch('https://example.com/fixture').catch(() => {}),
      fetch('http://127.0.0.1:4180/fixture').catch(() => {}),
      new Promise((resolve) => {
        const socket = new WebSocket('wss://example.org/fixture');
        socket.addEventListener('close', resolve);
        socket.addEventListener('error', resolve);
      }),
    ]);
  });
  expect(requests).toContain('https://example.com');
  expect(requests).toContain('http://127.0.0.1:4180');
  expect(requests).toContain('https://example.org');
  test.fail();
  assertOnlyAppOrigin(requests);
});
