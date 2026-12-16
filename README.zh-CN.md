# GmKing Schematic Editor

[English](README.md) | [简体中文](README.zh-CN.md)

**1.1.1 补丁正式版。** GmKing Schematic Editor 是一款本地优先的原理图编辑器，支持可编辑符号、布线、层次、总线、图层、TeX 注释、SPICE／Spectre 网表和符号电路分析。它可作为独立 Web 应用、可嵌入库和桌面 Obsidian 插件使用。原项目为 [KingsAnalog/GmKing-schematic-editor](https://github.com/KingsAnalog/GmKing-schematic-editor)，原作者 RarityBrown；本仓库是持续维护的 `analog-life` fork。

## 下载

发布资产位于 [GitHub Releases](https://github.com/analog-life/GmKing-schematic-editor/releases)：

- [GmKing-Schematic-Editor-1.1.1-web.zip](https://github.com/analog-life/GmKing-schematic-editor/releases/download/1.1.1/GmKing-Schematic-Editor-1.1.1-web.zip)：独立 Web 编辑器、可下载的中英文手册、本地资源、许可和第三方声明。
- [GmKing-Schematic-Editor-1.1.1-obsidian.zip](https://github.com/analog-life/GmKing-schematic-editor/releases/download/1.1.1/GmKing-Schematic-Editor-1.1.1-obsidian.zip)：Obsidian 插件（`main.js`、`manifest.json`、`styles.css`、许可和版本元数据）。
- [SHA256SUMS-1.1.1.txt](https://github.com/analog-life/GmKing-schematic-editor/releases/download/1.1.1/SHA256SUMS-1.1.1.txt)：发布压缩包的 SHA-256 校验和。

发布说明：[English](RELEASE_NOTES_1.1.1.md) · [简体中文](RELEASE_NOTES_1.1.1.zh-CN.md)。
1.1.0 累计发布记录：[English](RELEASE_NOTES_1.1.0.md) · [简体中文](RELEASE_NOTES_1.1.0.zh-CN.md)。
中英文使用手册位于 [apps/web/manual.html](apps/web/manual.html)；同一份手册也包含在 Web 压缩包中，可从编辑器的 **Help** 按钮打开。

## 1.1.1 更新

1.1.1 是基于 1.1.0 的补丁版本。它修复独立 Web 编辑器的主工具栏，使桌面布局在深色模式下与浅色模式一样居中。按钮顺序、分组、交互、窄屏行为和 Obsidian 布局保持不变。

## 沿用 1.1.0 的累计变化

1.1.0 是 `1.0.0-beta` 标签（`3f83781`）之后的累计正式版，包含中间的 1.0.1-beta 工作及以下变化。

### 原理图编辑与工作区

- 扩展器件库和符号几何，包括中心抽头与互感耦合电感、平面电感视图、厚栅／圆圈晶体管视图、opAmp／OTA／差分放大器、比较器、ADC／DAC、DFF、开关、传输门和更多信号处理功能块。
- 支持短引脚、属性排序优化、显式源／实例编辑、图层对象、逐对象可见性、复制／移动／旋转／镜像工作流、多标签工作区和当前格式保存重载。
- 独立 Web 中英文完整手册，增加页内导航、快捷键、器件限制和问题排查。
- 独立版和站点版共用蓝白浅色／石墨灰薄荷绿深色主题、本地偏好存储和本地资源。

### 器件、波形与网表

- 为开关、放大器、信号处理块、逻辑门、DFF、比较器、ADC／DAC 等提供通用内置仿真模型；支持 SPICE 和 Spectre 行为子电路导出。
- 电压源波形配置、由电压／电流探针驱动的受控源、二极管 W/L/M 模型、工艺候选列表（SKY130、GF180MCU、IHP SG13G2、Custom）及逐器件显式模型选择。
- 带时钟、时序和可隐藏供电脚的并行总线 ADC／DAC；比较器与差分比较器支持 `td`、`trise`、`tfall` 时序和时钟沿采样；SLC（限幅器）支持可配置的 Levels 阈值和时钟采样；子图、端口、总线与项目包。
- 默认通用模型名称会导出适用于 5 V 示例的自包含通用定义；foundry 或自定义模型名只按名称导出，须由测试台或 PDK 提供。

### 符号分析

- 普通、差分和环路分析；`H(s)`、`Zin(s)`、`Zout(s)`、差模／共模增益、CMRR，以及串联或差分电流探针的环路回返比 `T(s)`。
- MOS／BJT 小信号模型，可编辑参数和匹配假设；DC 增益、零极点、展开式、高频渐近式，以及精确延时／Padé 选项。
- 带参数赋值的频率扫描、幅相波特图、环路交越与裕度、诊断、取消和实测超时处理。三种模式下，共用的**频率扫描**区都紧接模式切换按钮，位于各模式专属输入之前。
- 运放和差分放大器（`opAmp`、`diffAmp`）支持 dB 增益输入与显示；保留主极点／次极点模式、输出阻抗／负载选项，以及显式模型／参数校验。

### 选项、本机 AI 与文档

- 按 `O` 打开选项，可设置语言、颜色模式、默认文字字体、工艺、导线交叉、线端／拐角、连接点大小和导线角度。
- 带版本号的本机 Agent 连接器，支持自动下载／校验说明、配对、修订号检查事务、当前状态显示、暂停、断开和收回编辑权。
- Web 公式使用本地按需加载的 MathJax 4.1.3；运行时不依赖外部 CDN 或后端服务。
- 当前格式 JSON／项目导入导出、SVG／PNG 图像导出，以及随 Web 发布包提供的中英文手册。

## Web 编辑器

### 使用发布压缩包

1. 将 `GmKing-Schematic-Editor-1.1.1-web.zip` 解压到一个文件夹。
2. 用任意本地静态 HTTP 服务提供该文件夹，例如：

   ```sh
   python -m http.server 8001
   ```

3. 打开 <http://127.0.0.1:8001/>。可直接打开 `manual.html`，也可使用编辑器工具栏的 **Help**。
4. 重要电路请使用 **导出 → 电路 JSON** 或 **项目 JSON** 保存。浏览器工作区本身只保存在当前浏览器的 localStorage 中。

不支持通过 `file://` 直接打开 `index.html`，请使用 HTTP 服务。Web 压缩包不含服务端代码，资源使用相对路径。

### 从源码开发

Node.js 22.13+ 和 npm 10+：

```sh
npm ci
npm run dev
```

打开 <http://127.0.0.1:8001>。修改库后运行 `npm run build:lib` 并刷新。`npm run build` 构建三个包；`npm run typecheck`、`npm test` 和 `npm run test:browser` 用于验证。浏览器检查需要 Chrome、Chromium 或 Edge。

`npm run lint` 运行工作区的官方 Obsidian ESLint 规则，当前作为 CI 提示步骤报告结果。

## Obsidian 插件

插件仅支持桌面版，要求 Obsidian 1.13.4 或更高版本。

1. 将 `GmKing-Schematic-Editor-1.1.1-obsidian.zip` 解压到 `<vault>/.obsidian/plugins/schematic-editor/`（或解压后把文件移动到该目录）。插件目录必须包含 `main.js`、`manifest.json` 和 `styles.css`。
2. 在 Community plugins 中启用 **GmKing**。
3. 从命令面板运行 **GmKing: Insert schematic**。在 Live Preview 中编辑插入的 JSON 代码块，电路数据保存在笔记中。

从源码构建时运行 `npm run build:obsidian`，再把 `apps/obsidian/dist` 中的 `main.js`、`manifest.json` 和 `styles.css` 复制到插件目录。

## 兼容性与限制

- 1.1.1 与 1.1.0 使用相同的当前原理图和项目格式。早期 Beta 版本产生的文档可能被拒绝，或需要重新放置器件、重新接线；不提供旧格式迁移层。请保留备份，在当前编辑器中重建设受影响部分，并导出新的 JSON／项目副本。当前格式的保存重载已测试。
- 早期 Beta 的四端受控源需要用对应的电压探针或电流探针重新接线。
- Web 剪贴板访问通常需要 HTTPS 或 localhost；Obsidian 插件使用 Obsidian 自身的存储和渲染 API。
- 通用内置模型是 5 V 学习示例，不是晶圆厂工艺模型。选择工艺模型或自定义模型时，需由测试台或 PDK 提供相应模型。
- 编辑器不会搜索本机 PDK，也不会上传电路数据到服务器。AI 协作只使用本机回环连接器。

## 许可与作者

MIT © 2026 RarityBrown。原项目：[KingsAnalog/GmKing-schematic-editor](https://github.com/KingsAnalog/GmKing-schematic-editor)。第三方依赖保留各自许可，见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
