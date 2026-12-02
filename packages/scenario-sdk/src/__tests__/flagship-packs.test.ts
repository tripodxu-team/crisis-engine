import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { JsonFetcher, loadScenarioPack } from '../index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '../../../..');

function createFsFetcher(scenarioDir: string): JsonFetcher {
  return {
    async readJson(relativePath: string): Promise<unknown> {
      const fullPath = path.join(scenarioDir, relativePath);
      const raw = await readFile(fullPath, 'utf-8');
      return JSON.parse(raw);
    },
  };
}

describe('Flagship Historical Scenario Packs (1929 & 2008)', () => {
  it('loads and passes full Zod, referential, OHLCV, and anchor validation for 1929-great-depression', async () => {
    const dir = path.join(REPO_ROOT, 'scenarios', '1929-great-depression');
    const { pack, report } = await loadScenarioPack(createFsFetcher(dir));

    expect(report.valid).toBe(true);
    expect(pack.manifest.id).toBe('1929-great-depression');
    expect(pack.instruments.length).toBeGreaterThanOrEqual(15);
    expect(pack.entities.length).toBeGreaterThanOrEqual(6);
    expect(pack.shards.length).toBe(6);
    expect(report.anchorResults.length).toBeGreaterThanOrEqual(10);
    expect(report.anchorResults.every((a) => a.passed)).toBe(true);
  });

  it('loads and passes full Zod, referential, OHLCV, and anchor validation for 2008-gfc', async () => {
    const dir = path.join(REPO_ROOT, 'scenarios', '2008-gfc');
    const { pack, report } = await loadScenarioPack(createFsFetcher(dir));

    expect(report.valid).toBe(true);
    expect(pack.manifest.id).toBe('2008-gfc');
    expect(pack.instruments.length).toBeGreaterThanOrEqual(25);
    expect(pack.entities.length).toBeGreaterThanOrEqual(9);
    expect(pack.shards.length).toBe(4);
    expect(report.anchorResults.length).toBeGreaterThanOrEqual(12);
    expect(report.anchorResults.every((a) => a.passed)).toBe(true);
  });

  it('loads and validates all 3 extension scenario packs (1987, 1997, 2023) with zero core changes', async () => {
    for (const id of ['1987-black-monday', '1997-asian-crisis', '2023-svb-run']) {
      const dir = path.join(REPO_ROOT, 'scenarios', id);
      const { pack, report } = await loadScenarioPack(createFsFetcher(dir));
      expect(report.valid, `${id} failed validation`).toBe(true);
      expect(pack.manifest.id).toBe(id);
      expect(report.anchorResults.every((a) => a.passed)).toBe(true);
    }
  });
});
