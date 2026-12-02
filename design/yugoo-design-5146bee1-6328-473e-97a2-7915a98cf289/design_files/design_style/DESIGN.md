---
version: alpha
name: "语构设计系统"
---

<!-- Generated from design_style.json. Update canonical state, not this projection. -->

## Overview

让人看清方案、表达取舍并连续改写的设计工作区

## brand

```json
{
  "name": "语构设计系统",
  "name_en": "Yugoo Design"
}
```

## colors

```json
{
  "primary": "#7c5af6",
  "background": "#ffffff",
  "surface": "#f7f7f7",
  "text": "#272727",
  "textSecondary": "#4c4c4c",
  "border": "#dfdfdf",
  "secondary": "#4c4c4c",
  "accent": "#7c5af6",
  "primaryLight": "#eee9fb",
  "primaryDark": "#7c5af6"
}
```

## semantic colors

```json
{
  "success": "#199b51",
  "warning": "#c85f04",
  "error": "#d65350",
  "info": "#367abd"
}
```

## typography

```json
{
  "bodyFont": "var(--font-main, var(--ds-font-main, system-ui, sans-serif))",
  "headingFont": "var(--font-main, var(--ds-font-main, system-ui, sans-serif))",
  "baseFontSize": "14px",
  "lineHeight": "1.6",
  "headingWeight": "600",
  "supportingTextSize": "12px",
  "compactBodySize": "13px",
  "fontSizeXs": "12px",
  "fontSizeSm": "13px",
  "fontSizeMd": "14px",
  "fontSizeLg": "18px",
  "fontSizeXl": "24px",
  "fontSize2xl": "24px",
  "lineHeightTight": "1.25",
  "lineHeightRelaxed": "1.6",
  "monoFont": "ui-monospace, monospace"
}
```

## hierarchy

```json
{
  "page_title": "共享页面标题使用14px/20px及对应标题角色；记录标题、组标题和正文各由既有语义角色确定，不在Bundle重设字表。",
  "body": "普通阅读与编辑同一角色；正文14px，内容槽紧凑时13px；专业画布符号按领域呈现。",
  "supporting_text": "说明与状态保留12px下限、次要颜色和足够行高；长正文不能靠缩字或固定裁切变短。",
  "studio_title": "Studio详情标题沿其已确认18px/24px、500字重的专用角色；不把普通页面14px角色覆盖到此。"
}
```

## layout

```json
{
  "mode": "sidebar",
  "content_width": "full",
  "density": "compact"
}
```

## spacing

```json
{
  "base": "4px",
  "scale": [
    "4px",
    "8px",
    "12px",
    "16px",
    "20px",
    "24px"
  ]
}
```

## elevation

```json
{}
```

## components

```json
{
  "borderRadius": "8px",
  "buttonStyle": "复用共享Button的普通、轻量和图标操作变体，原反馈与焦点语义不变。 页面预览工具栏的按钮及连接/尺寸选择使用12px、400字重，不继承14px、600字重的工作区标题；原控件热区和普通表单字号各有角色，不用一条标题栏全按钮规则覆盖。",
  "inputStyle": "常规单行36px、参数inspector32px；颜色与字体继承共享语义，不把普通输入框尺寸套到所有控件。 普通字段标题依次为名称、声明中的必填星号、有内容的帮助图标；标记与无障碍要求沿既有required/required_in及所属分区，真实保存校验由schema/validation负责。对象可编辑标题不重复加可见星号，编辑控件保留真实无障碍要求。同名字段与分组只呈现一次标记和帮助。",
  "cardStyle": "记录卡保留轻边界；具名内容组使用语义灰色表面，不逐字段堆卡片。",
  "iconAction": "普通可见glyph16×16px、点击目标32×32px；图形与热区分别定义。",
  "scope": "这是语构设计系统自身工具界面；不改写用户设计产物的品牌与颜色。",
  "shadowDepth": "none"
}
```

## component patterns

```json
{
  "workspace_navigation": {
    "description": "所有Kit共用侧栏/树；导航和正文各自拥有滚动区域，长内容末尾可达，不另加整页嵌套滚动。长名称保留可读层级，切换不丢草稿。Panel顶部保持固定高度，宽度不足时整体隐藏项目名、U/S/T及过期提示组成的信息行，不换行撑高；错误沿受影响操作的已有反馈位置呈现，不占该信息位置。",
    "anatomy": [
      "工作区身份",
      "结构导航",
      "选中记录内容",
      "现有全局保存操作"
    ],
    "variants": [
      "DSH嵌入",
      "Companion完整会话",
      "Companion仅面板",
      "Studio预览"
    ],
    "states": [
      "选中",
      "展开/收起",
      "只读",
      "缺少可用定义"
    ]
  },
  "record_read_edit": {
    "description": "先让产品经理理解当前方案中的对象、条件和关系，再在原记录就地改写；图与详情始终读写同一事实。帮助解释有助判断的格式、选择后果或例子，不复述标签；动作必需的信息和错误直接可见。补充帮助沿共享PanelHelp的悬停、聚焦、点击与Esc行为，保留焦点、滚动和无障碍说明；没有内容不放空图标。对话简短说明本轮变化、具体使用情境及真正需要的动作，细节留在可修改的原面板。语言切换不翻译记录或产物。",
    "anatomy": [
      "标题与数量",
      "实际字段",
      "可选备注",
      "所属操作"
    ],
    "states": [
      "阅读",
      "编辑",
      "校验问题",
      "保存中",
      "取消后恢复"
    ]
  },
  "icon_action": {
    "description": "相机缩放/适应/外观/重置和页面语言/主题共用普通图标动作尺度；画布缩放不放大工具。",
    "anatomy": [
      "16px线性glyph",
      "32px点击目标",
      "悬停与键盘焦点",
      "操作名称"
    ],
    "variants": [
      "普通16/32",
      "输入区既有紧凑14/28",
      "既有标签关闭16/24"
    ],
    "states": [
      "正常",
      "悬停",
      "键盘焦点",
      "按下",
      "禁用"
    ]
  },
  "workspace_preferences": {
    "description": "中英文及明暗直接切换，名称说明下一次动作；沿Host已有owner保存，不翻译产物、不重置图或草稿。",
    "variants": [
      "完整工作区既有位置",
      "Companion仅面板右侧栏设置附近",
      "Studio内嵌预览不重复顶层入口"
    ],
    "states": [
      "当前值",
      "保存中",
      "未保存且可重试"
    ]
  },
  "feedback": {
    "description": "同事件一个主要反馈位置。普通浮动提示显示后5秒自动关闭并可手动关闭；错误没有自动关闭计时器，保留原操作的恢复行为。新的普通提示重新计时，旧计时器不能关闭新提示或错误。提示关闭不改变保存、通知或任务状态。字段问题在原字段，可恢复错误在原对话或受影响区域；真正覆盖/丢弃选择才用现有模态。",
    "states": [
      "加载",
      "空数据",
      "执行中",
      "成功",
      "部分/失效",
      "失败",
      "不可用"
    ],
    "variants": [
      "字段问题就地",
      "执行问题在原任务反馈",
      "审阅读取失败在原状态区"
    ]
  },
  "canvas": {
    "description": "画布内容保留领域视觉；外层导航、工具与详情复用共享基础。图谱默认跟页面，可单独外观并恢复跟随。",
    "anatomy": [
      "可理解的节点和关系",
      "现有相机工具",
      "原记录详情",
      "有意义的来源与状态"
    ],
    "states": [
      "默认",
      "选择/聚焦",
      "拖动",
      "工具不可用",
      "长内容可达"
    ]
  }
}
```

## iconography

```json
{
  "library": "现有共享Lucide语义图标与Studio自有StudioGlyph/SVG；下列三个SVG逐项取自0.4.0候选的StudioWorkspace与BundleCard，不标作外部素材库资产。",
  "style": "outline",
  "view_box": "0 0 24 24",
  "stroke_width": "1.5",
  "linecap": "round",
  "linejoin": "round",
  "size_sm": "14px",
  "size_md": "16px"
}
```

## icons

```json
{
  "studio_kits": {
    "label": "设计套件",
    "svg": "<svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.5\" stroke-linejoin=\"round\"><rect x=\"3\" y=\"4\" width=\"18\" height=\"16\" rx=\"2\"/><path d=\"M3 9h18M9 9v11\"/></svg>"
  },
  "studio_bundles": {
    "label": "技能包",
    "svg": "<svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.5\" stroke-linejoin=\"round\"><path d=\"m12 3 9 5v9l-9 5-9-5V8zM3 8l9 5 9-5M12 13v9\"/></svg>"
  },
  "panel_components": {
    "label": "面板组件库",
    "svg": "<svg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.5\"><rect x=\"3\" y=\"3\" width=\"7\" height=\"7\" rx=\"1\"/><rect x=\"14\" y=\"3\" width=\"7\" height=\"7\" rx=\"1\"/><rect x=\"3\" y=\"14\" width=\"7\" height=\"7\" rx=\"1\"/><rect x=\"14\" y=\"14\" width=\"7\" height=\"7\" rx=\"1\"/></svg>"
  }
}
```

## motion

```json
{}
```

## Design Notes

这些是语构自身工具界面的已确认表达基线，服务于理解方案、比较关系和准确改写，不覆盖用户设计产物的品牌与颜色。颜色值保留visual-components.css无Host覆盖时的基准；实际继承Host语义token与color-scheme，不能据此另造palette。普通16px图形/32px点击目标、预览工具栏12px/400、标题14px/600以及Studio专用标题角色各保留适用范围；身份图标、状态占位和专业画布不机械套用。来源docs/panel-uiux-standard.md、packages/panel/README.md、packages/panel/src/visual-components.css及已确认用户决定。浮动反馈按同一标准和packages/companion/src/client.tsx维护。此文件是结构化界面规范的当前来源，生成投影与预览用于阅读和核对，不取代真实Host界面验收。

本次从相同规范数据生成DESIGN.md和tokens.css；预览仅演示共享规则阅读/改写，不替代各页面设计或实际运行界面。标题、表单及紧凑操作沿现有角色，普通记录卡不新增阴影。扩展色取已有主色/次文字及共享选中边界#eee9fb；图标原始来源为packages/studio-ui/src/BundleCard.tsx:StudioGlyph和StudioWorkspace.tsx:Studio工具栏（0.4.0候选1de39190）。未引入品牌图形；品牌继续使用文字。原有dark_mode及六项component_patterns保留。

## Representative Screen

- Title: 规则阅读与改写的样式参照
- Rationale: 用现有BR-002展示共享工作区的14px正文、紧凑阅读层级、浅色边界和原位编辑；仅为设计样式参照，局部输入不保存项目、不向Host发送，不代表新的产品入口。
- Implementation reference: design_style/preview_workspace.html

## Do's and Don'ts

- Consume the sibling `tokens.css`.
- Do not invent a competing palette or type scale.
