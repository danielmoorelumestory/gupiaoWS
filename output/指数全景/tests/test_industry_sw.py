"""providers/industry_sw.py 单元测试（离线，假 get）：
python3 -m unittest discover -s tests -p 'test_industry_sw.py'
"""
import hashlib
import json
import os
import ssl
import sys
import tempfile
import unittest
import urllib.parse
from unittest import mock

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from providers import industry_sw as sw  # noqa: E402

SW = "801010"
META = next(m for m in sw.index_metas() if m["sw"] == SW)


def trend_row(d, close, vol=1.5, amt=12.345678912, code=SW, base=False):
    o = 1000.0 if base else close
    return {"swindexcode": code, "bargaindate": d, "openindex": o, "maxindex": o, "minindex": o,
            "closeindex": close, "hike": 0.0, "markup": 0.0, "bargainamount": vol, "bargainsum": amt}


def trend_payload(rows, code="200"):
    return json.dumps({"code": code, "message": "ok", "data": rows}).encode()


def ana_row(d, close, turn="1.23", pe="20.5", pb="1.8", dp="2.1", mcap="5000.12", code=SW):
    return {"swindexcode": code, "swindexname": "农林牧渔", "bargaindate": d + "T08:00:00+08:00",
            "closeindex": None if close is None else f"{close:.2f}", "bargainamount": "1.50", "markup": "0.1",
            "turnoverrate": turn, "pe": pe, "pb": pb, "meanprice": "9.9", "bargainsumrate": "1.1",
            "negotiablessharesum1": mcap, "negotiablessharesum2": "50.1", "dp": dp}


def read_json(path):
    with open(path, encoding="utf-8") as f:
        return json.load(f)


def ana_payload(rows, count=None, has_next=False):
    return json.dumps({"code": "200", "message": "ok", "data": {
        "count": len(rows) if count is None else count,
        "next": "http://www.swsresearch.com/api/x?page=2" if has_next else None,
        "previous": None, "results": rows}}).encode()


class FakeGet:
    """按 URL 路由：trend 返回固定日线；analysis 按 page 返回分页（倒序，与官网一致）。"""

    def __init__(self, trend, analysis_pages=None, analysis_exc=None):
        self.trend, self.pages, self.exc = trend, analysis_pages or [[]], analysis_exc
        self.calls = []

    def __call__(self, url, **kw):
        self.calls.append((url, kw))
        if "index_publish/trend/" in url:
            return self.trend
        if "index_analysis_report" in url:
            if self.exc:
                raise self.exc
            q = urllib.parse.parse_qs(urllib.parse.urlsplit(url).query)
            page = int(q["page"][0])
            rows = self.pages[page - 1] if page <= len(self.pages) else []
            total = sum(len(p) for p in self.pages)
            return ana_payload(rows, count=total, has_next=page < len(self.pages))
        raise AssertionError("意外 URL " + url)


class MetaTests(unittest.TestCase):
    def test_31_codes_groups_and_fields(self):
        metas = sw.index_metas()
        self.assertEqual(len(metas), 31)
        codes = [m["code"] for m in metas]
        self.assertEqual(len(set(codes)), 31)
        self.assertTrue(all(c.endswith(".SI") and c[:6].isdigit() for c in codes))
        self.assertEqual(len({m["name"] for m in metas}), 31)
        counts = {g: sum(1 for m in metas if m["group"] == g) for g in sw.GROUPS}
        self.assertEqual(counts, {"消费": 8, "医药": 1, "科技": 4, "金融地产": 3, "制造与装备": 4, "周期与资源": 11})
        for m in metas:
            self.assertEqual(m["category"], "行业指数")
            self.assertEqual(m["market"], "A")
            self.assertEqual(m["source"], "swsresearch")
            self.assertIsNone(m["tsym"])
            self.assertIsNone(m["csi"])
            self.assertRegex(m["floor"], r"^\d{4}-\d{2}-\d{2}$")

    def test_floor_strategy_from_snapshot(self):
        by = {m["sw"]: m for m in sw.index_metas()}
        kinds = {}
        for m in by.values():
            kinds.setdefault((m["floor"], m["floor_kind"]), []).append(m["sw"])
        self.assertEqual(len(kinds[("1999-12-30", "base")]), 16)
        self.assertEqual(len(kinds[("2014-02-21", "first")]), 11)
        self.assertEqual(sorted(kinds[("2021-12-13", "first")]), ["801960", "801970", "801980"])
        self.assertEqual(kinds[("2017-01-23", "clean")], ["801950"])
        self.assertTrue(all(m["floor_basis"] for m in by.values()))
        self.assertIn("2017-01-23", sw.sources_for(by["801950"])["price"]["method"])

    def test_sources_units_pass_bundle_contract(self):
        import fetch_data  # 只读引用契约校验函数，不改该文件
        src = sw.sources_for(META)
        self.assertEqual(set(src), {"price", "volume", "amt", "turn", "pe", "pb", "dy", "mcap"})
        for f, s in src.items():
            self.assertTrue(s["label"] and s["url"].startswith("https://www.swsresearch.com/") and s["method"], f)
            if f != "price":
                self.assertTrue(fetch_data.unit_ok(f, s["unit"]), f"{f} 单位 {s['unit']}")
        self.assertIn("流通市值", src["mcap"]["unit"])
        self.assertIn("不是总市值", src["mcap"]["method"])

    def test_bad_code_rejected(self):
        with self.assertRaises(sw.FetchError):
            sw.sw_code({"code": "ABC.SI"})


class ParseTrendTests(unittest.TestCase):
    def test_units_dedupe_and_order(self):
        rows = [trend_row("2026-12-04", 2455.47, 37.3062744, 241.39250821),
                trend_row("1999-12-30", 1000.0, 0.09864744, 1.2396662266, base=True),
                trend_row("2026-12-04", 2455.47, 37.3062744, 241.39250821)]  # 完全相同的重复
        out = sw.parse_trend(trend_payload(rows), SW)
        self.assertEqual([r["date"] for r in out], ["1999-12-30", "2026-12-04"])
        self.assertEqual(out[1]["volume"], 3730627440)  # 37.3062744 亿股
        self.assertAlmostEqual(out[1]["amt"], 241.392508)  # 亿元
        self.assertTrue(out[0]["_base"])
        self.assertFalse(out[1]["_base"])

    def test_conflicting_duplicates_dropped_with_note(self):
        notes = []
        rows = [trend_row("2026-12-03", 10.0), trend_row("2026-12-03", 11.0), trend_row("2026-12-04", 12.0)]
        out = sw.parse_trend(trend_payload(rows), SW, notes)
        self.assertEqual([r["date"] for r in out], ["2026-12-04"])
        self.assertTrue(any("矛盾" in n for n in notes))

    def test_invalid_values(self):
        rows = [trend_row("2026-12-01", 0.0), trend_row("2026-12-02", None), trend_row("bad", 5.0),
                trend_row("2026-12-03", 5.0, vol=0, amt=None), trend_row("2026-12-04", "6.5", vol="--", amt="NaN")]
        out = sw.parse_trend(trend_payload(rows), SW)
        self.assertEqual([(r["date"], r["close"], r["volume"], r["amt"]) for r in out],
                         [("2026-12-03", 5.0, None, None), ("2026-12-04", 6.5, None, None)])

    def test_errors(self):
        with self.assertRaises(sw.FetchError):
            sw.parse_trend(b"<html>", SW)
        with self.assertRaises(sw.FetchError):
            sw.parse_trend(trend_payload([], code="500"), SW)
        with self.assertRaises(sw.FetchError):
            sw.parse_trend(trend_payload([trend_row("2026-12-04", 1.0, code="801030")]), SW)
        self.assertEqual(sw.parse_trend(json.dumps({"code": "200", "data": None}), SW), [])


class ParseAnalysisTests(unittest.TestCase):
    def test_fields_and_validity(self):
        rows = [ana_row("2026-12-04", 2455.47),
                ana_row("2026-12-03", 2455.69, turn=None, pe="0", pb="-1", dp="-0.5", mcap=""),
                ana_row("2026-12-02", 2461.85, pe="-35.2", dp="0")]
        out, count, has_next = sw.parse_analysis(ana_payload(rows, count=9, has_next=True), SW)
        self.assertEqual((count, has_next), (9, True))
        self.assertEqual(out[0], {"date": "2026-12-04", "close": 2455.47, "turn": 1.23, "pe": 20.5,
                                  "pb": 1.8, "dy": 2.1, "mcap": 5000.12})
        self.assertEqual(out[1], {"date": "2026-12-03", "close": 2455.69, "turn": None, "pe": None,
                                  "pb": None, "dy": None, "mcap": None})
        self.assertEqual(out[2]["pe"], -35.2)  # 负 PE 按来源保留
        self.assertEqual(out[2]["dy"], 0.0)

    def test_wrong_index_raises(self):
        with self.assertRaises(sw.FetchError):
            sw.parse_analysis(ana_payload([ana_row("2026-12-04", 1.0, code="801030")]), SW)


class FetchSeriesTests(unittest.TestCase):
    def trend(self):
        return trend_payload([
            trend_row("1999-12-30", 1000.0, base=True),
            trend_row("2026-12-01", 100.0), trend_row("2026-12-02", 101.0),
            trend_row("2026-12-03", 102.0), trend_row("2026-12-04", 103.0),
            trend_row("2026-12-07", 104.0),  # 晚于 today，必须剔除
        ])

    def test_prices_turn_join_today_and_notes(self):
        pages = [[ana_row("2026-12-07", 104.0), ana_row("2026-12-04", 103.0, turn="2.5"),
                  ana_row("2026-12-03", 102.05),  # 收盘差 0.05 点：只丢 turn/估值，价格保留
                  ana_row("2026-11-30", 99.0)],   # 日线没有该日 -> 记录留空
                 [ana_row("2026-12-02", 101.0, turn="1.1"), ana_row("2026-12-01", 100.0, turn=None, pe="15")]]
        get = FakeGet(self.trend(), pages)
        with mock.patch.object(sw, "PAGE_SIZE", 4):
            res = sw.fetch_series(META, "2026-12-05", get)
        prices = res["prices"]
        self.assertEqual([p["date"] for p in prices], ["1999-12-30", "2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04"])
        self.assertEqual(set(prices[0]), {"date", "close", "volume", "amt", "turn", "src"})
        self.assertEqual(prices[3]["close"], 102.0)
        self.assertTrue(all(p["src"] == "swsresearch" for p in prices))
        self.assertEqual([p["turn"] for p in prices], [None, None, 1.1, None, 2.5])
        self.assertEqual(prices[1]["volume"], 150000000)
        self.assertEqual([v["date"] for v in res["valuation"]], ["2026-12-01", "2026-12-02", "2026-12-04"])
        self.assertEqual(res["valuation"][0]["pe"], 15.0)
        self.assertEqual(res["valuation"][2]["mcap"], 5000.12)
        joined = " ".join(res["notes"])
        self.assertIn("2026-11-30", joined)
        self.assertIn("2026-12-03", joined)
        # 分页：两页、带超时；起始日为基日，截止为 today
        ana_calls = [u for u, _ in get.calls if "index_analysis_report" in u]
        self.assertEqual(len(ana_calls), 2)
        q = urllib.parse.parse_qs(urllib.parse.urlsplit(ana_calls[0]).query)
        self.assertEqual((q["start_date"][0], q["end_date"][0], q["swindexcode"][0], q["index_type"][0], q["type"][0]),
                         ("1999-12-30", "2026-12-05", SW, "一级行业", "DAY"))
        self.assertTrue(all(kw.get("timeout") == sw.TIMEOUT for _, kw in get.calls))

    def test_price_conflict_drops_row(self):
        get = FakeGet(self.trend(), [[ana_row("2026-12-04", 103.0), ana_row("2026-12-03", 110.0),
                                      ana_row("2026-12-02", 101.4)]])
        res = sw.fetch_series(META, "2026-12-05", get)
        dates = [p["date"] for p in res["prices"]]
        self.assertNotIn("2026-12-03", dates)  # 相差 7.8% -> 整行不采用
        self.assertIn("2026-12-02", dates)      # 相差 0.4% -> 价格保留，turn 留空
        self.assertIsNone(next(p for p in res["prices"] if p["date"] == "2026-12-02")["turn"])
        self.assertTrue(any("疑似错值" in n and "2026-12-03" in n for n in res["notes"]))

    def test_since_limits_analysis_only(self):
        get = FakeGet(self.trend(), [[ana_row("2026-12-04", 103.0)]])
        prices = sw.fetch_prices(META, "2026-12-05", get, since="2026-12-04")
        self.assertEqual(len(prices), 5)  # 价格仍为全历史
        q = urllib.parse.parse_qs(urllib.parse.urlsplit(get.calls[-1][0]).query)
        self.assertEqual(q["start_date"][0], "2026-12-04")

    def test_analysis_failure_degrades_to_no_turn(self):
        notes = []
        get = FakeGet(self.trend(), analysis_exc=sw.FetchError("boom"))
        prices = sw.fetch_prices(META, "2026-12-05", get, notes=notes)
        self.assertEqual(len(prices), 5)
        self.assertTrue(all(p["turn"] is None for p in prices))
        self.assertTrue(any("取数失败" in n for n in notes))
        self.assertEqual(sw.fetch_valuation(META, "2026-12-05", get), [])

    def test_trend_failure_propagates(self):
        def get(url, **kw):
            raise sw.FetchError("down")
        with self.assertRaises(sw.FetchError):
            sw.fetch_prices(META, "2026-12-05", get)

    def test_floor_and_non_base_first_row(self):
        meta = dict(META, floor="2026-12-02", floor_kind="base")
        get = FakeGet(self.trend(), [[]])
        res = sw.fetch_series(meta, "2026-12-05", get)
        self.assertEqual(res["prices"][0]["date"], "2026-12-02")
        self.assertTrue(any("基日" in n for n in res["notes"]))
        res2 = sw.fetch_series(META, "2026-12-05", FakeGet(self.trend(), [[]]))
        self.assertFalse(any("基日" in n for n in res2["notes"]))
        # first 型：官网首日与记录一致时不报；变化时报
        late = trend_payload([trend_row("2021-12-13", 8179.52), trend_row("2021-12-14", 8100.0)])
        m_first = dict(META, floor="2021-12-13", floor_kind="first")
        self.assertEqual(sw.fetch_series(m_first, "2026-12-05", FakeGet(late, [[]]))["notes"], [])
        m_moved = dict(META, floor="2014-02-21", floor_kind="first")
        self.assertTrue(any("首日变为" in n for n in sw.fetch_series(m_moved, "2026-12-05", FakeGet(late, [[]]))["notes"]))

    def test_invalid_today(self):
        with self.assertRaises(sw.FetchError):
            sw.fetch_prices(META, "2026-13-01", FakeGet(self.trend()))


class NetworkTests(unittest.TestCase):
    def test_ssl_context_is_strict(self):
        ctx = sw.ssl_context()
        self.assertEqual(ctx.verify_mode, ssl.CERT_REQUIRED)
        self.assertTrue(ctx.check_hostname)
        if hasattr(ssl, "VERIFY_X509_PARTIAL_CHAIN"):
            self.assertFalse(ctx.verify_flags & ssl.VERIFY_X509_PARTIAL_CHAIN)
        der = ssl.PEM_cert_to_DER_cert(sw.SWS_INTERMEDIATE_PEM)
        self.assertEqual(hashlib.sha256(der).hexdigest(), sw.SWS_INTERMEDIATE_SHA256)

    def test_http_get_retries_then_fails(self):
        class Resp:
            status = 200

            def __enter__(self):
                return self

            def __exit__(self, *a):
                return False

            def read(self):
                return b"ok"

        seq = [OSError("expired cert"), Resp()]
        with mock.patch.object(sw.urllib.request, "urlopen", side_effect=lambda *a, **k: (
                (_ for _ in ()).throw(seq.pop(0)) if isinstance(seq[0], Exception) else seq.pop(0))) as op, \
                mock.patch.object(sw.time, "sleep"):
            self.assertEqual(sw.http_get("https://www.swsresearch.com/x", timeout=5), b"ok")
            self.assertEqual(op.call_args.kwargs["timeout"], 5)
            self.assertIs(op.call_args.kwargs["context"], sw._SSL)
        with mock.patch.object(sw.urllib.request, "urlopen", side_effect=OSError("down")), \
                mock.patch.object(sw.time, "sleep"):
            with self.assertRaises(sw.FetchError):
                sw.http_get("https://www.swsresearch.com/x", retries=2)


class SnapshotTests(unittest.TestCase):
    def test_snapshot_writes_files_and_manifest(self):
        def get(url, **kw):
            q = urllib.parse.parse_qs(urllib.parse.urlsplit(url).query)
            code = q["swindexcode"][0]
            if "trend" in url:
                if code == "801030":
                    raise sw.FetchError("down")
                return trend_payload([trend_row("1999-12-30", 1000.0, code=code, base=True),
                                      trend_row("2026-12-04", 1200.0, code=code)])
            return ana_payload([ana_row("2026-12-04", 1200.0, code=code)])
        with tempfile.TemporaryDirectory() as tmp:
            with mock.patch("sys.stderr"):
                man = sw.snapshot(tmp, "2026-12-05", get, codes=["801010", "801030.SI"], pause=0)
            self.assertEqual([e["status"] for e in man["indices"]], ["ok", "error"])
            doc = read_json(os.path.join(tmp, "801010.SI.json"))
            self.assertEqual(len(doc["prices"]), 2)
            self.assertEqual(doc["prices"][1]["turn"], 1.23)
            self.assertEqual(doc["valuation"][0]["mcap"], 5000.12)
            self.assertFalse(os.path.exists(os.path.join(tmp, "801030.SI.json")))
            m2 = read_json(os.path.join(tmp, "manifest.json"))
            self.assertEqual(m2["indices"][0]["prices"]["turn"]["count"], 1)


if __name__ == "__main__":
    unittest.main()
