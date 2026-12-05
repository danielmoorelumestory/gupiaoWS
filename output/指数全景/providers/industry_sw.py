"""申万一级行业（31 只）日线与官方估值 provider。

来源：申万宏源研究官网 www.swsresearch.com 自身网页前端调用的公开 JSON（匿名可访问，与 AKShare
index_hist_sw / index_analysis_daily_sw 同源）。只用标准库，HTTPS 走系统默认证书校验，不绕过任何限制。

  * 走势（指数发布 · 详情页 K 线）：/institute-sw/api/index_publish/trend/?swindexcode=801010&period=DAY
    一次返回基日起全部日线。官网图表标注：bargainamount = 成交量（亿股），bargainsum = 成交额（亿元）。
  * 指数分析日报（指数分析页表格）：/institute-sw/api/index_analysis/index_analysis_report/
    参数 page/page_size/index_type=一级行业/start_date/end_date/type=DAY/swindexcode，倒序分页（实测 page_size
    可取 5000）。官网表头：turnoverrate 换手率(%)、pe 市盈率(倍)、pb 市净率(倍)、dp 股息率(%)、
    negotiablessharesum1 流通市值(亿元)、negotiablessharesum2 平均流通市值(亿元)、meanprice 均价(元)、
    bargainsumrate 成交额占比(%)。市盈率是 TTM 还是静态官网未注明，按来源原定义使用。
  * 不用的接口：index_publish/details/timelines、index_publish/sw_index 是盘中快照（2026-12-05 周六
    仍返回 trading_date=20261205 的占位行），不作日线；index_publish/history 精度只有 2 位小数，不与 trend 混用。

运行时接口：
  fetch_prices(meta, today, get) -> list[{date, close, volume, amt, turn, src}]
  fetch_valuation(meta, today, get) -> list[{date, pe, pb, dy, turn, mcap, src}]
  fetch_series(meta, today, get) -> {"prices": [...], "valuation": [...], "notes": [...]}（一次取数供两者共用）
  index_metas() -> 31 个 meta；sources_for(meta) -> 各字段 {label,url,unit,method}
CLI（下载 JSON 快照供组装）：
  python3 providers/industry_sw.py --out /private/tmp/batfish-panorama-sw/snapshot [--today YYYY-MM-DD]
      [--since YYYY-MM-DD] [--codes 801010,801030]
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import math
import os
import ssl
import sys
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request
from typing import Callable

SRC = "swsresearch"
UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36"
API = "https://www.swsresearch.com/institute-sw/api/"
TREND_URL = API + "index_publish/trend/?swindexcode={sw}&period=DAY"
ANALYSIS_URL = API + "index_analysis/index_analysis_report/"
# 人可打开的官网页面（单页应用，参数由前端读取）
DETAIL_PAGE = "https://www.swsresearch.com/institute_sw/allIndex/releasedIndex/releasedetail?code={sw}&name={name}"
ANALYSIS_PAGE = "https://www.swsresearch.com/institute_sw/allIndex/analysisIndex"

PAGE_SIZE = 5000
MAX_PAGES = 10
TIMEOUT = 60.0
CLOSE_TOL = 0.011  # trend 与分析日报收盘点位同日比对容差（两者都保留 2 位小数）
PRICE_CONFLICT = 0.005  # 同日两处收盘相差超过 0.5%：判为疑似错值，整行价格不采用
BASE_POINT = 1000.0
BASE_DATE = "1999-12-30"

# 6 组按产业链划分（与参考站「行业指数 · 按产业链 6 组」的分组一致），组内按申万代码排序
GROUPS = ("消费", "医药", "科技", "金融地产", "制造与装备", "周期与资源")

# 申万 2021 版一级行业 31 只：(申万代码, 名称, 分组)
SW_L1 = (
    ("801010", "农林牧渔", "消费"),
    ("801030", "基础化工", "周期与资源"),
    ("801040", "钢铁", "周期与资源"),
    ("801050", "有色金属", "周期与资源"),
    ("801080", "电子", "科技"),
    ("801110", "家用电器", "消费"),
    ("801120", "食品饮料", "消费"),
    ("801130", "纺织服饰", "消费"),
    ("801140", "轻工制造", "消费"),
    ("801150", "医药生物", "医药"),
    ("801160", "公用事业", "周期与资源"),
    ("801170", "交通运输", "周期与资源"),
    ("801180", "房地产", "金融地产"),
    ("801200", "商贸零售", "消费"),
    ("801210", "社会服务", "消费"),
    ("801230", "综合", "周期与资源"),
    ("801710", "建筑材料", "周期与资源"),
    ("801720", "建筑装饰", "周期与资源"),
    ("801730", "电力设备", "制造与装备"),
    ("801740", "国防军工", "制造与装备"),
    ("801750", "计算机", "科技"),
    ("801760", "传媒", "科技"),
    ("801770", "通信", "科技"),
    ("801780", "银行", "金融地产"),
    ("801790", "非银金融", "金融地产"),
    ("801880", "汽车", "制造与装备"),
    ("801890", "机械设备", "制造与装备"),
    ("801950", "煤炭", "周期与资源"),
    ("801960", "石油石化", "周期与资源"),
    ("801970", "环保", "周期与资源"),
    ("801980", "美容护理", "消费"),
)
# 代码后缀：采用 Wind / Tushare 对申万指数的通行写法 .SI（参考站用 .SWI，不跟）
SUFFIX = ".SI"

# 每只的 floor（最早采用日期）及依据，2026-12-05 全量快照实测：
#   base  —— trend 首行 1999-12-30 开高低收均为 1000 点，即基日行；
#   first —— 官网公开日线从该日开始（首行不是 1000 点），更早历史官网不提供，不臆补；
#   clean —— 801950 煤炭 trend 在 2016-01-04~2017-01-20 共 254 天与同站日报收盘不一致且日间来回跳 ±8%
#            （如 2016-01-04 单日 -11.04%），判为错值段，floor 取其后首个一致交易日。
FIRST_2014 = ("801710", "801720", "801730", "801740", "801750", "801760", "801770", "801780", "801790",
              "801880", "801890")
FIRST_2021 = ("801960", "801970", "801980")
FLOOR_BASIS = {
    "base": f"基日 {BASE_DATE}（官网日线首行开高低收均为 1000 点）",
    "first": "官网公开日线首日（非基日，更早历史官网不提供）",
    "clean": "官网日线 2016-01-04~2017-01-20 与同站日报收盘不一致（疑似错值段），取其后首个一致交易日",
}


def floor_of(sw: str) -> tuple[str, str]:
    if sw in FIRST_2014:
        return "2014-02-21", "first"
    if sw in FIRST_2021:
        return "2021-12-13", "first"
    if sw == "801950":
        return "2017-01-23", "clean"
    return BASE_DATE, "base"


class FetchError(Exception):
    pass


# ---------------------------------------------------------------------------
# 映射与来源
# ---------------------------------------------------------------------------

def index_metas() -> list[dict]:
    """31 个 meta，字段与 fetch_data.INDICES 同名（tsym/csi/cache 为 None），另带 sw/group/source。

    floor 为最早采用日期，floor_kind/floor_basis 说明依据（见 FLOOR_BASIS）。
    """
    out = []
    for sw, name, group in SW_L1:
        floor, kind = floor_of(sw)
        out.append(dict(
            code=sw + SUFFIX, name=name, category="行业指数", group=group,
            description=f"申万一级行业·{name}", sw=sw, tsym=None, csi=None, cache=None,
            floor=floor, floor_kind=kind, floor_basis=FLOOR_BASIS[kind], market="A", source=SRC,
        ))
    return out


def sw_code(meta: dict) -> str:
    sw = str(meta.get("sw") or str(meta.get("code") or "").split(".")[0]).strip()
    if not (len(sw) == 6 and sw.isdigit()):
        raise FetchError(f"无效申万代码：{meta.get('code')!r}")
    return sw


def sources_for(meta: dict) -> dict:
    """bundle series.sources 用的字段来源定义（单位与 fetch_data.FIELD_UNITS 一致）。"""
    sw, name = sw_code(meta), meta.get("name") or ""
    page = DETAIL_PAGE.format(sw=sw, name=urllib.parse.quote(name))
    label = "申万宏源研究"
    trend = "官网指数发布·日线（index_publish/trend）"
    rep = "官网指数分析·日报（index_analysis_report）"
    return {
        "price": {"label": label, "url": page, "unit": "点",
                  "method": f"{trend} closeindex 收盘点位；起点 {meta.get('floor') or BASE_DATE}：{meta.get('floor_basis') or FLOOR_BASIS['base']}"},
        "volume": {"label": label, "url": page, "unit": "股", "method": f"{trend} bargainamount 成交量（官网标注亿股）×1e8"},
        "amt": {"label": label, "url": page, "unit": "亿元", "method": f"{trend} bargainsum 成交额（官网标注亿元）"},
        "turn": {"label": label, "url": ANALYSIS_PAGE, "unit": "%",
                 "method": f"{rep} turnoverrate 换手率(%)，行业合计成交量÷流通股本；仅取收盘点位与日线同日一致的行"},
        "pe": {"label": label, "url": ANALYSIS_PAGE, "unit": "倍",
               "method": f"{rep} pe 市盈率(倍)，官网未注明 TTM/静态，按来源原定义；负值保留，0 视为缺失"},
        "pb": {"label": label, "url": ANALYSIS_PAGE, "unit": "倍", "method": f"{rep} pb 市净率(倍)"},
        "dy": {"label": label, "url": ANALYSIS_PAGE, "unit": "%", "method": f"{rep} dp 股息率(%)"},
        "mcap": {"label": label, "url": ANALYSIS_PAGE, "unit": "亿元（流通市值）",
                 "method": f"{rep} negotiablessharesum1 流通市值(亿元)；不是总市值"},
    }


# ---------------------------------------------------------------------------
# 网络
# ---------------------------------------------------------------------------

# 证书：www.swsresearch.com 握手只发叶子证书，不发中间证书（openssl s_client：Verify return code 21）。浏览器/curl
# 会自动补链，Python/OpenSSL 不会。这里内嵌 DigiCert 官方中间证书，取自叶子证书 AIA 所指
# http://cacerts.digicert.cn/GeoTrustG2TLSCNRSA4096SHA2562022CA1.crt（2026-12-05 下载，openssl verify 由系统
# 根证书 DigiCert Global Root G2 签发，有效期 2022-12-15 至 2032-12-14），只用来补链。同时关闭 Python 3.13+ 默认的
# VERIFY_X509_PARTIAL_CHAIN，使它不能单独当作信任锚：链条仍必须终止于系统根证书（只装此证书而不装系统根时握手失败，已实测）。
# 另：该站约 5% 的握手会落到一台仍挂着 2026-11-26 已过期证书的节点；严格校验会拒绝，靠 http_get 有限重试换节点，绝不放宽校验。
SWS_INTERMEDIATE_SHA256 = "05dc9edc0fddfa975a1432ef806ec780078b5362ad45af76db15c907630db25d"
SWS_INTERMEDIATE_PEM = """\
-----BEGIN CERTIFICATE-----
MIIFxjCCBK6gAwIBAgIQDwa7CTBhSCZ/yhtxwduAfTANBgkqhkiG9w0BAQsFADBh
MQswCQYDVQQGEwJVUzEVMBMGA1UEChMMRGlnaUNlcnQgSW5jMRkwFwYDVQQLExB3
d3cuZGlnaWNlcnQuY29tMSAwHgYDVQQDExdEaWdpQ2VydCBHbG9iYWwgUm9vdCBH
MjAeFw0yMjEyMTUwMDAwMDBaFw0zMjEyMTQyMzU5NTlaMFsxCzAJBgNVBAYTAlVT
MRcwFQYDVQQKEw5EaWdpQ2VydCwgSW5jLjEzMDEGA1UEAxMqR2VvVHJ1c3QgRzIg
VExTIENOIFJTQTQwOTYgU0hBMjU2IDIwMjIgQ0ExMIICIjANBgkqhkiG9w0BAQEF
AAOCAg8AMIICCgKCAgEAn1dxOo4OzYa4O1EJd0nhFI5QB/kXAJTHRI6C1J2Gz86B
Ge9+DD8R4vexG7/QnUvV+5887o+G4enlkDwJV1Pehq4i0n+X6VKIPg5cThCx6/o0
3bUkLWld7slhi3Hli/MaosZZuytdU1uCzQlGpaLB2TiTZbDImiVaykdfwl8V6AXP
0Ab4wIcvPggl4qlwyPsBY6NODbP884BmL1ntdXfzecGst30FnAtm4w+PTo0I1T3F
ITYXaNuIJnKonD1xXaN4Ar/rvcpKpntxVyZQ2T1Lb7vlfYISqNF+1ugpTzKnI1z7
xV7tSqXd2vs6Csy6yFN+QLWwMnGWuQkvrO1m+F7V85S9ECpbqn9qNtKl8gIQ7JeZ
BmBdLroW+4j1PDzBWmSWKB+gvRubVSTuoDR3VCtlI4G/Uh+ObF4UStbhKjr1SNCW
JcrB1oF+wWBl8Bvozm4xflyyGDY47KCP/Fn9X5GHDNLQA9R0zqDKRumipp1UXswF
uzH0I+gOuqSdZSsYID9XSVq6adcJ3rIMAcTuODcrPrJssOFKGFUbmY/VxbxMgYHI
/07Zfdxoa+q0osWpofbMhLPZz9UuJFBCLsjgSckkSU02/4itmLm9e3lt6E/4q9Mc
MCaS8+qrLWKG9wQtviC8zGynEXpxjEQE8WyrfeYKyXwZFCPB4rpTw1joJmGFeLUC
AwEAAaOCAX4wggF6MBIGA1UdEwEB/wQIMAYBAf8CAQAwHQYDVR0OBBYEFEFOjmmd
9G4l7HgUHH7XzR2Zz/lrMB8GA1UdIwQYMBaAFE4iVCAYlebjbuYP+vq5Eu0GF485
MA4GA1UdDwEB/wQEAwIBhjAdBgNVHSUEFjAUBggrBgEFBQcDAQYIKwYBBQUHAwIw
dAYIKwYBBQUHAQEEaDBmMCMGCCsGAQUFBzABhhdodHRwOi8vb2NzcC5kaWdpY2Vy
dC5jbjA/BggrBgEFBQcwAoYzaHR0cDovL2NhY2VydHMuZGlnaWNlcnQuY24vRGln
aUNlcnRHbG9iYWxSb290RzIuY3J0MEAGA1UdHwQ5MDcwNaAzoDGGL2h0dHA6Ly9j
cmwuZGlnaWNlcnQuY24vRGlnaUNlcnRHbG9iYWxSb290RzIuY3JsMD0GA1UdIAQ2
MDQwCwYJYIZIAYb9bAIBMAcGBWeBDAEBMAgGBmeBDAECATAIBgZngQwBAgIwCAYG
Z4EMAQIDMA0GCSqGSIb3DQEBCwUAA4IBAQAkpDVI+nCKnAEEpDfldytHXUYOr2ys
aGeboE3d1KAN4Gt+eioRvgNdmDKbVFCYY0C6ErIXIvSGXafsprU2dclka/kmH+9U
4q3v5Acx6KwcnEuYLN0QOtrlQ9s3Z4IbIzdYUv8IauXC27a3x99x2WMVxNu1KGJy
0r1Z+Xya1adf9/e1LFj1CGdq9HfQ/HFWP2khzxQZ4u62sOHuZdPgtNidFOhQLC+2
5cNsPgqsaCrGLbSjzni7VN7NhAbTsLhA1oz41vHHB+q4ZzNlC01elmPBOtupe2HM
/lqMA/J/nTxc718THdxpszFllAET1/lFEolnqihpUFPaPjRwU7yZIseS
-----END CERTIFICATE-----
"""


def ssl_context() -> ssl.SSLContext:
    """系统默认信任库 + 补链中间证书；校验证书与主机名，禁止部分链信任。"""
    ctx = ssl.create_default_context()
    if hasattr(ssl, "VERIFY_X509_PARTIAL_CHAIN"):
        ctx.verify_flags &= ~ssl.VERIFY_X509_PARTIAL_CHAIN
    ctx.load_verify_locations(cadata=SWS_INTERMEDIATE_PEM)
    return ctx


_SSL = ssl_context()


def http_get(url: str, timeout: float = TIMEOUT, retries: int = 3, backoff: float = 1.5) -> bytes:
    """带超时、证书校验与有限重试的 GET；失败抛 FetchError。

    取申万数据请把本函数（可再包一层限流/熔断）作为 get 传入；通用 urllib 默认上下文会因对方缺中间证书而失败。
    """
    last = None
    for attempt in range(retries + 1):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "application/json"})
            with urllib.request.urlopen(req, timeout=timeout, context=_SSL) as resp:
                if resp.status != 200:
                    raise FetchError(f"HTTP {resp.status}")
                return resp.read()
        except (urllib.error.URLError, OSError, FetchError, ValueError) as e:  # 含超时/证书错误/HTTPError
            last = e
            if attempt < retries:
                time.sleep(backoff * (attempt + 1))
    raise FetchError(f"{url} -> {type(last).__name__}: {last}")


def analysis_url(sw: str, start: str, end: str, page: int, page_size: int | None = None) -> str:
    q = urllib.parse.urlencode({
        "page": page, "page_size": page_size or PAGE_SIZE, "index_type": "一级行业",
        "start_date": start, "end_date": end, "type": "DAY", "swindexcode": sw,
    })
    return ANALYSIS_URL + "?" + q


# ---------------------------------------------------------------------------
# 解析
# ---------------------------------------------------------------------------

def to_float(v) -> float | None:
    """有限 float；None/空串/'-'/NaN/inf 一律 None（绝不把空当 0）。"""
    if v is None or isinstance(v, bool):
        return None
    if isinstance(v, (int, float)):
        f = float(v)
    else:
        s = str(v).strip().replace(",", "")
        if s in ("", "-", "--", "None", "null", "nan", "NaN"):
            return None
        try:
            f = float(s)
        except ValueError:
            return None
    return f if math.isfinite(f) else None


def norm_date(s) -> str | None:
    """'2026-12-04' / '2026-12-04T08:00:00+08:00' / '20261204' -> ISO；非法 None。"""
    if s is None:
        return None
    t = str(s).strip()
    if len(t) >= 8 and t[:8].isdigit():
        t = f"{t[:4]}-{t[4:6]}-{t[6:8]}"
    t = t[:10]
    try:
        return dt.date.fromisoformat(t).isoformat()
    except ValueError:
        return None


def _load(payload, what: str):
    try:
        obj = json.loads(payload)
    except (ValueError, TypeError) as e:
        raise FetchError(f"{what}: 非 JSON ({e})")
    if not isinstance(obj, dict):
        raise FetchError(f"{what}: 结构异常 {str(obj)[:120]}")
    if str(obj.get("code")) != "200":
        raise FetchError(f"{what}: code={obj.get('code')} message={obj.get('message')}")
    return obj


def _dedupe(rows: list[dict], what: str, notes: list | None) -> list[dict]:
    """按日期去重：完全相同的重复静默合并；值不同的重复整日丢弃并记录（无法判断哪条可信）。"""
    by: dict[str, dict] = {}
    bad: set[str] = set()
    for r in rows:
        d = r["date"]
        if d in by and by[d] != r:
            bad.add(d)
        by[d] = r
    if bad and notes is not None:
        notes.append(f"{what}: {len(bad)} 个日期有互相矛盾的重复行，已丢弃：{sorted(bad)[:5]}")
    return [by[d] for d in sorted(by) if d not in bad]


def _positive(v: float | None) -> float | None:
    return v if v is not None and v > 0 else None


def parse_trend(payload, sw: str, notes: list | None = None) -> list[dict]:
    """trend 日线 -> [{date, close, volume(股), amt(亿元)}]，日期升序去重。

    收盘 <=0 或缺失的行丢弃；成交量/成交额 <=0 视为缺失（None）。
    """
    obj = _load(payload, f"sw trend {sw}")
    data = obj.get("data")
    if data is None:
        return []
    if not isinstance(data, list):
        raise FetchError(f"sw trend {sw}: data 不是数组")
    rows = []
    for r in data:
        if not isinstance(r, dict):
            continue
        code = str(r.get("swindexcode") or "").strip()
        if code != sw:
            raise FetchError(f"sw trend {sw}: 混入其他指数 {code!r}")
        d = norm_date(r.get("bargaindate"))
        close = _positive(to_float(r.get("closeindex")))
        if not d or close is None:
            continue
        vol = _positive(to_float(r.get("bargainamount")))
        amt = _positive(to_float(r.get("bargainsum")))
        rows.append({
            "date": d, "close": close,
            "volume": int(round(vol * 1e8)) if vol is not None else None,
            "amt": round(amt, 6) if amt is not None else None,
            "_base": all(to_float(r.get(k)) == BASE_POINT for k in ("openindex", "maxindex", "minindex", "closeindex")),
        })
    return _dedupe(rows, f"sw trend {sw}", notes)


def parse_analysis(payload, sw: str, notes: list | None = None) -> tuple[list[dict], int | None, bool]:
    """指数分析日报一页 -> (rows, count, has_next)。

    rows: [{date, close, turn, pe, pb, dy, mcap}]；turn/pb/mcap 需 >0，dy 需 >=0，pe 为 0 视为缺失（负值保留）。
    """
    obj = _load(payload, f"sw analysis {sw}")
    data = obj.get("data")
    if data is None:
        return [], 0, False
    if not isinstance(data, dict) or not isinstance(data.get("results", []), list):
        raise FetchError(f"sw analysis {sw}: data 结构异常")
    rows = []
    for r in data.get("results") or []:
        if not isinstance(r, dict):
            continue
        code = str(r.get("swindexcode") or "").strip()
        if code != sw:
            raise FetchError(f"sw analysis {sw}: 混入其他指数 {code!r}")
        d = norm_date(r.get("bargaindate"))
        if not d:
            continue
        pe = to_float(r.get("pe"))
        dy = to_float(r.get("dp"))
        rows.append({
            "date": d,
            "close": _positive(to_float(r.get("closeindex"))),
            "turn": _positive(to_float(r.get("turnoverrate"))),
            "pe": pe if pe != 0 else None,
            "pb": _positive(to_float(r.get("pb"))),
            "dy": dy if dy is not None and dy >= 0 else None,
            "mcap": _positive(to_float(r.get("negotiablessharesum1"))),
        })
    count = data.get("count")
    count = int(count) if isinstance(count, int) or (isinstance(count, str) and count.isdigit()) else None
    return rows, count, bool(data.get("next"))


# ---------------------------------------------------------------------------
# 取数
# ---------------------------------------------------------------------------

def _call(get: Callable, url: str) -> bytes:
    return get(url, timeout=TIMEOUT)


def fetch_analysis(meta: dict, today: str, get: Callable = http_get, since: str | None = None,
                   notes: list | None = None) -> list[dict]:
    """分页取 [since 或基日, today] 的分析日报，升序去重。"""
    sw = sw_code(meta)
    start = since or meta.get("floor") or BASE_DATE
    rows: list[dict] = []
    count = None
    for page in range(1, MAX_PAGES + 1):
        got, count, has_next = parse_analysis(_call(get, analysis_url(sw, start, today, page)), sw, notes)
        rows.extend(got)
        if not has_next or len(got) < PAGE_SIZE:
            break
    else:
        if notes is not None:
            notes.append(f"sw analysis {sw}: 超过 {MAX_PAGES} 页上限，只取到前 {len(rows)} 行")
    out = _dedupe(rows, f"sw analysis {sw}", notes)
    if count is not None and count != len(rows) and notes is not None:
        notes.append(f"sw analysis {sw}: 接口 count={count}，实际取到 {len(rows)} 行")
    return out


def fetch_series(meta: dict, today: str, get: Callable = http_get, since: str | None = None,
                 with_analysis: bool = True) -> dict:
    """一次取数：trend 全历史 + 分析日报（since 起，默认基日起）。

    只保留 floor <= date <= today 的行（since 只限制分析日报的请求区间，价格总是全历史，便于合并缓存）。
    分析日报只在与 trend 同日且收盘点位一致（差 <= 0.011）时采用，否则该日 turn/估值置空并计数。
    分析日报失败不影响价格：turn 为 None，失败原因写入 notes。
    """
    sw = sw_code(meta)
    today = norm_date(today)
    if not today:
        raise FetchError(f"today 非法：{today!r}")
    floor = norm_date(meta.get("floor")) or BASE_DATE
    kind = meta.get("floor_kind") or ("base" if floor == BASE_DATE else "first")
    notes: list[str] = []
    raw = parse_trend(_call(get, TREND_URL.format(sw=sw)), sw, notes)
    if raw:
        first = raw[0]
        if kind == "base" and (first["date"] != floor or not first["_base"]):
            notes.append(f"sw trend {sw}: 首行 {first['date']} 不是 {floor} 的 {BASE_POINT:g} 点基日行，需复核基日")
        elif kind == "first" and first["date"] != floor:
            notes.append(f"sw trend {sw}: 官网日线首日变为 {first['date']}（记录为 {floor}），需复核 floor")
        elif kind == "clean" and first["date"] > floor:
            notes.append(f"sw trend {sw}: 官网日线首日 {first['date']} 晚于 floor {floor}，需复核")
    trend = [r for r in raw if floor <= r["date"] <= today]

    analysis: dict[str, dict] = {}
    if with_analysis:
        try:
            for r in fetch_analysis(meta, today, get, since=since, notes=notes):
                if floor <= r["date"] <= today:
                    analysis[r["date"]] = r
        except Exception as e:  # noqa: BLE001 —— 分析日报失败只降级为无 turn/估值
            notes.append(f"sw analysis {sw}: 取数失败，turn/估值本次为空：{type(e).__name__}: {str(e)[:200]}")

    closes = {r["date"]: r["close"] for r in trend}
    mismatch, orphan, conflict = [], [], set()
    ok: dict[str, dict] = {}
    for d, r in analysis.items():
        c = closes.get(d)
        if c is None:
            orphan.append(d)
        elif r["close"] is None or abs(r["close"] - c) > CLOSE_TOL:
            mismatch.append(d)
            if r["close"] is not None and abs(r["close"] / c - 1) > PRICE_CONFLICT:
                conflict.add(d)
        else:
            ok[d] = r
    if orphan:
        notes.append(f"sw analysis {sw}: {len(orphan)} 个日期日线中没有，未采用：{sorted(orphan)[:5]}")
    if mismatch:
        notes.append(f"sw analysis {sw}: {len(mismatch)} 个日期收盘点位与日线不一致，未采用：{sorted(mismatch)[:5]}")
    if conflict:
        notes.append(f"sw trend {sw}: {len(conflict)} 个日期与同站日报收盘相差超过 {PRICE_CONFLICT:.1%}，"
                     f"疑似错值，整行价格不采用：{sorted(conflict)[:5]}")

    prices = []
    for r in trend:
        if r["date"] in conflict:
            continue
        a = ok.get(r["date"])
        prices.append({"date": r["date"], "close": r["close"], "volume": r["volume"], "amt": r["amt"],
                       "turn": a["turn"] if a else None, "src": SRC})
    valuation = []
    for d in sorted(ok):
        a = ok[d]
        row = {"date": d, "pe": a["pe"], "pb": a["pb"], "dy": a["dy"], "turn": a["turn"], "mcap": a["mcap"], "src": SRC}
        if any(row[k] is not None for k in ("pe", "pb", "dy", "turn", "mcap")):
            valuation.append(row)
    return {"prices": prices, "valuation": valuation, "notes": notes}


def fetch_prices(meta: dict, today: str, get: Callable = http_get, since: str | None = None,
                 notes: list | None = None) -> list[dict]:
    """[{date, close, volume(股)|None, amt(亿元)|None, turn(%)|None, src:'swsresearch'}]，日期升序去重。"""
    res = fetch_series(meta, today, get, since=since)
    if notes is not None:
        notes.extend(res["notes"])
    return res["prices"]


def fetch_valuation(meta: dict, today: str, get: Callable = http_get, since: str | None = None,
                    notes: list | None = None) -> list[dict]:
    """[{date, pe(倍), pb(倍), dy(%), turn(%), mcap(流通市值 亿元), src}]，只含与日线同日一致的行。"""
    res = fetch_series(meta, today, get, since=since)
    if notes is not None:
        notes.extend(res["notes"])
    return res["valuation"]


# ---------------------------------------------------------------------------
# 快照 CLI
# ---------------------------------------------------------------------------

def _atomic_write(path: str, text: str) -> None:
    os.makedirs(os.path.dirname(path), exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=os.path.dirname(path), prefix=".tmp_")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            f.write(text)
        os.chmod(tmp, 0o644)
        os.replace(tmp, path)
    except BaseException:
        if os.path.exists(tmp):
            os.unlink(tmp)
        raise


def coverage(rows: list[dict], fields) -> dict:
    out = {}
    for f in fields:
        ds = [r["date"] for r in rows if r.get(f) is not None]
        out[f] = {"count": len(ds), "first": ds[0] if ds else None, "last": ds[-1] if ds else None}
    return out


def snapshot(out_dir: str, today: str, get: Callable = http_get, since: str | None = None,
             codes: list[str] | None = None, pause: float = 0.5) -> dict:
    """逐只下载并写 <out>/<code>.json 与 <out>/manifest.json；单只失败记录后继续。"""
    metas = [m for m in index_metas() if not codes or m["sw"] in codes or m["code"] in codes]
    manifest = {"provider": "industry_sw", "source": SRC, "retrievedAt": dt.datetime.now(dt.timezone.utc)
                .strftime("%Y-%m-%dT%H:%M:%SZ"), "today": today, "since": since, "groups": list(GROUPS),
                "indices": []}
    for i, meta in enumerate(metas):
        if i:
            time.sleep(pause)
        entry = {k: meta[k] for k in ("code", "sw", "name", "group", "category", "floor", "floor_kind", "floor_basis")}
        try:
            res = fetch_series(meta, today, get, since=since)
        except Exception as e:  # noqa: BLE001
            entry.update(status="error", error=f"{type(e).__name__}: {str(e)[:300]}")
            manifest["indices"].append(entry)
            print(f"{meta['code']} 失败：{entry['error']}", file=sys.stderr, flush=True)
            continue
        doc = {"meta": meta, "sources": sources_for(meta), "prices": res["prices"],
               "valuation": res["valuation"], "notes": res["notes"]}
        _atomic_write(os.path.join(out_dir, meta["code"] + ".json"), json.dumps(doc, ensure_ascii=False))
        entry.update(status="ok", notes=res["notes"],
                     prices=coverage(res["prices"], ("close", "volume", "amt", "turn")),
                     valuation=coverage(res["valuation"], ("pe", "pb", "dy", "turn", "mcap")))
        manifest["indices"].append(entry)
        p = entry["prices"]["close"]
        print(f"{meta['code']} {meta['name']} {p['first']}~{p['last']} {p['count']} 行；"
              f"turn {entry['prices']['turn']['count']}；notes {len(res['notes'])}", file=sys.stderr, flush=True)
    _atomic_write(os.path.join(out_dir, "manifest.json"), json.dumps(manifest, ensure_ascii=False, indent=1))
    return manifest


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description="申万一级行业日线/官方估值 JSON 快照")
    ap.add_argument("--out", required=True, help="输出目录")
    ap.add_argument("--today", default=dt.date.today().isoformat(), help="截止日期（含），默认本机今天")
    ap.add_argument("--since", default=None, help="分析日报起始日期，默认基日（全历史）")
    ap.add_argument("--codes", default="", help="逗号分隔申万代码或 .SI 代码，默认全部 31 只")
    args = ap.parse_args(argv)
    codes = [c.strip() for c in args.codes.split(",") if c.strip()] or None
    man = snapshot(args.out, args.today, since=args.since, codes=codes)
    bad = [e["code"] for e in man["indices"] if e.get("status") != "ok"]
    print(f"完成 {len(man['indices']) - len(bad)}/{len(man['indices'])}；失败 {bad}", file=sys.stderr)
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
