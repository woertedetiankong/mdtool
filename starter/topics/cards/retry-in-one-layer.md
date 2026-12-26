---
name: retry-in-one-layer
description: 每一层都重试会把一次请求放大成几百次，所以只在调用链的一处重试
tags: [card, 后端]
updated: 2026-12-25
source: MDTool 示例
set: 让请求经得起失败
order: 2
by: Marc Brooker
link: https://aws.amazon.com/builders-library/timeouts-retries-and-backoff-with-jitter/
---

# 失败了再发一次，但只在一层重试

![一个请求往下穿过五层，每一层都试三次，到最底下变成 243 次；只让一层重试，就只有三次](../../assets/retry-in-one-layer/film.mp4)

请求偶尔会失败，再发一次多半就好了。可要是调用链上的五层各自都试三次，压到最底下就成了 243 次。挑一层来重试，别的层失败了就直接往上报。

---

**可以这样对 AI 说**

> 给这个 HTTP 客户端加 retry：只对超时和 5xx 重试，最多 3 次，4xx 不重试。只在最外层这一处重试，里面各层不要再各自重试。

**怎么看出做对了**：让对方第一次返回 503、第二次正常，调用方拿到正常结果，日志里有两次尝试。让它一直返回 503，试满 3 次就停。返回 400 时只发一次。

**为什么要克制**：重试是拿对方更多的时间，换自己的成功率。对方已经忙不过来的时候，重试会让它更难恢复。
