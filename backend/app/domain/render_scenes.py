from __future__ import annotations

import hashlib
import re
from collections import Counter
from dataclasses import dataclass

from app.domain.categories import CATEGORY_BY_ID
from app.domain.colors import NEUTRAL_KEYS, PATTERN_KEYS
from app.domain.enums import (
    CANVAS_BACKGROUND_SPECS,
    OutfitRenderMode,
    Slot,
    resolve_canvas_background,
)

LIGHT_GARMENT_COLORS = frozenset(
    {
        "white",
        "off_white",
        "light_gray",
        "beige",
        "light_pink",
        "light_yellow",
        "mint",
        "light_blue",
    }
)

DARK_GARMENT_COLORS = frozenset(
    {
        "black",
        "dark_gray",
        "navy",
        "dark_brown",
        "dark_green",
        "dark_purple",
        "wine",
    }
)

MAIN_GARMENT_SLOTS = frozenset({Slot.OUTER, Slot.TOP, Slot.ONEPIECE, Slot.BOTTOM})

TAG_TO_STYLE: dict[str, str] = {
    "简约": "minimal",
    "极简": "minimal",
    "通勤": "commute",
    "职场": "commute",
    "街头": "street",
    "潮酷": "street",
    "嘻哈": "street",
    "工装": "street",
    "复古": "vintage",
    "法式": "vintage",
    "甜美": "sweet",
    "温柔": "sweet",
    "中性": "neutral",
    "运动": "sporty",
    "学院": "preppy",
    "优雅": "elegant",
    "轻奢": "elegant",
    "户外": "outdoor",
    "机能": "outdoor",
}


@dataclass(frozen=True)
class RenderScenePreset:
    key: str
    mode: str
    label_zh: str
    short_desc_zh: str
    category: str  # "location" | "lifestyle" | "studio"
    tone: str  # "light" | "mid" | "dark" | "warm"
    framing_style: str
    env_prompt: str
    pose_or_layout_variants: tuple[str, ...]
    occasions: frozenset[str]
    seasons: frozenset[str]
    styles: frozenset[str]
    materials: frozenset[str]
    canvas_groups: frozenset[str]
    featured_chip: bool = True


@dataclass(frozen=True)
class GarmentPalette:
    light_ratio: float
    dark_ratio: float
    busy_pattern: bool
    materials: tuple[str, ...]
    item_occasions: frozenset[str]
    item_seasons: frozenset[str]
    inferred_styles: frozenset[str]
    avg_warmth: float | None


@dataclass(frozen=True)
class ResolvedRenderScene:
    preset: RenderScenePreset | None
    pose_or_layout: str
    is_auto: bool
    needs_dark_rim_light: bool = False


GENERAL_MODEL_POSES: tuple[str, ...] = (
    "Relaxed three-quarter full-body editorial stance with a gentle shoulder turn and natural weight shift, arms relaxed at sides or one hand lightly near pocket so the entire outfit silhouette remains completely unobstructed.",
    "Candid full-body mid-stride walking pose captured sharply head-to-toe, conveying natural fabric movement and effortless drape without hiding any garment layer or footwear.",
    "Composed natural full-body standing pose angled slightly off-center with relaxed posture and subtle gaze toward camera, keeping outerwear, inner layers, bottoms, shoes, and bag clearly visible.",
    "Easygoing off-duty fashion lookbook stance with one foot lightly stepped forward and natural arm placement, showcasing clean garment proportions from head to toe.",
)

PORTRAIT_MODEL_POSES: tuple[str, ...] = (
    "Relaxed natural full-body standing pose facing directly toward the camera with head level and eyes looking naturally into the lens, gentle weight shift on one leg and relaxed arms so every garment layer, shoes, and bag remain unobstructed while the face stays straight-on and sharply recognizable.",
    "Easygoing real-life full-body standing pose with shoulders angled only very slightly while keeping the head and face turned squarely toward the camera with a natural relaxed gaze, hands resting comfortably near sides or pocket so the full outfit from head to toe reads crisply.",
    "Calm natural full-body standing stance facing the camera directly with unforced posture and natural expression matching Reference image 1, clear head-to-toe framing showing outerwear, inner layers, bottoms, shoes, and accessories cleanly.",
    "Unposed everyday full-body standing pose facing forward toward the camera with one foot lightly stepped ahead, head facing straight toward the lens with unobstructed hair and face, showcasing realistic garment proportions from head to toe.",
)

GENERAL_FLATLAY_LAYOUTS: tuple[str, ...] = (
    "Arrange all items cleanly in a wearable top-to-bottom silhouette (outerwear and top centered at upper zone, bottoms below, shoes neatly paired at the base, bag and accessories balanced along the right edge) with generous breathing space.",
    "Compose a subtle editorial diagonal-flow layout where outerwear slightly overlaps one shoulder edge of the inner top, bottoms sit cleanly below with a natural straight drape, and bag, shoes, and accessories anchor opposite corners in balanced harmony.",
    "Style a crisp boutique lookbook arrangement with subtle organic micro-angles (2-4 degrees) on shoes and accessories, gentle lifelike fabric folds rather than stiff flat ironing, and clear separation so no item covers key details of another.",
    "Lay out the complete outfit in a relaxed tactile editorial grid with airy negative space, soft natural sleeve folds, and cohesive scale across clothing, footwear, and accessories.",
)


MODEL_SCENE_PRESETS: tuple[RenderScenePreset, ...] = (
    RenderScenePreset(
        key="city_architectural",
        mode=OutfitRenderMode.MODEL,
        label_zh="城市建筑",
        short_desc_zh="现代建筑广场 · 柔和自然光",
        category="location",
        tone="mid",
        framing_style="vertical 3:4 full-body on-location editorial fashion lookbook photograph",
        env_prompt=(
            "Setting and lighting: clean modern urban architectural plaza beside a pale travertine and raw concrete "
            "facade with subtle glass reflections in soft background bokeh, crisp overcast morning daylight giving "
            "clean color accuracy and natural ground shadows."
        ),
        pose_or_layout_variants=(
            "Candid full-body walking stride along the architectural walkway, captured crisp head-to-toe with effortless garment drape and natural arm swing.",
            "Confident relaxed three-quarter standing pose slightly angled against the clean stone architectural lines, one hand lightly resting at pocket or bag strap.",
            "Natural off-center editorial stance paused mid-step on the stone paving, shoulders relaxed and full outfit silhouette clearly readable head-to-toe.",
        ),
        occasions=frozenset({"commute", "casual", "formal"}),
        seasons=frozenset({"spring", "autumn", "winter"}),
        styles=frozenset({"commute", "minimal", "neutral"}),
        materials=frozenset({"wool", "cotton", "cashmere", "blend", "leather"}),
        canvas_groups=frozenset({"pearl", "grid"}),
        featured_chip=True,
    ),
    RenderScenePreset(
        key="cafe_terrace",
        mode=OutfitRenderMode.MODEL,
        label_zh="暖阳街角",
        short_desc_zh="午后街角咖啡廊 · 温暖树影",
        category="location",
        tone="warm",
        framing_style="vertical 3:4 full-body lifestyle editorial street-style photograph",
        env_prompt=(
            "Setting and lighting: quiet sunlit Tokyo or European neighborhood street corner outside a minimalist "
            "warm stone-and-timber cafe facade, soft late-afternoon golden sunlight filtering through distant tree "
            "leaves onto the sidewalk, creamy shallow depth-of-field keeping the full outfit tack-sharp."
        ),
        pose_or_layout_variants=(
            "Relaxed natural standing pose turned slightly three-quarters toward warm afternoon light, soft effortless expression, full outfit and shoes clearly visible.",
            "Casual candid mid-walk step past the sunlit cafe corner with natural fabric flow and bag carried comfortably at the side.",
            "Easygoing lookbook stance lightly angled near a warm plaster corner wall with gentle weight shift on one leg, hands relaxed and unobstructed.",
        ),
        occasions=frozenset({"date", "casual", "vacation"}),
        seasons=frozenset({"spring", "autumn", "summer"}),
        styles=frozenset({"vintage", "sweet", "preppy", "elegant"}),
        materials=frozenset({"cotton", "knit", "linen", "wool", "suede", "silk"}),
        canvas_groups=frozenset({"blush", "matte", "grid"}),
        featured_chip=True,
    ),
    RenderScenePreset(
        key="concrete_gallery",
        mode=OutfitRenderMode.MODEL,
        label_zh="极简水泥棚",
        short_desc_zh="高级灰微水泥 · 雕塑感侧光",
        category="studio",
        tone="mid",
        framing_style="vertical 3:4 full-body editorial studio fashion lookbook photograph",
        env_prompt=(
            "Setting and lighting: contemporary architectural minimalist studio with raw light-gray textured "
            "micro-cement wall and seamless matte concrete floor, directional soft window light from one side "
            "sculpting subtle fabric depth and clean grounded shadows."
        ),
        pose_or_layout_variants=(
            "Poised high-fashion editorial three-quarter stance with relaxed shoulders and subtle turn to highlight garment cut and layering.",
            "Clean full-body lookbook pose standing slightly off-center with one foot lightly forward, relaxed arms and crisp silhouette from head to toe.",
            "Effortless architectural studio stance, natural unhurried posture with soft gaze and clean full-length framing.",
        ),
        occasions=frozenset({"commute", "casual", "formal"}),
        seasons=frozenset({"spring", "autumn", "winter"}),
        styles=frozenset({"minimal", "neutral", "street", "commute"}),
        materials=frozenset({"wool", "denim", "leather", "cotton", "cashmere"}),
        canvas_groups=frozenset({"grid", "matte"}),
        featured_chip=True,
    ),
    RenderScenePreset(
        key="moody_spotlight",
        mode=OutfitRenderMode.MODEL,
        label_zh="暗调射灯棚",
        short_desc_zh="深炭灰影棚 · 高级轮廓光",
        category="studio",
        tone="dark",
        framing_style="vertical 3:4 full-body high-fashion editorial studio photograph",
        env_prompt=(
            "Setting and lighting: refined dark charcoal matte studio cyclorama with sculpted overhead softbox key "
            "light and a subtle rim light that cleanly separates the silhouette and elevates fabric sheen and weave."
        ),
        pose_or_layout_variants=(
            "Confident high-fashion lookbook stance with subtle torso angle into the key light, clean full-body framing showing footwear and garment drape.",
            "Composed editorial standing pose with one shoulder slightly forward and relaxed hand near pocket, sharp silhouette against the moody backdrop.",
            "Dynamic subtle step-forward pose caught cleanly in studio light so hem movement and trouser break read sharply.",
        ),
        occasions=frozenset({"party", "formal", "casual"}),
        seasons=frozenset({"autumn", "winter"}),
        styles=frozenset({"street", "elegant", "neutral"}),
        materials=frozenset({"leather", "silk", "wool", "cashmere", "denim"}),
        canvas_groups=frozenset({"neon", "pearl", "matte"}),
        featured_chip=True,
    ),
    RenderScenePreset(
        key="street_industrial",
        mode=OutfitRenderMode.MODEL,
        label_zh="工业风街头",
        short_desc_zh="金属卷帘街巷 · 潮流街拍感",
        category="location",
        tone="mid",
        framing_style="vertical 3:4 full-body candid street-style fashion photograph",
        env_prompt=(
            "Setting and lighting: stylish urban side street with weathered brushed-metal shutters, raw concrete "
            "steps, and clean asphalt textures softly blurred in the background, crisp cool open-shade daylight "
            "in an authentic urban street atmosphere."
        ),
        pose_or_layout_variants=(
            "Authentic street-snap mid-stride pose captured sharply head-to-toe, relaxed posture with natural garment movement.",
            "Cool relaxed standing pose angled slightly off-center beside weathered metal and concrete textures, hands loosely relaxed.",
            "Effortless off-duty streetwear stance with one foot stepped subtly forward, natural glance toward camera and full footwear visibility.",
        ),
        occasions=frozenset({"casual", "sport", "party"}),
        seasons=frozenset({"spring", "autumn", "winter"}),
        styles=frozenset({"street", "outdoor", "sporty", "neutral"}),
        materials=frozenset({"denim", "leather", "nylon", "fleece", "cotton"}),
        canvas_groups=frozenset({"neon", "grid"}),
        featured_chip=True,
    ),
    RenderScenePreset(
        key="coastal_courtyard",
        mode=OutfitRenderMode.MODEL,
        label_zh="假日庭院",
        short_desc_zh="浅石日光庭院 · 轻盈度假感",
        category="location",
        tone="light",
        framing_style="vertical 3:4 full-body resort editorial fashion photograph",
        env_prompt=(
            "Setting and lighting: airy sunlit coastal courtyard with textured pale limestone wall, terracotta or "
            "light stone paving, and delicate dry botanical shadows in bright breezy natural daylight, relaxed "
            "sunlit resort atmosphere with subtle background softness."
        ),
        pose_or_layout_variants=(
            "Breezy relaxed full-body standing pose bathed in warm daylight, easy weight shift and natural flowing fabric movement.",
            "Candid slow-walk pose across the sunlit courtyard stones, head-to-toe framing with bag and shoes clearly visible.",
            "Unstudied sunlit three-quarter stance with relaxed posture and natural warmth, showing full silhouette cleanly.",
        ),
        occasions=frozenset({"vacation", "date", "casual"}),
        seasons=frozenset({"summer", "spring"}),
        styles=frozenset({"sweet", "minimal", "elegant"}),
        materials=frozenset({"linen", "cotton", "silk", "viscose"}),
        canvas_groups=frozenset({"blush", "pearl", "matte"}),
        featured_chip=True,
    ),
    RenderScenePreset(
        key="warm_daylight_loft",
        mode=OutfitRenderMode.MODEL,
        label_zh="暖光画廊",
        short_desc_zh="石灰墙与橡木地板 · 柔光窗影",
        category="studio",
        tone="light",
        framing_style="vertical 3:4 full-body sunlit interior editorial lookbook photograph",
        env_prompt=(
            "Setting and lighting: serene sunlit gallery loft with textured warm limewash plaster wall, pale oak "
            "flooring, and soft diagonal afternoon daylight diffused through sheer linen curtains."
        ),
        pose_or_layout_variants=(
            "Calm editorial standing pose angled softly toward the window light, natural relaxed shoulders and clear head-to-toe proportions.",
            "Quiet natural three-quarter stance on pale oak flooring with soft weight shift and relaxed arm placement.",
            "Unforced lookbook pose pausing gently mid-turn so fabric layering, sleeves, and footwear read crisply.",
        ),
        occasions=frozenset({"home", "date", "casual", "commute"}),
        seasons=frozenset({"spring", "autumn", "summer", "winter"}),
        styles=frozenset({"minimal", "sweet", "elegant", "vintage"}),
        materials=frozenset({"knit", "wool", "cashmere", "cotton", "linen"}),
        canvas_groups=frozenset({"blush", "matte"}),
        featured_chip=False,
    ),
    RenderScenePreset(
        key="urban_park_track",
        mode=OutfitRenderMode.MODEL,
        label_zh="活力运动场",
        short_desc_zh="现代露台步道 · 清爽晨光",
        category="location",
        tone="mid",
        framing_style="vertical 3:4 full-body active lifestyle editorial photograph",
        env_prompt=(
            "Setting and lighting: clean architectural rooftop promenade or minimalist urban park walkway with muted "
            "athletic stone paving and hints of soft out-of-focus greenery behind, fresh crisp morning sunlight."
        ),
        pose_or_layout_variants=(
            "Energetic natural full-body walking stride captured cleanly in morning light with sneakers and full outfit sharply visible.",
            "Relaxed athletic standing pose with confident upright posture and natural arm stance, full head-to-toe framing.",
            "Candid dynamic three-quarter stance paused on the open walkway, showcasing comfort and realistic fabric drape.",
        ),
        occasions=frozenset({"sport", "casual"}),
        seasons=frozenset({"spring", "summer", "autumn"}),
        styles=frozenset({"sporty", "outdoor"}),
        materials=frozenset({"nylon", "polyester", "cotton", "fleece"}),
        canvas_groups=frozenset({"grid"}),
        featured_chip=False,
    ),
    RenderScenePreset(
        key="evening_gallery",
        mode=OutfitRenderMode.MODEL,
        label_zh="暮色艺术馆",
        short_desc_zh="美术馆廊厅 · 温润建筑灯光",
        category="location",
        tone="dark",
        framing_style="vertical 3:4 full-body architectural evening editorial photograph",
        env_prompt=(
            "Setting and lighting: refined modern museum foyer or architectural colonnade at dusk with warm "
            "recessed architectural lighting, matte dark stone floor, and softly blurred depth creating a poised "
            "evening atmosphere."
        ),
        pose_or_layout_variants=(
            "Poised full-body architectural stance turned slightly three-quarters under warm gallery illumination, refined natural posture.",
            "Graceful candid full-length step across the dark stone foyer with clear garment drape and full shoe visibility.",
            "Composed editorial standing pose with subtle turn toward camera, highlighting tailoring and texture cleanly.",
        ),
        occasions=frozenset({"formal", "party", "date"}),
        seasons=frozenset({"autumn", "winter"}),
        styles=frozenset({"elegant", "minimal", "commute"}),
        materials=frozenset({"wool", "cashmere", "silk", "leather", "suede"}),
        canvas_groups=frozenset({"pearl", "blush", "matte"}),
        featured_chip=False,
    ),
)


FLATLAY_SCENE_PRESETS: tuple[RenderScenePreset, ...] = (
    RenderScenePreset(
        key="raw_concrete_slab",
        mode=OutfitRenderMode.FLATLAY,
        label_zh="质感微水泥",
        short_desc_zh="浅灰水泥台面 · 利落侧光",
        category="studio",
        tone="mid",
        framing_style="vertical 3:4 overhead architectural studio flat-lay photograph",
        env_prompt=(
            "Surface and lighting: raw matte light-gray architectural micro-cement slab with delicate organic "
            "trowel grain, crisp angled side daylight, and realistic grounded contact shadows under every piece."
        ),
        pose_or_layout_variants=(
            "Arrange all items cleanly in a wearable top-to-bottom spatial hierarchy (outerwear and top upper center, bottoms below, shoes at bottom, bag and accessories neatly balanced alongside) with crisp gallery margins.",
            "Compose a sleek editorial offset layout where outerwear gently overlaps one shoulder edge of the inner top, bottoms drape straight below, and shoes plus accessories counterbalance the right margin.",
            "Style a clean architectural flat-lay grid with subtle 2-3 degree natural tilts on shoes and accessories and soft realistic fabric folds.",
        ),
        occasions=frozenset({"commute", "casual", "formal"}),
        seasons=frozenset({"spring", "autumn", "winter"}),
        styles=frozenset({"minimal", "street", "neutral", "commute"}),
        materials=frozenset({"denim", "leather", "wool", "cotton", "nylon"}),
        canvas_groups=frozenset({"grid"}),
        featured_chip=True,
    ),
    RenderScenePreset(
        key="warm_oak_table",
        mode=OutfitRenderMode.FLATLAY,
        label_zh="日系原木桌",
        short_desc_zh="浅橡木纹理 · 暖阳窗影",
        category="lifestyle",
        tone="warm",
        framing_style="vertical 3:4 overhead lifestyle editorial flat-lay photograph",
        env_prompt=(
            "Surface and lighting: pale natural Japanese oak wood tabletop with fine matte timber grain, warm "
            "morning window sunlight casting soft diagonal leaf-filtered light and gentle natural contact shadows."
        ),
        pose_or_layout_variants=(
            "Arrange items in a relaxed wearable top-to-bottom outfit composition with soft organic sleeve folds and accessories tucked naturally along one side.",
            "Lay out the pieces with gentle magazine breathing room, outerwear slightly angled beside the inner top, bottoms cleanly folded-straight below, and shoes paired naturally at the lower edge.",
            "Create a warm tactile overhead layout with lifelike casual creases, balanced scale, and unhurried boutique curation.",
        ),
        occasions=frozenset({"casual", "date", "home", "vacation"}),
        seasons=frozenset({"spring", "autumn"}),
        styles=frozenset({"vintage", "preppy", "sweet", "minimal"}),
        materials=frozenset({"cotton", "knit", "linen", "wool", "suede"}),
        canvas_groups=frozenset({"blush", "grid", "matte"}),
        featured_chip=True,
    ),
    RenderScenePreset(
        key="terrazzo_daylight",
        mode=OutfitRenderMode.FLATLAY,
        label_zh="水磨石日光",
        short_desc_zh="细腻水磨石 · 明快自然光",
        category="lifestyle",
        tone="light",
        framing_style="vertical 3:4 overhead lifestyle editorial flat-lay photograph",
        env_prompt=(
            "Surface and lighting: fine-grain light ivory and cool pebble terrazzo stone surface bathed in bright, "
            "airy natural daylight from a side window with crisp clean contact shadows."
        ),
        pose_or_layout_variants=(
            "Compose a bright, breathable top-to-bottom outfit layout with generous negative space and crisp alignment across clothing, footwear, and accessories.",
            "Style a fresh editorial flat-lay with slight organic diagonal rhythm: top and outerwear paired cleanly above, bottoms below, shoes and bag balancing the opposite diagonal.",
            "Arrange every garment naturally with light airy folds and clean spacing so prints, textures, and color accents stay effortless and uncluttered.",
        ),
        occasions=frozenset({"vacation", "date", "casual", "commute"}),
        seasons=frozenset({"spring", "summer"}),
        styles=frozenset({"minimal", "sweet", "elegant"}),
        materials=frozenset({"linen", "silk", "cotton", "viscose"}),
        canvas_groups=frozenset({"pearl", "matte"}),
        featured_chip=True,
    ),
    RenderScenePreset(
        key="slate_dark_studio",
        mode=OutfitRenderMode.FLATLAY,
        label_zh="暗调岩板棚",
        short_desc_zh="深炭灰岩板 · 立体质感棚光",
        category="studio",
        tone="dark",
        framing_style="vertical 3:4 overhead high-fashion studio flat-lay photograph",
        env_prompt=(
            "Surface and lighting: deep matte charcoal natural slate stone studio table with subtle mineral grain, "
            "lit by sculpted overhead-side softbox light that brings crisp silhouette contrast and rich fabric depth."
        ),
        pose_or_layout_variants=(
            "Arrange the outfit in a sharp luxury-editorial vertical layout with structured drape, clean separation, and balanced accessory placement.",
            "Style a high-contrast lookbook flat-lay with subtle layered overlap between outerwear and inner top, crisp straight trouser lines, and neatly angled footwear.",
            "Compose a gallery-grade overhead grid with deliberate negative space and tactile natural folds that catch the directional studio light.",
        ),
        occasions=frozenset({"party", "formal", "casual"}),
        seasons=frozenset({"autumn", "winter"}),
        styles=frozenset({"street", "elegant", "neutral"}),
        materials=frozenset({"silk", "leather", "wool", "cashmere", "cotton"}),
        canvas_groups=frozenset({"neon", "pearl", "matte"}),
        featured_chip=True,
    ),
    RenderScenePreset(
        key="brushed_metal_desk",
        mode=OutfitRenderMode.FLATLAY,
        label_zh="拉丝金属台",
        short_desc_zh="哑光银灰金属 · 冷调工业棚",
        category="studio",
        tone="mid",
        framing_style="vertical 3:4 overhead industrial-editorial studio flat-lay photograph",
        env_prompt=(
            "Surface and lighting: satin-brushed anodized aluminum and cool silver industrial styling table with fine "
            "linear metallic grain, even diffused overhead studio light, and subtle crisp shadows."
        ),
        pose_or_layout_variants=(
            "Arrange items in a crisp technical-editorial wearable layout with clean vertical geometry and neatly aligned footwear and accessories.",
            "Compose a modern streetwear flat-lay with subtle dynamic angles on shoes and bag, natural sleeve folds, and clean edge spacing.",
            "Lay out all pieces in a sharp studio styling grid emphasizing hardware, stitching, and fabric construction with zero clutter.",
        ),
        occasions=frozenset({"sport", "casual", "party"}),
        seasons=frozenset({"spring", "summer", "autumn"}),
        styles=frozenset({"sporty", "street", "outdoor"}),
        materials=frozenset({"nylon", "polyester", "denim", "leather", "fleece"}),
        canvas_groups=frozenset({"pearl", "grid"}),
        featured_chip=True,
    ),
    RenderScenePreset(
        key="linen_editorial",
        mode=OutfitRenderMode.FLATLAY,
        label_zh="自然亚麻布",
        short_desc_zh="燕麦色亚麻织纹 · 柔光漫射",
        category="lifestyle",
        tone="warm",
        framing_style="vertical 3:4 overhead tactile editorial flat-lay photograph",
        env_prompt=(
            "Surface and lighting: flatly laid natural oatmeal-stone washed linen cloth surface with gentle tactile "
            "weave texture, bathed in soft diffused daylight from the side for calm organic shadows."
        ),
        pose_or_layout_variants=(
            "Arrange the outfit gently in a wearable top-to-bottom composition with soft relaxed fabric folds and understated accessory balance.",
            "Compose a calm artisanal editorial layout with airy margins, outerwear layered softly beside the top, and shoes resting neatly at the base.",
            "Style a tactile relaxed flat-lay showcasing soft knitwear and natural fabric drape without rigid creases.",
        ),
        occasions=frozenset({"home", "vacation", "date", "casual"}),
        seasons=frozenset({"spring", "summer", "autumn"}),
        styles=frozenset({"minimal", "vintage", "elegant", "sweet"}),
        materials=frozenset({"linen", "knit", "cashmere", "silk", "cotton", "wool"}),
        canvas_groups=frozenset({"blush", "matte"}),
        featured_chip=True,
    ),
    RenderScenePreset(
        key="magazine_paper_grid",
        mode=OutfitRenderMode.FLATLAY,
        label_zh="杂志纸面棚",
        short_desc_zh="重磅暖白纸面 · 经典杂志光",
        category="studio",
        tone="light",
        framing_style="vertical 3:4 overhead editorial studio flat-lay photograph",
        env_prompt=(
            "Surface and lighting: clean matte warm off-white heavy cotton editorial paper backdrop with gentle "
            "directional morning window light and crisp realistic contact shadows."
        ),
        pose_or_layout_variants=(
            "Arrange all pieces in a classic refined magazine top-to-bottom silhouette with neat visual balance between clothing, bag, shoes, and accessories.",
            "Compose a clean minimalist lookbook flat-lay with subtle natural garment folds and disciplined breathing room around every item.",
            "Style a crisp editorial curation with outerwear slightly offset over the inner top and accessories placed thoughtfully along one side.",
        ),
        occasions=frozenset({"commute", "formal", "casual"}),
        seasons=frozenset({"spring", "summer", "autumn", "winter"}),
        styles=frozenset({"minimal", "commute", "preppy"}),
        materials=frozenset({"cotton", "wool", "blend", "silk"}),
        canvas_groups=frozenset({"matte", "grid", "pearl"}),
        featured_chip=False,
    ),
    RenderScenePreset(
        key="travertine_warm",
        mode=OutfitRenderMode.FLATLAY,
        label_zh="暖调洞石台",
        short_desc_zh="哑光暖沙洞石 · 午后斜阳",
        category="lifestyle",
        tone="warm",
        framing_style="vertical 3:4 overhead architectural lifestyle flat-lay photograph",
        env_prompt=(
            "Surface and lighting: honed matte warm sand-beige travertine architectural stone slab with subtle "
            "natural mineral pores, illuminated by warm late-afternoon raking side light that highlights fabric texture."
        ),
        pose_or_layout_variants=(
            "Compose a refined luxury-editorial wearable layout with crisp proportions and balanced negative space across the warm stone surface.",
            "Arrange the outfit with an understated diagonal sweep, subtle overlap between outer layer and top, and accessories cleanly spaced.",
            "Style an elevated autumn/winter tactile flat-lay highlighting rich textile grain and soft natural folds.",
        ),
        occasions=frozenset({"formal", "date", "commute", "vacation"}),
        seasons=frozenset({"autumn", "winter", "spring"}),
        styles=frozenset({"elegant", "vintage", "minimal"}),
        materials=frozenset({"wool", "cashmere", "leather", "suede", "silk"}),
        canvas_groups=frozenset({"blush", "matte"}),
        featured_chip=False,
    ),
)

PRESETS_BY_MODE: dict[str, tuple[RenderScenePreset, ...]] = {
    OutfitRenderMode.MODEL: MODEL_SCENE_PRESETS,
    OutfitRenderMode.FLATLAY: FLATLAY_SCENE_PRESETS,
}

PRESET_INDEX: dict[tuple[str, str], RenderScenePreset] = {
    (preset.mode, preset.key): preset
    for presets in PRESETS_BY_MODE.values()
    for preset in presets
}


def sanitize_scene_hint(scene_hint: str | None, max_len: int = 80) -> str:
    return re.sub(r"[\r\n\t\x00-\x1f\x7f]+", " ", (scene_hint or "")).strip()[:max_len]


def get_scene_preset(mode: str, key: str | None) -> RenderScenePreset | None:
    if not key:
        return None
    norm_mode = str(mode).strip().lower()
    norm_key = str(key).strip().lower()
    if not norm_key or norm_key == "auto":
        return None
    return PRESET_INDEX.get((norm_mode, norm_key))


def list_featured_presets(mode: str) -> list[dict]:
    norm_mode = str(mode).strip().lower()
    presets = PRESETS_BY_MODE.get(norm_mode, ())
    return [
        {
            "key": p.key,
            "label_zh": p.label_zh,
            "short_desc_zh": p.short_desc_zh,
            "category": p.category,
            "tone": p.tone,
        }
        for p in presets
        if p.featured_chip
    ]


def format_render_scene_label(
    mode: str,
    scene_preset: str | None,
    scene_hint: str | None,
) -> str | None:
    preset = get_scene_preset(mode, scene_preset)
    clean_hint = sanitize_scene_hint(scene_hint, max_len=36)
    if preset and clean_hint:
        short_hint = clean_hint if len(clean_hint) <= 18 else clean_hint[:17] + "…"
        return f"{preset.label_zh} · {short_hint}"
    if preset:
        return preset.label_zh
    if clean_hint:
        return clean_hint if len(clean_hint) <= 24 else clean_hint[:23] + "…"
    return None


def analyze_garment_palette(items: list | None) -> GarmentPalette:
    if not items:
        return GarmentPalette(
            light_ratio=0.0,
            dark_ratio=0.0,
            busy_pattern=False,
            materials=(),
            item_occasions=frozenset(),
            item_seasons=frozenset(),
            inferred_styles=frozenset(),
            avg_warmth=None,
        )

    main_colors: list[str] = []
    all_colors: list[str] = []
    materials: list[str] = []
    item_occasions: set[str] = set()
    item_seasons: set[str] = set()
    inferred_styles: set[str] = set()
    warmths: list[int] = []

    for it in items:
        cat_id = getattr(it, "category_id", None) if not isinstance(it, dict) else it.get("category_id")
        cat = CATEGORY_BY_ID.get(cat_id) if cat_id is not None else None
        slot = cat.slot if cat else (it.get("slot") if isinstance(it, dict) else None) or Slot.TOP

        pc = getattr(it, "primary_color", None) if not isinstance(it, dict) else it.get("primary_color")
        sc = getattr(it, "secondary_color", None) if not isinstance(it, dict) else it.get("secondary_color")
        if pc:
            pc_s = str(pc).strip().lower()
            all_colors.append(pc_s)
            if slot in MAIN_GARMENT_SLOTS:
                main_colors.append(pc_s)
        if sc:
            all_colors.append(str(sc).strip().lower())

        mat = getattr(it, "material", None) if not isinstance(it, dict) else it.get("material")
        if mat:
            materials.append(str(mat).strip().lower())

        occs = getattr(it, "occasions", None) if not isinstance(it, dict) else it.get("occasions")
        for o in occs or ():
            if o:
                item_occasions.add(str(o).strip().lower())

        seas = getattr(it, "seasons", None) if not isinstance(it, dict) else it.get("seasons")
        for s in seas or ():
            if s:
                item_seasons.add(str(s).strip().lower())

        warmth = getattr(it, "warmth_level", None) if not isinstance(it, dict) else it.get("warmth_level")
        if isinstance(warmth, int):
            warmths.append(warmth)

        tags = getattr(it, "tags", None) if not isinstance(it, dict) else it.get("tags")
        for tag in tags or ():
            name = getattr(tag, "name", None) if not isinstance(tag, dict) else tag.get("name")
            if name is None and isinstance(tag, str):
                name = tag
            if name and name in TAG_TO_STYLE:
                inferred_styles.add(TAG_TO_STYLE[name])

    color_basis = main_colors or all_colors
    denom = max(1, len(color_basis))
    light_ratio = sum(1 for c in color_basis if c in LIGHT_GARMENT_COLORS) / denom
    dark_ratio = sum(1 for c in color_basis if c in DARK_GARMENT_COLORS) / denom

    pattern_hits = sum(1 for c in all_colors if c in PATTERN_KEYS)
    chromatic_distinct = len({c for c in all_colors if c not in NEUTRAL_KEYS and c not in PATTERN_KEYS})
    busy_pattern = pattern_hits >= 1 or chromatic_distinct >= 3

    avg_warmth = (sum(warmths) / len(warmths)) if warmths else None
    return GarmentPalette(
        light_ratio=light_ratio,
        dark_ratio=dark_ratio,
        busy_pattern=busy_pattern,
        materials=tuple(materials),
        item_occasions=frozenset(item_occasions),
        item_seasons=frozenset(item_seasons),
        inferred_styles=frozenset(inferred_styles),
        avg_warmth=avg_warmth,
    )


def _deterministic_index(seed: str, salt: str, length: int) -> int:
    if length <= 1:
        return 0
    digest = hashlib.sha256(f"{seed}:{salt}".encode()).digest()
    return int.from_bytes(digest[:8], "big") % length


def select_portrait_pose(variation_seed: str | None = None) -> str:
    seed = str(variation_seed or "portrait:default")
    return PORTRAIT_MODEL_POSES[_deterministic_index(seed, "portrait_pose", len(PORTRAIT_MODEL_POSES))]


def portrait_framing_style(preset: RenderScenePreset | None) -> str:
    if preset and preset.category == "studio":
        return "vertical 3:4 authentic full-body real-person studio photograph"
    if preset and preset.category == "location":
        return "vertical 3:4 authentic full-body real-person on-location photograph"
    return "vertical 3:4 authentic full-body real-person photograph"


def select_render_scene(
    *,
    mode: str,
    occasions: list[str] | None = None,
    seasons: list[str] | None = None,
    items: list | None = None,
    style_tags: list[str] | None = None,
    canvas_background: str | None = None,
    scene_preset: str | None = None,
    scene_hint: str | None = None,
    recent_scene_keys: list[str] | None = None,
    variation_seed: str | None = None,
) -> ResolvedRenderScene:
    norm_mode = OutfitRenderMode.MODEL if str(mode).strip().lower() == OutfitRenderMode.MODEL else OutfitRenderMode.FLATLAY
    seed = str(variation_seed or f"{norm_mode}:default")
    clean_hint = sanitize_scene_hint(scene_hint)
    palette = analyze_garment_palette(items)

    # 1. Explicit user-selected preset
    explicit = get_scene_preset(norm_mode, scene_preset)
    if explicit is not None:
        pose = explicit.pose_or_layout_variants[
            _deterministic_index(seed, f"pose:{explicit.key}", len(explicit.pose_or_layout_variants))
        ]
        needs_rim = explicit.tone == "dark" and palette.dark_ratio >= 0.5
        return ResolvedRenderScene(
            preset=explicit,
            pose_or_layout=pose,
            is_auto=False,
            needs_dark_rim_light=needs_rim,
        )

    # 2. Custom free-text scene_hint only -> let user scene lead without forced studio framing
    if clean_hint:
        pool = GENERAL_MODEL_POSES if norm_mode == OutfitRenderMode.MODEL else GENERAL_FLATLAY_LAYOUTS
        pose = pool[_deterministic_index(seed, f"custom:{clean_hint}", len(pool))]
        return ResolvedRenderScene(
            preset=None,
            pose_or_layout=pose,
            is_auto=False,
            needs_dark_rim_light=False,
        )

    # 3. Auto smart-matching across the curated hybrid scene library
    candidates = PRESETS_BY_MODE[norm_mode]
    outfit_occs = {str(o).strip().lower() for o in (occasions or ()) if o}
    outfit_seasons = {str(s).strip().lower() for s in (seasons or ()) if s}
    effective_seasons = outfit_seasons | set(palette.item_seasons)
    if not effective_seasons and palette.avg_warmth is not None:
        if palette.avg_warmth >= 3.8:
            effective_seasons.add("winter")
        elif palette.avg_warmth <= 1.6:
            effective_seasons.add("summer")
        else:
            effective_seasons.update({"spring", "autumn"})

    # Keep flatlay independent of user personal profile style_tags
    effective_styles = set(palette.inferred_styles)
    if norm_mode == OutfitRenderMode.MODEL and style_tags:
        effective_styles.update(str(s).strip().lower() for s in style_tags if s)

    mat_counts = Counter(palette.materials)
    canvas_group = None
    if canvas_background:
        resolved_bg = resolve_canvas_background(canvas_background)
        canvas_group = CANVAS_BACKGROUND_SPECS[resolved_bg][2]

    recent_list = [str(k).strip().lower() for k in (recent_scene_keys or ()) if k]
    recent_penalties: dict[str, float] = {}
    decay = (8.0, 4.5, 2.0, 1.0, 0.5)
    for idx, key in enumerate(recent_list[: len(decay)]):
        recent_penalties[key] = max(recent_penalties.get(key, 0.0), decay[idx])

    scored: list[tuple[float, RenderScenePreset]] = []
    for preset in candidates:
        score = 1.0
        # Occasion match (outfit occasions weighted stronger than individual item occasions)
        score += 2.2 * len(outfit_occs & preset.occasions)
        score += 0.7 * len((palette.item_occasions - outfit_occs) & preset.occasions)
        # Season match
        score += 1.4 * len(effective_seasons & preset.seasons)
        # Style match
        score += 1.6 * len(effective_styles & preset.styles)
        # Material match (capped)
        mat_hits = sum(1 for m in mat_counts if m in preset.materials)
        score += min(1.8, 0.9 * mat_hits)
        # Subtle canvas backdrop tie-in
        if canvas_group and canvas_group in preset.canvas_groups:
            score += 0.7

        # Color contrast guard (防顺色)
        if palette.dark_ratio >= 0.6:
            if preset.tone == "dark":
                score -= 3.0
            elif preset.tone in ("light", "mid", "warm"):
                score += 1.2
        elif palette.light_ratio >= 0.6:
            if preset.tone == "light":
                score -= 2.5
            elif preset.tone in ("dark", "mid", "warm"):
                score += 1.2

        # Busy prints or multi-color looks shine on cleaner studio backdrops
        if palette.busy_pattern and preset.category == "studio":
            score += 1.4

        # Anti-repetition penalty for same outfit retries
        score -= recent_penalties.get(preset.key, 0.0)
        scored.append((score, preset))

    scored.sort(key=lambda pair: (-pair[0], pair[1].key))
    best_score = scored[0][0]
    top_band = [p for s, p in scored if best_score - s <= 1.2][:3]
    chosen = top_band[_deterministic_index(seed, "scene", len(top_band))]
    pose = chosen.pose_or_layout_variants[
        _deterministic_index(seed, f"pose:{chosen.key}", len(chosen.pose_or_layout_variants))
    ]
    needs_rim = chosen.tone == "dark" and palette.dark_ratio >= 0.5
    return ResolvedRenderScene(
        preset=chosen,
        pose_or_layout=pose,
        is_auto=True,
        needs_dark_rim_light=needs_rim,
    )
