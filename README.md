# AI FOMO 减压站 · GitHub Pages 版

`public/index.html` 是可离线打开的完整首页。科技树、搜索、过滤和应用卡片随页面发布。联网访问时，统计脚本可向主站的 `/api/visits` 请求访问量；浏览器的连接策略仅允许该 HTTPS 地址。ECharts 的许可证与声明保存在 `public/`。

在仓库的 **Settings → Pages → Build and deployment → Source** 选择 **GitHub Actions**。向 `main` 提交首版的 `public/` 后，工作流会直接部署这份已验证的快照。正式地址见 Actions 部署记录的 **github-pages** 链接。

工作流每天北京时间 12:27 计划同步。打开 **Actions → Publish the AI archive → Run workflow** 也可立即同步。同步仅匿名读取现有正式首页。访问失败、遇到重定向、栏目缺失或脚本未通过校验时，部署步骤会跳过，线上继续提供之前的版本。以后向 `main` 提交对 `public/` 的改动，会明确发布仓库中那一版。定时生成的页面保存在 Pages 部署中。

本地检查使用 `python3 -B mirror.py`。执行 `python3 -B mirror.py --refresh` 会读取正式首页并在校验成功后替换本地快照。也可使用 `python3 -B mirror.py --from-file <档案生成的HTML>` 打包本地生成的首页。GitHub Actions 和本地打包共用这套校验。修改档案的可执行脚本后，先审阅源码、更新 `mirror.py` 中的脚本摘要，再重新生成快照。
