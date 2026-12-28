---
name: wait-longer-each-time
description: 重试之前先等一会儿，每失败一次多等一倍，对方才有机会缓过来（exponential backoff）
tags: [card, 后端]
updated: 2026-12-25
source: MDTool 示例
set: 让请求经得起失败
order: 3
by: Marc Brooker
link: https://aws.amazon.com/builders-library/timeouts-retries-and-backoff-with-jitter/
---

# 每失败一次，就多等一会儿再试

![马上重试的球在地上连敲 16 下；每次多等一倍，弹得一次比一次高，同样长的时间只敲 5 下](../../assets/wait-longer-each-time/film.mp4)

对方已经趴下了，你一失败就马上再来，它更起不来。每失败一次，就把等的时间加一倍：1 秒、2 秒、4 秒、8 秒。同样长的时间里，从敲它 16 次变成只敲 5 次。

---

**可以这样对 AI 说**

> 重试之间加 exponential backoff：第一次等【200 毫秒】，之后每次翻倍，最长不超过【5 秒】。

**怎么看出做对了**：让对方一直失败，看日志里每次尝试的时间：间隔大约 0.2、0.4、0.8、1.6 秒这样翻倍，到 5 秒就不再变长。要是每次都隔一样久，就是没有翻倍。

**次数也要有上限**：等待时间封了顶以后，客户端会一直按这个间隔试下去。限制总次数，试完了就把失败交给上一层。

这个做法叫 exponential backoff（指数退避）。画面里的 1、2、4、8 秒，16 次和 5 次是示意。
