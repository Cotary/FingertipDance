/**
 * 结算页里程碑进度条的数据计算（纯函数，便于测试）。
 *
 * - 通关数 < 100：目标是「鸣沙·丹青」（第 100 关解锁），用丹青暖色；
 * - 通关数 ≥ 100：目标变成下一个百关里程碑，用青瓷色。
 *
 * 进度条只在**首次推进**（本次通关让 maxLevel 增长）时做缓动；
 * 重玩旧关 prev === curr，静态显示当前进度。
 */
import type { ResultMilestone } from '../ui/hud';

/** 鸣沙·丹青的默认解锁关号（与 `themes/mingsha.ts` 的 unlock.value 保持一致）。 */
export const DANQING_UNLOCK_LEVEL = 100;

/** 进度条涨幅动画时长（ms）。 */
export const MILESTONE_ANIM_MS = 380;

const easeOutCubic = (t: number): number => 1 - Math.pow(1 - t, 3);

/**
 * @param prev      通关前的 maxLevel
 * @param curr      通关后的 maxLevel
 * @param elapsedMs 结算页出现后经过的毫秒数（驱动缓动）
 */
export function resultMilestoneOf(prev: number, curr: number, elapsedMs: number): ResultMilestone {
  const p = Math.max(0, prev);
  const c = Math.max(p, curr);
  const t = c > p ? easeOutCubic(Math.min(1, Math.max(0, elapsedMs / MILESTONE_ANIM_MS))) : 1;

  if (p < DANQING_UNLOCK_LEVEL) {
    const target = DANQING_UNLOCK_LEVEL;
    const from = Math.min(1, p / target);
    const to = Math.min(1, c / target);
    return {
      label: c >= target ? '已解锁 · 鸣沙丹青' : `第 ${target} 关解锁 · 鸣沙丹青`,
      current: c,
      target,
      displayRatio: from + (to - from) * t,
      accentDanqing: true,
    };
  }

  const next = Math.floor(c / 100) * 100 + 100;
  // 刚好踩在整百（如通关第 200 关）时，进度条应该是「满」而不是「0」：
  // 此时 c % 100 === 0，按下一个百关算会退回 0，所以把它当作上一格的满格。
  const base = c % 100 === 0 ? c - 100 : Math.floor(c / 100) * 100;
  const target = c % 100 === 0 ? c : next;
  const ratioOf = (v: number) => Math.min(1, Math.max(0, (v - base) / 100));
  const from = ratioOf(Math.max(p, base));
  const to = ratioOf(c);
  return {
    label: c % 100 === 0 ? `已达成 · 里程碑 ${c}` : `无尽征途 · 里程碑 ${target}`,
    current: c,
    target,
    displayRatio: from + (to - from) * t,
    accentDanqing: false,
  };
}
