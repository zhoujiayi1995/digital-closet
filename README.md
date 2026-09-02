# 数字衣柜 Digital Closet

本地化、无社交的个人数字衣柜。实现范围对齐 `docs/` 中的 8 份设计文档：账号、单品建档与抠图、画布搭配、天气与温度带、穿着日历、基础统计、AI/规则搭配，以及日系杂志风双主题界面。

## 快速启动

```bash
cp .env.example .env
docker compose up --build
```

- 前端：http://localhost:8080
- API 文档：http://localhost:8000/api/docs

首次抠图会加载 `isnet-general-use` 模型。若构建时未能下载权重，可将 `SEGMENTATION_PROVIDER=passthrough` 写入 `.env`，上传后会跳过抠图并用原图继续流程。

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
