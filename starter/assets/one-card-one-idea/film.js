// 长文章一屏屏滚过去，只有一句留下来；把那一句写在卡片最上面，下面放一段短片。
const STEP = 46, KEEP = 46, PAGE = 510;
const WIDTHS = range(80).map((i) => (i % 7 === 5 ? 300 + 200 * rand(i) : i % 7 === 6 ? 0 : 800 + 100 * rand(i)));
const HOPS = [[-222, 84, 84], [-138, 138, 144], [0, 214, 226]];

film({
  ink: 'black',
  scenes: [
    {
      say: ['长文章存下来，很少再看第二遍。', '真正记住的，往往*就一句*。'],
      draw({ during }) {
        const scroll = during(0, 0, 1) * (KEEP * STEP - 330), keep = during(1, 0.12, 0.5);
        return WIDTHS.map((w, i) => {
          const y = 120 + i * STEP - scroll + Math.sign(i - KEEP) * 24 * keep;
          if (y < 60 || y > 830 || !w) return null;
          const edge = clamp((y - 70) / 130) * clamp((820 - y) / 130);
          if (i !== KEEP) return at({ fade: edge }, bar(PAGE, y - 8, w, 16, { r: 8, color: 'faint' }), at({ fade: 1 - keep }, bar(PAGE, y - 8, w, 16, { r: 8 })));
          const h = mix(16, 46, keep);
          return at({ fade: edge }, keep < 1 && bar(PAGE, y - 8, w, 16, { r: 8 }), keep > 0 && bar(PAGE, y - h / 2, mix(h, w, keep), h, { r: h / 2, color: 'spark' }));
        });
      },
    },
    { big: '一张卡，\n只说*一件事*。' },
    {
      say: ['把那一句，写在最上面。', '下面配一段*十几秒的短片*。'],
      draw({ during }) {
        const come = during(0, 0, 0.4, back), title = during(0, 0.3, 0.8), plate = during(1, 0.02, 0.24, out), time = during(1, 0.2, 0.92, linear) * 3, wall = during(1, 0.5, 0.95, out);
        const hop = Math.min(2, Math.floor(time)), p = time >= 3 ? 1 : time - hop, [hx, hw, hh] = HOPS[hop];
        return [
          wall > 0 && [-1, 1].map((side) => at({ x: 960 + side * mix(1100, 660, wall), y: 440 }, bar(-280, -350, 560, 700, { r: 26, color: 'faint' }), bar(-230, -292, 400, 44, { r: 22, color: 'ground' }), bar(-230, -222, 280, 44, { r: 22, color: 'ground' }), bar(-250, -120, 500, 440, { r: 14, color: 'ground' }))),
          come > 0 && at({ x: 960, y: 440, scale: mix(0.72, 1, come), fade: clamp(come * 1.6) },
            bar(-280, -350, 560, 700, { r: 26 }),
            title > 0 && [bar(-230, -292, mix(46, 460, clamp(title * 1.7)), 46, { r: 23, color: 'spark' }), title > 0.5 && bar(-230, -222, mix(46, 330, clamp(title * 2 - 1)), 46, { r: 23, color: 'spark' })],
            plate > 0 && [
              bar(-250, mix(330, -120, plate), 500, 440 * plate, { r: 14, color: 'ground' }),
              plate === 1 && [
                rule(-222, 262, 222, 262, { width: 9, color: 'faint' }),
                HOPS.map(([x, w, h], i) => i <= hop && time > 0 && curve(`M${x} 256Q${n2(x + (w * (i < hop ? 1 : p)) / 2)} ${n2(256 - 2 * h * (i < hop ? 1 : p))} ${n2(x + w * (i < hop ? 1 : p))} ${n2(256 - 4 * h * (i < hop ? 1 : p) * (1 - (i < hop ? 1 : p)))}`, { width: 9 })),
                dot(hx + hw * p, 256 - 4 * hh * p * (1 - p) - 8, 24, 'spark'),
              ],
            ]),
        ];
      },
    },
  ],
});
