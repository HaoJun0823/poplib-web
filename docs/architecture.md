# 架构与兼容策略

## 来源
以用户提供的 PopLib-master.zip 为参考，而非猜测旧 SexyAppFramework 的接口。
框架保持 C++ 风格 PascalCase 方法和 m 字段；现代 Web 扩展用 camelCase。
不复制 SDL3、OpenAL、ImGui、原始平台代码。此阶段没有 WinFish 源码，不能确认其 API 覆盖率。

## 数据流
游戏 Widget.Update / Draw -> Graphics (state + commands) -> Renderer -> PixiJS v8。
核心不直接依赖 GPU 类型；Image 携带后端资源句柄，资源所有权由应用管理。
每次 Draw 记录状态快照，保持发出顺序。后端以裁剪批次和 Pixi 对象实现；
目前逐帧重建显示对象，后续按命令序列复用对象并合并批次。
固定时间步长独立于 requestAnimationFrame，默认 10ms（appbase.cpp 中 mFrameTime）。
浏览器长时间挂起时丢弃过量积压，避免追帧冻结；这是明确的 Web 策略而非原版保证。

## 第一阶段
核心类型、动画帧、Graphics 状态和常见绘制、Widget 树、基本输入、AppBase。
首个示例使用程序生成图集，不需要游戏资源。
浏览器 Pixi 后端使用依赖注入，使核心可在 Node 中测试。
下一阶段：资源 XML、alpha mask、ImageFont、MemoryImage、矩阵旋转与裁剪精度、
Modal/focus/overlay、音效和持久化；等 WinFish 到手后按真实调用优先级调整。
