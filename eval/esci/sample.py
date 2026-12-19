"""Reproducible sampler for Amazon ESCI (source commit 7916cdf6ab75a462e77f20ab40428a10923998d5).

The upstream examples file combines train and test rows. Rows are filtered to
split=train, product_locale=us, large_version=1 at read time, before any example
is used. Test rows are never materialised.
"""
import argparse
import hashlib
import json
import os
import sys

import pyarrow.parquet as pq

SOURCE_COMMIT = "7916cdf6ab75a462e77f20ab40428a10923998d5"
SEED = "spot-esci-v1"
PER_LABEL = 125
LABELS = ("E", "S", "C", "I")
MAX_QUERY = 200
MAX_TITLE = 400
EXAMPLES = "shopping_queries_dataset_examples.parquet"
PRODUCTS = "shopping_queries_dataset_products.parquet"
HASHES = {
    EXAMPLES: "4a735b693b4a424a6fc67f5be6e4c811495c488bbf66d02a602d308b2744263a",
    PRODUCTS: "25124442d064d64b26f74082d6fa09438d679efc0c183cf28d19064a2b65a265",
}


def sha256_file(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def norm(s):
    return " ".join(str(s).split()) if s is not None else ""


def _h(kind, *parts):
    return hashlib.sha256(":".join((SEED, kind) + tuple(str(p) for p in parts)).encode()).hexdigest()


def select(examples, titles, per_label=PER_LABEL):
    """examples: iterable of dicts (already train/us/large filtered).
    titles: dict product_id -> raw title (already locale-filtered).
    Returns (samples, labels, stats)."""
    cands = []
    for r in examples:
        label = r["esci_label"]
        if label not in LABELS:
            continue
        q = norm(r["query"])
        t = norm(titles.get(r["product_id"]))
        if not q or not t or len(q) > MAX_QUERY or len(t) > MAX_TITLE:
            continue
        cands.append((_h("order", r["example_id"], r["query_id"], r["product_id"]), label, q, t,
                      r["query_id"], r["product_id"], r["example_id"]))
    cands.sort(key=lambda c: c[0])
    counts = {l: 0 for l in LABELS}
    seen_q, seen_qid, seen_pid, seen_id = set(), set(), set(), set()
    out = []
    for order, label, q, t, qid, pid, eid in cands:
        if counts[label] >= per_label:
            continue
        cq = q.casefold()
        if cq in seen_q or qid in seen_qid or pid in seen_pid:
            continue
        sid = _h("id", eid, qid, pid)[:32]
        if sid in seen_id:
            continue
        seen_q.add(cq); seen_qid.add(qid); seen_pid.add(pid); seen_id.add(sid)
        counts[label] += 1
        out.append((sid, q, t, label))
        if all(counts[l] >= per_label for l in LABELS):
            break
    short = {l: c for l, c in counts.items() if c < per_label}
    if short:
        raise SystemExit("insufficient candidates: %s" % short)
    out.sort(key=lambda x: x[0])
    samples = [{"id": i, "query": q, "title": t} for i, q, t, _ in out]
    labels = [{"id": i, "label": l} for i, _, _, l in out]
    return samples, labels, {"candidates": len(cands), "selected": counts}


def load(source_dir):
    ex_path = os.path.join(source_dir, EXAMPLES)
    pr_path = os.path.join(source_dir, PRODUCTS)
    for p, name in ((ex_path, EXAMPLES), (pr_path, PRODUCTS)):
        if not os.path.isfile(p):
            raise SystemExit("missing source file: %s" % name)
        if sha256_file(p) != HASHES[name]:
            raise SystemExit("hash mismatch: %s" % name)
    ex = pq.read_table(
        ex_path,
        columns=["example_id", "query", "query_id", "product_id", "esci_label"],
        filters=[("split", "=", "train"), ("product_locale", "=", "us"), ("large_version", "=", 1)],
    ).to_pylist()
    pr = pq.read_table(pr_path, columns=["product_id", "product_title"],
                       filters=[("product_locale", "=", "us")]).to_pylist()
    titles = {}
    for r in pr:
        titles.setdefault(r["product_id"], r["product_title"])
    return ex, titles


def write_jsonl(path, rows):
    with open(path, "x", encoding="utf-8") as f:
        for r in rows:
            f.write(json.dumps(r, ensure_ascii=False, separators=(",", ":")) + "\n")


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--source-dir", required=True)
    ap.add_argument("--output-dir", required=True)
    a = ap.parse_args(argv)
    sp = os.path.join(a.output_dir, "samples.jsonl")
    lp = os.path.join(a.output_dir, "labels.jsonl")
    if os.path.exists(sp) or os.path.exists(lp):
        raise SystemExit("refusing to overwrite existing output")
    ex, titles = load(a.source_dir)
    samples, labels, stats = select(ex, titles)
    os.makedirs(a.output_dir, exist_ok=True)
    write_jsonl(sp, samples)
    write_jsonl(lp, labels)
    print(json.dumps({"source_commit": SOURCE_COMMIT, "seed": SEED, **stats,
                      "samples_sha256": sha256_file(sp), "labels_sha256": sha256_file(lp)}))


if __name__ == "__main__":
    main()
