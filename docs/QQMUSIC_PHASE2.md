# QQ音乐第二阶段交接（2026-10-11）

用户已明确授权第二阶段：V13、MusicService/播放器接入、四源标签与侧栏品牌图标。本阶段实现完成，等待人工验收；不自动进入下一阶段。

## 检查点与迁移

- 修改前 HEAD：`dba0c160ec18017592733908fef4db583f47c97b`，工作树干净。
- 恢复检查点：`WORKBENCH_ROOT\.codex-checkpoints\qqmusic-phase2-20261011`。已保存完整且校验通过的 Git bundle、HEAD、补丁、父目录文档；迁移前通过 SQLite backup API 保存在线一致性数据库，`integrity_check=ok`。检查点包含个人数据库，仅本机保存。
- V1–V12 的 SQL 与版本/描述原样保留；仅追加 V13 `add_qqmusic_source_constraints`。
- 在原 SQL 插件/SQLx 的单一迁移事务内，重建 `playlist_tracks`、`music_lyric_cache`、`music_lyric_overrides` 三张叶子表，显式逐列复制，再 DROP/RENAME 并恢复三个索引。仅在 source/target_source/matched_source 的枚举中增加 `qqmusic`；主键、唯一约束、时间、位置、JSON、CASCADE/SET NULL 外键和其他 CHECK 保持。
- 手动搜索歌词仍只选网易云，故 `selected_source='netease'` 的绑定约束保持。QQ 可以作为绑定目标并导入 LRC。
- 不关闭外键、不修改 schema、不使用 INSERT OR IGNORE、不手动嵌套 BEGIN/COMMIT。迁移中的计数与外键保护检查失败会中止事务；SQLx 同事务提交版本记录，失败不会留下 V13 成功标记。
- 真实 SQLx Migrator 测试覆盖磁盘 V12→V13、逐字段保持、数据库重开与重复启动、中途 DROP/RENAME 后故障回滚、来源去重、非法枚举、其他 CHECK、外键与索引。真实开发数据库已迁移成功，并与检查点比较所有业务表行内容，完整性与外键检查通过。
- 回退时先关闭应用及 `tauri dev`，保存迁移后的数据库副本；旧源码只配合检查点的 V12 数据库恢复。不要让旧二进制直接打开 V13 数据库，也不要在仍有连接/WAL 写入时覆盖数据库。

## 接入与隔离

- `SourceId`/`TrackRef`、桥接、默认 MusicService 注册新增 `qqmusic`，复用原 online adapter 与 `music_search/music_play_url/music_lyric` IPC、RequestScope/独立子 RequestId，后端共享 HTTP Client 与窗口取消机制保持。
- QQ 歌词能力启用；播放仍为 best_effort；平台歌单不支持。搜索返回错误来源会被拒绝。空字符串、空白或 null 播放地址分类为 unavailable，显示“该歌曲暂无版权/需VIP，或解析失败”，失败不缓存。
- 缓存身份包含 source；QQ 播放失败不进入酷狗→网易云回退。保留网易云/酷狗原逻辑，不创建第二套播放器。
- 四份队列、索引和搜索状态独立。顶部顺序：网易云 / 酷狗 / QQ音乐 / 本地曲库。切换标签只取消 UI 搜索；输入、上次成功结果、错误、结果关键词按来源保留，迟到结果不污染其他标签。
- HMR 仅交接纯队列数据/索引/来源。QQ 快照独立；旧三源快照补空 QQ 队列/-1 索引；旧 Audio 释放，新 owner 不自动播放。Fast Refresh 遗留的旧搜索状态也可安全补空 QQ 状态。
- 当前播放音源、队列标题、本地歌单播放提示正确显示 QQ。不改变媒体代际、暂停意图、歌词请求、单 Audio/HMR owner 规则。
- 歌单快照和歌词存储校验同步允许 QQ。只新增确切官方图片域名 `y.gtimg.cn`，用于 QQ 封面/快照/SMTC；原凭证、端口、协议和重定向校验保持。M3U 的 QQ 稳定链接映射留到后续阶段，本阶段遇到 QQ 导出明确 unsupported，替代原本会 panic 的不可达分支；文件写入前失败，不覆盖已有导出文件。
- 侧栏已有 QQ音乐项及官方 `https://y.qq.com/favicon.ico` 的本地资源 `public/brands/qqmusic.ico`，复用并验证解码，不重复添加应用、不重置个人应用列表。保留三级导航、上传图标优先级与现有启动行为。

## 验证与边界

- 原 304 前端/170 Rust 用例及原断言保留；新增 8 前端、5 Rust：当前 **31 文件312项前端、175项Rust通过**，另4个既有按需专项默认忽略。
- `npm test -- --maxWorkers=2`、`npm run build`、`cargo test --offline --locked`、`cargo clippy --offline --locked --all-targets -- -D warnings`、`cargo build --offline --locked` 全通过。未改变依赖或两个 lockfiles。
- `scripts/qqmusic-browser-smoke.mjs` 使用隔离浏览器与 IPC fixture，不读写个人数据库/账号：验证官方侧栏图标解码、四源顺序、搜索/错误独立、空地址降级、400/736/1024/1600px 亮暗布局。使用生成的静音 WAV 验证真实 HTMLAudio 的 QQ 播放/暂停/seek/非当前队列清空/HMR 单 owner/不自动续播；该 WAV 是测试资源，不证明真实 QQ 直链可用。代表截图已目视检查。
- 原 `npm run tauri dev` 会话随改动重编译，窗口已保留且响应正常。原生只读探针验证四标签、QQ adapter、真实搜索分类和歌词返回；原 Audio/src/队列/暂停状态保持。V13 在真实数据库已记录 success=1。检查点内保存迁移及原生探针证据。
- 现场匿名 QQ 搜索仍返回空结果，经一次有限签名兼容后给出 upstream_rejected 降级；真实歌词返回 available。本阶段不继续追查复杂签名/VIP，不宣称真实账号或 VIP 播放验收通过。
- 开发日志出现既有 `ResizeObserver loop completed with undelivered notifications` 提示，隔离 QQ 浏览器检查无 pageerror；未将其掩盖或扩大成本轮布局修复。人工确认原生交互手感、账号环境和实际出声仍由用户完成。
- QQ Cookie 的前端配置页、侧栏直接选择 QQ 播放源、QQ M3U 链接映射属于后续范围，本阶段未实施。后端第一阶段的 Cookie 验证/保存能力和 MusicService 账号方法保持可用。
- 未提交、未生成新安装包。P4.5 正式发布及历史阶段的验收状态不被本阶段覆盖。

## 人工验收路径

1. 在保留的开发窗口打开播放器，检查四标签顺序、亮暗主题与 QQ 图标。
2. 分别在网易云、酷狗、QQ 输入不同关键词，切换回来确认输入、结果和错误各自保留。QQ 接口受限时应显示明确提示。
3. 播放现有可用音乐后切换 QQ 标签、搜索、打开/清空 QQ 队列，确认其他来源队列与当前播放不受影响。
4. 如有可用 QQ 结果，点击播放；成功应标 QQ，失败应显示版权/VIP/解析提示，继续可以切回现有音源播放。
