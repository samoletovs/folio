import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from '@playwright/test';
import { addonRoot, isMainModule } from './paths.mjs';

export async function discoverTests(root = addonRoot) {
  const entries = await readdir(join(root, 'tests'), { withFileTypes: true });
  const files = entries.filter((entry) => entry.isFile() && entry.name !== 'standalone-network.test.mjs' && /\.test\.(?:ts|mjs)$/.test(entry.name))
    .map((entry) => join('tests', entry.name)).sort();
  if (files.length === 0) throw new Error('No tests/*.test.ts or tests/*.test.mjs files were found.');
  return files;
}

if (isMainModule(import.meta.url)) {
  try {
    const files = await discoverTests();
    const result = spawnSync(process.execPath, ['--test', ...process.argv.slice(2), ...files], {
      cwd: addonRoot,
      stdio: 'inherit',
    });
    if (result.error) throw new Error('Could not start the Node test runner.');
    process.exitCode = result.status ?? 1;
    if (process.exitCode === 0) {
      const configuredBrowser = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH;
      const executable = configuredBrowser || chromium.executablePath();
      if (!existsSync(executable)) {
        if (configuredBrowser) throw new Error(`Configured Chromium executable was not found: ${configuredBrowser}`);
        const install = spawnSync(process.execPath, [
          join('node_modules', '@playwright', 'test', 'cli.js'), 'install', 'chromium',
        ], { cwd: addonRoot, stdio: 'inherit' });
        if (install.error) throw new Error('Could not install Chromium for the browser tests.');
        if (install.status !== 0) throw new Error('Could not install Chromium for the browser tests.');
      }
      const browser = spawnSync(process.execPath, [join('node_modules', '@playwright', 'test', 'cli.js'), 'test'], {
        cwd: addonRoot,
        stdio: 'inherit',
      });
      if (browser.error) throw new Error('Could not start the browser test runner.');
      process.exitCode = browser.status ?? 1;
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
