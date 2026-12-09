// 标题归一化与匹配规则（scrape.mjs 共用）：纯字符串函数，不读写网络、文件和时钟。
// 规则说明见 CLAUDE.md「Title Matching」。

export function safeText(value, maxLength = 2000) {
  if (typeof value !== 'string' && typeof value !== 'number') return '';
  const text = String(value).toWellFormed().replace(/[\u0000-\u001F\u007F]/gu, ' ').trim();
  const clipped = text.slice(0, maxLength);
  // UTF-16 limits must not split a supplementary character into an invalid URI.
  return /[\uD800-\uDBFF]$/u.test(clipped) ? clipped.slice(0, -1) : clipped;
}

// 纯函数,且在 titleMatches/findLiveTitleMatch 中被成千上万次以相同标题调用,
// 故按原始标题记忆化,避免重复执行多次 Unicode 正则。
const _normalizeTitleCache = new Map();

export function normalizeTitle(title = '') {
  title = safeText(title, 300);
  const cached = _normalizeTitleCache.get(title);
  if (cached !== undefined) return cached;
  const result = title
    .toLowerCase()
    .replace(/[^\p{Script=Han}\p{Letter}\p{Number}]/gu, '')
    .replace(/20\d{2}$/u, '')
    .trim();
  _normalizeTitleCache.set(title, result);
  return result;
}

export const TITLE_ALIAS_MAP = {
  '解不开的我们': ['解不開的我們', '扭曲的领带', '扭曲的領帶', 'Twisted Tie', '비틀린 넥타이'],
  // 同一部剧：来源译名《最后一桌》，TMDB 中文名《最后的餐桌》（316702，维基《最後一桌》）。
  '最后一桌': ['最後一桌', '最后的餐桌', '最後的餐桌', 'The Last Table'],
  '最后一排的男孩': ['Notes from the Last Row'],
  '大叔再出招': ['Fifties Professionals', '오십프로', '五十专家', '五十專家'],
  '背着善宰跑': ['背着善在跑吧', '背着善宰跑吧', 'Lovely Runner'],
  '忙忙碌碌寻宝藏': ['忙忙碌碌寻宝藏·双人成行季', 'Crazy Treasure Hunt'],
  '我们的宿舍': ['我们的宿舍·归心季'],
  '金秘书为何那样': ['金秘书为什么那样', '金秘书为何这样'],
  '酒鬼都市男女': ['酒鬼都市女人们', '酒鬼都市女人们第1季', 'Work Later Drink Now'],
  '奇怪的律师禹英禑': ['非常律师禹英', 'Extraordinary Attorney Woo'],
  '非常律师禹英禑': ['奇怪的律师禹英', 'Extraordinary Attorney Woo'],
  '信号': ['Signal信号', '시그널'],
  '文森佐': ['黑道律师文森佐', 'Vincenzo'],
  '机智的监狱生活': ['机智牢房生活', 'Prison Playbook'],
  '奔跑吧兄弟': ['Running Man China', 'Keep Running China'],
  '金星脱口秀': ['金星秀', 'The Jin Xing Show'],
  '综艺大热门': ['綜藝大熱門', 'Hot Door Night'],
  '披荆斩棘的哥哥': ['披荆斩棘', 'Call Me by Fire'],
  'BTS综艺年代记': ['BTS Variety Chronicle'],
  '新进职员姜会长': ['新进社员姜会长', 'The New Employee Chairman Kang'],
  '菜鸟炊事兵': ['菜鸟伙房兵', 'The Legend of Kitchen Soldier'],
  '好，我们离婚吧': ['好吧离婚吧', '好吧，离婚吧', 'OK! Let\'s Get Divorced', 'Yeah, Let\'s Get a Divorce', '그래, 이혼하자'],
  '暑假': ['夏日假期', '여름방학', 'Summer Vacation'],
};

// 将别名组反向索引,这样用户输入的俗称、英文名和数据源正式名都能互相匹配。
// 仅在初始化时构建,避免 titleMatches 高频调用时反复遍历整个别名表。
export const TITLE_ALIAS_GROUPS = new Map();
for (const [canonical, aliases] of Object.entries(TITLE_ALIAS_MAP)) {
  const group = [...new Set([canonical, ...aliases])];
  for (const title of group) TITLE_ALIAS_GROUPS.set(normalizeTitle(title), group);
}

export function titleCandidates(title = '') {
  title = safeText(title, 200);
  const group = TITLE_ALIAS_GROUPS.get(normalizeTitle(title));
  return [...new Set([title, ...(group || TITLE_ALIAS_MAP[title] || [])])].filter(Boolean);
}

export function areExplicitTitleAliases(a = '', b = '') {
  const na = normalizeTitle(a);
  const nb = normalizeTitle(b);
  if (!na || !nb || na === nb) return false;
  const group = TITLE_ALIAS_GROUPS.get(na);
  return !!group?.some(candidate => normalizeTitle(candidate) === nb);
}

export function editDistance(a, b) {
  const aa = [...a];
  const bb = [...b];
  const dp = Array.from({ length: aa.length + 1 }, () => Array(bb.length + 1).fill(0));
  for (let i = 0; i <= aa.length; i++) dp[i][0] = i;
  for (let j = 0; j <= bb.length; j++) dp[0][j] = j;
  for (let i = 1; i <= aa.length; i++) {
    for (let j = 1; j <= bb.length; j++) {
      const cost = aa[i - 1] === bb[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
    }
  }
  return dp[aa.length][bb.length];
}

export function titleMatches(a, b) {
  const aSeason = seasonKey(a);
  const bSeason = seasonKey(b);
  if (aSeason && bSeason) {
    return aSeason === bSeason && titleMatches(stripSeasonSuffix(a), stripSeasonSuffix(b));
  }
  if (normalizedTitleMatches(a, b)) return true;
  // 别名本身也可能带季号（如“酒鬼都市女人们第1季”），候选之间同样不能靠编辑距离跨季合并。
  return titleCandidates(a).some(ta => titleCandidates(b).some(tb =>
    haveCompatibleTitleSeasons(ta, tb) && normalizedTitleMatches(ta, tb)));
}

export function normalizedTitleMatches(a, b) {
  const na = normalizeTitle(a);
  const nb = normalizeTitle(b);
  if (!na || !nb) return false;
  if (na === nb) return true;
  const minLen = Math.min(na.length, nb.length);
  const maxLen = Math.max(na.length, nb.length);
  if (minLen >= 6 && maxLen - minLen <= 1 && editDistance(na, nb) <= 1) return true;
  return false;
}

// 来源标题可以省略季号，但两边明确给出的不同季号不能靠编辑距离合并。
// 保持此校验位于来源接纳入口，TMDB 仍可先匹配基系列再查指定 season。
export function haveCompatibleTitleSeasons(a, b) {
  const aSeason = seasonKey(a);
  const bSeason = seasonKey(b);
  return !aSeason || !bSeason || aSeason === bSeason;
}

export const SEASON_NUMERAL_MAP = {
  '一': 1, '二': 2, '三': 3, '四': 4, '五': 5,
  '六': 6, '七': 7, '八': 8, '九': 9, '十': 10,
};

export function normalizeSeasonNumber(value = '') {
  if (/^\d+$/u.test(value)) return String(parseInt(value, 10));
  if (value === '十') return '10';
  if (value.startsWith('十')) return String(10 + (SEASON_NUMERAL_MAP[value.slice(1)] || 0));
  if (value.endsWith('十')) return String((SEASON_NUMERAL_MAP[value.slice(0, -1)] || 1) * 10);
  if (value.includes('十')) {
    const [tens, ones] = value.split('十');
    return String((SEASON_NUMERAL_MAP[tens] || 1) * 10 + (SEASON_NUMERAL_MAP[ones] || 0));
  }
  return SEASON_NUMERAL_MAP[value] ? String(SEASON_NUMERAL_MAP[value]) : value;
}

export function seasonKey(title = '') {
  const text = safeText(title, 300).trim();
  if (!text) return '';

  const toSeasonKey = value => {
    const normalized = normalizeSeasonNumber(value);
    return /^[1-9]\d*$/u.test(normalized) ? `第${normalized}季` : '';
  };
  const chinese = text.match(/第\s*([一二三四五六七八九十\d]+)\s*季\s*$/u);
  if (chinese) return toSeasonKey(chinese[1]);

  const latin = text.match(/(?:Season|S)\s*(\d{1,2})\s*$/iu);
  if (latin) return toSeasonKey(latin[1]);

  // 中文标题常把季号直接贴在末尾(如“杀人者的购物中心2”)。
  // 只识别汉字/右括号后的 1-2 位数字，避免把 1988 等年份误判成季数。
  const bare = text.match(/[\p{Script=Han}）)\]】》]\s*([1-9]\d?)$/u);
  return bare ? toSeasonKey(bare[1]) : '';
}

export function seasonNumberFromTitle(title = '') {
  const key = seasonKey(title);
  const match = key.match(/^第(\d+)季$/u);
  return match ? Number(match[1]) : 0;
}

export function stripSeasonSuffix(title = '') {
  const text = safeText(title, 300).trim();
  if (!seasonKey(text)) return text;
  return text
    .replace(/\s*(?:第\s*[一二三四五六七八九十\d]+\s*季|(?:Season|S)\s*\d{1,2})\s*$/iu, '')
    .replace(/([\p{Script=Han}）)\]】》])\s*[1-9]\d?\s*$/u, '$1')
    .trim();
}

export function simplifyTitleForSearch(title = '') {
  return stripSeasonSuffix(safeText(title, 300).replace(/\s*20\d{2}\s*$/u, ''));
}

// 续作标题没有“第N季”后缀，但在 TMDB 上通常是原系列的第 N 季，
// 例如“第二个信号”（두번째 시그널）= 信号 第 2 季、“X第二部”、“X Part 2”。
// 只在标题本身没有季号时识别，系列名至少两个字，季号 2-19。
export function sequelSeasonOf(title = '') {
  const text = safeText(title, 300).trim();
  if (!text || seasonKey(text)) return null;
  const patterns = [
    /^第\s*([二三四五六七八九]|十[一二三四五六七八九]?|[2-9]|1\d)\s*个\s*(.+)$/u,
    /^(.+?)\s*[：:·]?\s*第\s*([二三四五六七八九]|十[一二三四五六七八九]?|[2-9]|1\d)\s*部$/u,
    /^(.+?)\s*[：:]?\s*Part\s*([2-9]|1\d)$/iu,
  ];
  for (const [index, pattern] of patterns.entries()) {
    const match = text.match(pattern);
    if (!match) continue;
    const [number, series] = index === 0 ? [match[1], match[2]] : [match[2], match[1]];
    const seasonNumber = Number(normalizeSeasonNumber(number));
    const seriesTitle = series.trim();
    if (Number.isInteger(seasonNumber) && seasonNumber >= 2 && seasonNumber <= 19 &&
        [...seriesTitle].length >= 2 && !seasonKey(seriesTitle)) return { seriesTitle, seasonNumber };
  }
  return null;
}
