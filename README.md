# 数字衣柜 Digital Closet

本地化、无社交的个人数字衣柜。实现范围对齐 `docs/` 中的 8 份设计文档：账号、单品建档与抠图、画布搭配、天气与温度带、穿着日历、基础统计、AI/规则搭配，以及日系杂志风双主题界面。

## 快速启动

```bash
cp .env.example .env
docker compose up --build
```

- 前端：http://localhost:8080
- API 文档：http://localhost:8000/api/docs

默认示例无需 AI 密钥即可上传。未配置 `IMAGE_GEN_API_KEY` 或关闭 `IMAGE_GEN_ENABLED` 时，云端抠图自动回退到 `passthrough`，保留原图背景。若要在本机抠图，可安装 `segmentation` 可选依赖并设置 `SEGMENTATION_PROVIDER=rembg_local`。Docker 部署还需将 worker 的 `INSTALL_REMBG` 构建参数设为 `true` 并为模型预留内存。

## 首次使用与升级

首页和衣橱共享录入、试搭、换搭、推荐四步引导。上传一套上装和下装或一件连体装，选好部位就能预览并一键记入今天。多出一套组合即可换搭。按场合推荐默认需要 8 件在用单品，可用 `AI_STYLING_MIN_ITEMS` 调整。首次生成并展示方案后自动完成引导，也可手动跳过。设置城市不影响进度。本地搭配支持风格和必穿单品，文字需求仅在云端 AI 已启用且服务可用时出现。

升级前先备份数据库。API 启动时执行 `alembic upgrade head`，本次迁移 `0008_daily_ai_consent` 会按已有穿着记录修正最后穿着日期，保留老账号的云端开关，并为所有账号关闭后台生成。升级时请同步更新 API、Worker 和前端。

## 云端 AI 与照片

- 新账号默认关闭云端 AI。只开启总开关时可主动使用云端功能，后台不会自动生成顾问提问。另行开启「后台生成每日提问」后，系统可能将已填写的个人资料、城市、衣橱摘要、穿着情况和笔记发给模型并消耗额度。关闭总开关会同时关闭后台生成。

- 在「我的 → 云端 AI」关闭开关后，衣物图片留在本服务，搭配推荐使用本地规则。已经发送给外部服务的请求无法撤回。
- 配置云端抠图或视觉识别后，上传时可以选择「仅存入衣橱」或「本次使用云端 AI」。肖像上传会在第三方视觉校验前提示。
- 顾问参考图在移除或替换时清理。Worker 每 15 分钟清理一批上传超过 24 小时且没有关联消息的参考图。
- 保存搭配不会自动生成上身图。需要时在画布中主动生成，使用个人肖像需单独勾选。

## 本地开发（前后端分离）

需要本机 PostgreSQL 16 与 Redis 7，或只启动依赖：

```bash
docker compose up postgres redis -d
cd backend && pip install -e . && alembic upgrade head
uvicorn app.main:app --reload --port 8000
cd frontend && npm install && npm run dev
```

Worker（抠图 / 封面渲染）：

```bash
cd backend && arq app.workers.main.WorkerSettings
```

## 配置

全部环境变量见 `.env.example`。AI 搭配在未配置 `STYLING_API_KEY` 时自动降级为规则搭配，并在界面标注「基础推荐」。

## 回归测试

后端在 `backend` 下安装 `pip install -e '.[dev]'` 后执行 `python -m pytest -q`。使用 `RUN_POSTGRES_TESTS=1 RUN_REDIS_TESTS=1 python -m pytest -q` 可同时验证迁移、缓存、批量额度和并发写入，需要 Docker，会启动并清理独立的 PostgreSQL 16 和 Redis 7 容器。

前端在 `frontend` 下运行 `npm test`、`npx tsc --noEmit` 和 `npm run build`。
