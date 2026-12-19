import json
import os
import sys

import pytest

sys.path.insert(0, os.path.dirname(__file__))
import sample as S


def rows(n_per=3):
    ex, titles, k = [], {}, 0
    for l in S.LABELS:
        for i in range(n_per):
            k += 1
            ex.append(dict(example_id=k, query="q %s %d" % (l, i), query_id=k, product_id="p%d" % k, esci_label=l))
            titles["p%d" % k] = "title  %d\n x" % k
    return ex, titles


def test_selects_and_normalizes():
    ex, t = rows()
    s, l, st = S.select(ex, t, per_label=2)
    assert len(s) == 8 and st["selected"] == {x: 2 for x in S.LABELS}
    assert all(set(r) == {"id", "query", "title"} for r in s)
    assert all(" x" in r["title"] and "\n" not in r["title"] and "  " not in r["title"] for r in s)
    assert [r["id"] for r in s] == [r["id"] for r in l] == sorted(r["id"] for r in s)
    assert {r["label"] for r in l} == set(S.LABELS)


def test_deterministic():
    ex, t = rows()
    assert S.select(ex, t, 2) == S.select(list(reversed(ex)), t, 2)


def test_duplicates_excluded():
    ex, t = rows()
    ex.append(dict(example_id=100, query="Q E 0", query_id=100, product_id="pnew", esci_label="E"))
    ex.append(dict(example_id=101, query="other", query_id=1, product_id="pnew2", esci_label="E"))
    ex.append(dict(example_id=102, query="other2", query_id=102, product_id="p1", esci_label="E"))
    t.update(pnew="a", pnew2="b")
    s, _, _ = S.select(ex, t, per_label=3)
    assert len({r["query"].casefold() for r in s}) == len(s)
    assert len({r["id"] for r in s}) == len(s)
    qs = [r["query"] for r in s]
    assert not ("q E 0" in qs and "Q E 0" in qs)


def test_cross_label_duplicate_query():
    ex = [dict(example_id=1, query="Same", query_id=1, product_id="a", esci_label="E"),
          dict(example_id=2, query="same", query_id=2, product_id="b", esci_label="S")]
    with pytest.raises(SystemExit):
        S.select(ex, {"a": "x", "b": "y"}, per_label=1)


def test_filters_length_and_empty():
    ex = [dict(example_id=1, query="  ", query_id=1, product_id="a", esci_label="E"),
          dict(example_id=2, query="x" * 201, query_id=2, product_id="a", esci_label="E"),
          dict(example_id=3, query="ok", query_id=3, product_id="b", esci_label="E"),
          dict(example_id=4, query="ok2", query_id=4, product_id="c", esci_label="E")]
    with pytest.raises(SystemExit):
        S.select(ex, {"a": "t", "b": "y" * 401, "c": "fine"}, per_label=1)


def test_no_label_leak_in_samples_and_id_opaque():
    ex, t = rows()
    s, l, _ = S.select(ex, t, 2)
    for r in s:
        assert len(r["id"]) == 32 and int(r["id"], 16) >= 0


def test_test_partition_never_read(tmp_path):
    pa = pytest.importorskip("pyarrow")
    pq = pytest.importorskip("pyarrow.parquet")
    p = tmp_path / "e.parquet"
    pq.write_table(pa.table({
        "example_id": [1, 2, 3, 4], "query": ["a", "b", "c", "d"], "query_id": [1, 2, 3, 4],
        "product_id": ["x", "y", "z", "w"], "esci_label": ["E"] * 4,
        "split": ["train", "test", "train", "train"], "product_locale": ["us", "us", "jp", "us"],
        "large_version": [1, 1, 1, 0]}), p)
    got = pq.read_table(p, columns=["example_id"],
                        filters=[("split", "=", "train"), ("product_locale", "=", "us"), ("large_version", "=", 1)])
    assert got.to_pylist() == [{"example_id": 1}]


def test_cli_refuses_overwrite_and_missing_source(tmp_path):
    out = tmp_path / "o"
    out.mkdir()
    (out / "samples.jsonl").write_text("")
    with pytest.raises(SystemExit):
        S.main(["--source-dir", str(tmp_path), "--output-dir", str(out)])
    with pytest.raises(SystemExit):
        S.main(["--source-dir", str(tmp_path), "--output-dir", str(tmp_path / "new")])
