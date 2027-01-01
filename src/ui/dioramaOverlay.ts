/**
 * Desktop/mobile overlay: the same game, mirrored as plain DOM so the
 * diorama is fully playable without a headset. In VR this is hidden
 * behind the headset; the table itself carries cards and text.
 */
import {
  CARD_DEFS,
  type ChoiceId,
  type DioramaState,
  LURE_DEFS,
  type LureId,
  objective,
  POWER_DEFS,
  type PowerId,
  personalityLabel,
  poisoningStage,
  previewPath,
} from '../game/diorama.js';
import type { SceneAction } from '../scene/dioramaScene.js';

export interface OverlayHandlers {
  onAction: (action: SceneAction) => void;
  onEnterXR: () => void;
  onNewGame: () => void;
  onTestReport: () => void;
  onShareSeed: () => void;
  onExportLegacy: (() => void) | null;
}

export class DioramaOverlay {
  private readonly root: HTMLElement;
  private readonly handlers: OverlayHandlers;

  constructor(root: HTMLElement, handlers: OverlayHandlers) {
    this.root = root;
    this.handlers = handlers;
    root.style.cssText =
      'position:fixed;inset:auto 0 0 0;display:flex;flex-direction:column;align-items:center;gap:6px;padding:10px;font-family:system-ui,sans-serif;color:#f2ead8;pointer-events:none;z-index:10';
  }

  render(state: DioramaState, subtitle: string, legacyNotice: string | null): void {
    const path = previewPath(state);
    const phaseLabel =
      state.phase === 'build'
        ? 'BUILD'
        : state.phase === 'raid'
          ? 'RAID'
          : state.phase === 'choice'
            ? 'CHOICE'
            : 'GAME OVER';
    const cards =
      state.phase === 'build' || state.phase === 'raid'
        ? state.hand
            .map((id, i) => {
              const def = CARD_DEFS[id];
              if (!def) return '';
              const selected = state.selectedCard === i;
              return `<button data-act="card" data-i="${i}" style="${btnStyle(selected)}" title="${escapeHtml(def.text)}">${def.name} · ${def.cost}✦</button>`;
            })
            .join('')
        : '';
    const powers =
      state.phase === 'raid'
        ? (Object.keys(POWER_DEFS) as PowerId[])
            .map((power) => {
              const cd = state.powers[power];
              return `<button data-act="power" data-p="${power}" style="${btnStyle(false)}" ${cd > 0 ? 'disabled' : ''}>${POWER_DEFS[power].name}${cd > 0 ? ` (${cd})` : ''}</button>`;
            })
            .join('')
        : '';
    const choices =
      state.phase === 'choice' && state.choice
        ? `<div style="max-width:640px;text-align:center;background:rgba(16,12,26,.88);border:1px solid #8a7a4e;border-radius:10px;padding:10px">
             <strong>${escapeHtml(state.choice.title)}</strong><br>${escapeHtml(state.choice.body)}<br><em>${escapeHtml(state.choice.speaker)}</em>
           </div>` +
          (['feed', 'spare', 'bargain'] as ChoiceId[])
            .map(
              (c) =>
                `<button data-act="choice" data-c="${c}" style="${btnStyle(false)}">${c.toUpperCase()}</button>`,
            )
            .join('')
        : '';
    const partyLine = state.party
      ? state.party.members
          .map(
            (m) =>
              `${m.alive ? '●' : '†'} ${m.name} ${Math.max(0, m.hp)}/${m.maxHp} str${m.strength} ${poisoningStage(m)}`,
          )
          .join(' · ')
      : '';
    this.root.innerHTML = `
      <div style="background:rgba(16,12,26,.82);border:1px solid #574a6e;border-radius:10px;padding:6px 14px;text-align:center;pointer-events:auto">
        <strong>The Diorama Dungeon</strong> · ${phaseLabel} · ✦ ${state.mana.toFixed(0)} cleansed · raw ${state.rawMana.toFixed(0)} · ♥ ${state.coreHp}/${state.coreMaxHp}
        · Raid ${state.raidNumber} · Depth ${state.depth} · Rep ${state.reputation >= 0 ? '+' : ''}${state.reputation}
        · ${personalityLabel(state)}${path.length === 0 && state.phase === 'build' ? ' · <span style="color:#ffb3a3">no path</span>' : ''}
        <br><span>${escapeHtml(subtitle || objective(state))}</span>
        ${partyLine ? `<br><span style="font-size:13px">${escapeHtml(partyLine)}</span>` : ''}
        <br><span style="font-size:13px;color:#bdefff">Scout raid ${state.raidNumber}: ${state.nextParty.size} visitors, strength ~${state.nextParty.totalStrength}, ${escapeHtml(state.nextParty.trait)}${state.nextParty.boss ? ' · BOSS' : ''} · Lure: ${LURE_DEFS[state.lure].name} · Request: ${escapeHtml(state.request.text)}${state.request.done ? ' ✓' : ''}${state.tourists ? ` · Tourists cleansing (${state.tourists.count})` : ''}${state.pressure ? ` · ${state.pressure.kind.toUpperCase()} on table` : ''}</span>
        ${legacyNotice ? `<br><span style="color:#ffe9a3;font-size:13px">${escapeHtml(legacyNotice)}</span>` : ''}
      </div>
      <div style="display:flex;gap:6px;flex-wrap:wrap;justify-content:center;pointer-events:auto;max-width:96vw">
        ${cards}${powers}${choices}
        ${state.phase === 'build' ? `<button data-act="bell" style="${btnStyle(false)}">🔔 Ring the bell</button><button data-act="delve" style="${btnStyle(false)}">Delve 5✦</button><button data-act="tourists" style="${btnStyle(false)}">Tourists</button>${(['gold', 'glory', 'mercy'] as LureId[]).map((l) => `<button data-act="lure" data-l="${l}" style="${btnStyle(state.lure === l)}">${LURE_DEFS[l].name} ${LURE_DEFS[l].cost}✦</button>`).join('')}` : ''}
        ${state.phase === 'build' || state.phase === 'raid' ? `<button data-act="craft" style="${btnStyle(false)}">Craft 2✦</button><button data-act="reroll" style="${btnStyle(false)}">Reroll 4✦</button>${state.phase === 'raid' ? `<button data-act="delve" style="${btnStyle(false)}">Delve 5✦</button>` : ''}` : ''}
        ${state.pressure ? `<button data-act="pressure" style="${btnStyle(true)}">${state.pressure.kind === 'vent' ? 'Collect vent' : 'Seal leak'}</button>` : ''}
      </div>
      <div style="display:flex;gap:6px;pointer-events:auto;font-size:13px">
        <button data-act="xr" style="${btnStyle(false)}">Enter VR</button>
        <button data-act="new" style="${btnStyle(false)}">New dungeon</button>
        <button data-act="seed" style="${btnStyle(false)}">Copy seed link</button>
        <button data-act="report" style="${btnStyle(false)}">Copy test report</button>
        ${this.handlers.onExportLegacy ? `<button data-act="legacy" style="${btnStyle(false)}">Export old save</button>` : ''}
      </div>
      <div style="font-size:12px;opacity:.75;background:rgba(16,12,26,.6);border-radius:8px;padding:2px 10px">
        Visitors cleanse raw mana; poisoning ticks · build mid-raid · click a room then another cell to rearrange free · Shift-drag rotates
      </div>`;
    this.root.querySelectorAll('button').forEach((button) => {
      button.addEventListener('click', () => {
        const act = button.getAttribute('data-act');
        if (act === 'card')
          this.handlers.onAction({ type: 'card', index: Number(button.getAttribute('data-i')) });
        else if (act === 'bell') this.handlers.onAction({ type: 'bell' });
        else if (act === 'delve') this.handlers.onAction({ type: 'delve' });
        else if (act === 'power')
          this.handlers.onAction({
            type: 'power',
            power: button.getAttribute('data-p') as PowerId,
          });
        else if (act === 'choice')
          this.handlers.onAction({
            type: 'choice',
            choice: button.getAttribute('data-c') as ChoiceId,
          });
        else if (act === 'craft') this.handlers.onAction({ type: 'craft' });
        else if (act === 'reroll') this.handlers.onAction({ type: 'reroll' });
        else if (act === 'tourists') this.handlers.onAction({ type: 'tourists' });
        else if (act === 'pressure') this.handlers.onAction({ type: 'pressure' });
        else if (act === 'lure')
          this.handlers.onAction({ type: 'lure', lure: button.getAttribute('data-l') as LureId });
        else if (act === 'xr') this.handlers.onEnterXR();
        else if (act === 'new') this.handlers.onNewGame();
        else if (act === 'seed') this.handlers.onShareSeed();
        else if (act === 'report') this.handlers.onTestReport();
        else if (act === 'legacy') this.handlers.onExportLegacy?.();
      });
    });
  }
}

function btnStyle(selected: boolean): string {
  return `background:${selected ? '#f7e8b0' : 'rgba(36,30,51,.92)'};color:${selected ? '#241e33' : '#f2ead8'};border:1px solid #8a7a4e;border-radius:8px;padding:7px 12px;cursor:pointer;font:inherit`;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
