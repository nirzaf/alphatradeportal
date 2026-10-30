"""Bounded, local-only CSV and table-workbook decoding for catalog previews."""

import csv
import posixpath
import re
import stat
import struct
import unicodedata
import zlib
from dataclasses import dataclass
from importlib import import_module
from io import BytesIO, StringIO
from typing import Any, NoReturn
from urllib.parse import urlsplit
from zipfile import ZIP_DEFLATED, ZIP_STORED, BadZipFile, ZipFile

from fastapi import HTTPException


def require_workbook_parser() -> Any:
    """Return openpyxl only when its hardened XML implementation is enabled."""
    try:
        import_module("defusedxml")
        workbook_module = import_module("openpyxl")
        xml_module = import_module("openpyxl.xml")
        if xml_module.DEFUSEDXML is not True:
            raise ImportError("Workbook XML protection unavailable")
        return workbook_module
    except (ImportError, AttributeError) as error:
        raise HTTPException(503, detail={"code": "IMPORT_PARSER_UNAVAILABLE"}) from error


# The deliberately small, table-only profile avoids external objects and rich
# document relationships. Limits apply before openpyxl can allocate workbook data.
MAX_UPLOAD = 8 * 1024 * 1024
MAX_EXPANDED = 32 * 1024 * 1024
MAX_ENTRIES = 2000
MAX_ROWS = 5000
MAX_COLUMNS = 64
MAX_CELL = 10000
MAX_SHEETS = 20
MAX_RATIO = 100


def _reject(code: str, status: int = 422) -> NoReturn:
    raise HTTPException(status, detail={"code": code})


@dataclass(frozen=True)
class ParseIssue:
    code: str
    row: int | None = None
    column: int | None = None


@dataclass(frozen=True)
class ParsedRow:
    number: int
    cells: tuple[str, ...]


@dataclass(frozen=True)
class ParsedSheet:
    headers: tuple[str, ...]
    rows: tuple[ParsedRow, ...]
    sheet_name: str | None = None


_ALLOWED_MEMBERS = re.compile(
    r"^(?:\[Content_Types\]\.xml|_rels/\.rels|docProps/(?:app|core|custom)\.xml|"
    r"xl/(?:workbook\.xml|_rels/workbook\.xml\.rels|styles\.xml|sharedStrings\.xml|"
    r"theme/theme[0-9]+\.xml|worksheets/sheet[0-9]+\.xml))$"
)
_COORDINATE = re.compile(r"^([A-Z]{1,3})([1-9][0-9]*)$")


def _safe_xml_events(data: bytes):
    from defusedxml.ElementTree import iterparse

    return iterparse(BytesIO(data), events=("start", "end"))


def _column_number(letters: str) -> int:
    result = 0
    for letter in letters:
        result = result * 26 + ord(letter) - ord("A") + 1
    return result


def _validate_xml_member(name: str, data: bytes, members: set[str]) -> None:
    sheet = name.startswith("xl/worksheets/")
    shared = name == "xl/sharedStrings.xml"
    workbook = name == "xl/workbook.xml"
    relationships = name.endswith(".rels")
    sheet_count = 0
    strings_count = 0
    row_count = 0
    current_row = 0
    previous_column = 0
    in_row = False
    in_cell = False
    if b"<!DOCTYPE" in data.upper():
        _reject("IMPORT_FORMAT_UNSUPPORTED")
    try:
        for event, element in _safe_xml_events(data):
            tag = element.tag.rsplit("}", 1)[-1] if isinstance(element.tag, str) else ""
            if event == "start":
                if sheet and tag == "f":
                    _reject("IMPORT_FORMULA_FORBIDDEN")
                if sheet and tag == "row":
                    row_count += 1
                    if row_count > MAX_ROWS + 1:
                        _reject("IMPORT_LIMIT_EXCEEDED", 413)
                    number = element.attrib.get("r")
                    if number is not None and not number.isdigit():
                        _reject("IMPORT_FILE_INVALID")
                    next_row = int(number) if number is not None else current_row + 1
                    if next_row > MAX_ROWS + 1:
                        _reject("IMPORT_LIMIT_EXCEEDED", 413)
                    if in_row or next_row <= current_row:
                        _reject("IMPORT_FILE_INVALID")
                    current_row = next_row
                    previous_column = 0
                    in_row = True
                if sheet and tag == "c":
                    in_cell = True
                    coordinate = element.attrib.get("r", "")
                    match = _COORDINATE.fullmatch(coordinate)
                    if not match:
                        _reject("IMPORT_FILE_INVALID")
                    column = _column_number(match.group(1))
                    cell_row = int(match.group(2))
                    if column > MAX_COLUMNS or cell_row > MAX_ROWS + 1:
                        _reject("IMPORT_LIMIT_EXCEEDED", 413)
                    if not in_row or cell_row != current_row or column <= previous_column:
                        _reject("IMPORT_FILE_INVALID")
                    previous_column = column
                if workbook and tag == "sheet":
                    sheet_count += 1
                    if sheet_count > MAX_SHEETS:
                        _reject("IMPORT_LIMIT_EXCEEDED", 413)
                if shared and tag == "si":
                    strings_count += 1
                    if strings_count > (MAX_ROWS + 1) * MAX_COLUMNS:
                        _reject("IMPORT_LIMIT_EXCEEDED", 413)
                if relationships and tag == "Relationship":
                    target = element.attrib.get("Target", "")
                    parsed = urlsplit(target)
                    if (
                        element.attrib.get("TargetMode", "").lower() == "external"
                        or parsed.scheme
                        or parsed.netloc
                        or parsed.query
                        or parsed.fragment
                        or not target
                        or "\\" in target
                        or ".." in target.split("/")
                    ):
                        _reject("IMPORT_FORMAT_UNSUPPORTED")
                    base = "xl" if name.startswith("xl/") else ""
                    resolved = posixpath.normpath(
                        target.lstrip("/")
                        if target.startswith("/")
                        else posixpath.join(base, target)
                    )
                    if resolved not in members:
                        _reject("IMPORT_FORMAT_UNSUPPORTED")
            else:
                if sheet and tag == "c":
                    in_cell = False
                if sheet and tag == "row":
                    in_row = False
                # One text node may itself be an adversarially large cell.
                if (shared or in_cell) and element.text and len(element.text) > MAX_CELL:
                    _reject("IMPORT_LIMIT_EXCEEDED", 413)
                element.clear()
    except HTTPException:
        raise
    except Exception as error:
        raise HTTPException(422, detail={"code": "IMPORT_FILE_INVALID"}) from error


def _validate_zip_directory(data: bytes) -> None:
    """Bound central-directory entries before ZipFile allocates ZipInfo objects."""
    start = max(0, len(data) - 65557)
    end = data.rfind(b"PK\x05\x06", start)
    if end < 0 or end + 22 > len(data):
        _reject("IMPORT_FILE_INVALID")
    _, disk, directory_disk, disk_count, declared_count, size, offset, comment = struct.unpack_from(
        "<4s4H2IH", data, end
    )
    if end + 22 + comment != len(data):
        _reject("IMPORT_FILE_INVALID")
    if disk or directory_disk or disk_count != declared_count:
        _reject("IMPORT_FORMAT_UNSUPPORTED")
    if declared_count > MAX_ENTRIES:
        _reject("IMPORT_LIMIT_EXCEEDED", 413)
    if offset + size != end or offset > end:
        _reject("IMPORT_FILE_INVALID")
    position = offset
    count = 0
    while position < end:
        if position + 46 > end or data[position : position + 4] != b"PK\x01\x02":
            _reject("IMPORT_FILE_INVALID")
        name_len, extra_len, comment_len = struct.unpack_from("<3H", data, position + 28)
        position += 46 + name_len + extra_len + comment_len
        count += 1
        if count > MAX_ENTRIES:
            _reject("IMPORT_LIMIT_EXCEEDED", 413)
        if position > end:
            _reject("IMPORT_FILE_INVALID")
    if position != end or count != declared_count:
        _reject("IMPORT_FILE_INVALID")


def validate_xlsx_container(data: bytes) -> None:
    """Validate every member and relationship without extracting anything to disk."""
    if not isinstance(data, bytes):
        _reject("IMPORT_FILE_INVALID")
    if len(data) > MAX_UPLOAD:
        _reject("IMPORT_LIMIT_EXCEEDED", 413)
    _validate_zip_directory(data)
    try:
        with ZipFile(BytesIO(data)) as archive:
            entries = archive.infolist()
            if len(entries) > MAX_ENTRIES:
                _reject("IMPORT_LIMIT_EXCEEDED", 413)
            members: set[str] = set()
            total = 0
            for entry in entries:
                name = entry.filename
                if (
                    not name
                    or "\\" in name
                    or "\x00" in name
                    or name.startswith("/")
                    or posixpath.normpath(name) != name
                    or name in members
                    or not _ALLOWED_MEMBERS.fullmatch(name)
                    or stat.S_ISLNK(entry.external_attr >> 16)
                    or entry.flag_bits & 1
                    or entry.compress_type not in {ZIP_STORED, ZIP_DEFLATED}
                ):
                    _reject("IMPORT_FORMAT_UNSUPPORTED")
                members.add(name)
                total += entry.file_size
                if total > MAX_EXPANDED or entry.file_size > MAX_RATIO * max(
                    entry.compress_size, 1
                ):
                    _reject("IMPORT_LIMIT_EXCEEDED", 413)
            if (
                not {
                    "[Content_Types].xml",
                    "_rels/.rels",
                    "xl/workbook.xml",
                    "xl/_rels/workbook.xml.rels",
                }
                <= members
            ):
                _reject("IMPORT_FILE_INVALID")
            for entry in entries:
                # ZipFile verifies CRC/declared sizes. The streaming ceiling also
                # bounds malformed input before concatenating any one XML member.
                with archive.open(entry) as stream:
                    chunks = []
                    size = 0
                    while chunk := stream.read(65536):
                        size += len(chunk)
                        if size > entry.file_size or size > MAX_EXPANDED:
                            _reject("IMPORT_LIMIT_EXCEEDED", 413)
                        chunks.append(chunk)
                    data_part = b"".join(chunks)
                _validate_xml_member(entry.filename, data_part, members)
    except HTTPException:
        raise
    except (
        BadZipFile,
        OSError,
        ValueError,
        RuntimeError,
        EOFError,
        OverflowError,
        zlib.error,
    ) as error:
        raise HTTPException(422, detail={"code": "IMPORT_FILE_INVALID"}) from error


def _normalize_headers(values: list[str]) -> tuple[str, ...]:
    if not values or len(values) > MAX_COLUMNS:
        _reject("IMPORT_HEADER_INVALID")
    cleaned = tuple(value.strip() for value in values)
    keys = [unicodedata.normalize("NFKC", value).casefold() for value in cleaned]
    if any(not value or "\x00" in value or len(value) > MAX_CELL for value in cleaned) or len(
        set(keys)
    ) != len(keys):
        _reject("IMPORT_HEADER_INVALID")
    return cleaned


def _collect_rows(rows, *, sheet_name: str | None = None) -> ParsedSheet:
    headers: tuple[str, ...] | None = None
    result = []
    for count, (number, values) in enumerate(rows, start=1):
        if count > MAX_ROWS + 1 or len(values) > MAX_COLUMNS:
            _reject("IMPORT_LIMIT_EXCEEDED", 413)
        if any(len(value) > MAX_CELL for value in values):
            _reject("IMPORT_LIMIT_EXCEEDED", 413)
        if any("\x00" in value for value in values):
            _reject("IMPORT_FILE_INVALID")
        if headers is None:
            headers = _normalize_headers(values)
        elif any(value.strip() for value in values):
            if len(values) > len(headers) and any(
                value.strip() for value in values[len(headers) :]
            ):
                _reject("IMPORT_HEADER_INVALID")
            normalized = values[: len(headers)] + [""] * max(0, len(headers) - len(values))
            result.append(ParsedRow(number=number, cells=tuple(normalized)))
    if headers is None:
        _reject("IMPORT_HEADER_INVALID")
    return ParsedSheet(headers=headers, rows=tuple(result), sheet_name=sheet_name)


def parse_catalog_file(
    data: bytes, *, filename: str, sheet_name: str | None = None, delimiter: str = "comma"
) -> ParsedSheet:
    """Decode bounded local CSV/XLSX data. Never execute formulas or access network."""
    if not isinstance(data, bytes) or not isinstance(filename, str):
        _reject("IMPORT_FILE_INVALID")
    if len(data) > MAX_UPLOAD:
        _reject("IMPORT_LIMIT_EXCEEDED", 413)
    extension = filename.rsplit(".", 1)[-1].lower() if "." in filename else ""
    if extension not in {"csv", "xlsx"} or delimiter not in {"comma", "tab", "semicolon"}:
        _reject("IMPORT_FORMAT_UNSUPPORTED")
    if extension == "csv":
        if data.startswith((b"PK\x03\x04", b"PK\x05\x06", b"PK\x07\x08")) or sheet_name is not None:
            _reject("IMPORT_FORMAT_UNSUPPORTED")
        try:
            content = data.decode("utf-8-sig")
        except UnicodeDecodeError as error:
            raise HTTPException(422, detail={"code": "IMPORT_ENCODING_INVALID"}) from error
        try:
            reader = csv.reader(
                StringIO(content, newline=""),
                delimiter={"comma": ",", "tab": "\t", "semicolon": ";"}[delimiter],
                strict=True,
            )

            def csv_rows():
                previous_line = 0
                for row in reader:
                    start_line = previous_line + 1
                    previous_line = reader.line_num
                    yield start_line, row

            return _collect_rows(csv_rows())
        except HTTPException:
            raise
        except csv.Error as error:
            if str(error).startswith("field larger than field limit"):
                _reject("IMPORT_LIMIT_EXCEEDED", 413)
            raise HTTPException(422, detail={"code": "IMPORT_FILE_INVALID"}) from error
    if not data.startswith(b"PK"):
        _reject("IMPORT_FILE_INVALID")
    parser = require_workbook_parser()
    validate_xlsx_container(data)
    workbook = None
    try:
        workbook = parser.load_workbook(
            BytesIO(data), read_only=True, data_only=False, keep_links=False, keep_vba=False
        )
        if len(workbook.worksheets) > MAX_SHEETS:
            _reject("IMPORT_LIMIT_EXCEEDED", 413)
        for sheet in workbook.worksheets:
            sheet.reset_dimensions()
        nonempty = [
            sheet
            for sheet in workbook.worksheets
            if any(any(cell.value is not None for cell in row) for row in sheet.iter_rows())
        ]
        if sheet_name is None:
            if len(nonempty) > 1:
                _reject("IMPORT_SHEET_REQUIRED")
            if not nonempty:
                _reject("IMPORT_HEADER_INVALID")
            sheet = nonempty[0]
        elif sheet_name not in workbook.sheetnames:
            _reject("IMPORT_FILE_INVALID")
        else:
            sheet = workbook[sheet_name]

        def rows():
            for number, row in enumerate(sheet.iter_rows(), start=1):
                values = []
                for cell in row:
                    if cell.data_type == "f":
                        _reject("IMPORT_FORMULA_FORBIDDEN")
                    value = cell.value
                    values.append(
                        ""
                        if value is None
                        else "true"
                        if value is True
                        else "false"
                        if value is False
                        else str(value)
                    )
                yield number, values

        return _collect_rows(rows(), sheet_name=sheet.title)
    except HTTPException:
        raise
    except Exception as error:
        raise HTTPException(422, detail={"code": "IMPORT_FILE_INVALID"}) from error
    finally:
        if workbook is not None:
            workbook.close()


async def parse_catalog_file_async(data: bytes, **options: Any) -> ParsedSheet:
    """Use the existing bounded CPU executor rather than blocking the event loop."""
    from app.platform.concurrency import run_cpu_bound

    return await run_cpu_bound(parse_catalog_file, data, **options)
