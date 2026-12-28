# LittleWhiteBox

面向 SillyTavern 的多功能扩展，为长篇角色扮演提供剧情记忆、状态管理、绘图、语音和应用面板。

版本更新与说明见 [Releases](https://github.com/RT15548/LittleWhiteBox/releases)。

## 安装与更新

支持 SillyTavern 1.14 及以上版本。在酒馆的「扩展 → 安装扩展」填入 `https://github.com/RT15548/LittleWhiteBox`，刷新后在「扩展设置 → 小白X」启用。已安装的用户在扩展列表更新后刷新即可，详见[安装与更新](./docs/user/index.md#安装与更新)。

## 主要功能

- [剧情总结与记忆](./docs/user/story-summary.md)：整理剧情，找回长对话中的前情；可让总结助手在后台检查和修正记忆，支持记忆包导入导出。
- [剧情规划](./docs/user/ena-planner.md)：在生成正文前预览、编辑本轮走向，可用 AI 消息示范规划格式。
- [小白助手](./docs/user/assistant.md)与[角色卡图库](./docs/user/card-gallery.md)：制作角色卡、管理配图，用 CharX 分享完整作品，或用 ZIP 单独更新图片。
- 变量与任务：管理角色状态、委托和任务进展。用[变量 3.0](./docs/user/variables-v3.md)给角色卡编写组队、交易、经营和推理玩法。
- 绘图与语音：生成剧情插图，播放角色语音。
- 小白 OS：集中使用地图、私人通讯、语言学习、钱包和游戏等应用。

## 文档

安装后在 **扩展设置 → 小白X → 功能文档** 打开随插件附带的文档，内容与已安装版本一致。在 GitHub 上也可以直接阅读 [docs/user](./docs/user/index.md)。

## 开发构建

使用 Node.js 24 和 Git。独立克隆后先执行 `npm ci`，再用 `npm test -- standalone` 运行独立测试。构建和完整验收需要官方 SillyTavern 源码，参见[构建与发布资源](./scripts/build/README.md)。

变量 3.0 的[规则引擎架构与可运行示例](./modules/variables/state3/README.md)介绍如何编译卡片规则、给新成员绑定规则、按依赖重算和按回复版本恢复进度。

## 许可证

详见 [许可证](./docs/LICENSE.md)。
