# 语构安装与启动指南

[返回快速开始](../../README.zh-CN.md#快速开始) · [English](install-and-start.en.md)

选你正在用的客户端。只需安装一次，以后从右侧的入口启动。

| 客户端 | 启动语构 |
| --- | --- |
| [DeepSeek Harness](#deepseek-harness) | 在对话中输入 `/yugoo` |
| [ChatGPT 桌面端的 Codex](#chatgpt) | 在 Codex 对话中输入 `$yugoo` |
| [Codex CLI](#codex-cli) | 启动 `codex`，输入 `$yugoo` |
| [Claude Code CLI](#claude-code-cli) | 启动 `claude`，输入 `/yugoo-design:yugoo` |
| [Qoder CLI](#qoder-cli) | 启动 `qodercli`，输入 `/yugoo-design:yugoo` |
| [千问办公 QwenWork](#qwenwork) | 在任务中选择 `yugoo` 技能 |
| [WorkBuddy](#workbuddy) | 在对话中选择 `yugoo` 技能 |

Claude Code CLI 请按下方说明安装插件。通过 MCP 接入 Cursor 的方式尚未验证。

先确认客户端能正常对话和调用工具。复制对应的提示词，发到客户端的对话框里，按提示授权。使用 npm 安装时需要 Node.js 22.19.0 或更高版本及 pnpm。安装完成后保留安装目录和回执，更新时还会用到。不同版本支持的平台见[兼容说明](hosts.md)。

## DeepSeek Harness

语构 `0.4.0` 候选版主要在 DSH `0.3.0-rc.4` 上测试，在 `0.2.2-rc.3` 上检查插件加载、新建项目、打开面板和项目目录。`0.1.x` 从 `0.1.7-alpha.1` 起保留兼容范围，本轮未复测。详见[宿主指南](hosts.md#deepseek-harness)。

在要使用语构的 DSH 对话里发送这句话。

```text
请用当前 DSH 的原生插件管理器安装并启用 @yugoo-design/dsh-design-system-dsh，完成后验证 /yugoo。
```

如果当前对话无法调用插件管理器，在侧栏打开 **插件 → 添加插件**，粘贴下面的包名，安装并启用。

```text
@yugoo-design/dsh-design-system-dsh
```

**启动**　在插件列表确认语构正在运行。按客户端提示决定是否重启。回到对话输入 `/yugoo`，看到项目命令列表即可开始。若找不到命令，在同一配置下新开对话再试。

继续已有项目时，先输入 `/yugoo list`，再把项目名填入 `/yugoo open <项目名>`。如果想用命令新建项目，依次输入 `/yugoo new <项目名>` 和 `/yugoo kit web_app`。然后直接描述想法，无需再次新建项目。

**更新已有安装**　如果当前安装由 DSH 官方插件管理器管理，可以用以下命令更新聚合包。

```text
dsh plugin --profile web add --workspace-root --save-exact @yugoo-design/dsh-design-system-dsh@<exact-version>
```

将 `web` 换成现有的 profile 名称，将 `<exact-version>` 换成已发布的稳定版精确版本号。如果 `latest` 指向预发布版，先停止更新并确认版本。按 DSH 提示完成启用，在插件列表核对实际加载版本，再输入 `/yugoo` 验证。

## ChatGPT

适用于支持插件的 ChatGPT 桌面端 Codex 对话。网页版聊天没有这个安装入口。在桌面端的 Codex 对话里发送下方提示词。

```text
请在当前桌面端的 Codex 中安装语构。
检查 Node.js 和 pnpm，复用匹配的安装。
需要下载时，解析 yugoo-design 的 npm latest，若为预发布版则停止。
如需安装，在工作区、项目和客户端配置目录外为该版本建独立持久目录，
在其中用实际版本执行 pnpm add --save-exact yugoo-design@<精确版本>。
读取 node_modules/yugoo-design/README.md，运行 pnpm exec yugoo-design --help。
按本版要求运行 pnpm exec yugoo-design install --host codex-desktop，准备个人插件目录并保存回执。
用当前用户与配置的 codex plugin add 安装返回的插件，或告诉我如何在插件面板启用。
保留已有项目、其他插件和设置。
确认已加载版本并验证 $yugoo。
```

**启用**　如果需要手动操作，在桌面端插件面板中找到个人目录里的 Yugoo Design，安装并启用。按提示重新加载应用。

**启动**　在 Codex 对话中输入 `$yugoo`，或从技能列表选择 Yugoo Design 下的 `yugoo`。查看帮助或项目列表。如果已生成插件目录却找不到技能，确认安装和启用时使用了同一用户和配置。

## Codex CLI

先确认[当前版本支持你的平台和 Codex CLI 版本](hosts.md#codex-cli)，再在终端运行 `codex`。在打开的 Codex 对话里发送下方提示词。

```text
请为当前 Codex CLI 持久安装语构。
检查实际使用的 Codex 版本、平台、Node.js 和 pnpm。
复用匹配的安装。
需要下载时，解析 yugoo-design 的 npm latest，若为预发布版则停止。
如需安装，在工作区、项目和客户端配置目录外为该版本建独立持久目录，
在其中用实际版本执行 pnpm add --save-exact yugoo-design@<精确版本>。
读取 node_modules/yugoo-design/README.md，运行 pnpm exec yugoo-design --help。
按本版要求运行 pnpm exec yugoo-design install --host codex，补齐执行文件、回执目录等参数，完成注册和运行检查。
保留项目和已有配置。
版本不支持或注册来源不明时停止并说明原因。
验证 $yugoo 和一次 MCP 工具调用。
```

**启动**　退出并重新运行 `codex`。输入 `$yugoo`，让它列出设计项目。列表可以为空。若技能只在安装时的临时会话可见，检查持久注册是否完成。

## Claude Code CLI

在终端运行 `claude`。在 Claude Code 对话里发送下方提示词。

```text
请为当前用户的 Claude Code CLI 安装语构。
检查 Claude 执行文件、Node.js 和 pnpm。
复用匹配的安装。
需要下载时，解析 yugoo-design 的 npm latest，若为预发布版则停止。
如需安装，在工作区、项目和客户端配置目录外为该版本建独立持久目录，
在其中用实际版本执行 pnpm add --save-exact yugoo-design@<精确版本>。
读取 node_modules/yugoo-design/README.md，运行 pnpm exec yugoo-design --help。
按本版要求运行 pnpm exec yugoo-design install --host claude-code，补齐 --claude-executable 和 --receipt-dir，完成用户级插件安装。
保留项目和其他插件，不覆盖来源不明的注册项。
验证 /yugoo-design:yugoo 和一次 MCP 工具调用。
```

**启动**　重新运行 `claude`，输入 `/yugoo-design:yugoo`，让它列出项目。若命令没有出现，在插件列表里检查当前用户是否已启用 `yugoo-design`。

## Qoder CLI

在终端运行 `qodercli`。在 Qoder 对话里发送下方提示词。

```text
请为当前用户的 Qoder CLI 安装语构。
检查 qodercli 的路径、当前配置、Node.js 和 pnpm。
复用匹配的安装。
需要下载时，解析 yugoo-design 的 npm latest，若为预发布版则停止。
如需安装，在工作区、项目和客户端配置目录外为该版本建独立持久目录，
在其中用实际版本执行 pnpm add --save-exact yugoo-design@<精确版本>。
读取 node_modules/yugoo-design/README.md，运行 pnpm exec yugoo-design --help。
按本版要求运行 pnpm exec yugoo-design install --host qoder，完成用户级安装并保留回执。
再按帮助补齐参数，运行 pnpm exec yugoo-design check-runtime --host qoder。
保留现有设置，报告注册与运行检查结果，验证 /yugoo-design:yugoo 和一次 MCP 工具调用。
```

**启动**　重新运行 `qodercli`，输入 `/yugoo-design:yugoo`，让它列出项目。若命令可见但工具不可用，请让 AI 查看 `check-runtime` 的输出。

## QwenWork

在千问办公中新建任务，发送下方提示词。

```text
请在当前千问办公客户端安装语构。
检查本机运行环境、Node.js 和 pnpm。
复用匹配的安装。
需要下载时，解析 yugoo-design 的 npm latest，若为预发布版则停止。
如需安装，在工作区、项目和客户端配置目录外为该版本建独立持久目录，
在其中用实际版本执行 pnpm add --save-exact yugoo-design@<精确版本>。
读取 node_modules/yugoo-design/README.md，运行 pnpm exec yugoo-design --help。
运行 pnpm exec yugoo-design install --host qwenwork，自行核对运行时并补齐路径、输出目录与套件版本，保存回执。
优先通过客户端导入套件。
若需手动操作，给出 ZIP 和连接器配置文件路径。
遵守组织策略，复用可用的 design-system 连接器，只启用一个。
分别确认套件加载和一次 MCP 工具调用成功。
```

**需要手动导入时**

1. 打开 **Extensions → Expert Kits → Add → Upload suite**，选择生成的 `yugoo-design.zip`，安装并启用。
2. 检查 `design-system` 连接器。已有可用连接就跳过这一步。确需单独导入时，在 **Extensions → Connectors → Add → Paste JSON configuration** 粘贴生成的 `design-system-mcp.json` 内容并启用。

**启动**　在任务的技能菜单选择 `yugoo`，请它列出设计项目。如果当前任务找不到工具，新建任务再试，并确认连接器已启用。

## WorkBuddy

在 WorkBuddy 对话里发送下方提示词。

```text
请在当前 WorkBuddy 中安装语构。
检查本机运行环境、Node.js 和 pnpm。
复用匹配的安装。
需要下载时，解析 yugoo-design 的 npm latest，若为预发布版则停止。
如需安装，在工作区、项目和客户端配置目录外为该版本建独立持久目录，
在其中用实际版本执行 pnpm add --save-exact yugoo-design@<精确版本>。
读取 node_modules/yugoo-design/README.md，运行 pnpm exec yugoo-design --help。
按本版要求运行 pnpm exec yugoo-design install --host workbuddy，准备持久的本地市场目录和套件版本，保存回执。
给出 nativeImport.market 的实际目录和导入步骤，保留原有配置。
启用后确认插件加载并验证一次 MCP 工具调用。
```

**导入**　在 **Skills → Skill Market → Suites → +（Add Marketplace）** 选择返回的市场目录，在市场里安装并启用 Yugoo Design。保留这个目录，后续更新时在同一市场先刷新，再更新插件。

**启动**　在新对话的技能菜单选择 `yugoo`，请它列出设计项目。若只看到了市场，请确认其中的 Yugoo Design 插件也已安装并启用。

## 第一次使用

打开语构后，可以参考[快速开始](../../README.zh-CN.md#快速开始)里的示例，说说自己的想法。已有项目时，可以直接说「列出我的语构项目」，再按名称打开。在面板里修改一处可编辑的内容并保存，回到原对话，看看你的改动如何影响后续设计。

若安装未完成，请保留客户端版本、使用的平台和出错步骤，查阅[安装与更新](../../packages/companion/HOSTS.md)或[故障排查](troubleshooting.md)。
