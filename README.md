# 个人工作台

面向 Windows 的个人桌面工作台，使用 Tauri、React、TypeScript 和 Rust。包含待办、日程、本地财务记录、Markdown 任务计划、音乐播放器及可选的 AI 助手。

## 构建和运行

安装 Node.js、Rust、Windows C++ 构建工具和 WebView2 后，在仓库根目录执行：

```powershell
npm ci
npm run tauri dev
npm test
npm run build
npm run release -- --bundles nsis -- --locked
```

任务计划可在应用内选择 Markdown 或文本文件。在线音乐和 AI 功能取决于相应服务商、用户授权及网络。外部平台仅以名称和通用图标标识。

## 许可和署名

本项目以非商业方式公开源码。自有代码及自有素材采用 [PolyForm Noncommercial 1.0.0](LICENSE)，允许按条款非商业使用、引用、修改、优化与再分发。再分发应保留许可证和适用声明。

鲸鱼娘的形象、动画与静帧适用 [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/)。原型「溟月」由上善无形创作，女仆形象由 ZipZipPipe 设计，动作与移植来源为 [DSH 桌宠](https://github.com/PC2005-cloud/dsh-pet) 和 [跨平台移植项目](https://github.com/MerZlin/dsh-pet-indesktop)。详见 [素材署名](public/whale/anim/SOURCE.md)。

第三方代码、字体和素材继续适用其各自的许可。见 [第三方声明](THIRD_PARTY_NOTICES.md)。
