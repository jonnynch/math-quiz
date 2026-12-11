// Dot to Dot pictures (Playzone). Original artwork, no images: every picture is a list of dots (the connection
// sequence, in order) plus colourable regions, all in a 400 x 400 SVG space. The dots form one closed outline;
// regions are SVG paths drawn in order (later = on top). The region 'body' stands for the polygon through the dots.
// Regions may also reach beyond the outline (stems, wheels, flames): they appear once the dots are connected.
(() => {
  'use strict';

  const r1 = (n) => Math.round(n * 10) / 10;
  const P = (pts) => `M${pts.map(p => `${p[0]} ${p[1]}`).join('L')}Z`;                  // polygon path
  const C = (cx, cy, r) => `M${cx - r} ${cy}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0Z`;   // circle path
  const E = (cx, cy, rx, ry) => `M${cx - rx} ${cy}a${rx} ${ry} 0 1 0 ${2 * rx} 0a${rx} ${ry} 0 1 0 ${-2 * rx} 0Z`;   // ellipse path
  const mir = (pts) => pts.map(p => [400 - p[0], p[1]]);                                  // mirror left <-> right
  const polar = (cx, cy, r, deg) => [r1(cx + r * Math.sin(deg * Math.PI / 180)), r1(cy - r * Math.cos(deg * Math.PI / 180))];
  const ring = (cx, cy, r, n) => Array.from({ length: n }, (_, k) => polar(cx, cy, r, k * 360 / n));
  const starPts = (cx, cy, R, r, n) => Array.from({ length: 2 * n }, (_, k) => polar(cx, cy, k % 2 ? r : R, k * 180 / n));
  const rosette = (cx, cy, base, amp, petals, perPetal) => Array.from({ length: petals * perPetal }, (_, k) =>
    polar(cx, cy, base + amp * Math.cos(k * 2 * Math.PI / perPetal), k * 360 / (petals * perPetal)));
  const heartPts = (n) => {                                                              // classic heart curve, fitted to the board, dots evenly spaced
    const M = 720;
    const raw = Array.from({ length: M }, (_, k) => {
      const t = k * 2 * Math.PI / M;
      return [16 * Math.pow(Math.sin(t), 3), -(13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t))];
    });
    const xs = raw.map(p => p[0]), ys = raw.map(p => p[1]);
    const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
    const s = Math.min(320 / (maxX - minX), 290 / (maxY - minY));
    const fit = raw.map(p => [200 + (p[0] - (minX + maxX) / 2) * s, 200 + (p[1] - (minY + maxY) / 2) * s]);
    const cum = [0];
    fit.forEach((p, k) => cum.push(cum[k] + Math.hypot(fit[(k + 1) % M][0] - p[0], fit[(k + 1) % M][1] - p[1])));
    return Array.from({ length: n }, (_, k) => {
      const want = cum[M] * k / n;
      let i = 0;
      while (i < M - 1 && cum[i + 1] < want) i++;
      return [r1(fit[i][0]), r1(fit[i][1])];
    });
  };

  const CATEGORIES = [
    { id: 'shapes', name: 'Shapes', icon: '⭐' },
    { id: 'nature', name: 'Nature', icon: '🌸' },
    { id: 'animals', name: 'Animals', icon: '🐱' },
    { id: 'vehicles', name: 'Vehicles', icon: '🚗' },
    { id: 'advanced', name: 'Advanced', icon: '🏰' }
  ];

  const butterflyLeft = [[200, 140], [150, 60], [85, 45], [35, 95], [45, 175], [110, 208], [65, 255], [75, 325], [140, 345], [185, 275], [200, 300]];
  const sailFin = [[160, 110], [195, 60], [240, 115]];
  const rabbitEarIn = [[140, 55], [158, 75], [165, 115], [148, 115]];
  const dogEar = [[105, 95], [52, 122], [30, 200], [52, 272], [88, 272], [100, 180]];
  const catEar = [[85, 88], [128, 112], [82, 140]];
  const castleRoof = [[70, 70], [100, 160], [40, 160]];
  const castleTower = [[40, 160], [100, 160], [100, 360], [40, 360]];

  const heartDots = heartPts(20);

  // [id, name, category, dots, regions[ [id, path] ... ]]
  const RAW = [
    ['star', 'Star', 'shapes', starPts(200, 205, 170, 70, 5),
      [['body', 'body'], ['ring', C(200, 205, 56)], ['centre', C(200, 205, 26)]]],
    ['heart', 'Heart', 'shapes', heartDots,
      [['body', 'body'], ['inner', P(heartDots.map(q => [r1(200 + (q[0] - 200) * 0.5), r1(200 + (q[1] - 200) * 0.5)]))], ['shine', C(100, 130, 14)]]],
    ['circle', 'Circle', 'shapes', ring(200, 200, 160, 16),
      [['body', 'body'], ['middle', C(200, 200, 105)], ['centre', C(200, 200, 50)]]],
    ['square', 'Square', 'shapes', [[40, 40], [200, 40], [360, 40], [360, 200], [360, 360], [200, 360], [40, 360], [40, 200]],
      [['body', 'body'], ['inner', P([[100, 100], [300, 100], [300, 300], [100, 300]])], ['centre', C(200, 200, 40)]]],
    ['house', 'House', 'shapes', [[200, 60], [360, 190], [320, 190], [320, 340], [80, 340], [80, 190], [40, 190]],
      [['roof', P([[200, 60], [360, 190], [40, 190]])], ['wall', P([[80, 190], [320, 190], [320, 340], [80, 340]])],
        ['door', P([[170, 340], [170, 255], [230, 255], [230, 340]])], ['window-left', P([[105, 225], [155, 225], [155, 275], [105, 275]])],
        ['window-right', P([[245, 225], [295, 225], [295, 275], [245, 275]])]]],

    ['flower', 'Flower', 'nature', rosette(200, 165, 105, 35, 5, 4),
      [['stem', P([[192, 255], [208, 255], [210, 395], [190, 395]])], ['leaf-left', 'M196 335Q130 305 108 345Q150 375 196 350Z'],
        ['leaf-right', 'M204 315Q270 285 292 325Q250 355 204 330Z'], ['body', 'body'], ['centre', C(200, 165, 42)]]],
    ['butterfly', 'Butterfly', 'nature', butterflyLeft.concat(mir(butterflyLeft.slice(1, -1)).reverse()),
      [['body', 'body'], ['spot-top-left', C(110, 120, 28)], ['spot-top-right', C(290, 120, 28)], ['spot-low-left', C(120, 290, 22)],
        ['spot-low-right', C(280, 290, 22)], ['trunk', E(200, 220, 12, 88)], ['head', C(200, 125, 15)]]],
    ['tree', 'Tree', 'nature', [[200, 30], [260, 50], [320, 100], [335, 160], [290, 215], [225, 230], [225, 350], [300, 370], [100, 370], [175, 350], [175, 230], [110, 215], [65, 160], [80, 100], [140, 50]],
      [['crown', P([[200, 30], [260, 50], [320, 100], [335, 160], [290, 215], [225, 230], [175, 230], [110, 215], [65, 160], [80, 100], [140, 50]])],
        ['trunk', P([[175, 230], [225, 230], [225, 350], [300, 370], [100, 370], [175, 350]])], ['apple-1', C(150, 120, 14)], ['apple-2', C(250, 100, 14)],
        ['apple-3', C(235, 175, 14)], ['apple-4', C(130, 180, 14)]]],
    ['sun', 'Sun', 'nature', starPts(200, 200, 170, 100, 8),
      [['body', 'body'], ['face', C(200, 200, 92)], ['eye-left', C(168, 180, 11)], ['eye-right', C(232, 180, 11)],
        ['smile', 'M160 225Q200 268 240 225Q200 242 160 225Z']]],

    ['cat', 'Cat', 'animals', [[70, 50], [150, 110], [250, 110], [330, 50], [350, 170], [330, 260], [270, 340], [200, 360], [130, 340], [70, 260], [50, 170]],
      [['body', 'body'], ['ear-left', P(catEar)], ['ear-right', P(mir(catEar))], ['eye-left', C(145, 200, 24)], ['eye-right', C(255, 200, 24)],
        ['pupil-left', C(145, 200, 9)], ['pupil-right', C(255, 200, 9)], ['nose', P([[185, 245], [215, 245], [200, 265]])]]],
    ['dog', 'Dog', 'animals', [[150, 55], [250, 55], [295, 95], [350, 120], [375, 200], [350, 280], [315, 285], [300, 330], [250, 365], [150, 365], [100, 330], [85, 285], [50, 280], [25, 200], [50, 120], [105, 95]],
      [['body', 'body'], ['ear-left', P(dogEar)], ['ear-right', P(mir(dogEar))], ['eye-left', C(155, 170, 16)], ['eye-right', C(245, 170, 16)],
        ['snout', E(200, 285, 58, 45)], ['nose', C(200, 262, 20)]]],
    ['fish', 'Fish', 'animals', [[40, 200], [90, 140], [160, 110], [195, 60], [240, 115], [300, 150], [330, 180], [380, 130], [380, 270], [330, 220], [300, 250], [240, 285], [160, 290], [90, 260]],
      [['body', 'body'], ['fin', P(sailFin)], ['tail', P([[330, 180], [380, 130], [380, 270], [330, 220]])], ['scale-1', C(165, 205, 24)], ['scale-2', C(225, 205, 24)],
        ['scale-3', C(195, 160, 20)], ['eye', C(100, 185, 11)]]],
    ['rabbit', 'Rabbit', 'animals', [[140, 25], [170, 60], [185, 125], [215, 125], [230, 60], [260, 25], [292, 70], [285, 150], [330, 215], [320, 300], [260, 355], [140, 355], [80, 300], [70, 215], [115, 150], [108, 70]],
      [['body', 'body'], ['ear-left', P(rabbitEarIn)], ['ear-right', P(mir(rabbitEarIn))], ['eye-left', C(150, 225, 16)], ['eye-right', C(250, 225, 16)],
        ['nose', C(200, 268, 14)], ['teeth', P([[188, 288], [212, 288], [212, 325], [188, 325]])]]],
    ['dinosaur', 'Dinosaur', 'animals', [[30, 270], [120, 225], [190, 185], [245, 185], [275, 110], [290, 55], [340, 40], [375, 70], [360, 95], [320, 100], [315, 170], [345, 235], [335, 335], [285, 335], [270, 285], [205, 285], [195, 335], [145, 335], [130, 280], [70, 300]],
      [['body', 'body'], ['spot-1', C(200, 230, 16)], ['spot-2', C(252, 235, 14)], ['spot-3', C(150, 255, 13)], ['eye', C(345, 62, 7)]]],

    ['car', 'Car', 'vehicles', [[30, 265], [30, 210], [100, 190], [140, 120], [270, 120], [320, 190], [375, 205], [375, 265]],
      [['body', 'body'], ['window-left', P([[115, 190], [148, 130], [200, 130], [200, 190]])], ['window-right', P([[210, 190], [210, 130], [262, 130], [305, 190]])],
        ['wheel-back', C(110, 265, 38)], ['wheel-front', C(300, 265, 38)], ['hub-back', C(110, 265, 16)], ['hub-front', C(300, 265, 16)], ['light', C(363, 228, 9)]]],
    ['train', 'Train', 'vehicles', [[40, 110], [150, 110], [150, 170], [225, 170], [225, 100], [275, 100], [275, 170], [350, 170], [350, 300], [40, 300]],
      [['track', P([[20, 352], [380, 352], [380, 368], [20, 368]])], ['cabin', P([[40, 110], [150, 110], [150, 300], [40, 300]])],
        ['boiler', P([[150, 170], [350, 170], [350, 300], [150, 300]])], ['chimney', P([[225, 100], [275, 100], [275, 170], [225, 170]])],
        ['window', P([[65, 140], [125, 140], [125, 200], [65, 200]])], ['lamp', C(322, 235, 22)], ['wheel-big', C(95, 308, 40)],
        ['wheel-mid', C(210, 326, 26)], ['wheel-small', C(290, 326, 26)], ['steam-1', C(255, 62, 16)], ['steam-2', C(285, 34, 12)]]],
    ['rocket', 'Rocket', 'vehicles', [[200, 25], [250, 95], [262, 215], [330, 290], [330, 345], [262, 310], [240, 335], [160, 335], [138, 310], [70, 345], [70, 290], [138, 215], [150, 95]],
      [['flame', P([[165, 335], [235, 335], [200, 388]])], ['body', 'body'], ['nose', P([[200, 25], [250, 95], [150, 95]])],
        ['fin-right', P([[262, 215], [330, 290], [330, 345], [262, 310]])], ['fin-left', P([[138, 215], [70, 290], [70, 345], [138, 310]])],
        ['window', C(200, 165, 34)], ['glass', C(200, 165, 20)]]],
    ['aeroplane', 'Aeroplane', 'vehicles', [[200, 25], [225, 80], [228, 170], [375, 250], [375, 285], [228, 245], [225, 320], [272, 350], [272, 375], [200, 360], [128, 375], [128, 350], [175, 320], [172, 245], [25, 285], [25, 250], [172, 170], [175, 80]],
      [['wing-right', P([[228, 170], [375, 250], [375, 285], [228, 245]])], ['wing-left', P([[172, 170], [25, 250], [25, 285], [172, 245]])],
        ['tail-right', P([[225, 320], [272, 350], [272, 375], [205, 358]])], ['tail-left', P([[175, 320], [128, 350], [128, 375], [195, 358]])],
        ['body', P([[200, 25], [225, 80], [228, 170], [228, 245], [225, 320], [200, 360], [175, 320], [172, 245], [172, 170], [175, 80]])],
        ['cockpit', E(200, 85, 12, 24)], ['engine-right', C(290, 235, 14)], ['engine-left', C(110, 235, 14)]]],

    ['elephant', 'Elephant', 'advanced', [[95, 110], [150, 70], [240, 60], [330, 80], [365, 150], [365, 250], [358, 335], [305, 335], [292, 280], [235, 282], [228, 335], [170, 335], [158, 255], [125, 300], [108, 340], [68, 335], [60, 250], [45, 170], [60, 120]],
      [['body', 'body'], ['ear', 'M150 100Q225 70 228 150Q225 205 175 205Q140 175 150 100Z'], ['blanket', P([[255, 85], [325, 98], [335, 150], [265, 160]])], ['eye', C(100, 138, 8)]]],
    ['unicorn', 'Unicorn', 'advanced', [[235, 15], [250, 100], [300, 140], [345, 225], [375, 305], [365, 350], [325, 355], [300, 325], [255, 330], [240, 385], [110, 385], [85, 300], [75, 210], [95, 140], [140, 95], [168, 38], [195, 100], [222, 100]],
      [['body', 'body'], ['mane', P([[140, 95], [95, 140], [75, 210], [85, 300], [110, 385], [165, 385], [150, 300], [145, 210], [160, 140]])],
        ['horn', P([[235, 15], [250, 100], [222, 100]])], ['eye', C(292, 185, 10)], ['nostril', C(355, 335, 7)]]],
    ['castle', 'Castle', 'advanced', [[40, 360], [40, 160], [70, 70], [100, 160], [130, 160], [130, 120], [160, 120], [160, 145], [185, 145], [185, 120], [215, 120], [215, 145], [240, 145], [240, 120], [270, 120], [270, 160], [300, 160], [330, 70], [360, 160], [360, 360]],
      [['keep', P([[100, 160], [130, 160], [130, 120], [160, 120], [160, 145], [185, 145], [185, 120], [215, 120], [215, 145], [240, 145], [240, 120], [270, 120], [270, 160], [300, 160], [300, 360], [100, 360]])],
        ['tower-left', P(castleTower)], ['tower-right', P(mir(castleTower))], ['roof-left', P(castleRoof)], ['roof-right', P(mir(castleRoof))],
        ['flag-left', P([[70, 70], [70, 30], [100, 45]])], ['flag-right', P([[330, 70], [330, 30], [360, 45]])],
        ['door', 'M170 360V285Q200 240 230 285V360Z'], ['keep-window', C(200, 205, 20)], ['window-left', E(70, 215, 13, 24)], ['window-right', E(330, 215, 13, 24)]]]
  ];

  const pointsPath = (dots) => P(dots);
  const PICTURES = RAW.map(([id, name, cat, dots, regions]) => ({
    id, name, cat, closed: true, dots,
    regions: regions.map(([rid, d]) => ({ id: rid, d: d === 'body' ? pointsPath(dots) : d }))
  }));

  window.MQDotDotData = { CATEGORIES, PICTURES, helpers: { P, C, E, mir } };
})();
