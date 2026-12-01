# PopLib Web

[English](README.md) · [WinFish Web](https://github.com/HaoJun0823/winfish-web)

面向经典游戏的 TypeScript PopLib / SexyAppFramework 兼容层。主要服务于 WinFish Web，目标是保留原版接口和行为，而不是直接重写游戏规则。

## 已实现

- 固定步长更新、控件树、焦点与鼠标/触屏输入。
- 绘制命令、裁剪、透明度、着色、加法混合及图集渲染；PixiJS v8 主渲染器、Canvas 2D 参考渲染器、RecordingRenderer 测试后端。
- 原版 XML 资源清单、透明通道合并、位图字体、系统字体 Unicode 回退。
- Web Audio 音效混音、AU 解码、音乐片段循环及 libopenmpt WASM MO3 解码。
- 支持从静态目录或内嵌的 JS/WASM 资源加载音乐运行时，兼容独立 HTML 客户端；保留 v0.6.0 的音乐生命周期修复。

## 开始开发

需要 Node.js 20+（推荐 CI 使用的 22）、npm 和 Git。

```sh
git clone https://github.com/HaoJun0823/poplib-web.git
cd poplib-web
npm ci
npm test
npm run dev
```

浏览器打开 <http://127.0.0.1:5173/>。示例不依赖原版商业素材。`npm run build` 输出 ESM、TypeScript 类型声明，并将解码器复制到 `dist/assets/libopenmpt/`。项目通过固定 Git 子模块供 WinFish Web 使用，暂不发布到 npm。

使用示例和音频 API 见[英文 README](README.md)。实际音频和 GPU 行为仍需要真实设备测试；目前通过的主要是核心、资源、字体、音频生命周期和 mock 渲染器测试。完整原版 API、部分字体格式、旧图像解码与精确采样仍需补齐。

## 文档与许可

[架构](docs/architecture.md) · [资源](docs/resources.md) · [API 清单](docs/api-inventory.md) · [经典兼容性](docs/classic-compatibility.md) · [参考渲染器](docs/reference-renderer.md)

新编写的 Web 兼容代码采用 AGPL-3.0-only；上游为 [teampopwork/PopLib](https://github.com/teampopwork/PopLib)。原始 PopCap Games Framework 代码适用 PopCap Games Framework License v1.1，libopenmpt WASM 及其依赖有各自许可。完整文本见 [LICENSE](LICENSE)、[LICENSE.popcap](LICENSE.popcap)、[NOTICE](NOTICE) 和 [LICENSES/README.md](LICENSES/README.md)。

项目不包含原版游戏资源。
