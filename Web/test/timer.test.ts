import { describe, expect, it, vi } from 'vitest';
import type { Analysis, Solve } from '../src/timer/db';
import { DNF, averageOf, fmt, fmtSolve, result, sessionStats, stageTimes } from '../src/timer/stats';
import { crossLook, stageSummary } from '../src/timer/insights';
import { LEVELS, levelOf, profileName } from '../src/timer/profile';
import { readCsTimer, writeCsTimer } from '../src/timer/cstimer';
import { timer } from '../src/timer/timer';
import * as db from '../src/timer/db';
import { simMethod } from '../src/timer/profile';

const solve = (time: number, more: Partial<Solve> = {}): Solve =>
  ({ id: String(Math.random()), session: 's', time, penalty: 'ok', scramble: 'R U', date: 0, ...more });

describe('stats', () => {
  it('formats times truncated to the hundredth', () => {
    expect(fmt(12349)).toBe('12.34');
    expect(fmt(59999)).toBe('59.99');
    expect(fmt(60000)).toBe('1:00.00');
    expect(fmt(DNF)).toBe('DNF');
    expect(fmt(null)).toBe('-');
  });

  it('adds the +2 and fails the DNF', () => {
    expect(result(solve(10000, { penalty: '+2' }))).toBe(12000);
    expect(fmtSolve(solve(10000, { penalty: '+2' }))).toBe('12.00+');
    expect(result(solve(10000, { penalty: 'dnf' }))).toBe(DNF);
  });

  it('averages as the WCA does', () => {
    expect(averageOf([1, 2, 3, 4], 5)).toBeNull();
    expect(averageOf([10, 1, 2, 3, 100], 5)).toBe(5);
    expect(averageOf([10, 1, 2, 3, DNF], 5)).toBe(5);
    expect(averageOf([10, 1, 2, DNF, DNF], 5)).toBe(DNF);
    expect(averageOf([1, 2, 6], 3)).toBe(3);
    expect(averageOf([...Array(5).fill(1), ...Array(90).fill(3), ...Array(5).fill(DNF)], 100)).toBe(3);
  });

  it('rolls averages over the latest solves', () => {
    const s = sessionStats([5, 4, 3, 2, 1, 9].map(t => solve(t * 1000)));
    expect(s.ao5.map(x => x == null)).toEqual([true, true, true, true, false, false]);
    expect([s.current.ao5, s.bestAo5, s.bestSingle]).toEqual([3000, 3000, 1000]);
    expect(sessionStats([]).current.single).toBeNull();
  });

  it('turns split marks into stage times, one method at a time', () => {
    const cfop = solve(10000, { splits: [2000, 7000, 8500] });
    const roux = solve(8000, { splits: [1000, 2000, 3000], method: 'roux' });
    expect(stageTimes(cfop)).toEqual([2000, 5000, 1500, 1500]);
    expect(stageTimes(solve(10000))).toBeNull();
    expect(stageSummary([cfop, roux])).toMatchObject({ n: 1, avg: [2000, 5000, 1500, 1500] });
  });
});

it('compares crosses by colour', () => {
  const lengths = { white: 6, red: 5, green: 4, yellow: 3, orange: 7, blue: 6 };
  const a = { crosses: Object.entries(lengths).map(([color, n]) => ({ color, rotation: '', moves: Array(n).fill('R') })) } as Analysis;
  expect(crossLook(a, 'white')).toMatchObject({ pref: 6, dual: 3, best: 3, bestColor: 'yellow' });
  expect(crossLook(a, 'neutral')).toMatchObject({ pref: 3, prefColor: 'yellow' });
});

it('picks the simulator method nearest the profile', () => {
  const p = (method: 'beginner' | 'cfop' | 'roux', oll: '2-look' | 'full', pll: '2-look' | 'full') =>
    simMethod({ method, oll, pll, cross: null });
  expect([p('cfop', 'full', 'full'), p('cfop', '2-look', '2-look'), p('cfop', '2-look', 'full'), p('cfop', 'full', '2-look')])
    .toEqual(['cfop', 'cfop2', 'cfop2oll', 'cfop2pll']);
  expect(p('beginner', 'full', 'full')).toBe('cfop2');
  expect(p('roux', 'full', 'full')).toBeUndefined();
});

it('names every profile level, and Roux outside them', () => {
  for (const l of LEVELS) expect(levelOf({ ...l.profile, cross: null })).toBe(l);
  expect(levelOf({ method: 'roux', oll: 'full', pll: 'full', cross: null })).toBeNull();
  expect(profileName({ method: 'cfop', oll: 'full', pll: '2-look', cross: null })).toBe('CFOP full OLL, 2-look PLL');
});

it('writes a csTimer export that reads back the same', () => {
  const sessions = [{ id: 'a', name: 'Main', created: 0 }, { id: 'b', name: 'OH (csTimer)', created: 1 },
                    { id: 'empty', name: 'Empty', created: 2 }];
  const solves = [
    solve(12000, { session: 'a', date: 1700000100000, scramble: "R U2 F'" }),
    solve(9000, { session: 'a', date: 1700000000000, penalty: '+2', splits: [1000, 5000, 7000] }),
    solve(20000, { session: 'b', date: 1700000200000, penalty: 'dnf' }),
  ];
  const file = JSON.parse(writeCsTimer(sessions, solves));
  // Oldest first, phases last end first, penalties as csTimer numbers
  expect(file.session1).toEqual([[[2000, 9000, 7000, 5000, 1000], 'R U', '', 1700000000],
                                 [[0, 12000], "R U2 F'", '', 1700000100]]);
  expect(file.session3).toBeUndefined();
  expect(JSON.parse(file.properties.sessionData)[2].name).toBe('OH');

  const back = readCsTimer(file);
  expect(back.skipped).toBe(0);
  expect(back.sessions.map(s => s.name)).toEqual(['Main (csTimer)', 'OH (csTimer)']);
  expect(back.solves.map(s => [s.time, s.penalty, s.scramble, s.date, s.splits]))
    .toEqual([solves[1], solves[0], solves[2]].map(s => [s.time, s.penalty, s.scramble, s.date, s.splits]));
});

describe('timer', () => {
  const wait = (ms: number) => new Promise(r => setTimeout(r, ms));
  const time = async () => {
    timer.down('Space'); timer.up('Space');
    await wait(20);
    timer.down('Space'); timer.up('Space');
    await expect.poll(() => timer.scramble).not.toBe('');
  };

  it('times, analyses, exports and reimports a solve', async () => {
    // A Solve Saved by an Earlier Build, Analysis and All
    await db.put('solves', { ...solve(9000), id: 'old', analysis: { crosses: [] } } as Solve);
    await timer.boot();
    expect((await db.allSolves()).find(s => s.id === 'old')).not.toHaveProperty('analysis');
    timer.setSetting('holdMs', 0);
    const scramble = timer.scramble || (await expect.poll(() => timer.scramble).not.toBe(''), timer.scramble);
    await time();
    expect(timer.solves).toHaveLength(1);
    expect(timer.solves[0].scramble).toBe(scramble);
    expect(timer.solves[0].time).toBeGreaterThan(10);
    expect(timer.scramble).not.toBe(scramble);

    const id = timer.solves[0].id;
    expect((await timer.analysis(id))!.crosses).toHaveLength(6);
    expect(timer.analysisOf(timer.solves[0])!.crosses).toHaveLength(6);
    expect(JSON.stringify(await db.allSolves())).not.toContain('crosses');

    const file = await timer.exportAll();
    expect(file).not.toContain('analysis');
    await timer.importJson(file);
    expect(timer.solves).toHaveLength(1);
    await timer.deleteSolve(id);
    expect(timer.solves).toHaveLength(0);
    expect(await timer.importJson(file)).toEqual({ solves: 1, skipped: 0 });
    expect(timer.solves[0].id).toBe(id);
    await expect(timer.importJson('{}')).rejects.toThrow('csTimer');
    await expect(timer.importJson('not json')).rejects.toThrow('csTimer');
  });

  // The shape csTimer writes: sessionData as a string of JSON, a 2x2 session whose
  // scrambles pass for 3x3, a session holding a rotation, an empty session, a multi-phase
  // solve, and penalties as numbers
  it('imports a csTimer export', async () => {
    const before = timer.sessions.length;
    const file = JSON.stringify({
      session1: [
        [[0, 12345], "R U2 F' D L2 B R' U F2 D'", '', 1700000000],
        [[2000, 15000], "U R2 F B' L D2 R U' F L'", 'nice', 1700000100],
        [[-1, 20000], "D' L F2 R B U2 L' D R2 F", '', 1700000200],
        [[0, 30000, 21000, 9000], "F U' R2 D B2 L' U F' R D2", '', 1700000300],
      ],
      session6: JSON.stringify([[[0, 20000, 16000, 11000, 3000], "L U2 R' D F2 B U' R2 D'", '', 1700000800]]),
      session2: [[[0, 3000], "R U' F2 R' U F' R2", '', 1700000400]],
      session3: [[[0, 9000], "R2 U F' R U' F2 R' U2 F", '', 1700000500], [[0, 8000], "x R U", '', 1700000600]],
      session4: [],
      session5: [[[0, 11000], "B2 U L' D R2 F U' R B'", '', 1700000700]],
      properties: { sessionData: JSON.stringify({
        1: { name: 'Main', opt: {} }, 2: { name: '2x2', opt: { scrType: '222so' } }, 5: { name: 'OH', opt: { scrType: '333oh' } },
      }) },
    });
    expect(await timer.importJson(file)).toEqual({ solves: 6, skipped: 2 });
    expect(await timer.importJson(file)).toEqual({ solves: 6, skipped: 2 });
    expect(timer.sessions).toHaveLength(before + 3);
    expect(timer.sessions.map(s => s.name)).toEqual(expect.arrayContaining(['Main (csTimer)', 'OH (csTimer)']));
    await timer.selectSession('cstimer-1');
    expect(timer.solves.map(s => [s.time, s.penalty, s.date])).toEqual([
      [12345, 'ok', 1700000000000], [15000, '+2', 1700000100000], [20000, 'dnf', 1700000200000], [30000, 'ok', 1700000300000]]);
    expect(timer.solves.every(s => !s.splits)).toBe(true);
    expect(timer.stats.bestSingle).toBe(12345);

    // Four Phases, Last First, Become Stage Splits
    await timer.selectSession('cstimer-6');
    expect(stageTimes(timer.solves[0])).toEqual([3000, 8000, 5000, 4000]);
  });

  it('marks the stages, then stops', async () => {
    timer.setSetting('splits', true);
    timer.down('Space'); timer.up('Space');
    for (let i = 0; i < 3; i++) {
      timer.down('KeyJ'); timer.up('KeyJ');
      expect(timer.phase).toBe('running');
    }
    timer.down('KeyJ');
    expect(timer.phase).toBe('idle');
    expect(timer.last()!.splits).toHaveLength(3);
    expect(timer.last()!.method).toBe('cfop');
  });

  it('calls 8 and 12 seconds once each during inspection, only when asked', async () => {
    const said: string[] = [];
    vi.stubGlobal('SpeechSynthesisUtterance', class { constructor(public text: string) {} });
    vi.stubGlobal('speechSynthesis', { speak: (u: { text: string }) => said.push(u.text) });
    let now = 0;
    const clock = vi.spyOn(performance, 'now').mockImplementation(() => now);
    const inspect = (to: number[]) => {
      timer.down('Space'); timer.up('Space');
      expect(timer.phase).toBe('inspect');
      for (const t of to) { now += t; timer.tick(); }
      timer.cancel();
    };
    // The last test stopped the clock on J without letting it go
    timer.up('KeyJ');
    await expect.poll(() => timer.scramble).not.toBe('');
    try {
      timer.setSetting('inspection', true);
      inspect([8000, 1000]);
      expect(said).toEqual([]);

      timer.setSetting('voice', true);
      inspect([7999, 1, 1000, 3000, 1000]);
      expect(said).toEqual(['Eight seconds', 'Twelve seconds']);
      // A new inspection calls again, and a late frame gives only the latest call
      inspect([12000]);
      expect(said).toEqual(['Eight seconds', 'Twelve seconds', 'Twelve seconds']);
    } finally {
      clock.mockRestore();
      vi.unstubAllGlobals();
      timer.setSetting('voice', false);
      timer.setSetting('inspection', false);
    }
  });
});
