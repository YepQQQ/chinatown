export const PLAYER_COLORS = ["red", "blue", "cyan", "gold", "purple", "orange", "magenta", "teal"];

export const PLAYER_AVATARS = [
  { id: "a1", name: "婉儿", description: "旗袍姐姐", dialect: "粤语", portrait: "/assets/ac_v1/avatars/a1.webp" },
  { id: "a2", name: "秀英", description: "贝雷帽眼镜", dialect: "台湾腔", portrait: "/assets/ac_v1/avatars/a2.webp" },
  { id: "a3", name: "阿明", description: "卷发青年", dialect: "港粤", portrait: "/assets/ac_v1/avatars/a3.webp" },
  { id: "a4", name: "小林", description: "点心少年", dialect: "闽台", portrait: "/assets/ac_v1/avatars/a4.webp" },
  { id: "a5", name: "老陈", description: "唐装师傅", dialect: "京味", portrait: "/assets/ac_v1/avatars/a5.webp" },
  { id: "a6", name: "铃铛", description: "双髻姑娘", dialect: "东北话", portrait: "/assets/ac_v1/avatars/a6.webp" },
  { id: "a7", name: "耀祖", description: "墨镜潮男", dialect: "川渝", portrait: "/assets/ac_v1/avatars/a7.webp" },
  { id: "a8", name: "福宝", description: "福气熊猫", dialect: "陕西话", portrait: "/assets/ac_v1/avatars/a8.webp" },
];

export const AVATAR_BY_ID = Object.fromEntries(PLAYER_AVATARS.map((avatar) => [avatar.id, avatar]));

export const DIALECT_REACTIONS = {
  a1: {
    "more-cash": "加多啲钱啦！",
    deal: "好嘞，爽快成交！",
    thinking: "等我谂一谂先…",
    "no-sell": "呢块地唔卖㗎！",
    "lets-talk": "过嚟倾下计呀？",
    nice: "哇，摆得好靓呀！",
  },
  a2: {
    "more-cash": "再加一点钱啦，拜托！",
    deal: "没问题，爽快成交啰！",
    thinking: "等一下，让我考虑一下喔",
    "no-sell": "这块地不卖啦！",
    "lets-talk": "要不要来聊一下呀？",
    nice: "哇，这个布局很赞耶！",
  },
  a3: {
    "more-cash": "加多两蚊啦，老友！",
    deal: "冇问题，即刻成交！",
    thinking: "等等先，等我计下数",
    "no-sell": "呢块地留返自己用，唔卖！",
    "lets-talk": "得闲过嚟倾两句呀？",
    nice: "正呀，呢铺摆得好劲！",
  },
  a4: {
    "more-cash": "老板，再多加一点钱嘛！",
    deal: "好耶，痛快成交！",
    thinking: "嗯…让我想一下喔",
    "no-sell": "这块地我要开大店，不卖啦！",
    "lets-talk": "嘿，要不要来谈一笔？",
    nice: "太强了吧，这布局真漂亮！",
  },
  a5: {
    "more-cash": "劳驾，您再添点儿钱呐！",
    deal: "痛快！今儿这买卖成了！",
    thinking: "别急，容老朽琢磨琢磨",
    "no-sell": "这块地儿不往外撒，不卖！",
    "lets-talk": "有空咱爷俩唠两句？",
    nice: "地道！您这手布局讲究！",
  },
  a6: {
    "more-cash": "哎呀妈呀，再加点儿钱呗！",
    deal: "妥妥的，痛快成交！",
    thinking: "先别催，容我寻思寻思",
    "no-sell": "这地可不能卖，留着盖大店呢！",
    "lets-talk": "咋地，咱俩唠唠呗？",
    nice: "哎哟，你这布局真带劲！",
  },
  a7: {
    "more-cash": "莫抠搜嘛，再加点儿钱撒！",
    deal: "巴适得很，爽快成交！",
    thinking: "莫慌嘛，让我盘算哈",
    "no-sell": "这块地不卖哈，莫打主意咯！",
    "lets-talk": "兄弟，过来摆哈龙门阵嘛？",
    nice: "要得！这布局巴适惨咯！",
  },
  a8: {
    "more-cash": "伙计，再多给点儿钱嘛！",
    deal: "嘹咋咧，爽快成交！",
    thinking: "莫急嘛，让我再想想",
    "no-sell": "这块地不卖，攒着开大铺子呢！",
    "lets-talk": "来嘛，咱俩商量商量？",
    nice: "美得很！这布局太地道咧！",
  },
};

export function getDialectReactionText(avatarId, reactionId, fallback = "") {
  return DIALECT_REACTIONS[avatarId]?.[reactionId] || fallback;
}

export const PLAYER_PALETTE = {
  red: {
    label: "珊瑚红",
    hex: "#E85D52",
    soft: "rgba(232, 111, 99, 0.36)",
    border: "#C94338",
    text: "#98271E",
    portrait: PLAYER_AVATARS[0].portrait,
    pawn: "/assets/ac/props/pawn_red.webp",
  },
  blue: {
    label: "晴空蓝",
    hex: "#3F84E5",
    soft: "rgba(88, 146, 229, 0.34)",
    border: "#2D68BF",
    text: "#1E4B94",
    portrait: PLAYER_AVATARS[1].portrait,
    pawn: "/assets/ac/props/pawn_blue.webp",
  },
  cyan: {
    label: "薄荷青",
    hex: "#2BAE82",
    soft: "rgba(69, 185, 148, 0.34)",
    border: "#1C8A64",
    text: "#136448",
    portrait: PLAYER_AVATARS[2].portrait,
    pawn: "/assets/ac/props/pawn_jade.webp",
  },
  gold: {
    label: "琥珀金",
    hex: "#EDA008",
    soft: "rgba(237, 160, 8, 0.36)",
    border: "#A96706",
    text: "#794702",
    portrait: PLAYER_AVATARS[3].portrait,
    pawn: "/assets/ac/props/pawn_gold.webp",
  },
  purple: {
    label: "紫罗兰",
    hex: "#934BE6",
    soft: "rgba(147, 75, 230, 0.34)",
    border: "#7433BE",
    text: "#57268F",
    portrait: PLAYER_AVATARS[4].portrait,
  },
  orange: {
    label: "活力橙",
    hex: "#F26C1D",
    soft: "rgba(242, 108, 29, 0.34)",
    border: "#BF4D0F",
    text: "#8A380D",
    portrait: PLAYER_AVATARS[5].portrait,
  },
  magenta: {
    label: "樱桃粉",
    hex: "#E63B8A",
    soft: "rgba(230, 59, 138, 0.34)",
    border: "#B52A69",
    text: "#8E2052",
    portrait: PLAYER_AVATARS[6].portrait,
  },
  teal: {
    label: "孔雀青",
    hex: "#129CB8",
    soft: "rgba(18, 156, 184, 0.34)",
    border: "#0B788F",
    text: "#09586B",
    portrait: PLAYER_AVATARS[7].portrait,
  },
};

export const FALLBACK_NAMES = [
  "陈志明",
  "林美莲",
  "黄国强",
  "周秀英",
  "阿明",
  "小林",
  "阿青",
  "老陈",
];

export const INITIAL_CASH = 5;
export const MAX_ROUNDS = 6;
export const TRADE_CASH_LIMIT = 200;

export const BUILDING_CARD_RULES = {
  3: [
    { deal: 7, keep: 5 },
    { deal: 6, keep: 4 },
    { deal: 6, keep: 4 },
    { deal: 6, keep: 4 },
    { deal: 6, keep: 4 },
    { deal: 6, keep: 4 },
  ],
  4: [
    { deal: 6, keep: 4 },
    { deal: 5, keep: 3 },
    { deal: 5, keep: 3 },
    { deal: 5, keep: 3 },
    { deal: 5, keep: 3 },
    { deal: 5, keep: 3 },
  ],
};

export const SHOP_TILE_RULES = {
  3: [6, 4, 4, 4, 4, 4],
  4: [4, 3, 3, 3, 3, 3],
};

export const INCOME_TABLE = {
  incomplete: { 1: 1, 2: 2, 3: 4, 4: 6, 5: 8 },
  complete: { 3: 5, 4: 8, 5: 11, 6: 14 },
};

export const SHOP_TYPES = [
  { id: "tea", name: "茶馆", mark: "茶", size: 3, accent: "#2CA67A", image: "/assets/ac_v1/shops/tea.webp", landmark: "/assets/ac_v1/landmarks/greenhouse.webp" },
  { id: "photo", name: "照相馆", mark: "照", size: 3, accent: "#398EA3", image: "/assets/ac_v1/shops/photo.webp", landmark: "/assets/ac_v1/landmarks/guildhall.webp" },
  { id: "seafood", name: "海鲜店", mark: "鲜", size: 3, accent: "#E26652", image: "/assets/ac_v1/shops/seafood.webp", landmark: "/assets/ac_v1/landmarks/pagoda.webp" },
  { id: "clothing", name: "服装店", mark: "服", size: 4, accent: "#C95A82", image: "/assets/ac_v1/shops/clothing.webp", landmark: "/assets/ac_v1/landmarks/landmark_clothing.webp" },
  { id: "florist", name: "花店", mark: "花", size: 4, accent: "#E06D9E", image: "/assets/ac_v1/shops/florist.webp", landmark: "/assets/ac_v1/landmarks/landmark_florist.webp" },
  { id: "jewelry", name: "珠宝店", mark: "宝", size: 4, accent: "#4582DF", image: "/assets/ac_v1/shops/jewelry.webp", landmark: "/assets/ac_v1/landmarks/landmark_jewelry.webp" },
  { id: "laundry", name: "洗衣店", mark: "洗", size: 5, accent: "#4D92D6", image: "/assets/ac_v1/shops/laundry.webp", landmark: "/assets/ac_v1/landmarks/landmark_laundry.webp" },
  { id: "pawn", name: "当铺", mark: "当", size: 5, accent: "#D48836", image: "/assets/ac_v1/shops/pawn.webp", landmark: "/assets/ac_v1/landmarks/landmark_pawn.webp" },
  { id: "dimsum", name: "点心店", mark: "点", size: 5, accent: "#E69B2E", image: "/assets/ac_v1/shops/dimsum.webp", landmark: "/assets/ac_v1/landmarks/landmark_dimsum.webp" },
  { id: "antique", name: "古董店", mark: "古", size: 6, accent: "#9B64BA", image: "/assets/ac_v1/shops/antique.webp", landmark: "/assets/ac_v1/landmarks/landmark_antique.webp" },
  { id: "factory", name: "工厂", mark: "工", size: 6, accent: "#BA6B4D", image: "/assets/ac_v1/shops/factory.webp", landmark: "/assets/ac_v1/landmarks/landmark_factory.webp" },
  { id: "restaurant", name: "饭店", mark: "饭", size: 6, accent: "#E05444", image: "/assets/ac_v1/shops/restaurant.webp", landmark: "/assets/ac_v1/landmarks/landmark_restaurant.webp" },
];

export const SHOP_BY_ID = Object.fromEntries(SHOP_TYPES.map((shop) => [shop.id, shop]));

/**
 * 6 authentic Chinatown districts arranged in a spacious 3x2 street grid (no Bank).
 * Column counts align cleanly top-to-bottom: (4 | 3 | 4) = 11 cols on both rows.
 * Internal lot grids match the exact orthogonal adjacency of the classic 85-lot board.
 */
export const DISTRICTS = [
  {
    id: 1,
    name: "勿街西区",
    enName: "WEST MOTT",
    tone: "terracotta",
    cols: 4,
    rows: 5,
    grid: [
      [null, 1, 2, null],
      [null, 3, 4, 5],
      [6, 7, 8, 9],
      [10, 11, 12, null],
      [13, 14, 15, null],
    ],
  },
  {
    id: 2,
    name: "茶香中街",
    enName: "MID PELL",
    tone: "sage",
    cols: 3,
    rows: 5,
    grid: [
      [16, 17, 18],
      [19, 20, 21],
      [22, 23, null],
      [24, 25, null],
      [26, 27, null],
    ],
  },
  {
    id: 3,
    name: "坚尼东区",
    enName: "EAST CANAL",
    tone: "slate",
    cols: 4,
    rows: 5,
    grid: [
      [28, 29, 30, null],
      [31, 32, 33, null],
      [34, 35, 36, null],
      [null, 37, 38, 39],
      [null, 40, 41, 42],
    ],
  },
  {
    id: 4,
    name: "包厘南坊",
    enName: "BOWERY SOUTH",
    tone: "ochre",
    cols: 4,
    rows: 5,
    grid: [
      [43, 44, 45, 46],
      [47, 48, 49, 50],
      [51, 52, 53, 54],
      [null, null, 55, 56],
      [null, null, 57, 58],
    ],
  },
  {
    id: 5,
    name: "宰也酒巷",
    enName: "DOYERS LANE",
    tone: "plum",
    cols: 3,
    rows: 5,
    grid: [
      [59, 60, null],
      [61, 62, null],
      [63, 64, 65],
      [66, 67, 68],
      [null, 69, 70],
    ],
  },
  {
    id: 6,
    name: "百老汇角",
    enName: "EAST BROADWAY",
    tone: "sandstone",
    cols: 4,
    rows: 5,
    grid: [
      [71, 72, 73, 74],
      [75, 76, 77, 78],
      [79, 80, 81, 82],
      [83, 84, 85, null],
      [null, null, null, null],
    ],
  },
];

export const LOTS = [];
export const LOTS_BY_ID = new Map();
export const LOT_NEIGHBORS = new Map();
export const LOT_DIRECTIONAL_NEIGHBORS = new Map();

for (const district of DISTRICTS) {
  district.grid.forEach((rowCells, rowIndex) => {
    rowCells.forEach((lotId, colIndex) => {
      if (!lotId) return;
      const entry = {
        id: lotId,
        districtId: district.id,
        districtName: district.name,
        districtTone: district.tone,
        row: rowIndex,
        col: colIndex,
      };
      LOTS.push(entry);
      LOTS_BY_ID.set(lotId, entry);

      const dirMap = {
        top: district.grid[rowIndex - 1]?.[colIndex] || null,
        right: district.grid[rowIndex]?.[colIndex + 1] || null,
        bottom: district.grid[rowIndex + 1]?.[colIndex] || null,
        left: district.grid[rowIndex]?.[colIndex - 1] || null,
      };
      LOT_DIRECTIONAL_NEIGHBORS.set(lotId, dirMap);
      LOT_NEIGHBORS.set(
        lotId,
        Object.values(dirMap).filter(Boolean).sort((a, b) => a - b),
      );
    });
  });
}

LOTS.sort((a, b) => a.id - b.id);
