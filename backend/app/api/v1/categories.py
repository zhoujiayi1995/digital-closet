from fastapi import APIRouter, Request, Response

from app.domain.categories import CATEGORY_SEED

router = APIRouter(prefix="/categories", tags=["categories"])


def _tree() -> list[dict]:
    by_parent: dict[int | None, list] = {}
    for c in CATEGORY_SEED:
        by_parent.setdefault(c.parent_id, []).append(c)
    def build(parent_id):
        nodes = []
        for c in sorted(by_parent.get(parent_id, []), key=lambda x: x.sort_order):
            nodes.append(
                {
                    "id": c.id,
                    "code": c.code,
                    "name_zh": c.name_zh,
                    "level": c.level,
                    "slot": c.slot,
                    "default_warmth": c.default_warmth,
                    "default_seasons": list(c.default_seasons),
                    "children": build(c.id),
                }
            )
        return nodes
    return build(None)


@router.get("")
async def list_categories(request: Request, response: Response, flat: bool = False):
    etag = '"categories-v1"'
    if request and request.headers.get("if-none-match") == etag:
        return Response(status_code=304, headers={"ETag": etag})
    if response:
        response.headers["ETag"] = etag
    if flat:
        return [
            {
                "id": c.id,
                "parent_id": c.parent_id,
                "code": c.code,
                "name_zh": c.name_zh,
                "level": c.level,
                "slot": c.slot,
                "default_warmth": c.default_warmth,
                "default_seasons": list(c.default_seasons),
            }
            for c in CATEGORY_SEED
        ]
    return _tree()
