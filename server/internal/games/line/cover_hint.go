package line

import (
	"strconv"

	"github.com/gin-gonic/gin"

	"github.com/tupss/f-game/server/internal/core"
)

// hintLevelAllowed 判断玩家能不能为这一关要提示。
//
// 允许「已通关的关」和「正在攻克的下一关」（maxLevel+1）；
// 更靠后的关一律拒绝 —— 否则脚本拿到 token 就能循环调接口把整张关卡表的参考解拉光。
func hintLevelAllowed(levelIdx, maxLevel int) bool {
	return levelIdx >= 1 && levelIdx <= maxLevel+1
}

// NewHintLimiter 创建提示接口的单用户限流器：约每分钟 20 次，允许 10 次突发。
func NewHintLimiter() *core.RateLimiter {
	return core.NewRateLimiter(1.0/3.0, 10)
}

// CoverHintHandler 按参考解给提示（**查表，零计算**）。
//
// ## 为什么要有这个接口
//
// 原来提示是**客户端实时求解**的：每次点「提示」都在主线程跑一遍
// 哈密顿搜索。实测冰块关 / 传送门关上会超时（剪枝失效），
// 表现为「这一关暂时给不出提示」。
//
// 现在参考解随关卡一起下发，玩家路径是参考解前缀时
// 直接切后缀 —— **O(1)，永远给得出**。
//
// ## 数据来源
//
// 优先数据库（可热更），没有则回落内置表。数据库为空时（本地开发常见）
// 必须能落到内置表 —— 否则提示接口在开发环境全线失效。
//
// ## 走岔了怎么办
//
// 玩家走岔时参考解接不回来（强行回退会让线突然倒退，体验极差）。
// 这时返回 `fromReference = false`，由客户端提示「这条线走不通了」。
//
// ## 安全
//
// 接口挂在鉴权组下（`auth`）。参考解**只在这里返回给客户端**，
// 但它已经是客户端能通过求解得到的东西（提示本身就是答案），
// 真正的防线是「关卡表下发时剥离解」—— 玩家不能靠读表白嫖通关。
func CoverHintHandler(db *CoverLevelDB) gin.HandlerFunc {
	return CoverHintHandlerGuarded(db, nil, nil, true)
}

// CoverHintHandlerGuarded 在 `CoverHintHandler` 之上加两道防线：
//
//   - **单用户频控**：`limiter` 非空时按 uid 限流，防止脚本批量拉参考解；
//   - **未解锁关拦截**：`userDB` 非空且不是调试环境时，只允许
//     `levelIdx <= max_level+1`。查库失败时**放行**（提示不是关键写路径，
//     不能因为一次查询失败就让玩家拿不到提示）。
func CoverHintHandlerGuarded(db *CoverLevelDB, userDB *core.DB, limiter *core.RateLimiter, debugEnabled bool) gin.HandlerFunc {
	return func(c *gin.Context) {
		var req struct {
			LevelIdx int `json:"levelIdx"`
			/** 玩家已走过的格（拍平索引序列，含线头）。 */
			Walked []int `json:"walked"`
		}
		if err := c.ShouldBindJSON(&req); err != nil {
			core.Fail(c, core.CodeBadRequest, "参数错误: "+err.Error())
			return
		}

		uid := core.UIDFromContext(c)
		if limiter != nil && uid > 0 && !limiter.Allow(strconv.FormatInt(int64(uid), 10)) {
			core.Fail(c, core.CodeRateLimit, "提示请求过于频繁，请稍后再试")
			return
		}
		if userDB != nil && !debugEnabled && uid > 0 {
			var maxLevel int
			if err := userDB.QueryRow("SELECT max_level FROM users WHERE id=$1", uid).Scan(&maxLevel); err == nil {
				if !hintLevelAllowed(req.LevelIdx, maxLevel) {
					core.Fail(c, core.CodeForbidden, "该关卡尚未解锁")
					return
				}
			}
		}

		hint, err := db.HintByReference(c.Request.Context(), req.LevelIdx, req.Walked)
		if err == ErrLevelNotFound {
			// 数据库没有这一关 → 回落内置表
			hint = hintFromBuiltin(req.LevelIdx, req.Walked)
		} else if err != nil {
			core.Fail(c, core.CodeInternal, "查询提示失败: "+err.Error())
			return
		}

		if hint == nil {
			core.Fail(c, core.CodeLevelNotFound, "关卡不存在")
			return
		}

		core.OK(c, gin.H{
			"idx":           hint.Idx,
			"cells":         hint.Cells,
			"fromReference": hint.FromReference,
		})
	}
}

// hintFromBuiltin 用内置表算提示（与 `HintByReference` 同一套纯逻辑）。
//
// 关不存在 / 缺参考解时返回 nil。
func hintFromBuiltin(idx int, walked []int) *CoverDBHint {
	lv := CoverLevels.Get(idx)
	if lv == nil {
		return nil
	}
	if lv.Solution == "" {
		return &CoverDBHint{Idx: idx, Cells: []int{}}
	}
	sol, err := DecodeCoverSolution(lv.Solution, lv.W)
	if err != nil {
		return nil
	}
	hint := HintFromReference(sol, lv.StartAt, walked)
	hint.Idx = idx
	return hint
}
