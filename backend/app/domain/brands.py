from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True)
class Brand:
    name: str
    aliases: tuple[str, ...] = ()


def _norm(text: str) -> str:
    cleaned = (
        text.lower()
        .replace("·", "")
        .replace(".", "")
        .replace("-", "")
        .replace("'", "")
        .replace("&", "")
        .replace("°", "")
    )
    return "".join(cleaned.split())


BRANDS: tuple[Brand, ...] = (
    Brand("UNIQLO", ("优衣库", "uniqlo", "ユニクロ")),
    Brand("GU", ("极优", "ジーユー")),
    Brand("MUJI", ("无印良品", "無印良品", "muji")),
    Brand("ZARA", ("zara", "扎拉")),
    Brand("H&M", ("hm", "h&m", "海恩斯莫里斯")),
    Brand("COS", ("cos",)),
    Brand("Arket", ("arket",)),
    Brand("& Other Stories", ("other stories", "ostories")),
    Brand("Massimo Dutti", ("massimo dutti", "马西莫杜蒂")),
    Brand("Mango", ("mango", "芒果")),
    Brand("Gap", ("gap", "盖璞")),
    Brand("Urban Revivo", ("ur", "urban revivo")),
    Brand("JNBY", ("江南布衣", "jnby")),
    Brand("EXCEPTION", ("例外",)),
    Brand("ICICLE", ("之禾", "icicle")),
    Brand("Peacebird", ("太平鸟", "peacebird")),
    Brand("Semir", ("森马", "semir")),
    Brand("Metersbonwe", ("美特斯邦威", "metersbonwe", "meterbonwe")),
    Brand("HLA", ("海澜之家", "hla")),
    Brand("Bosideng", ("波司登", "bosideng")),
    Brand("Eifini", ("伊芙丽", "eifini")),
    Brand("Ochirly", ("欧时力", "ochirly")),
    Brand("CROQUIS", ("速写", "croquis")),
    Brand("Bananain", ("蕉内", "bananain")),
    Brand("NEIWAI", ("内外", "neiwai")),
    Brand("Ubras", ("ubras",)),
    Brand("Beneunder", ("蕉下", "beneunder")),
    Brand("Decathlon", ("迪卡侬", "decathlon")),
    Brand("Nike", ("耐克", "nike")),
    Brand("Adidas", ("阿迪达斯", "阿迪", "adidas")),
    Brand("Puma", ("彪马", "puma")),
    Brand("New Balance", ("nb", "新百伦", "newbalance")),
    Brand("Asics", ("亚瑟士", "asics")),
    Brand("On", ("on running", "昂跑")),
    Brand("HOKA", ("hoka", "霍卡")),
    Brand("Salomon", ("萨洛蒙", "salomon")),
    Brand("Brooks", ("brooks",)),
    Brand("Under Armour", ("ua", "安德玛", "underarmour")),
    Brand("Lululemon", ("露露乐蒙", "lululemon", "lulu")),
    Brand("Columbia", ("哥伦比亚", "columbia")),
    Brand("The North Face", ("tnf", "北面", "thenorthface")),
    Brand("Patagonia", ("巴塔哥尼亚", "patagonia")),
    Brand("Arc'teryx", ("始祖鸟", "arcteryx", "arc teryx")),
    Brand("Mammut", ("猛犸象", "mammut")),
    Brand("LI-NING", ("李宁", "lining", "li-ning")),
    Brand("ANTA", ("安踏", "anta")),
    Brand("XTEP", ("特步", "xtep")),
    Brand("361°", ("361", "三六一度")),
    Brand("ERKE", ("鸿星尔克", "erke")),
    Brand("FILA", ("斐乐", "fila")),
    Brand("Skechers", ("斯凯奇", "skechers")),
    Brand("Warrior", ("回力",)),
    Brand("Feiyue", ("飞跃", "feiyue")),
    Brand("Converse", ("匡威", "converse")),
    Brand("Vans", ("万斯", "vans")),
    Brand("Jordan", ("乔丹", "aj", "air jordan")),
    Brand("Dr.Martens", ("马丁靴", "马丁大夫", "drmartens", "dr martens")),
    Brand("Clarks", ("其乐", "clarks")),
    Brand("UGG", ("ugg",)),
    Brand("Timberland", ("添柏岚", "timberland")),
    Brand("Birkenstock", ("勃肯", "birkenstock")),
    Brand("Crocs", ("卡骆驰", "crocs")),
    Brand("Ecco", ("爱步", "ecco")),
    Brand("Geox", ("健乐士", "geox")),
    Brand("Belle", ("百丽", "belle")),
    Brand("TATA", ("他她", "tata")),
    Brand("Staccato", ("思加图", "staccato")),
    Brand("Charles & Keith", ("小ck", "c&k", "charleskeith")),
    Brand("Pedro", ("pedro",)),
    Brand("Levi's", ("李维斯", "levis", "levis")),
    Brand("Calvin Klein", ("ck", "卡尔文克莱恩")),
    Brand("Tommy Hilfiger", ("tommy", "汤米")),
    Brand("Ralph Lauren", ("拉夫劳伦", "polo ralph lauren", "polo")),
    Brand("Lacoste", ("鳄鱼", "lacoste")),
    Brand("Coach", ("蔻驰", "coach")),
    Brand("Michael Kors", ("mk", "michael kors")),
    Brand("Kate Spade", ("kate spade",)),
    Brand("Tory Burch", ("托里伯奇", "toryburch")),
    Brand("Longchamp", ("珑骧", "longchamp")),
    Brand("Furla", ("芙拉", "furla")),
    Brand("Louis Vuitton", ("lv", "路易威登", "louisvuitton")),
    Brand("Gucci", ("古驰", "gucci")),
    Brand("Prada", ("普拉达", "prada")),
    Brand("Chanel", ("香奈儿", "chanel")),
    Brand("Dior", ("迪奥", "dior")),
    Brand("Celine", ("赛琳", "celine")),
    Brand("Loewe", ("罗意威", "loewe")),
    Brand("Bottega Veneta", ("葆蝶家", "bv", "bottegaveneta")),
    Brand("Saint Laurent", ("ysl", "圣罗兰", "saintlaurent")),
    Brand("Burberry", ("博柏利", "巴宝莉", "burberry")),
    Brand("Hermès", ("爱马仕", "hermes")),
    Brand("Max Mara", ("maxmara", "麦丝玛拉")),
    Brand("Toteme", ("toteme",)),
    Brand("The Row", ("therow",)),
    Brand("A.P.C.", ("apc",)),
    Brand("Acne Studios", ("acne", "acnestudios")),
    Brand("Maison Margiela", ("margiela", "马吉拉")),
    Brand("Lemaire", ("lemaire",)),
    Brand("Our Legacy", ("ourlegacy",)),
    Brand("Uniqlo U", ("uniqlo u",)),
    Brand("Theory", ("theory",)),
    Brand("Vince", ("vince",)),
    Brand("Everlane", ("everlane",)),
)


def _unique_brands() -> tuple[Brand, ...]:
    seen: set[str] = set()
    out: list[Brand] = []
    for b in BRANDS:
        key = b.name.casefold()
        if key in seen:
            continue
        seen.add(key)
        if len(b.name) > 30:
            raise ValueError(f"brand name exceeds 30 chars: {b.name}")
        out.append(b)
    return tuple(out)


BRANDS = _unique_brands()

_EXACT: dict[str, str] = {}
for _b in BRANDS:
    _EXACT.setdefault(_norm(_b.name), _b.name)
    for _alias in _b.aliases:
        _EXACT.setdefault(_norm(_alias), _b.name)


def match_brand(text: str | None) -> str | None:
    """Return canonical brand name, or None if no library match."""
    if not text or not str(text).strip():
        return None
    q = _norm(str(text))
    if not q:
        return None
    hit = _EXACT.get(q)
    if hit:
        return hit
    if len(q) < 2:
        return None
    prefix: list[str] = []
    contains: list[str] = []
    for brand in BRANDS:
        keys = [_norm(brand.name), *(_norm(a) for a in brand.aliases)]
        if any(k.startswith(q) for k in keys if k):
            prefix.append(brand.name)
        elif any(q in k for k in keys if k):
            contains.append(brand.name)
    if prefix:
        return prefix[0]
    if contains:
        return contains[0]
    return None
