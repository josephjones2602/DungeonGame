import { describe, expect, it } from 'vitest';
import {
  ADVENTURER_CLASS_IDS,
  abilityEffectFor,
  adventurerStats,
  CLASSES,
  emptyAdventurerMeta,
  NEUTRAL_ADVENTURER_INPUT,
  recordAdventurerDeath,
  recordAdventurerVictory,
  recordRaidStart,
  resolveAdventurerAbility,
  resolveAdventurerAttack,
  respawnAdventurer,
  rollAdventurer,
  statsForClass,
  stepAdventurerMovement,
} from '../src/game/adventurer';
import {
  BOSS_THEME_ABILITIES,
  bossAbilityForTheme,
  canPossess,
  declinePossession,
  emptyPossessionState,
  endPossession,
  isPossessionAfk,
  lockInCheck,
  normalizeBossTheme,
  POSSESSION_AFK_TIMEOUT_SECONDS,
  POSSESSION_DECLINE_COOLDOWN_SECONDS,
  possessionBlockReason,
  possessionEndReason,
  resolveBossControl,
  startPossession,
  themeAbilities,
  touchPossession,
  updatePossessionLocks,
} from '../src/game/possession';
import { mulberry32 } from '../src/util';

describe('adventurer classes', () => {
  it('catalog is complete and sane', () => {
    expect(Object.keys(CLASSES).sort()).toEqual([...ADVENTURER_CLASS_IDS].sort());
    for (const id of ADVENTURER_CLASS_IDS) {
      const def = CLASSES[id];
      expect(def.id).toBe(id);
      expect(def.label.length).toBeGreaterThan(2);
      expect(def.hp).toBeGreaterThan(0);
      expect(def.damage).toBeGreaterThan(0);
      expect(def.speed).toBeGreaterThan(0);
      expect(def.ability.label.length).toBeGreaterThan(2);
      expect(def.ability.cooldown).toBeGreaterThan(0);
      expect(def.blurb.length).toBeGreaterThan(10);
      expect(def.color).toMatch(/^#[0-9a-f]{6}$/i);
    }
  });

  it('class identities differ the way the blurbs promise', () => {
    expect(CLASSES.tank.hp).toBeGreaterThan(CLASSES.fighter.hp);
    expect(CLASSES.tank.armor).toBeGreaterThan(CLASSES.mage.armor);
    expect(CLASSES.tank.speed).toBeLessThan(CLASSES.rogue.speed);
    expect(CLASSES.mage.damage).toBeGreaterThan(CLASSES.healer.damage);
    expect(CLASSES.mage.hp).toBeLessThan(CLASSES.healer.hp);
    expect(CLASSES.mage.range).toBeGreaterThan(CLASSES.fighter.range);
    expect(CLASSES.rogue.speed).toBe(
      Math.max(...ADVENTURER_CLASS_IDS.map((id) => CLASSES[id].speed)),
    );
  });

  it('stats scale with level and gear, speed/range stay class identity', () => {
    const base = statsForClass('fighter', 1, 0);
    expect(base.maxHp).toBe(CLASSES.fighter.hp);
    expect(base.damage).toBe(CLASSES.fighter.damage);
    const grown = statsForClass('fighter', 5, 3);
    expect(grown.maxHp).toBeGreaterThan(base.maxHp);
    expect(grown.damage).toBeGreaterThan(base.damage);
    expect(grown.armor).toBe(base.armor + 1);
    expect(grown.speed).toBe(base.speed);
    expect(grown.range).toBe(base.range);
    // Nonsense levels/gear clamp to the base instead of going negative.
    expect(statsForClass('mage', 0, -2)).toEqual(statsForClass('mage', 1, 0));
  });
});

describe('rollAdventurer / respawnAdventurer', () => {
  it('is deterministic in the rng and JSON-safe', () => {
    const a = rollAdventurer(mulberry32(42), 'Millbrook');
    const b = rollAdventurer(mulberry32(42), 'Millbrook');
    expect(a).toEqual(b);
    expect(JSON.parse(JSON.stringify(a))).toEqual(a);
    expect(a.villageName).toBe('Millbrook');
    expect(a.alive).toBe(true);
    expect(a.level).toBe(1);
    expect(a.gearTier).toBe(0);
    expect(a.kills).toBe(0);
    expect(a.hp).toBe(a.maxHp);
    expect(a.maxHp).toBe(CLASSES[a.classId].hp);
    expect(a.name).toContain(' ');
    expect(Number.isInteger(a.lookSeed)).toBe(true);
    expect(rollAdventurer(mulberry32(42)).villageName).toBeNull();
  });

  it('rolls varied identities across seeds', () => {
    const seen = new Set<string>();
    const classes = new Set<string>();
    for (let seed = 0; seed < 60; seed++) {
      const adv = rollAdventurer(mulberry32(seed));
      seen.add(`${adv.name}|${adv.classId}|${adv.lookSeed}`);
      classes.add(adv.classId);
    }
    expect(seen.size).toBeGreaterThan(50);
    expect(classes.size).toBe(ADVENTURER_CLASS_IDS.length);
  });

  it('respawn is a new identity with nothing carried over', () => {
    const prev = {
      ...rollAdventurer(mulberry32(7), 'Millbrook'),
      level: 4,
      gearTier: 2,
      kills: 9,
      gold: 300,
      hp: 0,
      alive: false,
      floor: 2,
    };
    const next = respawnAdventurer(prev, mulberry32(7));
    // Same rng stream as the original roll still yields someone else.
    expect(next.id).not.toBe(prev.id);
    expect(next.name === prev.name && next.classId === prev.classId).toBe(false);
    expect(next.level).toBe(1);
    expect(next.gearTier).toBe(0);
    expect(next.kills).toBe(0);
    expect(next.gold).toBeLessThan(300);
    expect(next.alive).toBe(true);
    expect(next.hp).toBe(next.maxHp);
    expect(next.floor).toBe(0);
    expect(next.villageName).toBe('Millbrook');
    // Deterministic: same prev + same rng, same successor.
    expect(respawnAdventurer(prev, mulberry32(7))).toEqual(next);
  });

  it('respawn survives a degenerate rng', () => {
    const prev = rollAdventurer(() => 0.5);
    const next = respawnAdventurer(prev, () => 0.5);
    expect(next.id).not.toBe(prev.id);
    expect(next.name).not.toBe(prev.name);
  });

  it('meta is kept separately and folds purely', () => {
    const meta = emptyAdventurerMeta();
    const adv = { ...rollAdventurer(mulberry32(3)), kills: 5, floor: 2 };
    const raiding = recordRaidStart(meta);
    const dead = recordAdventurerDeath(raiding, adv);
    expect(meta).toEqual(emptyAdventurerMeta());
    expect(dead).toEqual({ deaths: 1, raids: 1, victories: 0, totalKills: 5, bestDepth: 2 });
    const shallower = { ...adv, kills: 1, floor: 1 };
    const victorious = recordAdventurerVictory(dead, shallower);
    expect(victorious.victories).toBe(1);
    expect(victorious.totalKills).toBe(6);
    expect(victorious.bestDepth).toBe(2);
    // Respawning does not touch meta; the caller folds, then re-rolls.
    expect(respawnAdventurer(adv, mulberry32(9)).kills).toBe(0);
    expect(dead.deaths).toBe(1);
  });
});

describe('adventurer movement', () => {
  it('integrates axis * speed * dt and reports facing', () => {
    const step = stepAdventurerMovement(
      { x: 1, z: 2 },
      { ...NEUTRAL_ADVENTURER_INPUT, moveX: 1 },
      0.5,
      4,
    );
    expect(step.x).toBeCloseTo(3);
    expect(step.z).toBe(2);
    expect(step.vx).toBeCloseTo(4);
    expect(step.moving).toBe(true);
    expect(step.facing).toBeCloseTo(Math.PI / 2);
  });

  it('diagonals are not faster and gentle tilts walk slowly', () => {
    const diag = stepAdventurerMovement(
      { x: 0, z: 0 },
      { ...NEUTRAL_ADVENTURER_INPUT, moveX: 1, moveZ: 1 },
      1,
      3,
    );
    expect(Math.hypot(diag.x, diag.z)).toBeCloseTo(3);
    const gentle = stepAdventurerMovement(
      { x: 0, z: 0 },
      { ...NEUTRAL_ADVENTURER_INPUT, moveZ: 0.5 },
      1,
      3,
    );
    expect(gentle.z).toBeCloseTo(1.5);
    const over = stepAdventurerMovement(
      { x: 0, z: 0 },
      { ...NEUTRAL_ADVENTURER_INPUT, moveZ: 5 },
      1,
      3,
    );
    expect(over.z).toBeCloseTo(3);
  });

  it('deadzone, rest facing, and negative dt/speed are safe', () => {
    const rest = stepAdventurerMovement(
      { x: 2, z: 2, facing: 1.25 },
      { ...NEUTRAL_ADVENTURER_INPUT, moveX: 0.02 },
      1,
      3,
    );
    expect(rest).toMatchObject({ x: 2, z: 2, vx: 0, vz: 0, moving: false, facing: 1.25 });
    const backwards = stepAdventurerMovement(
      { x: 0, z: 0 },
      { ...NEUTRAL_ADVENTURER_INPUT, moveX: 1 },
      -1,
      3,
    );
    expect(backwards.x).toBe(0);
    expect(
      stepAdventurerMovement({ x: 0, z: 0 }, NEUTRAL_ADVENTURER_INPUT, 1, 3).facing,
    ).toBeNull();
  });
});

describe('adventurer attacks and abilities', () => {
  const fighter = { ...rollAdventurer(mulberry32(1)), classId: 'fighter' as const, name: 'Test' };

  it('attack resolution is deterministic and armor shaves flat', () => {
    const a = resolveAdventurerAttack(fighter, { hp: 50, armor: 0 }, mulberry32(11));
    const b = resolveAdventurerAttack(fighter, { hp: 50, armor: 0 }, mulberry32(11));
    expect(a).toEqual(b);
    expect(a.hit).toBe(true);
    expect(a.damage).toBeGreaterThan(0);
    expect(a.targetHp).toBe(50 - a.damage);
    expect(a.killed).toBe(false);
    const armored = resolveAdventurerAttack(fighter, { hp: 50, armor: 4 }, mulberry32(11));
    expect(armored.rawDamage).toBe(a.rawDamage);
    expect(armored.damage).toBe(Math.max(1, a.damage - 4));
    const hugeArmor = resolveAdventurerAttack(fighter, { hp: 50, armor: 999 }, mulberry32(11));
    expect(hugeArmor.damage).toBe(1);
  });

  it('misses, kills, and dead participants resolve cleanly', () => {
    // First draw near 1 = whiff; draws still consumed in order.
    const miss = resolveAdventurerAttack(fighter, { hp: 50 }, () => 0.99);
    expect(miss).toMatchObject({ hit: false, damage: 0, targetHp: 50, killed: false });
    const kill = resolveAdventurerAttack(fighter, { hp: 1 }, () => 0.1);
    expect(kill.killed).toBe(true);
    expect(kill.targetHp).toBe(0);
    expect(resolveAdventurerAttack({ ...fighter, alive: false }, { hp: 50 }, () => 0).hit).toBe(
      false,
    );
    expect(resolveAdventurerAttack(fighter, { hp: 0 }, () => 0).damage).toBe(0);
    const crit = resolveAdventurerAttack(fighter, { hp: 500 }, mulberry32(0));
    expect(crit.damage).toBeGreaterThan(0);
  });

  it('ability descriptors match each class fantasy', () => {
    const cleave = abilityEffectFor('fighter');
    expect(cleave).toMatchObject({ kind: 'cleave', target: 'enemies', maxTargets: 3 });
    expect(cleave.damage).toBeGreaterThan(0);
    expect(cleave.radius).toBeGreaterThan(0);

    const disarm = abilityEffectFor('rogue');
    expect(disarm).toMatchObject({ kind: 'disarm', target: 'trap', damage: 0 });
    expect(disarm.chance).toBeGreaterThan(0.5);
    expect(disarm.chance).toBeLessThanOrEqual(0.95);

    const heal = abilityEffectFor('healer');
    expect(heal).toMatchObject({ kind: 'heal', target: 'allies', damage: 0 });
    expect(heal.heal).toBeGreaterThan(0);

    const fireball = abilityEffectFor('mage');
    expect(fireball).toMatchObject({ kind: 'fireball', target: 'area', terrainHint: 'ignite' });
    expect(fireball.damage).toBeGreaterThan(cleave.damage);

    const taunt = abilityEffectFor('tank');
    expect(taunt).toMatchObject({ kind: 'taunt_shield', target: 'self_and_enemies' });
    expect(taunt.shield).toBeGreaterThan(0);
    expect(taunt.duration).toBeGreaterThan(0);
    expect(taunt.radius).toBeGreaterThan(cleave.radius);

    for (const id of ADVENTURER_CLASS_IDS) {
      const effect = abilityEffectFor(id);
      expect(effect.cooldown).toBe(CLASSES[id].ability.cooldown);
      expect(effect.label).toBe(CLASSES[id].ability.label);
      expect(JSON.parse(JSON.stringify(effect))).toEqual(effect);
    }
    // Level/gear make the button stronger; adventurer wrapper agrees.
    expect(abilityEffectFor('mage', 5, 2).damage).toBeGreaterThan(fireball.damage);
    const adv = {
      ...rollAdventurer(mulberry32(5)),
      classId: 'healer' as const,
      level: 3,
      gearTier: 1,
    };
    expect(resolveAdventurerAbility(adv)).toEqual(abilityEffectFor('healer', 3, 1));
    expect(adventurerStats(adv).maxHp).toBe(statsForClass('healer', 3, 1).maxHp);
  });
});

describe('possession gating', () => {
  const ready = { bossAlive: true, intrudersInBossRoom: 3, playerPresent: true };

  it('requires a living boss, intruders to lock in, and a present player', () => {
    expect(canPossess(ready)).toBe(true);
    expect(possessionBlockReason(ready)).toBeNull();
    expect(canPossess({ ...ready, bossAlive: false })).toBe(false);
    expect(canPossess({ ...ready, intrudersInBossRoom: 0 })).toBe(false);
    expect(canPossess({ ...ready, playerPresent: false })).toBe(false);
    expect(canPossess({ ...ready, alreadyActive: true })).toBe(false);
    expect(canPossess({ ...ready, intrudersInBossRoom: ['a', 'b'] })).toBe(true);
    expect(canPossess({ ...ready, intrudersInBossRoom: [] })).toBe(false);
    for (const ctx of [
      { ...ready, bossAlive: false },
      { ...ready, intrudersInBossRoom: 0 },
      { ...ready, playerPresent: false },
    ]) {
      expect(possessionBlockReason(ctx)).toBeTruthy();
    }
  });

  it('decline cooldown gates re-offers until it lapses', () => {
    const declined = declinePossession(emptyPossessionState(), 100);
    expect(declined.active).toBe(false);
    expect(declined.declinedUntil).toBe(100 + POSSESSION_DECLINE_COOLDOWN_SECONDS);
    const ctx = { ...ready, declinedUntil: declined.declinedUntil };
    expect(canPossess({ ...ctx, now: 110 })).toBe(false);
    expect(canPossess({ ...ctx, now: declined.declinedUntil })).toBe(true);
    // Declining mid-possession does not end it.
    const active = startPossession(emptyPossessionState(), {
      bossMonsterId: 'boss-1',
      roomId: 'boss-room',
      intruderIds: ['a'],
      now: 0,
    });
    expect(declinePossession(active, 10).active).toBe(true);
  });
});

describe('possession lifecycle', () => {
  const started = () =>
    startPossession(emptyPossessionState(), {
      bossMonsterId: 'boss-1',
      roomId: 'boss-room',
      intruderIds: ['a', 'b', 'a', 'c'],
      now: 50,
    });

  it('start locks intruders in, deduplicated, clocks stamped, pure', () => {
    const before = emptyPossessionState();
    const state = startPossession(before, {
      bossMonsterId: 'boss-1',
      roomId: 'boss-room',
      intruderIds: ['a', 'b', 'a', 'c'],
      now: 50,
    });
    expect(before.active).toBe(false);
    expect(state).toMatchObject({
      active: true,
      bossMonsterId: 'boss-1',
      roomId: 'boss-room',
      startedAt: 50,
      lastInputAt: 50,
      declinedUntil: 0,
      endReason: null,
    });
    expect(state.lockedIntruderIds).toEqual(['a', 'b', 'c']);
    expect(JSON.parse(JSON.stringify(state))).toEqual(state);
  });

  it('lockInCheck reports who is still locked in', () => {
    const state = started();
    expect(lockInCheck(state, ['a', 'b', 'c', 'd'])).toEqual(['a', 'b', 'c']);
    expect(lockInCheck(state, ['c', 'a'])).toEqual(['a', 'c']);
    expect(
      lockInCheck(state, [
        { id: 'a', alive: true, roomId: 'boss-room' },
        { id: 'b', alive: false, roomId: 'boss-room' },
        { id: 'c', alive: true, roomId: 'corridor' },
      ]),
    ).toEqual(['a']);
    expect(lockInCheck(emptyPossessionState(), ['a'])).toEqual([]);
    const pruned = updatePossessionLocks(state, ['b']);
    expect(pruned.lockedIntruderIds).toEqual(['b']);
    expect(state.lockedIntruderIds).toEqual(['a', 'b', 'c']);
  });

  it('end reasons unlock, and only release/timeout cool down', () => {
    for (const reason of ['boss_dead', 'party_dead', 'timeout', 'released'] as const) {
      const ended = endPossession(started(), reason, 80);
      expect(ended.active).toBe(false);
      expect(ended.bossMonsterId).toBeNull();
      expect(ended.roomId).toBeNull();
      expect(ended.lockedIntruderIds).toEqual([]);
      expect(ended.endReason).toBe(reason);
      if (reason === 'released' || reason === 'timeout') {
        expect(ended.declinedUntil).toBe(80 + POSSESSION_DECLINE_COOLDOWN_SECONDS);
      } else {
        expect(ended.declinedUntil).toBe(0);
      }
    }
    const idle = emptyPossessionState();
    expect(endPossession(idle, 'released', 10)).toEqual(idle);
  });

  it('AFK timeout and end-reason precedence', () => {
    const state = started();
    expect(isPossessionAfk(state, 50 + POSSESSION_AFK_TIMEOUT_SECONDS - 1)).toBe(false);
    expect(isPossessionAfk(state, 50 + POSSESSION_AFK_TIMEOUT_SECONDS)).toBe(true);
    expect(isPossessionAfk(emptyPossessionState(), 10_000)).toBe(false);

    const touched = touchPossession(state, 90, { ...NEUTRAL_ADVENTURER_INPUT, moveX: 1 });
    expect(touched.lastInputAt).toBe(90);
    expect(isPossessionAfk(touched, 90 + POSSESSION_AFK_TIMEOUT_SECONDS - 1)).toBe(false);
    // Neutral input does not feed the clock; bare touch does.
    expect(touchPossession(state, 90, NEUTRAL_ADVENTURER_INPUT).lastInputAt).toBe(50);
    expect(touchPossession(state, 90).lastInputAt).toBe(90);

    const alive = { bossAlive: true, intruders: ['a'], now: 60 };
    expect(possessionEndReason(state, alive)).toBeNull();
    expect(possessionEndReason(state, { ...alive, bossAlive: false })).toBe('boss_dead');
    expect(possessionEndReason(state, { ...alive, intruders: [] })).toBe('party_dead');
    expect(possessionEndReason(state, { ...alive, now: 50 + POSSESSION_AFK_TIMEOUT_SECONDS })).toBe(
      'timeout',
    );
    // Boss death outranks party wipe and AFK.
    expect(possessionEndReason(state, { bossAlive: false, intruders: [], now: 10_000 })).toBe(
      'boss_dead',
    );
    expect(possessionEndReason(emptyPossessionState(), alive)).toBeNull();
  });
});

describe('boss themes and control', () => {
  it('theme abilities cover the named themes with signature first', () => {
    expect(bossAbilityForTheme('fungal').id).toBe('spore_burst');
    expect(bossAbilityForTheme('ember')).toMatchObject({
      id: 'flame_breath',
      terrainHint: 'ignite',
    });
    expect(bossAbilityForTheme('frost').id).toBe('frost_nova');
    expect(bossAbilityForTheme('stone').id).toBe('stone_slam');
    expect(bossAbilityForTheme('shadow')).toMatchObject({
      id: 'shadow_blink',
      movementHint: 'blink',
    });
    expect(bossAbilityForTheme('radiant').id).toBe('radiant_smite');
    for (const [theme, list] of Object.entries(BOSS_THEME_ABILITIES)) {
      expect(list.length).toBeGreaterThanOrEqual(2);
      for (const entry of list) {
        expect(entry.theme).toBe(theme);
        expect(entry.label.length).toBeGreaterThan(2);
        expect(entry.cooldown).toBeGreaterThan(0);
        expect(entry.blurb.length).toBeGreaterThan(10);
      }
    }
    // Copies, not catalog references: scaling one cannot poison the next.
    const first = themeAbilities('ember');
    first[0].damage = 9999;
    expect(themeAbilities('ember')[0].damage).not.toBe(9999);
  });

  it('normalizes bare ids, flavor words, affinities and theme sentences', () => {
    expect(normalizeBossTheme('ember')).toBe('ember');
    expect(normalizeBossTheme('Flame Breath')).toBe('ember');
    expect(normalizeBossTheme('Alchemy_Spores')).toBe('fungal');
    expect(normalizeBossTheme('Alchemy Spores guardian, the Pale Pontiff; unblooded stone')).toBe(
      'fungal',
    );
    expect(normalizeBossTheme('Trap_Architecture')).toBe('stone');
    expect(normalizeBossTheme('Arcane_Engineering guardian, the Rune That Walks')).toBe('arcane');
    expect(normalizeBossTheme('Blood_Slaughter')).toBe('blood');
    expect(normalizeBossTheme('Psychological_Deception')).toBe('shadow');
    expect(normalizeBossTheme('Dungeon_Ecology')).toBe('nature');
    expect(normalizeBossTheme('Chaos_Synthesis')).toBe('chaos');
    expect(normalizeBossTheme('something entirely else')).toBe('generic');
    expect(themeAbilities('nonsense')[0].id).toBe('boss_slam');
  });

  it('boss control resolves movement, attack and ability descriptors', () => {
    const idle = resolveBossControl(NEUTRAL_ADVENTURER_INPUT, 'ember', { dt: 1 });
    expect(idle).toMatchObject({
      vx: 0,
      vz: 0,
      dx: 0,
      dz: 0,
      moving: false,
      attack: null,
      ability: null,
    });

    const busy = resolveBossControl(
      { moveX: 1, moveZ: 1, attack: true, ability: true, interact: true, jump: true },
      'frost',
      { dt: 0.5, speed: 4 },
    );
    expect(Math.hypot(busy.dx, busy.dz)).toBeCloseTo(2);
    expect(busy.moving).toBe(true);
    expect(busy.attack).toMatchObject({ kind: 'boss_attack' });
    expect(busy.attack?.damage).toBeGreaterThan(0);
    expect(busy.ability?.id).toBe('frost_nova');
    expect(busy.interact).toBe(true);
    expect(busy.jump).toBe(true);
    expect(JSON.parse(JSON.stringify(busy))).toEqual(busy);
  });
});
