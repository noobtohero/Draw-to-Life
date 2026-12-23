// Deterministic auto-battle state machine. No DOM/Three.js dependencies so it can be unit-tested in Node.

export const BATTLE_CONSTANTS = Object.freeze({
  attackIntervalMs: 1100,
  firstAttackDelayMs: 900,
  lostGraceMs: 450,
  removeAfterLostMs: 5000,
  autoRestartMs: 6000,
});

export class BattleEngine {
  constructor(options = {}) {
    this.attackIntervalMs = options.attackIntervalMs ?? BATTLE_CONSTANTS.attackIntervalMs;
    this.firstAttackDelayMs = options.firstAttackDelayMs ?? BATTLE_CONSTANTS.firstAttackDelayMs;
    this.lostGraceMs = options.lostGraceMs ?? BATTLE_CONSTANTS.lostGraceMs;
    this.removeAfterLostMs = options.removeAfterLostMs ?? BATTLE_CONSTANTS.removeAfterLostMs;
    this.autoRestartMs = options.autoRestartMs ?? BATTLE_CONSTANTS.autoRestartMs;

    this.entities = new Map();
    this.order = [];
    this.state = 'waiting'; // waiting | fighting | paused | finished
    this.winnerId = null;
    this.finishedAt = null;
    this.events = [];
  }

  _push(event) {
    this.events.push(event);
  }

  drainEvents() {
    if (this.events.length === 0) return [];
    const events = this.events;
    this.events = [];
    return events;
  }

  addEntity({ id, name = '', hp = 100, atk = 15, now = 0, tracked = true }) {
    if (this.entities.has(id)) return this.entities.get(id);
    const entity = {
      id,
      name,
      hp: Math.max(0, hp),
      maxHp: Math.max(0, hp),
      atk,
      cooldownMs: this.firstAttackDelayMs,
      alive: hp > 0,
      tracked,
      lastSeen: now,
      lostSince: tracked ? null : now,
    };
    this.entities.set(id, entity);
    this.order.push(id);
    this._push({ type: 'entityAdded', id });
    return entity;
  }

  removeEntity(id) {
    if (!this.entities.has(id)) return;
    this._remove(id);
  }

  _remove(id) {
    if (!this.entities.has(id)) return;
    this.entities.delete(id);
    this.order = this.order.filter((entityId) => entityId !== id);
    this._push({ type: 'entityRemoved', id });
  }

  markSeen(id, now) {
    const entity = this.entities.get(id);
    if (!entity) return;
    entity.lastSeen = now;
    if (!entity.tracked) {
      entity.tracked = true;
      entity.lostSince = null;
      this._push({ type: 'markerResumed', id });
    }
  }

  /** Restores all tracked entities to full HP and clears the winner. */
  reset(now = 0) {
    for (const entity of this.entities.values()) {
      entity.hp = entity.maxHp;
      entity.alive = entity.maxHp > 0;
      entity.cooldownMs = this.firstAttackDelayMs;
      if (entity.lostSince === null) entity.tracked = true;
    }
    this.winnerId = null;
    this.finishedAt = null;
    this.state = 'waiting';
    this._push({ type: 'restart', at: now });
  }

  _nextTarget(attackerId) {
    const length = this.order.length;
    const startIndex = this.order.indexOf(attackerId);
    if (startIndex < 0) return null;
    for (let offset = 1; offset < length; offset++) {
      const candidate = this.entities.get(this.order[(startIndex + offset) % length]);
      if (candidate && candidate.alive && candidate.tracked && candidate.id !== attackerId) return candidate;
    }
    return null;
  }

  tick(dtMs, now) {
    const dt = Math.max(0, Math.min(dtMs, 1000));

    // 1. Tracking state, lost timers and removal after prolonged marker loss.
    for (const id of [...this.order]) {
      const entity = this.entities.get(id);
      if (!entity) continue;
      const seenRecently = now - entity.lastSeen <= this.lostGraceMs;
      if (!seenRecently) {
        if (entity.tracked) {
          entity.tracked = false;
          entity.lostSince = entity.lastSeen + this.lostGraceMs;
          this._push({
            type: 'markerLost',
            id,
            removeAt: entity.lostSince + this.removeAfterLostMs,
          });
        }
        if (entity.lostSince !== null && now - entity.lostSince >= this.removeAfterLostMs) {
          this._remove(id);
        }
      }
    }

    // 2. Winner already decided: wait for the automatic restart timer.
    if (this.winnerId !== null) {
      if (this.autoRestartMs > 0 && this.finishedAt !== null && now - this.finishedAt >= this.autoRestartMs) {
        this.reset(now);
      } else {
        this.state = 'finished';
        return this.drainEvents();
      }
    }

    const entities = this.order.map((id) => this.entities.get(id)).filter(Boolean);
    const anyLostAlive = entities.some((entity) => entity.alive && !entity.tracked);
    if (anyLostAlive) {
      // Pause the whole battle while a living card is out of view.
      this.state = 'paused';
      return this.drainEvents();
    }

    const trackedAlive = entities.filter((entity) => entity.tracked && entity.alive);
    if (trackedAlive.length < 2) {
      this.state = 'waiting';
      return this.drainEvents();
    }

    this.state = 'fighting';

    // 3. Cooldowns advance only while fighting.
    for (const entity of trackedAlive) {
      entity.cooldownMs -= dt;
    }

    // 4. Resolve attacks in join order.
    for (const attacker of trackedAlive) {
      if (!attacker.alive) continue;
      if (attacker.cooldownMs > 0) continue;
      const target = this._nextTarget(attacker.id);
      if (!target) break;

      attacker.cooldownMs += this.attackIntervalMs;
      if (attacker.cooldownMs <= 0) attacker.cooldownMs = this.attackIntervalMs;

      target.hp = Math.max(0, target.hp - attacker.atk);
      this._push({
        type: 'attack',
        attackerId: attacker.id,
        targetId: target.id,
        damage: attacker.atk,
        hp: target.hp,
        maxHp: target.maxHp,
      });

      if (target.hp <= 0) {
        target.alive = false;
        this._push({ type: 'faint', id: target.id });
        const survivors = this.order
          .map((id) => this.entities.get(id))
          .filter((entity) => entity && entity.alive);
        if (survivors.length === 1) {
          this.winnerId = survivors[0].id;
          this.finishedAt = now;
          this.state = 'finished';
          this._push({ type: 'victory', winnerId: this.winnerId, winnerName: survivors[0].name });
          break;
        }
      }
    }

    return this.drainEvents();
  }

  getSnapshot(now = 0) {
    return {
      state: this.state,
      winnerId: this.winnerId,
      entities: this.order.map((id) => {
        const entity = this.entities.get(id);
        return {
          id: entity.id,
          name: entity.name,
          hp: entity.hp,
          maxHp: entity.maxHp,
          atk: entity.atk,
          alive: entity.alive,
          tracked: entity.tracked,
          lostSince: entity.lostSince,
          removeInMs:
            entity.lostSince !== null ? Math.max(0, this.removeAfterLostMs - Math.max(0, now - entity.lostSince)) : null,
        };
      }),
    };
  }
}
