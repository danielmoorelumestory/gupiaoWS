"""fetch_data.py 标准库 unittest：python3 -m unittest discover -s tests -p 'test_fetch.py'"""
import json
import os
import sys
import tempfile
import unittest
from unittest import mock

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import fetch_data as fd  # noqa: E402


def _read(p):
    with open(p, encoding="utf-8") as f:
        return f.read()


def tencent_payload(sym, rows):
    return json.dumps({"code": 0, "msg": "", "data": {sym: {"day": rows}}}).encode()


def csi_payload(rows):
    return json.dumps({"code": "200", "msg": "success", "success": True, "data": rows}).encode()


def csi_row(date, close, peg=12.3, val=1234.5, cons=50):
    return {"tradeDate": date.replace("-", ""), "close": close, "changePct": 0.1, "tradingVol": 1,
            "tradingValue": val, "consNumber": cons, "peg": peg}


class TestRequestErrors(unittest.TestCase):
    def test_http_get_retries_then_raises_fetcherror(self):
        calls = []

        def boom(*a, **k):
            calls.append(1)
            raise fd.urllib.error.URLError("ssl eof")

        with mock.patch.object(fd.urllib.request, "urlopen", boom), mock.patch.object(fd.time, "sleep"):
            with self.assertRaises(fd.FetchError):
                fd.http_get("https://x.test/a", retries=2)
        self.assertEqual(len(calls), 3)

    def test_breaker_short_circuits_failing_host_only(self):
        hits = []

        def get(url, **k):
            hits.append(url)
            if "bad" in url:
                raise fd.FetchError("501")
            return b"ok"

        g = fd.HostBreaker(get, threshold=2)
        for _ in range(2):
            with self.assertRaises(fd.FetchError):
                g("https://bad.test/1")
        with self.assertRaises(fd.FetchError):
            g("https://bad.test/2")
        self.assertEqual(len([h for h in hits if "bad" in h]), 2)  # 第三次未真正发出
        self.assertEqual(g("https://good.test/"), b"ok")

    def test_tencent_error_code_and_bad_json(self):
        with self.assertRaises(fd.FetchError):
            fd.parse_tencent(b'{"code":-1,"msg":"param error","data":[]}', "sh000001", "A")
        with self.assertRaises(fd.FetchError):
            fd.parse_tencent(b"<html>501</html>", "sh000001", "A")

    def test_csi_service_error_code_raises(self):
        # 显式非成功 code，即使未给 success 也必须失败，不能当空数据
        with self.assertRaises(fd.FetchError):
            fd.parse_csi_perf(b'{"code":"500","msg":"system error","data":[]}', "000300")

    def test_csi_success_false_raises(self):
        # success:false 即使 code 看似正常也必须失败
        with self.assertRaises(fd.FetchError):
            fd.parse_csi_perf(b'{"code":"200","success":false,"msg":"limit","data":null}', "000300")

    def test_csi_missing_code_with_data_still_parses(self):
        rows = fd.parse_csi_perf(json.dumps({"data": [csi_row("2026-11-11", 4075.71)]}).encode(), "000300")
        self.assertEqual(rows[0]["date"], "2026-11-11")

    def test_csi_bad_json(self):
        with self.assertRaises(fd.FetchError):
            fd.parse_csi_perf(b"not json", "000300")

    def test_failed_update_keeps_existing_store(self):
        with tempfile.TemporaryDirectory() as tmp, mock.patch.object(fd, "STORE", tmp):
            meta = dict(code="000300.SH", tsym="sh000300", market="A", floor="2004-12-31", cache=None)
            path = fd.store_path("price", meta["code"])
            fd.write_store(path, [{"date": "2026-11-10", "close": 4059.11, "volume": 1, "src": "tencent"}], fd.PRICE_COLS)
            before = _read(path)

            def fail(*a, **k):
                raise fd.FetchError("down")

            rows, warns = fd.update_prices(meta, "2026-11-15", fail, offline=False)
            self.assertEqual([r["date"] for r in rows], ["2026-11-10"])
            self.assertTrue(any("保留已有数据" in w for w in warns))
            self.assertEqual(_read(path), before)


class TestEmptyData(unittest.TestCase):
    def test_tencent_empty_and_missing_symbol(self):
        self.assertEqual(fd.parse_tencent(tencent_payload("sh932000", []), "sh932000", "A"), [])
        self.assertEqual(fd.parse_tencent(b'{"code":0,"data":{}}', "sh932000", "A"), [])
        self.assertEqual(fd.parse_tencent(b'{"code":0,"data":[]}', "sh932000", "A"), [])

    def test_csi_empty_data(self):
        self.assertEqual(fd.parse_csi_perf(csi_payload([]), "399001"), [])
        self.assertEqual(fd.parse_csi_perf(b'{"code":"200","data":null}', "399001"), [])

    def test_empty_strings_are_none_not_zero(self):
        for v in ("", " ", "-", "--", None, "nan", float("nan"), float("inf")):
            self.assertIsNone(fd.to_float(v), v)
        self.assertEqual(fd.to_float("0"), 0.0)
        self.assertEqual(fd.to_float("1,234.5"), 1234.5)
        rows = fd.parse_csi_perf(csi_payload([csi_row("2026-11-11", 4075.71, peg="", val=None)]), "000300")
        self.assertIsNone(rows[0]["pe"])
        self.assertIsNone(rows[0]["amt"])

    def test_empty_series_builds_aligned_null_arrays(self):
        meta = dict(code="X", name="x", category="宽基谱系", description="", floor="2000-01-01", market="A", tsym=None, csi="932000", cache=None)
        s = fd.build_series(meta, [], [], [], "2005-01-01", [])
        self.assertEqual(s["d"], [])
        for f in fd.FIELDS:
            self.assertEqual(s[f], [])

    def test_update_csi_empty_response_no_store_written(self):
        with tempfile.TemporaryDirectory() as tmp, mock.patch.object(fd, "STORE", tmp), mock.patch.object(fd.time, "sleep"):
            meta = dict(code="399001.SZ", csi="399001", floor="2026-01-01")
            rows, warns, _ = fd.update_csi(meta, "2026-03-01", None, None, lambda *a, **k: csi_payload([]), False)
            self.assertEqual(rows, [])
            self.assertTrue(warns)
            self.assertFalse(os.path.exists(fd.store_path("csi", meta["code"])))


class TestStartDateFakeRow(unittest.TestCase):
    """中证接口会把首条真实数据复制到请求起始日：000688 以 20160101 请求时也返回 2016-01-01 行。"""

    def setUp(self):
        self.calendar = {"2019-12-31", "2020-01-02", "2020-01-03", "2016-01-04"}

    def test_star50_fake_row_before_base_date_dropped(self):
        raw = fd.parse_csi_perf(csi_payload([
            csi_row("2016-01-01", 1019.72),   # 伪行：请求起始日 + 非交易日 + 早于基日
            csi_row("2016-01-04", 1019.72),   # 伪造到交易日也不行：早于基日
            csi_row("2019-12-31", 1000.0),
            csi_row("2020-01-02", 1019.72),
            csi_row("2020-01-03", 1024.48),
        ]), "000688")
        kept, dropped = fd.clean_csi_rows(raw, "2016-01-01", "2019-12-31", self.calendar, "2020-01-03")
        self.assertEqual([r["date"] for r in kept], ["2019-12-31", "2020-01-02", "2020-01-03"])
        self.assertEqual(len(dropped), 2)

    def test_fake_row_on_request_start_trading_day_dropped(self):
        raw = fd.parse_csi_perf(csi_payload([csi_row("2020-01-02", 1019.72), csi_row("2020-01-03", 1024.48)]), "000688")
        kept, _ = fd.clean_csi_rows(raw, "2020-01-02", "2019-12-31", self.calendar, "2020-01-03")
        self.assertEqual([r["date"] for r in kept], ["2020-01-03"])

    def test_rows_after_calendar_end_keep_weekdays_only(self):
        raw = fd.parse_csi_perf(csi_payload([csi_row("2020-01-06", 1), csi_row("2020-01-04", 1)]), "000688")
        kept, _ = fd.clean_csi_rows(raw, "2020-01-03", "2019-12-31", self.calendar, "2020-01-03")
        self.assertEqual([r["date"] for r in kept], ["2020-01-06"])

    def test_windows_overlap_so_dropping_start_loses_nothing(self):
        w = fd.csi_windows("2019-12-30", "2036-01-01", years=8)
        for (a, b), (c, _) in zip(w, w[1:]):
            self.assertEqual(b, c)  # 下一窗起始日 = 上一窗末日，已被覆盖
        self.assertEqual(w[0][0], "2019-12-30")
        self.assertEqual(w[-1][1], "2036-01-01")

    def test_fetch_csi_perf_end_to_end_drops_fake_rows(self):
        def get(url, **k):
            start = url.split("startDate=")[1][:8]
            # 模拟接口：总在起始日插入一条复制首条真实数据的伪行
            return csi_payload([csi_row(start, 1019.72), csi_row("2020-01-02", 1019.72), csi_row("2020-01-03", 1024.48)])

        with mock.patch.object(fd.time, "sleep"):
            rows, dropped = fd.fetch_csi_perf("000688", "2019-12-30", "2020-01-05", "2019-12-31",
                                              self.calendar, "2020-01-03", get=get)
        self.assertEqual([r["date"] for r in rows], ["2020-01-02", "2020-01-03"])
        self.assertGreaterEqual(dropped, 1)

    def test_cache_holiday_rows_filtered_by_calendar(self):
        rows = [{"date": "2005-01-01", "close": 984.4}, {"date": "2005-01-04", "close": 984.4}]
        kept, bad = fd.filter_calendar(rows, {"2005-01-04"}, "2005-01-04")
        self.assertEqual([r["date"] for r in kept], ["2005-01-04"])
        self.assertEqual(bad, ["2005-01-01"])


class TestUnits(unittest.TestCase):
    def test_tencent_a_share_volume_hands_to_shares(self):
        rows = fd.parse_tencent(tencent_payload("sh000001", [
            ["2026-11-10", "3682.040", "3663.720", "3683.730", "3660.720", "404865177.000"]]), "sh000001", "A")
        self.assertEqual(rows[0]["volume"], 40486517700)  # 手×100 = 股，与缓存原值一致
        self.assertAlmostEqual(rows[0]["close"], 3663.72)

    def test_placeholder_and_foreign_volume_are_null(self):
        a = fd.parse_tencent(tencent_payload("sz399001", [["1993-06-11", "1", "2392.51", "1", "1", "100.000"]]), "sz399001", "A")
        self.assertIsNone(a[0]["volume"])
        hk = fd.parse_tencent(tencent_payload("hkHSI", [["2026-11-13", "1", "23637.6", "1", "1", "195857007140"]]), "hkHSI", "HK")
        self.assertIsNone(hk[0]["volume"])

    def test_csi_units_amount_yi_and_pe(self):
        r = fd.parse_csi_perf(csi_payload([csi_row("2026-11-11", "4075.71", peg="13.14", val="4421.28", cons="300")]), "000300")[0]
        self.assertEqual((r["amt"], r["pe"], r["cons"]), (4421.28, 13.14, 300.0))

    def test_chg_percent_from_price(self):
        self.assertEqual(fd.compute_chg([100.0, 101.0, None, 99.99]), [None, 1.0, None, -1.0])

    def test_norm_date_formats(self):
        self.assertEqual(fd.norm_date("20261111"), "2026-11-11")
        self.assertEqual(fd.norm_date("2026/11/11"), "2026-11-11")
        self.assertIsNone(fd.norm_date("2026-02-30"))
        self.assertIsNone(fd.norm_date(""))


class TestDedupAndBundle(unittest.TestCase):
    def test_merge_dedup_sort_and_new_overrides_nonnull(self):
        old = [{"date": "2026-11-11", "close": 1.0, "pe": 10.0}, {"date": "2026-11-10", "close": 0.9, "pe": 9.0}]
        new = [{"date": "20261111", "close": 1.1, "pe": None}, {"date": "2026-11-12", "close": 1.2, "pe": 11.0}]
        m = fd.merge_rows(old, new)
        self.assertEqual([r["date"] for r in m], ["2026-11-10", "2026-11-11", "2026-11-12"])
        self.assertEqual(m[1]["close"], 1.1)
        self.assertEqual(m[1]["pe"], 10.0)  # 新值为空不覆盖旧值

    def test_build_series_aligns_independent_dates(self):
        meta = dict(code="000300.SH", name="沪深300", category="核心宽基", description="", floor="2004-12-31",
                    market="A", tsym="sh000300", csi="000300", cache=None)
        prices = [{"date": d, "close": c, "volume": None, "src": "tencent"}
                  for d, c in [("2026-11-13", 4016.29), ("2026-11-11", 4075.71), ("2026-11-12", 4040.0)]]
        csi = [{"date": "2026-11-11", "close": 4075.71, "amt": 4421.28, "pe": 13.14, "cons": 300}]
        ind = [{"date": "2026-11-11", "pe1": 13.0, "pe2": 13.5, "dy1": 2.9, "dy2": 2.7}]
        s = fd.build_series(meta, prices, csi, ind, "2005-01-01", [])
        self.assertEqual(s["d"], ["2026-11-11", "2026-11-12", "2026-11-13"])
        for f in fd.FIELDS:
            self.assertEqual(len(s[f]), 3, f)
        self.assertEqual(s["pe"], [13.14, None, None])     # 不前填
        self.assertEqual(s["dy"], [2.7, None, None])        # D/P2 口径
        self.assertEqual(s["amt"], [4421.28, None, None])
        self.assertEqual(s["pb"], [None, None, None])
        self.assertEqual(s["coverage"]["pe"]["last"], "2026-11-11")
        self.assertEqual(s["coverage"]["price"]["last"], "2026-11-13")
        self.assertEqual(s["componentNum"], 300)
        self.assertEqual(s["sources"]["price"]["label"], "腾讯证券")  # 纯腾讯保持腾讯
        self.assertTrue(any("日期不同" in w for w in s["warnings"]))
        self.assertEqual(fd.validate_bundle({"indices": [s]}), [])

    def test_validate_bundle_catches_misaligned_and_unsorted(self):
        s = {"code": "X", "d": ["2026-11-12", "2026-11-11"], **{f: [None, None] for f in fd.FIELDS}}
        s["pe"] = [1.0]
        errs = fd.validate_bundle({"indices": [s]})
        self.assertTrue(any("升序" in e for e in errs))
        self.assertTrue(any("X.pe" in e for e in errs))

    def test_render_and_atomic_write(self):
        with tempfile.TemporaryDirectory() as tmp:
            p = os.path.join(tmp, "b.js")
            fd.atomic_write(p, fd.render_bundle({"schemaVersion": 1, "indices": []}))
            txt = _read(p)
            self.assertIn("window.PANO_DATA=", txt)
            body = txt.split("window.PANO_DATA=", 1)[1].rstrip().rstrip(";")
            self.assertEqual(json.loads(body)["schemaVersion"], 1)
            self.assertEqual([f for f in os.listdir(tmp) if f.startswith(".tmp_")], [])
            with self.assertRaises(ValueError):
                fd.render_bundle({"x": float("nan")})

    def test_tencent_pagination_dedups_overlap(self):
        pages = {
            "2026-11-15": [["2026-11-12", "1", "3", "1", "1", "1000"], ["2026-11-13", "1", "4", "1", "1", "1000"]],
        }

        def get(url, **k):
            end = url.split(",day,")[1].split(",")[1]
            return tencent_payload("sh000001", pages.get(end, []))

        rows = fd.fetch_tencent("sh000001", "A", "2026-11-01", "2026-11-15", get=get)
        self.assertEqual([r["date"] for r in rows], ["2026-11-12", "2026-11-13"])

class TestTencentAmountAndFallback(unittest.TestCase):
    def test_price_label_mixed_cache_is_honest(self):
        meta = dict(code="000300.SH", name="沪深300", category="核心宽基", description="", floor="2004-12-31",
                    market="A", tsym="sh000300", csi="000300", cache="index_sh000300_ohlc.csv")
        prices = [{"date": "2026-11-10", "close": 4059.111, "volume": None, "src": "cache"},
                  {"date": "2026-11-11", "close": 4075.71, "volume": None, "src": "tencent"}]
        src = fd.build_series(meta, prices, [], [], "2005-01-01", [])["sources"]["price"]
        self.assertEqual(src["label"], "本地历史缓存 + 腾讯证券")
        self.assertIn("未验证", src["method"])
        self.assertIn("2026-11-10", src["method"])

    def test_newfqkline_amount_wan_to_yi_a_share_only(self):
        k = ["2008-12-31", "1835.11", "1817.72", "1844.42", "1813.73", "35631355.00", {}, "0.87", "2729191.42", "0", "0"]
        a = fd.parse_tencent(tencent_payload("sh000300", [k]), "sh000300", "A")[0]
        self.assertEqual(a["amt"], 272.92)          # 万元 -> 亿元
        self.assertEqual(a["volume"], 3563135500)   # 手 -> 股
        hk = fd.parse_tencent(tencent_payload("hkHSI", [k]), "hkHSI", "HK")[0]
        self.assertIsNone(hk["amt"])

    def test_endpoint_fallback_when_primary_501(self):
        seen = []

        def get(url, **kw):
            seen.append(url)
            if "proxy.finance.qq.com" in url:
                raise fd.FetchError("HTTP 501")
            return tencent_payload("sh000001", [["2026-11-13", "1", "3634.35", "1", "1", "1000"]])

        rows = fd.fetch_tencent("sh000001", "A", "2026-11-01", "2026-11-15", get=get)
        self.assertEqual(rows[0]["close"], 3634.35)
        self.assertEqual(len(seen), 2)

    def test_cache_close_kept_tencent_amount_added(self):
        with tempfile.TemporaryDirectory() as tmp, mock.patch.object(fd, "STORE", tmp):
            meta = dict(code="000300.SH", tsym="sh000300", market="A", floor="2004-12-31", cache="c.csv")
            cache = [{"date": "2026-11-10", "close": 4059.111, "volume": 15038545100, "amt": None, "src": "cache"}]

            def get(url, **kw):
                return tencent_payload("sh000300", [
                    ["2026-11-10", "1", "4059.11", "1", "1", "150385451", {}, "1", "44210000", "0", "0"],
                    ["2026-11-11", "1", "4075.71", "1", "1", "160000000", {}, "1", "44212800", "0", "0"]])

            with mock.patch.object(fd, "load_cache_prices", return_value=cache):
                rows, warns = fd.update_prices(meta, "2026-11-15", get, offline=False)
            self.assertEqual(warns, [])
            self.assertEqual([(r["date"], r["close"], r["src"]) for r in rows],
                             [("2026-11-10", 4059.111, "cache"), ("2026-11-11", 4075.71, "tencent")])
            self.assertEqual(rows[0]["amt"], 4421.0)
            stored = fd.load_store(fd.store_path("price", meta["code"]), fd.PRICE_COLS, {"close", "volume", "amt"})
            self.assertEqual(len(stored), 2)


def kline(date, close="1", vol="150385451", turn="0.61", amt="44210000"):
    """newfqkline 指数行：[日期,开,收,高,低,量(手),{},换手%,额(万),0,0]"""
    return [date, "1", close, "1", "1", vol, {}, turn, amt, "0.00", "0.00"]


class TestCnindexLiquidity(unittest.TestCase):
    def test_uses_named_columns_and_preserves_official_only_coverage(self):
        payload = json.dumps({"data": {"indexCode": "399006", "item": ["amount", "timestamp", "volume"],
                                      "data": [[2247.93, "2026-12-04", 3635.78], [0.0, "2026-12-03", None]]}}).encode()
        rows = fd.parse_cni_liquidity(payload, "399006")
        self.assertEqual(rows, [{"date": "2026-12-04", "amt": 2247.93, "volume": 3_635_780_000}])
        with self.assertRaises(fd.FetchError):
            fd.parse_cni_liquidity(payload, "399001")
        with tempfile.TemporaryDirectory() as tmp, mock.patch.object(fd, "STORE", tmp):
            meta = next(x for x in fd.INDICES if x["code"] == "399006.SZ")
            fd.write_store(fd.store_path("liquidity", meta["code"]), rows, fd.CNI_LIQUIDITY_COLS)
            prices = [{"date": d, "close": 100.0, "amt": 5000.0, "volume": 1, "src": "tencent"}
                      for d in ("2026-12-03", "2026-12-04")]
            corrected, warnings = fd.with_cni_liquidity(meta, prices, "2026-12-04", mock.Mock(), True)
            self.assertEqual(warnings, [])
            s = fd.build_series(meta, corrected, [], [], "2005-01-01", [])
            self.assertEqual(s["amt"], [None, 2247.93])
            self.assertEqual(s["volume"], [None, 3_635_780_000])
            self.assertEqual(s["sources"]["amt"]["provider"], "cnindex")


class TestTencentTurnover(unittest.TestCase):
    def test_parse_turn_a_share_only(self):
        a = fd.parse_tencent(tencent_payload("sh000300", [kline("2026-12-04", "4005.79", "203372759.00", "0.61")]), "sh000300", "A")[0]
        self.assertEqual(a["turn"], 0.61)
        hk = fd.parse_tencent(tencent_payload("hkHSI", [kline("2026-12-04", "25000", "1000", "0.61")]), "hkHSI", "HK")[0]
        self.assertIsNone(hk["turn"])

    def test_parse_turn_placeholders_are_null(self):
        rows = fd.parse_tencent(tencent_payload("sh000688", [
            kline("2020-07-22", "1497.23", "3012607.84", "0.00"),     # 发布前回填期 0.00
            kline("2026-11-04", "2400", "223218325.00", "0.00"),       # 深市整日 0.00
            kline("1993-06-11", "2392.51", "100.000", "1.20"),         # 成交量占位 → 换手也不取
            kline("2026-11-05", "2400", "223218325.00", "100.5"),      # 越界
            kline("2026-11-06", "2400", "223218325.00", ""),           # 空串
        ]), "sh000688", "A")
        self.assertEqual([r["turn"] for r in rows], [None, None, None, None, None])

    def test_parse_turn_requires_newfqkline_layout(self):
        # 旧 fqkline 若第 7 列不是对象占位，不按位置猜换手，避免列错位
        rows = fd.parse_tencent(tencent_payload("sh000001", [
            ["2026-11-13", "1", "3634.35", "1", "1", "1000", "0.9", "123"],
            ["2026-11-14", "1", "3634.35", "1", "1", "1000"]]), "sh000001", "A")
        self.assertEqual([r["turn"] for r in rows], [None, None])

    def test_turn_floor_ten_calendar_years(self):
        self.assertEqual(fd.turn_floor("2026-12-05"), "2016-12-05")
        self.assertEqual(fd.turn_floor("2024-02-29"), "2014-02-28")

    def _old_store(self, path):
        """旧 schema（无 turn 列）的价格 store：缓存期 + 已有腾讯行。"""
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, "w", encoding="utf-8", newline="") as f:
            f.write("date,close,volume,amt,src\n"
                    "2016-12-06,3199.651,100,1500.5,cache\n"
                    "2020-03-02,2970.931,200,3000.0,tencent\n"
                    "2026-11-13,3634.35,47229365700,7706.14,tencent\n")

    def test_one_time_turn_backfill_keeps_other_fields(self):
        with tempfile.TemporaryDirectory() as tmp, mock.patch.object(fd, "STORE", tmp):
            meta = dict(code="000001.SH", tsym="sh000001", market="A", floor="1990-12-19", cache=None)
            path = fd.store_path("price", meta["code"])
            self._old_store(path)
            urls = []

            def get(url, **kw):
                urls.append(url)
                return tencent_payload("sh000001", [
                    kline("2016-12-02", "3243.84", "1000", "0.70"),          # 早于 10 年下限：不取换手
                    kline("2016-12-06", "9999", "1000", "0.81"),             # 缓存行：只并入换手
                    kline("2018-01-02", "3348.33", "2000", "0.66"),          # store 无此日：不新增无点位行
                    kline("2020-03-02", "8888", "999", "1.33", "1"),      # 旧腾讯行：只并入换手
                    kline("2026-11-13", "3634.35", "472293657", "0.97"),
                    kline("2026-12-04", "3618.69", "538890760", "1.11", "93416026.82")])

            rows, warns = fd.update_prices(meta, "2026-12-05", get, offline=False)
            self.assertEqual(warns, [])
            self.assertIn("sh000001,day,2016-12-05,", urls[0])  # 一次性回补自 10 年下限
            by = {r["date"]: r for r in rows}
            self.assertNotIn("2016-12-02", by)
            self.assertNotIn("2018-01-02", by)
            self.assertEqual((by["2016-12-06"]["close"], by["2016-12-06"]["src"], by["2016-12-06"]["turn"]), (3199.651, "cache", 0.81))
            self.assertEqual((by["2020-03-02"]["close"], by["2020-03-02"]["amt"], by["2020-03-02"]["volume"]), (2970.931, 3000.0, 200))
            self.assertEqual(by["2020-03-02"]["turn"], 1.33)
            self.assertEqual((by["2026-12-04"]["close"], by["2026-12-04"]["turn"], by["2026-12-04"]["amt"]), (3618.69, 1.11, 9341.6))
            self.assertTrue(fd.store_has_col(path, "turn"))
            stored = fd.load_store(path, fd.PRICE_COLS, fd.PRICE_NUM)
            self.assertEqual({r["date"]: r["turn"] for r in stored}["2016-12-06"], 0.81)

            # 第二次：表头已有 turn，只回补最近 30 天，不再全量重抓
            urls.clear()
            fd.update_prices(meta, "2026-12-06", get, offline=False)
            self.assertIn("sh000001,day,2026-11-04,", urls[0])

    def test_backfill_failure_keeps_old_store_for_retry(self):
        with tempfile.TemporaryDirectory() as tmp, mock.patch.object(fd, "STORE", tmp):
            meta = dict(code="000001.SH", tsym="sh000001", market="A", floor="1990-12-19", cache=None)
            path = fd.store_path("price", meta["code"])
            self._old_store(path)
            before = _read(path)

            def fail(url, **kw):
                raise fd.FetchError("timeout")

            rows, warns = fd.update_prices(meta, "2026-12-05", fail, offline=False)
            self.assertTrue(any("保留已有数据" in w for w in warns))
            self.assertEqual(_read(path), before)
            self.assertFalse(fd.store_has_col(path, "turn"))

    def test_non_a_share_never_backfills_turn(self):
        with tempfile.TemporaryDirectory() as tmp, mock.patch.object(fd, "STORE", tmp):
            meta = dict(code="HSI.HK", tsym="hkHSI", market="HK", floor="1964-07-31", cache=None)
            path = fd.store_path("price", meta["code"])
            self._old_store(path)
            urls = []

            def get(url, **kw):
                urls.append(url)
                return tencent_payload("hkHSI", [kline("2026-12-04", "25000", "1", "0.5")])

            fd.update_prices(meta, "2026-12-05", get, offline=False)
            self.assertIn("hkHSI,day,2026-10-14,", urls[0])

    def test_first_full_fetch_strips_turn_older_than_floor(self):
        with tempfile.TemporaryDirectory() as tmp, mock.patch.object(fd, "STORE", tmp):
            meta = dict(code="000010.SH", tsym="sh000010", market="A", floor="2002-06-28", cache=None)

            def get(url, **kw):
                return tencent_payload("sh000010", [kline("2010-01-04", "7000", "1000", "0.40"),
                                                    kline("2026-12-04", "9104.47", "131180363", "0.47")])

            rows, _ = fd.update_prices(meta, "2026-12-05", get, offline=False, backfill_since="2005-01-01")
            self.assertEqual([r["turn"] for r in rows], [None, 0.47])

    def _series(self, meta, rows):
        return fd.build_series(meta, rows, [], [], "2005-01-01", [], providers=[], until="2026-12-05")

    def test_build_turn_column_from_tencent(self):
        meta = dict(code="000300.SH", name="沪深300", category="核心宽基", description="", tsym="sh000300",
                    csi=None, cache=None, floor="2004-12-31", market="A")
        rows = [{"date": "2026-12-03", "close": 4059.93, "volume": 1, "amt": 3750.98, "turn": 0.44, "src": "tencent"},
                {"date": "2026-12-04", "close": 4005.79, "volume": 1, "amt": 5302.02, "turn": 0.61, "src": "tencent"}]
        s = self._series(meta, rows)
        self.assertEqual(s["turn"], [0.44, 0.61])
        self.assertEqual((s["availability"]["turn"]["provider"], s["availability"]["turn"]["frequency"]), ("tencent", "daily"))
        self.assertEqual(s["sources"]["turn"]["unit"], "%")
        self.assertIn("流通股本", s["sources"]["turn"]["method"])

    def test_build_turn_block_and_turn_from(self):
        base = dict(name="x", category="核心宽基", description="", csi=None, cache=None, floor="2004-12-31", market="A")
        rows = [{"date": "2022-03-31", "close": 1.0, "volume": 1, "amt": 1.0, "turn": 3.5, "src": "tencent"},
                {"date": "2022-04-01", "close": 1.0, "volume": 1, "amt": 1.0, "turn": 1.2, "src": "tencent"}]
        blocked = self._series(dict(base, code="399001.SZ", tsym="sz399001", turn_block="与深证综指混用"), rows)
        self.assertEqual(blocked["turn"], [None, None])
        self.assertEqual(blocked["availability"]["turn"]["status"], "unavailable")
        self.assertIn("与深证综指混用", blocked["availability"]["turn"]["reason"])
        self.assertIn("未采用", blocked["sources"]["turn"]["method"])
        late = self._series(dict(base, code="000688.SH", tsym="sh000688", turn_from="2022-04-01", turn_note="此前不采用"), rows)
        self.assertEqual(late["turn"], [None, 1.2])
        self.assertIn("此前不采用", late["sources"]["turn"]["method"])

    def test_build_no_turn_for_overseas(self):
        meta = dict(code="HSI.HK", name="恒生指数", category="跨境对照", description="", tsym="hkHSI",
                    csi=None, cache=None, floor="1964-07-31", market="HK")
        s = self._series(meta, [{"date": "2026-12-04", "close": 25000.0, "volume": None, "amt": None, "turn": 0.5, "src": "tencent"}])
        self.assertEqual(s["turn"], [None])
        self.assertNotIn("turn", s["sources"])

    def test_new_broad_indices_in_roster(self):
        by = {m["code"]: m for m in fd.INDICES}
        for code, tsym in [("000010.SH", "sh000010"), ("000009.SH", "sh000009"), ("399004.SZ", "sz399004"),
                           ("399005.SZ", "sz399005"), ("399106.SZ", "sz399106"), ("399330.SZ", "sz399330"),
                           ("000002.SH", "sh000002"), ("000003.SH", "sh000003"), ("399101.SZ", "sz399101"),
                           ("399997.SZ", "sz399997"), ("399989.SZ", "sz399989"), ("399976.SZ", "sz399976")]:
            self.assertEqual(by[code]["tsym"], tsym)
            self.assertEqual(by[code]["market"], "A")
        self.assertEqual(by["399004.SZ"]["name"], "深证100R")  # 全收益指数，不冒充 399330 深证100
        self.assertEqual(len({m["code"] for m in fd.INDICES}), len(fd.INDICES))
        self.assertTrue(by["000003.SH"].get("amt_block"))
        self.assertTrue(by["399001.SZ"].get("turn_block") and by["399006.SZ"].get("turn_block"))

    def test_amt_block_leaves_amount_empty(self):
        meta = dict(code="000003.SH", name="上证B指", category="宽基谱系", description="", tsym="sh000003", csi=None,
                    cache=None, floor="1992-02-21", market="A", amt_block="币种未明")
        s = self._series(meta, [{"date": "2026-12-04", "close": 259.65, "volume": 31902900, "amt": 1.86, "turn": 0.22, "src": "tencent"}])
        self.assertEqual((s["amt"], s["turn"], s["volume"]), ([None], [0.22], [31902900]))
        self.assertIn("币种未明", s["availability"]["amt"]["reason"])
        self.assertIn("未采用", s["sources"]["amt"]["method"])


if __name__ == "__main__":
    unittest.main()
