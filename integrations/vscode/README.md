# FiLens for VS Code

Preview **472 file formats** — including PDF, Office, WPS, iWork, LaTeX, Mathematica/Mathics notebooks, ebooks, archives, CAD/BIM, 3D models, and media — directly in a VS Code editor tab. All files are processed 100% locally via the bundled frontend and WebAssembly runtime — no file uploads, external CLI, or background server required.

在 VS Code 标签页中 100% 本地预览 **472 种文件格式**（涵盖 **Office、WPS、PDF、iWork、LaTeX、Mathematica/Mathics 笔记本、电子书、压缩包、CAD/BIM、3D 模型与多媒体文件**）。扩展内置 FiLens 前端与 WASM 运行时，无需上传文件、安装 CLI 或启动本地服务。

## 主要功能

- **多格式直接打开**：直接点击即可预览 PDF、Word/Excel/PowerPoint（含传统二进制 `.doc`/`.xls`/`.ppt` 与 `.wps`/`.et`/`.dps`）、Apple Pages/Numbers/Keynote 及 EPUB/MOBI/AZW3 电子书。
- **工程、科学文档与压缩包预览**：支持压缩包（ZIP/RAR/7z/TAR）、CAD/BIM（DXF/DWG/DGN/IFC/RVT）、3D 模型（STEP/GLB/OBJ/STL）、设计稿（PSD/PSB/AI）、思维导图（XMind/Draw.io）、LaTeX（`.tex`/`.latex`/`.ltx` 排版与 MathML 公式）、Mathematica/Mathics 笔记本（`.nb` 公式与 2D/3D 图形）及 HEIF/AVIF/TIFF 等图片；可通过「重新打开编辑器的方式」选择 **FiLens Preview**。
- **右键快速预览**：右键点击资源管理器中的文件选择「使用 FiLens 预览」，或从命令面板运行同名命令。
- **原生主题融合与全屏**：预览界面自动跟随 VS Code 明暗主题，文档内容保持原色；切换标签页保留阅读位置；点击预览后按 `F` 切换窗口全屏。
- **本地只读安全**：所有解析与解密均在本地完成，受保护文档释放后立即清零内存；扩展当前为只读预览模式。
