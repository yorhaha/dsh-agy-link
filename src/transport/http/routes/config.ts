import { isEffortId } from '../../../common/reasoning.ts'
import type { HostServices } from '../../../host/services.ts'
import { runRoute, sendJson, readBody, methodOf, type RawRes, type RouteRegistrar } from '../respond.ts'

const PERMISSION_MODES = new Set(['skip', 'auto', 'plan', 'accept-edits'])
const TRANSPORTS = new Set(['cli', 'acp'])

function validateConfigValue(key: string, value: unknown): string | null {
  if (key === 'hiddenModels') {
    return Array.isArray(value) && value.every((x) => typeof x === 'string')
      ? null
      : 'hiddenModels must be an array of model ids'
  }
  if (key === 'selectedModels') {
    // Allow-list of model ids; an empty array means "no restriction".
    return Array.isArray(value) && value.every((x) => typeof x === 'string')
      ? null
      : 'selectedModels must be an array of model ids'
  }
  if (key === 'permissionMode') {
    return typeof value === 'string' && PERMISSION_MODES.has(value)
      ? null
      : 'permissionMode must be skip, auto, plan, or accept-edits'
  }
  if (key === 'transport') {
    return typeof value === 'string' && TRANSPORTS.has(value)
      ? null
      : 'transport must be cli or acp'
  }
  if (key === 'sandbox' || key === 'backgroundWakeup' || key === 'mcpBridge' || key === 'cloakSystemPrompt' || key === 'respectExternalSignIn' || key === 'auxNeutralWorkspace') {
    return typeof value === 'boolean' ? null : `${key} must be a boolean`
  }
  if (key === 'agent' || key === 'orchestratorPlannerModel' || key === 'orchestratorExecutorModel') {
    return typeof value === 'string' ? null : `${key} must be a string`
  }
  if (key === 'orchestratorPlannerEffort' || key === 'orchestratorExecutorEffort') {
    if (typeof value !== 'string') return `${key} must be a string`
    const trimmed = value.trim().toLowerCase()
    if (trimmed !== '' && !isEffortId(trimmed)) {
      return `${key} must be empty or a valid reasoning effort`
    }
    return null
  }
  if (key === 'quotaPollIntervalMs') {
    return typeof value === 'number' && Number.isFinite(value) && value >= 60_000
      ? null
      : 'quotaPollIntervalMs must be a number of milliseconds >= 60000'
  }
  if (key === 'poolResetWaitMs') {
    // 0 means "never park on a reset", so it is valid rather than a mistake.
    return typeof value === 'number' && Number.isFinite(value) && value >= 0
      ? null
      : 'poolResetWaitMs must be a number of milliseconds >= 0'
  }
  if (key === 'agySettings') {
    if (typeof value !== 'string') return 'agySettings must be a string'
    const trimmed = value.trim()
    if (trimmed.startsWith('{')) {
      try {
        const parsed = JSON.parse(trimmed)
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          return 'agySettings JSON must be a plain object'
        }
      } catch {
        return 'agySettings inline JSON is invalid'
      }
    }
    return null
  }
  return null
}

function handleConfig(services: HostServices, req: unknown, res: unknown): void {
  const { setOverride, notifyPicker, onConfigWritten } = services
      runRoute(res, async () => {
        if (methodOf(req) !== 'POST') {
          sendJson(res as RawRes, 405, { error: 'POST only' })
          return
        }
        const body = await readBody(req)
        const key = typeof body.key === 'string' ? body.key : ''
        const allowed = [
          'enabled', 'permissionMode', 'sandbox', 'agent', 'agySettings', 'transport', 'backgroundWakeup', 'mcpBridge',
          'cloakSystemPrompt', 'respectExternalSignIn', 'auxNeutralWorkspace',
          'defaultModel', 'defaultEffort',
          'orchestratorPlannerModel', 'orchestratorPlannerEffort', 'orchestratorExecutorModel', 'orchestratorExecutorEffort',
          'askTool', 'workspaceRoot', 'hiddenModels',
          'showHeaderBadge', 'selectedModels',
          'quotaPollIntervalMs', 'poolResetWaitMs',
        ]
        if (!allowed.includes(key)) {
          sendJson(res as RawRes, 400, { error: 'key not settable' })
          return
        }
        const validationError = validateConfigValue(key, body.value)
        if (validationError !== null) {
          sendJson(res as RawRes, 400, { error: validationError })
          return
        }
        setOverride(key, body.value)
        onConfigWritten(key, body.value)
        // Both keys change the model set DSH's picker must display:
        // `hiddenModels`/`selectedModels` change visibility. Without this event
        // the cached picker keeps the old list until a restart, so ticking a
        // checkbox looked like "it did nothing" (issue #108).
        if (key === 'hiddenModels' || key === 'selectedModels' || key === 'enabled') {
          notifyPicker()
        }
        sendJson(res as RawRes, 200, { ok: true, key, value: body.value })
      })
}

export function register(reg: RouteRegistrar, services: HostServices): void {
  reg({ kind: 'exact', path: '/plugins/agy-link/config', handler: (req, res) => handleConfig(services, req, res) })
}
