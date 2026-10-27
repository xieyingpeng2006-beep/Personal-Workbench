# 2026-10-26 审计与修复回归

原始基线 `259e719` 的 17 项复现中，15 项失败、2 项对照通过；原始材料保存在提交 `2194791`。历史审计见 `docs/PROJECT_AUDIT_20261026.md`，修复与当前验证见 `docs/PROJECT_AUDIT_FIXES_20261026.md`。

正确行为断言已经移入 `tests/audit*.test.ts(x)`，随普通 `npm test` 执行，覆盖实际生产模块的持久化失败、备份恢复、父子任务、播放器、任务文件、导入格式、跨日和 Agent 操作。专项执行：

```powershell
npx vitest run --config audit/vitest.config.ts
```

`launcher_probe.rs` 仅保留作为旧 `cmd /C start` 参数问题的历史证据。它不调用当前启动器，不是修复后的验证入口。当前启动器直接调用 Windows ShellExecute，原生 `.lnk` 参数/工作目录验证在 `scripts/audit-native-smoke.mjs`，必须配合专用隔离应用标识运行。

全部测试使用合成数据；不会把个人账号或数据库作为测试夹具。
