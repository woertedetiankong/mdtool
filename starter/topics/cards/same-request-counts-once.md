---
name: same-request-counts-once
description: 没收到回应不等于没做成；给请求带一个号，重发时对方认得出来，就只做一次（idempotency）
tags: [card, 后端]
updated: 2026-12-25
source: MDTool 示例
set: 让请求经得起失败
order: 5
by: Malcolm Featonby
link: https://aws.amazon.com/builders-library/making-retries-safe-with-idempotent-APIs/
---

# 同一个请求发两遍，只能算一次

![点了咖啡没人应声，又喊一遍，来了两杯；给单子写上号，同一个号只做一杯](../../assets/same-request-counts-once/film.mp4)

没收到回应，不等于事情没做成。咖啡可能已经在做了，你再喊一遍，就会来两杯。给每个请求带一个号，对方见过这个号，就不再做第二遍。

---

**可以这样对 AI 说**

> 把【创建订单】的接口做成 idempotent：客户端每次带一个唯一的请求令牌，服务对同一个令牌只创建一次，重复请求返回第一次的结果；同一个令牌但参数不同就报校验错误。

**怎么看出做对了**：用同一个令牌把创建请求连发两次，数据库里只多出一条订单，两次返回的订单号相同；多出两条，就是没认出这个令牌。换一个金额再发一次，会被拒绝。

**记号和做事要一起成**：记下令牌和真正创建订单，必须要么都成，要么都不成。不然会记了号却没做，或者做了却没记号。

这个做法叫 idempotency（幂等）。
