// 九个人同时失败、等一样久、又同时回来：门还是堵。各等一段随机时间，就一个接一个过去。
const DOOR = [1180, 430], R = 34;
const wall = [bar(1156, 60, 48, 306), bar(1156, 494, 48, 306)];
const HOME = [[420, 140], [610, 235], [230, 230], [390, 370], [170, 440], [560, 460], [430, 600], [240, 650], [630, 700]];
const JAM = [[1062, 292], [990, 344], [1064, 368], [1034, 430], [960, 430], [1108, 430], [1064, 492], [990, 516], [1062, 568]];
const OUT = [[1770, 170], [1640, 330], [1760, 500], [1520, 180], [1600, 640], [1450, 470], [1370, 300]];
/** 各自等多久（占一圈的几分之几），也是过门的先后。 */
const TURN = [2, 5, 1, 4, 6, 0, 3, 8, 7];
const crowd = (rush, t, stuck) => HOME.map(([x, y], i) => {
  const shake = stuck ? Math.sin(t * 50 + i * 1.7) * 4 : 0;
  return dot(mix(x, JAM[i][0], rush) + shake, mix(y, JAM[i][1], rush), R);
});

film({
  ink: 'pine',
  scenes: [
    {
      say: ['一群人同时来，全堵在门口。', '说好都等一分钟，又*同时*回来。'],
      hold: 0.3,
      draw({ t, during }) {
        const a = during(0, 0.08, 0.42), backOff = during(0, 0.72, 1), b = during(1, 0.45, 0.75);
        const wait = during(1, 0.02, 0.45, linear), rush = b || a * (1 - backOff);
        return [
          wall,
          !b && wait > 0 && HOME.map(([x, y]) => ring(x, y, R + 20, { width: 8, color: 'spark', upTo: wait })),
          crowd(rush, t, rush === 1),
        ];
      },
    },
    { big: '各自*随便*\n等一会儿。' },
    {
      say: '到的时间一错开，*一个接一个*就都进去了。',
      draw({ during }) {
        return [
          wall,
          HOME.map(([x, y], i) => {
            const n = TURN[i], goes = 0.1 + n * 0.075, turn = 0.3 + 0.6 * (n / 8);
            const wait = during(0, 0, goes, linear), come = during(0, goes, goes + 0.16);
            // 最后两个停在封面上：一个正在过门，一个还在路上
            const reach = n === 8 ? 0.45 : 1, leave = n < 7 ? during(0, goes + 0.16, goes + 0.38, out) : 0;
            const to = OUT[n] ?? DOOR;
            const px = mix(mix(x, DOOR[0], come * reach), to[0], leave), py = mix(mix(y, DOOR[1], come * reach), to[1], leave);
            return [
              come === 0 && ring(x, y, R + 20, { width: 8, color: 'spark', upTo: turn, from: Math.min(turn, wait * turn) }),
              dot(px, py, R, leave > 0 || (n === 7 && come === 1) ? 'spark' : 'main'),
            ];
          }),
        ];
      },
    },
  ],
});
