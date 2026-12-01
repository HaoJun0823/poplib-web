# 实现路线

- M0（此版本）：最小核心、Git、绘制指令、PixiJS 后端、合成图集示例、Node 测试。
- M1：安装真实 PixiJS，浏览器视觉与性能测试；锁定依赖；补充渲染资源生命周期；
  加入像素对照用例；明确旋转角度、透明度、采样、矩阵与离屏绘制语义。
- M2：扫描 WinFish 的 include 与真实调用；生成 API 覆盖矩阵。
- M3：资源 XML、图集与 alpha mask、ImageFont、按钮和对话框、音频及存档。
- M4：将游戏类逐个移植，优先第一关；对比原版状态更新与可见行为。
- M5：完善兼容层，优化批处理与对象池，确认授权后才对外发布。

每个里程碑独立提交，测试先于游戏逻辑迁移。

## 2026-12 开发记录
WinFish 源码已到手。按 g/g1/g2 接收者扫描，先补字体与 DrawImageBox。
v0.1.1 不代表原计划中完整资源导入的 v0.2.0 已完成。

## v0.2.0
M2 resource core implemented and verified against the supplied example files. Real WinFish assets, browser GPU integration, full ImageFont layering and audio adapters remain open. Next: UI controls and remaining resource fidelity gaps.

## v0.3.0
Verified original game asset definitions with winfish-web. Classic title and selector integration uses new bitmap controls and AU SFX support. Continue classic fidelity before modern UI; full modal/keyboard, profile/save, Board, sound instances and module music remain open.

## v0.3.1
Added opt-in Canvas2D reference renderer and generalized browser image loader. Pixi remains the primary backend. The game repo's first-tank widget-input audit passed on real resource metadata. Browser testing remains blocked.
