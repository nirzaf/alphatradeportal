"""Bounded category projections and transaction fencing for a three-level tree."""

from fastapi import HTTPException
from sqlalchemy import and_, or_, select, text
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import aliased

from .models import ProductCategory


async def fence_categories(db: AsyncSession, *, mutation: bool = False) -> None:
    # PostgreSQL table locks fence topology changes, including newly inserted rows.
    # Shared product fences permit concurrent assignments; mutations are exclusive.
    bind = getattr(db, "bind", None)
    if bind is not None and bind.dialect.name == "postgresql":
        mode = "SHARE ROW EXCLUSIVE" if mutation else "SHARE"
        await db.execute(text(f"LOCK TABLE product_categories IN {mode} MODE"))


def effective_category_condition(category=ProductCategory):
    parent = aliased(ProductCategory)
    grandparent = aliased(ProductCategory)
    return and_(
        category.active.is_(True),
        or_(
            category.parent_id.is_(None),
            select(parent.id)
            .where(
                parent.id == category.parent_id,
                parent.active.is_(True),
                or_(
                    parent.parent_id.is_(None),
                    select(grandparent.id)
                    .where(
                        grandparent.id == parent.parent_id,
                        grandparent.active.is_(True),
                        grandparent.parent_id.is_(None),
                    )
                    .exists(),
                ),
            )
            .exists(),
        ),
    )


def subtree_names(name: str):
    root = select(ProductCategory.id).where(ProductCategory.name == name)
    children = select(ProductCategory.id).where(ProductCategory.parent_id.in_(root))
    return select(ProductCategory.name).where(
        or_(
            ProductCategory.name == name,
            ProductCategory.parent_id.in_(root),
            ProductCategory.parent_id.in_(children),
        )
    )


def project_categories(categories):
    records = {category.id: category for category in categories}
    rows = []
    for category in categories:
        path = [category]
        seen = {category.id}
        while path[0].parent_id is not None:
            parent = records.get(path[0].parent_id)
            if parent is None or parent.id in seen or len(path) >= 3:
                raise HTTPException(status_code=409, detail="CATEGORY_INVALID_HIERARCHY")
            seen.add(parent.id)
            path.insert(0, parent)
        rows.append(
            {
                "id": category.id,
                "name": category.name,
                "localized": category.localized,
                "sortOrder": category.sort_order,
                "active": category.active,
                "parentId": category.parent_id,
                "depth": len(path),
                "path": [node.name for node in path],
                "ancestorIds": [node.id for node in path[:-1]],
                "effectiveActive": all(node.active for node in path),
            }
        )
    children = {}
    for row in rows:
        children.setdefault(row["parentId"], []).append(row)
    ordered = []

    def visit(parent_id):
        for row in sorted(
            children.get(parent_id, []), key=lambda row: (row["sortOrder"], row["name"], row["id"])
        ):
            ordered.append(row)
            visit(row["id"])

    visit(None)
    return ordered


def validate_parent(categories, category_id, parent_id):
    records = {category.id: category for category in categories}
    if parent_id is not None and parent_id not in records:
        raise HTTPException(status_code=404, detail="CATEGORY_PARENT_NOT_FOUND")
    if parent_id == category_id and category_id is not None:
        raise HTTPException(status_code=422, detail="CATEGORY_CYCLE")
    if parent_id is not None:
        parent = next(row for row in project_categories(categories) if row["id"] == parent_id)
        if not parent["effectiveActive"]:
            raise HTTPException(status_code=422, detail="CATEGORY_INACTIVE")
    if category_id is None:
        if parent_id is not None and parent["depth"] >= 3:
            raise HTTPException(status_code=422, detail="CATEGORY_MAX_DEPTH")
        return
    category = records[category_id]
    previous = category.parent_id
    category.parent_id = parent_id
    try:
        project_categories(categories)
    except HTTPException as error:
        raise HTTPException(status_code=422, detail="CATEGORY_INVALID_MOVE") from error
    finally:
        category.parent_id = previous
