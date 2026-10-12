# 音乐账号：先保存，独立验证

2026-10-12。用户明确要求覆盖此前“验证通过才保存”的账号契约；本次只修改保存/验证/状态体验，未进入LX阶段。

## 行为

- 三平台非空输入直接保存至本机SQLite，初始为unverified；格式、缺字段、重复字段、网络或风控均不得阻止保存。空白保存仍拒绝，清除为独立操作。
- 保存成功保留账号面板和输入，提示“账号已保存，正在后台验证”。后端独立、有限时的任务完成验证；失败保持已存凭证，前端温和提示“账号已保存，但暂无法在线验证（可能受网络或风控影响）”。仅真实数据库读写失败才属于保存失败。
- 标签：未配置（灰色）、验证中（加载图标，禁用本平台操作按钮）、已验证 · 账号有效（绿色）、已保存/未验证（黄色）。绿色代表服务端身份核验通过，不代表所有歌曲均有VIP/版权播放权限。
- 增加“重新验证”按钮，不必重新输入Cookie。保存后自动验证不依赖账号面板是否保持打开；重新打开面板可读取最终状态。前端仅在面板打开时轮询，并在卸载清理定时器与过滤迟到读结果。
- 三平台输入独立，保存成功的凭证变更继续按平台失效旧URL/在途结果；不会暂停已缓冲的音乐或影响本地解析、歌词、队列和唯一Audio。

## 后端与持久化

- 仅追加V14 `persist_music_account_verification`，创建music_accounts；V1–V13 SQL逐字比对不变，不重建旧表。字段为platform、cookie、status、revision、checked_at、failure_code；status持久化unverified/verified，verifying由本次进程中实际运行的任务派生，重启不会卡在验证中。
- 复用tauri-plugin-sql的DbInstances连接池。SQL插件预加载原sqlite:workbench.db，避免首次账号读取早于数据库就绪。凭证只在Rust读写，状态IPC不返回Cookie；参数化UPSERT一次提交后才启动验证。
- 首次读取每个平台时兼容导入旧music.cookie，标为unverified，保留旧文件；已有SQLite行绝不被旧文件覆盖。清除写空凭证的新版本行，避免旧文件账号复活。新保存直接写SQLite，不依赖旧文件解析或在线验证。
- `music_account_status(platform)`返回platform、status、configured、revision、checked_at、failure_code。`music_verify_account(platform)`独立重验。保留set_music_cookie/has_music_cookie旧IPC名称，读取改为异步SQLite。
- 每个平台新保存、清除或重验都更新UUID revision并取消旧任务；验证结果UPDATE必须匹配revision且凭证非空。旧请求不能将新Cookie/已清除账号标为已验证。验证任务复用现有共享HTTP Client和各平台有限时验证逻辑。
- 酷狗Cookie同名字段采用最后有效值，空值/无效值不覆盖之前有效值；KuGoo嵌套字段同样处理。原格式校验仅用于独立验证，不能再挡住保存。
- 旧严格验证/文件事务测试作为历史验证器与兼容文件工具测试保留（仅cfg(test)）；生产保存不调用这些测试中的旧阻断流程。音乐请求读取新SQLite凭证，原代理与受控本地asset继续保持。

## 检查点与验证

修改前HEAD：ae42a8b620ebe36490cf3aaaf05c5a3766b214b8。检查点在`WORKBENCH_ROOT\.codex-checkpoints\account-save-unverified-20261012`，含已校验完整Git bundle、根交接文档和SQLite backup一致性备份。没有复制music.cookie或输出真实Cookie。

- 前端33文件325项、Rust194项常规测试通过；另6个按需专项仍默认忽略。旧319/188用例保留，涉及旧保存语义的断言更新为用户本次要求；新增前后端各6项。
- npm run build、Cargo offline/locked test、严格Clippy和build通过，无依赖/lockfile变化。MSVC既有linker_messages提示保留。
- SQLite真实测试：异常非空输入可落盘；验证失败保留；成功持久化；跨平台隔离；清除后不从旧文件复活；旧结果CAS保护；写入失败保持原记录；全迁移/磁盘重开。
- 前端测试：三平台保存后验证失败温和提示和输入保留、加载禁用、重验绿标、不重新保存、数据库错误保留旧绿标、卸载停止轮询。隔离Edge浏览器对相同流程及亮暗主题验证通过，截图已查看，不使用个人账号。
- 真实原生只读IPC确认三平台状态可读，窗口可见且Responding=true。真实数据库V14 success=1、integrity_check=ok、外键零错误，原业务表内容与检查点一致。旧网易云配置已兼容导入并标未验证，未自动修改用户凭证或触发真实验证。
- npm run tauri dev保留供人工验收；临时CDP仅127.0.0.1:19227进程参数，未写项目配置。未自动提交或打包。

## 人工验收

依次输入三个平台真实Cookie并点击保存：面板和文本保留，立即本地保存；后台验证中有加载标记且按钮禁用。若上游拒绝，黄色“已保存/未验证”及温和Toast；成功则自动绿色“已验证 · 账号有效”。酷狗可包含两个token字段，最后有效值用于解析。关闭并重新打开面板或重启应用，已存凭证与最终验证状态仍存在；清除后保持未配置。真实账号有效性及原生操作体验等待用户确认。
