// 五层调用，每层各试三次：压到最底下是 3^5 = 243 次。
const layerY = (k) => 110 + 138 * k;
const spread = [0, 330, 720, 1120, 1460, 1720];
const nodeX = (k, i) => 960 + ((i + 0.5) / 3 ** k - 0.5) * spread[k];
const strokes = [0, 9, 6, 4, 2.4, 1.5];
const radii = [30, 21, 14, 8.5, 4.6, 3];

const layers = (p) => range(5).map((k) => {
  const own = clamp(p * 5 - k);
  return rule(960 - 850 * own, layerY(k + 1), 960 + 850 * own, layerY(k + 1), { width: 3, color: 'faint' });
});

/** The fan of requests, grown to `depth` (0 … 5, fractions are half-way down). */
const fan = (depth, color) => range(5).map((k) => {
  const p = clamp(depth - k);
  if (!p) return null;
  let lines = '';
  for (let i = 0; i < 3 ** (k + 1); i++) {
    const x0 = nodeX(k, Math.floor(i / 3)), x1 = nodeX(k + 1, i);
    lines += `M${n2(x0)} ${layerY(k)}L${n2(mix(x0, x1, p))} ${n2(mix(layerY(k), layerY(k + 1), p))}`;
  }
  return [
    curve(lines, { width: strokes[k + 1], color }),
    p === 1 && range(3 ** (k + 1)).map((i) => dot(nodeX(k + 1, i), layerY(k + 1), radii[k + 1], color)),
  ];
});

film({
  ink: 'vermilion',
  scenes: [
    {
      say: ['请求偶尔会失败。', '*再发一次*，多半就好了。'],
      draw({ during }) {
        const go = during(0, 0.1, 0.5), knock = during(0, 0.5, 1, linear);
        const again = during(1, 0.12, 0.5), glow = during(1, 0.5, 0.85, out);
        const shake = knock > 0 && knock < 0.5 ? Math.sin(knock * 60) * 14 * (1 - knock * 2) : 0;
        return [
          rule(300, 450, 1190, 450, { width: 4, color: 'faint' }),
          ring(1400 + shake, 450, 190, { width: 14 }),
          glow > 0 && dot(1400, 450, 176 * glow, 'spark'),
          knock < 1 && at({ x: knock ? mix(1160, 830, out(knock)) : mix(300, 1160, go), y: 450 + 700 * knock ** 2 * knock, fade: 1 - clamp(knock * 2 - 1) }, dot(0, 0, 36)),
          again > 0 && glow < 0.4 && dot(mix(300, 1400, again), 450, 36, 'spark'),
        ];
      },
    },
    {
      say: ['可你的系统有五层，', '每一层都想：我也试*三次*。'],
      hold: 0.5,
      draw({ during }) {
        const depth = during(1, 0.05, 1.02, linear) * 5;
        const stepped = Math.floor(depth) + inOut(depth % 1);
        return [
          layers(during(0, 0.05, 0.8)),
          fan(stepped, 'main'),
          dot(960, layerY(0), radii[0] * during(0, 0.6, 0.9, back), 'main'),
          during(0, 0.6) > 0 && word(1808, 204, 3 ** Math.floor(depth + 0.12), { size: 190, anchor: 'end', color: 'spark' }),
        ];
      },
    },
    { big: '1 次，\n变成 *243 次*' },
    {
      say: '只让*一层*来重试，就够了。',
      draw({ during }) {
        const fall = during(0, 0.05, 0.6);
        const y = (i) => mix(layerY(0), layerY(5), clamp(fall * 1.24 - i * 0.12));
        return [
          layers(1),
          fan(5, 'faint'),
          range(3).map((i) => {
            const x = 960 + (i - 1) * 110, end = y(i);
            return [curve(`M960 ${layerY(0)}L${n2(mix(960, x, clamp((end - layerY(0)) / 138)))} ${n2(Math.min(end, layerY(1)))}${end > layerY(1) ? `V${n2(end)}` : ''}`, { width: 14, color: 'spark' }), dot(mix(960, x, clamp((end - layerY(0)) / 138)), end, 28, 'spark')];
          }),
          dot(960, layerY(0), 34, 'spark'),
          word(112, 204, 243, { size: 190, anchor: 'start', color: 'faint' }),
          word(1808, 204, 3, { size: 190, anchor: 'end', color: 'spark' }),
        ];
      },
    },
  ],
});
