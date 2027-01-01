/**
 * Session controller: play modes (Dungeon / Adventurer solo / Raid /
 * Host / Join), boss possession, push-to-talk voice, share links,
 * P2P multiplayer wiring, body cameras + input (desktop/mobile/VR),
 * comfort locomotion enforcement, and barrier clamping. Runs after
 * InWorldControls each frame so body camera / clamp wins.
 *
 * VR entry: spawn inside the Core chamber, facing the Core — no
 * avatar body, controllers/ray only (wisp removed 2027-01-01).
 * Movement is the Rec Room scheme in dungeon and body modes alike:
 * hold A/X arc teleport, off-hand stick walk, dominant stick turn
 * (sideways snap, down = 180°). IWSDK stock locomotion is disabled
 * — this module + InWorldControls own it.
 */
import { Quaternion, Vector3, VisibilityState, type World } from '@iwsdk/core';
import type { AdventurerClassId, AdventurerInput } from '../game/adventurer.js';
import { CLASSES } from '../game/adventurer.js';
import {
  type ComfortSettings,
  locomotionAllowsTeleport,
  locomotionAllowsWalk,
} from '../game/settings.js';
import { raidResultLink, shareLink } from '../game/share.js';
import type { GameEngine, GameState } from '../game/types.js';
import { calendarAt } from '../game/village.js';
import { GuestPeer, HostPeer } from '../net/peer.js';
import {
  applyGuestInput,
  createInputGate,
  type InputGate,
  type NetMessage,
  type SnapshotMessage,
} from '../net/protocol.js';
import type { ModeOverlay } from '../ui/modeOverlay.js';
import {
  FACING_STEP_DEGREES,
  facingStep,
  findArcLanding,
  type LandingResult,
  sampleArc,
  type TeleportSurface,
  teleportButtonGesture,
} from './arcTeleport.js';
import { ArcTeleportVisual, controllerRayPose, pulseHaptics } from './arcTeleportVisual.js';
import { roomCells, roomFloor } from './contract.js';
import type { DungeonScene } from './dungeonScene.js';
import { headObject } from './headPose.js';
import type { InWorldControls } from './inWorldControls.js';
import {
  clampToBounds,
  GUEST_INPUT_HZ,
  locomotionPlan,
  type PlayMode,
  routeHash,
  SEATED_DROP_M,
  SNAPSHOT_HZ,
} from './modes.js';
import { CELL_SIZE } from './scale.js';
import { teleportSurfaces } from './teleportSurfaces.js';
import {
  initialQuickTurnState,
  initialTurnState,
  type QuickTurnState,
  quickTurnStep,
  rotateRigAroundHead,
  type TurnState,
  turnStep,
} from './turning.js';
import { isVoiceSupported, VoiceInput } from './voice.js';
import { hashString } from './voxel.js';

export interface SessionOptions {
  world: World;
  engine: GameEngine;
  scene: DungeonScene;
  controls: InWorldControls;
  overlay: ModeOverlay;
  getSettings: () => ComfortSettings;
  toast: (message: string) => void;
  sessionLog?: import('./sessionLog.js').SessionLog;
}

interface PadState {
  trigger: boolean;
  grip: boolean;
  stickClick: boolean;
  a: boolean;
  b: boolean;
  stickX: number;
  stickY: number;
}

export class Session {
  mode: PlayMode = 'dungeon';
  private readonly opts: SessionOptions;
  private classId: AdventurerClassId = 'fighter';
  private yaw = Math.PI; // adventurer spawns north, faces into dungeon (+z)
  private firstPerson = false;
  private held = new Set<string>();
  private pressQueue = { attack: false, ability: false, interact: false, jump: false };
  private prevTouch = { attack: false, ability: false, interact: false };
  private prevPads: { left: PadState | null; right: PadState | null } = {
    left: null,
    right: null,
  };
  private turnState: TurnState = initialTurnState();
  private quickTurnState: QuickTurnState = initialQuickTurnState();
  private possessed = false;
  private promptShownAt = -1;
  private promptCooldownUntil = 0;
  private elapsed = 0;
  private voice: VoiceInput | null = null;
  private voiceHeld = false;
  /* Raid tracking for result links. */
  private raidStartedAt = 0;
  private raidDungeonName = 'the dungeon';
  private lastAdv: { id: string; name: string; kills: number } | null = null;
  private prevOutcome: string | null = null;
  /* Multiplayer. */
  private host: HostPeer | null = null;
  private guest: GuestPeer | null = null;
  private guestId: string | null = null;
  private guestName = 'Guest';
  private gates = new Map<string, InputGate>();
  private guestLastInputAt = new Map<string, number>();
  private guestNames = new Map<string, string>();
  private snapshotTimer = 0;
  private snapshotTick = 0;
  private inputTimer = 0;
  private inputSeq = 0;
  private lastEventSeen: GameState['recentEvents'][number] | null = null;
  private disposed = false;
  private readonly arcVisual: ArcTeleportVisual;
  private arcAiming = false;
  private arcFacingDeltaDeg = 0;
  private prevDomStickX = 0;
  private pendingTeleport: { x: number; z: number; floor: number } | null = null;
  private lastGuestSnapshot: SnapshotMessage | null = null;
  private readonly tmpVec = new Vector3();
  private readonly tmpQuat = new Quaternion();

  constructor(opts: SessionOptions) {
    this.opts = opts;
    this.arcVisual = new ArcTeleportVisual(opts.world);
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('mousemove', this.onMouseMove);
    window.addEventListener('mousedown', this.onMouseDown);
    document.addEventListener('visibilitychange', this.onVisibility);
    opts.overlay.setMode(this.mode);
    opts.engine.setPlayerPresent(true);
  }

  /* ---------------------------------------------------------------- */
  /* Hash routing / modes                                              */
  /* ---------------------------------------------------------------- */

  /** Apply #raid= / #result= on load. Returns true if it took over. */
  applyHashRoute(hash: string): boolean {
    const route = routeHash(hash);
    if (route.kind === 'result') {
      const r = route.result;
      this.opts.overlay.showBanner(
        '✉ Raid report',
        `${r.adventurerName} raided ${r.dungeonName}: ${r.outcome.replace(/_/g, ' ')} · ${r.kills} kills · ${Math.round(r.timeSec)}s.`,
        {
          primaryLabel: 'Play as the Core',
          onPrimary: () => this.setMode('dungeon'),
        },
      );
      return false; // normal boot continues underneath
    }
    if (route.kind === 'invalid-raid') {
      this.opts.toast('That raid link is damaged — booting your own dungeon instead.');
      return false;
    }
    if (route.kind === 'raid') {
      const loaded = this.opts.engine.loadSharedDungeon(route.dungeon);
      if (!loaded.ok) {
        this.opts.toast(`Raid link refused: ${loaded.message}`);
        return false;
      }
      this.raidDungeonName = route.dungeon.name;
      this.startRaid('raid');
      this.opts.toast(`Raiding ${route.dungeon.name} — the AI Core defends it. Good luck.`);
      return true;
    }
    return false;
  }

  setMode(mode: PlayMode): void {
    const { engine, overlay, toast } = this.opts;
    if (mode === this.mode && mode !== 'adventurer' && mode !== 'raid') {
      overlay.togglePanel(mode === 'host' || mode === 'join' ? true : undefined);
      return;
    }
    // Leaving guest/host tears the peer down cleanly.
    if (this.mode === 'join' && mode !== 'join') this.leaveGuest();
    if (this.mode === 'host' && mode !== 'host') this.stopHost();
    if ((this.mode === 'adventurer' || this.mode === 'raid') && mode === 'dungeon') {
      engine.returnToDungeon();
    }
    this.mode = mode;
    overlay.setMode(mode);
    overlay.hideBanner();
    if (mode === 'dungeon') {
      this.setBody(false);
      overlay.setHud(null);
      overlay.setTouchVisible(false);
      engine.setPlayerPresent(true);
      toast('You are the Core. Build, spawn, bluff. (U for modes)');
    } else if (mode === 'adventurer') {
      this.raidDungeonName = 'your own dungeon';
      this.startRaid('adventurer');
    } else if (mode === 'raid') {
      overlay.togglePanel(true);
      toast('Raid: open a #raid= share link, or enter a challenge seed below.');
      this.setBody(false);
    } else if (mode === 'host') {
      overlay.togglePanel(true);
      this.setBody(false);
      engine.setPlayerPresent(true);
      toast('Hosting: create an offer code, send it to a guest, paste their answer.');
    } else if (mode === 'join') {
      overlay.togglePanel(true);
      toast('Joining: paste the host offer code, then send back your answer code.');
    }
  }

  private startRaid(mode: 'adventurer' | 'raid'): void {
    const { engine, overlay } = this.opts;
    const result = engine.startAdventurerRun(this.classId);
    this.mode = mode;
    overlay.setMode(mode);
    overlay.togglePanel(false);
    const state = engine.getState();
    this.raidStartedAt = state.time;
    this.prevOutcome = 'active';
    this.lastAdv = state.playerAdventurer
      ? {
          id: state.playerAdventurer.id,
          name: state.playerAdventurer.name,
          kills: state.playerAdventurer.kills,
        }
      : null;
    this.yaw = Math.PI;
    this.setBody(true);
    engine.setPlayerPresent(false);
    const adv = state.playerAdventurer;
    if (adv) {
      overlay.feed(
        `⭐ You are ${adv.name} the ${CLASSES[adv.classId].label}, from ${adv.villageName}.`,
      );
    }
    this.opts.toast(result.message);
  }

  setClass(classId: AdventurerClassId): void {
    this.classId = classId;
    this.opts.overlay.setClass(classId);
    this.opts.toast(
      `Class: ${CLASSES[classId].label} — ${CLASSES[classId].ability.label}. Applies to your next raid / guest body.`,
    );
  }

  private setBody(on: boolean): void {
    if (!on) this.cancelBodyArc();
    this.opts.controls.setBodyMode(on);
    this.opts.overlay.setTouchVisible(on);
    if (!on) this.opts.overlay.setHud(null);
  }

  /* ---------------------------------------------------------------- */
  /* Share / challenge                                                 */
  /* ---------------------------------------------------------------- */

  exportShare(): void {
    const shared = this.opts.engine.exportSharedDungeon();
    const base = `${window.location.origin}${window.location.pathname}`;
    const link = shareLink(base, shared);
    this.opts.overlay.setShareLink(link);
    this.opts.toast('Share link ready — anyone opening it raids this dungeon vs the AI Core.');
  }

  raidChallenge(seedText: string, level: number): void {
    const seed = hashString(seedText) >>> 0;
    const loaded = this.opts.engine.loadChallengeDungeon(seed, Math.max(1, Math.min(30, level)));
    if (!loaded.ok) {
      this.opts.toast(loaded.message);
      return;
    }
    this.raidDungeonName = `challenge “${seedText}” lv ${level}`;
    this.startRaid('raid');
  }

  private resultLink(outcome: 'core_destroyed' | 'party_wiped' | 'fled'): string {
    const state = this.opts.engine.getState();
    const adv = this.lastAdv;
    const base = `${window.location.origin}${window.location.pathname}`;
    return raidResultLink(base, {
      dungeonName: this.raidDungeonName,
      outcome,
      kills: adv?.kills ?? state.playerAdventurer?.kills ?? 0,
      timeSec: Math.max(0, state.time - this.raidStartedAt),
      adventurerName: adv?.name ?? state.playerAdventurer?.name ?? 'a nameless delver',
    });
  }

  /* ---------------------------------------------------------------- */
  /* Possession                                                        */
  /* ---------------------------------------------------------------- */

  possessAccept(): void {
    const result = this.opts.engine.startBossPossession();
    this.opts.toast(result.message);
    if (result.ok) {
      this.possessed = true;
      this.opts.overlay.setPossessionPrompt(null);
      this.opts.controls.setVrPromptMode(false);
      this.setBody(true);
      this.opts.engine.setPlayerPresent(false);
    }
  }

  possessDecline(): void {
    const result = this.opts.engine.declineBossPossession();
    this.opts.toast(result.message);
    this.opts.overlay.setPossessionPrompt(null);
    this.opts.controls.setVrPromptMode(false);
    this.promptCooldownUntil = this.elapsed + 5;
  }

  possessRelease(): void {
    const result = this.opts.engine.releaseBossPossession();
    this.opts.toast(result.message);
  }

  /* ---------------------------------------------------------------- */
  /* Voice push-to-talk                                                */
  /* ---------------------------------------------------------------- */

  voiceDown(): void {
    if (this.voiceHeld) return;
    this.voiceHeld = true;
    if (!isVoiceSupported()) {
      this.opts.toast(
        'Voice is not supported in this browser — use the whisper box or SPEAK phrases (6).',
      );
      this.voiceHeld = false;
      return;
    }
    if (!this.voice) this.voice = new VoiceInput();
    const result = this.voice.start(
      (interim) => this.opts.overlay.setVoiceInterim(interim || 'listening…'),
      (transcript) => {
        this.opts.overlay.setVoiceInterim(null);
        if (!transcript) return;
        this.opts.toast(`You whisper: “${transcript}”`);
        void this.opts.engine.submitPlayerInput(transcript).then((res) => {
          if (res.message) this.opts.toast(res.message);
        });
      },
      (error) => {
        this.opts.overlay.setVoiceInterim(null);
        this.opts.toast(
          error.kind === 'not-allowed'
            ? 'Microphone denied — voice stays off. The whisper box still works.'
            : error.kind === 'no-speech'
              ? 'The dungeon heard only silence.'
              : 'The dungeon could not hear that.',
        );
      },
    );
    if (result.ok) this.opts.overlay.setVoiceInterim('listening…');
    else if (result.error.kind === 'unsupported') {
      this.opts.toast('Voice is not supported in this browser — use the whisper box.');
      this.voiceHeld = false;
    }
  }

  voiceUp(): void {
    if (!this.voiceHeld) return;
    this.voiceHeld = false;
    this.voice?.stop(); // pending transcription still submits
  }

  /** VOICE tool / F: tap-toggle around the same recognizer. */
  voiceToggle(): void {
    if (this.voice?.isListening) this.voiceUp();
    else this.voiceDown();
  }

  /* ---------------------------------------------------------------- */
  /* Multiplayer host                                                  */
  /* ---------------------------------------------------------------- */

  async hostCreate(): Promise<void> {
    if (!this.host) {
      this.host = new HostPeer();
      this.host.onGuestMessage = (guestId, msg) => this.onHostMessage(guestId, msg);
      this.host.onGuestStateChange = (guestId, state) => {
        this.opts.overlay.feed(`🎮 guest ${state}`);
        if (state === 'closed' || state === 'failed' || state === 'disconnected') {
          this.dropGuest(guestId);
        }
      };
      this.host.onInvalidMessage = () =>
        this.opts.overlay.feed('⚠ dropped a malformed guest message');
    }
    const result = await this.host.createOfferCode();
    if (!result.ok) {
      this.opts.toast(`Hosting failed: ${result.error}`);
      return;
    }
    this.opts.overlay.setHostCode(result.value.code);
    this.opts.toast('Offer code ready — send it to your guest, then paste their answer.');
  }

  async hostAccept(code: string): Promise<void> {
    if (!this.host) {
      this.opts.toast('Create an offer code first.');
      return;
    }
    if (!code) {
      this.opts.toast('Paste the guest answer code first.');
      return;
    }
    const result = await this.host.acceptAnswerCode(code);
    this.opts.toast(
      result.ok
        ? 'Answer accepted — connecting… (no relay: strict NATs may fail)'
        : `Answer refused: ${result.error}`,
    );
  }

  private stopHost(): void {
    if (!this.host) return;
    for (const guestId of this.host.guestIds()) this.dropGuest(guestId);
    this.host.close();
    this.host = null;
  }

  private dropGuest(guestId: string): void {
    this.opts.engine.removeGuest(guestId);
    this.gates.delete(guestId);
    this.guestLastInputAt.delete(guestId);
    const name = this.guestNames.get(guestId);
    if (name) this.opts.overlay.feed(`🎮 ${name} left the dungeon.`);
    this.guestNames.delete(guestId);
  }

  private onHostMessage(guestId: string, msg: NetMessage): void {
    const { engine, overlay } = this.opts;
    switch (msg.type) {
      case 'hello': {
        const classId = (Object.keys(CLASSES) as AdventurerClassId[]).includes(
          msg.classId as AdventurerClassId,
        )
          ? (msg.classId as AdventurerClassId)
          : 'fighter';
        const name = msg.name.slice(0, 32) || 'Guest';
        engine.addGuestAdventurer(guestId, name, classId);
        this.guestNames.set(guestId, name);
        this.gates.set(guestId, createInputGate());
        const state = engine.getState();
        this.host?.sendToGuest(guestId, {
          type: 'welcome',
          guestId,
          dungeonName: state.village.name,
          seed: state.seed >>> 0,
        });
        overlay.feed(`🎮 ${name} the ${CLASSES[classId].label} entered from the village!`);
        this.opts.toast(`${name} is raiding your dungeon — defend the Core!`);
        break;
      }
      case 'input': {
        const gate = this.gates.get(guestId) ?? createInputGate();
        const applied = applyGuestInput(gate, msg, performance.now(), guestId);
        this.gates.set(guestId, applied.gate);
        if (!applied.accepted || !applied.input) return;
        const now = performance.now();
        const last = this.guestLastInputAt.get(guestId) ?? now - 50;
        const dt = Math.min(0.12, Math.max(0.005, (now - last) / 1000));
        this.guestLastInputAt.set(guestId, now);
        engine.guestInput(
          guestId,
          {
            moveX: applied.input.moveX,
            moveZ: applied.input.moveZ,
            attack: applied.input.attack,
            ability: applied.input.ability,
            interact: applied.input.interact,
            jump: false,
            teleport: applied.input.teleport,
          },
          dt,
        );
        break;
      }
      case 'chat': {
        const from = this.guestNames.get(guestId) ?? 'Guest';
        overlay.feed(`💬 ${from}: ${msg.text}`);
        this.host?.broadcast({ type: 'chat', from, text: msg.text });
        break;
      }
      case 'ping':
        this.host?.sendToGuest(guestId, { type: 'pong', t: msg.t });
        break;
      case 'bye':
        this.dropGuest(guestId);
        break;
      default:
        break;
    }
  }

  private buildSnapshot(): SnapshotMessage {
    const state = this.opts.engine.getState();
    const calendar = calendarAt(state.time);
    return {
      type: 'snapshot',
      tick: ++this.snapshotTick,
      time: state.time,
      rooms: state.rooms.map((room) => {
        const cells = roomCells(room);
        const xs = cells.map((c) => c.x);
        const zs = cells.map((c) => c.z);
        const minX = Math.min(...xs);
        const minZ = Math.min(...zs);
        return {
          id: room.id,
          kind: room.kind,
          floor: roomFloor(room),
          x: minX,
          z: minZ,
          w: Math.max(...xs) - minX + 1,
          d: Math.max(...zs) - minZ + 1,
        };
      }),
      monsters: state.monsters
        .filter((m) => m.alive)
        .map((m) => ({
          id: m.id,
          kind: m.species,
          x: m.pos.x * CELL_SIZE,
          y: 0,
          z: m.pos.z * CELL_SIZE,
          floor: m.floor ?? 0,
          hp: m.hp,
          maxHp: m.maxHp,
          state: m.boss || m.isFloorBoss ? 'boss' : 'idle',
        })),
      intruders: state.intruders
        .filter((i) => i.alive)
        .map((i) => ({
          id: i.isGuest && i.guestId ? i.guestId : i.id,
          name: i.name,
          classId: i.guestClassId ?? i.role,
          x: i.pos.x * CELL_SIZE,
          y: 0,
          z: i.pos.z * CELL_SIZE,
          floor: i.floor ?? 0,
          hp: i.hp,
          maxHp: i.maxHp,
          guest: i.isGuest === true,
        })),
      coreHp: state.coreHp,
      coreMaxHp: state.coreMaxHp,
      terrain: state.terrain.cells
        .filter((c) => c.kind !== 'none')
        .map((c) => ({ x: c.x, z: c.z, floor: c.floor, kind: c.kind })),
      village: {
        stage: String(state.village.stage),
        season: calendar.season,
        phase: calendar.phase,
      },
    };
  }

  /* ---------------------------------------------------------------- */
  /* Multiplayer guest                                                 */
  /* ---------------------------------------------------------------- */

  async joinOffer(code: string): Promise<void> {
    if (!code) {
      this.opts.toast('Paste the host offer code first.');
      return;
    }
    this.leaveGuest();
    this.guest = new GuestPeer();
    this.guest.onMessage = (msg) => this.onGuestMessage(msg);
    this.guest.onSnapshot = (snapshot) => {
      this.lastGuestSnapshot = snapshot;
      this.opts.scene.setGuestSnapshot(snapshot);
    };
    this.guest.onReady = () => {
      this.guest?.sendMessage({
        type: 'hello',
        name: this.guestName,
        role: 'guest-adventurer',
        classId: this.classId,
      });
      this.opts.overlay.feed('🎮 connected — saying hello…');
    };
    this.guest.onStateChange = (state) => {
      this.opts.overlay.feed(`🎮 link ${state}`);
      if (state === 'failed') {
        this.opts.toast(
          'Connection failed. No relay (no TURN): strict NAT/firewall can block P2P — try another network.',
        );
      }
      if (state === 'closed' && this.mode === 'join') {
        this.opts.scene.setGuestSnapshot(null);
        this.setBody(false);
      }
    };
    this.guest.onInvalidMessage = () =>
      this.opts.overlay.feed('⚠ dropped a malformed host message');
    const result = await this.guest.acceptOfferCode(code);
    if (!result.ok) {
      this.opts.toast(`Offer refused: ${result.error}`);
      return;
    }
    this.opts.overlay.setJoinAnswer(result.value.code);
    this.opts.toast('Answer code ready — send it back to the host.');
  }

  private leaveGuest(): void {
    if (this.guest) {
      this.guest.sendMessage({ type: 'bye', reason: 'leaving' });
      this.guest.close();
      this.guest = null;
    }
    this.guestId = null;
    this.lastGuestSnapshot = null;
    this.cancelBodyArc();
    this.opts.scene.setGuestSnapshot(null);
  }

  private onGuestMessage(msg: NetMessage): void {
    const { overlay } = this.opts;
    switch (msg.type) {
      case 'welcome':
        this.guestId = msg.guestId;
        this.mode = 'join';
        overlay.setMode('join');
        overlay.togglePanel(false);
        this.setBody(true);
        this.yaw = Math.PI;
        this.opts.engine.setPlayerPresent(false);
        overlay.feed(`🏘 Welcome to ${msg.dungeonName}. Raid the Core!`);
        this.opts.toast(
          'You are in — VR: hold A/X to aim the blink arc, release to move. Trigger attacks the Core.',
        );
        break;
      case 'chat':
        overlay.feed(`💬 ${msg.from}: ${msg.text}`);
        break;
      case 'event':
        overlay.feed(`✦ ${msg.text}`);
        break;
      case 'bye':
        overlay.feed('🎮 host ended the session.');
        this.leaveGuest();
        this.setMode('dungeon');
        break;
      default:
        break;
    }
  }

  sendChat(text: string): void {
    if (this.mode === 'host' && this.host) {
      this.opts.overlay.feed(`💬 Core: ${text}`);
      this.host.broadcast({ type: 'chat', from: 'the Core', text });
    } else if (this.mode === 'join' && this.guest) {
      this.guest.sendMessage({ type: 'chat', from: this.guestName, text });
    } else {
      this.opts.toast('Chat needs multiplayer: host or join first (U).');
    }
  }

  /* ---------------------------------------------------------------- */
  /* Input: keyboard / mouse                                           */
  /* ---------------------------------------------------------------- */

  private bodyActive(): boolean {
    return (
      this.possessed ||
      ((this.mode === 'adventurer' || this.mode === 'raid' || this.mode === 'join') &&
        this.opts.controls.inBodyMode)
    );
  }

  private onKeyDown = (event: KeyboardEvent): void => {
    const target = event.target as HTMLElement | null;
    if (
      target &&
      (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)
    ) {
      return;
    }
    if (!this.bodyActive()) return;
    const code = event.code;
    if (
      ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(
        code,
      )
    ) {
      this.held.add(code);
      event.preventDefault();
      return;
    }
    if (event.repeat) return;
    switch (code) {
      case 'KeyJ':
        this.pressQueue.attack = true;
        break;
      case 'KeyF':
      case 'KeyK':
        this.pressQueue.ability = true;
        break;
      case 'KeyE':
        this.pressQueue.interact = true;
        break;
      case 'Space':
        this.pressQueue.jump = true;
        event.preventDefault();
        break;
      case 'KeyC':
        if (!this.possessed) {
          this.firstPerson = !this.firstPerson;
          this.opts.toast(this.firstPerson ? 'First person.' : 'Third person.');
        }
        break;
      case 'KeyX':
        if (this.possessed) this.possessRelease();
        break;
      case 'Escape':
        this.exitBody();
        break;
      default:
        break;
    }
  };

  private onKeyUp = (event: KeyboardEvent): void => {
    this.held.delete(event.code);
  };

  private onMouseMove = (event: MouseEvent): void => {
    if (!this.bodyActive()) return;
    if (this.opts.world.visibilityState.peek() !== VisibilityState.NonImmersive) return;
    this.yaw -= event.movementX * 0.0042;
  };

  private onMouseDown = (event: MouseEvent): void => {
    if (!this.bodyActive()) return;
    const target = event.target as HTMLElement | null;
    if (target?.closest('.dg-mode, .dg-panel, .dg-banner, .dg-hud')) return;
    if (event.button === 0) this.pressQueue.attack = true;
    if (event.button === 2) this.pressQueue.ability = true;
  };

  private onVisibility = (): void => {
    const present =
      !document.hidden && (this.mode === 'dungeon' || this.mode === 'host') && !this.possessed;
    this.opts.engine.setPlayerPresent(present);
  };

  exitBody(): void {
    if (this.possessed) {
      this.possessRelease();
      return;
    }
    if (this.mode === 'join') {
      this.leaveGuest();
      this.setMode('dungeon');
      return;
    }
    if (this.mode === 'adventurer' || this.mode === 'raid') {
      const link = this.resultLink('fled');
      const adv = this.lastAdv;
      this.opts.engine.returnToDungeon();
      this.setMode('dungeon');
      this.opts.overlay.showBanner(
        '🏃 You fled',
        `${adv?.name ?? 'The delver'} slips back to the village, alive and wiser.`,
        { resultLink: link },
      );
    }
  }

  respawn(): void {
    const result = this.opts.engine.respawnAdventurer();
    const state = this.opts.engine.getState();
    this.raidStartedAt = state.time;
    this.prevOutcome = 'active';
    this.lastAdv = state.playerAdventurer
      ? {
          id: state.playerAdventurer.id,
          name: state.playerAdventurer.name,
          kills: state.playerAdventurer.kills,
        }
      : null;
    this.setBody(true);
    this.opts.toast(result.message);
  }

  /* ---------------------------------------------------------------- */
  /* VR pads                                                           */
  /* ---------------------------------------------------------------- */

  private readPads(): { left: PadState | null; right: PadState | null } {
    try {
      const input = (
        this.opts.world as unknown as {
          input?: {
            xr?: {
              gamepads?: Record<
                string,
                | {
                    getButtonPressed?: (id: string) => boolean;
                    getButtonDown?: (id: string) => boolean;
                    getAxesValues?: (id: string) => { x: number; y: number } | number[];
                  }
                | undefined
              >;
            };
          };
        }
      ).input;
      const pads = input?.xr?.gamepads;
      if (!pads) return { left: null, right: null };
      const read = (side: 'left' | 'right'): PadState | null => {
        const pad = pads[side];
        if (!pad) return null;
        const pressed = (ids: string[]): boolean =>
          ids.some((id) => {
            try {
              return pad.getButtonPressed?.(id) === true;
            } catch {
              return false;
            }
          });
        let stickX = 0;
        let stickY = 0;
        try {
          const raw = pad.getAxesValues?.('xr-standard-thumbstick');
          if (Array.isArray(raw)) {
            stickX = raw[0] ?? 0;
            stickY = raw[1] ?? 0;
          } else if (raw) {
            stickX = raw.x ?? 0;
            stickY = raw.y ?? 0;
          }
        } catch {
          stickX = 0;
          stickY = 0;
        }
        return {
          trigger: pressed(['xr-standard-trigger']),
          grip: pressed(['xr-standard-squeeze']),
          stickClick: pressed(['xr-standard-thumbstick']),
          a: pressed([side === 'right' ? 'a-button' : 'x-button']),
          b: pressed([side === 'right' ? 'b-button' : 'y-button']),
          stickX,
          stickY,
        };
      };
      return { left: read('left'), right: read('right') };
    } catch {
      return { left: null, right: null };
    }
  }

  private headPose(): { pos: Vector3; yaw: number } | null {
    const head = headObject(this.opts.world);
    if (!head) return null;
    head.getWorldPosition(this.tmpVec);
    head.getWorldQuaternion(this.tmpQuat);
    const forward = new Vector3(0, 0, -1).applyQuaternion(this.tmpQuat);
    return { pos: this.tmpVec.clone(), yaw: Math.atan2(-forward.x, -forward.z) + Math.PI };
  }

  /** Call on entering VR: spawn inside the Core chamber, facing it. */
  onEnterVr(): void {
    const { engine, scene, world, toast } = this.opts;
    const settings = this.opts.getSettings();
    const plan = locomotionPlan(settings);
    if (this.mode === 'dungeon' || this.mode === 'host') {
      const anchor = scene.coreRoomAnchor;
      const mount = scene.coreMount;
      const fx = mount?.facingX ?? 0;
      const fz = mount?.facingZ ?? 1;
      // Stand inside the chamber in front of the wall-mounted Core,
      // facing it (mount facing points into the room, toward us).
      world.player.position.set(
        anchor.x + fx * 3.4,
        anchor.y + (settings.seated ? -SEATED_DROP_M : 0),
        anchor.z + fz * 3.4,
      );
      const player = world.player as unknown as { rotation?: { y: number } };
      if (player.rotation) player.rotation.y = Math.atan2(fx, fz) + Math.PI;
      toast(
        plan.walk && !plan.teleport
          ? 'DIG is on: point at a wall, pull trigger to dig beyond it. Walk: off-hand stick. Turn: dominant stick. Raise your off-hand wrist for the watch; hold its grip for tools.'
          : 'DIG is on: point at a wall, pull trigger to dig beyond it. Move: hold A/X, aim arc, release to blink. Turn: dominant stick. Raise your off-hand wrist for the watch; hold its grip for tools.',
      );
    } else {
      toast(
        plan.walk && !plan.teleport
          ? 'Walk: off-hand stick (click = sprint). Turn: dominant stick, flick down = 180°. Trigger attacks; A/X ability; B/Y interact; dominant stick click jumps.'
          : 'Move: hold A/X, aim the arc, release to blink. Turn: dominant stick, flick down = 180°. Trigger attacks; grip ability; B/Y interact; dominant stick click jumps.',
      );
    }
    engine.setPlayerPresent(this.mode === 'dungeon' || this.mode === 'host');
  }

  private cancelBodyArc(feedback = false): void {
    if (!this.arcAiming) return;
    this.arcAiming = false;
    this.arcFacingDeltaDeg = 0;
    this.arcVisual.hide();
    if (feedback) {
      const side = this.opts.getSettings().leftHanded ? 'left' : 'right';
      pulseHaptics(this.opts.world, side, 0.8, 80);
    }
  }

  /* ---------------------------------------------------------------- */
  /* Per-frame update (after controls)                                 */
  /* ---------------------------------------------------------------- */

  update(delta: number, time: number): void {
    if (this.disposed) return;
    this.elapsed = time;
    const dt = Math.min(Math.max(delta, 0), 0.1);
    const { engine, controls, overlay, world } = this.opts;
    const state = engine.getState();
    const immersive = world.visibilityState.peek() !== VisibilityState.NonImmersive;
    const pads = immersive ? this.readPads() : { left: null, right: null };
    const settings = this.opts.getSettings();
    const plan = locomotionPlan(settings);

    /* Possession lifecycle + prompt. */
    const possessionActive = state.possession?.active === true;
    if (possessionActive && !this.possessed) {
      this.possessed = true;
      this.setBody(true);
    }
    if (!possessionActive && this.possessed) {
      this.possessed = false;
      this.setBody(false);
      engine.setPlayerPresent(this.mode === 'dungeon' || this.mode === 'host');
      const reason = state.possession?.endReason;
      overlay.showBanner(
        '👑 Possession ends',
        reason === 'boss_dead'
          ? 'The boss falls. The party is free — and furious.'
          : reason === 'party_dead'
            ? 'The party is wiped. The boss bows to the Core.'
            : reason === 'timeout'
              ? 'The boss shakes you off (idle too long).'
              : 'You release the boss. The seals dissolve.',
      );
    }
    const promptWanted =
      state.possessionAvailable &&
      !possessionActive &&
      (this.mode === 'dungeon' || this.mode === 'host') &&
      time >= this.promptCooldownUntil;
    if (promptWanted) {
      if (this.promptShownAt < 0) {
        this.promptShownAt = time;
        controls.setVrPromptMode(true);
        overlay.setPossessionPrompt(
          '👑 The boss offers its body — party locked in until boss or party dies. I / VR trigger accepts, X / VR grip declines.',
        );
        this.opts.toast('👑 The boss offers its body. Trigger accepts, grip declines.');
      } else if (time - this.promptShownAt > 25) {
        // Let the prompt rest; it returns if the offer still stands.
        this.promptShownAt = -1;
        this.promptCooldownUntil = time + 20;
        controls.setVrPromptMode(false);
        overlay.setPossessionPrompt(null);
      }
      if (immersive) {
        const accept =
          (pads.right?.trigger && !this.prevPads.right?.trigger) ||
          (pads.left?.trigger && !this.prevPads.left?.trigger) ||
          (pads.right?.a && !this.prevPads.right?.a) ||
          (pads.left?.a && !this.prevPads.left?.a);
        const decline =
          (pads.right?.grip && !this.prevPads.right?.grip) ||
          (pads.left?.grip && !this.prevPads.left?.grip) ||
          (pads.right?.b && !this.prevPads.right?.b) ||
          (pads.left?.b && !this.prevPads.left?.b);
        if (accept) this.possessAccept();
        else if (decline) this.possessDecline();
      }
    } else if (this.promptShownAt >= 0) {
      this.promptShownAt = -1;
      controls.setVrPromptMode(false);
      overlay.setPossessionPrompt(null);
    }

    /* Adventurer outcome transitions. */
    if (this.mode === 'adventurer' || this.mode === 'raid') {
      const adv = state.playerAdventurer;
      if (adv && state.adventurerRun?.outcome === 'active') {
        this.lastAdv = { id: adv.id, name: adv.name, kills: adv.kills };
      }
      const outcome = state.adventurerRun?.outcome ?? null;
      if (outcome !== this.prevOutcome) {
        if (outcome === 'dead') {
          const old = this.lastAdv;
          const link = this.resultLink('party_wiped');
          this.setBody(false);
          overlay.showBanner(
            '💀 You died',
            `${old?.name ?? 'The delver'} falls. The village raises a grave marker — and a successor: ${adv ? `${adv.name} the ${CLASSES[adv.classId].label}` : 'a new delver'} waits at the entrance.`,
            {
              resultLink: link,
              primaryLabel: 'Respawn as successor',
              onPrimary: () => this.respawn(),
              secondaryLabel: 'Return to Core',
              onSecondary: () => this.setMode('dungeon'),
            },
          );
        } else if (outcome === 'victory') {
          const link = this.resultLink('core_destroyed');
          this.setBody(false);
          overlay.showBanner(
            '🏆 Core struck!',
            `${this.lastAdv?.name ?? 'The delver'} wounds the Core and escapes to tell the village. Share the result:`,
            {
              resultLink: link,
              primaryLabel: 'Raid again',
              onPrimary: () => this.startRaid(this.mode === 'raid' ? 'raid' : 'adventurer'),
              secondaryLabel: 'Return to Core',
              onSecondary: () => this.setMode('dungeon'),
            },
          );
        }
        this.prevOutcome = outcome;
      }
    }

    const headObj = headObject(world);
    if (headObj) {
      headObj.getWorldPosition(this.tmpVec);
      headObj.getWorldQuaternion(this.tmpQuat);
      this.arcVisual.update(time, this.tmpVec, this.tmpQuat);
    } else {
      this.arcVisual.update(time, null, null);
    }

    /* Body input + camera. */
    if (this.bodyActive()) {
      this.updateBody(dt, state, pads, immersive, plan.snapTurnDegrees);
    } else {
      this.cancelBodyArc();
      this.enforceLocomotion(immersive);
    }

    /* HUD. */
    if (this.possessed) {
      const boss = state.monsters.find((m) => m.id === state.possession?.bossMonsterId);
      overlay.setHud(
        boss
          ? `👑 Possessing ${boss.name} · HP ${Math.ceil(boss.hp)}/${boss.maxHp} · click/J attack · F ability · X release`
          : '👑 Possessing the boss…',
      );
    } else if ((this.mode === 'adventurer' || this.mode === 'raid') && state.playerAdventurer) {
      const adv = state.playerAdventurer;
      overlay.setHud(
        `⭐ ${adv.name} the ${CLASSES[adv.classId].label} · HP ${Math.ceil(adv.hp)}/${adv.maxHp} · gold ${adv.gold} · kills ${adv.kills} · floor ${adv.floor + 1} · strike the Core! (Esc flee)`,
      );
    } else if (this.mode === 'join') {
      overlay.setHud(
        this.guestId
          ? `🎮 Guest ${CLASSES[this.classId].label} · raid the Core · Esc leaves`
          : '🎮 Joining… paste the offer, send the answer (U).',
      );
    }

    /* Host: snapshot broadcast + event feed relay. */
    if (this.mode === 'host' && this.host) {
      this.snapshotTimer -= dt;
      if (this.snapshotTimer <= 0) {
        this.snapshotTimer = 1 / SNAPSHOT_HZ;
        this.host.broadcast(this.buildSnapshot());
      }
      const events = state.recentEvents;
      let start = 0;
      if (this.lastEventSeen) {
        const idx = events.lastIndexOf(this.lastEventSeen);
        start = idx >= 0 ? idx + 1 : events.length;
      }
      for (let i = start; i < events.length; i++) {
        const event = events[i];
        if (event.message) {
          overlay.feed(`✦ ${event.message}`);
          this.host.broadcast({ type: 'event', kind: event.type, text: event.message });
        }
      }
      if (events.length > 0) this.lastEventSeen = events[events.length - 1];
    }

    this.prevPads = pads;
    this.prevTouch = {
      attack: overlay.touch.attack,
      ability: overlay.touch.ability,
      interact: overlay.touch.interact,
    };
    this.pressQueue = { attack: false, ability: false, interact: false, jump: false };
  }

  /** Body arc context: surfaces + allowed rooms mirroring engine rules. */
  private bodyArcContext(state: GameState): {
    surfaces: TeleportSurface[];
    allowedRoomIds: Set<string>;
    floor: number;
    origin: { x: number; y: number; z: number };
    lockedRoomId: string | null;
  } | null {
    if (this.mode === 'join') {
      const snap = this.lastGuestSnapshot;
      const me = snap?.intruders.find((i) => i.id === this.guestId);
      if (!snap || !me) return null;
      const surfaces: TeleportSurface[] = snap.rooms.map((room) => ({
        kind: room.kind === 'boss_room' ? 'boss' : room.kind === 'stairwell' ? 'stair' : 'room',
        roomId: room.id,
        floor: room.floor,
        y: -room.floor * 7,
        minX: (room.x - 0.5) * CELL_SIZE,
        maxX: (room.x + room.w - 0.5) * CELL_SIZE,
        minZ: (room.z - 0.5) * CELL_SIZE,
        maxZ: (room.z + room.d - 0.5) * CELL_SIZE,
        label: room.kind.replace(/_/g, ' '),
      }));
      const gx = me.x / CELL_SIZE;
      const gz = me.z / CELL_SIZE;
      const current = snap.rooms.find(
        (room) =>
          room.floor === me.floor &&
          gx >= room.x - 0.5 &&
          gx <= room.x + room.w - 0.5 &&
          gz >= room.z - 0.5 &&
          gz <= room.z + room.d - 0.5,
      );
      const allowed = new Set<string>();
      if (current) {
        allowed.add(current.id);
        for (const room of snap.rooms) {
          if (room.floor !== current.floor) continue;
          const touchX =
            Math.abs(room.x - (current.x + current.w)) <= 1 ||
            Math.abs(current.x - (room.x + room.w)) <= 1;
          const overlapZ = room.z < current.z + current.d && current.z < room.z + room.d;
          const touchZ =
            Math.abs(room.z - (current.z + current.d)) <= 1 ||
            Math.abs(current.z - (room.z + room.d)) <= 1;
          const overlapX = room.x < current.x + current.w && current.x < room.x + room.w;
          if ((touchX && overlapZ) || (touchZ && overlapX)) allowed.add(room.id);
        }
      }
      return {
        surfaces,
        allowedRoomIds: allowed,
        floor: me.floor,
        origin: { x: me.x, y: -me.floor * 7, z: me.z },
        lockedRoomId: null,
      };
    }

    let roomId: string | null = null;
    let floor = 0;
    let origin = { x: 0, y: 0, z: 0 };
    let lockedRoomId: string | null = null;
    if (this.possessed) {
      const boss = state.monsters.find((m) => m.id === state.possession?.bossMonsterId);
      if (!boss) return null;
      roomId = state.possession?.roomId ?? boss.roomId;
      lockedRoomId = roomId;
      floor = boss.floor ?? 0;
      origin = { x: boss.pos.x * CELL_SIZE, y: -floor * 7, z: boss.pos.z * CELL_SIZE };
    } else {
      const adv = state.playerAdventurer;
      if (!adv) return null;
      roomId = adv.roomId;
      floor = adv.floor;
      origin = { x: adv.x * CELL_SIZE, y: -floor * 7, z: adv.z * CELL_SIZE };
    }
    const allowed = new Set<string>();
    const current = state.rooms.find((room) => room.id === roomId);
    if (current) {
      allowed.add(current.id);
      const currentCells = roomCells(current);
      for (const room of state.rooms) {
        if (room.status !== 'ready' || roomFloor(room) !== floor) continue;
        const cells = roomCells(room);
        const adjacent = cells.some((cell) =>
          currentCells.some(
            (other) => Math.abs(cell.x - other.x) + Math.abs(cell.z - other.z) === 1,
          ),
        );
        if (adjacent) allowed.add(room.id);
      }
    }
    return {
      surfaces: teleportSurfaces(state),
      allowedRoomIds: allowed,
      floor,
      origin,
      lockedRoomId,
    };
  }

  /** Arc aim for bodies. Returns true while aiming (modal). */
  private updateBodyArc(
    state: GameState,
    dominant: PadState | null,
    nonDominant: PadState | null,
    prevDominant: PadState | null,
  ): boolean {
    const settings = this.opts.getSettings();
    if (!locomotionAllowsTeleport(settings.locomotionMode)) {
      this.cancelBodyArc();
      return false;
    }
    // Hold A/X to aim (Rec Room), dominant stick sideways = facing.
    const aimHeld = dominant?.a === true;
    const stickX = dominant?.stickX ?? 0;
    if (!this.arcAiming) {
      const canStart =
        nonDominant?.grip !== true &&
        dominant?.trigger !== true &&
        teleportButtonGesture(aimHeld, false, false) === 'aiming';
      if (!canStart) {
        this.prevDomStickX = stickX;
        return false;
      }
      this.arcAiming = true;
      this.arcFacingDeltaDeg = 0;
      this.prevDomStickX = stickX;
    }
    if (nonDominant?.grip || (dominant?.b && !prevDominant?.b)) {
      this.cancelBodyArc(true);
      this.opts.toast('Blink cancelled.');
      this.prevDomStickX = stickX;
      return true;
    }
    const step = facingStep(stickX, this.prevDomStickX);
    if (step !== 0) this.arcFacingDeltaDeg += step * FACING_STEP_DEGREES;
    this.prevDomStickX = stickX;

    const context = this.bodyArcContext(state);
    const pose = controllerRayPose(this.opts.world, settings.leftHanded ? 'left' : 'right');
    if (!context || !pose) {
      this.cancelBodyArc();
      return true;
    }
    const points = sampleArc(pose.origin, pose.direction);
    let landing: LandingResult = findArcLanding(points, context.surfaces, {
      bounds: this.opts.scene.worldBounds,
      origin: context.origin,
      lockedRoomId: context.lockedRoomId,
      allowedFloors: [context.floor],
      allowedKinds: ['room', 'boss', 'stair'],
    });
    if (
      landing.valid &&
      landing.surface?.roomId &&
      !context.allowedRoomIds.has(landing.surface.roomId)
    ) {
      landing = {
        ...landing,
        valid: false,
        reason: 'locked-in',
        label: context.lockedRoomId
          ? 'Sealed — boss or party dies first'
          : 'Doors still matter — blink into this room or the next',
      };
    }
    const player = this.opts.world.player as unknown as { rotation?: { y: number } };
    this.arcVisual.show(
      points,
      landing,
      (player.rotation?.y ?? 0) + (this.arcFacingDeltaDeg * Math.PI) / 180,
    );
    this.opts.controls.showDescription(landing.valid ? 'hover' : 'refusal', landing.label);
    const gesture = teleportButtonGesture(aimHeld, false, true);
    if (gesture === 'cancel') {
      this.cancelBodyArc(true);
      this.opts.toast('Blink cancelled.');
      return true;
    }
    if (gesture === 'commit') {
      this.arcAiming = false;
      this.arcVisual.hide();
      if (!landing.valid || !landing.point || !landing.surface) {
        pulseHaptics(this.opts.world, settings.leftHanded ? 'left' : 'right', 0.85, 90);
        this.opts.toast(landing.label);
      } else {
        this.pendingTeleport = {
          x: landing.point.x / CELL_SIZE,
          z: landing.point.z / CELL_SIZE,
          floor: landing.surface.floor,
        };
        this.inputTimer = 0; // guest: send immediately
        this.arcVisual.blink(this.elapsed, settings.reducedFlashing);
        pulseHaptics(this.opts.world, settings.leftHanded ? 'left' : 'right', 0.55, 45);
        if (player.rotation && this.arcFacingDeltaDeg !== 0) {
          player.rotation.y += (this.arcFacingDeltaDeg * Math.PI) / 180;
        }
        this.opts.toast(`Blink — ${landing.surface.label}.`);
      }
      this.arcFacingDeltaDeg = 0;
      return true;
    }
    return true;
  }

  private updateBody(
    dt: number,
    state: GameState,
    pads: { left: PadState | null; right: PadState | null },
    immersive: boolean,
    snapDegrees: number,
  ): void {
    const { engine, scene, overlay, world } = this.opts;
    const settings = this.opts.getSettings();
    const dominant = settings.leftHanded ? pads.left : pads.right;
    const nonDominant = settings.leftHanded ? pads.right : pads.left;
    const prevDominant = settings.leftHanded ? this.prevPads.left : this.prevPads.right;
    const prevNonDominant = settings.leftHanded ? this.prevPads.right : this.prevPads.left;

    // Camera-relative move intent (forward = -z at yaw 0).
    let intentX = 0;
    let intentZ = 0;
    if (this.held.has('KeyW') || this.held.has('ArrowUp')) intentZ -= 1;
    if (this.held.has('KeyS') || this.held.has('ArrowDown')) intentZ += 1;
    if (this.held.has('KeyA')) intentX -= 1;
    if (this.held.has('KeyD')) intentX += 1;
    if (this.held.has('ArrowLeft')) this.yaw += dt * 2.2;
    if (this.held.has('ArrowRight')) this.yaw -= dt * 2.2;
    intentX += overlay.touch.moveX;
    intentZ += overlay.touch.moveZ;
    if (immersive && dominant) {
      const aiming = this.updateBodyArc(state, dominant, nonDominant, prevDominant);
      if (!aiming) {
        // Walking: OFF-hand stick (Rec Room), click held = sprint.
        if (locomotionAllowsWalk(settings.locomotionMode) && nonDominant) {
          const sprint = nonDominant.stickClick ? 1.5 : 1;
          intentX += nonDominant.stickX * sprint;
          intentZ += nonDominant.stickY * sprint;
        }
        // Turning: DOMINANT stick sideways (snap/smooth), flick
        // down = 180° — same scheme as dungeon mode.
        {
          const quick = quickTurnStep(this.quickTurnState, dominant.stickY);
          this.quickTurnState = quick.state;
          const step =
            quick.deltaRad !== 0
              ? { state: this.turnState, deltaRad: quick.deltaRad, snapped: true }
              : turnStep(this.turnState, dominant.stickX, snapDegrees, performance.now(), dt);
          this.turnState = step.state;
          if (step.deltaRad !== 0) {
            const head = headObject(world);
            const tmp = this.tmpVec;
            if (head) head.getWorldPosition(tmp);
            else tmp.copy(world.player.position);
            rotateRigAroundHead(world.player, tmp, step.deltaRad);
            this.yaw += step.deltaRad;
            if (step.snapped) {
              pulseHaptics(world, settings.leftHanded ? 'left' : 'right', 0.3, 25);
              this.opts.sessionLog?.input(
                'turn',
                `${step.deltaRad < 0 ? 'right' : 'left'} ${snapDegrees}° body yaw=${world.player.rotation.y.toFixed(2)}`,
              );
            }
          }
        }
        this.prevDomStickX = dominant.stickX;
        if (dominant.trigger && !prevDominant?.trigger) this.pressQueue.attack = true;
        // Ability: A/X in walk-only mode (A/X is teleport otherwise,
        // where grip is ability — Rec Room grab/use).
        if (
          (!locomotionAllowsTeleport(settings.locomotionMode) && dominant.a && !prevDominant?.a) ||
          (dominant.grip && !prevDominant?.grip && !nonDominant?.grip)
        ) {
          this.pressQueue.ability = true;
        }
        if (dominant.b && !prevDominant?.b) this.pressQueue.interact = true;
        if (dominant.stickClick && !prevDominant?.stickClick) this.pressQueue.jump = true;
        if (dominant.grip && nonDominant?.grip && !(prevDominant?.grip && prevNonDominant?.grip)) {
          this.exitBody();
          return;
        }
      }
      const head = this.headPose();
      if (head) this.yaw = head.yaw;
    } else {
      this.cancelBodyArc();
    }
    if (overlay.touch.attack && !this.prevTouch.attack) this.pressQueue.attack = true;
    if (overlay.touch.ability && !this.prevTouch.ability) this.pressQueue.ability = true;
    if (overlay.touch.interact && !this.prevTouch.interact) this.pressQueue.interact = true;

    const len = Math.hypot(intentX, intentZ);
    if (len > 1.5) {
      intentX = (intentX / len) * 1.5;
      intentZ = (intentZ / len) * 1.5;
    }
    // Rotate camera-relative intent into world axes.
    const sin = Math.sin(this.yaw);
    const cos = Math.cos(this.yaw);
    const moveX = intentX * cos - intentZ * sin;
    const moveZ = -intentX * sin - intentZ * cos;
    const teleport = this.pendingTeleport ?? undefined;
    const input: AdventurerInput = {
      moveX,
      moveZ,
      attack: this.pressQueue.attack,
      ability: this.pressQueue.ability,
      interact: this.pressQueue.interact,
      jump: this.pressQueue.jump,
      teleport,
    };

    let body: { x: number; y: number; z: number } | null = null;
    if (this.possessed) {
      const result = engine.bossInput(input, dt);
      if (teleport) {
        this.pendingTeleport = null;
        if (result.message) this.opts.toast(result.message);
      }
      const boss = state.monsters.find((m) => m.id === state.possession?.bossMonsterId);
      if (boss) {
        body = {
          x: boss.pos.x * CELL_SIZE,
          y: -(boss.floor ?? 0) * 7,
          z: boss.pos.z * CELL_SIZE,
        };
      }
    } else if (this.mode === 'join') {
      this.inputTimer -= dt;
      if (this.guest && this.guestId && this.inputTimer <= 0) {
        this.inputTimer = 1 / GUEST_INPUT_HZ;
        this.guest.sendInput({
          type: 'input',
          guestId: this.guestId,
          moveX,
          moveZ,
          attack: input.attack,
          ability: input.ability,
          interact: input.interact,
          yaw: this.yaw,
          seq: ++this.inputSeq,
          teleport,
        });
        if (teleport) this.pendingTeleport = null;
      }
      if (this.guestId) body = scene.guestBodyPosition(this.guestId);
    } else {
      const result = engine.adventurerInput(input, dt);
      if (teleport) {
        this.pendingTeleport = null;
        if (result.message) this.opts.toast(result.message);
      }
      const adv = engine.getState().playerAdventurer;
      if (adv) body = { x: adv.x * CELL_SIZE, y: -adv.floor * 7, z: adv.z * CELL_SIZE };
    }
    if (!body) return;

    // Camera: VR rig rides the body (head tracking + vignette);
    // desktop third/first person behind/above, barrier-clamped.
    const bounds = scene.worldBounds;
    const rig = world.player.position;
    if (immersive) {
      rig.set(body.x, body.y + (settings.seated ? -SEATED_DROP_M : 0), body.z);
    } else if (this.firstPerson && !this.possessed) {
      rig.set(body.x, body.y + 1.35, body.z);
    } else {
      const dist = this.possessed ? 6.2 : 4.6;
      const height = this.possessed ? 3.4 : 2.7;
      rig.set(
        body.x - Math.sin(this.yaw) * dist,
        body.y + height,
        body.z + Math.cos(this.yaw) * dist,
      );
    }
    const clamped = clampToBounds({ x: rig.x, y: rig.y, z: rig.z }, bounds, -2);
    rig.x = clamped.x;
    rig.z = clamped.z;
    const player = world.player as unknown as { rotation?: { y: number } };
    if (player.rotation && !immersive) player.rotation.y = this.yaw;
  }

  /**
   * Clear barrier for dungeon/host/guest-waiting. Locomotion itself is
   * owned by InWorldControls (Rec Room teleport/walk/turn) and
   * this module (body arc); IWSDK stock locomotion is disabled, so
   * there is no slide-revert hack fighting the rig. Overview eye may
   * sit outside the barrier; normal play may not.
   */
  private enforceLocomotion(immersive: boolean): void {
    const { scene, world } = this.opts;
    const rig = world.player.position;
    const bounds = scene.worldBounds;
    const overview = this.opts.controls.inBodyMode === false && rig.y > bounds.maxY + 4;
    const clamped = clampToBounds({ x: rig.x, y: rig.y, z: rig.z }, bounds, overview ? -35 : 0.4);
    rig.x = clamped.x;
    rig.z = clamped.z;
    void immersive;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('mousemove', this.onMouseMove);
    window.removeEventListener('mousedown', this.onMouseDown);
    document.removeEventListener('visibilitychange', this.onVisibility);
    this.stopHost();
    this.leaveGuest();
    this.arcVisual.dispose();
    this.voice?.abort();
  }
}
