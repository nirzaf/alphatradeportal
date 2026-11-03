"""The catalog serializer preserves data while protecting spreadsheet text."""

import csv
import io
from decimal import Decimal
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest
from app.modules.catalog.export import FIELDS, catalog_csv
from app.modules.catalog.products_router import export_admin_products
from fastapi import HTTPException


@pytest.mark.asyncio
async def test_catalog_csv_quotes_text_preserves_prices_and_closes_cursor():
    values = dict.fromkeys(FIELDS, None)
    values.update(
        id=1,
        sku="A,1",
        name="\t＝SUM(1,2)",
        price=Decimal("123456789.10"),
        active=False,
        additional_category_links=[SimpleNamespace(category_id=3)],
        image_urls=["https://example.test/a.jpg"],
        localized={"ta": {"name": "தேநீர்"}},
    )
    product = SimpleNamespace(**values)

    class Result:
        close = AsyncMock()

        def __aiter__(self):
            async def rows():
                yield product

            return rows()

    result = Result()
    output = b"".join([chunk async for chunk in catalog_csv(result)])
    row = next(csv.DictReader(io.StringIO(output.decode("utf-8-sig"))))
    assert row["sku"] == "A,1"
    assert row["name"] == "'\t＝SUM(1,2)"
    assert row["price"] == "123456789.10"
    assert row["active"] == "False"
    assert row["additional_category_ids"] == "[3]"
    assert "தேநீர்" in row["localized"]
    result.close.assert_awaited_once()


@pytest.mark.asyncio
async def test_catalog_csv_closes_cursor_if_download_is_cancelled_after_headers():
    result = SimpleNamespace(close=AsyncMock())
    output = catalog_csv(result)
    assert (await anext(output)).startswith(b"\xef\xbb\xbf")
    await output.aclose()
    result.close.assert_awaited_once()


@pytest.mark.asyncio
async def test_support_session_is_rejected_before_catalog_query():
    db = SimpleNamespace(stream_scalars=AsyncMock())
    with pytest.raises(HTTPException) as error:
        await export_admin_products(db, object(), {"support_session_id": "support"})
    assert error.value.status_code == 403
    db.stream_scalars.assert_not_awaited()
