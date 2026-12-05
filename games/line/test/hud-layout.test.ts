import { describe, it, expect } from 'vitest';
import { drawHud, drawPlayFootnote } from '../src/ui/hud';

interface DrawnChar {
  ch: string;
  x: number;
  y: number;
  width: number;
  font: string;
}

/**
 * 极简 Canvas 2D mock：按当前 `ctx.font` 里的字号返回对应字宽。
 *
 * 只有 `measureText` 真正依赖 `ctx.font`，才能抓到「`ctx.restore()` 之后
 * 用默认 10px 字体测宽，导致文字重叠」这类回归。
 */
function makeMockCtx() {
  const drawn: DrawnChar[] = [];
  const stack: string[] = [];
  let font = '10px sans-serif';

  const fontSizeOf = (f: string): number => {
    const m = /(\d+(?:\.\d+)?)px/.exec(f);
    return m ? Number(m[1]) : 10;
  };

  const ctx = {
    get font() {
      return font;
    },
    set font(v: string) {
      font = v;
    },
    fillStyle: '#000',
    textBaseline: 'alphabetic',
    textAlign: 'left',
    save() {
      stack.push(font);
    },
    restore() {
      font = stack.pop() ?? '10px sans-serif';
    },
    measureText(s: string) {
      const px = fontSizeOf(font);
      // 模拟真实字体：汉字约 1em，ASCII 约 0.6em
      let width = 0;
      for (const ch of s) {
        width += ch.charCodeAt(0) > 127 ? px : px * 0.6;
      }
      return { width };
    },
    fillText(ch: string, x: number, y: number) {
      drawn.push({ ch, x, y, width: this.measureText(ch).width, font });
    },
  };

  return { ctx: ctx as unknown as CanvasRenderingContext2D, drawn };
}

describe('HUD · 对局底注与引导关号', () => {
  it('drawPlayFootnote：三段拼接的每个字符严格递增、绝不重叠', () => {
    const { ctx, drawn } = makeMockCtx();
    drawPlayFootnote(ctx, 0);

    const text = drawn.map((d) => d.ch).join('');
    expect(text).toBe('本关重来 0 次 · 零重来 = ★★★');

    for (let i = 1; i < drawn.length; i++) {
      const prev = drawn[i - 1];
      const cur = drawn[i];
      // 空格在 advanceOf 里按 0.25em 算，其余字符按 measureText 宽度算
      const prevAdvance = prev.ch === ' ' ? 19 * 0.25 : prev.width;
      expect(
        cur.x,
        `第 ${i} 个字符「${cur.ch}」(x=${cur.x}) 与前一个「${prev.ch}」(右缘=${prev.x + prevAdvance}) 重叠`,
      ).toBeGreaterThanOrEqual(prev.x + prevAdvance - 0.01);
    }
  });

  it('drawHud：引导关（-1 / -2 / -3）显示为 1/3 · 引导，不再显示负数 -01 关', () => {
    for (const [idx, expectedLv] of [[-1, '1/3'], [-2, '2/3'], [-3, '3/3']] as const) {
      const { ctx, drawn } = makeMockCtx();
      drawHud(ctx, idx, '', 0, 0, null);
      const topLine = drawn.filter((d) => d.y === 116).map((d) => d.ch).join('');
      const subLine = drawn.filter((d) => d.y === 157).map((d) => d.ch).join('');
      expect(topLine).toBe(expectedLv);
      expect(subLine).toBe('引导');
    }
  });

  it('drawHud：正式关仍显示三位补零关号 + 关', () => {
    const { ctx, drawn } = makeMockCtx();
    drawHud(ctx, 37, '', 0, 0, null);
    const topLine = drawn.filter((d) => d.y === 116).map((d) => d.ch).join('');
    const subLine = drawn.filter((d) => d.y === 157).map((d) => d.ch).join('');
    expect(topLine).toBe('037');
    expect(subLine).toBe('关');
  });
});
