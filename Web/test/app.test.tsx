import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { createRoot, type Root } from 'react-dom/client';
import { App } from '../src/App';
import { sim } from '../src/sim';
import { timer } from '../src/timer/timer';
import { api } from '../src/engine';
import { crossLook } from '../src/timer/insights';
import type { Analysis } from '../src/timer/db';

// The whole page over the real engine, driven by clicks and keys
let root: Root;
const $ = (sel: string) => document.querySelector<HTMLElement>(sel);
const text = (sel: string) => $(sel)?.textContent ?? '';
const button = (label: string, within = 'body') => {
  const b = [...document.querySelectorAll<HTMLButtonElement>(within + ' button')].find(x => x.textContent!.startsWith(label));
  if (!b) throw new Error(`No button ${label}`);
  return b;
};
const key = (type: 'keydown' | 'keyup', code: string, k: string) =>
  window.dispatchEvent(new KeyboardEvent(type, { code, key: k, bubbles: true }));
const go = async (hash: string, shows: string) => {
  location.hash = hash;
  await vi.waitFor(() => expect($(shows)).not.toBeNull());
};
const choose = (value: string) => {
  const select = $('#left select') as HTMLSelectElement;
  select.value = value;
  select.dispatchEvent(new Event('change', { bubbles: true }));
};

beforeAll(async () => {
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot($('#root')!);
  root.render(<App />);
  await vi.waitFor(() => { expect(sim.online).toBe(true); expect(timer.scramble).not.toBe(''); });
  sim.setTempo(100);
  timer.setSetting('holdMs', 0);
});
afterAll(() => root.unmount());

it('times a solve from the keyboard', async () => {
  for (const type of ['keydown', 'keyup', 'keydown', 'keyup'] as const) key(type, 'Space', ' ');
  await vi.waitFor(() => expect(document.querySelectorAll('table.solves tbody tr')).toHaveLength(1));
});

it('opens a solve and analyzes it in the simulator', async () => {
  $('table.solves tbody tr')!.click();
  await vi.waitFor(() => expect(document.querySelectorAll('.xrow')).toHaveLength(6));
  const scramble = text('.scr').split(' ');
  const lengths = [...document.querySelectorAll('.xval')].map(x => x.textContent);

  button('Analyze solve').click();
  await vi.waitFor(() => expect($('#seq .g')).not.toBeNull());
  expect(location.hash).toBe('#/sim');
  expect($('.modal')).toBeNull();
  expect(sim.scrambleMoves).toEqual(scramble);
  expect([...document.querySelectorAll('.crosses button:not(.any) b')].map(x => x.textContent)).toEqual(lengths);
  // The Default Profile: 2-Look Throughout, No Cross Colour Yet
  expect(sim.method).toBe('cfop2');
  expect(sim.cross).toBeNull();
});

it('analyzes on the method and cross colour of the profile', async () => {
  timer.setProfile({ method: 'cfop', oll: 'full', pll: 'full', cross: 'blue' });
  await go('#/', '#main.timer');
  $('table.solves tbody tr')!.click();
  await vi.waitFor(() => expect($('.modal')).not.toBeNull());
  button('Analyze solve').click();
  await vi.waitFor(() => expect(text('#seq .g')).toContain('blue cross'));
  expect(($('#left select') as HTMLSelectElement).value).toBe('cfop');
  expect(text('#seq')).not.toContain('OLL edges');
  timer.setProfile({ oll: '2-look', pll: '2-look', cross: null });
});

it('changes cross and method on the same scramble', async () => {
  for (const color of ['white', 'orange']) {
    button(color, '.crosses').click();
    await vi.waitFor(() => expect(text('#seq .g')).toContain(color + ' cross'));
  }
  const scramble = text('#scrambleTokens');
  button('All', '#right').click();
  await vi.waitFor(() => expect(text('#left .val')).toBe('Solved'));
  choose('cfop2oll');
  await vi.waitFor(() => expect(text('#seq')).toContain('orange cross'));
  expect(text('#left .val')).toBe('Solution ready');
  choose('kociemba');
  await vi.waitFor(() => expect(text('#seq')).toContain('Kociemba'));
  expect($('.crosses')).toBeNull();
  expect(text('#scrambleTokens')).toBe(scramble);
});

it('drives the solve with Space after the moves dropdown is clicked', async () => {
  choose('cfop2');
  await vi.waitFor(() => expect(text('#seq')).toContain('cross'));
  const summary = $('#left summary')!;
  summary.focus();
  summary.click();
  expect(document.activeElement).not.toBe(summary);
  key('keydown', 'Space', ' ');
  await vi.waitFor(() => expect(text('#left .val')).toBe('Solved'));
});

// The camera is held still from the front, and a drag only looks round the cube for
// as long as it lasts
it('keeps the view in front when fixed', async () => {
  await go('#/sim', '#viewport');
  const vp = $('#viewport')!, home = { x: -28, y: -38 };
  const drag = (to: number) => {
    vp.dispatchEvent(new MouseEvent('mousedown', { clientX: 100, clientY: 100, bubbles: true }));
    window.dispatchEvent(new MouseEvent('mousemove', { clientX: to, clientY: 120 }));
    window.dispatchEvent(new MouseEvent('mouseup', {}));
  };
  const drift = async () => {
    sim.cam.lastInput = -1e9;
    const y = sim.orbit.y;
    await new Promise(r => setTimeout(r, 150));
    return Math.abs(sim.orbit.y - y);
  };
  expect(sim.opts.cam).toBe(false);
  expect(await drift()).toBeGreaterThan(0.2);

  button('Fixed view').click();
  await vi.waitFor(() => expect(sim.cam.target).toBeNull());
  expect(sim.orbit).toEqual(home);
  expect(button('Auto camera').disabled).toBe(true);
  expect(button('Idle drift').disabled).toBe(true);
  expect(await drift()).toBe(0);

  drag(260);
  expect(Math.abs(sim.orbit.y - home.y)).toBeGreaterThan(20);
  await vi.waitFor(() => expect(sim.cam.target).toBeNull());
  expect(sim.orbit).toEqual(home);
  expect(localStorage.getItem('fixed')).toBe('1');
  button('Fixed view').click();
});

it('analyzes the last solve straight from the timer', async () => {
  await go('#/', '#main.timer');
  const scramble = timer.last()!.scramble.split(' ');
  button('Analyze').click();
  await vi.waitFor(() => expect($('#seq .g')).not.toBeNull());
  expect(location.hash).toBe('#/sim');
  expect(sim.scrambleMoves).toEqual(scramble);
});

it('solves a scramble typed into the simulator', async () => {
  button('Enter scramble').click();
  await vi.waitFor(() => expect($('#scrambleBar input')).not.toBeNull());
  const input = $('#scrambleBar input') as HTMLInputElement;
  const type = (v: string) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, v);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  };
  type('R U Q');
  button('Solve', '#scrambleBar').click();
  await vi.waitFor(() => expect(text('#scrambleBar')).toContain('Not a scramble'));
  type("R U' F2 L’ Rw D");
  button('Solve', '#scrambleBar').click();
  await vi.waitFor(() => expect(sim.scrambleMoves).toEqual(['R', "U'", 'F2', "L'", 'r', 'D']));
  await vi.waitFor(() => expect($('#seq .g')).not.toBeNull());
  expect($('#scrambleBar input')).toBeNull();
});

it('shares a link that opens the same solve elsewhere', async () => {
  let copied = '';
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (t: string) => { copied = t; } } });
  button('blue', '.crosses').click();
  await vi.waitFor(() => expect(text('#seq .g')).toContain('blue cross'));
  const scramble = [...sim.scrambleMoves], method = sim.method;
  button('Share', '#scrambleBar').click();
  await vi.waitFor(() => expect(copied).toContain('#/sim?s='));

  await sim.run(sim.reset);
  sim.cross = null;
  location.hash = copied.slice(copied.indexOf('#'));
  await vi.waitFor(() => expect(location.hash).toBe('#/sim'));
  await vi.waitFor(() => expect(text('#seq .g')).toContain('blue cross'));
  expect(sim.scrambleMoves).toEqual(scramble);
  expect(sim.method).toBe(method);
});

it('hints the optimal cross under the scramble, and hides it while solving', async () => {
  await go('#/', '#main.timer');
  expect($('.xhint')).toBeNull();
  button('Cross hint').click();
  await vi.waitFor(() => expect($('.xhint')).not.toBeNull());
  const a = await api<Analysis>('analyze', { scramble: timer.scramble });
  const color = crossLook(a, timer.crossColor()).prefColor;
  const want = a.crosses.find(c => c.color === color)!;
  expect(text('.xhint .xc')).toBe(`${color} cross · ${want.moves.length}`);
  expect(text('.xhint .xm')).toBe([want.rotation, ...want.moves].filter(Boolean).join(' ') || 'solved');

  key('keydown', 'Space', ' ');
  key('keyup', 'Space', ' ');
  await vi.waitFor(() => expect(timer.phase).toBe('running'));
  expect($('.xhint')).toBeNull();
  key('keydown', 'Space', ' ');
  key('keyup', 'Space', ' ');
  // The next scramble gets its own hint
  const before = timer.scramble;
  await vi.waitFor(() => { expect(timer.scramble).not.toBe(before); expect($('.xhint')).not.toBeNull(); });
  button('Cross hint').click();
  await vi.waitFor(() => expect($('.xhint')).toBeNull());
});

it('opens every page', async () => {
  await go('#/stats', '#main.stats');
  await go('#/profile', '[aria-current=page][href="#/profile"]');
  await go('#/sim', '#viewport');
  await go('#/', '#main.timer');
});
