/**
 * Phase 1B runtime handler registry — strictly separate from the static 41-role catalog.
 * Never mutates src/platform/agents/roles.mjs or registry.mjs, and never registers
 * placeholder handlers for unimplemented roles.
 */
import { createAgentRegistry } from '../agents/registry.mjs';
import { id, choice } from '../contracts/validation.mjs';
import { AUTONOMY_LEVELS } from './workflow-contracts.mjs';

const ALLOWED_MODES = Object.freeze(['dry-run', 'local-only']);
const ALLOWED_AUTONOMY = Object.freeze(Object.values(AUTONOMY_LEVELS));

export function createHandlerRegistry({ registry = createAgentRegistry() } = {}) {
  const handlers = new Map();

  function registerHandler(roleId, config) {
    const validRoleId = id(roleId);
    if (!registry.get(validRoleId)) {
      throw new Error(`Unknown roleId outside verified ${registry.list().length}-role catalog: ${validRoleId}`);
    }
    if (!config || typeof config !== 'object' || Array.isArray(config)) {
      throw new Error('Handler configuration must be a plain object');
    }
    const {
      handler,
      autonomyLevel,
      validateInput,
      validateOutput,
      mode = 'dry-run'
    } = config;

    if (typeof handler !== 'function') {
      throw new Error(`Handler for ${validRoleId} must be a function`);
    }
    if (typeof validateInput !== 'function') {
      throw new Error(`validateInput for ${validRoleId} must be a function`);
    }
    if (typeof validateOutput !== 'function') {
      throw new Error(`validateOutput for ${validRoleId} must be a function`);
    }
    const validLevel = choice(autonomyLevel, ALLOWED_AUTONOMY);
    const validMode = choice(mode, ALLOWED_MODES);

    const entry = Object.freeze({
      roleId: validRoleId,
      handler,
      autonomyLevel: validLevel,
      validateInput,
      validateOutput,
      mode: validMode
    });
    handlers.set(validRoleId, entry);
    return entry;
  }

  function getHandler(roleId) {
    return typeof roleId === 'string' ? (handlers.get(roleId) ?? null) : null;
  }

  function listHandlers() {
    return Object.freeze([...handlers.values()]);
  }

  return Object.freeze({
    registerHandler,
    getHandler,
    listHandlers
  });
}
