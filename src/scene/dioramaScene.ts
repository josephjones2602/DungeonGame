/**
 * DioramaScene: the dungeon as a living cutaway on a stone table.
 *
 * No locomotion, no HUD: the board, a hand of physical cards at the
 * table edge, a bell, power tokens during raids, choice cards after,
 * the village growing around the table and a graveyard that keeps
 * names. VR point+trigger and desktop mouse share IWSDK
 * RayInteractable; grip+stick (VR) or drag/wheel (desktop) rotates
 * and scales the diorama. Seated-friendly and stationary by design.
 */
import {
  BoxGeometry,
  Color,
  ConeGeometry,
  CylinderGeometry,
  type Entity,
  FogExp2,
  Group,
  Hovered,
  Mesh,
  MeshBasicMaterial,
  OctahedronGeometry,
  PlaneGeometry,
  PokeInteractable,
  Pressed,
  RayInteractable,
  SphereGeometry,
  type Vector3,
  VisibilityState,
  type World,
} from '@iwsdk/core';
import {
  CARD_DEFS,
  type ChoiceId,
  type DioramaState,
  GRID_H,
  GRID_W,
  LURE_DEFS,
  type LureId,
  legalTargets,
  objective,
  POWER_DEFS,
  type PowerId,
  poisoningStage,
  previewPath,
  type Room,
  villageStage,
} from '../game/diorama.js';
import { makeTextSprite } from './labels.js';

export type SceneAction =
  | { type: 'card'; index: number }
  | { type: 'cell'; x: number; y: number }
  | { type: 'bell' }
  | { type: 'delve' }
  | { type: 'power'; power: PowerId }
  | { type: 'choice'; choice: ChoiceId }
  | { type: 'craft' }
  | { type: 'reroll' }
  | { type: 'lure'; lure: LureId }
  | { type: 'tourists' }
  | { type: 'pressure' };

interface Clickable {
  entity: Entity;
  group: Group;
  wasPressed: boolean;
  onClick: () => void;
}

const CELL = 0.28;
const TABLE_Y = 0.82;
const ROOM_COLORS: Record<Room['kind'], string> = {
  entrance: '#3d5a80',
  core: '#6d3b8a',
  corridor: '#4a4458',
  den: '#7a3b2e',
  trap: '#8a6d2f',
  vault: '#b8860b',
  fungal: '#3f7a4e',
  shrine: '#7a8a9a',
  library: '#5e548e',
  gate: '#555f6e',
};
const MUTATION_COLORS = { fire: '#ff7b33', frost: '#9ad6ff', spore: '#a7e08b', storm: '#ffe45e' };

function box(w: number, h: number, d: number, color: string, x = 0, y = 0, z = 0): Mesh {
  const mesh = new Mesh(new BoxGeometry(w, h, d), new MeshBasicMaterial({ color }));
  mesh.position.set(x, y, z);
  return mesh;
}

function cellPos(x: number, y: number): { x: number; z: number } {
  return { x: (x - (GRID_W - 1) / 2) * CELL, z: (y - (GRID_H - 1) / 2) * CELL };
}

export class DioramaScene {
  private readonly world: World;
  private readonly onAction: (action: SceneAction) => void;
  private readonly root = new Group();
  private readonly board = new Group();
  private dynamic = new Group();
  private clickables: Clickable[] = [];
  private signature = '';
  private rotationY = 0;
  private zoom = 1;
  private elapsed = 0;
  private partyTokens = new Map<string, Group>();
  private partyTargets = new Map<string, Vector3>();
  private coreCrystal: Mesh | null = null;
  private pathDots: Mesh[] = [];
  private dragStart: { x: number; rotation: number } | null = null;

  constructor(world: World, onAction: (action: SceneAction) => void) {
    this.world = world;
    this.onAction = onAction;
    world.scene.background = new Color('#14101f');
    world.scene.fog = new FogExp2('#14101f', 0.03);
    this.root.position.set(0, TABLE_Y, -0.35);
    this.root.add(this.board);
    this.board.add(this.dynamic);
    world.createTransformEntity(this.root);
    this.buildTable();
    window.addEventListener('wheel', this.onWheel, { passive: true });
    window.addEventListener('pointerdown', this.onPointerDown);
    window.addEventListener('pointermove', this.onPointerMove);
    window.addEventListener('pointerup', this.onPointerUp);
  }

  private onWheel = (event: WheelEvent): void => {
    if (this.immersive()) return;
    this.zoom = Math.max(0.7, Math.min(1.6, this.zoom - Math.sign(event.deltaY) * 0.08));
  };
  private onPointerDown = (event: PointerEvent): void => {
    if (event.button === 2 || event.shiftKey) {
      this.dragStart = { x: event.clientX, rotation: this.rotationY };
    }
  };
  private onPointerMove = (event: PointerEvent): void => {
    if (this.dragStart) {
      this.rotationY = this.dragStart.rotation + (event.clientX - this.dragStart.x) * 0.008;
    }
  };
  private onPointerUp = (): void => {
    this.dragStart = null;
  };

  private immersive(): boolean {
    return this.world.visibilityState.peek() !== VisibilityState.NonImmersive;
  }

  private buildTable(): void {
    const table = new Group();
    table.add(box(2.5, 0.09, 1.9, '#3a3348', 0, -0.06, 0.08));
    table.add(box(2.34, 0.03, 1.74, '#4a425e', 0, -0.005, 0.08));
    for (const [x, z] of [
      [-1.1, -0.72],
      [1.1, -0.72],
      [-1.1, 0.88],
      [1.1, 0.88],
    ] as const) {
      table.add(box(0.12, TABLE_Y, 0.12, '#2c2638', x, -TABLE_Y / 2 - 0.08, z));
    }
    // Depth strata under the board: layers light up as depth grows.
    for (let i = 0; i < 4; i++) {
      table.add(
        box(
          1.7 - i * 0.18,
          0.035,
          1.35 - i * 0.14,
          i === 0 ? '#574a6e' : '#332b45',
          0,
          -0.13 - i * 0.045,
          0,
        ),
      );
    }
    this.board.add(table);
  }

  private makeClickable(group: Group, onClick: () => void): void {
    const entity = this.world.createTransformEntity(group);
    entity.addComponent(RayInteractable);
    entity.addComponent(PokeInteractable);
    this.clickables.push({ entity, group, wasPressed: false, onClick });
  }

  private label(text: string, lineHeight = 0.055, maxWidth = 1.5, color = '#f2ead8'): Group {
    const group = new Group();
    const sprite = makeTextSprite(text, {
      lineHeight,
      maxWorldWidth: maxWidth,
      color,
      background: 'rgba(16,12,26,0.82)',
      borderColor: '#8a7a4e',
      wrapWidthPx: 640,
    });
    group.add(sprite.sprite);
    return group;
  }

  refresh(state: DioramaState, subtitle: string): void {
    const signature = JSON.stringify([
      state.phase,
      state.rooms,
      state.hand,
      state.selectedCard,
      state.mana,
      state.rawMana,
      state.selectedRoom,
      state.nextParty,
      state.lure,
      state.request,
      state.tourists,
      state.pressure,
      state.raidNumber,
      state.reputation,
      state.depth,
      state.coreHp,
      state.party?.step,
      state.party?.members.map((m) => [m.hp, m.alive, Math.round(m.exposure)]),
      state.powers,
      state.choice?.title,
      state.graveyard.length,
      subtitle,
    ]);
    if (signature === this.signature) return;
    this.signature = signature;
    for (const clickable of this.clickables) clickable.entity.dispose();
    this.clickables = [];
    this.board.remove(this.dynamic);
    this.dynamic = new Group();
    this.board.add(this.dynamic);
    this.partyTokens.clear();
    this.pathDots = [];
    this.buildBoard(state);
    this.buildVillage(state);
    this.buildCards(state);
    this.buildControls(state);
    this.buildSubtitle(state, subtitle);
  }

  private buildBoard(state: DioramaState): void {
    const path = state.phase === 'raid' ? state.raidPath : previewPath(state);
    const pathKeys = new Set(path.map((c) => `${c.x},${c.y}`));
    const selected = state.selectedCard === null ? null : state.hand[state.selectedCard];
    const targets = selected
      ? new Set(legalTargets(state, selected).map((t) => `${t.x},${t.y}`))
      : new Set<string>();
    for (let x = 0; x < GRID_W; x++) {
      for (let y = 0; y < GRID_H; y++) {
        const pos = cellPos(x, y);
        const room = state.rooms.find((r) => r.x === x && r.y === y);
        const cell = new Group();
        cell.position.set(pos.x, 0, pos.z);
        if (!room) {
          const isTarget = targets.has(`${x},${y}`);
          cell.add(
            box(CELL * 0.92, 0.025, CELL * 0.92, isTarget ? '#7a6a3a' : '#241e33', 0, 0.012, 0),
          );
          if (isTarget) cell.add(box(CELL * 0.5, 0.012, CELL * 0.5, '#ffe45e', 0, 0.032, 0));
        } else {
          cell.add(box(CELL * 0.96, 0.07, CELL * 0.96, ROOM_COLORS[room.kind], 0, 0.035, 0));
          // Cutaway walls: back and sides low, front open to the player.
          cell.add(box(CELL * 0.96, 0.17, 0.03, '#5a5170', 0, 0.12, -CELL * 0.46));
          cell.add(box(0.03, 0.13, CELL * 0.96, '#4d4462', -CELL * 0.46, 0.1, 0));
          cell.add(box(0.03, 0.13, CELL * 0.96, '#4d4462', CELL * 0.46, 0.1, 0));
          this.buildRoomProp(cell, room);
          if (room.level > 1) {
            const lvl = this.label(`Lv${room.level}`, 0.04, 0.16, '#ffe45e');
            lvl.position.set(0.08, 0.24, 0);
            cell.add(lvl);
          }
        }
        if (pathKeys.has(`${x},${y}`)) {
          const dot = new Mesh(
            new SphereGeometry(0.022, 8, 6),
            new MeshBasicMaterial({ color: state.phase === 'raid' ? '#ff5e5e' : '#7be0a3' }),
          );
          dot.position.set(0, 0.11, 0);
          cell.add(dot);
          this.pathDots.push(dot);
        }
        this.dynamic.add(cell);
        this.makeClickable(cell, () => this.onAction({ type: 'cell', x, y }));
      }
    }
    if (path.length === 0 && state.phase === 'build') {
      const warn = this.label('No path yet — connect entrance to Core', 0.05, 1.1, '#ffb3a3');
      warn.position.set(0, 0.42, -0.55);
      this.dynamic.add(warn);
    }
    if (state.pressure) {
      const pos = cellPos(state.pressure.x, state.pressure.y);
      const orb = new Mesh(
        new SphereGeometry(0.055, 10, 8),
        new MeshBasicMaterial({ color: state.pressure.kind === 'vent' ? '#7be0ff' : '#ff5e5e' }),
      );
      orb.position.set(pos.x, 0.34, pos.z);
      this.dynamic.add(orb);
      const text = this.label(
        state.pressure.kind === 'vent' ? 'VENT — click to collect' : 'LEAK — click to seal',
        0.04,
        0.6,
        state.pressure.kind === 'vent' ? '#bdefff' : '#ffb3a3',
      );
      text.position.set(pos.x, 0.48, pos.z);
      this.dynamic.add(text);
      const hit = new Group();
      hit.position.set(pos.x, 0.34, pos.z);
      hit.add(box(0.2, 0.2, 0.2, '#000000'));
      hit.children[0]!.visible = false;
      this.dynamic.add(hit);
      this.makeClickable(hit, () => this.onAction({ type: 'pressure' }));
    }
    this.buildParty(state);
  }

  private buildRoomProp(cell: Group, room: Room): void {
    const add = (mesh: Mesh) => cell.add(mesh);
    if (room.kind === 'entrance') {
      add(box(0.05, 0.3, 0.05, '#9ad6ff', -0.09, 0.2, 0));
      add(box(0.05, 0.3, 0.05, '#9ad6ff', 0.09, 0.2, 0));
      add(box(0.24, 0.05, 0.05, '#9ad6ff', 0, 0.37, 0));
    } else if (room.kind === 'core') {
      const crystal = new Mesh(
        new OctahedronGeometry(0.11),
        new MeshBasicMaterial({ color: '#c77dff' }),
      );
      crystal.position.set(0, 0.24, 0);
      add(crystal);
      this.coreCrystal = crystal;
      add(box(0.16, 0.08, 0.16, '#3a2b52', 0, 0.1, 0));
    } else if (room.kind === 'den' || room.guardian > 0) {
      const body = new Mesh(
        new SphereGeometry(0.07, 8, 6),
        new MeshBasicMaterial({ color: '#a44a3a' }),
      );
      body.position.set(0, 0.13, 0);
      add(body);
      add(box(0.03, 0.03, 0.03, '#ffe45e', -0.03, 0.16, 0.06));
      add(box(0.03, 0.03, 0.03, '#ffe45e', 0.03, 0.16, 0.06));
    } else if (room.kind === 'trap' || room.teeth > 0) {
      for (const dx of [-0.07, 0, 0.07]) {
        const spike = new Mesh(
          new ConeGeometry(0.025, 0.12, 5),
          new MeshBasicMaterial({ color: '#d8d2c4' }),
        );
        spike.position.set(dx, 0.12, 0);
        add(spike);
      }
    } else if (room.kind === 'vault') {
      add(box(0.14, 0.09, 0.1, '#8a5a1e', 0, 0.11, 0));
      add(box(0.15, 0.03, 0.11, '#ffd166', 0, 0.17, 0));
    } else if (room.kind === 'fungal') {
      for (const [dx, dz, h] of [
        [-0.06, 0.02, 0.14],
        [0.05, -0.03, 0.2],
        [0.01, 0.07, 0.1],
      ] as const) {
        const stem = new Mesh(
          new CylinderGeometry(0.018, 0.024, h, 6),
          new MeshBasicMaterial({ color: '#d8e8c8' }),
        );
        stem.position.set(dx, 0.07 + h / 2, dz);
        add(stem);
        const cap = new Mesh(
          new ConeGeometry(0.055, 0.06, 7),
          new MeshBasicMaterial({ color: '#6abe30' }),
        );
        cap.position.set(dx, 0.1 + h, dz);
        add(cap);
      }
    } else if (room.kind === 'shrine') {
      add(box(0.05, 0.2, 0.05, '#cfd8dc', 0, 0.16, 0));
      add(box(0.14, 0.04, 0.04, '#cfd8dc', 0, 0.22, 0));
    } else if (room.kind === 'library') {
      add(box(0.16, 0.18, 0.04, '#7a4a2e', 0, 0.15, -0.06));
      add(box(0.03, 0.12, 0.03, '#e07a5f', -0.05, 0.14, -0.03));
      add(box(0.03, 0.12, 0.03, '#81b29a', 0, 0.14, -0.03));
      add(box(0.03, 0.12, 0.03, '#f2cc8f', 0.05, 0.14, -0.03));
    } else if (room.kind === 'gate') {
      for (const dx of [-0.08, -0.03, 0.03, 0.08])
        add(box(0.018, 0.24, 0.018, '#9aa5b1', dx, 0.18, 0));
      add(box(0.22, 0.03, 0.03, '#9aa5b1', 0, 0.3, 0));
    }
    if (room.mutation) {
      const orb = new Mesh(
        new SphereGeometry(0.035, 8, 6),
        new MeshBasicMaterial({ color: MUTATION_COLORS[room.mutation] }),
      );
      orb.position.set(0.09, 0.26, 0.07);
      add(orb);
    }
  }

  private buildParty(state: DioramaState): void {
    if (!state.party || state.phase !== 'raid') return;
    const cell = state.raidPath[state.party.step] ?? state.raidPath[0];
    if (!cell) return;
    const pos = cellPos(cell.x, cell.y);
    state.party.members.forEach((member, i) => {
      const token = new Group();
      const offsetX = ((i % 3) - 1) * 0.07;
      const offsetZ = (Math.floor(i / 3) - 0.5) * 0.09;
      token.position.set(pos.x + offsetX, 0.07, pos.z + offsetZ);
      const body = new Mesh(
        new CylinderGeometry(0.028, 0.036, 0.11, 7),
        new MeshBasicMaterial({
          color: !member.alive
            ? '#555555'
            : poisoningStage(member) === 'critical'
              ? '#7be04a'
              : poisoningStage(member) === 'poisoned'
                ? '#a8c256'
                : poisoningStage(member) === 'sick'
                  ? '#c9c27a'
                  : member.color,
        }),
      );
      body.position.y = 0.055;
      if (!member.alive) body.rotation.z = Math.PI / 2;
      token.add(body);
      const head = new Mesh(
        new SphereGeometry(0.026, 8, 6),
        new MeshBasicMaterial({ color: member.alive ? '#e8c39e' : '#666666' }),
      );
      head.position.y = 0.14;
      token.add(head);
      if (member.alive) {
        const hpFraction = Math.max(0, member.hp / member.maxHp);
        token.add(box(0.07, 0.012, 0.012, '#332222', 0, 0.19, 0));
        token.add(
          box(
            0.07 * hpFraction,
            0.014,
            0.014,
            hpFraction > 0.4 ? '#7be0a3' : '#ff5e5e',
            -0.035 + 0.035 * hpFraction,
            0.19,
            0,
          ),
        );
      }
      this.dynamic.add(token);
      this.partyTokens.set(member.name, token);
      this.partyTargets.set(member.name, token.position.clone());
    });
  }

  private buildVillage(state: DioramaState): void {
    const stage = villageStage(state);
    const village = new Group();
    const houses = 2 + stage * 2;
    for (let i = 0; i < houses; i++) {
      const angle = Math.PI * (0.72 + i * 0.11);
      const radius = 1.02;
      const x = Math.cos(angle) * radius;
      const z = Math.sin(angle) * radius * 0.72 - 0.18;
      const house = new Group();
      house.position.set(x, 0, z);
      house.add(box(0.13, 0.1, 0.11, i % 2 ? '#8a6d4e' : '#a4835e', 0, 0.05, 0));
      const roof = new Mesh(
        new ConeGeometry(0.11, 0.08, 4),
        new MeshBasicMaterial({ color: '#7a3b2e' }),
      );
      roof.position.y = 0.14;
      roof.rotation.y = Math.PI / 4;
      house.add(roof);
      house.add(box(0.025, 0.025, 0.01, '#ffe9a3', 0.03, 0.06, 0.06));
      village.add(house);
    }
    if (stage >= 3) {
      const hall = new Group();
      hall.position.set(-0.95, 0, -0.62);
      hall.add(box(0.24, 0.18, 0.16, '#6e6257', 0, 0.09, 0));
      const roof = new Mesh(
        new ConeGeometry(0.2, 0.12, 4),
        new MeshBasicMaterial({ color: '#3d5a80' }),
      );
      roof.position.y = 0.24;
      roof.rotation.y = Math.PI / 4;
      hall.add(roof);
      const sign = this.label('GUILD', 0.04, 0.3, '#9ad6ff');
      sign.position.set(0, 0.36, 0);
      hall.add(sign);
      village.add(hall);
    }
    // Graveyard: a stone per name, names on the table edge.
    state.graveyard.slice(-12).forEach((_, i) => {
      const x = 0.82 + (i % 4) * 0.11;
      const z = 0.42 + Math.floor(i / 4) * 0.12;
      village.add(box(0.055, 0.1, 0.02, '#8d99ae', x, 0.05, z));
    });
    if (state.graveyard.length > 0) {
      const names = this.label(
        `† ${state.graveyard.slice(-4).join(' · ')}${state.graveyard.length > 4 ? ` (+${state.graveyard.length - 4})` : ''}`,
        0.04,
        0.85,
        '#b8c0cc',
      );
      names.position.set(0.98, 0.3, 0.55);
      village.add(names);
    }
    this.dynamic.add(village);
  }

  private cardMesh(title: string, body: string, color: string, selected: boolean): Group {
    const card = new Group();
    const plane = new Mesh(
      new PlaneGeometry(0.17, 0.24),
      new MeshBasicMaterial({ color: selected ? '#f7e8b0' : '#e8dcc0' }),
    );
    card.add(plane);
    card.add(box(0.17, 0.035, 0.006, color, 0, 0.1, 0.004));
    const text = this.label(`${title}\n${body}`, 0.032, 0.24, '#241e33');
    text.position.set(0, -0.01, 0.03);
    card.add(text);
    return card;
  }

  private buildCards(state: DioramaState): void {
    if (state.phase !== 'build' && state.phase !== 'raid') return;
    const count = state.hand.length;
    state.hand.forEach((cardId, i) => {
      const def = CARD_DEFS[cardId];
      if (!def) return;
      const selected = state.selectedCard === i;
      const card = this.cardMesh(
        `${def.name} · ${def.cost}✦`,
        def.text,
        def.kind === 'room' ? '#5e548e' : def.kind === 'mutation' ? '#a44a3a' : '#3f7a4e',
        selected,
      );
      card.position.set((i - (count - 1) / 2) * 0.2, selected ? 0.22 : 0.13, 0.86);
      card.rotation.x = -0.42;
      this.dynamic.add(card);
      this.makeClickable(card, () => this.onAction({ type: 'card', index: i }));
    });
  }

  private buildControls(state: DioramaState): void {
    if (state.phase === 'build') {
      const bell = new Group();
      bell.position.set(0.98, 0.12, 0.78);
      const dome = new Mesh(
        new SphereGeometry(0.09, 10, 7),
        new MeshBasicMaterial({ color: previewPath(state).length > 0 ? '#ffd166' : '#6e6257' }),
      );
      dome.scale.y = 0.75;
      bell.add(dome);
      bell.add(box(0.2, 0.03, 0.2, '#3a2b1e', 0, -0.06, 0));
      const bellLabel = this.label(`🔔 RING\nRaid ${state.raidNumber}`, 0.045, 0.34, '#ffe9a3');
      bellLabel.position.set(0, 0.2, 0);
      bell.add(bellLabel);
      this.dynamic.add(bell);
      this.makeClickable(bell, () => this.onAction({ type: 'bell' }));

      const deck = new Group();
      deck.position.set(-0.98, 0.1, 0.78);
      deck.add(box(0.17, 0.05, 0.24, '#5e548e', 0, 0, 0));
      const deckLabel = this.label(`DELVE 5✦\n${state.deck.length} cards`, 0.045, 0.34, '#cfc4ff');
      deckLabel.position.set(0, 0.18, 0);
      deck.add(deckLabel);
      this.dynamic.add(deck);
      this.makeClickable(deck, () => this.onAction({ type: 'delve' }));
      // Always-something-to-do table tokens: craft, reroll, lure, tourists.
      const tokens: Array<[string, SceneAction, string]> = [
        ['CRAFT 2✦\nmerge 2 cards', { type: 'craft' }, '#cfc4ff'],
        ['REROLL 4✦\nnew hand', { type: 'reroll' }, '#cfc4ff'],
        [
          `LURE: ${LURE_DEFS[state.lure].name}\nclick to cycle`,
          {
            type: 'lure',
            lure: (['none', 'gold', 'glory', 'mercy'] as LureId[])[
              (['none', 'gold', 'glory', 'mercy'].indexOf(state.lure) + 1) % 4
            ] as LureId,
          },
          '#ffe9a3',
        ],
        [
          state.tourists
            ? `TOURISTS ${state.tourists.count}\ncleansing…`
            : `TOURISTS\nrep +10, safe cleanse`,
          { type: 'tourists' },
          '#bdefff',
        ],
      ];
      tokens.forEach(([text, action, color], i) => {
        const token = new Group();
        token.position.set(-0.98 + i * 0.0, 0.12, 0.34 - i * 0.3);
        token.position.x = i % 2 === 0 ? -1.08 : 1.08;
        token.position.z = 0.42 - Math.floor(i / 2) * 0.42;
        const disc = new Mesh(
          new CylinderGeometry(0.1, 0.1, 0.03, 18),
          new MeshBasicMaterial({ color: '#3f4a6e' }),
        );
        token.add(disc);
        const label = this.label(text, 0.038, 0.44, color);
        label.position.set(0, 0.15, 0);
        token.add(label);
        this.dynamic.add(token);
        this.makeClickable(token, () => this.onAction(action));
      });
      const scout = this.label(
        `SCOUT raid ${state.raidNumber}: ${state.nextParty.size} visitors · strength ~${state.nextParty.totalStrength} · ${state.nextParty.trait}${state.nextParty.boss ? ' · BOSS' : ''}\nRequest: ${state.request.text}${state.request.done ? ' ✓' : ''}`,
        0.042,
        1.5,
        '#bdefff',
      );
      scout.position.set(0, 0.5, -0.72);
      this.dynamic.add(scout);
    }
    if (state.phase === 'raid') {
      const craft = new Group();
      craft.position.set(-1.08, 0.12, 0.42);
      craft.add(
        new Mesh(
          new CylinderGeometry(0.1, 0.1, 0.03, 18),
          new MeshBasicMaterial({ color: '#3f4a6e' }),
        ),
      );
      const craftLabel = this.label('CRAFT 2✦\nmerge 2 cards', 0.038, 0.44, '#cfc4ff');
      craftLabel.position.set(0, 0.15, 0);
      craft.add(craftLabel);
      this.dynamic.add(craft);
      this.makeClickable(craft, () => this.onAction({ type: 'craft' }));
    }
    if (state.phase === 'raid') {
      (Object.keys(POWER_DEFS) as PowerId[]).forEach((power, i) => {
        const def = POWER_DEFS[power];
        const cooldown = state.powers[power];
        const token = new Group();
        token.position.set((i - 1.5) * 0.32, 0.14, 0.86);
        const disc = new Mesh(
          new CylinderGeometry(0.11, 0.11, 0.03, 18),
          new MeshBasicMaterial({ color: cooldown > 0 ? '#4a4458' : '#8a3b5e' }),
        );
        token.add(disc);
        const text = this.label(
          cooldown > 0 ? `${def.name}\n${cooldown} turns` : `${def.name}\n${def.text}`,
          0.04,
          0.42,
          cooldown > 0 ? '#9a93ad' : '#ffd6e8',
        );
        text.position.set(0, 0.16, 0);
        token.add(text);
        this.dynamic.add(token);
        this.makeClickable(token, () => this.onAction({ type: 'power', power }));
      });
    }
    if (state.phase === 'choice' && state.choice) {
      const card = this.label(
        `${state.choice.title}\n${state.choice.body}\n${state.choice.speaker}`,
        0.042,
        1.25,
        '#f2ead8',
      );
      card.position.set(0, 0.52, 0.72);
      this.dynamic.add(card);
      const options: Array<[ChoiceId, string, string]> = [
        ['feed', '🍖 FEED', 'Mana now.\nVillage fears you.'],
        ['spare', '🕊 SPARE', 'Reputation up.\nCore mends.'],
        ['bargain', '⚖ BARGAIN', 'Tolls and tribute.\nGuild approves.'],
      ];
      options.forEach(([choice, title, body], i) => {
        const option = this.cardMesh(title, body, '#8a3b5e', false);
        option.position.set((i - 1) * 0.34, 0.15, 0.86);
        option.rotation.x = -0.42;
        this.dynamic.add(option);
        this.makeClickable(option, () => this.onAction({ type: 'choice', choice }));
      });
    }
    if (state.phase === 'gameover') {
      const over = this.label(
        'THE CORE IS CRACKED OPEN\nStart a new dungeon below.',
        0.06,
        1.2,
        '#ffb3a3',
      );
      over.position.set(0, 0.55, 0.4);
      this.dynamic.add(over);
    }
  }

  private buildSubtitle(state: DioramaState, subtitle: string): void {
    const header = this.label(
      `✦ ${state.mana.toFixed(0)} cleansed · raw ${state.rawMana.toFixed(0)}   ♥ Core ${state.coreHp}/${state.coreMaxHp}   Raid ${state.raidNumber}   Depth ${state.depth}   Rep ${state.reputation >= 0 ? '+' : ''}${state.reputation}`,
      0.05,
      1.6,
      '#ffe9a3',
    );
    header.position.set(0, 0.62, -0.72);
    this.dynamic.add(header);
    const line = this.label(subtitle || objective(state), 0.048, 1.9, '#f2ead8');
    line.position.set(0, 0.035, 1.02);
    this.dynamic.add(line);
  }

  update(delta: number): void {
    this.elapsed += delta;
    // Pressed-edge clicks (mouse ray and VR ray alike).
    for (const clickable of this.clickables) {
      const pressed = clickable.entity.hasComponent(Pressed);
      if (pressed && !clickable.wasPressed) clickable.onClick();
      clickable.wasPressed = pressed;
      const hovered = clickable.entity.hasComponent(Hovered);
      const target = hovered ? 1.06 : 1;
      clickable.group.scale.setScalar(
        clickable.group.scale.x + (target - clickable.group.scale.x) * Math.min(1, delta * 10),
      );
    }
    this.pollVrRotateZoom(delta);
    this.board.rotation.y += (this.rotationY - this.board.rotation.y) * Math.min(1, delta * 8);
    const scale = this.zoom;
    this.board.scale.setScalar(
      this.board.scale.x + (scale - this.board.scale.x) * Math.min(1, delta * 8),
    );
    if (this.coreCrystal) {
      this.coreCrystal.rotation.y += delta * 1.4;
      this.coreCrystal.position.y = 0.24 + Math.sin(this.elapsed * 2) * 0.015;
    }
    this.pathDots.forEach((dot, i) => {
      const pulse = 1 + Math.sin(this.elapsed * 4 - i * 0.7) * 0.35;
      dot.scale.setScalar(pulse);
    });
    for (const [name, token] of this.partyTokens) {
      const target = this.partyTargets.get(name);
      if (target) token.position.lerp(target, Math.min(1, delta * 5));
      token.position.y = 0.07 + Math.abs(Math.sin(this.elapsed * 6 + name.length)) * 0.012;
    }
  }

  /** Grip held + stick: rotate/scale the diorama. No locomotion, ever. */
  private pollVrRotateZoom(delta: number): void {
    if (!this.immersive()) return;
    try {
      const input = (
        this.world as unknown as {
          input?: {
            xr?: {
              gamepads?: Record<
                string,
                | {
                    getButtonPressed?: (id: string) => boolean;
                    getAxesValues?: (id: string) => { x: number; y: number } | number[];
                  }
                | undefined
              >;
            };
          };
        }
      ).input;
      const pads = input?.xr?.gamepads;
      if (!pads) return;
      for (const side of ['left', 'right'] as const) {
        const pad = pads[side];
        if (!pad?.getButtonPressed?.('xr-standard-squeeze')) continue;
        const raw = pad.getAxesValues?.('xr-standard-thumbstick');
        const axes = Array.isArray(raw)
          ? { x: raw[0] ?? 0, y: raw[1] ?? 0 }
          : (raw ?? { x: 0, y: 0 });
        this.rotationY += axes.x * delta * 1.6;
        this.zoom = Math.max(0.7, Math.min(1.6, this.zoom - axes.y * delta * 0.7));
      }
    } catch {
      // No XR input this frame; pointing still works.
    }
  }
}
