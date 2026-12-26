// 四条电话线，对方不接。没有上限，线一条条被占满；响三声就挂，线马上空出来。
const LANES = [160, 330, 500, 670], FROM = 480, TO = 1420;
// 对方：四个听筒口一直是暗的
const other = [bar(1570, 70, 150, 690, { r: 75, color: 'faint' }), LANES.map((y) => dot(1645, y, 34, 'ground'))];
const line = (i, busyTo = 0) => [
  rule(FROM, LANES[i], TO, LANES[i], { width: 6, color: 'faint' }),
  busyTo > 0 && rule(FROM, LANES[i], mix(FROM, TO, busyTo), LANES[i], { width: 14 }),
];
const rings = (x, y, n) => range(3).map((k) => n > k && ring(x, y, 48 + 16 * k, { width: 7, color: 'spark' }));
/** 没人接：铃声一圈圈传出去。 */
const ringing = (x, y, t) => [0, 0.5].map((o) => {
  const p = (t * 0.9 + o) % 1;
  return at({ fade: 1 - p }, ring(x, y, 36 + 52 * p, { width: 7, color: 'spark' }));
});
const QUEUE = [[352, 415], [262, 330], [262, 500], [172, 415], [172, 245], [172, 585]];

film({
  ink: 'indigo',
  scenes: [
    {
      say: ['你的程序给别人打电话，*没人接*。', '它就一直举着听筒等。', '四条线占满了，别的电话也打不出去。'],
      draw({ t, during }) {
        const out1 = [during(0, 0.12, 0.45), during(2, 0, 0.25), during(2, 0.12, 0.37), during(2, 0.24, 0.49)];
        const jam = during(2, 0.6, 1, linear);
        return [
          other,
          LANES.map((y, i) => line(i, out1[i])),
          QUEUE.map(([x, y], i) => {
            const p = during(2, 0.1 + i * 0.07, 0.5 + i * 0.07);
            return p > 0 && dot(mix(x - 500, x, p) + (jam > 0 && jam < 1 ? Math.sin(t * 46 + i * 2) * 5 : 0), y, 34);
          }),
          LANES.map((y, i) => out1[i] > 0 && [out1[i] === 1 && ringing(TO, y, t + i * 0.3), dot(mix(FROM, TO, out1[i]), y, 34)]),
        ];
      },
    },
    { big: '响*三声*，\n就挂。' },
    {
      say: ['每次打之前，先说好*最多等多久*。', '到点就挂，线马上空出来。'],
      draw({ during }) {
        const wait = during(0, 0.15, 0.7, linear), n = wait > 0 ? 1 + Math.floor(wait * 2.99) : 0;
        // 第二批：队伍里的人接着打，各响到第几声停在封面上
        const next = LANES.map((_, i) => during(1, 0.12 + i * 0.16, 0.34 + i * 0.16));
        const heard = LANES.map((_, i) => Math.min(3 - i, Math.floor(during(1, 0.34 + i * 0.16, 0.34 + i * 0.16 + (3 - i) * 0.16, linear) * (3 - i) + 0.001) + (next[i] === 1 ? 1 : 0)));
        return [
          other,
          LANES.map((y, i) => {
            const hang = during(0, 0.72 + i * 0.05, 0.9 + i * 0.05);
            const x = mix(TO, FROM - 40, hang);
            return [
              line(i, hang < 1 ? 1 - hang : next[i]),
              hang < 1 && at({ fade: 1 - clamp(hang * 1.4 - 0.4) }, hang === 0 && rings(TO, y, n), dot(x, y, 34)),
              next[i] > 0 && [rings(mix(FROM, TO, next[i]), y, Math.max(0, heard[i])), dot(mix(FROM, TO, next[i]), y, 34)],
            ];
          }),
          QUEUE.map(([x, y], i) => {
            const went = i < 4 ? during(1, 0.02 + i * 0.16, 0.12 + i * 0.16) : 0;
            const step = i >= 4 ? during(1, 0.5, 0.8) : 0;
            const [hx, hy] = i >= 4 ? QUEUE[i - 3] : [FROM, LANES[i]];
            const p = i >= 4 ? step : went;
            return !(i < 4 && went === 1) && dot(mix(x, hx, p), mix(y, hy, p), 34);
          }),
        ];
      },
    },
  ],
});
