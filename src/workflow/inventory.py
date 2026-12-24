"""Read the two planners' CSV format, including quoted and multiline titles."""
import csv
import json
import sys

try:
    rows = csv.reader(sys.stdin, strict=True)
    header = next(rows, [])
    if not header or header[0].lstrip("\ufeff") != "id" or header.count("relative_path") != 1:
        raise ValueError("清单 CSV 首列须为 id，另需 relative_path")
    index = header.index("relative_path")
    ids = []
    paths = set()
    for row in rows:
        if not row:
            continue
        if len(row) != len(header) or not row[index].strip() or row[index] in paths:
            raise ValueError(f"清单第 {rows.line_num} 行列数不匹配、路径重复或为空")
        paths.add(row[index])
        ids.append(row[0])
    print(json.dumps(ids))
except (csv.Error, ValueError) as exc:
    sys.exit(str(exc))
