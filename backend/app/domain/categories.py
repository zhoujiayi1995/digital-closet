from dataclasses import dataclass


@dataclass(frozen=True)
class CategorySeed:
    id: int
    parent_id: int | None
    level: int
    code: str
    name_zh: str
    slot: str
    default_warmth: int | None
    default_seasons: tuple[str, ...]
    sort_order: int


def _c(
    cid: int,
    parent: int | None,
    level: int,
    code: str,
    name: str,
    slot: str,
    warmth: int | None,
    seasons: tuple[str, ...],
    sort: int,
) -> CategorySeed:
    return CategorySeed(cid, parent, level, code, name, slot, warmth, seasons, sort)


SPRING_AUTUMN = ("spring", "autumn")
SUMMER = ("summer",)
WINTER = ("winter",)
ALL = ("spring", "summer", "autumn", "winter")
SPRING_SUMMER = ("spring", "summer")
AUTUMN_WINTER = ("autumn", "winter")
SPRING_AUTUMN_WINTER = ("spring", "autumn", "winter")

# L1 100 上装 / 200 下装 / 300 外套 / 400 连体 / 500 鞋 / 600 包 / 700 配饰 / 800 内衣
CATEGORY_SEED: list[CategorySeed] = [
    _c(100, None, 1, "top", "上装", "top", None, (), 10),
    _c(200, None, 1, "bottom", "下装", "bottom", None, (), 20),
    _c(300, None, 1, "outer", "外套", "outer", None, (), 30),
    _c(400, None, 1, "onepiece", "连体装", "onepiece", None, (), 40),
    _c(500, None, 1, "shoes", "鞋履", "shoes", None, (), 50),
    _c(600, None, 1, "bag", "包袋", "bag", None, (), 60),
    _c(700, None, 1, "accessory", "配饰", "accessory", None, (), 70),
    _c(800, None, 1, "intimate", "内衣家居", "intimate", None, (), 80),
    # L2 上装
    _c(110, 100, 2, "tshirt", "T恤", "top", None, (), 11),
    _c(120, 100, 2, "shirt", "衬衫", "top", None, (), 12),
    _c(130, 100, 2, "knit", "针织衫", "top", None, (), 13),
    _c(140, 100, 2, "hoodie", "卫衣", "top", None, (), 14),
    _c(150, 100, 2, "other_top", "其他上装", "top", None, (), 15),
    # L3 T恤
    _c(111, 110, 3, "tshirt_short", "短袖T恤", "top", 1, SUMMER, 111),
    _c(112, 110, 3, "tshirt_long", "长袖T恤", "top", 2, SPRING_AUTUMN, 112),
    _c(113, 110, 3, "polo", "Polo衫", "top", 1, SPRING_SUMMER, 113),
    _c(114, 110, 3, "tshirt_print", "印花T恤", "top", 1, SUMMER, 114),
    # L3 衬衫
    _c(121, 120, 3, "shirt_formal", "正装衬衫", "top", 2, ALL, 121),
    _c(122, 120, 3, "shirt_casual", "休闲衬衫", "top", 2, SPRING_AUTUMN, 122),
    _c(123, 120, 3, "shirt_chiffon", "雪纺衬衫", "top", 1, SPRING_SUMMER, 123),
    _c(124, 120, 3, "shirt_denim", "牛仔衬衫", "top", 2, SPRING_AUTUMN, 124),
    _c(125, 120, 3, "shirt_linen", "亚麻衬衫", "top", 1, SUMMER, 125),
    # L3 针织
    _c(131, 130, 3, "knit_thin", "薄针织衫", "top", 2, SPRING_AUTUMN, 131),
    _c(132, 130, 3, "sweater_thick", "厚毛衣", "top", 3, AUTUMN_WINTER, 132),
    _c(133, 130, 3, "cardigan", "开衫", "top", 2, SPRING_AUTUMN, 133),
    _c(134, 130, 3, "turtleneck", "高领衫", "top", 3, AUTUMN_WINTER, 134),
    _c(135, 130, 3, "knit_vest", "针织背心", "top", 2, SPRING_AUTUMN, 135),
    # L3 卫衣
    _c(141, 140, 3, "hoodie_pullover", "套头卫衣", "top", 3, SPRING_AUTUMN_WINTER, 141),
    _c(142, 140, 3, "hoodie_hooded", "连帽卫衣", "top", 3, SPRING_AUTUMN_WINTER, 142),
    _c(143, 140, 3, "hoodie_zip", "拉链卫衣", "top", 3, SPRING_AUTUMN, 143),
    _c(144, 140, 3, "hoodie_fleece", "加绒卫衣", "top", 4, WINTER, 144),
    # L3 其他上装
    _c(151, 150, 3, "camisole", "吊带", "top", 1, SUMMER, 151),
    _c(152, 150, 3, "tank", "背心", "top", 1, SUMMER, 152),
    _c(153, 150, 3, "bandeau", "抹胸", "top", 1, SUMMER, 153),
    _c(154, 150, 3, "vest", "马甲", "top", 2, SPRING_AUTUMN, 154),
    _c(155, 150, 3, "base_layer", "打底衫", "top", 2, AUTUMN_WINTER, 155),
    # L2 下装
    _c(210, 200, 2, "trousers", "长裤", "bottom", None, (), 21),
    _c(220, 200, 2, "jeans", "牛仔裤", "bottom", None, (), 22),
    _c(230, 200, 2, "shorts", "短裤", "bottom", None, (), 23),
    _c(240, 200, 2, "skirt", "半身裙", "bottom", None, (), 24),
    _c(250, 200, 2, "sweatpants", "运动裤", "bottom", None, (), 25),
    _c(211, 210, 3, "trousers_suit", "西装裤", "bottom", 2, ALL, 211),
    _c(212, 210, 3, "trousers_casual", "休闲裤", "bottom", 2, SPRING_AUTUMN, 212),
    _c(213, 210, 3, "trousers_cargo", "工装裤", "bottom", 2, SPRING_AUTUMN, 213),
    _c(214, 210, 3, "trousers_wide", "阔腿裤", "bottom", 2, SPRING_AUTUMN, 214),
    _c(215, 210, 3, "trousers_straight", "直筒裤", "bottom", 2, SPRING_AUTUMN, 215),
    _c(216, 210, 3, "trousers_fleece", "加绒长裤", "bottom", 4, WINTER, 216),
    _c(221, 220, 3, "jeans_straight", "直筒牛仔裤", "bottom", 3, ALL, 221),
    _c(222, 220, 3, "jeans_skinny", "紧身牛仔裤", "bottom", 3, ALL, 222),
    _c(223, 220, 3, "jeans_wide", "阔腿牛仔裤", "bottom", 3, SPRING_AUTUMN, 223),
    _c(224, 220, 3, "jeans_flare", "喇叭牛仔裤", "bottom", 3, SPRING_AUTUMN, 224),
    _c(231, 230, 3, "shorts_casual", "休闲短裤", "bottom", 1, SUMMER, 231),
    _c(232, 230, 3, "shorts_denim", "牛仔短裤", "bottom", 1, SUMMER, 232),
    _c(233, 230, 3, "shorts_sport", "运动短裤", "bottom", 1, SUMMER, 233),
    _c(234, 230, 3, "shorts_suit", "西装短裤", "bottom", 1, SUMMER, 234),
    _c(241, 240, 3, "skirt_mini", "短裙", "bottom", 1, SUMMER, 241),
    _c(242, 240, 3, "skirt_midi", "中长裙", "bottom", 2, SPRING_SUMMER, 242),
    _c(243, 240, 3, "skirt_long", "长裙", "bottom", 2, SPRING_SUMMER, 243),
    _c(244, 240, 3, "skirt_pleated", "百褶裙", "bottom", 2, SPRING_AUTUMN, 244),
    _c(245, 240, 3, "skirt_a", "A字裙", "bottom", 2, SPRING_SUMMER, 245),
    _c(246, 240, 3, "skirt_pencil", "包臀裙", "bottom", 2, ALL, 246),
    _c(251, 250, 3, "sweatpants_jogger", "卫裤", "bottom", 3, SPRING_AUTUMN_WINTER, 251),
    _c(252, 250, 3, "sweatpants_cuffed", "束脚裤", "bottom", 3, SPRING_AUTUMN, 252),
    _c(253, 250, 3, "yoga_pants", "瑜伽裤", "bottom", 2, ALL, 253),
    # L2 外套
    _c(310, 300, 2, "jacket", "夹克", "outer", None, (), 31),
    _c(320, 300, 2, "coat", "大衣", "outer", None, (), 32),
    _c(330, 300, 2, "down", "羽绒服", "outer", None, (), 33),
    _c(340, 300, 2, "blazer", "西装外套", "outer", None, (), 34),
    _c(350, 300, 2, "padded", "棉服", "outer", None, (), 35),
    _c(360, 300, 2, "light_outer", "薄外套", "outer", None, (), 36),
    _c(311, 310, 3, "jacket_denim", "牛仔夹克", "outer", 3, SPRING_AUTUMN, 311),
    _c(312, 310, 3, "jacket_leather", "皮夹克", "outer", 3, SPRING_AUTUMN, 312),
    _c(313, 310, 3, "jacket_bomber", "飞行夹克", "outer", 3, SPRING_AUTUMN, 313),
    _c(314, 310, 3, "jacket_moto", "机车夹克", "outer", 3, SPRING_AUTUMN, 314),
    _c(315, 310, 3, "jacket_cargo", "工装夹克", "outer", 3, SPRING_AUTUMN, 315),
    _c(321, 320, 3, "coat_wool", "羊毛大衣", "outer", 4, AUTUMN_WINTER, 321),
    _c(322, 320, 3, "coat_trench", "风衣", "outer", 3, SPRING_AUTUMN, 322),
    _c(323, 320, 3, "coat_chesterfield", "切斯特大衣", "outer", 4, AUTUMN_WINTER, 323),
    _c(324, 320, 3, "coat_melton", "毛呢大衣", "outer", 5, WINTER, 324),
    _c(331, 330, 3, "down_short", "短款羽绒服", "outer", 5, WINTER, 331),
    _c(332, 330, 3, "down_mid", "中长款羽绒服", "outer", 5, WINTER, 332),
    _c(333, 330, 3, "down_long", "长款羽绒服", "outer", 5, WINTER, 333),
    _c(334, 330, 3, "down_vest", "羽绒马甲", "outer", 4, AUTUMN_WINTER, 334),
    _c(341, 340, 3, "blazer_single", "单排扣西装", "outer", 3, SPRING_AUTUMN, 341),
    _c(342, 340, 3, "blazer_double", "双排扣西装", "outer", 3, SPRING_AUTUMN, 342),
    _c(343, 340, 3, "blazer_casual", "休闲西装", "outer", 3, SPRING_AUTUMN, 343),
    _c(351, 350, 3, "padded_short", "短款棉服", "outer", 4, WINTER, 351),
    _c(352, 350, 3, "padded_long", "长款棉服", "outer", 4, WINTER, 352),
    _c(361, 360, 3, "sun_protection", "防晒衣", "outer", 1, SUMMER, 361),
    _c(362, 360, 3, "softshell", "冲锋衣", "outer", 3, SPRING_AUTUMN, 362),
    _c(363, 360, 3, "light_cardigan_outer", "薄开衫外套", "outer", 2, SPRING_AUTUMN, 363),
    # L2 连体
    _c(410, 400, 2, "dress", "连衣裙", "onepiece", None, (), 41),
    _c(420, 400, 2, "jumpsuit", "连体裤", "onepiece", None, (), 42),
    _c(411, 410, 3, "dress_short", "短款连衣裙", "onepiece", 1, SUMMER, 411),
    _c(412, 410, 3, "dress_midi", "中长连衣裙", "onepiece", 2, SPRING_SUMMER, 412),
    _c(413, 410, 3, "dress_long", "长连衣裙", "onepiece", 2, SPRING_SUMMER, 413),
    _c(414, 410, 3, "dress_shirt", "衬衫裙", "onepiece", 2, SPRING_SUMMER, 414),
    _c(415, 410, 3, "dress_knit", "针织连衣裙", "onepiece", 3, SPRING_AUTUMN, 415),
    _c(416, 410, 3, "dress_slip", "吊带连衣裙", "onepiece", 1, SUMMER, 416),
    _c(417, 410, 3, "dress_sweater", "毛衣裙", "onepiece", 3, AUTUMN_WINTER, 417),
    _c(421, 420, 3, "jumpsuit_overall", "背带裤", "onepiece", 2, SPRING_AUTUMN, 421),
    _c(422, 420, 3, "jumpsuit_wide", "连体阔腿裤", "onepiece", 2, SPRING_SUMMER, 422),
    _c(423, 420, 3, "jumpsuit_cargo", "工装连体裤", "onepiece", 2, SPRING_AUTUMN, 423),
    # L2 鞋
    _c(510, 500, 2, "sneakers", "运动鞋", "shoes", None, (), 51),
    _c(520, 500, 2, "leather_shoes", "皮鞋", "shoes", None, (), 52),
    _c(530, 500, 2, "boots", "靴子", "shoes", None, (), 53),
    _c(540, 500, 2, "sandals", "凉鞋拖鞋", "shoes", None, (), 54),
    _c(550, 500, 2, "heels", "高跟鞋", "shoes", None, (), 55),
    _c(560, 500, 2, "canvas_shoes", "帆布鞋", "shoes", None, (), 56),
    _c(511, 510, 3, "running", "跑鞋", "shoes", 2, ALL, 511),
    _c(512, 510, 3, "skate", "板鞋", "shoes", 2, ALL, 512),
    _c(513, 510, 3, "dad_sneakers", "老爹鞋", "shoes", 2, ALL, 513),
    _c(514, 510, 3, "basketball", "篮球鞋", "shoes", 2, ALL, 514),
    _c(515, 510, 3, "training", "训练鞋", "shoes", 2, ALL, 515),
    _c(521, 520, 3, "loafer", "乐福鞋", "shoes", 2, SPRING_AUTUMN, 521),
    _c(522, 520, 3, "derby", "德比鞋", "shoes", 2, ALL, 522),
    _c(523, 520, 3, "oxford", "牛津鞋", "shoes", 2, ALL, 523),
    _c(524, 520, 3, "monk", "孟克鞋", "shoes", 2, ALL, 524),
    _c(531, 530, 3, "boot_ankle", "短靴", "shoes", 3, AUTUMN_WINTER, 531),
    _c(532, 530, 3, "boot_mid", "中筒靴", "shoes", 3, AUTUMN_WINTER, 532),
    _c(533, 530, 3, "boot_knee", "长靴", "shoes", 4, WINTER, 533),
    _c(534, 530, 3, "boot_martin", "马丁靴", "shoes", 4, AUTUMN_WINTER, 534),
    _c(535, 530, 3, "boot_snow", "雪地靴", "shoes", 5, WINTER, 535),
    _c(536, 530, 3, "boot_chelsea", "切尔西靴", "shoes", 3, AUTUMN_WINTER, 536),
    _c(541, 540, 3, "sandal_flat", "平底凉鞋", "shoes", 1, SUMMER, 541),
    _c(542, 540, 3, "sandal_heel", "高跟凉鞋", "shoes", 1, SUMMER, 542),
    _c(543, 540, 3, "slipper", "拖鞋", "shoes", 1, SUMMER, 543),
    _c(544, 540, 3, "clog", "洞洞鞋", "shoes", 1, SUMMER, 544),
    _c(551, 550, 3, "heel_stiletto", "细跟高跟鞋", "shoes", 2, ALL, 551),
    _c(552, 550, 3, "heel_block", "粗跟高跟鞋", "shoes", 2, ALL, 552),
    _c(553, 550, 3, "heel_kitten", "猫跟鞋", "shoes", 2, ALL, 553),
    _c(561, 560, 3, "canvas_low", "低帮帆布鞋", "shoes", 2, SPRING_SUMMER, 561),
    _c(562, 560, 3, "canvas_high", "高帮帆布鞋", "shoes", 2, SPRING_AUTUMN, 562),
    # L2 包
    _c(610, 600, 2, "handbag", "手提包", "bag", None, (), 61),
    _c(620, 600, 2, "shoulder_bag", "肩背包", "bag", None, (), 62),
    _c(630, 600, 2, "backpack", "双肩包", "bag", None, (), 63),
    _c(640, 600, 2, "other_bag", "其他包袋", "bag", None, (), 64),
    _c(611, 610, 3, "tote", "托特包", "bag", 1, ALL, 611),
    _c(612, 610, 3, "handbag_classic", "手提包", "bag", 1, ALL, 612),
    _c(613, 610, 3, "clutch", "手拿包", "bag", 1, ALL, 613),
    _c(621, 620, 3, "shoulder", "单肩包", "bag", 1, ALL, 621),
    _c(622, 620, 3, "crossbody", "斜挎包", "bag", 1, ALL, 622),
    _c(623, 620, 3, "underarm", "腋下包", "bag", 1, ALL, 623),
    _c(631, 630, 3, "backpack_casual", "休闲双肩包", "bag", 1, ALL, 631),
    _c(632, 630, 3, "backpack_commute", "通勤双肩包", "bag", 1, ALL, 632),
    _c(641, 640, 3, "waist_bag", "腰包", "bag", 1, ALL, 641),
    _c(642, 640, 3, "bucket", "水桶包", "bag", 1, ALL, 642),
    _c(643, 640, 3, "luggage", "行李箱", "bag", 1, ALL, 643),
    # L2 配饰
    _c(710, 700, 2, "hat", "帽子", "accessory", None, (), 71),
    _c(720, 700, 2, "scarf", "围巾", "accessory", None, (), 72),
    _c(730, 700, 2, "glasses", "眼镜", "accessory", None, (), 73),
    _c(740, 700, 2, "jewelry", "首饰", "accessory", None, (), 74),
    _c(750, 700, 2, "belt", "腰带", "accessory", None, (), 75),
    _c(760, 700, 2, "socks", "袜子", "accessory", None, (), 76),
    _c(770, 700, 2, "other_acc", "其他配饰", "accessory", None, (), 77),
    _c(711, 710, 3, "cap", "棒球帽", "accessory", 1, SPRING_SUMMER, 711),
    _c(712, 710, 3, "bucket_hat", "渔夫帽", "accessory", 1, SUMMER, 712),
    _c(713, 710, 3, "beanie", "毛线帽", "accessory", 4, WINTER, 713),
    _c(714, 710, 3, "beret", "贝雷帽", "accessory", 2, SPRING_AUTUMN, 714),
    _c(715, 710, 3, "sun_hat", "遮阳帽", "accessory", 1, SUMMER, 715),
    _c(721, 720, 3, "scarf_wool", "羊毛围巾", "accessory", 4, WINTER, 721),
    _c(722, 720, 3, "silk_scarf", "丝巾", "accessory", 1, SPRING_SUMMER, 722),
    _c(723, 720, 3, "shawl", "披肩", "accessory", 3, SPRING_AUTUMN, 723),
    _c(724, 720, 3, "neck_warmer", "围脖", "accessory", 4, WINTER, 724),
    _c(731, 730, 3, "sunglasses", "太阳镜", "accessory", 1, SUMMER, 731),
    _c(732, 730, 3, "optical", "光学镜", "accessory", 1, ALL, 732),
    _c(741, 740, 3, "necklace", "项链", "accessory", 1, ALL, 741),
    _c(742, 740, 3, "earrings", "耳饰", "accessory", 1, ALL, 742),
    _c(743, 740, 3, "bracelet", "手链", "accessory", 1, ALL, 743),
    _c(744, 740, 3, "ring", "戒指", "accessory", 1, ALL, 744),
    _c(745, 740, 3, "brooch", "胸针", "accessory", 1, ALL, 745),
    _c(751, 750, 3, "belt_leather", "皮带", "accessory", 1, ALL, 751),
    _c(752, 750, 3, "belt_decor", "装饰腰带", "accessory", 1, ALL, 752),
    _c(761, 760, 3, "socks_invisible", "船袜", "accessory", 1, SUMMER, 761),
    _c(762, 760, 3, "socks_crew", "中筒袜", "accessory", 2, ALL, 762),
    _c(763, 760, 3, "socks_knee", "长筒袜", "accessory", 2, AUTUMN_WINTER, 763),
    _c(764, 760, 3, "tights", "丝袜", "accessory", 1, ALL, 764),
    _c(765, 760, 3, "socks_thick", "厚袜", "accessory", 4, WINTER, 765),
    _c(771, 770, 3, "watch", "手表", "accessory", 1, ALL, 771),
    _c(772, 770, 3, "gloves", "手套", "accessory", 5, WINTER, 772),
    _c(773, 770, 3, "tie", "领带", "accessory", 1, ALL, 773),
    _c(774, 770, 3, "hair_acc", "发饰", "accessory", 1, ALL, 774),
    # L2 内衣
    _c(810, 800, 2, "underwear", "内衣", "intimate", None, (), 81),
    _c(820, 800, 2, "loungewear", "家居服", "intimate", None, (), 82),
    _c(830, 800, 2, "swimwear", "泳装", "intimate", None, (), 83),
    _c(811, 810, 3, "bra", "文胸", "intimate", 1, ALL, 811),
    _c(812, 810, 3, "briefs", "内裤", "intimate", 1, ALL, 812),
    _c(813, 810, 3, "undershirt", "打底内衣", "intimate", 2, AUTUMN_WINTER, 813),
    _c(814, 810, 3, "thermal", "保暖内衣", "intimate", 4, WINTER, 814),
    _c(821, 820, 3, "pajamas", "睡衣", "intimate", 2, ALL, 821),
    _c(822, 820, 3, "lounge_set", "家居套装", "intimate", 2, ALL, 822),
    _c(823, 820, 3, "robe", "浴袍", "intimate", 2, ALL, 823),
    _c(831, 830, 3, "swimsuit_one", "连体泳衣", "intimate", 1, SUMMER, 831),
    _c(832, 830, 3, "swimsuit_two", "分体泳衣", "intimate", 1, SUMMER, 832),
    _c(833, 830, 3, "swim_trunks", "泳裤", "intimate", 1, SUMMER, 833),
    # 处理中占位品类
    _c(999, None, 1, "uncategorized", "待分类", "top", 2, (), 99),
    _c(998, 999, 2, "uncategorized_group", "待分类", "top", 2, (), 99),
    _c(997, 998, 3, "pending", "待确认品类", "top", 2, (), 99),
]

CATEGORY_BY_ID = {c.id: c for c in CATEGORY_SEED}
CATEGORY_BY_CODE = {c.code: c for c in CATEGORY_SEED}
L3_CATEGORIES = [c for c in CATEGORY_SEED if c.level == 3]
PENDING_CATEGORY_ID = 997


def effective_warmth(warmth_level: int | None, category_id: int) -> int:
    cat = CATEGORY_BY_ID.get(category_id)
    return warmth_level or (cat.default_warmth if cat else None) or 2
