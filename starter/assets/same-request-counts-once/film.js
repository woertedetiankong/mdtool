// 没人应声就再喊一遍，会来两杯。单子上写了号，同一个号只做一杯。
const counter = (y) => bar(1040, y, 800, 24, { r: 12 });
const slip = (text, face = 'serif') => [
  bar(-170, -105, 340, 210, { color: 'spark', r: 10 }),
  dot(-170, 0, 22, 'ground'), dot(170, 0, 22, 'ground'),
  text && word(0, face === 'mono' ? 36 : 24, text, { size: face === 'mono' ? 104 : 66, color: 'ground', face }),
];
/** 杯底中点在 (0, 0)。 */
const cup = (t, no) => [
  curve('M118 -186C214 -196 214 -70 104 -74', { width: 26 }),
  curve('M-140 -224H140L122 -46Q116 0 70 0H-70Q-116 0 -122 -46Z', { width: 0, fill: 'main' }),
  no && word(0, -82, no, { size: 92, color: 'ground', face: 'mono' }),
  [-46, 46].map((x, i) => {
    const s = Math.sin(t * 2.4 + i * 1.5) * 9;
    return curve(`M${x} -262C${n2(x + 26 + s)} -290 ${n2(x - 26 - s)} -318 ${x} -350`, { width: 10 });
  }),
];
const drop = (y, p) => mix(-60, y, bounce(p));

film({
  ink: 'powder',
  scenes: [
    {
      say: ['你点了杯咖啡，没人应声。', '你又喊了一遍。'],
      draw({ t, during }) {
        const a = during(0, 0.06, 0.46, out), b = during(1, 0.1, 0.62, out), quiet = during(0, 0.55, 0.6) * (1 - during(1, 0.1, 0.24));
        return [
          counter(660),
          quiet > 0 && at({ fade: quiet }, range(3).map((i) => dot(1530 + i * 100, 560, 17 + 9 * Math.max(0, Math.sin(t * 7 - i * 0.9)), 'faint'))),
          a > 0 && at({ x: mix(-240, 1240, a), y: 552, turn: mix(-26, -3, a) }, slip('咖啡 ×1')),
          b > 0 && at({ x: mix(-240, 1630, b), y: 552, turn: mix(-26, 4, b) }, slip('咖啡 ×1')),
        ];
      },
    },
    {
      big: { text: '来了*两杯*。', s: 2.2 },
      draw({ t, during }) {
        const a = during(0, 0.08, 0.4, linear), b = during(0, 0.24, 0.56, linear);
        return [counter(776), a > 0 && at({ x: 1240, y: drop(776, a) }, cup(t)), b > 0 && at({ x: 1610, y: drop(776, b) }, cup(t + 1))];
      },
    },
    {
      say: ['这回给单子写上号。', '*同一个号*，只做一杯。'],
      draw({ t, during }) {
        const first = during(0, 0.02, 0.36, out), stamp = during(0, 0.45, 0.62, out), second = during(1, 0.02, 0.4, out), one = during(1, 0.5, 0.86, linear);
        return [
          counter(720),
          // 第二张来的时候，第一张往上让一让：两张上的号都要看得见
          at({ x: mix(mix(-400, 540, first), 500, second), y: mix(400, 270, second), turn: mix(-20, -5, first), scale: 1.5 }, slip(), stamp > 0 && at({ scale: mix(1.7, 1, stamp), fade: stamp }, word(0, 36, '123', { size: 104, color: 'ground', face: 'mono' }))),
          second > 0 && at({ x: mix(-400, 640, second), y: 560, turn: mix(-24, 4, second), scale: 1.5 }, bar(-178, -113, 356, 226, { color: 'ground', r: 14 }), slip('123', 'mono')),
          one > 0 && at({ x: 1420, y: drop(720, one) }, cup(t, '123')),
        ];
      },
    },
  ],
});
