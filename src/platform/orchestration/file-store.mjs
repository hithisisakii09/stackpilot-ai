/**
 * Phase 1B optional zero-cost local JSON state store for orchestrator CLI persistence.
 * Defaults to artifacts/orchestrator-state.json (already gitignored in .gitignore).
 * Mirrors the entity collections in src/platform/persistence/repositories.mjs
 * (workflows, tasks, approvals, audit) so a PostgreSQL adapter can plug in later.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

export const DEFAULT_STATE_FILE = 'artifacts/orchestrator-state.json';

function emptySnapshot() {
  return {
    schemaVersion: 1,
    savedAt: null,
    workflows: [],
    tasks: [],
    inputs: {},
    scopeDigests: {},
    outputs: {},
    approvals: {},
    failures: [],
    audit: []
  };
}

export function createFileStore({ filePath = DEFAULT_STATE_FILE } = {}) {
  const resolvedPath = resolve(filePath);

  function load() {
    if (!existsSync(resolvedPath)) {
      return emptySnapshot();
    }
    const raw = readFileSync(resolvedPath, 'utf8');
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || parsed.schemaVersion !== 1) {
      throw new Error(`Invalid orchestrator state file format at ${resolvedPath}`);
    }
    return {
      schemaVersion: 1,
      savedAt: parsed.savedAt ?? null,
      workflows: Array.isArray(parsed.workflows) ? parsed.workflows : [],
      tasks: Array.isArray(parsed.tasks) ? parsed.tasks : [],
      inputs: parsed.inputs && typeof parsed.inputs === 'object' ? parsed.inputs : {},
      scopeDigests: parsed.scopeDigests && typeof parsed.scopeDigests === 'object' ? parsed.scopeDigests : {},
      outputs: parsed.outputs && typeof parsed.outputs === 'object' ? parsed.outputs : {},
      approvals: parsed.approvals && typeof parsed.approvals === 'object' ? parsed.approvals : {},
      failures: Array.isArray(parsed.failures) ? parsed.failures : [],
      audit: Array.isArray(parsed.audit) ? parsed.audit : []
    };
  }

  function save(snapshot) {
    mkdirSync(dirname(resolvedPath), { recursive: true });
    const payload = {
      schemaVersion: 1,
      savedAt: new Date().toISOString(),
      workflows: snapshot.workflows ?? [],
      tasks: snapshot.tasks ?? [],
      inputs: snapshot.inputs ?? {},
      scopeDigests: snapshot.scopeDigests ?? {},
      outputs: snapshot.outputs ?? {},
      approvals: snapshot.approvals ?? {},
      failures: snapshot.failures ?? [],
      audit: snapshot.audit ?? []
    };
    const tmpPath = `${resolvedPath}.${process.pid}.tmp`;
    writeFileSync(tmpPath, JSON.stringify(payload, null, 2) + '\n', 'utf8');
    renameSync(tmpPath, resolvedPath);
    return payload;
  }

  function clear() {
    if (existsSync(resolvedPath)) {
      rmSync(resolvedPath, { force: true });
    }
  }

  return Object.freeze({
    getFilePath: () => resolvedPath,
    load,
    save,
    clear
  });
}
