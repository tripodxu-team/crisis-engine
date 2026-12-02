import {
  HistoricalDataShard,
  HistoricalDataShardSchema,
  ScenarioManifest,
  ScenarioManifestSchema,
  ScenarioPack,
} from '../schemas/primitives.js';
import { validateScenarioPack, ValidationReport } from '../validation/validatePack.js';

export interface JsonFetcher {
  readJson(relativePath: string): Promise<unknown>;
}

export interface LoadedScenario {
  pack: ScenarioPack;
  report: ValidationReport;
}

/**
 * Loads a ScenarioPack from any transport (browser fetch, local FS, memory map)
 * using the canonical ScenarioPack directory layout.
 */
export async function loadScenarioPack(fetcher: JsonFetcher): Promise<LoadedScenario> {
  const manifestRaw = await fetcher.readJson('manifest.json');
  const manifest: ScenarioManifest = ScenarioManifestSchema.parse(manifestRaw);

  const [instruments, venues, entities, agents, dynamics, rules, anchors] = await Promise.all([
    fetcher.readJson('instruments.json'),
    fetcher.readJson('venues.json'),
    fetcher.readJson('entities.json'),
    fetcher.readJson('agents.json'),
    fetcher.readJson('macro.json'),
    fetcher.readJson('rules.json'),
    fetcher.readJson('anchors.json'),
  ]);

  const shards: HistoricalDataShard[] = [];
  for (const shardFile of manifest.dataShardFiles) {
    const rawShard = await fetcher.readJson(shardFile);
    shards.push(HistoricalDataShardSchema.parse(rawShard));
  }

  const candidate = {
    manifest,
    instruments,
    venues,
    entities,
    agents,
    dynamics,
    rules,
    anchors,
    shards,
  };

  const report = validateScenarioPack(candidate);
  if (!report.valid) {
    const summary = report.issues
      .filter((i) => i.severity === 'ERROR')
      .slice(0, 8)
      .map((i) => `[${i.code}] ${i.path}: ${i.message}`)
      .join('\n');
    throw new Error(`Invalid ScenarioPack "${manifest.id}":\n${summary}`);
  }

  return {
    pack: candidate as ScenarioPack,
    report,
  };
}

export interface FetchResponseLike {
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}

export type FetchLike = (url: string) => Promise<FetchResponseLike>;

/**
 * Creates a browser/Node fetch-compatible JsonFetcher rooted at baseUrl.
 */
export function createHttpJsonFetcher(baseUrl: string, fetchImpl?: FetchLike): JsonFetcher {
  const normalizedBase = baseUrl.replace(/\/+$/, '');
  const doFetch: FetchLike | undefined =
    fetchImpl ?? (globalThis as { fetch?: FetchLike }).fetch;
  return {
    async readJson(relativePath: string): Promise<unknown> {
      if (!doFetch) {
        throw new Error('No fetch implementation available in current runtime');
      }
      const url = `${normalizedBase}/${relativePath.replace(/^\/+/, '')}`;
      const res = await doFetch(url);
      if (!res.ok) {
        throw new Error(`Failed to fetch scenario file ${url}: HTTP ${res.status}`);
      }
      return res.json();
    },
  };
}
