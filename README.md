# LittleWhiteBox

面向 SillyTavern 的多功能扩展，为长篇角色扮演提供剧情记忆、状态管理、绘图、语音和应用面板。

版本更新与说明见 [Releases](https://github.com/RT15548/LittleWhiteBox/releases)。

## 主要功能

- 剧情总结与记忆：整理剧情，辅助长对话中的记忆召回；支持记忆包导入导出。
- 变量与任务：管理角色状态、委托和任务进展。用[变量 3.0](./docs/user/variables-v3.md)给角色卡编写组队、交易、经营和推理玩法。
- 绘图与语音：生成剧情插图，播放角色语音。
- 小白 OS：集中使用地图、私人通讯、语言学习、钱包和游戏等应用。

## 文档

安装后在 **扩展设置 → 小白X → 功能文档** 打开随插件附带的文档，内容与已安装版本一致。在 GitHub 上也可以直接阅读 [docs/user](./docs/user/index.md)。

## 开发构建

执行 `npm run build` 构建整个插件，`npm run check` 完成整体验收。完整规则见 [构建与发布资源](./scripts/build/README.md)。

变量 3.0 的[规则引擎架构与可运行示例](./modules/variables/state3/README.md)介绍如何编译卡片规则、给新成员绑定规则、按依赖重算和按回复版本恢复进度。

## 许可证

详见 [许可证](./docs/LICENSE.md)。
