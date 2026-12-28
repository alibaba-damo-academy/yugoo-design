# 语构设计系统（Yugoo Design）

**AI 帮你实现，语构帮你构思。**

如果你厌倦了“许愿式”的 AI Coding / Working，不想每次都等 AI 做完再反复修改，语构就是为你做的。

[![License: Apache-2.0](https://img.shields.io/badge/License-Apache--2.0-blue.svg)](LICENSE)
[![DeepSeek Harness](https://img.shields.io/badge/DeepSeek_Harness-3964FE)](docs/wiki/install-and-start.md#deepseek-harness)
[![ChatGPT](https://img.shields.io/badge/ChatGPT-0D0D0D)](docs/wiki/install-and-start.md#chatgpt)
[![Codex CLI](https://img.shields.io/badge/Codex_CLI-0D0D0D)](docs/wiki/install-and-start.md#codex-cli)
[![Claude Code CLI](https://img.shields.io/badge/Claude_Code_CLI-D97757)](docs/wiki/install-and-start.md#claude-code-cli)
[![Qoder CLI](https://img.shields.io/badge/Qoder_CLI-6AD86C)](docs/wiki/install-and-start.md#qoder-cli)
[![千问办公 QwenWork](https://img.shields.io/badge/%E5%8D%83%E9%97%AE%E5%8A%9E%E5%85%AC_QwenWork-39D377)](docs/wiki/install-and-start.md#qwenwork)
[![WorkBuddy](https://img.shields.io/badge/WorkBuddy-00C29A)](docs/wiki/install-and-start.md#workbuddy)
[![npm 版本](https://img.shields.io/npm/v/yugoo-design/latest?logo=npm)](https://www.npmjs.com/package/yugoo-design)

[官网](https://yugoo.org/zh/) · [文档](docs/wiki/README.md) · **[快速开始](#快速开始)** · [English](README.md)

![语构设计系统概念图。智能体推荐「智能提问」，用户对报销重审条件的选择关联到流程、角色权限、业务规则、页面设计和验收标准。右侧的独立面板示意其他创作方向。](docs/images/readme-hero.zh.png)

## 什么是语构？

语构是一套构思设计系统，以插件形式运行在你的智能体（Agent）客户端中，帮你理清需求，形成符合你意图的设计方案。

- **不只是一套技能。** 语构会针对设计中的缺口推荐合适的技能，说明何时用、怎么用，引导你逐步完善方案。你也可以继续使用自己喜欢的技能。
- **不止于对话式需求澄清和 UI/UX 设计。** 语构用不同的交互式面板呈现设计的各个部分，方便你直接查看和修改，帮你把零散的想法**看明白、想清楚、说出来**。
- **不止于一次对话。** 设计方案、参考资料和设计决策都保存在同一个工作空间里。即使换了对话或智能体，你也能继续完善同一份设计。
- **不止于编程。** 语构内置面向 Vibe Coding 的 Web App 设计套件（Kit）。你也可以为自己的领域定制设计方法、技能和交互面板。

## 什么时候适合用语构

**为什么不直接在对话里聊需求？** 对话很适合按顺序推进的短期任务。但随着设计变得复杂、对话越来越长、方案不断迭代，就越来越难看清全貌、发现缺口和保持全局一致性。下面这些场景更适合用语构。

| 设计挑战 | 语构如何帮助你 |
| --- | --- |
| 想法很难用文字说清楚 | [为设计构思提供可视化交互](#为设计构思提供可视化交互) |
| 不确定下一步该做什么 | [把想法一步步想清楚](#帮你把想法一步步理清楚) |
| 设计复杂或高度定制的产品 | [保持设计的内部一致性](#帮你保持设计的内部一致性) |
| 设计方案需要持续迭代 | [把设计作为项目来管理](#帮你把设计作为项目来管理) |

### 为设计构思提供可视化交互

语构为每一类设计信息提供合适的交互式图形面板。AI 可以根据你在面板里修改并保存的设计继续工作，不用你再解释一遍。你也可以请 AI 按需要调整面板的内容呈现方式来符合你的使用习惯。

![左侧讨论如何回应客户的修改请求，右侧依次查看功能脑图、业务流程全景、业务对象关系画布、客户反馈字段、角色权限和页面地图](docs/images/readme-core-panels.zh.gif)

### 帮你把想法一步步理清楚

语构的缺口驱动循环会结合你的目标需求、已经保存的设计现场，以及设计套件（如 [Web App Kit](docs/wiki/concepts.md#web-app-kit-的设计任务)）中领域主提示词（Mindset）提供的专业知识，识别设计缺口、建议下一步做什么，并说明原因。**你可以获得保姆式的引导辅助，也可以随时决定什么时候停下设计、开始开发。**

![用户选择让方形海报显示“待确认”。AI 先建议用「角色权限」明确谁能承诺交期，再建议用「通知设计」决定如何告知客户。](docs/images/readme-core-guidance.zh.gif)

### 帮你保持设计的内部一致性

语构的知识图谱（KAG）关联流程、业务规则、权限和页面中的设计决策，让你看清一处改动会影响哪些相关设计。在支持后台执行的客户端，开启自动审查后，语构会检查已保存的设计，提示可能的缺口和不一致，并给出依据，由你决定怎么改。[了解自动审查的工作方式](docs/wiki/concepts.md#自动审查如何工作)。

![浅色 KAG 网络图展示设计关联。自动审查的建议弹窗中，项目负责人需要确认海报交期，权限表却只允许退回补充。语构建议补上确认权限。](docs/images/readme-core-review.zh.gif)

### 帮你把设计作为项目来管理

设计项目（Design Project）把设计方案、参考资料和版本记录保存在一起，换个对话或 AI 助手也能接着做。内置 Git 会记录设计变更。你可以请 AI 比较版本，恢复你指定的内容。开发期间仍可以调整设计，不用从头来过，需要时再请 AI 更新并测试相关代码。

![在 DSH 中切换设计项目，对照业务流程查看对话中的项目目录示例](docs/images/readme-core-project.zh.gif)

**[查看完整案例 · 用语构设计一款客户反馈工具](docs/wiki/collaboration.md)**

## 快速开始

### 安装语构

在你的客户端对话中发送对应的安装提示词。

**DeepSeek Harness（DSH）**

```text
请用当前 DSH 的原生插件管理器安装并启用 @yugoo-design/dsh-design-system-dsh，完成后验证 /yugoo。
```

**[ChatGPT（桌面端 Codex 对话）](docs/wiki/install-and-start.md#chatgpt)**

```text
请在当前桌面端 Codex 对话中安装并启用语构设计系统（Yugoo Design）。优先复用匹配的安装。
如需新装，请按 yugoo-design 的 npm 稳定版说明操作。
在我的主目录下选一个新路径，确保父目录已存在。另选一个回执目录。
用实际的绝对路径替换占位符后运行
pnpm exec yugoo-design install --host codex-desktop --destination <新路径> --receipt-dir <回执目录>
再从我的个人插件目录安装插件。需要我在界面操作时，请告诉我具体步骤。
核对已加载的版本，运行 $yugoo，确认能看到帮助或项目列表。
```

- [Claude Code CLI、WorkBuddy、千问办公 QwenWork 等客户端的安装指南](docs/wiki/install-and-start.md)
- [客户端和版本支持](docs/wiki/hosts.md)

### 创建设计项目

直接告诉 AI 你想做什么。

```text
我想做一个电商网站，请用语构和我一起构思。
```

AI 可以为你创建设计项目，根据你的想法自动选择并激活合适的设计套件（Kit）。

在 DSH 里，也可以依次输入以下命令，新建项目并激活 Web App Kit。

```text
/yugoo new <项目名>
/yugoo kit web_app
```

在 ChatGPT 桌面端的 Codex 对话中，将 `/yugoo` 换成 `$yugoo` 即可。

以刚才的电商网站为例，接着说“帮我梳理顾客从下单到付款的流程”。

在「业务流程」面板选中付款步骤，在「异常与处理」里写下付款失败时的处理方式。保存后，在原对话里问 AI“我刚改了什么？还会影响哪些地方？”看看它的回答是否用到了你刚保存的规则。

### 从现有代码仓库重建设计

在 DSH 对话里输入下面的命令，把占位符换成仓库的完整路径。

```text
/yugoo reconstruct <仓库绝对路径>
```

语构会新建设计项目，原代码仓库保持只读。AI 根据代码还原页面、流程和规则，标明哪些有据可查、哪些是推断、哪些还待核实。你也可以指定只看某个功能。

## 定制你的设计套件

语构在智能体技能的基础上增加结构化设计成果、校验规则和可选的交互式图形面板，形成设计技能包（Bundle）。设计套件（Kit）组合技能包和提供领域专业知识的领域主提示词（Mindset）。**领域专业知识和交互式图形面板都可以定制。** 在设计工作室（Design Studio）里，你可以调整内置的 Web App Kit，也可以创建、预览和分享自己的设计套件与技能包。

已有项目保留自己的套件副本。想采用库里的改动时，可以请 AI 比较差异，只应用你选中的部分。

| 定制对象 | 你可以做什么 |
| --- | --- |
| **设计套件（Kit）** | 组合领域主提示词和设计技能包，为 AI 提供该领域的设计思路和工具。 |
| **领域主提示词（Mindset）** | 告诉 AI [该问什么、考虑哪些因素](packages/skills-web-app/kits/web_app/mindset.md)，以及何时使用或跳过某种方法。 |
| **智能体技能（Agent Skill）** | 教 AI 如何完成一项具体的设计任务。 |
| **设计技能包（Bundle）** | 在技能的基础上增加可保存的结构化设计成果、[校验规则](packages/skills-web-app/bundles/business_rules/validation.yaml)和可选的交互式图形面板。 |

### 给技能加上交互面板

用语构提供的 [design-bundle-creator](.agents/skills/design-bundle-creator/SKILL.md) 技能，把自己或社区编写的技能做成**设计技能包（Bundle）**。AI 沿用原有的设计方法，在 `panel.yaml` 中定义面板的字段和布局。语构用内置组件渲染面板，供你查看、修改和保存结果。

[![设计工作室的业务规则面板预览，左侧是面板定义，右侧是规则列表和规则详情](docs/images/readme-studio-bundle.zh.png)](docs/images/readme-studio-bundle.zh.png)

### 把设计技能包组合成设计套件

用 [design-kit-creator](.agents/skills/design-kit-creator/SKILL.md) 技能，将设计技能包和领域主提示词组合成**设计套件（Kit）**。领域主提示词（Mindset）引导 AI 判断优先级和选择设计方法。

下图展示的旧版 Web App Kit 有独立的「视觉风格」面板。使用新版套件时，可以在「页面设计」中调整视觉风格。

[![设计工作室列出 Web App 设计套件包含的技能包](docs/images/readme-studio.zh.png)](docs/images/readme-studio.zh.png)

## 文档与开发

[常见问题](https://yugoo.org/zh/faq/) · [更新日志](CHANGELOG.md) · [产品路线图](ROADMAP.zh-CN.md) · [版本状态](docs/wiki/preview-status.md)

- **使用语构** · [Wiki](docs/wiki/README.md) · [客户反馈工具教程](docs/wiki/web-app-demo.md) · [使用指南](docs/wiki/usage.md) · [DSH 命令](docs/wiki/commands.md) · [设计交接](docs/design-development-handoff.md)
- **理解设计** · [产品理念](docs/product-vision.md) · [核心概念](docs/wiki/concepts.md) · [术语规范](docs/wiki/terminology.md) · [文档总览](docs/README.md)
- **参与开发** · [开发指南](docs/wiki/development.md) · [架构基线](docs/system-design-baseline.md) · [AGENTS.md](AGENTS.md)

## 参与与反馈

**你改了一处，AI 接下来做了什么？** 如果它漏掉了相关改动，欢迎把这个例子告诉我们。

- **反馈问题。** 在 [GitHub Issues](https://github.com/alibaba-damo-academy/yugoo-design/issues) 提供客户端和语构的版本、复现步骤、预期和实际结果。提出建议时，告诉我们你想完成什么、卡在哪一步。请隐去个人信息和业务数据。
- **第一次贡献。** 修正一处你刚走过的安装步骤，或改进一条教程示例。[首次贡献指南（英文）](CONTRIBUTING.md#your-first-contribution)
- **分享专业方法。** 欢迎贡献 Kit、Bundle、宿主适配、代码、翻译和实例。[贡献指南](CONTRIBUTING.md)

也可以按[反馈指南](docs/wiki/support.md)写信给 [yangjianfeng.yjf@alibaba-inc.com](mailto:yangjianfeng.yjf@alibaba-inc.com)。敏感信息或安全问题请按[安全报告政策](SECURITY.md)私下报告。

## 许可证与作者

本项目由 **YugooDesign Team** 维护。项目自有代码和文档采用 [Apache-2.0](LICENSE)，署名见 [NOTICE](NOTICE)。第三方组件保留各自的许可证和必要声明，见[第三方说明](THIRD_PARTY_NOTICES.md)。
