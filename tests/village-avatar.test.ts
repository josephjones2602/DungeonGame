import { describe, expect, it } from 'vitest';
import {
  BIOME_KEYS,
  biomeForAffinity,
  biomeForElement,
  biomeForRoomKind,
  dominantBiome,
  formForBiome,
  HYSTERESIS_MARGIN,
  initialAvatar,
  recordInteraction,
  WISP_FORMS,
} from '../src/game/avatar';
import { COMBINE_ELEMENTS } from '../src/game/catalog';
import { AFFINITIES, ROOM_KINDS } from '../src/game/types';
import {
  arrivalProfile,
  buildingsForStage,
  DAY_SECONDS,
  GRAVEYARD_CAP,
  initialVillage,
  MAX_VILLAGE_STAGE,
  populationForStage,
  recordVictim,
  SEASON_DAYS,
  seasonAt,
  timeOfDayAt,
  updateVillage,
  VILLAGE_BUILDINGS,
  type VillageStageInput,
  villageNameForSeed,
  villageStageFor,
} from '../src/game/village';

const BASE_INPUT: VillageStageInput = {
  reputation: 0,
  dungeonLevel: 1,
  touristsHosted: 0,
  contractsCompleted: 0,
  time: 0,
};

describe('village stage growth', () => {
  it('starts as a bare hill and tops out at stage 6', () => {
    expect(villageStageFor(BASE_INPUT)).toBe(0);
    expect(
      villageStageFor({
        reputation: 100,
        dungeonLevel: 12,
        touristsHosted: 500,
        contractsCompleted: 20,
        time: DAY_SECONDS * 90,
      }),
    ).toBe(MAX_VILLAGE_STAGE);
  });

  it('is monotonic in reputation', () => {
    let previous = -1;
    for (let reputation = -100; reputation <= 100; reputation += 5) {
      const stage = villageStageFor({ ...BASE_INPUT, reputation, dungeonLevel: 3 });
      expect(stage).toBeGreaterThanOrEqual(previous);
      previous = stage;
    }
    expect(previous).toBeGreaterThan(0);
  });

  it('is monotonic in dungeon level', () => {
    let previous = -1;
    for (let dungeonLevel = 1; dungeonLevel <= 15; dungeonLevel++) {
      const stage = villageStageFor({ ...BASE_INPUT, reputation: 30, dungeonLevel });
      expect(stage).toBeGreaterThanOrEqual(previous);
      previous = stage;
    }
    expect(previous).toBeGreaterThan(0);
  });

  it('is monotonic in tourists, contracts, and age', () => {
    const sweeps: Partial<VillageStageInput>[] = [
      ...[0, 5, 20, 60, 150, 400].map((touristsHosted) => ({ touristsHosted })),
    ];
    let previous = -1;
    for (const patch of sweeps) {
      const stage = villageStageFor({ ...BASE_INPUT, reputation: 20, ...patch });
      expect(stage).toBeGreaterThanOrEqual(previous);
      previous = stage;
    }
    previous = -1;
    for (let contractsCompleted = 0; contractsCompleted <= 10; contractsCompleted++) {
      const stage = villageStageFor({ ...BASE_INPUT, reputation: 20, contractsCompleted });
      expect(stage).toBeGreaterThanOrEqual(previous);
      previous = stage;
    }
    previous = -1;
    for (let days = 0; days <= 60; days += 5) {
      const stage = villageStageFor({ ...BASE_INPUT, reputation: 20, time: days * DAY_SECONDS });
      expect(stage).toBeGreaterThanOrEqual(previous);
      previous = stage;
    }
  });

  it('never leaves the 0..6 range on junk input', () => {
    const stage = villageStageFor({
      reputation: Number.NaN,
      dungeonLevel: -3,
      touristsHosted: -10,
      contractsCompleted: Number.POSITIVE_INFINITY,
      time: -100,
    });
    expect(stage).toBeGreaterThanOrEqual(0);
    expect(stage).toBeLessThanOrEqual(MAX_VILLAGE_STAGE);
  });
});

describe('village buildings', () => {
  it('unlocks buildings cumulatively, in a sensible order', () => {
    expect(buildingsForStage(0)).toEqual([]);
    expect(buildingsForStage(1)).toEqual(['campfire', 'tents']);
    expect(buildingsForStage(2)).toContain('inn');
    expect(buildingsForStage(3)).toContain('guild_hall');
    expect(buildingsForStage(4)).toContain('market');
    expect(buildingsForStage(5)).toContain('shrine');
    expect(buildingsForStage(6)).toContain('notice_board');
    expect(buildingsForStage(6)).toContain('watchtower');
    // Every stage keeps everything the previous stage built.
    for (let stage = 1; stage <= MAX_VILLAGE_STAGE; stage++) {
      for (const id of buildingsForStage(stage - 1)) {
        expect(buildingsForStage(stage)).toContain(id);
      }
      expect(buildingsForStage(stage).length).toBeGreaterThan(buildingsForStage(stage - 1).length);
    }
    // Build order in the catalog: inn before guild hall before market
    // before shrine before the notice board.
    const order = VILLAGE_BUILDINGS.map((b) => b.id);
    expect(order.indexOf('inn')).toBeLessThan(order.indexOf('guild_hall'));
    expect(order.indexOf('guild_hall')).toBeLessThan(order.indexOf('market'));
    expect(order.indexOf('market')).toBeLessThan(order.indexOf('shrine'));
    expect(order.indexOf('shrine')).toBeLessThan(order.indexOf('notice_board'));
  });

  it('catalog entries are complete and stage-sorted', () => {
    let previousStage = 0;
    for (const building of VILLAGE_BUILDINGS) {
      expect(building.label.length).toBeGreaterThan(0);
      expect(building.blurb.length).toBeGreaterThan(0);
      expect(building.stage).toBeGreaterThanOrEqual(1);
      expect(building.stage).toBeLessThanOrEqual(MAX_VILLAGE_STAGE);
      expect(building.stage).toBeGreaterThanOrEqual(previousStage);
      previousStage = building.stage;
    }
    expect(populationForStage(6)).toBeGreaterThan(populationForStage(1));
    expect(populationForStage(0)).toBe(0);
  });

  it('updateVillage grows the village and never un-builds it', () => {
    const v0 = initialVillage(42, 0);
    expect(v0.stage).toBe(0);
    expect(v0.buildings).toEqual([]);

    const grown = updateVillage(v0, {
      reputation: 60,
      dungeonLevel: 4,
      touristsHosted: 80,
      contractsCompleted: 3,
      time: DAY_SECONDS * 20,
    });
    expect(grown.stage).toBeGreaterThan(0);
    expect(grown.buildings).toEqual(buildingsForStage(grown.stage));
    expect(grown.population).toBe(populationForStage(grown.stage));
    expect(grown.noticeBoard.length).toBeGreaterThan(v0.noticeBoard.length);
    // Pure: the original is untouched.
    expect(v0.stage).toBe(0);

    // Reputation craters; the inn stays.
    const afterScandal = updateVillage(grown, BASE_INPUT);
    expect(afterScandal.stage).toBe(grown.stage);
    expect(afterScandal.buildings).toEqual(grown.buildings);
    expect(afterScandal.population).toBe(grown.population);
  });
});

describe('village names', () => {
  it('are deterministic per seed and vary across seeds', () => {
    expect(villageNameForSeed(1234)).toBe(villageNameForSeed(1234));
    expect(initialVillage(1234).name).toBe(villageNameForSeed(1234));
    const names = new Set(Array.from({ length: 40 }, (_, i) => villageNameForSeed(i + 1)));
    expect(names.size).toBeGreaterThan(10);
    for (const name of names) expect(name.length).toBeGreaterThan(2);
  });

  it('initial village state is JSON-safe', () => {
    const village = recordVictim(initialVillage(7, 0), 'Bram', 'trap_room', DAY_SECONDS);
    expect(JSON.parse(JSON.stringify(village))).toEqual(village);
  });
});

describe('seasons and day/night', () => {
  it('cycles spring -> summer -> autumn -> winter -> spring', () => {
    const seasonLength = SEASON_DAYS * DAY_SECONDS;
    expect(seasonAt(0)).toBe('spring');
    expect(seasonAt(seasonLength)).toBe('summer');
    expect(seasonAt(seasonLength * 2)).toBe('autumn');
    expect(seasonAt(seasonLength * 3)).toBe('winter');
    expect(seasonAt(seasonLength * 4)).toBe('spring');
    // Mid-season is still that season.
    expect(seasonAt(seasonLength * 1.5)).toBe('summer');
  });

  it('cycles dawn -> day -> dusk -> night within a day', () => {
    expect(timeOfDayAt(0).phase).toBe('dawn');
    expect(timeOfDayAt(DAY_SECONDS * 0.3).phase).toBe('day');
    expect(timeOfDayAt(DAY_SECONDS * 0.6).phase).toBe('dusk');
    expect(timeOfDayAt(DAY_SECONDS * 0.9).phase).toBe('night');
    // Wraps into the next day's dawn, fraction always in [0, 1).
    expect(timeOfDayAt(DAY_SECONDS).phase).toBe('dawn');
    for (let t = 0; t < DAY_SECONDS * 3; t += 37) {
      const { fraction } = timeOfDayAt(t);
      expect(fraction).toBeGreaterThanOrEqual(0);
      expect(fraction).toBeLessThan(1);
    }
  });
});

describe('arrival profiles', () => {
  it('tourists favour daylight and warm seasons', () => {
    expect(arrivalProfile('summer', 'day').touristWeight).toBeGreaterThan(
      arrivalProfile('summer', 'night').touristWeight,
    );
    expect(arrivalProfile('spring', 'day').touristWeight).toBeGreaterThan(
      arrivalProfile('winter', 'day').touristWeight,
    );
    expect(arrivalProfile('summer', 'day').touristWeight).toBeGreaterThan(
      arrivalProfile('autumn', 'day').touristWeight,
    );
    expect(arrivalProfile('summer', 'day').festivalWeight).toBeGreaterThan(
      arrivalProfile('winter', 'day').festivalWeight,
    );
  });

  it('night and cold seasons bring braver, darker parties', () => {
    expect(arrivalProfile('spring', 'night').darkPartyChance).toBeGreaterThan(
      arrivalProfile('spring', 'day').darkPartyChance,
    );
    expect(arrivalProfile('winter', 'night').darkPartyChance).toBeGreaterThan(
      arrivalProfile('summer', 'night').darkPartyChance,
    );
    expect(arrivalProfile('autumn', 'night').threatBias).toBeGreaterThan(
      arrivalProfile('autumn', 'day').threatBias,
    );
    expect(arrivalProfile('winter', 'dusk').threatBias).toBeGreaterThanOrEqual(
      arrivalProfile('summer', 'dusk').threatBias,
    );
  });

  it('every profile is sane', () => {
    for (const season of ['spring', 'summer', 'autumn', 'winter'] as const) {
      for (const phase of ['dawn', 'day', 'dusk', 'night'] as const) {
        const profile = arrivalProfile(season, phase);
        expect(profile.touristWeight).toBeGreaterThan(0);
        expect(profile.partyWeight).toBeGreaterThan(0);
        expect(profile.festivalWeight).toBeGreaterThan(0);
        expect(profile.darkPartyChance).toBeGreaterThanOrEqual(0);
        expect(profile.darkPartyChance).toBeLessThanOrEqual(0.85);
        expect(profile.threatBias).toBeGreaterThanOrEqual(-1);
        expect(profile.threatBias).toBeLessThanOrEqual(3);
        expect(profile.note.length).toBeGreaterThan(0);
      }
    }
  });
});

describe('graveyard', () => {
  it('records victims with a day and a casual epitaph, purely', () => {
    const v0 = initialVillage(9, 0);
    const v1 = recordVictim(v0, 'Bram', 'trap_room', DAY_SECONDS * 2 + 10);
    expect(v0.graveyard).toEqual([]);
    expect(v1.graveyard).toHaveLength(1);
    expect(v1.graveyard[0].name).toBe('Bram');
    expect(v1.graveyard[0].day).toBe(3);
    expect(v1.graveyard[0].epitaph).toContain('trap room');
    // Same inputs carve the same stone.
    expect(recordVictim(v0, 'Bram', 'trap_room', DAY_SECONDS * 2 + 10).graveyard).toEqual(
      v1.graveyard,
    );
    // Blank names still get a stone.
    expect(recordVictim(v0, '  ', '', 0).graveyard[0].name).toBe('Unknown Delver');
  });

  it('caps the graveyard, keeping the most recent stones', () => {
    let village = initialVillage(9, 0);
    for (let i = 0; i < GRAVEYARD_CAP + 5; i++) {
      village = recordVictim(village, `Delver ${i}`, 'goblins', i * DAY_SECONDS);
    }
    expect(village.graveyard).toHaveLength(GRAVEYARD_CAP);
    expect(village.graveyard[village.graveyard.length - 1].name).toBe(
      `Delver ${GRAVEYARD_CAP + 4}`,
    );
    expect(village.graveyard.map((g) => g.name)).not.toContain('Delver 0');
  });
});

describe('wisp avatar', () => {
  it('starts as a plain wisp with no dominant biome', () => {
    const avatar = initialAvatar();
    expect(avatar.form).toBe('wisp');
    expect(avatar.biome).toBeNull();
    expect(avatar.evolutionStage).toBe(0);
    expect(dominantBiome(avatar)).toBeNull();
    for (const biome of BIOME_KEYS) expect(avatar.interactions[biome]).toBe(0);
    expect(JSON.parse(JSON.stringify(avatar))).toEqual(avatar);
  });

  it('evolves into the dominant biome at its threshold', () => {
    const threshold = formForBiome('fungal').threshold;
    let avatar = initialAvatar();

    const below = recordInteraction(avatar, 'fungal', threshold - 1);
    expect(below.evolved).toBe(false);
    expect(below.form).toBe('wisp');
    avatar = below.state;
    expect(dominantBiome(avatar)).toBe('fungal');

    const at = recordInteraction(avatar, 'fungal', 1);
    expect(at.evolved).toBe(true);
    expect(at.form).toBe('fungal_wisp');
    expect(at.state.biome).toBe('fungal');
    expect(at.state.evolutionStage).toBe(1);
    expect(at.state.formName).toBe(formForBiome('fungal').name);
    // Pure: earlier states are untouched.
    expect(avatar.form).toBe('wisp');
  });

  it('deepens Greater then Elder without changing form', () => {
    const threshold = formForBiome('ember').threshold;
    const greater = recordInteraction(initialAvatar(), 'ember', threshold * 2);
    expect(greater.form).toBe('ember_wisp');
    expect(greater.state.evolutionStage).toBe(2);
    expect(greater.state.formName).toContain('Greater');

    const elder = recordInteraction(greater.state, 'ember', threshold * 2);
    expect(elder.evolved).toBe(true);
    expect(elder.form).toBe('ember_wisp');
    expect(elder.state.evolutionStage).toBe(3);
    expect(elder.state.formName).toContain('Elder');
  });

  it('hysteresis: a challenger must win by a margin, not a nose', () => {
    const fungalThreshold = formForBiome('fungal').threshold;
    const start = recordInteraction(initialAvatar(), 'fungal', fungalThreshold + 6);
    expect(start.form).toBe('fungal_wisp');
    const fungalTotal = fungalThreshold + 6;

    // Shadow pulls ahead, but only just: no flicker.
    const noseAhead = recordInteraction(start.state, 'shadow', fungalTotal + 2);
    expect(dominantBiome(noseAhead.state)).toBe('shadow');
    expect(noseAhead.evolved).toBe(false);
    expect(noseAhead.form).toBe('fungal_wisp');

    // Shadow wins decisively (past the margin): the form changes.
    const decisive = recordInteraction(noseAhead.state, 'shadow', HYSTERESIS_MARGIN + 4);
    expect(decisive.evolved).toBe(true);
    expect(decisive.form).toBe('shadow_wisp');
    expect(decisive.state.biome).toBe('shadow');
  });

  it('ignores negative and non-finite amounts', () => {
    const avatar = recordInteraction(initialAvatar(), 'frost', 10).state;
    const after = recordInteraction(avatar, 'frost', -5).state;
    expect(after.interactions.frost).toBe(10);
    expect(recordInteraction(avatar, 'frost', Number.NaN).state.interactions.frost).toBe(10);
  });

  it('catalog has the wisp plus one form per biome, fully dressed', () => {
    expect(WISP_FORMS).toHaveLength(BIOME_KEYS.length + 1);
    expect(new Set(WISP_FORMS.map((f) => f.id)).size).toBe(WISP_FORMS.length);
    expect(WISP_FORMS[0].id).toBe('wisp');
    expect(WISP_FORMS[0].threshold).toBe(0);
    for (const biome of BIOME_KEYS) {
      const def = formForBiome(biome);
      expect(def.biome).toBe(biome);
      expect(def.threshold).toBeGreaterThan(0);
      expect(def.name.length).toBeGreaterThan(0);
      expect(def.blurb.length).toBeGreaterThan(0);
      expect(def.trailStyle.length).toBeGreaterThan(0);
      for (const color of [def.color, def.glowColor, def.trailColor]) {
        expect(Number.isInteger(color)).toBe(true);
        expect(color).toBeGreaterThanOrEqual(0);
        expect(color).toBeLessThanOrEqual(0xffffff);
      }
    }
  });
});

describe('biome mapping', () => {
  it('covers every room kind with a valid biome', () => {
    for (const kind of ROOM_KINDS) {
      expect(BIOME_KEYS).toContain(biomeForRoomKind(kind));
    }
    expect(biomeForRoomKind('fungal_cavern')).toBe('fungal');
    expect(biomeForRoomKind('torchlit_hall')).toBe('ember');
    expect(biomeForRoomKind('mossy_ruins')).toBe('verdant');
    expect(biomeForRoomKind('prison')).toBe('shadow');
  });

  it('covers every affinity with a valid biome', () => {
    for (const affinity of AFFINITIES) {
      expect(BIOME_KEYS).toContain(biomeForAffinity(affinity));
    }
    expect(biomeForAffinity('Alchemy_Spores')).toBe('fungal');
    expect(biomeForAffinity('Blood_Slaughter')).toBe('blood');
    expect(biomeForAffinity('Chaos_Synthesis')).toBe('chaos');
  });

  it('covers every combine element with a valid biome', () => {
    for (const element of COMBINE_ELEMENTS) {
      expect(BIOME_KEYS).toContain(biomeForElement(element));
      expect(BIOME_KEYS).toContain(biomeForElement(element.id));
    }
    expect(biomeForElement('torch_flame')).toBe('ember');
    expect(biomeForElement('holy_water')).toBe('radiant');
    expect(biomeForElement('shadow_silk')).toBe('shadow');
    expect(biomeForElement('explosive_spore')).toBe('fungal');
  });
});
