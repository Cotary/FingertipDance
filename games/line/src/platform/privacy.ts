import type { PlatformPrivacy, PlatformProfile } from './types';

declare const wx: any;

/**
 * 微信小游戏的合规能力：隐私授权 + 昵称头像。
 *
 * ## 为什么单独一个文件
 *
 * 这两件事都**必须由用户手势或平台弹窗触发**，和 `login` / `request` 那种
 * 后台静默调用不是一类东西。混进 `wechat.ts` 的实现体里，
 * 很容易被人顺手在启动时调一次 —— 那会被微信判定为诱导授权直接拒审。
 *
 * ## 拿不到 API 怎么办：放行，不拦
 *
 * 基础库很老、或者跑在 Web 上时，`wx.getPrivacySetting` 根本不存在。
 * 这种情况下**必须 `resolve(true)`**：
 * 拦下来意味着「老设备永远进不了游戏」，而合规要求的对象是
 * 能弹出授权框的那些版本 —— 弹不出来的时候，平台自己也不会校验你。
 */

/** 一次隐私授权最多等这么久（毫秒）。超时按「未完成」处理，避免首次冷启动卡死。 */
const AUTHORIZE_TIMEOUT_MS = 10_000;

/** 微信隐私授权实现。 */
export const wechatPrivacy: PlatformPrivacy = {
  /**
   * 确保拿到隐私授权。
   *
   * 流程是微信官方给的三步：
   * 1. `wx.getPrivacySetting` 问「需不需要授权」（已同意过就是 `false`，直接放行）
   * 2. 需要 → `wx.requirePrivacyAuthorize` 拉起官方隐私弹窗
   * 3. 用户同意 → success；拒绝 → fail
   *
   * 不做「自己画一个隐私弹窗」：微信的官方弹窗带协议原文入口，
   * 自制的反而容易被判不合规（用户看不到完整条款）。
   */
  ensureAuthorized(): Promise<boolean> {
    // 非微信环境 / 老基础库：不拦
    if (typeof wx === 'undefined' || typeof wx.getPrivacySetting !== 'function') {
      return Promise.resolve(true);
    }

    return new Promise<boolean>((resolve) => {
      let done = false;
      const finish = (ok: boolean) => {
        if (done) return;
        done = true;
        resolve(ok);
      };

      // 超时兜底：授权框被系统挂起（切后台 / 来电）时回调可能永远不来，
      // 没有这个的话启动流程会卡死在一句 await 上，表现是「白屏」。
      const timer = setTimeout(() => finish(false), AUTHORIZE_TIMEOUT_MS);

      wx.getPrivacySetting({
        success: (res: any) => {
          if (!res?.needAuthorization) {
            clearTimeout(timer);
            finish(true);
            return;
          }
          if (typeof wx.requirePrivacyAuthorize !== 'function') {
            // 有 getPrivacySetting 却没有 requirePrivacyAuthorize 的中间版本：
            // 当作不需要，别让玩家卡住。
            clearTimeout(timer);
            finish(true);
            return;
          }
          wx.requirePrivacyAuthorize({
            success: () => {
              clearTimeout(timer);
              finish(true);
            },
            fail: () => {
              clearTimeout(timer);
              finish(false);
            },
          });
        },
        fail: () => {
          // 查询失败（少见）：按「不需要」放行 —— 隐私接口挂了不是玩家的错
          clearTimeout(timer);
          finish(true);
        },
      });
    });
  },

  /** 打开「隐私保护指引」原文（微信自动渲染后台配置的那份）。 */
  openContract(): void {
    if (typeof wx === 'undefined' || typeof wx.openPrivacyContract !== 'function') return;
    wx.openPrivacyContract({
      fail: () => console.warn('[privacy] 打开隐私协议失败（后台未配置隐私保护指引？）'),
    });
  },

  /**
   * 注册「接口触发隐私需求」的监听。
   *
   * 挂在平台对象上（而不是让 `main.ts` 直接 import 本文件的函数）：
   * 直接 import 会把整套 `wx.*` 拖进抖音包 —— 那里根本没有 `wx`。
   */
  installWatcher(): void {
    installPrivacyWatcher();
  },
};

/**
 * 兜住「第三方接口触发隐私需求」的情况。
 *
 * 有些微信接口（读写相册、剪贴板等）在用户**还没同意**隐私协议时会走
 * `wx.onNeedPrivacyAuthorization`，而不是由我们主动调 `requirePrivacyAuthorize`。
 * 不注册这个监听，那些接口会直接失败，而且失败提示和"权限不足"长得一样，很难查。
 *
 * 这里注册一个**只做一件事**的处理：回调里立刻 `resolve()` 不带参数，
 * 把决定权交回平台（微信会弹官方隐私弹窗）。
 * 不自建弹窗的理由同上 —— 官方弹窗才有完整条款。
 *
 * 重复调用无副作用（平台侧只保留最后一次注册的回调）。
 */
export function installPrivacyWatcher(): void {
  if (typeof wx === 'undefined' || typeof wx.onNeedPrivacyAuthorization !== 'function') return;
  try {
    wx.onNeedPrivacyAuthorization((resolve: (arg?: unknown) => void) => {
      // 不带参数 = 交给平台默认处理（官方弹窗）
      try { resolve(); } catch { /* 老基础库可能要求带参，忽略 */ }
    });
  } catch {
    /* 注册失败不影响主流程 */
  }
}

/**
 * 微信昵称头像。
 *
 * ## 两条路，按基础库版本选
 *
 * - `wx.getUserProfile`（2.10.4+）：一次授权同时拿昵称和头像 URL，
 *   也是官方推荐的写法；
 * - `wx.getUserInfo`（更老）：还能用，但新版本返回的是**匿名数据**
 *   （灰头像 + 「微信用户」），所以只当兜底。
 *
 * 都拿不到就返回 `null` —— 调用方保持首字圆球，不要当成错误。
 */
let lastReason: 'privacy_undeclared' | 'cancelled' | 'unsupported' | '' = '';

function classifyFail(err: any): 'privacy_undeclared' | 'cancelled' | 'other' {
  const msg = String(err?.errMsg ?? '').toLowerCase();
  const errno = Number(err?.errno ?? 0);
  if (msg.includes('privacy') || errno === 104 || errno === 112 || errno === 103) {
    return 'privacy_undeclared';
  }
  if (msg.includes('cancel') || msg.includes('deny') || msg.includes('refuse')) {
    return 'cancelled';
  }
  return 'other';
}

/** 微信基础库 3.x 标准方案：弹出居中原生 UserInfoButton，点击或点空白处立即销毁。 */
function requestViaUserInfoButton(
  resolve: (v: { nickname: string; avatar: string } | null) => void,
): void {
  try {
    const sys = wx.getSystemInfoSync?.() ?? { windowWidth: 375, windowHeight: 667 };
    const bw = 236;
    const bh = 48;
    const left = Math.round((sys.windowWidth - bw) / 2);
    const top = Math.round(sys.windowHeight * 0.48);

    const btn = wx.createUserInfoButton({
      type: 'text',
      text: '点击同步微信头像与昵称',
      style: {
        left,
        top,
        width: bw,
        height: bh,
        lineHeight: bh,
        backgroundColor: '#D4AF6A',
        color: '#2A2114',
        textAlign: 'center',
        fontSize: 15,
        borderRadius: 24,
      },
    });

    let settled = false;
    const onOutsideTouch = (e: any) => {
      const t = e?.touches?.[0] ?? e?.changedTouches?.[0];
      if (!t) return;
      const x = Number(t.clientX ?? t.pageX ?? -1);
      const y = Number(t.clientY ?? t.pageY ?? -1);
      if (x >= left && x <= left + bw && y >= top && y <= top + bh) return;
      done(null, 'cancelled');
    };

    const done = (
      val: { nickname: string; avatar: string } | null,
      reason: 'privacy_undeclared' | 'cancelled' | '' = '',
    ) => {
      if (settled) return;
      settled = true;
      lastReason = reason;
      try { btn?.destroy?.(); } catch { /* noop */ }
      try { wx.offTouchStart?.(onOutsideTouch); } catch { /* noop */ }
      resolve(val);
    };

    setTimeout(() => {
      try { wx.onTouchStart?.(onOutsideTouch); } catch { /* noop */ }
    }, 60);

    btn.onTap((res: any) => {
      const nickname = String(res?.userInfo?.nickName ?? '').trim();
      const avatar = String(res?.userInfo?.avatarUrl ?? '').trim();
      if (nickname || avatar) {
        done({ nickname, avatar }, '');
        return;
      }
      console.warn('[profile] UserInfoButton 未拿到资料:', res);
      const kind = classifyFail(res);
      done(null, kind === 'privacy_undeclared' ? 'privacy_undeclared' : 'cancelled');
    });
  } catch (e) {
    console.warn('[profile] createUserInfoButton 异常:', e);
    lastReason = 'unsupported';
    resolve(null);
  }
}

export const wechatProfile: PlatformProfile = {
  lastFailReason() {
    return lastReason;
  },

  request(): Promise<{ nickname: string; avatar: string } | null> {
    lastReason = '';
    return new Promise((resolve) => {
      if (typeof wx === 'undefined') {
        lastReason = 'unsupported';
        resolve(null);
        return;
      }

      const pick = (info: any, allowButtonFallback: boolean) => {
        const nickname = String(info?.nickName ?? info?.nickname ?? '').trim();
        const avatar = String(info?.avatarUrl ?? info?.avatar ?? '').trim();
        // 基础库 2.27.1+ 对 getUserProfile 可能降级返回匿名「微信用户」：若有原生 UserInfoButton 则继续走原生按钮
        if (allowButtonFallback && nickname === '微信用户' && typeof wx.createUserInfoButton === 'function') {
          requestViaUserInfoButton(resolve);
          return;
        }
        // 空昵称 + 空头像 = 用户拒绝或拿到匿名数据，一律当"没拿到"
        if (!nickname && !avatar) {
          lastReason = 'cancelled';
          resolve(null);
        } else {
          lastReason = '';
          resolve({ nickname, avatar });
        }
      };

      if (typeof wx.getUserProfile === 'function') {
        wx.getUserProfile({
          desc: '用于在排行榜和好友榜显示你的昵称与头像',
          success: (res: any) => pick(res?.userInfo, true),
          fail: (err: any) => {
            console.warn('[profile] getUserProfile fail:', err);
            const kind = classifyFail(err);
            if (kind === 'privacy_undeclared') {
              lastReason = 'privacy_undeclared';
              resolve(null);
              return;
            }
            if (kind === 'other' && typeof wx.createUserInfoButton === 'function') {
              requestViaUserInfoButton(resolve);
              return;
            }
            lastReason = 'cancelled';
            resolve(null);
          },
        });
        return;
      }
      if (typeof wx.createUserInfoButton === 'function') {
        requestViaUserInfoButton(resolve);
        return;
      }
      if (typeof wx.getUserInfo === 'function') {
        wx.getUserInfo({
          withCredentials: false,
          success: (res: any) => pick(res?.userInfo, false),
          fail: (err: any) => {
            console.warn('[profile] getUserInfo fail:', err);
            lastReason = classifyFail(err) === 'privacy_undeclared' ? 'privacy_undeclared' : 'cancelled';
            resolve(null);
          },
        });
        return;
      }
      lastReason = 'unsupported';
      resolve(null);
    });
  },
};
