"""T042 bounded local import parser: hostile bytes remain data, never executable code."""

from io import BytesIO
from zipfile import ZIP_DEFLATED, ZipFile

import pytest
from app.modules.catalog.import_parser import parse_catalog_file, validate_xlsx_container
from fastapi import HTTPException
from openpyxl import Workbook


def workbook(*sheets):
    book = Workbook()
    book.remove(book.active)
    for name, rows in sheets:
        sheet = book.create_sheet(name)
        for row in rows:
            sheet.append(row)
    result = BytesIO()
    book.save(result)
    book.close()
    return result.getvalue()


def rewrite(data, mutate):
    with ZipFile(BytesIO(data)) as archive:
        members = {item.filename: archive.read(item) for item in archive.infolist()}
    mutate(members)
    output = BytesIO()
    with ZipFile(output, "w", compression=ZIP_DEFLATED) as archive:
        for name, value in members.items():
            archive.writestr(name, value)
    return output.getvalue()


def error_code(data, *, filename="fixture.xlsx", **kwargs):
    with pytest.raises(HTTPException) as exc:
        parse_catalog_file(data, filename=filename, **kwargs)
    return exc.value.status_code, exc.value.detail["code"]


def test_csv_bom_quotes_multiline_and_trilingual_values():
    data = '\ufeffName,Description\n"தேநீர்","පළමු\nදෙවන"\nTea,"A, B"\n'.encode()
    result = parse_catalog_file(data, filename="fixtures.csv")
    assert result.headers == ("Name", "Description")
    assert [(row.number, row.cells) for row in result.rows] == [
        (2, ("தேநீர்", "පළමු\nදෙවන")),
        (4, ("Tea", "A, B")),
    ]
    assert parse_catalog_file(b"PK,Name\n12,Tea\n", filename="fixture.csv").headers == (
        "PK",
        "Name",
    )


def test_xlsx_formula_macro_external_relation_rejected():
    formula = workbook(("Sheet", [["sku", "name"], ["S1", "=1+1"]]))
    assert error_code(formula) == (422, "IMPORT_FORMULA_FORBIDDEN")
    clean = workbook(("Sheet", [["sku"], ["S1"]]))
    macro = rewrite(clean, lambda files: files.update({"xl/vbaProject.bin": b"bad"}))
    assert error_code(macro) == (422, "IMPORT_FORMAT_UNSUPPORTED")

    def external(files):
        files["xl/_rels/workbook.xml.rels"] = files["xl/_rels/workbook.xml.rels"].replace(
            b'Target="/xl/worksheets/sheet1.xml"',
            b'Target="https://example.invalid/a" TargetMode="External"',
        )

    external_file = rewrite(clean, external)
    assert error_code(external_file) == (422, "IMPORT_FORMAT_UNSUPPORTED")


@pytest.mark.parametrize(
    "data",
    [
        b"a\n" + b"x\n" * 5001,
        (",".join(f"c{i}" for i in range(65)) + "\n").encode(),
        b"head\n" + b"x" * 10001,
        b"x" * (8 * 1024 * 1024 + 1),
    ],
)
def test_csv_row_column_cell_and_upload_caps(data):
    assert error_code(data, filename="fixture.csv") == (413, "IMPORT_LIMIT_EXCEEDED")


def test_zip_bomb_ratio_and_unsafe_members_rejected():
    clean = workbook(("Sheet", [["sku"], ["S1"]]))
    bomb = rewrite(clean, lambda files: files.update({"xl/worksheets/sheet1.xml": b"A" * 1000000}))
    assert error_code(bomb) == (413, "IMPORT_LIMIT_EXCEEDED")
    for name in (
        "../escape.xml",
        "/xl/worksheets/sheet2.xml",
        "xl/worksheets/_rels/sheet1.xml.rels",
        "xl/drawings/drawing1.xml",
    ):
        assert error_code(rewrite(clean, lambda files: files.update({name: b"<x/>"}))) == (
            422,
            "IMPORT_FORMAT_UNSUPPORTED",
        )


def test_xlsx_multiple_sheets_requires_selection():
    data = workbook(("First", [["sku"], ["A"]]), ("Second", [["sku"], ["B"]]))
    assert error_code(data) == (422, "IMPORT_SHEET_REQUIRED")
    result = parse_catalog_file(data, filename="fixture.xlsx", sheet_name="Second")
    assert result.sheet_name == "Second" and result.headers == ("sku",)
    assert [(row.number, row.cells) for row in result.rows] == [(2, ("B",))]


def test_malformed_and_encrypted_archive_is_controlled():
    assert error_code(b"PK\x03\x04broken") == (422, "IMPORT_FILE_INVALID")
    data = bytearray(workbook(("Sheet", [["sku"], ["S1"]])))
    local = data.index(b"PK\x03\x04")
    central = data.index(b"PK\x01\x02")
    data[local + 6] |= 1
    data[central + 8] |= 1
    assert error_code(bytes(data)) == (422, "IMPORT_FORMAT_UNSUPPORTED")


@pytest.mark.parametrize(
    "data,code",
    [
        (b"A,A\n1,2\n", "IMPORT_HEADER_INVALID"),
        (b"A,\n1,2\n", "IMPORT_HEADER_INVALID"),
        (b"A\n\xff", "IMPORT_ENCODING_INVALID"),
        (b'A\n"unterminated', "IMPORT_FILE_INVALID"),
    ],
)
def test_invalid_csv_is_controlled(data, code):
    assert error_code(data, filename="fixture.csv") == (422, code)


@pytest.mark.parametrize(
    "delimiter,content", [("tab", b"sku\tname\nA\tTea\n"), ("semicolon", b"sku;name\nA;Tea\n")]
)
def test_explicit_csv_delimiters(delimiter, content):
    result = parse_catalog_file(content, filename="fixture.csv", delimiter=delimiter)
    assert result.headers == ("sku", "name") and result.rows[0].cells == ("A", "Tea")


def test_validator_never_accepts_path_or_filename_as_bytes():
    with pytest.raises(HTTPException):
        validate_xlsx_container(b"not a workbook")
    assert error_code(b"data", filename="fixture.xlsm") == (422, "IMPORT_FORMAT_UNSUPPORTED")


def test_large_csv_field_reports_limit_not_parser_error():
    assert error_code(b"name\n" + b"x" * 200000, filename="fixture.csv") == (
        413,
        "IMPORT_LIMIT_EXCEEDED",
    )


def test_sheet_sparse_extreme_dimensions_and_formula_outside_selected_sheet():
    from openpyxl.utils import get_column_letter

    book = Workbook()
    sheet = book.active
    sheet.title = "First"
    sheet.append(["sku"])
    sheet.append(["A"])
    sheet.cell(2, 65, "beyond")
    output = BytesIO()
    book.save(output)
    assert error_code(output.getvalue()) == (413, "IMPORT_LIMIT_EXCEEDED")
    book.close()
    data = workbook(("First", [["sku"], ["A"]]), ("Second", [["sku"], ["=1+1"]]))
    assert error_code(data, sheet_name="First") == (422, "IMPORT_FORMULA_FORBIDDEN")
    assert get_column_letter(65) == "BM"


def test_duplicate_zip_member_and_symlink_are_not_accepted():
    from zipfile import ZipInfo

    clean = workbook(("Sheet", [["sku"], ["A"]]))
    output = BytesIO()
    with ZipFile(BytesIO(clean)) as source, ZipFile(output, "w") as archive:
        for item in source.infolist():
            archive.writestr(item, source.read(item))
        duplicate = ZipInfo("xl/worksheets/sheet9.xml")
        duplicate.create_system = 3
        duplicate.external_attr = 0o120777 << 16
        archive.writestr(duplicate, b"target")
    assert error_code(output.getvalue()) == (422, "IMPORT_FORMAT_UNSUPPORTED")
    output = BytesIO()
    with ZipFile(BytesIO(clean)) as source, ZipFile(output, "w") as archive:
        for item in source.infolist():
            archive.writestr(item, source.read(item))
        with pytest.warns(UserWarning):
            archive.writestr("xl/workbook.xml", b"<workbook/>")
    assert error_code(output.getvalue()) == (422, "IMPORT_FORMAT_UNSUPPORTED")


def test_xml_entity_and_unresolvable_relationship_fail_closed():
    clean = workbook(("Sheet", [["sku"], ["S1"]]))
    entity = rewrite(
        clean,
        lambda files: files.update(
            {
                "xl/worksheets/sheet1.xml": b'<!DOCTYPE x [<!ENTITY e SYSTEM "file:///etc/passwd">]><x>&e;</x>'
            }
        ),
    )
    assert error_code(entity) == (422, "IMPORT_FORMAT_UNSUPPORTED")

    def missing_target(files):
        files["xl/_rels/workbook.xml.rels"] = files["xl/_rels/workbook.xml.rels"].replace(
            b"/xl/worksheets/sheet1.xml", b"/xl/worksheets/sheet9.xml"
        )

    assert error_code(rewrite(clean, missing_target)) == (422, "IMPORT_FORMAT_UNSUPPORTED")


def test_xlsx_ignores_claimed_dimensions_and_rejects_sparse_out_of_range_cells():
    clean = workbook(("Sheet", [["sku"], ["A"]]))

    def forged_dimension(files):
        path = "xl/worksheets/sheet1.xml"
        files[path] = files[path].replace(
            b'dimension ref="A1:A2"', b'dimension ref="A1:XFD1048576"'
        )

    safe = parse_catalog_file(rewrite(clean, forged_dimension), filename="fixture.xlsx")
    assert safe.rows[0].cells == ("A",)

    def sparse(files):
        path = "xl/worksheets/sheet1.xml"
        files[path] = (
            files[path].replace(b'r="A2"', b'r="A5002"').replace(b'<row r="2"', b'<row r="5002"')
        )

    assert error_code(rewrite(clean, sparse)) == (413, "IMPORT_LIMIT_EXCEEDED")


def test_too_many_sheets_and_archive_entries_are_rejected_before_decoding():
    data = workbook(*[(f"Sheet{i}", [["sku"], ["A"]]) for i in range(21)])
    assert error_code(data) == (413, "IMPORT_LIMIT_EXCEEDED")
    output = BytesIO()
    with ZipFile(output, "w", compression=ZIP_DEFLATED) as archive:
        for number in range(2001):
            archive.writestr(f"xl/worksheets/sheet{number}.xml", b"<x/>")
    assert error_code(output.getvalue()) == (413, "IMPORT_LIMIT_EXCEEDED")


def test_expanded_archive_limit_is_checked_from_metadata_before_decompression():
    import random

    block = random.Random(7).randbytes(16 * 1024) * 64
    output = BytesIO()
    with ZipFile(output, "w", compression=ZIP_DEFLATED) as archive:
        for number in range(33):
            archive.writestr(f"xl/worksheets/sheet{number}.xml", block)
    assert len(output.getvalue()) < 8 * 1024 * 1024
    assert error_code(output.getvalue()) == (413, "IMPORT_LIMIT_EXCEEDED")


async def test_async_parser_uses_existing_cpu_executor(monkeypatch):
    from app.modules.catalog import import_parser

    calls = []

    async def offload(fn, *args, **kwargs):
        calls.append((fn, args, kwargs))
        return fn(*args, **kwargs)

    monkeypatch.setattr("app.platform.concurrency.run_cpu_bound", offload)
    result = await import_parser.parse_catalog_file_async(b"sku\nA\n", filename="fixture.csv")
    assert result.rows[0].cells == ("A",) and calls[0][0] is import_parser.parse_catalog_file


def test_rows_cannot_hide_data_beyond_headers_and_short_rows_are_padded():
    assert error_code(b"sku\nA,hidden\n", filename="fixture.csv") == (422, "IMPORT_HEADER_INVALID")
    result = parse_catalog_file(b"sku,name\nA\n", filename="fixture.csv")
    assert result.rows[0].cells == ("A", "")
    data = workbook(("Sheet", [["sku"], ["A", "hidden"]]))
    assert error_code(data) == (422, "IMPORT_HEADER_INVALID")


def test_duplicate_or_out_of_order_cells_and_rows_fail_before_openpyxl():
    import re

    data = workbook(("Sheet", [["sku"], ["A"]]))

    def duplicate(files):
        path = "xl/worksheets/sheet1.xml"
        files[path] = re.sub(rb'(<c r="A2"[^>]*>.*?</c>)', rb"\1\1", files[path])

    assert error_code(rewrite(data, duplicate)) == (422, "IMPORT_FILE_INVALID")

    def row_mismatch(files):
        path = "xl/worksheets/sheet1.xml"
        files[path] = files[path].replace(b'r="A2"', b'r="A1"')

    assert error_code(rewrite(data, row_mismatch)) == (422, "IMPORT_FILE_INVALID")


def test_forged_zip_entry_count_cannot_bypass_directory_preflight(monkeypatch):
    import struct

    output = BytesIO()
    with ZipFile(output, "w", compression=ZIP_DEFLATED) as archive:
        for number in range(2001):
            archive.writestr(f"xl/worksheets/sheet{number}.xml", b"<x/>")
    data = bytearray(output.getvalue())
    end = data.rfind(b"PK\x05\x06")
    struct.pack_into("<HH", data, end + 8, 1, 1)

    def reject_zipfile(*args, **kwargs):
        raise AssertionError("ZipFile must not allocate members before preflight")

    monkeypatch.setattr("app.modules.catalog.import_parser.ZipFile", reject_zipfile)
    assert error_code(bytes(data)) == (413, "IMPORT_LIMIT_EXCEEDED")
