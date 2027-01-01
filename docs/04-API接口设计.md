# 数字衣柜 Digital Closet — API 接口设计

| 项目 | 内容 |
| --- | --- |
| 文档版本 | v1.0 |
| Base URL | `/api/v1` |
| 数据格式 | JSON（UTF-8），文件上传使用 `multipart/form-data` |
| 接口文档 | FastAPI 自动生成 OpenAPI 3.1，路径 `/api/docs` 与 `/api/openapi.json` |
| 文档角色 | 定义全部端点的契约。**这份契约同时服务于 Web 端与未来的原生 App**，是多端一致的唯一保证 |

---

## 1. 通用约定

### 1.1 多端复用原则

后端不区分调用方是 Web 还是 App，**不存在「Web 专用接口」**。所有业务判断、数据聚合、权限校验都在后端完成，客户端只做渲染。这条原则的直接后果是：

- 接口返回的字段应当是**可直接展示的**，例如天气同时返回原始 `weather_code` 与已映射好的中文描述和图标键，客户端不需要自己维护映射表
- 列表接口返回**完整的展示所需字段**，避免客户端为渲染一个列表而发起 N 次详情请求
- 分页、筛选、排序全部由服务端承担

### 1.2 认证

除注册、登录、刷新令牌、健康检查外，所有接口需要请求头：

```http
Authorization: Bearer <access_token>
```

| 令牌 | 有效期 | 存储位置 |
| --- | --- | --- |
| access_token | 30 分钟 | 客户端内存 / sessionStorage |
| refresh_token | 30 天 | HttpOnly Cookie，路径为 `/api` |

每次刷新成功后轮换令牌。其他页面在 10 秒内重复提交同一旧令牌，且该登录仍有有效令牌时，返回 409 `REFRESH_IN_PROGRESS`，可等待浏览器更新 Cookie 后重试一次。超过该窗口重放旧令牌只撤销同一次登录的刷新令牌，其他设备保持登录。已发出的访问令牌仍按自身过期时间失效。

### 1.3 统一响应结构

成功响应直接返回资源对象或数组，不做额外包装。

**列表响应**（游标分页）

```json
{
  "items": [],
  "next_cursor": "eyJpZCI6IjAxOTIu...",
  "has_more": true,
  "total": 248
}
```

`total` 仅在首页请求（无 cursor）时返回，后续翻页省略以避免重复计数开销。

**错误响应**

```json
{
  "error": {
    "code": "ITEM_NOT_FOUND",
    "message": "单品不存在或已被删除",
    "details": null,
    "request_id": "01923f8a-7c2e-7000-8a1b-3f2e1d0c9b8a"
  }
}
```

字段校验失败时 `details` 携带字段级信息：

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "请求参数校验失败",
    "details": [
      { "field": "purchase_price", "message": "不能为负数" },
      { "field": "category_id", "message": "必须是三级品类" }
    ],
    "request_id": "01923f8a-7c2e-7000-8a1b-3f2e1d0c9b8a"
  }
}
```

### 1.4 通用参数约定

| 参数 | 说明 |
| --- | --- |
| `cursor` | 游标分页令牌，来自上一页的 `next_cursor` |
| `limit` | 每页条数，默认 30，上限 100 |
| `sort` | 排序字段，前缀 `-` 表示降序，如 `-created_at` |
| `include` | 可选的关联数据展开，逗号分隔，如 `include=tags,category` |

### 1.5 日期与时间

| 类型 | 格式 | 示例 |
| --- | --- | --- |
| 时间戳 | ISO 8601，UTC，带 Z | `2026-09-01T03:22:11Z` |
| 日期 | `YYYY-MM-DD`，用户本地日期 | `2026-09-01` |

**穿着日期使用本地日期而非时间戳**：用户在东八区晚上 11 点记录「今天穿了什么」，不应该因为 UTC 转换变成第二天。日历相关的所有日期字段都不带时区。

### 1.6 错误码表

| HTTP | code | 说明 |
| --- | --- | --- |
| 400 | `BAD_REQUEST` | 请求格式错误 |
| 401 | `UNAUTHORIZED` | 未提供或令牌无效 |
| 401 | `TOKEN_EXPIRED` | access_token 过期，应触发静默刷新 |
| 401 | `REFRESH_TOKEN_INVALID` | 刷新令牌失效，需重新登录 |
| 403 | `FORBIDDEN` | 无权访问该资源 |
| 404 | `USER_NOT_FOUND` / `ITEM_NOT_FOUND` / `OUTFIT_NOT_FOUND` / `WEAR_LOG_NOT_FOUND` / `JOB_NOT_FOUND` | 资源不存在 |
| 409 | `EMAIL_ALREADY_EXISTS` | 邮箱已注册 |
| 409 | `ITEM_NOT_ACTIVE` | 单品状态不允许该操作 |
| 409 | `INVALID_STATE_TRANSITION` | 非法状态流转 |
| 409 | `DUPLICATE_WEAR_LOG` | 同日同搭配重复记录 |
| 422 | `VALIDATION_ERROR` | 字段校验失败 |
| 422 | `INVALID_CATEGORY_LEVEL` | 必须使用三级品类 |
| 422 | `OUTFIT_INCOMPLETE` | 搭配不满足完整性规则 |
| 413 | `FILE_TOO_LARGE` | 文件超限 |
| 415 | `UNSUPPORTED_MEDIA_TYPE` | 不支持的图片格式 |
| 429 | `RATE_LIMITED` | 请求过频，响应头带 `Retry-After` |
| 424 | `SEGMENTATION_UNAVAILABLE` | 抠图服务不可用 |
| 424 | `AI_UNAVAILABLE` | AI 服务不可用 |
| 424 | `WEATHER_UNAVAILABLE` | 天气服务不可用且无缓存 |
| 422 | `WARDROBE_TOO_SMALL` | 衣柜单品不足，无法生成搭配 |
| 500 | `INTERNAL_ERROR` | 服务内部错误 |

### 1.7 限流

| 端点类别 | 限制 |
| --- | --- |
| 登录 / 注册 | 每 IP 每分钟 10 次 |
| 图片上传 | 每用户每分钟 30 次 |
| 搭配推荐 | 每用户每分钟 5 次。新建云端推荐计入共享对话额度（默认每日 200 次），本地规则、命中缓存和复用进行中的任务不占日额度 |
| 云端抠图和效果图 | 共享生图额度（默认每用户每日 100 次）。批量抠图按整批检查，剩余额度不足返回 429，保留剩余额度 |
| 天气查询 | 每用户每分钟 20 次（后端有缓存，主要防滥用） |
| 其他 | 每用户每分钟 300 次 |

---

## 2. 认证

### `POST /api/v1/auth/register`

```json
// Request
{ "email": "user@example.com", "password": "abc12345", "nickname": "小周" }

// 201 Response
{
  "access_token": "eyJhbGciOi...",
  "token_type": "bearer",
  "expires_in": 1800,
  "user": {
    "id": "01923f8a-7c2e-7000-8a1b-3f2e1d0c9b8a",
    "email": "user@example.com",
    "nickname": "小周",
    "onboarding_completed": false
  }
}
```

### `POST /api/v1/auth/login`

请求 `{ "email", "password" }`，响应同上。

### `POST /api/v1/auth/refresh`

优先使用 Cookie，缺少时兼容请求体中的 `refresh_token`。注册、登录、刷新均通过 Set-Cookie 下发刷新令牌，JSON 只含访问令牌及用户信息。刷新每个来源 IP 每分钟最多 60 次。

### `POST /api/v1/auth/logout`

撤销当前登录的刷新令牌并清除 Cookie。响应 204。

### `GET /api/v1/auth/sessions` / `DELETE /api/v1/auth/sessions/{id}`

列出与撤销登录设备，`[P2]`。

---

## 3. 用户档案与设置

### `GET /api/v1/me`

```json
{
  "id": "01923f8a-...",
  "email": "user@example.com",
  "profile": {
    "nickname": "小周",
    "avatar_url": "/api/v1/images/01923f.../200.webp?sig=...&exp=...",
    "gender_preference": "female",
    "style_tags": ["minimal", "commute"],
    "city_name": "上海",
    "latitude": 31.2304,
    "longitude": 121.4737,
    "timezone": "Asia/Shanghai"
  },
  "settings": {
    "theme_mode": "system",
    "temperature_unit": "C",
    "week_start": 1,
    "dormant_threshold_days": 365,
    "canvas_background": "kinari",
    "ai_enabled": false,
    "daily_ai_enabled": false,
    "upload_cloud_mode": "ask"
  },
  "stats_summary": {
    "total_items": 128,
    "active_items": 112,
    "total_outfits": 34,
    "utilization_rate": 0.58
  }
}
```

`stats_summary` 内联返回，避免首页为渲染概要数据额外发一次请求。

### `PATCH /api/v1/me/profile` / `PATCH /api/v1/me/settings`

部分更新，只传需要修改的字段。新账号两个 AI 开关默认关闭。`daily_ai_enabled` 独立控制自动生成每日提问，仅在总开关开启时有效。关闭总开关会重置后台生成授权。将 `settings` 接口的 `ai_enabled` 设为 `false` 会关闭云端识别、生图和模型推荐，搭配推荐回退为本地规则。

`upload_cloud_mode` 取值 `ask`（每次询问，默认）/ `always`（直接用云端）/ `never`（只存衣橱）。它只决定客户端是否弹窗，以及上传时传什么 `allow_cloud`；`ai_enabled` 为 `false` 时一律不走云端。

### `POST /api/v1/me/avatar`

`multipart/form-data`，字段 `file`。返回更新后的 profile。

---

## 4. 品类字典

### `GET /api/v1/categories`

返回完整三级树，客户端缓存。支持 `?flat=true` 返回扁平列表。

```json
[
  {
    "id": 100, "code": "top", "name_zh": "上装", "level": 1, "slot": "top",
    "children": [
      {
        "id": 110, "code": "tshirt", "name_zh": "T恤", "level": 2, "slot": "top",
        "children": [
          {
            "id": 111, "code": "tshirt_short", "name_zh": "短袖T恤", "level": 3,
            "slot": "top", "default_warmth": 1, "default_seasons": ["summer"]
          }
        ]
      }
    ]
  }
]
```

响应带 `ETag`，客户端可用 `If-None-Match` 换取 304。

---

## 5. 单品

### `POST /api/v1/items/upload`

上传图片并创建单品。查询参数 `allow_cloud` 默认为 `false`。客户端应先读取 `GET /api/v1/meta/ai-capabilities`，告知用户第三方处理用途，用户选择本次使用云端 AI 后才传 `allow_cloud=true`。未授权时由衣橱服务器本地抠图，不消耗云端生图额度，也不会自动发起视觉识别。此时需传入每件衣物的部位 `category_ids`。

```http
POST /api/v1/items/upload
Content-Type: multipart/form-data

files: [File, File, ...]   // 最多 9 个
```

```json
// 202 Accepted
{
  "items": [
    {
      "id": "01923fa1-...",
      "status": "processing",
      "segmentation_status": "pending",
      "original_image_url": "/api/v1/images/01923fb2.../600.webp?sig=...&exp=...",
      "job_id": "01923fc3-...",
      "queue_position": 1,
      "estimated_wait_seconds": 10
    }
  ]
}
```

**4xx 表示整个请求没有保存任何照片**：服务端先校验完全部图片再开始写入，客户端可以拆开重试。5xx 或响应丢失时可能已保存一部分，客户端不得自动重发，否则会产生重复单品。

返回 202 而非 201，明确表示处理尚未完成。客户端立即用返回的 ID 在网格中插入占位卡片。

**客户端必须先压缩再上传**：图片长边超过 2048px 的部分会被服务端强制缩放。客户端在上传前完成压缩不只是为了省流量——5Mbps 的上行链路下，一张未压缩的 4000px 照片可能要传十几秒。

**服务端同样强制校验尺寸**，不信任客户端压缩。这道校验是内存安全的关键防线：抠图推理的内存占用与输入尺寸直接相关，放行一张超大图足以让 4GB 的服务器触发 OOM。

**`estimated_wait_seconds` 的意义**：抠图任务在目标部署环境下**串行执行**，单张耗时 6–15 秒。批量上传 9 张意味着最后一张要等近两分钟。返回队列位置与预估等待时间，让客户端能给出诚实的进度反馈，而不是让用户对着转圈图标猜测。预估值按队列长度乘以近期平均耗时计算。

### `GET /api/v1/items`

**查询参数**

| 参数 | 类型 | 说明 |
| --- | --- | --- |
| `q` | string | 搜索关键词，匹配名称、品牌、标签、备注 |
| `category_id` | int[] | 品类 ID，传一级或二级时自动包含其全部子类 |
| `slot` | string[] | 穿着部位 |
| `color` | string[] | 色卡键，匹配主色或副色 |
| `season` | string[] | 季节 |
| `occasion` | string[] | 场合 |
| `brand` | string[] | 品牌 |
| `tag_id` | uuid[] | 标签 |
| `status` | string[] | 状态，**默认 `active`**，需显式传值才能看到收纳与已出清 |
| `warmth_level` | int[] | 保暖等级 |
| `warmth_min` / `warmth_max` | int | 保暖等级区间，默认按单品记录值筛选 |
| `weather_suitable` | bool | 默认 false。首页传 true，仅筛选在用且可搭配的单品，缺省厚薄按品类补齐，包袋和非保暖配饰免厚薄限制 |
| `avoid_suede` | bool | 天气推荐时传入天气建议的同名字段，为 true 时排除麂皮鞋包 |
| `never_worn` | bool | 仅从未穿过 |
| `dormant_days` | int | 超过 N 天未穿 |
| `price_min` / `price_max` | number | 价格区间 |
| `sort` | string | `-created_at`（默认）/ `-last_worn_at` / `-wear_count` / `wear_count` / `-purchase_price` / `-purchase_date` |
| `cursor` / `limit` | — | 分页 |

同一维度内多值为 OR，不同维度之间为 AND。

```json
// 200 Response
{
  "items": [
    {
      "id": "01923fa1-...",
      "name": "米白色针织衫",
      "status": "active",
      "category": { "id": 133, "name_zh": "薄针织衫", "path": "上装 / 针织衫 / 薄针织衫", "slot": "top" },
      "primary_color": { "key": "off_white", "name_zh": "米白", "hex": "#F5F1E8" },
      "secondary_color": null,
      "seasons": ["spring", "autumn"],
      "occasions": ["commute", "casual"],
      "material": "wool",
      "brand": "UNIQLO",
      "warmth_level": 2,
      "purchase_price": "299.00",
      "purchase_currency": "CNY",
      "purchase_date": "2025-10-12",
      "wear_count": 14,
      "last_worn_at": "2026-08-21",
      "cost_per_wear": "21.36",
      "tags": [{ "id": "01923f...", "name": "基础款" }],
      "image_urls": {
        "icon": "/api/v1/images/01923fb2.../100.webp?sig=...&exp=...",
        "thumb": "/api/v1/images/01923fb2.../200.webp?sig=...&exp=...",
        "medium": "/api/v1/images/01923fb2.../600.webp?sig=...&exp=...",
        "large": "/api/v1/images/01923fb2.../1200.webp?sig=...&exp=..."
      },
      "image_dimensions": { "w": 1200, "h": 1600 },
      "segmentation_status": "succeeded",
      "created_at": "2025-10-12T06:31:00Z"
    }
  ],
  "next_cursor": "eyJpZCI6...",
  "has_more": true,
  "total": 112
}
```

注意 `cost_per_wear` 由服务端计算好并返回，客户端不做业务计算——这是多端一致原则的体现。

### `GET /api/v1/items/{id}`

在列表字段基础上追加：

```json
{
  "note": "洗后略缩水",
  "ai_filled_fields": ["material", "warmth_level"],
  "original_image_url": "/api/v1/images/01923fb0.../1200",
  "temperature_insight": {
    "sample_size": 14,
    "comfortable_range": { "min": 12.5, "max": 21.0 },
    "distribution": [
      { "band": "cold", "count": 2 },
      { "band": "cool", "count": 9 },
      { "band": "mild", "count": 3 }
    ]
  },
  "related_outfits": [
    { "id": "01923fd0-...", "name": "周一通勤", "cover_url": "/api/v1/images/.../600" }
  ],
  "recent_wear_logs": [
    { "id": "01923fe0-...", "worn_date": "2026-08-21", "occasions": ["commute"] }
  ]
}
```

`temperature_insight` 在样本量不足 10 条时返回 `null`，避免小样本给出误导性区间。

### `POST /api/v1/items`

手动创建单品（不经上传，用于无图录入）。

### `PATCH /api/v1/items/{id}`

部分更新。修改任一字段时，服务端自动将该字段从 `ai_filled_fields` 中移除。

### `PATCH /api/v1/items/{id}/status`

```json
{ "status": "stored" }
```

非法流转返回 409 `INVALID_STATE_TRANSITION`。

### `POST /api/v1/items/{id}/resegment`

对已保存的原图重新执行一次抠图。无请求体。默认在服务器本地抠图，不消耗云端额度。用户开启云端 AI 并授权后传查询参数 `allow_cloud=true`，按服务配置执行云端抠图和属性识别。Worker 执行时会再次检查用户开关。

```json
// 202 Response
{ "job_id": "01923fc4-...", "segmentation_status": "pending" }
```

**没有质量档位参数**：当前部署环境只有一个可用模型，重新抠图的意义在于重试偶发失败（推理超时、内存瞬时不足），而非切换到更好的模型。若用户对结果不满意，正确的做法是换一张背景更简洁的照片重新上传，接口会在响应的提示文案中说明这一点。

**幂等性**：若该单品已有进行中的抠图任务，直接返回既有 `job_id` 而非创建新任务。低配环境下重复提交会让串行队列迅速积压。

**产物是新记录**：重新抠图生成新的 `image_asset` 与新的 `storage_key`，原链接不再指向单品的当前图片。

### `POST /api/v1/items/{id}/skip-segmentation`

放弃抠图，直接使用原图，单品进入 `pending_review`。

### `DELETE /api/v1/items/{id}`

软删除。若该单品被搭配引用，响应体返回受影响数量供前端提示：

```json
{ "deleted": true, "affected_outfits": 3, "undo_token": "01923ff1-...", "undo_expires_in": 10 }
```

### `POST /api/v1/items/{id}/restore`

撤销删除，需在 `undo_expires_in` 秒内携带 `undo_token`。

### `POST /api/v1/items/batch`

批量操作。

```json
{
  "item_ids": ["01923fa1-...", "01923fa2-..."],
  "action": "update_status",
  "payload": { "status": "stored" }
}
```

`action` 取值：`update_status` / `add_tags` / `remove_tags` / `delete`。

### `GET /api/v1/items/facets`

返回当前用户衣柜的可用筛选项及各项数量，用于筛选面板渲染，避免客户端猜测哪些选项有数据。

```json
{
  "pending_count": 1,
  "recommendation_min": 8,
  "categories": [{ "id": 100, "name_zh": "上装", "count": 42 }],
  "colors": [{ "key": "black", "name_zh": "黑色", "hex": "#1A1A1A", "count": 23 }],
  "brands": [{ "name": "UNIQLO", "count": 18 }],
  "seasons": [{ "key": "autumn", "count": 61 }],
  "occasions": [{ "key": "commute", "count": 55 }],
  "warmth_levels": [{ "level": 2, "count": 31 }]
}
```

### `POST /api/v1/items/preview-colors`

上传前预览主色，供选择部位窗口生成默认名称。照片不落盘，也不创建单品。取色复用入库后的 `extract_colors`，返回字段与单品主色一致。

```http
POST /api/v1/items/preview-colors
Content-Type: multipart/form-data

files: [File, File, ...]   // 最多 9 个
```

```json
{
  "items": [
    { "primary_color": { "key": "black", "name_zh": "黑色", "hex": "#1A1A1A", "group": "neutral" } },
    { "primary_color": null }
  ]
}
```

无法判断主色时对应项的 `primary_color` 为 `null`。校验规则与上传相同：未选图片、超过批量上限或单文件超过 20MB 返回 422。

### `POST /api/v1/items/identify`

购买前拍照识别。照片会发给云端视觉模型，但不落盘，也不创建单品。

```http
POST /api/v1/items/identify
Content-Type: multipart/form-data

file: File
```

```json
{
  "category": { "id": 213, "name_zh": "Cargo pants", "slot_category_id": 200, "group_category_id": 210 },
  "color": { "key": "dark_green", "name_zh": "Dark green", "hex": "#2E4A38", "group": "cool" },
  "confidence": 0.95
}
```

没认出来时返回 200，`category` 与 `color` 均为 `null`。`ai_enabled` 为 `false` 返回 403 `AI_DISABLED`；未配置识别服务返回 503 `AI_NOT_CONFIGURED`；模型超时或出错返回 503 `IDENTIFY_UNAVAILABLE`；每分钟 10 次、每天 `ITEM_IDENTIFY_DAILY_LIMIT_PER_USER`（默认 50）次，超出返回 429。

### `GET /api/v1/items/similar`

购买前查重。

```http
GET /api/v1/items/similar?category_id=111&color=white
GET /api/v1/items/similar?category_id=111&color_hex=%23FDFDFD
```

`category_id` 必填，可传任意层级；可选 `color`、`color_hex`、`warmth`（1–5）和 `material`。只比较在用和收纳中的单品。

```json
{
  "category": { "id": 111, "name_zh": "短袖T恤" },
  "same_slot_count": 9,
  "counts": { "duplicate": 3, "similar": 0, "related": 2 },
  "unworn_counts": { "duplicate": 2, "similar": 0, "related": 1 },
  "items": [ { "id": "01923fa1-...", "name": "...", "match": "duplicate", "color_distance": 0.6 } ]
}
```

`duplicate` 需要三级品类相同、颜色接近。`similar` 表示品类或部位相同且颜色相近。选定材质或厚薄后，信息缺失或不符的结果只标为 `related`。`counts` 与 `unworn_counts` 按全部匹配项统计，卡片只展示前 12 件。

---

## 6. 图片

### `GET /api/v1/images/{image_id}/{size}.webp`

| size | 用途 | 典型体积 |
| --- | --- | --- |
| `100` | 日历格缩略图 | 3–6 KB |
| `200` | 衣柜网格、画布抽屉 | 8–15 KB |
| `600` | 画布元素、搭配详情 | 25–40 KB |
| `1200` | 单品详情大图 | 80–120 KB |

**派生图统一为 WebP**（有损 q80，保留 alpha 通道），响应 `Content-Type: image/webp`。目标部署环境仅有 5Mbps 出网带宽，PNG 派生图的体积约为 WebP 的五倍，会让画布抽屉的加载时间从 1.4 秒劣化到 7 秒。

### `GET /api/v1/images/{image_id}/original`

返回无损母版（抠图产物为 PNG，未抠图的原图为 JPEG）。**仅供用户主动「查看原图」使用，不应出现在任何列表或网格中**——单张可达数百 KB 到数 MB，在 5Mbps 带宽下批量加载会直接拖垮页面。

### 鉴权与缓存

图片是私密资源，必须校验归属。为兼容 `<img>` 标签无法携带 Authorization 头的问题，采用**签名 URL** 方案：列表接口返回的 `image_urls` 已包含短时效签名参数。

```
/api/v1/images/01923fb2-.../600.webp?sig=a3f2...&exp=1756704000
```

签名有效期 6 小时，过期后客户端重新拉取列表即可获得新签名。

单品原图和抠图采用 `private, max-age=<剩余秒数>, must-revalidate`，上限为 `IMAGE_CACHE_MAX_AGE`。单品删除后服务端拒绝旧链接，撤销删除可恢复未过期链接。肖像、参考图等其他图片及错误响应采用 `private, no-store`。代理必须保留完整签名参数和响应缓存头。

### `DELETE /api/v1/images/{image_id}`

软删除，物理文件延迟 30 天清除。

---

## 7. 标签

| 端点 | 说明 |
| --- | --- |
| `GET /api/v1/tags` | 当前用户全部标签，按 `usage_count` 降序 |
| `POST /api/v1/tags` | 创建标签，`{ "name": "基础款" }`，重名返回已有标签 |
| `PATCH /api/v1/tags/{id}` | 重命名 |
| `DELETE /api/v1/tags/{id}` | 删除并解除全部关联 |

---

## 8. 搭配

普通保存及采纳推荐只创建画布封面。直接调用创建接口时仍可显式传 `auto_ai_render: true` 请求额外生成通用模特图，失败不影响保存。单独调用 `POST /api/v1/outfits/{outfit_id}/ai-render` 时，`mode` 支持 `flatlay` 与 `model`，只有上身模式显式传入布尔值 `use_portrait: true` 才使用本次提交时的肖像。肖像已删除或更换时回退至通用模特。

生成效果图前需先保存画布。任务记录提交时的图层、单品、图片 ID 和场合。执行前发现搭配已删除、快照缺失或内容变化时，任务以 `OUTFIT_CHANGED` 失败，不向第三方发送图片。生成期间内容变化时，保留生成记录，跳过自动设为封面。

### `POST /api/v1/outfits`

```json
// Request
{
  "name": "周一通勤",
  "occasions": ["commute"],
  "seasons": ["autumn"],
  "rating": 4,
  "canvas_background": "kinari",
  "source": "manual",
  "layers": [
    {
      "item_id": "01923fa1-...",
      "z_index": 1,
      "pos_x": 540.0, "pos_y": 420.0,
      "width": 460.0, "height": 520.0,
      "rotation": 0, "flip_h": false
    },
    {
      "item_id": "01923fa5-...",
      "z_index": 2,
      "pos_x": 540.0, "pos_y": 880.0,
      "width": 400.0, "height": 560.0,
      "rotation": 0, "flip_h": false
    }
  ]
}
```

```json
// 201 Response
{
  "id": "01923fd0-...",
  "name": "周一通勤",
  "cover_status": "processing",
  "cover_url": null,
  "cover_job_id": "01923fd1-...",
  "layers": [ /* 回显，含 item 摘要 */ ],
  "created_at": "2026-09-01T03:40:00Z"
}
```

搭配本身**同步创建**，封面图**异步渲染**。客户端拿到 201 即可返回列表，封面就绪前显示骨架占位。

**校验**：`layers` 不得为空且不超过 20 条；坐标必须落在 0–1080 与 0–1440 范围内；`item_id` 必须属于当前用户。

### `GET /api/v1/outfits`

参数：`occasion`、`season`、`tag_id`、`rating_min`、`item_id`（包含某单品的搭配）、`source`、`sort`（`-created_at` / `-wear_count` / `-rating`）、分页。

```json
{
  "items": [
    {
      "id": "01923fd0-...",
      "name": "周一通勤",
      "occasions": ["commute"],
      "seasons": ["autumn"],
      "rating": 4,
      "source": "manual",
      "cover_url": "/api/v1/images/01923fd2.../600?sig=...",
      "cover_status": "succeeded",
      "item_count": 5,
      "wear_count": 3,
      "last_worn_at": "2026-08-25",
      "created_at": "2026-08-01T10:00:00Z"
    }
  ],
  "next_cursor": null,
  "has_more": false,
  "total": 34
}
```

### `GET /api/v1/outfits/{id}`

返回完整 `layers`，每层内嵌单品摘要与图片地址。已被删除的单品返回：

```json
{
  "item_id": "01923fa9-...",
  "item": null,
  "missing": true,
  "z_index": 3,
  "pos_x": 800.0, "pos_y": 300.0, "width": 200.0, "height": 200.0
}
```

客户端据 `missing` 渲染灰色占位框，其余元素正常显示。

### `PUT /api/v1/outfits/{id}`

全量更新，`layers` 整体替换（画布编辑天然是全量提交）。触发封面图重新渲染。

### `PATCH /api/v1/outfits/{id}`

仅更新元信息（名称、场合、季节、评分），不触碰 layers，不重新渲染封面。

### `DELETE /api/v1/outfits/{id}`

软删除，返回 `undo_token`。

### `POST /api/v1/outfits/{id}/duplicate`

复制一份，便于基于已有搭配微调。

---

## 9. 天气

> 温度带划分与建议规则详见文档 07。

### `GET /api/v1/weather/geocode`

城市搜索要求登录，每个账号每分钟最多 30 次，关键词最多 100 个字符，返回条数范围 1–10。

```http
GET /api/v1/weather/geocode?q=上海&limit=5
```

```json
{
  "results": [
    {
      "name": "上海",
      "admin1": "上海市",
      "country": "中国",
      "latitude": 31.22222,
      "longitude": 121.45806,
      "timezone": "Asia/Shanghai"
    }
  ]
}
```

### `GET /api/v1/weather/current`

```http
GET /api/v1/weather/current?latitude=31.2304&longitude=121.4737
```

不传坐标时使用用户档案中的常驻城市；均无则返回 422。

```json
{
  "location": { "name": "上海", "latitude": 31.23, "longitude": 121.47, "timezone": "Asia/Shanghai" },
  "observed_at": "2026-09-01T04:00:00Z",
  "is_cached": true,
  "cache_age_seconds": 420,
  "current": {
    "temperature": 26.4,
    "apparent_temperature": 28.9,
    "relative_humidity": 72,
    "precipitation": 0.0,
    "wind_speed": 11.2,
    "weather_code": 2,
    "weather_text": "局部多云",
    "weather_icon": "partly_cloudy",
    "is_day": true
  },
  "today": {
    "date": "2026-09-01",
    "temp_max": 29.8, "temp_min": 23.1,
    "apparent_temp_max": 32.4, "apparent_temp_min": 24.0,
    "precipitation_probability_max": 20,
    "precipitation_sum": 0.0,
    "wind_speed_max": 15.6,
    "uv_index_max": 7.2,
    "sunrise": "2026-09-01T05:32:00+08:00",
    "sunset": "2026-09-01T18:14:00+08:00",
    "weather_code": 2,
    "weather_text": "局部多云",
    "weather_icon": "partly_cloudy",
    "temperature_band": "warm",
    "temperature_band_text": "温热"
  },
  "advice": {
    "band": "warm",
    "headline": "轻薄透气即可",
    "description": "短袖或薄长袖，注意室内空调可备薄开衫",
    "skeleton": "短袖或衬衫 + 长裤或半裙 + 帆布鞋",
    "layers": 1,
    "warmth_range": { "min": 1, "max": 2 },
    "avoid_suede": false,
    "notes": ["紫外线较强，注意防晒", "昼夜温差 6.7 度，晚间可备一件薄外套"]
  }
}
```

**关键设计**：`weather_text`、`weather_icon`、`temperature_band`、`advice` 全部由服务端计算。WMO 码映射表、温度带划分、建议规则**只在后端维护一份**，Web 与 App 直接使用，永不出现两端规则不一致的问题。

### `GET /api/v1/weather/forecast`

```http
GET /api/v1/weather/forecast?latitude=31.23&longitude=121.47&days=7
```

`days` 范围 1–16，默认 7。

```json
{
  "location": { "name": "上海", "timezone": "Asia/Shanghai" },
  "is_cached": true,
  "daily": [
    {
      "date": "2026-09-01",
      "temp_max": 29.8, "temp_min": 23.1,
      "apparent_temp_max": 32.4, "apparent_temp_min": 24.0,
      "precipitation_probability_max": 20,
      "precipitation_sum": 0.0,
      "weather_code": 2, "weather_text": "局部多云", "weather_icon": "partly_cloudy",
      "temperature_band": "warm",
      "uv_index_max": 7.2
    }
  ]
}
```

### `GET /api/v1/weather/archive`

历史天气用于回填穿着记录，含首尾日期最多 366 天。

```http
GET /api/v1/weather/archive?latitude=31.23&longitude=121.47&start_date=2026-08-01&end_date=2026-08-31
```

返回结构同 `forecast` 的 `daily`。历史数据永久缓存。

### `POST /api/v1/weather/backfill`

批量回填历史穿着记录的天气快照。

```json
// Request
{ "start_date": "2026-01-01", "end_date": "2026-08-31" }

// 202 Response
{ "job_id": "01923fe5-...", "estimated_records": 143 }
```

### 天气降级行为

服务不可用且无缓存时返回 424 `WEATHER_UNAVAILABLE`。有过期缓存时**仍返回 200**，但携带标记：

```json
{ "is_cached": true, "is_stale": true, "cache_age_seconds": 18400, "...": "..." }
```

客户端据 `is_stale` 展示「数据更新于 X 前」，而不是让整个天气卡失效。

---

## 10. 日历与穿着记录

### `GET /api/v1/calendar`

日历聚合接口含首尾日期最多 93 天。

```http
GET /api/v1/calendar?start_date=2026-09-01&end_date=2026-09-30
```

```json
{
  "days": [
    {
      "date": "2026-09-01",
      "weather": {
        "temp_max": 29.8, "temp_min": 23.1,
        "apparent_temp_max": 32.4, "apparent_temp_min": 24.0,
        "weather_code": 2, "weather_icon": "partly_cloudy",
        "temperature_band": "warm",
        "source": "forecast"
      },
      "logs": [
        {
          "id": "01923fe0-...",
          "log_type": "actual",
          "outfit_id": "01923fd0-...",
          "outfit_name": "周一通勤",
          "cover_url": "/api/v1/images/.../200?sig=...",
          "item_count": 5,
          "occasions": ["commute"]
        }
      ]
    }
  ]
}
```

天气的 `source` 标明数据来源：`archive`（历史实测）/ `forecast`（预报）/ `snapshot`（记录写入时固化的快照）。过去日期优先使用 `snapshot`，保证与记录当时看到的一致。

**一次请求拿全月数据**是刻意的设计：日历是高频视图，逐日请求会造成 30 次往返。

### `POST /api/v1/wear-logs`

```json
// 方式一：引用已有搭配
{
  "worn_date": "2026-09-01",
  "log_type": "actual",
  "outfit_id": "01923fd0-...",
  "occasions": ["commute"],
  "location": "公司",
  "note": "空调有点冷"
}

// 方式二：临时组合单品
{
  "worn_date": "2026-09-01",
  "log_type": "actual",
  "item_ids": ["01923fa1-...", "01923fa5-...", "01923fa8-..."],
  "occasions": ["casual"]
}
```

```json
// 201 Response
{
  "id": "01923fe0-...",
  "worn_date": "2026-09-01",
  "log_type": "actual",
  "items": [ /* 单品摘要 */ ],
  "weather_snapshot": {
    "weather_code": 2,
    "apparent_temp_max": 32.4,
    "apparent_temp_min": 24.0,
    "temperature_band": "warm"
  },
  "updated_item_stats": [
    { "item_id": "01923fa1-...", "wear_count": 15, "last_worn_at": "2026-09-01", "cost_per_wear": "19.93" }
  ]
}
```

方式二可附带 `matching_outfit_id`。顾问卡片始终按展示的 `item_ids` 和 `occasions` 记录。仅当指定搭配属于当前用户、未删除且单品集合一致时，才关联该搭配并更新其穿着统计。搭配已变更或不可用时，按独立组合记录。`matching_outfit_id` 与 `outfit_id` 不能同时传入。

`updated_item_stats` 回传受影响单品的最新计数，客户端可直接更新本地缓存，无需重新拉取列表。

**天气快照**在创建时自动写入：日期为今天或过去则取实测，为未来则取预报。写入后固化不变。

同一天同类型的记录若搭配 ID 相同，或单品集合相同（忽略顺序），返回 409 `DUPLICATE_WEAR_LOG`。用户明确要求重复记录后可传 `force=true`。按用户档案时区判断日期，未来只接受计划，强制提交也不能提前记为已穿。

### `POST /api/v1/wear-logs/{id}/confirm`

仅允许确认当天或更早的计划。确认时同样检查是否已穿过该组合，确认成功后更新单品、搭配的次数和最后穿着日期。

### `DELETE /api/v1/wear-logs/{id}`

软删除，同一事务内回滚穿着计数，`last_worn_at` 重新取剩余记录的最大日期。

### `GET /api/v1/wear-logs/suggestions`

「今天穿了什么」快捷记录的候选，用于降低记录门槛。可选参数 `date`（客户端本地日期），避免服务器时区与用户不同时取错「今天」。

```json
{
  "planned_today": { "id": "01923fe2-...", "outfit_id": "...", "outfit_name": "周三会议", "cover_url": "..." },
  "frequent_outfits": [ /* 最近常穿的 3 套 */ ],
  "weather_recommended": [ /* 依据今日温度带推荐的搭配 */ ]
}
```

---

## 11. 统计

### `GET /api/v1/stats/overview`

```json
{
  "wardrobe": {
    "total_items": 128,
    "active_items": 112,
    "stored_items": 14,
    "disposed_items": 2,
    "total_value": "24680.00",
    "currency": "CNY",
    "items_without_price": 23
  },
  "utilization": {
    "window_days": 365,
    "rate_365d": 0.7222,
    "worn_items_365d": 91,
    "eligible_items": 126,
    "never_worn_count": 18,
    "dormant_count": 11,
    "dormant_threshold_days": 365
  },
  "cost": {
    "average_cost_per_wear": "38.42",
    "total_wears": 642
  },
  "trend": [
    { "month": "2026-04", "utilization_rate": 0.44 },
    { "month": "2026-05", "utilization_rate": 0.49 }
  ]
}
```

### `GET /api/v1/stats/distribution`

```http
GET /api/v1/stats/distribution?dimension=category&level=1
```

`dimension` 取值：`category` / `color` / `season` / `occasion` / `warmth` / `brand`。

```json
{
  "dimension": "category",
  "total": 112,
  "buckets": [
    { "key": "100", "label": "上装", "count": 42, "percentage": 0.375, "total_value": "8420.00" }
  ]
}
```

### `GET /api/v1/stats/items`

排行与清单，`type` 取值：`never_worn` / `dormant` / `most_worn` / `least_worn` / `best_cpw` / `worst_cpw`。

```json
{
  "type": "worst_cpw",
  "items": [
    {
      "id": "01923fa1-...", "name": "真丝衬衫",
      "thumb_url": "...", "purchase_price": "1280.00",
      "wear_count": 1, "cost_per_wear": "1280.00", "last_worn_at": "2025-12-24"
    }
  ]
}
```

### `GET /api/v1/stats/temperature`

天气相关洞察，`[P1]`。

```json
{
  "sample_size": 143,
  "sufficient": true,
  "bands": [
    {
      "band": "cool", "band_text": "微凉", "range": { "min": 10, "max": 16 },
      "wear_count": 48,
      "top_items": [ /* 该温度带高频单品 */ ],
      "available_items": 34,
      "gap_warning": false,
      "gap_level": null
    },
    {
      "band": "cold", "band_text": "寒冷", "range": { "min": 0, "max": 9 },
      "wear_count": 12,
      "top_items": [],
      "available_items": 6,
      "gap_warning": true,
      "gap_level": "few"
    }
  ]
}
```

只返回有穿着记录的温度带。`top_items` 每项含 `id` / `name` / `thumb_url` / `count`。`gap_level`：`severe` 严重不足 / `few` 偏少 / `null` 充足。

样本量不足 10 条时返回 `{ "sufficient": false, "sample_size": 4, "required": 10 }`，客户端展示「再记录 6 天即可解锁」。

### `GET /api/v1/stats/sustainability` `[P1]`

穿满 30 次进度、年度新增与出清对比。

---

## 12. AI 智能搭配

> Prompt 与召回策略详见文档 06。

### `GET /api/v1/styling/today`

首页「今天穿哪套」。纯本地规则，不调用云端，也不占 AI 额度；衣橱不变时，同一用户、日期、场合的结果稳定。

```http
GET /api/v1/styling/today?date=2026-12-24&occasion=commute
```

```json
{
  "date": "2026-12-24",
  "status": "ok",
  "occasion": "commute",
  "weather": { "city_name": "...", "apparent_temp_min": -8.5, "apparent_temp_max": -3.4, "temperature_band": "frigid", "temperature_band_text": "...", "needs_outer": true },
  "missing_slots": [],
  "outfits": [ { "key": "...", "reason": "...", "notes": [], "anchor": { "id": "...", "never_worn": true, "idle_days": null }, "items": [] } ]
}
```

- `status`：`ok` / `not_enough_items` / `no_city` / `weather_unavailable` / `no_match`，都返回 200，由客户端给出对应的下一步。
- `outfits` 最多 4 套，优先安排很久没穿或从没穿过的单品，供「换一套」在本地切换。
- `notes` 每套最多返回一条厚薄建议。普通天气下单件轻微偏差不提示，内搭与外套一起判断，连体装同时覆盖上下身。严寒或酷热时可针对单个部位提醒。
  - `missing_outer` 缺少必要外套，优先于其他建议。
  - `warmer_outer` 换厚外套，`warmer_bottom` 加强腿部保暖。
  - `lighter_outer`、`lighter_top`、`lighter_bottom`、`lighter_onepiece` 分别建议换薄外套、上装、下装或连体装，`lighter_outfit` 建议上下装都换薄。

### `POST /api/v1/styling/suggest`

```json
// Request
{
  "target_date": "2026-09-01",
  "occasion": "commute",
  "must_include_item_ids": ["01923fa1-..."],
  "exclude_item_ids": [],
  "style_hint": "minimal",
  "temperature_override": null,
  "count": 3
}
```

```json
// 202 Response
{ "suggestion_id": "01923ff0-...", "job_id": "01923ff1-...", "status": "processing" }
```

**前置校验**（同步返回，不进入队列）

| 情况 | 响应 |
| --- | --- |
| 在用单品 < 8 件 | 422 `WARDROBE_TOO_SMALL`，`details` 含 `{ "current": 5, "required": 8 }` |
| 缺少上装或下装 | 422 `OUTFIT_INCOMPLETE` |
| 触发限流 | 429 `RATE_LIMITED` |

### `GET /api/v1/styling/suggestions/{id}`

轮询获取结果。

```json
{
  "id": "01923ff0-...",
  "status": "succeeded",
  "generation_mode": "model",
  "target_date": "2026-09-01",
  "context": {
    "occasion": "commute",
    "weather": { "apparent_temp_max": 32.4, "apparent_temp_min": 24.0, "temperature_band": "warm", "weather_text": "局部多云" }
  },
  "outfits": [
    {
      "id": "01923ff2-...",
      "title": "清爽通勤",
      "reason": "今天体感最高 32 度，选了透气的亚麻衬衫搭配阔腿裤，配色维持米白与藏青的低对比，视觉上不燥热。午后有紫外线，建议带上这顶渔夫帽。",
      "items": [
        { "id": "01923fa1-...", "slot": "top", "name": "米白亚麻衬衫", "thumb_url": "..." },
        { "id": "01923fa5-...", "slot": "bottom", "name": "藏青阔腿裤", "thumb_url": "..." },
        { "id": "01923fa8-...", "slot": "shoes", "name": "白色帆布鞋", "thumb_url": "..." }
      ],
      "adopted_outfit_id": null
    }
  ]
}
```

`generation_mode` 为 `rule` 时表示模型不可用已降级，客户端需明确标注「基础推荐」。

### `POST /api/v1/styling/suggestions/{id}/outfits/{outfit_id}/adopt`

采纳方案，转为正式搭配。

```json
// Request
{ "action": "save", "name": "清爽通勤", "add_to_calendar": true }
```

`action` 取值：`save`（存为搭配）/ `to_canvas`（返回画布布局数据，不落库）/ `to_calendar`（存为搭配并创建计划穿搭）。

`to_canvas` 时返回按 slot 自动落位的 layer 坐标，客户端直接载入画布：

```json
{
  "layers": [
    { "item_id": "01923fa1-...", "z_index": 1, "pos_x": 540, "pos_y": 420, "width": 460, "height": 520, "rotation": 0 }
  ]
}
```

**自动落位由服务端计算**，保证 Web 与 App 打开同一套推荐时布局一致。

### `POST /api/v1/styling/feedback`

仅可反馈自己的方案。如指定单品，该单品必须属于本人、未删除且在方案内。原因支持 `temperature_mismatch`、`occasion_mismatch`、`color_clash`、`item_disliked`。

```json
{
  "suggestion_outfit_id": "01923ff2-...",
  "sentiment": "dislike",
  "reason_code": "temperature_mismatch",
  "disliked_item_id": null
}
```

---

## 13. 异步任务

### `GET /api/v1/jobs/{id}`

```json
{
  "id": "01923fc3-...",
  "job_type": "segmentation",
  "status": "processing",
  "progress": 60,
  "target_type": "item",
  "target_id": "01923fa1-...",
  "queue_position": 0,
  "estimated_wait_seconds": 4,
  "result": null,
  "error_code": null,
  "created_at": "2026-09-01T03:30:00Z",
  "started_at": "2026-09-01T03:30:02Z",
  "finished_at": null
}
```

`queue_position` 为 0 表示正在处理中，大于 0 表示前方还有 N 个任务在排队。`estimated_wait_seconds` 按队列长度乘以近期同类任务的平均耗时估算，供客户端展示诚实的等待提示。抠图任务串行执行，这两个字段是低配部署环境下等待体验的关键。

完成后：

```json
{
  "status": "succeeded",
  "progress": 100,
  "result": {
    "item_id": "01923fa1-...",
    "status": "pending_review",
    "image_urls": { "icon": "...", "thumb": "...", "medium": "...", "large": "..." },
    "detected": {
      "category_id": 133,
      "primary_color": "off_white",
      "material": "wool",
      "warmth_level": 2
    }
  }
}
```

### `GET /api/v1/jobs`

批量查询，**这是避免请求风暴的关键端点**。一次上传 9 张图片时，客户端应发一次批量查询而不是 9 次单查。

```http
GET /api/v1/jobs?ids=01923fc3-...,01923fc4-...,01923fc5-...
GET /api/v1/jobs?status=queued,processing&job_type=segmentation
```

```json
{ "jobs": [ /* 同上结构 */ ] }
```

### `POST /api/v1/jobs/{id}/retry`

重试失败任务。仅 `failed` 与 `timeout` 状态可重试。

### 13.1 轮询协议

```mermaid
sequenceDiagram
    participant C as 客户端
    participant S as 服务端

    C->>S: POST 提交长任务
    S-->>C: 202 { job_id, status: queued, queue_position, estimated_wait_seconds }
    loop 间隔 2 秒，直至上限
        C->>S: GET /jobs?ids=...（批量）
        alt 处理中
            S-->>C: { status: processing, progress: 40 }
        else 成功
            S-->>C: { status: succeeded, result: {...} }
            Note over C: 停止轮询，更新 UI
        else 失败
            S-->>C: { status: failed, error_code: "..." }
            Note over C: 停止轮询，展示重试入口
        end
    end
    Note over C: 超时后停止轮询<br/>提示稍后自动更新
```

**客户端规则**

| 规则 | 值 |
| --- | --- |
| 轮询间隔 | 2 秒固定间隔（任务耗时可预期，无需指数退避） |
| 最长轮询（抠图） | **180 秒**，需覆盖满队列 9 张串行处理的最坏情况 |
| 最长轮询（AI 搭配 / 封面渲染） | 90 秒 |
| 批量合并 | 同时进行的多个任务合并为一次 `GET /jobs?ids=` |
| 页面重入 | 重新进入页面时对所有未完成任务发起一次批量查询 |
| 超时处理 | 停止轮询但不报错，提示「处理中，稍后自动更新」 |

**抠图轮询上限为什么是 180 秒**：抠图在目标部署环境下串行执行，单张 6–15 秒。一次上传 9 张时，队尾任务的实际等待可达 120 秒以上。若沿用 90 秒上限，用户会在任务仍在正常处理时看到「处理时间较长」的提示，这是误导。轮询期间应结合 `queue_position` 显示真实排队进度。

**为什么用轮询而不是 WebSocket 或 SSE**：任务数量少、持续时间短、客户端形态多（未来还有原生 App），轮询的实现与调试成本远低于长连接，且不需要处理断线重连与代理层的连接保持问题。若未来任务并发量显著上升，可平滑升级为 SSE 而不改变现有契约。

---

## 14. 系统

| 端点 | 说明 |
| --- | --- |
| `GET /api/v1/health` | 健康检查，返回数据库与各 Provider 的可用性 |
| `GET /api/v1/meta/dictionaries` | 一次性返回全部字典常量（色卡、场合、季节、材质、风格、温度带、WMO 映射），客户端启动时拉取并缓存 |

`GET /api/v1/meta/dictionaries` 是**多端一致的重要保障**：所有枚举的展示名、颜色 Hex、图标键都从服务端下发，App 端不需要内置一份可能过期的副本。响应带 `ETag`，变更时才重新下载。

```json
{
  "version": "2026-09-01",
  "colors": [{ "key": "off_white", "name_zh": "米白", "hex": "#F5F1E8", "group": "neutral" }],
  "occasions": [{ "key": "commute", "name_zh": "通勤" }],
  "seasons": [{ "key": "spring", "name_zh": "春" }],
  "materials": [{ "key": "wool", "name_zh": "羊毛" }],
  "style_tags": [{ "key": "minimal", "name_zh": "简约" }],
  "warmth_levels": [{ "level": 1, "name_zh": "极薄", "description": "单穿仅适合炎热天气" }],
  "temperature_bands": [
    { "key": "warm", "name_zh": "温热", "min": 22, "max": 27, "color": "#C09545" }
  ],
  "weather_codes": [{ "code": 61, "name_zh": "小雨", "icon": "rain_light", "is_precipitation": true, "severity": 1 }],
  "canvas_backgrounds": [{ "key": "kinari", "name_zh": "生成色", "hex": "#FAF8F5" }]
}
```

---

## 15. 端点索引

| 分组 | 端点数 | 路径前缀 |
| --- | --- | --- |
| 认证 | 6 | `/auth` |
| 用户 | 4 | `/me` |
| 品类 | 1 | `/categories` |
| 单品 | 11 | `/items` |
| 图片 | 2 | `/images` |
| 标签 | 4 | `/tags` |
| 搭配 | 7 | `/outfits` |
| 天气 | 5 | `/weather` |
| 日历与记录 | 6 | `/calendar` `/wear-logs` |
| 统计 | 5 | `/stats` |
| AI 搭配 | 4 | `/styling` |
| 任务 | 3 | `/jobs` |
| 系统 | 2 | `/health` `/meta` |

合计 60 个端点，全部通过 FastAPI 的 Pydantic 模型自动生成 OpenAPI 文档，App 端可直接由该文档生成类型化客户端代码。
