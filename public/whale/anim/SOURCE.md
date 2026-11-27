# 宠物动画素材来源登记（SOURCE）

按《Agent界面宠物互动-需求设计文档》§7 要求，此处登记素材出处，作为二创再发布时署名的唯一事实来源。

- **角色**：社区二创的「大肥鱼／鲸鱼娘」。原型「溟月」由 B 站 @上善无形 创作，女仆鲸鱼娘设计来自 B 站 @ZipZipPipe。
- **素材仓库**：https://github.com/MerZlin/dsh-pet-indesktop
- **上游参考项目**：https://github.com/PC2005-cloud/dsh-pet
- **形象与衍生素材**：[CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/)。再分发须保留署名和许可链接、注明改动。商业使用须另获权利人许可，改编素材须按相同许可分享。依据 [DSH 桌面宠物的形象授权说明](https://github.com/PC2005-cloud/dsh-pet#授权与署名)。
- **上游代码**：DSH 项目代码采用 MIT。代码许可与角色素材许可分别适用。
- **动画格式**：WebM（VP9-Alpha，透明背景），640×360 画布
- **站位元数据**（manifest.json）：body_box [212,60,428,330]，head_box [185,60,436,195]
- **本地目录**：`public/whale/anim/*.webm`（共 61 个，按 ASCII 键名重命名）

工作台使用了 MerZlin 跨平台项目提供的 WebM 动画，按内部动作键重新命名，并维护了独立的站位清单。

macOS 版使用由上述本地 WebM 转码的透明动画 WebP，输出在 `public/whale/anim-webp/`。转码将画布调整为 320×180、帧率调整为 12 fps，并保留透明背景和动作顺序。转码素材沿用相同的作者署名和 CC BY-NC-SA 4.0 许可。生成命令为 `node scripts/prepare-pet-webp.mjs`，需要包含 VP9 alpha 解码器及动画 WebP 编码器的 FFmpeg。
