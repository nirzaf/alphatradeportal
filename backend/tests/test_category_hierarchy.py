import pytest
from app.modules.catalog.hierarchy import project_categories, validate_parent
from app.modules.catalog.models import ProductCategory
from app.modules.catalog.service import category_for_write
from fastapi import HTTPException


def tree():
    return [
        ProductCategory(id=1, name="Electronics", active=True, sort_order=1),
        ProductCategory(id=2, name="Phones", parent_id=1, active=True, sort_order=1),
        ProductCategory(id=3, name="Smartphones", parent_id=2, active=True, sort_order=1),
    ]


def test_three_levels_paths_and_stable_identity():
    categories = tree()
    rows = project_categories(list(reversed(categories)))
    assert [row["id"] for row in rows] == [1, 2, 3]
    assert rows[2]["path"] == ["Electronics", "Phones", "Smartphones"]
    assert rows[2]["ancestorIds"] == [1, 2]
    assert rows[2]["depth"] == 3
    assert all(row["effectiveActive"] for row in rows)


@pytest.mark.parametrize("category_id,parent_id", [(None, 3), (1, 1), (1, 3), (2, 3), (1, 99)])
def test_invalid_parent_and_moves_leave_tree_unchanged(category_id, parent_id):
    categories = tree()
    with pytest.raises(HTTPException):
        validate_parent(categories, category_id, parent_id)
    assert [row["depth"] for row in project_categories(categories)] == [1, 2, 3]


def test_subtree_move_validates_descendant_depth():
    categories = tree()
    categories.append(ProductCategory(id=4, name="Other", active=True, sort_order=2))
    with pytest.raises(HTTPException):
        validate_parent(categories, 1, 4)
    validate_parent(categories, 2, 4)
    categories[1].parent_id = 4
    assert next(row for row in project_categories(categories) if row["id"] == 3)["path"] == [
        "Other",
        "Phones",
        "Smartphones",
    ]


def test_inactive_ancestor_blocks_assignment_but_preserves_archived_assignment():
    categories = tree()
    categories[0].active = False
    rows = project_categories(categories)
    assert not any(row["effectiveActive"] for row in rows)
    by_name = {item.name.lower(): item for item in categories}
    with pytest.raises(HTTPException):
        category_for_write(by_name, "Smartphones")
    assert category_for_write(by_name, "Smartphones", allow_inactive=True).id == 3
    with pytest.raises(HTTPException):
        validate_parent(categories, None, 2)
    categories[0].active = True
    categories[1].active = False
    assert [row["effectiveActive"] for row in project_categories(categories)] == [
        True,
        False,
        False,
    ]


def test_corrupt_parent_reference_and_cycle_fail_closed():
    categories = tree()
    categories[0].parent_id = 3
    with pytest.raises(HTTPException):
        project_categories(categories)
    categories[0].parent_id = 88
    with pytest.raises(HTTPException):
        project_categories(categories)
