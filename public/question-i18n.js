// DOM-free question translation layer for profile-selected languages.
// English ('en') returns the original question untouched; Traditional Chinese ('zh-Hant')
// translates question prompts, non-numeric answer choices, and accessibility labels
// covering every generator in public/questions.js (Age 2–3 through Grade 6).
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
    // 2D shapes & 3D solids
    circle: '圓形', circles: '圓形',
    square: '正方形', squares: '正方形',
    triangle: '三角形', triangles: '三角形',
    'equilateral triangle': '等邊三角形',
    rectangle: '長方形', rectangles: '長方形',
    oval: '橢圓形',
    pentagon: '五邊形', hexagon: '六邊形', heptagon: '七邊形',
    octagon: '八邊形', nonagon: '九邊形', decagon: '十邊形',
    diamond: '菱形', rhombus: '菱形',
    trapezium: '梯形', trapezoid: '梯形',
    parallelogram: '平行四邊形',
    star: '星形', stars: '星星',
    heart: '心形',
    cube: '正方體', cuboid: '長方體',
    'rectangular prism': '長方體',
    'triangular prism': '三稜柱',
    cylinder: '圓柱體', cone: '圓錐體', sphere: '球體',
    pyramid: '角錐體',
    'square pyramid': '四角錐',
    'triangular pyramid': '三角錐',

    // Solid / shape properties
    face: '面', faces: '面',
    edge: '邊', edges: '邊',
    vertex: '頂點', vertices: '頂點',
    corner: '角', corners: '角',
    side: '邊', sides: '邊',

    // Angles
    acute: '銳角', 'acute angle': '銳角',
    right: '直角', 'right angle': '直角',
    obtuse: '鈍角', 'obtuse angle': '鈍角',
    straight: '平角', 'straight angle': '平角',
    reflex: '優角', 'reflex angle': '優角',

    // Colours
    red: '紅色', blue: '藍色', green: '綠色', yellow: '黃色',
    orange: '橙色', purple: '紫色', pink: '粉紅色',
    black: '黑色', white: '白色', brown: '啡色',
    grey: '灰色', gray: '灰色',

    // Counting objects, data labels & ratio nouns
    apple: '蘋果', apples: '蘋果',
    banana: '香蕉', bananas: '香蕉',
    balloon: '氣球', balloons: '氣球',
    ball: '波', balls: '波',
    bike: '單車', bikes: '單車',
    bird: '小鳥', birds: '小鳥',
    book: '書', books: '書',
    boy: '男仔', boys: '男仔',
    bus: '巴士', buses: '巴士',
    butterfly: '蝴蝶', butterflies: '蝴蝶',
    car: '車', cars: '車',
    card: '卡片', cards: '卡片',
    cat: '貓', cats: '貓',
    chick: '小雞', chicks: '小雞',
    child: '小朋友', children: '小朋友',
    coin: '硬幣', coins: '硬幣',
    'comic book': '漫畫書', 'comic books': '漫畫書',
    cookie: '曲奇', cookies: '曲奇',
    counter: '籌碼', counters: '籌碼',
    cupcake: '杯子蛋糕', cupcakes: '杯子蛋糕',
    daisy: '雛菊', daisies: '雛菊',
    dog: '狗', dogs: '狗',
    duck: '鴨', ducks: '鴨',
    'fiction book': '小說書', 'fiction books': '小說書',
    fish: '魚',
    flower: '花', flowers: '花',
    frog: '青蛙', frogs: '青蛙',
    fruit: '生果', fruits: '生果',
    game: '遊戲', games: '遊戲',
    girl: '女仔', girls: '女仔',
    kitten: '小貓', kittens: '小貓',
    leaf: '樹葉', leaves: '樹葉',
    marble: '波子', marbles: '波子',
    oranges: '橙',
    pear: '梨', pears: '梨',
    pen: '筆', pens: '筆',
    'red pen': '紅筆', 'red pens': '紅筆',
    'blue pen': '藍筆', 'blue pens': '藍筆',
    pencil: '鉛筆', pencils: '鉛筆',
    pet: '寵物', pets: '寵物',
    plum: '李子', plums: '李子',
    puppy: '小狗', puppies: '小狗',
    rabbit: '兔子', rabbits: '兔子',
    rose: '玫瑰', roses: '玫瑰',
    rubber: '擦膠', eraser: '擦膠',
    section: '格', sections: '格',
    shell: '貝殼', shells: '貝殼',
    spinner: '轉盤', bag: '袋',
    sticker: '貼紙', stickers: '貼紙',
    strawberry: '士多啤梨', strawberries: '士多啤梨',
    sweet: '糖果', sweets: '糖果',
    tree: '樹', trees: '樹',
    tulip: '鬱金香', tulips: '鬱金香',
    vehicle: '車輛', vehicles: '車輛',

    // Place value units
    thousand: '千', thousands: '千',
    hundred: '百', hundreds: '百',
    ten: '十', tens: '十',
    one: '一', ones: '一',

    // Probability / statistics / logic terms
    heads: '公（正面）', tails: '字（反面）',
    even: '雙數', odd: '單數',
    prime: '質數', composite: '合數',
    yes: '是', no: '否',
    true: '對', false: '錯',
    more: '更多', fewer: '更少', less: '更少',
    same: '一樣', equal: '相等',
    top: '上面', bottom: '下面', left: '左面',
    certain: '一定', likely: '很可能', unlikely: '不太可能', impossible: '不可能',
    'equally likely': '機會均等',
    'cannot tell': '無法判斷',
    'no mode': '沒有眾數',
    mean: '平均數', median: '中位數', mode: '眾數', range: '極差（全距）',

    // Conversion targets
    'a percent': '百分數',
    'a decimal': '小數',
    'a fraction in simplest form': '最簡分數',

    // Units
    min: '分鐘', mins: '分鐘', minute: '分鐘', minutes: '分鐘',
    h: '小時', hr: '小時', hrs: '小時', hour: '小時', hours: '小時',
    cent: '仙', cents: '仙'
  };

  const EXACT_PHRASES = {
    // Compare answers
    '< (less than)': '<（小於）',
    '= (equal to)': '=（等於）',
    '> (greater than)': '>（大於）',

    // Exact prompts
    'How many?': '有多少個？',
    'Which group has more?': '哪一組較多？',
    'Which group has fewer?': '哪一組較少？',
    'What number is shown?': '圖中表示哪個數字？',
    'What number is missing?': '缺少了哪個數字？',
    'What comes next?': '下一個是什麼？',
    'How many 10s?': '有多少個 10？',
    'How many 1s?': '有多少個 1？',
    'How many groups?': '有多少組？',
    'How many each?': '每組有多少個？',
    'How many sides?': '有多少條邊？',
    'How many corners?': '有多少個角？',
    'Which shape is this?': '這是什麼形狀？',
    'What shape is this?': '這是什麼形狀？',
    'Which shape is shown?': '圖中顯示哪種形狀？',
    'Which shape has 3 sides?': '哪個形狀有 3 條邊？',
    'Which shape has 3 corners?': '哪個形狀有 3 個角？',
    'Which shape has no corners?': '哪個形狀沒有角？',
    'Which shape has 4 equal sides?': '哪個形狀有 4 條相等的邊？',
    'How many cents is this coin?': '這枚硬幣是多少仙？',
    'How many cents altogether?': '總共有多少仙？',
    'How much money is there altogether?': '總共有多少錢？',
    'How many cubes long is the bar?': '這條長棒有多少個方塊長？',
    'How many cubes in both bars?': '兩條長棒合共有多少個方塊？',
    'How many altogether?': '總共有多少？',
    'How many items altogether?': '總共有多少件物件？',
    'How many more are there in the largest group than the smallest?': '最多的一組比最少的一組多多少？',
    'How many halves make one whole?': '多少個二分之一等於一個整體？',
    'How many square units cover the shape?': '有多少個平方單位覆蓋這個形狀？',
    'Order from smallest to largest.': '由小至大排列。',
    'Which has the most?': '哪一項最多？',
    'Which has the fewest?': '哪一項最少？',
    'What fraction of the shape is shaded?': '陰影部分佔整個形狀的幾分之幾？',
    'What fraction is shown?': '圖中表示哪個分數？',
    'Read the time.': '讀出時鐘的時間。',
    'What type of angle is shown?': '圖中顯示哪種角？',
    'Which solid is shown?': '圖中顯示哪種立體圖形？',
    'Perimeter = ?': '周界 = ?',
    'Perimeter = ? cm': '周界 = ? cm',
    'A fair coin is tossed. P(heads) = ?': '擲一枚公平的硬幣，P(公（正面）) = ?',
    'A fair die is rolled. P(even) = ?': '擲一枚公平的骰子，P(雙數) = ?',
    'A bag has 3 red and 2 blue balls. Which colour is more likely?': '袋中有 3 個紅色球和 2 個藍色球，抽中哪種顏色的機會較大？',
    'Spinner A': '轉盤 A',
    'Spinner B': '轉盤 B',
    'Bag A': '袋子 A',
    'Bag B': '袋子 B',
    'No mode': '沒有眾數',
    'Equally likely': '機會均等',
    'Cannot tell': '無法判斷'
  };

  function trTerm(raw) {
    if (!raw) return raw;
    const s = String(raw).trim();
    const lower = s.toLowerCase();
    if (WORD_MAP[lower]) return WORD_MAP[lower];
    // Handle compound phrases like "blue circle", "3 red", "a prime number", "not red"
    if (/^not\s+(.+)$/i.test(s)) return `非 ${trTerm(s.replace(/^not\s+/i, ''))}`;
    if (/^an?\s+even\s+number$/i.test(s)) return '雙數';
    if (/^an?\s+odd\s+number$/i.test(s)) return '單數';
    if (/^a\s+prime\s+number$/i.test(s)) return '質數';
    const gt = s.match(/^a\s+number\s+greater\s+than\s+(\d+)$/i);
    if (gt) return `大於 ${gt[1]} 的數`;
    const lt = s.match(/^a\s+number\s+less\s+than\s+(\d+)$/i);
    if (lt) return `小於 ${lt[1]} 的數`;
    const mult = s.match(/^a\s+multiple\s+of\s+(\d+)$/i);
    if (mult) return `${mult[1]} 的倍數`;

    // e.g. "blue circle", "orange square"
    const colourShape = s.match(/^([a-z]+)\s+([a-z]+)$/i);
    if (colourShape && WORD_MAP[colourShape[1].toLowerCase()] && WORD_MAP[colourShape[2].toLowerCase()]) {
      return `${WORD_MAP[colourShape[1].toLowerCase()]}${WORD_MAP[colourShape[2].toLowerCase()]}`;
    }
    return s;
  }

  function translateListText(str) {
    return String(str)
      .split(/,\s*and\s+|\s+and\s+|,\s*/i)
      .filter(Boolean)
      .map(part => {
        const m = part.trim().match(/^(\d+)\s+(.+)$/);
        if (m) return `${m[1]} 個${trTerm(m[2])}`;
        return trTerm(part);
      })
      .join('、');
  }

  function translatePlaceWords(phrase) {
    return String(phrase)
      .split(/,\s*|\s+and\s+/i)
      .filter(Boolean)
      .map(part => {
        const m = part.trim().match(/^(\d+)\s+(thousands?|hundreds?|tens?|ones?)$/i);
        return m ? `${m[1]} 個${trTerm(m[2])}` : part.trim();
      })
      .join('、');
  }

  function translateSentence(line) {
    if (!line || typeof line !== 'string') return line;
    const trimmed = line.trim();
    if (!trimmed) return line;
    if (EXACT_PHRASES[trimmed]) return EXACT_PHRASES[trimmed];

    const rules = [
      // --- Multi-part / compound prompts first (most specific) ---

      // Age 5/Grade 2-6 inverse arithmetic: "3 + 4 = 7, so 7 − 4 = ?"
      [/^(.+),\s*so\s+(.+)$/i, (_, a, b) => `${a}，所以 ${b}`],

      // Grade 6 probability complements (single-line and two-line)
      [/^P\(A\)\s*=\s*(.+?)\.\s*P\(not A\)\s*=\s*\?$/i, (_, p) => `P(A) = ${p}，P(非 A) = ?`],
      [/^P\(A\)\s*=\s*(.+?)\.\s*What is P\(not A\)\?$/i, (_, p) => `P(A) = ${p}，P(非 A) 是多少？`],
      [/^What is P\(not A\)\?$/i, () => 'P(非 A) 是多少？'],
      [/^What is P\((.+)\)\?$/i, (_, ev) => `P(${trTerm(ev)}) 是多少？`],

      // Grade 6 probability conversions
      [/^P\(A\)\s*=\s*(.+?)\.\s*Write P\(A\) as (.+)\.$/i, (_, src, target) => `P(A) = ${src}。把 P(A) 寫成${trTerm(target)}。`],

      // Grade 6 die / coin / spinner / bag / experimental / likely
      [/^A fair six-sided die is rolled\.\s*What is the probability of (?:rolling|getting) (.+)\?$/i,
        (_, ev) => `擲一枚公平的六面骰子，擲出${trTerm(ev)}的機率是多少？`],
      [/^A fair coin is tossed\.\s*P\((.+)\)\s*=\s*\?$/i,
        (_, ev) => `擲一枚公平的硬幣，P(${trTerm(ev)}) = ?`],
      [/^A fair coin is flipped\.\s*What is the probability of (not )?getting (heads|tails)\?$/i,
        (_, notFlag, side) => `擲一枚公平的硬幣，${notFlag ? '沒有' : ''}擲出${trTerm(side)}的機率是多少？`],
      [/^A spinner has (\d+) equal sections numbered 1 to (\d+)\.\s*What is P\((.+)\)\?$/i,
        (_, n1, n2, ev) => `轉盤有 ${n1} 個相等的區域，編號為 1 至 ${n2}，P(${trTerm(ev)}) 是多少？`],
      [/^A spinner has (\d+) equal sections,\s*(\d+) of which are (\w+)\.\s*What is P\((\w+)\)\?$/i,
        (_, n, k, c1, c2) => `轉盤有 ${n} 個相等的區域，其中 ${k} 個是${trTerm(c1)}，P(${trTerm(c2)}) 是多少？`],
      [/^A spinner has (\d+) equal sections:\s*(.+?)\.\s*What is P\((.+)\)\?$/i,
        (_, total, list, ev) => `轉盤有 ${total} 個相等的區域：${translateListText(list)}。P(${trTerm(ev)}) 是多少？`],
      [/^A bag contains (.+?) counters\.\s*What is P\((.+)\)\?$/i,
        (_, list, ev) => `袋中有 ${translateListText(list)}籌碼。P(${trTerm(ev)}) 是多少？`],
      [/^A bag has (\d+) (\w+) and (\d+) (\w+) balls\.\s*Which colour is more likely\?$/i,
        (_, n1, c1, n2, c2) => `袋中有 ${n1} 個${trTerm(c1)}球和 ${n2} 個${trTerm(c2)}球，抽中哪種顏色的機會較大？`],
      [/^A bag has (\d+) (\w+) and (\d+) (\w+) balls\.\s*P\((.+)\)\s*=\s*\?$/i,
        (_, n1, c1, n2, c2, target) => `袋中有 ${n1} 個${trTerm(c1)}球和 ${n2} 個${trTerm(c2)}球，P(${trTerm(target)}) = ?`],
      [/^A coin lands (heads|tails) (\d+) times in (\d+) tosses\.\s*What is the experimental probability of (heads|tails)\?$/i,
        (_, o1, s, t, o2) => `一枚硬幣擲了 ${t} 次，其中 ${s} 次為${trTerm(o1)}，${trTerm(o2)}的實驗機率是多少？`],
      [/^A spinner lands on (\w+) (\d+) times in (\d+) spins\.\s*What is the experimental probability of (\w+)\?$/i,
        (_, o1, s, t, o2) => `轉盤轉了 ${t} 次，其中 ${s} 次停在${trTerm(o1)}，${trTerm(o2)}的實驗機率是多少？`],
      [/^(Spinner|Bag) A:\s*(\d+) (\w+) out of (\d+) (sections|counters)\.\s*(Spinner|Bag) B:\s*(\d+) (\w+) out of (\d+) (sections|counters)\.\s*Which (?:spinner|bag) gives the greater probability of (?:landing on|selecting) (\w+)\?$/i,
        (_, w1, a, c1, ta, u1, w2, b, c2, tb, u2, c3) =>
          `${trTerm(w1)} A：${ta} 個${trTerm(u1)}中有 ${a} 個${trTerm(c1)}。${trTerm(w2)} B：${tb} 個${trTerm(u2)}中有 ${b} 個${trTerm(c2)}。哪一個${trTerm(w1)}得到${trTerm(c3)}的機率較大？`],

      // Grade 6 ratios
      [/^(.+?) : (.+?) : (.+?) = (.+?)\.\s*There are (\d+) (.+?)\.\s*How many are (.+?)\?$/i,
        (_, n1, n2, n3, r, total, grp, target) =>
          `${trTerm(n1)} : ${trTerm(n2)} : ${trTerm(n3)} = ${r}。總共有 ${total} 個${trTerm(grp)}，${trTerm(target)}有多少個？`],
      [/^The ratio of (.+?) to (.+?) is (.+?)\.\s*There are (\d+) more (.+?) than (.+?)\.\s*How many (.+?) are there\?$/i,
        (_, n1, n2, r, diff, hi, lo, target) =>
          `${trTerm(n1)}和${trTerm(n2)}的比例是 ${r}。${trTerm(hi)}比${trTerm(lo)}多 ${diff} 個，${trTerm(target)}有多少個？`],
      [/^The ratio of (.+?) to (.+?) is (.+?)\.\s*There are (\d+) (.+?)\.\s*How many (.+?) are there altogether\?$/i,
        (_, n1, n2, r, cnt, item, grp) =>
          `${trTerm(n1)}和${trTerm(n2)}的比例是 ${r}。已知有 ${cnt} 個${trTerm(item)}，${trTerm(grp)}總共有多少個？`],
      [/^The ratio of (.+?) to (.+?) is (.+?)\.\s*There are (\d+) (.+?)\.\s*How many are (.+?)\?$/i,
        (_, n1, n2, r, total, grp, target) =>
          `${trTerm(n1)}和${trTerm(n2)}的比例是 ${r}。總共有 ${total} 個${trTerm(grp)}，${trTerm(target)}有多少個？`],
      [/^Share (\d+) (.+?) in the ratio (.+?)\.\s*How many more does the larger share get\?$/i,
        (_, total, item, r) => `按 ${r} 的比例分配 ${total} 個${trTerm(item)}，較大的一份比另一份多多少個？`],
      [/^Red : Blue = (.+?)\.\s*Total = (\d+)\.\s*How many are red\?$/i,
        (_, r, total) => `紅球 : 藍球 = ${r}，總數 = ${total}，紅球有多少個？`],
      [/^Simplify (.+)\.$/i, (_, expr) => `化簡 ${expr}。`],

      // Grade 6 algebra & sequences
      [/^If x = (.+?),\s*calculate (.+)\.$/i, (_, x, expr) => `如果 x = ${x}，計算 ${expr}。`],
      [/^(.+),\s*\.\.\.\s*What is the next number\?$/i, (_, terms) => `${terms}, ... 下一個數是什麼？`],
      [/^(.+),\s*\.\.\.\s*Rule for the sequence:$/i, (_, terms) => `${terms}, ... 這個數列的規律是什麼？`],
      [/^Multiply by (.+)$/i, (_, f) => `乘以 ${f}`],
      [/^Divide by (.+)$/i, (_, f) => `除以 ${f}`],
      [/^Add (.+)$/i, (_, n) => `加 ${n}`],
      [/^Subtract (.+)$/i, (_, n) => `減 ${n}`],

      // Grade 6 statistics
      [/^Data:\s*(.+?)\.\s*Find the (mean|median|mode|range)\.$/i,
        (_, vals, kind) => `數據：${vals}。求這組數據的${trTerm(kind)}。`],

      // Grade 5/6 geometry, coordinates, scale & measurement
      [/^Map scale:\s*1 cm represents (\d+) km\.\s*A route is (\d+) cm\.\s*Real distance = \? km$/i,
        (_, km, cm) => `地圖比例尺：1 cm 代表 ${km} km。路線長 ${cm} cm，實際距離 = ? km`],
      [/^On a coordinate grid,\s*move (\d+) right and (\d+) up from the origin\.\s*What are the coordinates\?$/i,
        (_, x, y) => `在坐標平面上，從原點向右移 ${x} 格，再向上移 ${y} 格，坐標是什麼？`],
      [/^On a coordinate grid,\s*point A is at \((.+?)\)\.\s*What is its (x|y)-coordinate\?$/i,
        (_, pt, axis) => `在坐標平面上，A 點位於 (${pt})，它的 ${axis} 坐標是多少？`],
      [/^Angles on a straight line total 180°\.\s*One is (\d+°)\.\s*The other = \?$/i,
        (_, g) => `直線上的鄰角總和是 180°。其中一隻角是 ${g}，另一隻角 = ?`],
      [/^Angles on a straight line:\s*(.+)$/i, (_, expr) => `直線上的鄰角：${expr}`],
      [/^Fourth angle = (.+)$/i, (_, expr) => `第四隻角 = ${expr}`],
      [/^Third angle = (.+)$/i, (_, expr) => `第三隻角 = ${expr}`],
      [/^Triangle area:\s*base (\d+) cm × height (\d+) cm ÷ 2 = \? cm²$/i,
        (_, b, h) => `三角形面積：底 ${b} cm × 高 ${h} cm ÷ 2 = ? cm²`],
      [/^Triangle perimeter:\s*sides (.+?) = \? cm$/i,
        (_, sides) => `三角形周界：三邊為 ${sides} = ? cm`],
      [/^Parallelogram area:\s*(.+) = \? cm²$/i,
        (_, expr) => `平行四邊形面積：${expr} = ? cm²`],
      [/^Area of square with (\d+) cm sides = \? cm²$/i,
        (_, s) => `邊長 ${s} cm 的正方形面積 = ? cm²`],
      [/^Area of (.+) rectangle = \? cm²$/i,
        (_, dims) => `長方形（${dims}）的面積 = ? cm²`],
      [/^Perimeter of (.+) rectangle = \? cm$/i,
        (_, dims) => `長方形（${dims}）的周界 = ? cm`],
      [/^L-shape area:\s*(.+)$/i, (_, expr) => `L 形面積：${expr}`],
      [/^Cuboid volume:\s*(.+)$/i, (_, expr) => `長方體體積：${expr}`],
      [/^Volume:\s*(.+) unit cubes = \?$/i, (_, dims) => `體積：${dims} 個單位正方體 = ?`],
      [/^Lines of symmetry in a (.+) = \?$/i, (_, shape) => `${trTerm(shape)}有多少條對稱軸？`],
      [/^(.+):\s*lines of symmetry = \?$/i, (_, shape) => `${trTerm(shape)}：有多少條對稱軸？`],
      [/^Sides of (?:a )?(.+) = \?$/i, (_, shape) => `${trTerm(shape)}有多少條邊？`],
      [/^(Faces|Edges|Vertices) of a (.+) = \?$/i, (_, prop, solid) => `${trTerm(solid)}有多少個${trTerm(prop)}？`],

      // Money & clock
      [/^You have (.+)\.\s*How many cents altogether\?$/i,
        (_, items) => `你有 ${items}，總共有多少仙？`],
      [/^Something costs (.+?)\.\s*You pay (.+?)\.\s*How many cents change\?$/i,
        (_, price, pay) => `物件售價 ${price}，你付款 ${pay}，應找回多少仙？`],
      [/^A book costs (.+?)\.\s*You pay (.+?)\.\s*How many cents change\?$/i,
        (_, price, pay) => `一本書售價 ${price}，你付款 ${pay}，應找回多少仙？`],
      [/^A pen costs (\d+)c and a rubber costs (\d+)c\.\s*How many cents altogether\?$/i,
        (_, a, b) => `一枝筆 ${a} 仙，一塊擦膠 ${b} 仙，總共有多少仙？`],
      [/^(\d+) stickers cost (\d+)c each\.\s*How many cents in total\?$/i,
        (_, qty, each) => `${qty} 張貼紙，每張 ${each} 仙，總共有多少仙？`],
      [/^(\d+) h (\d+) min \+ (\d+) min = \? min$/i,
        (_, h, m, e) => `${h} 小時 ${m} 分鐘 + ${e} 分鐘 = ? 分鐘`],
      [/^(\d+) h (\d+) min = \? min$/i,
        (_, h, m) => `${h} 小時 ${m} 分鐘 = ? 分鐘`],

      // Fractions, decimals, percentages
      [/^(.+?)\s*=\s*\?\s*\(simplest fraction\)$/i, (_, expr) => `${expr} = ?（最簡分數）`],
      [/^(.+?)\s*\(simplest form\)$/i, (_, expr) => `${expr}（最簡分數）`],
      [/^Increase (.+) by (\d+)%\.$/i, (_, base, pct) => `把 ${base} 增加 ${pct}%。`],
      [/^Decrease (.+) by (\d+)%\.$/i, (_, base, pct) => `把 ${base} 減少 ${pct}%。`],
      [/^(\d+)% of (.+) = \?$/i, (_, pct, whole) => `${whole} 的 ${pct}% = ?`],
      [/^(\d+\/\d+) of (\d+) = \?$/i, (_, frac, whole) => `${whole} 的 ${frac} = ?`],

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

      // Place value (Age 5 / Grade 1–4)
      [/^Which shows (\d+)\?$/i, (_, n) => `哪一個表示 ${n}？`],
      [/^(\d+) and \? make (\d+)$/i, (_, known, total) => `${known} 和 ? 合起來是 ${total}`],
      [/^Which two numbers make (\d+)\?$/i, (_, total) => `哪兩個數字合起來是 ${total}？`],
      [/^(\d+) = (\d+) tens and \? ones$/i, (_, n, tens) => `${n} = ${tens} 個十和 ? 個一`],
      [/^(\d+) = \? tens and (\d+) ones$/i, (_, n, ones) => `${n} = ? 個十和 ${ones} 個一`],
      [/^What is the value of the digit (\d) in (\d+)\?$/i, (_, d, n) => `在 ${n} 中，數字 ${d} 的位值是多少？`],
      [/^What number is (.+)\?$/i, (_, phrase) => `${translatePlaceWords(phrase)} 是多少？`],

      // Counting, data bars, tallies, shapes
      [/^Each \|\|\|\|\/ is a group of 5\.\s*How many tally marks\?\s*(.+)$/i,
        (_, marks) => `每個 ||||/ 代表一組 5。總共有多少個記數符號？${marks}`],
      [/^How many cubes longer is the (top|bottom) bar\?$/i,
        (_, side) => `${side === 'top' ? '上面' : '下面'}的長棒比另一條長多少個方塊？`],
      [/^How many more (.+) than (.+)\?$/i, (_, a, b) => `${trTerm(a)}比${trTerm(b)}多多少？`],
      [/^How many (.+)\?$/i, (_, item) => `有多少個${trTerm(item)}？`],
      [/^Which shape is a (.+)\?$/i, (_, shape) => `哪個是${trTerm(shape)}？`],

      // Accessibility labels (Age 2–5)
      [/^(\d+) rectangles? marked 10 and (\d+) circles? marked 1$/i,
        (_, t, o) => `${t} 個標示 10 的長方形和 ${o} 個標示 1 的圓形`],
      [/^(\d+) rectangles? marked 10$/i, (_, t) => `${t} 個標示 10 的長方形`],
      [/^([a-z]+):\s*(\d+)$/i, (_, name, count) => `${trTerm(name)}：${count}`],

      // Age 6 bond choices ("2 and 5")
      [/^(\d+) and (\d+)$/i, (_, a, b) => `${a} 和 ${b}`],

      // General catch-all "What is ...?"
      [/^What is (.+)\?$/i, (_, expr) => `${expr} 是多少？`]
    ];

    for (const [pattern, replacer] of rules) {
      if (pattern.test(trimmed)) return trimmed.replace(pattern, replacer);
    }

    // Single word or colour+shape fallback
    return trTerm(trimmed);
  }

  function translateText(text, lang) {
    if (normaliseLanguage(lang) !== 'zh-Hant' || !text || typeof text !== 'string') return text;
    return text.split('\n').map(translateSentence).join('\n');
  }

  function translateAnswer(answer, lang) {
    if (normaliseLanguage(lang) !== 'zh-Hant') return answer;
    if (typeof answer !== 'string') return answer;
    // Keep pure numbers, fractions, ratios, algebraic terms, equations, clock times, currency, units as-is.
    if (/^[0-9a-zA-Z+−×÷=<>.,:\/%°²³()\s-]+$/.test(answer)) {
      if (EXACT_PHRASES[answer.trim()]) return EXACT_PHRASES[answer.trim()];
      // Check if it's a pure math/number/algebra expression
      if (/^[0-9+−×÷=<>.,:\/%°²³()\s-]+$/.test(answer)) return answer;
      if (/^\$?\d+(\.\d+)?c?$/.test(answer.trim())) return answer;
      if (/^\d+\s*:\s*\d+$/.test(answer.trim())) return answer;
      if (/^[−-]?\d*[xan](\s*[+−-]\s*\d+)?$/i.test(answer.trim())) return answer;
    }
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
