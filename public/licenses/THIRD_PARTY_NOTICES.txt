# 第三方声明

本仓库根许可证适用于工作台自有代码及素材。下列第三方项目各自保留原作者版权及许可。

| 内容 | 许可和来源 |
| --- | --- |
| 鲸鱼娘 | 角色原型「溟月」由上善无形创作，女仆鲸鱼娘由 ZipZipPipe 设计。动画来自 [MerZlin 移植版](https://github.com/MerZlin/dsh-pet-indesktop) 和上游 [DSH 桌宠](https://github.com/PC2005-cloud/dsh-pet#许可)。动画重命名，回退图片从动画提取。角色素材按 [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/) 分发，详见 [署名记录](public/whale/anim/SOURCE.md)。 |
| Tao 0.37.1 | [Apache-2.0](src-tauri/vendor/tao/LICENSE)。仓库保留上游源文件，Windows 全屏相关修改见 [修改记录](src-tauri/vendor/tao/WORKBENCH_PATCH.md)。 |
| Noto Sans SC 静态字重 | [SIL OFL 1.1](public/fonts/OFL.txt)。[字体来源与处理](public/fonts/README.md)。 |
| Lucide 和 Feather | [ISC 与 MIT 声明](public/licenses/lucide-react.txt)。 |
| npm 与 Cargo | [锁定依赖许可及原始声明](public/licenses/dependencies.txt)。JSZip 按其可选的 MIT 许可使用。 |

## MPL 对应源码

发布构建的 MPL-2.0 依赖来自 crates.io。可通过以下链接免费取得锁定版本源码和许可。工作台未修改这些包。

- [cssparser 0.37.0](https://crates.io/api/v1/crates/cssparser/0.37.0/download)
- [cssparser-macros 0.7.1](https://crates.io/api/v1/crates/cssparser-macros/0.7.1/download)
- [dtoa-short 0.3.5](https://crates.io/api/v1/crates/dtoa-short/0.3.5/download)
- [option-ext 0.2.0](https://crates.io/api/v1/crates/option-ext/0.2.0/download)
- [selectors 0.38.0](https://crates.io/api/v1/crates/selectors/0.38.0/download)
- macOS Ogg 兼容解码使用 [opuscule 0.2.2](https://crates.io/api/v1/crates/opuscule/0.2.2/download)、[Symphonia 0.5.5](https://github.com/pdeljanov/Symphonia/tree/v0.5.5) 与锁文件所列的同版本 Ogg 和 Vorbis 组件，均保留各自的 MPL-2.0 声明。

## 设计或协议参考

- [dsh-codex-power-slider](https://github.com/NNNOOOMII/dsh-codex-power-slider)（MIT）和 [liquid-glass-react](https://github.com/rdev/liquid-glass-react)（MIT）作为交互和视觉参考。工作台采用自己的组件实现。
- [QQMusicApi](https://github.com/jsososo/QQMusicApi) 与 [MineRadio-api](https://github.com/zzstar101/MineRadio-api)（上游 GPL-3.0，MineRadio-api 的 README 另载非商业限制）作为协议参考。工作台的 Rust 适配器未链接这两个项目。
- 本应用使用通用图标标识外部服务。在线服务、账号、内容与商标分别适用权利人的条款。安装器在系统缺少 WebView2 时使用微软 [Evergreen 分发机制](https://learn.microsoft.com/en-us/microsoft-edge/webview2/concepts/evergreen-vs-fixed-version)。
