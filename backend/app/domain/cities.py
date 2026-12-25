from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True)
class CityEntry:
    name: str
    admin1: str | None
    country: str
    latitude: float
    longitude: float
    timezone: str
    aliases: tuple[str, ...] = ()


# Curated gazetteer for major Chinese and international cities.
# Open-Meteo's GeoNames index frequently misses Simplified Chinese names (e.g. 东京, 大阪,
# 首尔, 纽约, 伦敦, 厦门, 大连, 青岛) or returns tiny unpopulated homonymous villages.
KNOWN_CITIES: tuple[CityEntry, ...] = (
    # China - Municipalities & SARs & Taiwan
    CityEntry("北京", None, "中国", 39.9042, 116.4074, "Asia/Shanghai", ("beijing", "peking")),
    CityEntry("上海", None, "中国", 31.2304, 121.4737, "Asia/Shanghai", ("shanghai",)),
    CityEntry("天津", None, "中国", 39.0842, 117.2010, "Asia/Shanghai", ("tianjin",)),
    CityEntry("重庆", None, "中国", 29.5630, 106.5516, "Asia/Shanghai", ("重慶", "chongqing")),
    CityEntry("香港", None, "中国", 22.3193, 114.1694, "Asia/Hong_Kong", ("hong kong", "hongkong", "hk")),
    CityEntry("澳门", None, "中国", 22.1987, 113.5439, "Asia/Macau", ("澳門", "macau", "macao")),
    CityEntry("台北", "台湾", "中国", 25.0330, 121.5654, "Asia/Taipei", ("臺北", "taipei")),
    CityEntry("高雄", "台湾", "中国", 22.6273, 120.3014, "Asia/Taipei", ("kaohsiung",)),
    CityEntry("台中", "台湾", "中国", 24.1477, 120.6736, "Asia/Taipei", ("臺中", "taichung")),
    CityEntry("台南", "台湾", "中国", 22.9999, 120.2269, "Asia/Taipei", ("臺南", "tainan")),
    CityEntry("新竹", "台湾", "中国", 24.8138, 120.9675, "Asia/Taipei", ("hsinchu",)),
    # China - Provincial Capitals & Major Cities
    CityEntry("广州", "广东", "中国", 23.1291, 113.2644, "Asia/Shanghai", ("廣州", "guangzhou", "canton")),
    CityEntry("深圳", "广东", "中国", 22.5431, 114.0579, "Asia/Shanghai", ("shenzhen",)),
    CityEntry("珠海", "广东", "中国", 22.2710, 113.5767, "Asia/Shanghai", ("zhuhai",)),
    CityEntry("佛山", "广东", "中国", 23.0215, 113.1214, "Asia/Shanghai", ("foshan",)),
    CityEntry("东莞", "广东", "中国", 23.0207, 113.7518, "Asia/Shanghai", ("東莞", "dongguan")),
    CityEntry("中山", "广东", "中国", 22.5176, 113.3928, "Asia/Shanghai", ("zhongshan",)),
    CityEntry("惠州", "广东", "中国", 23.1118, 114.4162, "Asia/Shanghai", ("huizhou",)),
    CityEntry("汕头", "广东", "中国", 23.3541, 116.6819, "Asia/Shanghai", ("汕頭", "shantou")),
    CityEntry("杭州", "浙江", "中国", 30.2741, 120.1551, "Asia/Shanghai", ("hangzhou",)),
    CityEntry("宁波", "浙江", "中国", 29.8683, 121.5440, "Asia/Shanghai", ("寧波", "ningbo")),
    CityEntry("温州", "浙江", "中国", 27.9943, 120.6994, "Asia/Shanghai", ("溫州", "wenzhou")),
    CityEntry("嘉兴", "浙江", "中国", 30.7468, 120.7555, "Asia/Shanghai", ("嘉興", "jiaxing")),
    CityEntry("绍兴", "浙江", "中国", 30.0303, 120.5802, "Asia/Shanghai", ("紹興", "shaoxing")),
    CityEntry("金华", "浙江", "中国", 29.0791, 119.6474, "Asia/Shanghai", ("金華", "jinhua")),
    CityEntry("义乌", "浙江", "中国", 29.3068, 120.0750, "Asia/Shanghai", ("義烏", "yiwu")),
    CityEntry("台州", "浙江", "中国", 28.6564, 121.4208, "Asia/Shanghai", ("taizhou",)),
    CityEntry("湖州", "浙江", "中国", 30.8943, 120.0868, "Asia/Shanghai", ("huzhou",)),
    CityEntry("南京", "江苏", "中国", 32.0603, 118.7969, "Asia/Shanghai", ("nanjing",)),
    CityEntry("苏州", "江苏", "中国", 31.2990, 120.5853, "Asia/Shanghai", ("蘇州", "suzhou")),
    CityEntry("无锡", "江苏", "中国", 31.4912, 120.3119, "Asia/Shanghai", ("無錫", "wuxi")),
    CityEntry("常州", "江苏", "中国", 31.8107, 119.9741, "Asia/Shanghai", ("changzhou",)),
    CityEntry("南通", "江苏", "中国", 31.9802, 120.8943, "Asia/Shanghai", ("nantong",)),
    CityEntry("扬州", "江苏", "中国", 32.3942, 119.4129, "Asia/Shanghai", ("揚州", "yangzhou")),
    CityEntry("徐州", "江苏", "中国", 34.2044, 117.2841, "Asia/Shanghai", ("xuzhou",)),
    CityEntry("昆山", "江苏", "中国", 31.3856, 120.9807, "Asia/Shanghai", ("kunshan",)),
    CityEntry("成都", "四川", "中国", 30.5728, 104.0668, "Asia/Shanghai", ("chengdu",)),
    CityEntry("武汉", "湖北", "中国", 30.5928, 114.3055, "Asia/Shanghai", ("武漢", "wuhan")),
    CityEntry("西安", "陕西", "中国", 34.3416, 108.9398, "Asia/Shanghai", ("xian", "xi'an")),
    CityEntry("厦门", "福建", "中国", 24.4798, 118.0894, "Asia/Shanghai", ("廈門", "xiamen")),
    CityEntry("福州", "福建", "中国", 26.0745, 119.2965, "Asia/Shanghai", ("fuzhou",)),
    CityEntry("泉州", "福建", "中国", 24.8741, 118.6757, "Asia/Shanghai", ("quanzhou",)),
    CityEntry("青岛", "山东", "中国", 36.0671, 120.3826, "Asia/Shanghai", ("青島", "qingdao")),
    CityEntry("济南", "山东", "中国", 36.6512, 117.1201, "Asia/Shanghai", ("濟南", "jinan")),
    CityEntry("烟台", "山东", "中国", 37.4638, 121.4479, "Asia/Shanghai", ("煙臺", "yantai")),
    CityEntry("威海", "山东", "中国", 37.5131, 122.1204, "Asia/Shanghai", ("weihai",)),
    CityEntry("大连", "辽宁", "中国", 38.9140, 121.6147, "Asia/Shanghai", ("大連", "dalian")),
    CityEntry("沈阳", "辽宁", "中国", 41.8057, 123.4315, "Asia/Shanghai", ("瀋陽", "shenyang")),
    CityEntry("哈尔滨", "黑龙江", "中国", 45.8038, 126.5349, "Asia/Shanghai", ("哈爾濱", "harbin")),
    CityEntry("长春", "吉林", "中国", 43.8171, 125.3235, "Asia/Shanghai", ("長春", "changchun")),
    CityEntry("郑州", "河南", "中国", 34.7466, 113.6253, "Asia/Shanghai", ("鄭州", "zhengzhou")),
    CityEntry("洛阳", "河南", "中国", 34.6197, 112.4540, "Asia/Shanghai", ("洛陽", "luoyang")),
    CityEntry("长沙", "湖南", "中国", 28.2282, 112.9388, "Asia/Shanghai", ("長沙", "changsha")),
    CityEntry("合肥", "安徽", "中国", 31.8206, 117.2272, "Asia/Shanghai", ("hefei",)),
    CityEntry("南昌", "江西", "中国", 28.6829, 115.8582, "Asia/Shanghai", ("nanchang",)),
    CityEntry("景德镇", "江西", "中国", 29.2688, 117.1784, "Asia/Shanghai", ("景德鎮", "jingdezhen")),
    CityEntry("昆明", "云南", "中国", 25.0389, 102.7183, "Asia/Shanghai", ("kunming",)),
    CityEntry("大理", "云南", "中国", 25.6065, 100.2676, "Asia/Shanghai", ("dali",)),
    CityEntry("丽江", "云南", "中国", 26.8550, 100.2278, "Asia/Shanghai", ("麗江", "lijiang")),
    CityEntry("贵阳", "贵州", "中国", 26.6470, 106.6302, "Asia/Shanghai", ("貴陽", "guiyang")),
    CityEntry("南宁", "广西", "中国", 22.8170, 108.3665, "Asia/Shanghai", ("南寧", "nanning")),
    CityEntry("桂林", "广西", "中国", 25.2736, 110.2900, "Asia/Shanghai", ("guilin",)),
    CityEntry("海口", "海南", "中国", 20.0440, 110.1999, "Asia/Shanghai", ("haikou",)),
    CityEntry("三亚", "海南", "中国", 18.2528, 109.5119, "Asia/Shanghai", ("三亞", "sanya")),
    CityEntry("石家庄", "河北", "中国", 38.0428, 114.5149, "Asia/Shanghai", ("石家莊", "shijiazhuang")),
    CityEntry("太原", "山西", "中国", 37.8706, 112.5489, "Asia/Shanghai", ("taiyuan",)),
    CityEntry("呼和浩特", "内蒙古", "中国", 40.8426, 111.7492, "Asia/Shanghai", ("hohhot",)),
    CityEntry("兰州", "甘肃", "中国", 36.0611, 103.8343, "Asia/Shanghai", ("蘭州", "lanzhou")),
    CityEntry("西宁", "青海", "中国", 36.6171, 101.7782, "Asia/Shanghai", ("西寧", "xining")),
    CityEntry("银川", "宁夏", "中国", 38.4872, 106.2309, "Asia/Shanghai", ("銀川", "yinchuan")),
    CityEntry("乌鲁木齐", "新疆", "中国", 43.8256, 87.6168, "Asia/Shanghai", ("烏魯木齊", "urumqi")),
    CityEntry("拉萨", "西藏", "中国", 29.6500, 91.1000, "Asia/Shanghai", ("拉薩", "lhasa")),
    # Japan & South Korea
    CityEntry("东京", "东京都", "日本", 35.6762, 139.6503, "Asia/Tokyo", ("東京", "tokyo")),
    CityEntry("大阪", "大阪府", "日本", 34.6937, 135.5023, "Asia/Tokyo", ("osaka",)),
    CityEntry("京都", "京都府", "日本", 35.0116, 135.7681, "Asia/Tokyo", ("kyoto",)),
    CityEntry("横滨", "神奈川县", "日本", 35.4437, 139.6380, "Asia/Tokyo", ("橫濱", "横浜", "yokohama")),
    CityEntry("名古屋", "爱知县", "日本", 35.1815, 136.9066, "Asia/Tokyo", ("nagoya",)),
    CityEntry("札幌", "北海道", "日本", 43.0618, 141.3545, "Asia/Tokyo", ("sapporo", "北海道", "hokkaido")),
    CityEntry("福冈", "福冈县", "日本", 33.5902, 130.4017, "Asia/Tokyo", ("福岡", "fukuoka")),
    CityEntry("冲绳", "冲绳县", "日本", 26.2124, 127.6809, "Asia/Tokyo", ("沖繩", "那霸", "那覇", "okinawa", "naha")),
    CityEntry("神户", "兵库县", "日本", 34.6901, 135.1955, "Asia/Tokyo", ("神戶", "kobe")),
    CityEntry("仙台", "宫城县", "日本", 38.2682, 140.8694, "Asia/Tokyo", ("sendai",)),
    CityEntry("奈良", "奈良县", "日本", 34.6851, 135.8048, "Asia/Tokyo", ("nara",)),
    CityEntry("镰仓", "神奈川县", "日本", 35.3192, 139.5467, "Asia/Tokyo", ("鎌倉", "kamakura")),
    CityEntry("箱根", "神奈川县", "日本", 35.2324, 139.1069, "Asia/Tokyo", ("hakone",)),
    CityEntry("首尔", None, "韩国", 37.5665, 126.9780, "Asia/Seoul", ("首爾", "汉城", "seoul")),
    CityEntry("釜山", None, "韩国", 35.1796, 129.0756, "Asia/Seoul", ("busan",)),
    CityEntry("济州", "济州道", "韩国", 33.4996, 126.5312, "Asia/Seoul", ("濟州", "济州岛", "jeju")),
    CityEntry("仁川", None, "韩国", 37.4563, 126.7052, "Asia/Seoul", ("incheon",)),
    # Southeast Asia, South Asia & Middle East
    CityEntry("新加坡", None, "新加坡", 1.3521, 103.8198, "Asia/Singapore", ("singapore",)),
    CityEntry("曼谷", None, "泰国", 13.7563, 100.5018, "Asia/Bangkok", ("bangkok",)),
    CityEntry("清迈", None, "泰国", 18.7883, 98.9853, "Asia/Bangkok", ("清邁", "chiang mai")),
    CityEntry("普吉", None, "泰国", 7.8804, 98.3923, "Asia/Bangkok", ("普吉岛", "phuket")),
    CityEntry("吉隆坡", None, "马来西亚", 3.1390, 101.6869, "Asia/Kuala_Lumpur", ("kuala lumpur", "kl")),
    CityEntry("槟城", None, "马来西亚", 5.4141, 100.3288, "Asia/Kuala_Lumpur", ("檳城", "penang")),
    CityEntry("雅加达", None, "印度尼西亚", -6.2088, 106.8456, "Asia/Jakarta", ("雅加達", "jakarta")),
    CityEntry("巴厘岛", "巴厘省", "印度尼西亚", -8.6705, 115.2126, "Asia/Makassar", ("峇里島", "巴厘", "登巴萨", "bali", "denpasar")),
    CityEntry("马尼拉", None, "菲律宾", 14.5995, 120.9842, "Asia/Manila", ("馬尼拉", "manila")),
    CityEntry("河内", None, "越南", 21.0278, 105.8342, "Asia/Bangkok", ("河內", "hanoi")),
    CityEntry("胡志明市", None, "越南", 10.8231, 106.6297, "Asia/Ho_Chi_Minh", ("胡志明", "西贡", "ho chi minh", "saigon")),
    CityEntry("孟买", "马哈拉施特拉邦", "印度", 19.0760, 72.8777, "Asia/Kolkata", ("孟買", "mumbai")),
    CityEntry("新德里", None, "印度", 28.6139, 77.2090, "Asia/Kolkata", ("德里", "new delhi", "delhi")),
    CityEntry("迪拜", None, "阿联酋", 25.2048, 55.2708, "Asia/Dubai", ("杜拜", "dubai")),
    CityEntry("阿布扎比", None, "阿联酋", 24.4539, 54.3773, "Asia/Dubai", ("abu dhabi",)),
    CityEntry("多哈", None, "卡塔尔", 25.2854, 51.5310, "Asia/Qatar", ("doha",)),
    # Europe
    CityEntry("伦敦", "英格兰", "英国", 51.5072, -0.1276, "Europe/London", ("倫敦", "london")),
    CityEntry("曼彻斯特", "英格兰", "英国", 53.4808, -2.2426, "Europe/London", ("manchester",)),
    CityEntry("爱丁堡", "苏格兰", "英国", 55.9533, -3.1883, "Europe/London", ("愛丁堡", "edinburgh")),
    CityEntry("巴黎", "法兰西岛", "法国", 48.8566, 2.3522, "Europe/Paris", ("paris",)),
    CityEntry("柏林", None, "德国", 52.5200, 13.4050, "Europe/Berlin", ("berlin",)),
    CityEntry("慕尼黑", "巴伐利亚", "德国", 48.1351, 11.5820, "Europe/Berlin", ("munich", "münchen")),
    CityEntry("法兰克福", "黑森", "德国", 50.1109, 8.6821, "Europe/Berlin", ("法蘭克福", "frankfurt")),
    CityEntry("汉堡", None, "德国", 53.5511, 9.9937, "Europe/Berlin", ("漢堡", "hamburg")),
    CityEntry("罗马", "拉齐奥", "意大利", 41.9028, 12.4964, "Europe/Rome", ("羅馬", "rome", "roma")),
    CityEntry("米兰", "伦巴第", "意大利", 45.4642, 9.1900, "Europe/Rome", ("米蘭", "milan", "milano")),
    CityEntry("佛罗伦萨", "托斯卡纳", "意大利", 43.7696, 11.2558, "Europe/Rome", ("佛羅倫斯", "florence")),
    CityEntry("威尼斯", "威尼托", "意大利", 45.4408, 12.3155, "Europe/Rome", ("venice",)),
    CityEntry("马德里", None, "西班牙", 40.4168, -3.7038, "Europe/Madrid", ("馬德里", "madrid")),
    CityEntry("巴塞罗那", "加泰罗尼亚", "西班牙", 41.3874, 2.1686, "Europe/Madrid", ("巴塞隆納", "barcelona")),
    CityEntry("里斯本", None, "葡萄牙", 38.7223, -9.1393, "Europe/Lisbon", ("lisbon",)),
    CityEntry("阿姆斯特丹", "北荷兰", "荷兰", 52.3676, 4.9041, "Europe/Amsterdam", ("amsterdam",)),
    CityEntry("布鲁塞尔", None, "比利时", 50.8503, 4.3517, "Europe/Brussels", ("布魯塞爾", "brussels")),
    CityEntry("苏黎世", None, "瑞士", 47.3769, 8.5417, "Europe/Zurich", ("蘇黎世", "zurich", "zürich")),
    CityEntry("日内瓦", None, "瑞士", 46.2044, 6.1432, "Europe/Zurich", ("日內瓦", "geneva")),
    CityEntry("维也纳", None, "奥地利", 48.2082, 16.3738, "Europe/Vienna", ("維也納", "vienna")),
    CityEntry("布拉格", None, "捷克", 50.0755, 14.4378, "Europe/Prague", ("prague",)),
    CityEntry("斯德哥尔摩", None, "瑞典", 59.3293, 18.0686, "Europe/Stockholm", ("斯德哥爾摩", "stockholm")),
    CityEntry("哥本哈根", None, "丹麦", 55.6761, 12.5683, "Europe/Copenhagen", ("copenhagen",)),
    CityEntry("奥斯陆", None, "挪威", 59.9139, 10.7522, "Europe/Oslo", ("奧斯陸", "oslo")),
    CityEntry("赫尔辛基", None, "芬兰", 60.1699, 24.9384, "Europe/Helsinki", ("赫爾辛基", "helsinki")),
    CityEntry("雅典", None, "希腊", 37.9838, 23.7275, "Europe/Athens", ("athens",)),
    CityEntry("都柏林", None, "爱尔兰", 53.3498, -6.2603, "Europe/Dublin", ("dublin",)),
    CityEntry("莫斯科", None, "俄罗斯", 55.7558, 37.6173, "Europe/Moscow", ("moscow",)),
    CityEntry("伊斯坦布尔", None, "土耳其", 41.0082, 28.9784, "Europe/Istanbul", ("伊斯坦堡", "istanbul")),
    # Americas
    CityEntry("纽约", "纽约州", "美国", 40.7128, -74.0060, "America/New_York", ("紐約", "new york", "nyc")),
    CityEntry("洛杉矶", "加利福尼亚州", "美国", 34.0522, -118.2437, "America/Los_Angeles", ("洛杉磯", "los angeles", "la")),
    CityEntry("旧金山", "加利福尼亚州", "美国", 37.7749, -122.4194, "America/Los_Angeles", ("舊金山", "三藩市", "san francisco", "sf")),
    CityEntry("西雅图", "华盛顿州", "美国", 47.6062, -122.3321, "America/Los_Angeles", ("西雅圖", "seattle")),
    CityEntry("芝加哥", "伊利诺伊州", "美国", 41.8781, -87.6298, "America/Chicago", ("chicago",)),
    CityEntry("波士顿", "马萨诸塞州", "美国", 42.3601, -71.0589, "America/New_York", ("波士頓", "boston")),
    CityEntry("华盛顿", "哥伦比亚特区", "美国", 38.9072, -77.0369, "America/New_York", ("華盛頓", "washington", "dc")),
    CityEntry("迈阿密", "佛罗里达州", "美国", 25.7617, -80.1918, "America/New_York", ("邁阿密", "miami")),
    CityEntry("拉斯维加斯", "内华达州", "美国", 36.1699, -115.1398, "America/Los_Angeles", ("拉斯維加斯", "las vegas")),
    CityEntry("圣地亚哥", "加利福尼亚州", "美国", 32.7157, -117.1611, "America/Los_Angeles", ("聖地亞哥", "san diego")),
    CityEntry("休斯顿", "德克萨斯州", "美国", 29.7604, -95.3698, "America/Chicago", ("休士頓", "houston")),
    CityEntry("达拉斯", "德克萨斯州", "美国", 32.7767, -96.7970, "America/Chicago", ("達拉斯", "dallas")),
    CityEntry("奥斯汀", "德克萨斯州", "美国", 30.2672, -97.7431, "America/Chicago", ("奧斯汀", "austin")),
    CityEntry("亚特兰大", "佐治亚州", "美国", 33.7490, -84.3880, "America/New_York", ("亞特蘭大", "atlanta")),
    CityEntry("丹佛", "科罗拉多州", "美国", 39.7392, -104.9903, "America/Denver", ("denver",)),
    CityEntry("檀香山", "夏威夷州", "美国", 21.3069, -157.8583, "Pacific/Honolulu", ("夏威夷", "火奴鲁鲁", "honolulu", "hawaii")),
    CityEntry("多伦多", "安大略", "加拿大", 43.6532, -79.3832, "America/Toronto", ("多倫多", "toronto")),
    CityEntry("温哥华", "不列颠哥伦比亚", "加拿大", 49.2827, -123.1207, "America/Vancouver", ("溫哥華", "vancouver")),
    CityEntry("蒙特利尔", "魁北克", "加拿大", 45.5017, -73.5673, "America/Toronto", ("蒙特婁", "montreal")),
    CityEntry("卡尔加里", "艾伯塔", "加拿大", 51.0447, -114.0719, "America/Edmonton", ("卡爾加里", "calgary")),
    CityEntry("渥太华", "安大略", "加拿大", 45.4215, -75.6972, "America/Toronto", ("渥太華", "ottawa")),
    CityEntry("墨西哥城", None, "墨西哥", 19.4326, -99.1332, "America/Mexico_City", ("mexico city",)),
    CityEntry("圣保罗", None, "巴西", -23.5505, -46.6333, "America/Sao_Paulo", ("聖保羅", "sao paulo", "são paulo")),
    CityEntry("布宜诺斯艾利斯", None, "阿根廷", -34.6037, -58.3816, "America/Argentina/Buenos_Aires", ("buenos aires",)),
    CityEntry("圣地亚哥", None, "智利", -33.4489, -70.6693, "America/Santiago", ("santiago",)),
    # Oceania & Africa
    CityEntry("悉尼", "新南威尔士州", "澳大利亚", -33.8688, 151.2093, "Australia/Sydney", ("雪梨", "sydney")),
    CityEntry("墨尔本", "维多利亚州", "澳大利亚", -37.8136, 144.9631, "Australia/Melbourne", ("墨爾本", "melbourne")),
    CityEntry("布里斯班", "昆士兰州", "澳大利亚", -27.4698, 153.0251, "Australia/Brisbane", ("brisbane")),
    CityEntry("珀斯", "西澳大利亚州", "澳大利亚", -31.9505, 115.8605, "Australia/Perth", ("perth",)),
    CityEntry("奥克兰", None, "新西兰", -36.8485, 174.7633, "Pacific/Auckland", ("奧克蘭", "auckland")),
    CityEntry("皇后镇", None, "新西兰", -45.0312, 168.6626, "Pacific/Auckland", ("皇后鎮", "queenstown")),
    CityEntry("开罗", None, "埃及", 30.0444, 31.2357, "Africa/Cairo", ("開羅", "cairo")),
    CityEntry("开普敦", None, "南非", -33.9249, 18.4241, "Africa/Johannesburg", ("開普敦", "cape town")),
)

_ADMIN_SUFFIXES = ("特别行政区", "特别市", "市", "都", "府", "县", "縣")


def is_cjk(ch: str) -> bool:
    return "\u4e00" <= ch <= "\u9fff"


def strip_cjk_admin_suffix(text: str) -> str:
    for suffix in _ADMIN_SUFFIXES:
        if text.endswith(suffix) and len(text) - len(suffix) >= 2:
            stem = text[: -len(suffix)]
            if all(is_cjk(c) for c in stem):
                return stem
    return text


def _entry_keys(entry: CityEntry) -> tuple[str, ...]:
    keys = [entry.name.lower()]
    stripped = strip_cjk_admin_suffix(entry.name)
    if stripped != entry.name:
        keys.append(stripped.lower())
    for alias in entry.aliases:
        low = alias.lower()
        keys.append(low)
        alias_stripped = strip_cjk_admin_suffix(alias)
        if alias_stripped != alias:
            keys.append(alias_stripped.lower())
    return tuple(dict.fromkeys(keys))


_INDEX: tuple[tuple[CityEntry, tuple[str, ...]], ...] = tuple(
    (entry, _entry_keys(entry)) for entry in KNOWN_CITIES
)


def search_known_cities(query: str, limit: int = 5) -> tuple[list[CityEntry], bool]:
    """Match query against curated cities. Returns (matches, has_exact_match)."""
    raw = query.strip()
    if not raw:
        return [], False
    nq = raw.lower()
    stripped = strip_cjk_admin_suffix(raw).lower()
    has_cjk = any(is_cjk(c) for c in raw)

    exact: list[CityEntry] = []
    prefix: list[CityEntry] = []
    for entry, keys in _INDEX:
        if nq in keys or stripped in keys:
            exact.append(entry)
        elif ((has_cjk and len(nq) >= 1) or (not has_cjk and len(nq) >= 2)) and any(
            k.startswith(nq) for k in keys
        ):
            prefix.append(entry)

    if exact:
        return exact[:limit], True
    return prefix[:limit], False
