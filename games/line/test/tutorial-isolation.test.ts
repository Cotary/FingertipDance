import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * 引导关**不能**污染正式进度 —— 用源码断言锁住这条。
 *
 * ## 为什么这类规则要源码断言
 *
 * 「引导关不写 maxLevel / 不给星 / 不上报服务端」是**流程顺序**问题，
 * 纯函数测不出来（它分散在 `enterLevel` / `onWin` / 结算页三条路径上）。
 * 而它一旦被后人改回去，表现是静默的：
 *
 * - 引导第 3 关通关 → `maxLevel` 被写成 -3 → 玩家进正式游戏时
 *   第 1 关变成"已通关"，直接从第 2 关开始；
 * - 或者星级表里多出 `"-1": 3`，地图页画出不存在的关卡。
 *
 * 这些都不会报错，只会在上线后被玩家发现"我的进度怎么怪怪的"。
 */

const here = dirname(fileURLToPath(import.meta.url));
const MAIN = readFileSync(resolve(here, '../src/main.ts'), 'utf8');
const TUTORIAL = readFileSync(resolve(here, '../src/game/tutorial.ts'), 'utf8');
const API = readFileSync(resolve(here, '../src/net/api.ts'), 'utf8');

describe('引导关与正式进度隔离', () => {
  it('`enterLevel` 先分流引导关，再走正式的越界检查', () => {
    // 顺序很重要：正式分支第一行就是 `idx < 1` 的越界拦截，
    // 引导关号是负数，分流必须在它**之前**。
    const enter = MAIN.slice(MAIN.indexOf('async function enterLevel'));
    const tutIdx = enter.indexOf('tutorialByIndex(idx)');
    const boundsIdx = enter.indexOf('idx < 1 || idx > totalLevelCount()');
    expect(tutIdx).toBeGreaterThan(-1);
    expect(boundsIdx).toBeGreaterThan(-1);
    expect(tutIdx).toBeLessThan(boundsIdx);
  });

  it('通关回调优先分给引导，且引导分支在挑战/正式之前', () => {
    // 分派点本身没有 `e.type === 'win'` 这行（它在上面更早的分支里），
    // 所以按「三个调用的相对顺序」断言，而不是按某个标记切片。
    const tut = MAIN.indexOf('if (tutorialLevel) onTutorialWin()');
    const chal = MAIN.indexOf('onChallengeWin(e.steps');
    const normal = MAIN.indexOf('onWin(e.steps');
    expect(tut).toBeGreaterThan(-1);
    expect(chal).toBeGreaterThan(-1);
    expect(normal).toBeGreaterThan(-1);
    expect(tut).toBeLessThan(chal);
    expect(tut).toBeLessThan(normal);
  });

  it('引导通关不调用任何上报接口', () => {
    const fn = MAIN.slice(
      MAIN.indexOf('function onTutorialWin'),
      MAIN.indexOf('function advanceTutorial'),
    );
    expect(fn).not.toContain('reportCoverProgress');
    expect(fn).not.toContain('reportCoverSkip');
    expect(fn).not.toContain('reportCoverChallenge');
    // 星级也不能写：引导关不在星级表里
    expect(fn).not.toContain('setStar');
    expect(fn).not.toContain('clearStar');
  });

  it('引导通关不推进 maxLevel / pendingLevel', () => {
    const fn = MAIN.slice(
      MAIN.indexOf('function onTutorialWin'),
      MAIN.indexOf('function advanceTutorial'),
    );
    expect(fn).not.toContain('pendingLevel');
    expect(fn).not.toContain('maxLevel:');
  });

  it('引导关不弹插屏广告（新玩家第一局就弹，体验和收益都亏）', () => {
    const fn = MAIN.slice(
      MAIN.indexOf('function onTutorialWin'),
      MAIN.indexOf('function advanceTutorial'),
    );
    expect(fn).not.toContain('showInterstitial');
  });

  it('结算页把引导排在正式之前', () => {
    const idxTut = MAIN.indexOf("phase === 'result' && tutorialResult && tutorialLevel");
    const idxNormal = MAIN.indexOf("phase === 'result' && resultData");
    expect(idxTut).toBeGreaterThan(-1);
    expect(idxTut).toBeLessThan(idxNormal);
  });

  it('「下一关」不能写成 idx + 1（引导关号是负数递减的）', () => {
    const fn = MAIN.slice(MAIN.indexOf('function advanceTutorial'), MAIN.indexOf('function syncHomeState'));
    expect(fn).not.toMatch(/idx\s*\+\s*1/);
    expect(fn).toContain('nextTutorialIdx');
  });
});

describe('引导关定义', () => {
  it('关号全为负数（与正式关 1..1000 不重叠）', () => {
    expect(TUTORIAL).toContain('TUTORIAL_BASE = -1');
  });

  it('引导完成要落库：本地 + 服务端两份', () => {
    // 服务端
    expect(API).toContain('/api/tutorial/done');
    // 本地
    expect(MAIN).toContain('setTutorialDone()');
  });

  it('登录后把本地与服务端的完成状态取并集，不是覆盖', () => {
    expect(MAIN).toContain('progress.current.tutorialDone || !!loginRes.tutorialDone');
  });

  it('本地已完成但服务端不知道时，登录后补报一次', () => {
    expect(MAIN).toContain('progress.current.tutorialDone && !loginRes.tutorialDone');
  });
});

describe('引导关的界面元素（这轮实测发现的三个问题）', () => {
  it('关号负数不能 padStart（会得到 "0-1" 而不是 "-01"）', () => {
    // `String(-1).padStart(3,'0')` === "0-1" —— 界面上显示成「0-1 关」
    expect(String(-1).padStart(3, '0')).toBe('0-1');

    // 正确做法：取绝对值补零，再把负号放回去
    const fmt = (i: number) => (i < 0 ? '-' + String(-i).padStart(2, '0') : String(i).padStart(3, '0'));
    expect(fmt(-1)).toBe('-01');
    expect(fmt(-3)).toBe('-03');
    expect(fmt(47)).toBe('047');
    expect(fmt(1000)).toBe('1000');
    // HUD 里必须用这个写法
    const hud = readFileSync(resolve(here, '../src/ui/hud.ts'), 'utf8');
    // 引导关现在显示为「1/3 · 引导」，不再把负数关号直接展示给玩家
    expect(hud).toContain('${-levelIdx}/${TUTORIAL_COUNT}');
    expect(hud).toContain("'引导'");
  });

  it('引导关不显示「跳过」与「提示」', () => {
    // 跳过会走 onWin(-1,...) 把负数关号当正式关上报 → 服务端拒 → 玩家看到
    // 「这一笔没能记上」，而引导关根本没成绩可记。
    // 提示要花一次激励视频额度，而 3×3 纯空格看一眼就会。
    expect(MAIN).toContain('!tutorialLevel && !challenge && featureOn(\'skip\')');
    expect(MAIN).toContain('!tutorialLevel && featureOn(\'hint\')');
  });

  it('没有跳过时「返回」居中占满整行（否则左边空一块像按钮没加载）', () => {
    expect(MAIN).toContain('backHomeBtnFull');
    // 整宽 = 页级出血内，从 44 起到右 44
    expect(MAIN).toContain('w: DESIGN_W - 88');
  });

  it('引导关图例只画本关真实出现的类型（否则剧透后面三关）', () => {
    // 第 1 关是 3×3 纯空格：七个图例里六个不存在，全画出来会让新玩家
    // 以为要先学会传送门/冰面
    expect(MAIN).toContain('tutorialLegendOf');
    expect(MAIN).toContain('tutorialLevel ? 900 : 1008');
  });

  it('引导图例不再兜底塞「墨石」（纯空格关连石头都没有）', () => {
    // 只取函数体（跳过注释），断言末尾是纯 filter、没有"至少给一枚"的兜底
    const mainSrc = MAIN;
    const start = mainSrc.indexOf('function tutorialLegendOf');
    const body = mainSrc.slice(start, mainSrc.indexOf('\n}', start));
    const code = body.split('\n').filter((l) => !l.trim().startsWith('//')).join('\n');
    expect(code).toContain('return LEGEND_META.filter((m) => present.has(m.type))');
    expect(code).not.toMatch(/if \(out\.length === 0\)|out\.length > 0 \? out/);
  });
});
