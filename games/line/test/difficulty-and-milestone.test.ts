import { describe, it, expect } from 'vitest';
import { computeDiff, mechCognitiveWeight, type Metrics, type DiffContext } from '../src/core/cover/v3/metrics';
import { waveOffsetOf, isOnboardingLevel } from '../src/core/cover/v3/pool';
import { resultMilestoneOf, DANQING_UNLOCK_LEVEL, MILESTONE_ANIM_MS } from '../src/game/resultMilestone';
import { drawResult } from '../src/ui/hud';
import { mechsForLevel, SIZE_CONFIG, sizeOf, WORLDS } from '../src/core/cover/v3/generate';

const baseMetrics = (over: Partial<Metrics> = {}): Metrics => ({
  required: 30,
  turns: 12,
  deadEnds: 1,
  branches: 10,
  longestCorridor: 4,
  corridorRatio: 0.1,
  baits: 2,
  maxBaitDepth: 3,
  mechCount: 0,
  mechKinds: 0,
  solutionCount: 2,
  searchNodes: 20,
  ...over,
});
const baseCtx = (over: Partial<DiffContext> = {}): DiffContext => ({
  mechTerm: 0,
  baitTerm: 0.5,
  sizeFloor: 10,
  sizeCeil: 49,
  worldTerm: 0.3,
  ...over,
});

describe('computeDiff · 人类体感难度', () => {
  it('结果落在 [0,100]', () => {
    const lo = computeDiff(baseMetrics({ searchNodes: 0, solutionCount: 9, turns: 0 }), baseCtx({ baitTerm: 0, worldTerm: 0 }));
    const hi = computeDiff(
      baseMetrics({ searchNodes: 1e6, solutionCount: 1, turns: 60, deadEnds: 2 }),
      baseCtx({ baitTerm: 1, worldTerm: 1, mechWeight: 1 }),
    );
    expect(lo).toBeGreaterThanOrEqual(0);
    expect(hi).toBeLessThanOrEqual(100);
    expect(hi).toBeGreaterThan(lo);
  });

  it('回溯越多越难（同一盘面其余条件不变）', () => {
    const easy = computeDiff(baseMetrics({ searchNodes: 16 }), baseCtx());
    const hard = computeDiff(baseMetrics({ searchNodes: 3000 }), baseCtx());
    expect(hard).toBeGreaterThan(easy);
  });

  it('解越少越难', () => {
    const many = computeDiff(baseMetrics({ solutionCount: 6 }), baseCtx());
    const one = computeDiff(baseMetrics({ solutionCount: 1 }), baseCtx());
    expect(one).toBeGreaterThan(many);
  });

  it('盘面大不等于难：低回溯的大空盘，低于高回溯的精巧小盘', () => {
    const bigEasy = computeDiff(
      baseMetrics({ required: 49, searchNodes: 20, solutionCount: 5, turns: 12, corridorRatio: 0.5 }),
      baseCtx({ sizeCeil: 49, worldTerm: 0.9 }),
    );
    const smallHard = computeDiff(
      baseMetrics({ required: 28, searchNodes: 2500, solutionCount: 1, turns: 16, deadEnds: 2 }),
      baseCtx({ sizeCeil: 49, worldTerm: 0.3 }),
    );
    expect(smallHard).toBeGreaterThan(bigEasy);
  });

  it('转弯用密度而不是绝对数：大盘不会因为格数多而自动饱和', () => {
    const small = computeDiff(baseMetrics({ required: 25, turns: 10 }), baseCtx());
    const bigSameDensity = computeDiff(baseMetrics({ required: 50, turns: 20 }), baseCtx({ sizeCeil: 49 }));
    // 同密度下，大盘只多出「视野负荷」那 15% 里的一小段，不应高出一大截
    expect(bigSameDensity - small).toBeLessThan(12);
  });

  it('老调用点不传 searchNodes / mechWeight 也能算（向后兼容）', () => {
    const m = baseMetrics();
    delete m.searchNodes;
    const d = computeDiff(m, { mechTerm: 0.5, baitTerm: 0.2 });
    expect(Number.isFinite(d)).toBe(true);
  });
});

describe('mechCognitiveWeight', () => {
  it('无机制为 0，单机制按烧脑程度递增', () => {
    expect(mechCognitiveWeight([])).toBe(0);
    const w = (m: string) => mechCognitiveWeight([m]);
    expect(w('oneway')).toBeLessThan(w('shard'));
    expect(w('shard')).toBeLessThan(w('keygate'));
    expect(w('keygate')).toBeLessThan(w('portal'));
    expect(w('portal')).toBe(w('ice'));
  });

  it('多机制组合比任一单机制更重，且不超过 1', () => {
    const combo = mechCognitiveWeight(['oneway', 'shard']);
    expect(combo).toBeGreaterThan(mechCognitiveWeight(['shard']));
    expect(mechCognitiveWeight(['portal', 'ice', 'keygate'])).toBeLessThanOrEqual(1);
  });
});

describe('waveOffsetOf · 呼吸波浪', () => {
  it('前 10 关启蒙段不起伏', () => {
    for (let i = 1; i <= 10; i++) expect(waveOffsetOf(i)).toBe(0);
  });

  it('每 10 关一周期：x1~x2 喘息 -6，x3~x5 热身 -1，x6~x8 甜点 +2，x9 精英 +6，x0 Boss +7/+9', () => {
    expect(waveOffsetOf(11)).toBe(-6);
    expect(waveOffsetOf(12)).toBe(-6);
    expect(waveOffsetOf(13)).toBe(-1);
    expect(waveOffsetOf(15)).toBe(-1);
    expect(waveOffsetOf(16)).toBe(2);
    expect(waveOffsetOf(18)).toBe(2);
    expect(waveOffsetOf(19)).toBe(6);
    expect(waveOffsetOf(20)).toBe(7);
    expect(waveOffsetOf(21)).toBe(-6);
    expect(waveOffsetOf(50)).toBe(9);
    expect(waveOffsetOf(2000)).toBe(9);
  });

  it('偏移只会落在预设呼吸梯度集合内', () => {
    for (let i = 1; i <= 2000; i++) expect([-6, -1, 0, 2, 6, 7, 9]).toContain(waveOffsetOf(i));
  });
});

describe('isOnboardingLevel', () => {
  it('前 20 关、各单机制首现头 3 关及第二幕换章头 2 关受保护', () => {
    expect(isOnboardingLevel(1)).toBe(true);
    expect(isOnboardingLevel(20)).toBe(true);
    for (const s of [26, 43, 61, 81]) {
      expect(isOnboardingLevel(s)).toBe(true);
      expect(isOnboardingLevel(s + 2)).toBe(true);
      expect(isOnboardingLevel(s + 3)).toBe(false);
    }
    expect(isOnboardingLevel(101)).toBe(true);
    expect(isOnboardingLevel(102)).toBe(true);
    expect(isOnboardingLevel(103)).toBe(false);
    expect(isOnboardingLevel(600)).toBe(false);
  });
});

describe('resultMilestoneOf · 结算页里程碑进度条', () => {
  it('100 关前冲丹青：目标 100、丹青暖色', () => {
    const m = resultMilestoneOf(37, 38, MILESTONE_ANIM_MS * 2);
    expect(m.target).toBe(DANQING_UNLOCK_LEVEL);
    expect(m.accentDanqing).toBe(true);
    expect(m.label).toContain('鸣沙丹青');
    expect(m.current).toBe(38);
    expect(m.displayRatio).toBeCloseTo(0.38, 5);
  });

  it('首次推进时从 prev/100 缓动到 curr/100', () => {
    const start = resultMilestoneOf(37, 38, 0);
    const mid = resultMilestoneOf(37, 38, MILESTONE_ANIM_MS / 2);
    const end = resultMilestoneOf(37, 38, MILESTONE_ANIM_MS);
    expect(start.displayRatio).toBeCloseTo(0.37, 5);
    expect(mid.displayRatio).toBeGreaterThan(0.37);
    expect(mid.displayRatio).toBeLessThan(0.38);
    expect(end.displayRatio).toBeCloseTo(0.38, 5);
  });

  it('重玩旧关（prev === curr）静态显示，不做动画', () => {
    expect(resultMilestoneOf(50, 50, 0).displayRatio).toBeCloseTo(0.5, 5);
  });

  it('通关第 100 关：进度满、标题变「已解锁」', () => {
    const m = resultMilestoneOf(99, 100, MILESTONE_ANIM_MS);
    expect(m.displayRatio).toBeCloseTo(1, 5);
    expect(m.label).toContain('已解锁');
    expect(m.accentDanqing).toBe(true);
  });

  it('100 关之后切换为下一个百关里程碑（青瓷色）', () => {
    const m = resultMilestoneOf(150, 151, MILESTONE_ANIM_MS);
    expect(m.target).toBe(200);
    expect(m.accentDanqing).toBe(false);
    expect(m.displayRatio).toBeCloseTo(0.51, 5);
  });

  it('刚好踩在整百时进度条是满的而不是 0', () => {
    const m = resultMilestoneOf(199, 200, MILESTONE_ANIM_MS);
    expect(m.displayRatio).toBeCloseTo(1, 5);
    expect(m.target).toBe(200);
  });

  it('比例始终在 [0,1]', () => {
    for (const [p, c] of [[0, 1], [99, 100], [100, 101], [999, 1000], [5, 5]] as const) {
      for (const t of [0, 100, 380, 5000]) {
        const r = resultMilestoneOf(p, c, t).displayRatio;
        expect(r).toBeGreaterThanOrEqual(0);
        expect(r).toBeLessThanOrEqual(1);
      }
    }
  });
});

describe('drawResult · 里程碑条布局', () => {
  /** 记录按钮 y 的最简 ctx mock（只关心返回的按钮位置）。 */
  function makeCtx(): CanvasRenderingContext2D {
    const noop = () => undefined;
    const grad = { addColorStop: noop };
    const target: Record<string, unknown> = {
      createLinearGradient: () => grad,
      createRadialGradient: () => grad,
      measureText: () => ({ width: 10 }),
    };
    return new Proxy(target, {
      get: (t, k: string) => (k in t ? t[k] : noop),
      set: (t, k: string, v) => {
        t[k] = v;
        return true;
      },
    }) as unknown as CanvasRenderingContext2D;
  }

  it('不传 milestone：按钮位置与旧版一致（首个按钮 y = 766）', () => {
    const btns = drawResult(makeCtx(), 37, 15, 14, 41500, null, 0.037, 0);
    expect(btns[0].y).toBe(766);
  });

  it('传了 milestone：按钮整体下移到 824，且最底按钮不越过解锁金签（1174）', () => {
    const ms = resultMilestoneOf(37, 38, MILESTONE_ANIM_MS);
    const btns = drawResult(makeCtx(), 37, 15, 14, 41500, { id: 'mingsha', name: '鸣沙丹青' }, 0.037, 0, false, false, false, ms);
    expect(btns[0].y).toBe(824);
    const bottom = Math.max(...btns.map((b) => b.y + b.h));
    expect(bottom).toBeLessThanOrEqual(1174);
  });

  it('服务端拒绝时不画里程碑条，布局回到旧版', () => {
    const ms = resultMilestoneOf(37, 38, MILESTONE_ANIM_MS);
    const btns = drawResult(makeCtx(), 37, 15, 14, 41500, null, 0.037, 0, false, false, true, ms);
    expect(btns[0].y).toBe(766);
  });
});

describe('mechsForLevel · 机制章节轮换', () => {
  it('前 10 关无机制；前 100 关把 5 种机制巡礼完（首现 11 / 26 / 43 / 61 / 81）', () => {
    for (let i = 1; i <= 10; i++) expect(mechsForLevel(i)).toEqual([]);
    const firstSeen = new Map<string, number>();
    for (let i = 1; i <= 100; i++) {
      for (const m of mechsForLevel(i)) if (!firstSeen.has(m)) firstSeen.set(m, i);
    }
    expect(firstSeen.get('oneway')).toBe(11);
    expect(firstSeen.get('shard')).toBe(26);
    expect(firstSeen.get('keygate')).toBe(43);
    expect(firstSeen.get('portal')).toBe(61);
    expect(firstSeen.get('ice')).toBe(81);
  });

  it('101~500 关每关恰好 2 种机制；501~2000 关穿插素盘单机制、双机制与三机制（1~3 种）', () => {
    for (let i = 101; i <= 500; i++) expect(mechsForLevel(i)).toHaveLength(2);
    let sawMinimalist = false;
    let sawTriple = false;
    for (let i = 501; i <= 2000; i++) {
      const len = mechsForLevel(i).length;
      expect(len).toBeGreaterThanOrEqual(1);
      expect(len).toBeLessThanOrEqual(3);
      if (len === 1) sawMinimalist = true;
      if (len === 3) sawTriple = true;
    }
    expect(sawMinimalist).toBe(true);
    expect(sawTriple).toBe(true);
  });

  it('同一章节内机制组合稳定（第二幕每 40 关、第三四幕每 50 关换组）', () => {
    expect(mechsForLevel(101)).toEqual(mechsForLevel(140));
    expect(mechsForLevel(141)).not.toEqual(mechsForLevel(140));
    expect(mechsForLevel(501)).toEqual(mechsForLevel(550));
    expect(mechsForLevel(551)).not.toEqual(mechsForLevel(550));
  });
});

describe('SIZE_CONFIG / WORLDS · 尺寸阶梯封顶 7×7', () => {
  it('不再统一尺寸，封顶 7×7', () => {
    expect(SIZE_CONFIG.uniform).toBeNull();
    expect(SIZE_CONFIG.cap).toEqual({ w: 7, h: 7 });
  });

  it('起步 4×5，第三幕 6×7，第四幕封顶 7×7，全程不超过 7×7', () => {
    expect(sizeOf(1)).toEqual({ w: 4, h: 5 });
    expect(sizeOf(501)).toEqual({ w: 6, h: 7 });
    expect(sizeOf(1251)).toEqual({ w: 7, h: 7 });
    expect(sizeOf(2000)).toEqual({ w: 7, h: 7 });
    for (let i = 1; i <= 2000; i += 7) {
      const { w, h } = sizeOf(i);
      expect(w).toBeLessThanOrEqual(7);
      expect(h).toBeLessThanOrEqual(7);
    }
  });

  it('世界边界与地图的 7 个诗意世界一致', () => {
    expect(WORLDS.map((w) => [w.from, w.to])).toEqual([
      [1, 10], [11, 25], [26, 42], [43, 60], [61, 100], [101, 500], [501, 2000],
    ]);
  });
});