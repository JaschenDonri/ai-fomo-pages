# AI FOMO 减压站 · GitHub Pages 版

`public/index.html` 提供游客预览：科技树可浏览，热门应用展示前四款，历史成果和技术进展各展示三项。登录后，浏览器向主站提交当前读者会话。服务端验证成功后才返回完整阅读内容，读者继续在 GitHub Pages 上浏览。站主可在「我的账号」中进入访问统计页。ECharts 的许可证与声明保存在 `public/`。

站主报表位于 [admin/](https://jaschendonri.github.io/ai-fomo-pages/admin/)。「站主后台」使用已绑定的站内用户名和密码。登录界面、筛选、翻页及报表展示都在 GitHub Pages 上完成。`public/admin/` 发布登录界面和报表程序，私有数据由主站专用 `/api/reader-admin` 接口按权限返回。后台令牌有效期为 15 分钟，仅保存在当前页面内存，刷新后须重新登录。

静态首页内的用户名和密码框初始为空。表单由已审核的脚本处理，浏览器的内容安全策略禁止原生表单提交。镜像任务只匿名读取游客预览。请勿把完整 HTML、原始内容快照、服务端源码或凭据添加到公开仓库的任何目录。以前已经公开的版本仍可能存在于 Git 历史、分叉、缓存和读者保存的副本中。

在仓库的 **Settings → Pages → Build and deployment → Source** 选择 **GitHub Actions**。向 `main` 提交首版的 `public/` 后，工作流会直接部署这份已验证的快照。正式地址见 Actions 部署记录的 **github-pages** 链接。

工作流每天北京时间 12:27 计划同步。打开 **Actions → Publish the AI archive → Run workflow** 也可立即同步。同步仅匿名读取现有正式首页。访问失败、遇到重定向、栏目缺失或脚本未通过校验时，部署步骤会跳过，线上继续提供之前的版本。以后向 `main` 提交对 `public/` 的改动，会明确发布仓库中那一版。定时生成的页面保存在 Pages 部署中。

本地检查使用 `python3 -B mirror.py`。执行 `python3 -B mirror.py --refresh` 会读取正式首页并在校验成功后替换本地快照。也可使用 `python3 -B mirror.py --from-file <档案生成的游客预览HTML>` 打包本地生成的首页。GitHub Actions 和本地打包共用这套校验。修改档案的可执行脚本后，先审阅源码、更新 `mirror.py` 中的脚本摘要，再重新生成快照。
