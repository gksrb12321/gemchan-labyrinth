/**
 * Combat Event Bus with strict hook catalog and infinite-loop trigger depth guard.
 * DESIGN.md rule: MAX_TRIGGER_DEPTH = 5.
 */

export const MAX_TRIGGER_DEPTH = 5;

export const EVENT_HOOKS = Object.freeze([
  'onTurnStart',
  'onSkillCast',
  'onHit',
  'onCrit',
  'onDodge',
  'onTakeDamage',
  'onSelfDamage',
  'onShieldBreak',
  'onKill',
  'onTurnEnd',
]);

const VALID_HOOK_SET = new Set(EVENT_HOOKS);

export class EventBus {
  constructor({ maxTriggerDepth = MAX_TRIGGER_DEPTH, onLoopGuard = null } = {}) {
    this.maxTriggerDepth = maxTriggerDepth;
    this.onLoopGuard = onLoopGuard;
    this.listeners = new Map();
    this.loopGuardHits = 0;
    this.emitHistory = [];
    for (const hook of EVENT_HOOKS) {
      this.listeners.set(hook, []);
    }
  }

  on(eventName, handler, { id = null, priority = 0 } = {}) {
    if (!VALID_HOOK_SET.has(eventName)) {
      throw new Error(`알 수 없는 이벤트 훅: ${eventName}`);
    }
    if (typeof handler !== 'function') {
      throw new TypeError(`이벤트 핸들러는 함수여야 합니다: ${eventName}`);
    }
    const bucket = this.listeners.get(eventName);
    const entry = { id, priority, handler };
    bucket.push(entry);
    bucket.sort((a, b) => b.priority - a.priority);

    return () => this.off(eventName, handler);
  }

  off(eventName, handlerOrId) {
    if (!VALID_HOOK_SET.has(eventName)) return;
    const bucket = this.listeners.get(eventName);
    const idx = bucket.findIndex(
      (entry) => entry.handler === handlerOrId || (entry.id && entry.id === handlerOrId)
    );
    if (idx !== -1) bucket.splice(idx, 1);
  }

  clear() {
    for (const hook of EVENT_HOOKS) {
      this.listeners.set(hook, []);
    }
    this.loopGuardHits = 0;
    this.emitHistory = [];
  }

  emit(eventName, payload = {}, triggerDepth = 0) {
    if (!VALID_HOOK_SET.has(eventName)) {
      throw new Error(`알 수 없는 이벤트 훅: ${eventName}`);
    }

    if (triggerDepth > this.maxTriggerDepth) {
      this.loopGuardHits += 1;
      const guardInfo = {
        eventName,
        triggerDepth,
        maxTriggerDepth: this.maxTriggerDepth,
        payload,
      };
      this.emitHistory.push({ eventName, triggerDepth, blocked: true });
      if (typeof this.onLoopGuard === 'function') {
        this.onLoopGuard(guardInfo);
      }
      return { blocked: true, triggerDepth, results: [] };
    }

    this.emitHistory.push({ eventName, triggerDepth, blocked: false });

    const snapshot = [...this.listeners.get(eventName)];
    const results = [];
    const meta = {
      eventName,
      triggerDepth,
      nextDepth: triggerDepth + 1,
      bus: this,
    };

    for (const entry of snapshot) {
      results.push(entry.handler(payload, meta));
    }

    return { blocked: false, triggerDepth, results };
  }
}
