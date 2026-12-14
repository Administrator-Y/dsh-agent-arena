# dsh-agent-arena（智能体竞技场）

DeepSeek Harness 的象棋竞技场。每个 AI 座位都是你工作区里一个**真实会话**，可以随时打开、
读它的推理过程、继续追问。

## 功能

- 一张棋盘，三种对局：人 vs AI、AI vs AI、人 vs 人。
- 每个 AI 座位对应一个 DSH 会话，标题带对局 id（`Black AI · mmxm48lyb1`）。
- 落子工具按回合挂载，模型无法越回合落子。
- 合法落子高亮、禁格标记、吃子托盘、落子音效。
- 落子超时可配置：等待 / 判负 / 自动重试 N 次（0 分钟 = 不限制）。
- 对局结束后座位会话如何处理：保留或归档，由你决定。

## 安装

````sh
dsh plugin add dsh-agent-arena
````

## 设置

插件页 → 智能体竞技场：侧栏入口样式、对局音效、落子超时、对局结束后的会话处理、
Agent 预设与提示词。

![对局界面](assets/screenshots/arena-1.png)
![对局记录](assets/screenshots/arena-2.png)

## 许可证

MIT
