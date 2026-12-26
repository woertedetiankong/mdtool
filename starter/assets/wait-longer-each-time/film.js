// 同样 15 格时间：马上重试要敲 16 次，每次多等一倍只敲 5 次。
const FLOOR = 690, X0 = 165, UNIT = 106;
/** 从 x 起跳、宽 w 高 h 的一跳，走到 p。 */
const hop = (x, w, h, p, style) => curve(`M${n2(x)} ${FLOOR}Q${n2(x + (w * p) / 2)} ${n2(FLOOR - 2 * h * p)} ${n2(x + w * p)} ${n2(FLOOR - 4 * h * p * (1 - p))}`, style);
const ball = (x, w, h, p) => dot(x + w * p, FLOOR - 34 - 4 * h * p * (1 - p), 34);
const floor = rule(112, FLOOR + 6, 1808, FLOOR + 6, { width: 12 });
const hit = (x) => dot(x, FLOOR + 6, 19, 'spark');
const WAITS = [1, 2, 4, 8], AT = [0, 1, 3, 7, 15];

film({
  ink: 'ochre',
  scenes: [
    {
      say: ['对方已经趴下了。', '你一失败就*马上再来*，它更起不来。'],
      hold: 0.2,
      draw({ during }) {
        const fall = during(0, 0.25, 0.8), steps = during(1, 0.02, 1.02, linear) * 15, k = Math.min(14, Math.floor(steps)), p = steps - k;
        return [
          fall < 1
            ? `<ellipse cx="960" cy="${n2(mix(470, FLOOR + 6, fall))}" rx="${n2(mix(150, 848, fall ** 3))}" ry="${n2(mix(150, 1, fall))}" fill="none" stroke="${ink.main}" stroke-width="${n2(mix(16, 12, fall))}"/>`
            : floor,
          steps > 0 && [
            range(k).map((i) => hop(X0 + i * UNIT, UNIT, 62, 1, { width: 5 })),
            hop(X0 + k * UNIT, UNIT, 62, p, { width: 5 }),
            range(Math.floor(steps) + 1).map((i) => hit(X0 + i * UNIT)),
            ball(X0 + k * UNIT, UNIT, 62, p),
            word(1808, 250, Math.floor(steps) + 1, { size: 190, anchor: 'end', color: 'spark' }),
          ],
        ];
      },
    },
    { big: '每失败一次，\n*多等一倍*。' },
    {
      say: ['先等 1 秒，再等 2 秒、4 秒、8 秒。', '一样长的时间，只敲它*五次*。'],
      draw({ during }) {
        const time = during(0, 0.04, 1.55, linear) * 15;
        const k = Math.min(3, AT.filter((a) => a <= time).length - 1), p = Math.min(1, (time - AT[k]) / WAITS[k]);
        return [
          floor,
          WAITS.map((w, i) => i <= k && [
            hop(X0 + AT[i] * UNIT, w * UNIT, 72 * w, i < k ? 1 : p, { width: 10 }),
            word(X0 + (AT[i] + w / 2) * UNIT, FLOOR + 96, w, { size: 72 }),
          ]),
          AT.map((a) => a <= time + 1e-6 && hit(X0 + a * UNIT)),
          ball(X0 + AT[k] * UNIT, WAITS[k] * UNIT, 72 * WAITS[k], p),
        ];
      },
    },
  ],
});
