/**
 * Wires the UIKitML dungeon panel (public/ui/dungeon.uikitml, scene node id
 * 'dungeon-panel') to the engine.
 *
 * Null-safe throughout: if the panel node is absent (desktop-only scene,
 * level not loaded yet) this retries briefly, then quietly gives up. The
 * scene node itself needs RayInteractable + PokeInteractable (authored in
 * scene JSON) for clicks/pokes to land.
 *
 * VR speech: quick replies from the active storylet + canned quick phrases.
 * A full virtual keyboard is out of scope; freeform text/voice are desktop
 * features (voice depends on Quest Browser speech-recognition support).
 */
import { UIKitMLAsset, VisibilityState, type World } from '@iwsdk/core';
import { BUILD_OPTIONS, MONSTER_OPTIONS } from '../game/catalog.js';
import { STORYLETS } from '../game/data.js';
import type { GameEngine, GameState } from '../game/types.js';

const QUICK_PHRASES: Record<string, string> = {
  'btn-phrase-bluff': 'I am ancient and terrible, older than your guild, older than your gods. Kneel.',
  'btn-phrase-threaten': 'Leave now, or be devoured. The walls are already hungry.',
  'btn-phrase-bribe': 'Gold for the merciful. Riches beyond your little dreams, if you walk away.',
  'btn-phrase-spare': 'Go. Live. Tell them what waits in the dark — tell them of me.',
};

function humanize(outcome: string): string {
  return outcome
    .replace(/[_-]+/g, ' ')
    .trim()
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

function truncate(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}

export function wireVrPanel(
  world: World,
  engine: GameEngine,
  callbacks: { onEnterXR: () => void },
): () => void {
  let disposed = false;
  let retryTimer: number | null = null;
  const cleanups: Array<() => void> = [];

  const tryWire = (attempt: number): void => {
    if (disposed) return;
    const panel = world.getSceneObject<UIKitMLAsset>('dungeon-panel');
    if (!panel) {
      if (attempt < 20) {
        retryTimer = window.setTimeout(() => tryWire(attempt + 1), 500);
      } else {
        console.warn('[dungeon] VR panel node "dungeon-panel" not found; VR panel disabled.');
      }
      return;
    }
    wire(panel);
  };

  const wire = (panel: UIKitMLAsset): void => {
    const byId = (id: string) => panel.getElementById(id);
    const onClick = (id: string, handler: () => void): void => {
      const element = byId(id);
      if (!element) return;
      element.addEventListener('click', handler);
      cleanups.push(() => element.removeEventListener('click', handler));
    };
    const setText = (id: string, text: string): void => {
      byId(id)?.setProperties({ text });
    };
    const setDisplay = (id: string, visible: boolean): void => {
      byId(id)?.setProperties({ display: visible ? 'flex' : 'none' });
    };
    const setDimmed = (id: string, dimmed: boolean, activeColor: string): void => {
      byId(id)?.setProperties({ backgroundColor: dimmed ? '#1a1626' : activeColor });
    };

    let pending = false;
    const submit = (text: string): void => {
      if (pending) return;
      pending = true;
      void engine
        .submitPlayerInput(text)
        .catch(() => undefined)
        .finally(() => {
          pending = false;
        });
    };

    onClick('btn-advance', () => engine.advanceTurn());
    onClick('btn-absorb', () => {
      const item = engine.getState().inventory[0];
      if (item) engine.absorbItem(item.id);
    });
    onClick('btn-build-trap', () => {
      const state = engine.getState();
      const traps = BUILD_OPTIONS.filter((o) => o.kind === 'trap_room');
      const affordable = traps.find(
        (o) =>
          state.mana >= o.manaCost &&
          state.dp >= o.dpCost &&
          (!o.requiresBlueprint || state.blueprints.includes(o.requiresBlueprint)),
      );
      const target = affordable ?? traps[0];
      if (target) engine.build(target.id);
    });
    onClick('btn-spawn-slime', () => engine.spawnMonster('slime'));
    for (const [id, phrase] of Object.entries(QUICK_PHRASES)) {
      onClick(id, () => submit(phrase));
    }
    for (let i = 1; i <= 3; i++) {
      onClick(`btn-quick-${i}`, () => {
        const outcome = currentOutcomes(engine.getState())[i - 1];
        if (outcome && !pending) {
          pending = true;
          void engine
            .quickReply(outcome)
            .catch(() => undefined)
            .finally(() => {
              pending = false;
            });
        }
      });
    }
    onClick('btn-enter-xr', () => callbacks.onEnterXR());
    onClick('btn-exit-xr', () => world.exitXR());

    const render = (state: GameState): void => {
      setText('stat-mana', `Mana ${state.mana}`);
      setText('stat-dp', `${state.dp} DP`);
      setText('stat-threat', `Threat ${state.threat}`);
      setText('stat-core', `Core ${state.coreHp}/${state.coreMaxHp}`);
      setText('stat-turn', `Turn ${state.turn}`);

      const latest = state.narrativeFeed[state.narrativeFeed.length - 1];
      if (state.ending) {
        setText('narrative-text', truncate(state.ending, 320));
      } else if (latest) {
        const dialogue = latest.dialogue[0]
          ? ` ${latest.dialogue[0].speakerName}: “${latest.dialogue[0].text}”`
          : '';
        setText('narrative-text', truncate(`${latest.title} — ${latest.narration}${dialogue}`, 320));
      }

      const outcomes = currentOutcomes(state);
      for (let i = 1; i <= 3; i++) {
        const outcome = outcomes[i - 1];
        setDisplay(`btn-quick-${i}`, outcome !== undefined);
        if (outcome) setText(`btn-quick-${i}-label`, humanize(outcome));
      }

      const item = state.inventory[0];
      setText('btn-absorb-label', item ? `Absorb ${truncate(item.name, 14)}` : 'Absorb (none)');
      setDimmed('btn-absorb', !item, '#2b2344');

      const trap = BUILD_OPTIONS.find((o) => o.kind === 'trap_room');
      setText('btn-build-trap-label', trap ? `Trap (${trap.manaCost} mana)` : 'Build Trap');
      setDimmed('btn-build-trap', !trap || state.mana < trap.manaCost || state.dp < trap.dpCost, '#2b2344');

      const slime = MONSTER_OPTIONS.find((o) => o.species === 'slime');
      setText('btn-spawn-slime-label', slime ? `Slime (${slime.manaCost} mana)` : 'Spawn Slime');
      setDimmed('btn-spawn-slime', !slime || state.mana < slime.manaCost || state.dp < slime.dpCost, '#2b2344');
    };

    render(engine.getState());
    cleanups.push(engine.subscribe(render));

    // Enter/Exit visibility, mirroring src/panel.ts.
    if (!world.xrEnabled) {
      setDisplay('btn-enter-xr', false);
      setDisplay('btn-exit-xr', false);
    } else {
      const canExit = !navigator.userAgent.includes('IWERNative');
      cleanups.push(
        world.visibilityState.subscribe((visibilityState) => {
          const is2D = visibilityState === VisibilityState.NonImmersive;
          setDisplay('btn-enter-xr', is2D);
          setDisplay('btn-exit-xr', canExit && !is2D);
        }),
      );
    }
  };

  const currentOutcomes = (state: GameState): string[] => {
    if (!state.activeStoryletId) return [];
    const storylet = STORYLETS.find((s) => s.storylet_id === state.activeStoryletId);
    return storylet ? storylet.allowed_outcomes.slice(0, 3) : [];
  };

  tryWire(0);

  return () => {
    disposed = true;
    if (retryTimer !== null) window.clearTimeout(retryTimer);
    for (const cleanup of cleanups.splice(0)) cleanup();
  };
}
