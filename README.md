# 数字衣柜 Digital Closet

本地化、无社交的个人数字衣柜。实现范围对齐 `docs/` 中的 8 份设计文档：账号、单品建档与抠图、画布搭配、天气与温度带、穿着日历、基础统计、AI/规则搭配，以及日系杂志风双主题界面。

## 快速启动

```bash
cp .env.example .env
docker compose up --build
```

- 前端：http://localhost:8080
- API 文档：http://localhost:8000/api/docs

默认使用衣橱服务器的 CPU 自动抠图，无需 GPU 或 AI 密钥。Docker 构建 Worker 时安装 CPU 版 ONNX Runtime 并下载校验模型，运行时可离线抠图。更新已有部署时需要重新构建 Worker、API 和 Web。

- 默认模型为 `isnet-general-use`，适用于 2 核、4 GB 内存的 VPS。Worker 的内存上限为 2 GiB，本地推理串行执行，每个 Worker 进程复用一个模型会话。建议只运行一个 Worker。
- 内存较小的 VPS 可在 `.env` 中设置 `SEGMENTATION_MODEL=u2netp` 并重新构建 Worker，复杂轮廓的精度可能降低。
- 保留 `SEGMENTATION_PROVIDER=image_gen` 可按授权切换本地与云端抠图。未配置 `IMAGE_GEN_API_KEY` 或关闭 `IMAGE_GEN_ENABLED` 时自动使用本地模型。配置 `SEGMENTATION_PROVIDER=rembg_local` 可固定使用本地抠图。云端属性识别单独依赖 `ATTRIBUTE_RECOGNITION_ENABLED` 和 `STYLING_VISION_API_KEY` 或 `STYLING_API_KEY`。

## 部署与隐私

开发配置默认将 Web、API、PostgreSQL、Redis 绑定至本机回环地址。生产部署使用以下命令，合并后只发布 Web 端口。生产配置使用 Compose 的 `!reset`，先用 `docker compose config --quiet` 对对应文件组合做检查。

```bash
docker compose -f docker-compose.yml -f docker-compose.production.yml config --quiet
docker compose -f docker-compose.yml -f docker-compose.production.yml up -d --build
```

生产机当前目录是 `/opt/digital-closet`，站点端口是 `9698`。服务器上若已有 `docker-compose.prod.yml`，部署脚本会优先使用它，并保留现有 `.env` 与数据卷。

### GitHub Actions 自动部署

`.github/workflows/deploy.yml` 会在 Pull Request 上跑测试；`main` 有新提交时，测试通过后把代码同步到生产机，再执行 `scripts/deploy-production.sh` 重建并重启 Docker 服务。

在仓库 Settings → Secrets and variables → Actions 中配置：

| Secret | 是否必填 | 说明 |
| --- | --- | --- |
| `DEPLOY_SSH_KEY` | 二选一 | 可登录生产机的 SSH 私钥全文，优先使用 |
| `DEPLOY_PASSWORD` | 二选一 | 服务器登录密码。当前生产机 `authorized_keys` 为空，可先用这项 |
| `DEPLOY_HOST` | 可选 | 默认 `117.72.196.124` |
| `DEPLOY_USER` | 可选 | 默认 `root` |
| `DEPLOY_PORT` | 可选 | 默认 `22` |
| `DEPLOY_PATH` | 可选 | 默认 `/opt/digital-closet` |

GitHub 托管的 Runner 需要能访问该主机的 SSH 端口。未配置上述登录密钥或密码时，部署任务会失败并停止，不会改动线上服务。

- 先备份数据库和图片。生产环境的 `APP_SECRET_KEY` 应独立随机生成，至少 32 个字符。`DB_PASSWORD` 至少 12 个字符，与 `DATABASE_URL` 内的密码保持一致。已有 PostgreSQL 数据卷需要同步修改库内用户密码，改环境变量不会变更已有角色。
- 在可信的 HTTPS 入口提供服务，配置实际站点的 `CORS_ORIGINS` 与 `APP_BASE_URL`。默认 Web 监听 `127.0.0.1:8080`，可用 `WEB_BIND_ADDRESS` 调整。生产 Cookie 仅通过 HTTPS 发送。
- 默认链路为 Web 容器中的 Nginx 转发至 API。API 只信任独立网络中的 Web 地址。若网段冲突可调整 `PROXY_NET_PREFIX`。前方还有负载均衡器时，需在 Nginx 配置仅信任该入口的真实 IP 解析，否则限流将使用上游代理地址。仓库的 Caddyfile 是可选示例，若由 Caddy 直接访问 API，同步调整可信来源。
- API 启动时执行迁移 `0012_refresh_family`。已存在的刷新令牌分别作为独立登录保留。注册、登录和刷新只通过 HttpOnly Cookie 下发刷新令牌，依赖原 JSON 字段的外部客户端需要同步适配。
- 部署后清理已有 CDN 或反代中的历史图片缓存，保留签名参数。新缓存头无法撤回已被客户端下载的副本。
- 上游若返回图片 URL，默认仅接受生图服务同域的公网 HTTPS 地址。额外的 CDN 域名逐个写入 `IMAGE_GEN_DOWNLOAD_HOSTS`，用逗号分隔。默认单图上限为 20 MiB、1600 万像素，支持单帧 PNG、JPEG 和 WebP。

## 首次使用与升级

首页和衣橱共享录入、试搭、换搭、推荐四步引导。上传一套上装和下装或一件连体装，选好部位就能预览并一键记入今天。多出一套组合即可换搭。按场合推荐默认需要 8 件在用单品，可用 `AI_STYLING_MIN_ITEMS` 调整。首次生成并展示方案后自动完成引导，也可手动跳过。设置城市不影响进度。本地搭配支持风格和必穿单品，文字需求仅在云端 AI 已启用且服务可用时出现。

升级前先备份数据库。API 启动时执行 `alembic upgrade head`，历史迁移 `0008_daily_ai_consent` 会按已有穿着记录修正最后穿着日期，保留老账号的云端开关，并为所有账号关闭后台生成。升级时请同步更新 API、Worker 和前端。

### 后台任务与队列

迁移 `0013_jobs_and_tags` 会按未删除单品重算标签使用次数。Compose 将 ARQ 队列放在独立的 `queue` 服务，API 与 Worker 共用 `QUEUE_REDIS_URL`。本机开发未设置该变量时，两者回退到 `REDIS_URL`。升级时先让旧 Worker 处理完在途任务并停止，再切换队列，避免新旧版本同时消费。

Worker 启动时和每 30 秒检查一次数据库。未投递的排队任务每分钟补投，排队满 15 分钟或执行超过 5 分钟的遗留任务会标记超时。只有本地封面渲染遇到临时 I/O 故障才会按 `JOB_MAX_ATTEMPTS` 限制重试。已受理的云端请求可能已计费，结果不明时不会自动重跑或返还额度。Worker 达到 `WORKER_MAX_JOBS` 后停止领取任务，等待在途任务结束，由 Compose 自动重启。

## 云端 AI 与照片

- 新账号默认关闭云端 AI。只开启总开关时可主动使用云端功能，后台不会自动生成顾问提问。另行开启「后台生成每日提问」后，系统可能将已填写的个人资料、城市、衣橱摘要、穿着情况和笔记发给模型并消耗额度。关闭总开关会同时关闭后台生成。

- 在「我的 → 云端 AI」关闭开关后，衣物图片留在本服务，搭配推荐使用本地规则。已经发送给外部服务的请求无法撤回。
- 关闭云端 AI 时，选好部位后自动本地抠图，单品页也可重新抠图。开启后默认使用可用的云端抠图与属性识别服务，可在上传设置中改为「每次询问」或「本地抠图」。已有账号保留原上传偏好。肖像上传会在第三方视觉校验前提示。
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

本机运行 Worker 时，首次使用会下载模型，默认缓存到 `backend/data/models`。

```bash
cd backend && pip install -e '.[segmentation]' && arq app.workers.main.WorkerSettings
```

## 配置

全部环境变量见 `.env.example`。AI 搭配在未配置 `STYLING_API_KEY` 时自动降级为规则搭配，并在界面标注「基础推荐」。

## 回归测试

后端在 `backend` 下安装 `pip install -e '.[dev]'` 后执行 `python -m pytest -q`。使用 `RUN_POSTGRES_TESTS=1 RUN_REDIS_TESTS=1 python -m pytest -q` 可同时验证迁移、缓存、批量额度和并发写入，需要 Docker，会启动并清理独立的 PostgreSQL 16 和 Redis 7 容器。

前端在 `frontend` 下运行 `npm test`、`npx tsc --noEmit` 和 `npm run build`。
