# 2026-10-26 审计复现

源码基线：259e719。完整结论见 `docs/PROJECT_AUDIT_20261026.md`。

此目录有意独立于常规测试。测试断言正确行为，因此当前基线会失败；不要把“失败”改成对错误行为的通过断言。

从仓库根目录执行：

```powershell
npx vitest run --config audit/vitest.config.ts
```

当前结果：17 项中 15 项失败、2 项对照通过。失败覆盖 A01–A11；A12 单独用 Windows 参数探针验证。合成 IPC、Audio 和存储不触碰个人数据。

Windows 参数探针使用 echo/ver，不运行应用、不访问网络：

```powershell
rustc audit/launcher_probe.rs -o "$env:TEMP\workbench-audit-launcher-probe.exe"
& "$env:TEMP\workbench-audit-launcher-probe.exe"
```

若除了 URL 输出还出现 Windows 版本，说明 `&ver` 被当作第二条命令。该探针模拟参数传递边界，不调用真实 `launch_app`。

修复后应把正确行为测试纳入 `tests/` 并移除对应审计用例。A03 的“删除后子任务提升/级联删除”需先确定产品语义；A10 的恢复 API 改造后也应同步更新测试的恢复结果断言。
