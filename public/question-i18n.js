// DOM-free question translation layer for profile-selected languages.
// English ('en') returns the original question untouched; Traditional Chinese ('zh-Hant')
// translates question prompts, non-numeric answer choices, and accessibility labels.
(function (root) {
  'use strict';

  const LANGUAGES = ['en', 'zh-Hant'];
  const DEFAULT_LANGUAGE = 'en';
  const LANGUAGE_LABELS = {
    en: 'English',
    'zh-Hant': '繁體中文'
  };

  function normaliseLanguage(lang) {
    return LANGUAGES.includes(lang) ? lang : DEFAULT_LANGUAGE;
  }

  function speechLang(lang) {
    return normaliseLanguage(lang) === 'zh-Hant' ? 'zh-HK' : 'en-US';
  }

  const WORD_MAP = {
    // Shapes & solids
    circle: '圓形',
    circles: '圓形',
    square: '正方形',
    squares: '正方形',
    triangle: '三角形',
    triangles: '三角形',
    rectangle: '長方形',
    rectangles: '長方形',
    oval: '橢圓形',
    pentagon: '五邊形',
    hexagon: '六邊形',
    heptagon: '七邊形',
    octagon: '八邊形',
    diamond: '菱形',
    rhombus: '菱形',
    trapezium: '梯形',
    trapezoid: '梯形',
    parallelogram: '平行四邊形',
    star: '星形',
    heart: '心形',
    cube: '正方體',
    cuboid: '長方體',
    'rectangular prism': '長方體',
    'triangular prism': '三稜柱',
    cylinder: '圓柱體',
    cone: '圓錐體',
    sphere: '球體',
    pyramid: '角錐體',
    'square pyramid': '四角錐',
    'triangular pyramid': '三角錐',

    // Solid properties
    faces: '面',
    edges: '邊',
    vertices: '頂點',
    vertex: '頂點',
    corners: '角',
    corner: '角',
    sides: '邊',
    side: '邊',

    // Angles
    acute: '銳角',
    'acute angle': '銳角',
    right: '直角',
    'right angle': '直角',
    obtuse: '鈍角',
    'obtuse angle': '鈍角',
    straight: '平角',
    'straight angle': '平角',
    reflex: '優角',
    'reflex angle': '優角',

    // Colours
    red: '紅色',
    blue: '藍色',
    green: '綠色',
    yellow: '黃色',
    orange: '橙色',
    purple: '紫色',
    pink: '粉紅色',
    black: '黑色',
    white: '白色',
    brown: '啡色',
    grey: '灰色',
    gray: '灰色',

    // Counting items & common nouns
    apple: '蘋果',
    apples: '蘋果',
    banana: '香蕉',
    bananas: '香蕉',
    ball: '波',
    balls: '波',
    book: '書',
    books: '書',
    car: '車',
    cars: '車',
    cat: '貓',
    cats: '貓',
    dog: '狗',
    dogs: '狗',
    duck: '鴨',
    ducks: '鴨',
    fish: '魚',
    flower: '花',
    flowers: '花',
    frog: '青蛙',
    frogs: '青蛙',
    leaf: '樹葉',
    leaves: '樹葉',
    pencil: '鉛筆',
    pencils: '鉛筆',
    rabbit: '兔子',
    rabbits: '兔子',
    sticker: '貼紙',
    stickers: '貼紙',
    strawberry: '士多啤梨',
    strawberries: '士多啤梨',
    tree: '樹',
    trees: '樹',
    bird: '小鳥',
    birds: '小鳥',
    butterfly: '蝴蝶',
    butterflies: '蝴蝶',
    cookie: '曲奇',
    cookies: '曲奇',
    cupcake: '杯子蛋糕',
    cupcakes: '杯子蛋糕',
    orange: '橙',
    oranges: '橙',
    pear: '梨',
    pears: '梨',
    shell: '貝殼',
    shells: '貝殼',
    sun: '太陽',
    toy: '玩具',
    toys: '玩具',

    // Probability / statistics / numbers terms
    heads: '公（正面）',
    tails: '字（反面）',
    even: '雙數',
    odd: '單數',
    prime: '質數',
    composite: '合數',
    yes: '是',
    no: '否',
    true: '對',
    false: '錯',
    more: '更多',
    fewer: '更少',
    less: '更少',
    same: '一樣',
    equal: '相等',
    top: '上面',
    bottom: '下面',
    left: '左面',
    right: '右面',
    certain: '一定',
    likely: '很可能',
    unlikely: '不太可能',
    impossible: '不可能',
    'equally likely': '機會均等',
    'no mode': '沒有眾數',
    'a pen': '一枝筆',
    pen: '筆',
    rubber: '擦膠',
    eraser: '擦膠',

    // Units
    min: '分鐘',
    mins: '分鐘',
    minute: '分鐘',
    minutes: '分鐘',
    h: '小時',
    hr: '小時',
    hrs: '小時',
    hour: '小時',
    hours: '小時',
    cent: '仙',
    cents: '仙'
  };

  const EXACT_PHRASES = {
    'How many?': '有多少個？',
    'Which group has more?': '哪一組較多？',
    'Which group has fewer?': '哪一組較少？',
    'What number is shown?': '圖中表示哪個數字？',
    'What number is missing?': '缺少了哪個數字？',
    'What comes next?': '下一個是什麼？',
    'How many groups?': '有多少組？',
    'How many each?': '每組有多少個？',
    'Which shape is this?': '這是什麼形狀？',
    'Which shape has 3 sides?': '哪個形狀有 3 條邊？',
    'Which shape has 3 corners?': '哪個形狀有 3 個角？',
    'Which shape has no corners?': '哪個形狀沒有角？',
    'Which shape has 4 equal sides?': '哪個形狀有 4 條相等的邊？',
    'How many cents is this coin?': '這枚硬幣是多少仙？',
    'How many cubes long is the bar?': '這條長棒有多少個方塊長？',
    'How many cubes in both bars?': '兩條長棒合共有多少個方塊？',
    'How many altogether?': '總共有多少？',
    'How many items altogether?': '總共有多少件物件？',
    'How many halves make one whole?': '多少個二分之一等於一個整體？',
    'Order from smallest to largest.': '由小至大排列。',
    'Which has the most?': '哪一項最多？',
    'Which has the fewest?': '哪一項最少？',
    'What fraction of the shape is shaded?': '陰影部分佔整個形狀的幾分之幾？',
    'What fraction is shown?': '圖中表示哪個分數？',
    'Read the time.': '讀出時鐘的時間。',
    'What type of angle is shown?': '圖中顯示哪種角？',
    'Which solid is shown?': '圖中顯示哪種立體圖形？',
    'Perimeter = ? cm': '周界 = ? cm',
    'No mode': '沒有眾數',
    'Prime': '質數',
    'Composite': '合數',
    'Yes': '是',
    'No': '否',
    'Red': '紅色',
    'Blue': '藍色',
    'Green': '綠色',
    'Yellow': '黃色',
    'Orange': '橙色',
    'Purple': '紫色',
    'Pink': '粉紅色',
    'Left': '左面',
    'Right': '右面',
    'Top': '上面',
    'Bottom': '下面',
    'More': '較多',
    'Fewer': '較少',
    'Same': '一樣',
    'Heads': '公（正面）',
    'Tails': '字（反面）',
    'Even': '雙數',
    'Odd': '單數',
    'Equally likely': '機會均等',
    'Certain': '一定',
    'Likely': '很可能',
    'Unlikely': '不太可能',
    'Impossible': '不可能'
  };

  function trTerm(raw) {
    if (!raw) return raw;
    const key = String(raw).trim().toLowerCase();
    return WORD_MAP[key] || raw;
  }

  function translateSentence(line) {
    if (!line || typeof line !== 'string') return line;
    const trimmed = line.trim();
    if (!trimmed) return line;
    if (EXACT_PHRASES[trimmed]) return EXACT_PHRASES[trimmed];

    const rules = [
      // Counting & visual prompts
      [/^How many (.+)\?$/i, (_, item) => `有多少個${trTerm(item)}？`],
      [/^How many more (.+) than (.+)\?$/i, (_, a, b) => `${trTerm(a)}比${trTerm(b)}多多少？`],
      [/^How many cubes longer is the (top|bottom) bar\?$/i, (_, side) => `${side === 'top' ? '上面' : '下面'}的長棒比另一條長多少個方塊？`],
      [/^Each \|\|\|\|\/ is a group of 5\. How many tally marks\? (.+)$/i, (_, marks) => `每個 ||||/ 代表一組 5。總共有多少個記數符號？${marks}`],

      // Place value & Age 5/6/Grade 1
      [/^Which shows (\d+)\?$/i, (_, n) => `哪一個表示 ${n}？`],
      [/^(\d+) and \? make (\d+)$/i, (_, known, total) => `${known} 和 ? 合起來是 ${total}`],
      [/^Which two numbers make (\d+)\?$/i, (_, total) => `哪兩個數字合起來是 ${total}？`],
      [/^(\d+) = (\d+) tens and \? ones$/i, (_, n, tens) => `${n} = ${tens} 個十和 ? 個一`],
      [/^What is the value of the digit (\d) in (\d+)\?$/i, (_, d, n) => `在 ${n} 中，數字 ${d} 的位值是多少？`],
      [/^What number is (\d+) tens and (\d+) ones\?$/i, (_, t, o) => `${t} 個十和 ${o} 個一是多少？`],
      [/^What number is (.+)\?$/i, (_, phrase) => `「${phrase}」是什麼數字？`],

      // Shapes & solids
      [/^Which shape is a (.+)\?$/i, (_, shape) => `哪個是${trTerm(shape)}？`],
      [/^Lines of symmetry in a (.+) = \?$/i, (_, shape) => `${trTerm(shape)}有多少條對稱軸？`],
      [/^Sides of a (.+) = \?$/i, (_, shape) => `${trTerm(shape)}有多少條邊？`],
      [/^(Faces|Edges|Vertices) of a (.+) = \?$/i, (_, prop, solid) => `${trTerm(solid)}有多少個${trTerm(prop)}？`],
      [/^Third angle = (.+)$/i, (_, expr) => `第三隻角 = ${expr}`],
      [/^Area of (.+) rectangle = \? cm²$/i, (_, dims) => `長方形（${dims}）的面積 = ? cm²`],
      [/^Volume: (.+) unit cubes = \?$/i, (_, dims) => `體積：${dims} 個單位正方體 = ?`],
      [/^Angles on a straight line total 180°\.? ?(.*)$/i, (_, rest) => `直線上的鄰角總和是 180°。${rest ? translateSentence(rest) : ''}`],
      [/^On a coordinate grid, move (\d+) right and (\d+) up from the origin\. What are the coordinates\?$/i,
        (_, x, y) => `在坐標平面上，從原點向右移 ${x} 格，再向上移 ${y} 格，坐標是什麼？`],

      // Rounding / estimation / factors / multiples / primes / divisibility
      [/^(.+) rounded to the nearest (\d+) = \?$/i, (_, n, step) => `${n} 取近似值至最接近的 ${step} = ?`],
      [/^Estimate (.+) by rounding each to the nearest (\d+)\.$/i, (_, expr, step) => `把每個數取近似值至最接近的 ${step}，估算 ${expr}。`],
      [/^Which list shows all factors of (\d+)\?$/i, (_, target) => `哪一組列出 ${target} 的所有因數？`],
      [/^First five multiples of (\d+):$/i, (_, base) => `${base} 的首五個倍數：`],
      [/^Is (\d+) prime or composite\?$/i, (_, n) => `${n} 是質數還是合數？`],
      [/^Is (\d+) divisible by (\d+)\?$/i, (_, v, d) => `${v} 可否被 ${d} 整除？`],

      // Comparisons & ordering
      [/^Order from smallest to largest:\s*(.+)$/i, (_, rest) => `由小至大排列：${rest}`],
      [/^Compare:\s*(.+)$/i, (_, expr) => `比較大小：${expr}`],

      // Fractions / decimals / percentages / ratios
      [/^(.+)\s*\(simplest form\)$/i, (_, expr) => `${expr}（最簡分數）`],
      [/^Increase (.+) by (\d+)%\.$/i, (_, base, pct) => `把 ${base} 增加 ${pct}%。`],
      [/^Decrease (.+) by (\d+)%\.$/i, (_, base, pct) => `把 ${base} 減少 ${pct}%。`],
      [/^(\d+)% of (.+) = \?$/i, (_, pct, whole) => `${whole} 的 ${pct}% = ?`],
      [/^Red : Blue = (.+?)\. Total = (\d+)\. How many are red\?$/i, (_, ratio, total) => `紅球 : 藍球 = ${ratio}，總數 = ${total}，紅球有多少個？`],
      [/^Simplify (.+)\.$/i, (_, expr) => `化簡 ${expr}。`],

      // Probability
      [/^A bag has (\d+) (\w+) and (\d+) (\w+) balls\. Which colour is more likely\?$/i,
        (_, n1, c1, n2, c2) => `袋中有 ${n1} 個${trTerm(c1)}球和 ${n2} 個${trTerm(c2)}球，抽中哪種顏色的機會較大？`],
      [/^A bag has (\d+) (\w+) and (\d+) (\w+) balls\. P\((\w+)\) = \?$/i,
        (_, n1, c1, n2, c2, target) => `袋中有 ${n1} 個${trTerm(c1)}球和 ${n2} 個${trTerm(c2)}球，P(${trTerm(target)}) = ?`],
      [/^A fair coin is tossed\. P\((heads|tails)\) = \?$/i, (_, side) => `擲一枚公平的硬幣，P(${trTerm(side)}) = ?`],
      [/^A fair die is rolled\. P\((.+)\) = \?$/i, (_, ev) => `擲一枚公平的骰子，P(${trTerm(ev)}) = ?`],
      [/^P\(A\) = (.+?)\. P\(not A\) = \?$/i, (_, p) => `P(A) = ${p}，P(非 A) = ?`],

      // Algebra & sequences
      [/^(.+),\s*\.\.\.\s*Rule for the sequence:$/i, (_, terms) => `${terms}, ... 這個數列的規律是什麼？`],
      [/^Multiply by (.+)$/i, (_, f) => `乘以 ${f}`],
      [/^Divide by (.+)$/i, (_, f) => `除以 ${f}`],
      [/^Add (.+)$/i, (_, n) => `加 ${n}`],
      [/^Subtract (.+)$/i, (_, n) => `減 ${n}`],

      // Money & clock
      [/^You have (.+)\. How many cents altogether\?$/i, (_, items) => `你有 ${items}，總共有多少仙？`],
      [/^Something costs (.+?)\. You pay (.+?)\. How many cents change\?$/i, (_, price, pay) => `物件售價 ${price}，你付款 ${pay}，應找回多少仙？`],
      [/^A pen costs (\d+)c and a rubber costs (\d+)c\.? ?(.*)$/i, (_, a, b, rest) => `一枝筆 ${a} 仙，一塊擦膠 ${b} 仙。${rest ? translateSentence(rest) : ''}`],
      [/^(\d+) stickers cost (\d+)c each\.? ?(.*)$/i, (_, qty, each, rest) => `${qty} 張貼紙，每張 ${each} 仙。${rest ? translateSentence(rest) : ''}`],
      [/^(\d+) h (\d+) min = \? min$/i, (_, h, m) => `${h} 小時 ${m} 分鐘 = ? 分鐘`],
      [/^(.+), so (.+)$/i, (_, a, b) => `${a}，所以 ${b}`]
    ];

    for (const [pattern, replacer] of rules) {
      if (pattern.test(trimmed)) return trimmed.replace(pattern, replacer);
    }

    // Single-word fallback (e.g. shape names, colours, probability labels)
    if (WORD_MAP[trimmed.toLowerCase()]) return WORD_MAP[trimmed.toLowerCase()];
    return line;
  }

  function translateText(text, lang) {
    if (normaliseLanguage(lang) !== 'zh-Hant' || !text || typeof text !== 'string') return text;
    return text.split('\n').map(translateSentence).join('\n');
  }

  function translateAnswer(answer, lang) {
    if (normaliseLanguage(lang) !== 'zh-Hant') return answer;
    if (typeof answer !== 'string') return answer;
    // Keep pure numbers, fractions, ratios, equations, clock times, currency, units as-is.
    if (/^[0-9+−×÷=<>.,:\/%°²³()\s-]+$/.test(answer)) return answer;
    return translateText(answer, lang);
  }

  function translateQuestion(question, lang) {
    const code = normaliseLanguage(lang);
    if (code === 'en' || !question || typeof question !== 'object') return question;
    const out = {
      ...question,
      question: translateText(question.question, code)
    };
    if (Array.isArray(question.answers)) {
      out.answers = question.answers.map(a => translateAnswer(a, code));
    }
    if (Array.isArray(question.answerLabels)) {
      out.answerLabels = question.answerLabels.map(label => translateText(label, code));
    }
    if (typeof question.visualLabel === 'string') {
      out.visualLabel = translateText(question.visualLabel, code);
    }
    return out;
  }

  const api = {
    LANGUAGES,
    DEFAULT_LANGUAGE,
    LANGUAGE_LABELS,
    normaliseLanguage,
    speechLang,
    translateText,
    translateAnswer,
    translateQuestion
  };

  root.MQQuestionI18n = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
