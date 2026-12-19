# 时间账本

[English](README.en.md)

像柳比歇夫那样记账一样记录时间：开始计时，停下来时写明刚做了什么；把一周、一月的事和 Deadline 放进计划；再从今天、这一周、这个月或任意一段日子回看时间去了哪里。玩法改写自 [Tally](https://github.com/miaobianzhang/tally)，界面全部使用 [NextTodo](https://github.com/JunieXD/NextTodo) 自带的组件、主题变量与卡片/列表样式。

- **计时**：一个大按钮开始，到点再按一下结束；停下来后顺手填上活动名称、选个分类就记下了。忘了停的时段会一直等着，不会丢；也可以丢弃。计时中点“接下来”顶部或托盘里的时段即可直接结束并记账。
- **从计划或事项开始**：在计划里点一条未完成的事，或在任意事项的菜单里选“开始计时”，计时会带上它的名字和分类，记完仍是原来那件事。
- **计划**：周计划（按周翻看）、月计划和 Deadline 三张卡片，周/月可以左右翻页、点中间直接跳到某一周或某月并一键回到本周/本月；Deadline 显示“今天截止”“3 天后截止”或“逾期 N 天”。完成打勾、划掉后沉到底部，也能删除。在设置里可以隐藏不需要的区块、调整三个区块的先后。
- **今日分析**：今日总时长与学习/工作占比，按活动画出的环图（点图例或在环上点一下可高亮），以及一条按真实时间落位的当天时间轴；点时间轴上的色块可以查看那一段的详情并改名、换分类。
- **周分析 / 月分析**：总量、日均、专注占比，分类分布环图，按天的堆叠柱状图与趋势折线（虚线为全部活动，实线为学习+工作，因为睡觉、通勤等整天都在，只看它俩更有意义），以及一周的时间轴。月分析可以切换 7 / 14 / 30 天窗口，图表可左右滑动并回到“最新”。
- **自定义分析**：自选起止日期（最长 5 年），其余统计与月分析相同。
- **分类**：预置工作、学习、休息、运动、生活、其他，可改名、换颜色与图标、调整顺序、标记是否计入“学习+工作”、停用后恢复，或删除；已用过的分类停用后记录仍保留。
- **日历标记**：打开后把每天的记录总时长（如 `2.5h`）写到 NextTodo 日历的日期下。
- **备份**：可导出/导入与 Tally 备份相同结构（schemaVersion 2）的 JSON，和 Tally 互相认得；也可导出带 BOM 的 CSV 记录表（防表格公式注入）。导入按 `originalId` 合并，同一条记录以更新时间较新者为准。数据随 NextTodo 账号同步，导出的文件请自行妥善保存。

## 安装

在 NextTodo 的“设置 → 插件 → 添加插件”里贴本仓库地址，或从文件安装 `dist/time-ledger-<版本>.zip`（即 `dist/plugin.zip` 的副本）。需要 NextTodo 插件 API 1.2 及以上。

## 开发

须安装 Node.js 22.12 或更新的版本。

| 命令 | 做什么 |
|---|---|
| `npm run dev` | 改了文件就重新打包，在 `http://127.0.0.1:5174` 给 NextTodo 的开发者模式用 |
| `npm run build` | 检查类型，打出 `dist/plugin.zip` 与带版本号的 `dist/time-ledger-<版本>.zip` |
| `npm run check` | 检查插件包；加上 `-- --strict` 时不合开发规范也算不过 |

源码在 `src/`：

- `shared/`：数据模型与读写（`store.ts`）、统计（`analytics.ts`、`timeline.ts`）、日期与格式、备份合并（`backup.ts`）、日历标记（`marks.ts`）、文案（`i18n.ts`）。
- `ui/`：图例与卡片（`widgets.ts`）、环图（`donut.ts`）、柱状/折线图与缩放（`charts.ts`、`chartkit.ts`）、时间轴（`timeline.ts`）、几何（`layout.ts`）。
- `views/`：计时、计划、分析三个标签页；`dialogs/`：记录、计划、计划设置、分类、日期区间、某一天；`panel.ts` 是“接下来”与托盘的计时条，`settings-page.ts` 是设置页，`main.ts` 是页面入口与事项菜单项。

时间记录保存在插件自己的隐藏文件夹里，每条都是一条已完成的事项：活动名是标题，`description` 里带开始时间与分类；计划保存在三个可编辑文件夹中。这样它们也会出现在 NextTodo 的搜索、同步与备份里。

## 发布

1. 改 `plugin.json` 的 `version`，提交；`package-lock.json` 保留并一起提交。
2. 打标签并推送，标签说明就是更新说明：`git tag -a v1.0.1 -m "……"`、`git push origin v1.0.1`。
3. GitHub Actions 检查后发 Release，附上 `plugin.zip`。

## 致谢

- [Tally](https://github.com/miaobianzhang/tally)：计时、计划与分析玩法的来源。
- [NextTodo](https://github.com/JunieXD/NextTodo) 及其[插件模板](https://github.com/JunieXD/nexttodo-plugin-template)：宿主、组件与构建工具。
