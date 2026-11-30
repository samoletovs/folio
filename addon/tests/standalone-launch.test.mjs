import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { get } from 'node:http';
import { startStandalone } from '../scripts/serve-standalone.mjs';

const statusOf = (url) => new Promise((resolve, reject) => {
  get(url, (response) => { response.resume(); resolve(response.statusCode); }).on('error', reject);
});

async function withGeneratedApp(run) {
  const temporary = await mkdtemp(join(tmpdir(), 'folio-launch-test-'));
  const directory = join(temporary, 'dist-web');
  await mkdir(directory, { recursive: true });
  await writeFile(join(directory, 'index.html'), '<!doctype html><title>Generated local app</title>');
  try { await run(directory); } finally { await rm(temporary, { recursive: true, force: true }); }
}

const close = (server) => new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); });

test('--open opens the exact loopback address only once the server accepts connections', async () => {
  await withGeneratedApp(async (directory) => {
    const opened = [];
    const probes = [];
    const server = await startStandalone({
      directory, port: 0, open: true,
      openBrowser: (url) => { opened.push(url); probes.push(statusOf(url)); },
    });
    try {
      assert.deepEqual(opened, [`http://127.0.0.1:${server.address().port}/`]);
      assert.equal(await probes[0], 200);
    } finally { await close(server); }
  });
});

test('the server does not open a browser unless asked', async () => {
  await withGeneratedApp(async (directory) => {
    const opened = [];
    const server = await startStandalone({ directory, port: 0, openBrowser: (url) => opened.push(url) });
    try { assert.deepEqual(opened, []); } finally { await close(server); }
  });
});
