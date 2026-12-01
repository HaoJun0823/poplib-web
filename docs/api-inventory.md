# API 对照（v0.1，非完整清单）

| 上游源文件 | 当前实现 | 尚未实现或需验证 |
|---|---|---|
| math/point.hpp, rect.hpp | Point, Rect, Contains, Intersection, Union, Offset, Inflate | 模板数值语义、ToRECT |
| graphics/color.hpp/.cpp | Color 构造、ARGB、GetRed/Green/Blue/Alpha | 原生数组、RGBA 布局 |
| graphics/image.hpp/.cpp | Image, AnimInfo, 图集坐标、循环/一次/往返帧映射 | MemoryImage、CopyAttributes、低层 Blt、GetGraphics |
| graphics/graphics.hpp/.cpp | PushState/PopState/Create, Translate, SetScale, ClipRect, FillRect, DrawRect, DrawLine, DrawImage/F/Mirror/Cel/Anim/Rotated | ClearRect、Matrix/Transform、纹理三角形、字体、软件像素精度 |
| widget/widgetcontainer.hpp/.cpp | Add/Remove、排序、遍历、基本裁剪 | 完整 flags、dirty redraw、修改迭代器、modal |
| widget/widget.hpp/.cpp | Draw/Update、位置大小、可见性、基本鼠标回调 | Layout、焦点、键盘、overlay、复杂控件 |
| widget/widgetmanager.hpp/.cpp | 基本 hit test、draw/update、hover、左键捕获 | 多鼠标键、键盘、tab、modal、弹出控件 |
| appbase.hpp/.cpp | AppBase、mFrameTime、mWidgetManager、Init/Start/Stop/Shutdown | 完整生命周期、资源加载线程、注册表、窗口系统 |
| resources/ | 尚未实现 | XML manifest、资源组、图像 alpha mask、字体 |
| audio/ | 尚未实现 | 音效、模块音乐 |
| readwrite/, misc/ | 尚未实现 | Buffer、随机数、存档等 |

## 行为依据
- Rect.Contains 使用半开区间；Intersection 不相交时返回零矩形。
- Color 单参数 ARGB 构造时 alpha 为 0 被原版视作 255，二参数可显式指定 alpha=0。
- Image.GetCelRect 以行优先方式读取图集，cel 尺寸采用整数除法。
- AnimInfo 时间单位为 1/100 秒；往返动画不重复两端。
- Graphics.SetClipRect 接收本地坐标并与整个目标相交；ClipRect 与当前裁剪相交。
- Graphics.Translate 累加；PushState/PopState 恢复状态，不能撤销已发出的绘制。
- Graphics.DrawRect 在右、下边界包含像素；普通绘图和图像色调分别由 mColorizeImages 控制。
- 旋转、线条、缩放、混合、纹理采样仍需要与 C++ 运行结果做视觉对照。

## v0.1.1 更新
- DrawImageBox：原版平铺九宫格，支持源子矩形重载。
- Font / AtlasFont：单层图集字形、基线与 kerning；GetFont / SetFont / DrawString / StringWidth / WriteString。
- 原版 ImageFont 描述文件、多图层效果和真实资源尚未验证。

## v0.2.0
- ResourceManifest, ResourceManager, ImageLoader, alpha masks and grid, single-layer ImageFont descriptor reader, DirectoryAssetSource.
- See resources.md for supported syntax, native flags and browser fidelity limits.

## v0.3.0
Legacy unquoted XML attributes, -1 animation sentinels, ButtonWidget, DialogButton, HyperlinkWidget, ButtonListener, basic BrowserSoundManager and AU decoder. See classic-compatibility.md for scope.
